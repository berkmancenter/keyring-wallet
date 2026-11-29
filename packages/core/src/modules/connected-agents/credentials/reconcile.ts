/**
 * The reconcile of given credentials, and telling the agent (step 7.23; docs/briefs/2026-11-29-agent-connect-7.23.md,
 * part K23-d). `reconcileGivenCredentials(ports)` is one more `step` in `services.ts`'s `reconcileOnce`, after the
 * entry reads, and runs only with the P1 switch on (`isAgentRoomsEnabled()`, ruling 9).
 *
 * For each local record (`givenStore.ts`):
 *
 * - **The vault's status**, from `vault/credentials/query/0.1`: `revoked`, or `expired` (or the record's `validUntil`
 *   passed by the phone's clock), or a `lifecycle` other than `active`, removes the item. `unknown`, and a
 *   credential the listing does not name, change nothing.
 * - **Removing it** (ruling 4's interim (a)): an intent first, keyed `credential-removed|<agentId>|<key>`; then the
 *   item is overwritten with the marker envelope (`markRevoked`) at its current `expectedVersion`; then the local
 *   record is marked `removed`; then the agent is told (ruling 5's interim (a): one `keyring/chat/1.0` message with
 *   §6's words, through `AgentControl.sendCredentialRemoved`, itself intent first and resent by `resendPending`); then
 *   the intent is removed. Not atomic (§3.15): each step is re-runnable. A marker already written is not written
 *   again, and an intent left by a crash between the marker and the message is told on the next run, once.
 * - **Changed** (ruling 6's interim (a)): an item whose value's digest is not the one Keyring wrote, and is not
 *   Keyring's marker for that credential, is `changed`, and is never overwritten. A credential revoked or expired is
 *   still marked when its item was changed: removing the content wins over keeping the agent's edit.
 * - **An agent revoked or expired** still has its items marked (the memory outlives the entry); a revoked one (or one
 *   being revoked, pairing or not finished) is never sent a message.
 *
 * Decided here (recorded in the PR):
 * - An item that is gone (the key read as absent) is `changed`: the agent deleted what Keyring wrote.
 * - A vault `lifecycle` of `archived` or `deleted` is removed as `revoked`: ruling 4's marker has only two reasons, and
 *   the credential is no longer one the owner holds to give.
 * - A revoked or expired credential whose item was changed into something that is not an envelope for it: the marker
 *   needs the envelope's `format`, `issuer` and `givenFor`, which the local record does not hold (it keeps no claim
 *   and no presentation), so the item is deleted with `vta/memory/delete/0.3` (ruling 4's option (b) for this case
 *   alone) and the marker is kept on the phone, in the local record. The content is removed either way.
 * - With no way to tell the agent yet (`tell` absent: the chat's control is built by `ConnectedAgentsRoot`, which no
 *   part of 7.23 writes), the removal intent stays, and the agent is told at the first reconcile that has one.
 *
 * @module connected-agents/credentials/reconcile
 */

import type { Agent } from '@credo-ts/core'

import { deleteKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import type { AgentConnection } from '../types'
import { envelopeText, markRevoked, readEnvelope, type MarkReason } from './envelope'
import type { GiveVta } from './give'
import { GIVEN_RECORD_TYPE, givenKey, valueDigest, type GivenCredential, type GivenCredentialPort } from './givenStore'

/** What the vault's query says of one credential (`CredentialDescriptor`'s `status` and `lifecycle`). */
export interface VaultStatus {
  status: 'valid' | 'expired' | 'revoked' | 'unknown'
  lifecycle?: 'active' | 'archived' | 'deleted'
}

/** An item's state for frame 46. */
export type GivenItemState = 'valid' | 'revoked' | 'expired' | 'changed'

/** A removal begun and not yet told (the brief's `credential-removed|<agentId>|<key>`). */
export interface RemovalIntent {
  agentId: string
  memoryId: string
  key: string
  name: string
  reason: MarkReason
  /** ISO 8601. */
  at: string
}

export interface RemovalIntentPort {
  list(): Promise<RemovalIntent[]>
  put(intent: RemovalIntent): Promise<void>
  delete(intent: Pick<RemovalIntent, 'agentId' | 'memoryId' | 'key'>): Promise<void>
}

const REMOVAL_KIND = 'removal-intent'

/** The removal intent's key. */
export function removalKey(intent: Pick<RemovalIntent, 'agentId' | 'memoryId' | 'key'>): string {
  return `credential-removed|${intent.agentId}|${intent.memoryId}|${intent.key}`
}

/** {@link RemovalIntentPort} over the wallet's keyed records, beside the given records. */
export class RemovalIntentStore implements RemovalIntentPort {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<RemovalIntent[]> {
    return listKeyed<RemovalIntent>(this.agent, GIVEN_RECORD_TYPE, REMOVAL_KIND)
  }

  public put(intent: RemovalIntent): Promise<void> {
    return putKeyed(this.agent, GIVEN_RECORD_TYPE, REMOVAL_KIND, removalKey(intent), { ...intent })
  }

  public delete(intent: Pick<RemovalIntent, 'agentId' | 'memoryId' | 'key'>): Promise<void> {
    return deleteKeyed(this.agent, GIVEN_RECORD_TYPE, REMOVAL_KIND, removalKey(intent))
  }
}

export interface ReconcileGivenPorts {
  clock: () => number
  given: GivenCredentialPort
  intents: RemovalIntentPort
  connections: { get(agentId: string): Promise<AgentConnection | undefined> }
  vta: Pick<GiveVta, 'memoryGet' | 'memoryPut'> & {
    memoryDelete(item: { contextId: string; key: string }): Promise<void>
  }
  /** The vault's status of every credential it lists (`vault/credentials/query/0.1`). */
  statuses: () => Promise<ReadonlyMap<string, VaultStatus>>
  /** The chat line for one removal: {@link credentialRemovedText} with the memory's name. */
  removedText: (intent: RemovalIntent) => Promise<string>
  /** `AgentControl.sendCredentialRemoved`; absent until the chat's control is given to the reconcile. */
  tell?: (agentId: string, text: string, item: { memoryId: string; key: string }) => Promise<unknown>
  log?: (line: string) => void
}

/**
 * The chat line Keyring sends the agent (§6, "Telling the agent a credential was revoked"), in English: the agent
 * reads it, and the phone draws the same text with the Keyring mark. The expired line is PROPOSED English (ruling 7
 * words the expired item, not this line); both go to the UI/UX lane with U23-0's words.
 */
export function credentialRemovedText(credential: string, memory: string, reason: MarkReason): string {
  const what = reason === 'revoked' ? 'was revoked' : 'expired'
  return `Keyring: "${credential}" ${what}, so it has been removed from the memory "${memory}". Stop using what it said.`
}

/** The agent states a removal notice goes to (`control.ts` refuses the others too). */
const TOLD_STATES: ReadonlySet<AgentConnection['state']> = new Set(['active', 'expired'])

/** Why the item is to be removed, or `undefined` to keep it (`unknown` and an unlisted credential change nothing). */
export function removalReason(
  record: Pick<GivenCredential, 'validUntil'>,
  status: VaultStatus | undefined,
  now: number
): MarkReason | undefined {
  if (status?.status === 'revoked') return 'revoked'
  if (status?.status === 'expired') return 'expired'
  if (status && status.lifecycle !== undefined && status.lifecycle !== 'active') return 'revoked'
  const until = record.validUntil === undefined ? NaN : Date.parse(record.validUntil)
  if (!Number.isNaN(until) && now > until) return 'expired'
  return undefined
}

/** Tell the agent about one removal, if it may be told and there is a way to; the intent is removed once told. */
async function tellOnce(ports: ReconcileGivenPorts, intent: RemovalIntent): Promise<void> {
  const agent = await ports.connections.get(intent.agentId)
  if (!agent || !TOLD_STATES.has(agent.state)) {
    // Never told: a revoked agent (or one with no record) gets no message, and there is nothing left to do.
    await ports.intents.delete(intent)
    return
  }
  if (!ports.tell) return
  await ports.tell(intent.agentId, await ports.removedText(intent), { memoryId: intent.memoryId, key: intent.key })
  await ports.intents.delete(intent)
}

/**
 * Reconcile every credential this phone gave: mark the removed, tell their agents, and answer each item's state by
 * its given record's key (`givenKey`). With the switch off it reads nothing and answers nothing.
 */
export async function reconcileGivenCredentials(ports: ReconcileGivenPorts): Promise<Map<string, GivenItemState>> {
  const states = new Map<string, GivenItemState>()
  if (!isAgentRoomsEnabled()) return states

  // A removal left by a crash between its marker and its message is told first, once. Only one whose local record is
  // marked removed: an intent whose marker was never written (the put failed) is the record loop's below, which writes
  // the marker first, so the agent is never told an item was removed while it is still there.
  for (const intent of await ports.intents.list()) {
    const record = await ports.given.get(intent.agentId, intent.memoryId, intent.key)
    if (record && !record.removed) continue
    try {
      await tellOnce(ports, intent)
    } catch (error) {
      ports.log?.(`credential reconcile: telling ${intent.agentId} failed: ${(error as Error)?.message}`)
    }
  }

  const records = await ports.given.list()
  if (records.length === 0) return states
  const statuses = await ports.statuses()
  const now = ports.clock()
  for (const record of records) {
    const at = givenKey(record.agentId, record.memoryId, record.key)
    try {
      const state = await reconcileOne(ports, record, statuses.get(record.credentialId), now)
      states.set(at, state)
    } catch (error) {
      // One item failing (the VTA not answering) leaves the others; it is reconciled again at the next opening.
      ports.log?.(`credential reconcile: ${record.key} for ${record.agentId} failed: ${(error as Error)?.message}`)
    }
  }
  return states
}

async function reconcileOne(
  ports: ReconcileGivenPorts,
  record: GivenCredential,
  status: VaultStatus | undefined,
  now: number
): Promise<GivenItemState> {
  if (record.removed) return record.removed.reason
  const item = await ports.vta.memoryGet({ contextId: record.memoryId, key: record.key })
  const read = item ? readEnvelope(item.value) : undefined
  const isOwnMarker =
    read?.ok === true && read.envelope.revoked !== undefined && read.envelope.credentialId === record.credentialId
  const isOwn = item !== undefined && valueDigest(item.value) === record.digest

  const reason = removalReason(record, status, now)
  // Keyring writes a marker only once it removes, and then marks its record: a marker on an item not yet removed was
  // written by someone else, and is `changed`.
  if (!reason) return isOwn ? 'valid' : 'changed'

  const at = new Date(now).toISOString()
  const intent: RemovalIntent = {
    agentId: record.agentId,
    memoryId: record.memoryId,
    key: record.key,
    name: record.name,
    reason,
    at,
  }
  await ports.intents.put(intent)

  let digest = record.digest
  if (item && !isOwnMarker) {
    if (read?.ok === true && read.envelope.credentialId === record.credentialId) {
      const marker = envelopeText(markRevoked(read.envelope, at, reason))
      await ports.vta.memoryPut({
        contextId: record.memoryId,
        key: record.key,
        value: marker,
        expectedVersion: item.version,
      })
      digest = valueDigest(marker)
    } else {
      // Changed into something that is not an envelope for this credential: no marker can be built truthfully.
      await ports.vta.memoryDelete({ contextId: record.memoryId, key: record.key })
    }
  } else if (item && isOwnMarker) digest = valueDigest(item.value)

  await ports.given.put({ ...record, digest, removed: { at, reason } })
  await tellOnce(ports, intent)
  return reason
}
