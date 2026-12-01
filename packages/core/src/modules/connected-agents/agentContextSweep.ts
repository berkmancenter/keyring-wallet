/**
 * The leftover agent-context sweep (the repair #1143 named): a connect with no memory creates the agent's own context
 * (`keyring-agent-<10 base32>`, `createAgentContext`) before its grant, and an app that dies between the two leaves a
 * context nothing names: the id lived only in the pairing machine's memory, `PairingCleanup` acts by subject, and the
 * picker hides the prefix. This finds them by prefix alone, so it also collects any already lost.
 *
 * **Caller:** `services.reconcile()`, right after `sweepNotFinished`. It runs once per reconcile, and reconciles run
 * one at a time.
 *
 * **What it never deletes.** A context is kept, and its clock restarted, when any of these holds:
 * - an ACL entry names it (`act.contexts`, or the 0.1 `scopes`): a live grant;
 * - an `AgentConnection` record on this phone names it (`contexts` or `memoryContexts`), even if the entry drifted;
 * - another context sits under it (`<id>/…`).
 * And it is kept, without deleting, while its items are not counted as none: a context holding anything is a memory.
 * Nothing is decided on a listing that failed or came back partial (`listAclChecked`): "don't know" keeps everything.
 *
 * **Never while a pairing may be in flight.** The context is created before the grant, so "nothing names it" is as true
 * of a pairing about to succeed as of one abandoned. Nothing tells the reconcile that a pairing is running, so time does:
 * a context is deleted only after it was first seen unnamed and is still unnamed {@link SWEEP_GRACE_MS} later, longer
 * than any pairing lives. The first sighting is a record (`seen`), so the grace survives a restart. The grace is read
 * from the phone's clock: a clock that jumps a day ahead mid-pairing can delete the pairing's empty context. Nothing
 * is lost (it held nothing), but that pairing's grant then fails and the person pairs again.
 *
 * **The intent before the delete.** `vta/contexts/delete/1.2` is written as an intent first, then sent without `force`
 * (so the VTA itself refuses a context its own counter finds anything in, ACL entries included) and without waiting for
 * consent. A delete held by an approval rule is recorded as held and never sent again. An intent left by a crash is
 * settled once the context is no longer listed; while it is listed, every check above runs again before any resend.
 *
 * @module connected-agents/agentContextSweep
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, getKeyed, listKeyed, putKeyed } from '../trust-tasks/module/keyedRecords'

import type { MemoryCount } from './memories'
import { AGENT_CONTEXT_PREFIX } from './memories'
import type { AgentConnection } from './types'

/** Longer than any pairing lives (its offer and its leftover record last a day at most). */
export const SWEEP_GRACE_MS = 24 * 60 * 60 * 1000

const RECORD_TYPE = 'keyring/agent-context-sweep'
const SEEN = 'seen'
const INTENT = 'intent'

/** An ACL entry, as far as the sweep reads it: what it may act on. */
export type SweepAclEntry = { act?: { stated: string; contexts?: string[] }; scopes?: string[] }

export interface AgentContextSweepPorts {
  /** For the sweep's own records (`seen`, `intent`). */
  agent: Agent
  /** `vta/contexts/list`. */
  listContexts(): Promise<{ id: string }[]>
  /** The whole access list and whether the VTA answered only part of it (`VtaClient.listAclChecked`). */
  listEntries(): Promise<{ entries: SweepAclEntry[]; partial: boolean }>
  /** This phone's agent records. */
  records(): Promise<Pick<AgentConnection, 'contexts' | 'memoryContexts'>[]>
  /** The context's items (`countMemory`). */
  countItems(contextId: string): Promise<MemoryCount>
  /** `vta/contexts/delete/1.2` for one context, without `force`. Throws when refused or held. */
  deleteContext(contextId: string): Promise<void>
  /** Whether a thrown delete was held for consent; never resent. */
  isHeld(error: unknown): boolean
  clock: () => number
}

type Seen = { id: string; firstSeenAt: string }
type Intent = { id: string; writtenAt: string; heldAt?: string }

/** What one sweep did, by context id. */
export type SweepOutcome = {
  deleted: string[]
  /** Unnamed, waiting out the grace. */
  waiting: string[]
  /** Kept: named by an entry, a record or a sub-context, or holding items (or not countable). */
  kept: string[]
  /** A delete an approval rule holds: never resent. */
  held: string[]
  /** A delete that failed: tried again, after every check, at the next reconcile. */
  failed: string[]
  /** Why nothing was decided, when a listing failed or was partial. */
  skipped?: 'contexts' | 'entries' | 'partialEntries' | 'records'
}

const isAgentContext = (id: string) => id.startsWith(AGENT_CONTEXT_PREFIX) && !id.includes('/')

/**
 * Remove the context a pairing made for its agent, once the VTA has refused that pairing's grant (`PairingMachine`'s
 * `removeAgentContext`). No grace: the pairing that made it has ended, and its grant wrote no entry. Under the sweep's
 * own rules all the same: only an agent context by its prefix, only while its items are counted as none (a context
 * holding anything is a memory), and deleted without `force`, so the VTA refuses one an entry names. What is kept
 * here is the sweep's to decide later.
 */
export async function removeRefusedAgentContext(
  ports: Pick<AgentContextSweepPorts, 'countItems' | 'deleteContext'>,
  contextId: string
): Promise<'removed' | 'kept'> {
  if (!isAgentContext(contextId)) return 'kept'
  const items = await ports.countItems(contextId).catch((): MemoryCount => ({ ok: false }))
  // Only a count that is exactly none deletes: anything else, a count that is not a number included, keeps.
  if (!items.ok || items.complete !== true || items.count !== 0) return 'kept'
  await ports.deleteContext(contextId)
  return 'removed'
}

/** The sweep: see the module's comment for what it keeps, when it waits and how it deletes. */
export async function sweepAgentContexts(ports: AgentContextSweepPorts): Promise<SweepOutcome> {
  const outcome: SweepOutcome = { deleted: [], waiting: [], kept: [], held: [], failed: [] }
  const skip = (why: NonNullable<SweepOutcome['skipped']>) => ({ ...outcome, skipped: why })
  const { agent } = ports
  const now = ports.clock()

  let listed: string[]
  try {
    listed = (await ports.listContexts()).map((c) => c.id)
  } catch {
    return skip('contexts')
  }
  // An intent whose context is no longer listed is done (a crash after the delete, or another hand's), and so is the
  // sighting of a context that is gone.
  const present = new Set(listed)
  for (const intent of await listKeyed<Intent>(agent, RECORD_TYPE, INTENT))
    if (!present.has(intent.id)) await deleteKeyed(agent, RECORD_TYPE, INTENT, intent.id)
  for (const seen of await listKeyed<Seen>(agent, RECORD_TYPE, SEEN))
    if (!present.has(seen.id)) await deleteKeyed(agent, RECORD_TYPE, SEEN, seen.id)

  const candidates = listed.filter(isAgentContext)
  if (candidates.length === 0) return outcome

  let entries: SweepAclEntry[]
  try {
    const read = await ports.listEntries()
    if (read.partial) return skip('partialEntries')
    entries = read.entries
  } catch {
    return skip('entries')
  }
  let records: Pick<AgentConnection, 'contexts' | 'memoryContexts'>[]
  try {
    records = await ports.records()
  } catch {
    return skip('records')
  }
  const named = new Set<string>()
  for (const entry of entries) {
    entry.act?.contexts?.forEach((c) => named.add(c))
    entry.scopes?.forEach((c) => named.add(c))
  }
  for (const record of records) {
    record.contexts?.forEach((c) => named.add(c))
    record.memoryContexts?.forEach((c) => named.add(c))
  }

  for (const id of candidates) {
    if (named.has(id) || listed.some((other) => other.startsWith(`${id}/`))) {
      // Live: its clock starts again if it is ever unnamed.
      await deleteKeyed(agent, RECORD_TYPE, SEEN, id)
      outcome.kept.push(id)
      continue
    }
    const seen = await getKeyed<Seen>(agent, RECORD_TYPE, SEEN, id)
    if (!seen) {
      await putKeyed(agent, RECORD_TYPE, SEEN, id, { id, firstSeenAt: new Date(now).toISOString() } satisfies Seen)
      outcome.waiting.push(id)
      continue
    }
    if (now - Date.parse(seen.firstSeenAt) < SWEEP_GRACE_MS) {
      outcome.waiting.push(id)
      continue
    }
    const intent = await getKeyed<Intent>(agent, RECORD_TYPE, INTENT, id)
    if (intent?.heldAt) {
      outcome.held.push(id)
      continue
    }
    const items = await ports.countItems(id).catch((): MemoryCount => ({ ok: false }))
    // Only a count that is exactly none deletes: anything else, a count that is not a number included, keeps.
    if (!items.ok || items.complete !== true || items.count !== 0) {
      outcome.kept.push(id)
      continue
    }
    await putKeyed(agent, RECORD_TYPE, INTENT, id, { id, writtenAt: new Date(now).toISOString() } satisfies Intent)
    try {
      await ports.deleteContext(id)
    } catch (error) {
      if (ports.isHeld(error)) {
        await putKeyed(agent, RECORD_TYPE, INTENT, id, {
          id,
          writtenAt: new Date(now).toISOString(),
          heldAt: new Date(now).toISOString(),
        } satisfies Intent)
        outcome.held.push(id)
      } else outcome.failed.push(id)
      continue
    }
    await deleteKeyed(agent, RECORD_TYPE, INTENT, id)
    await deleteKeyed(agent, RECORD_TYPE, SEEN, id)
    outcome.deleted.push(id)
  }
  return outcome
}
