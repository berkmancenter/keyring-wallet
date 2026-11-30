/**
 * The reconcile of given credentials, and telling the agent (docs/briefs/2026-11-29-agent-connect-7.23.md, part
 * K23-d; the plan's §3.15 "Rules": "Keyring reconciles at app start and when the details open, deletes or marks the
 * item ... and tells the agent in chat; it is not atomic").
 *
 * `reconcileGivenCredentials(ports)` is one step of `services.reconcile` (after the entries are read, with the P1
 * switch on only). For each local record (`givenStore.ts`) not marked yet:
 *
 * 1. **The vault's status**, from `vault/credentials/query/0.1` asked once per filter, never an empty one
 *    ({@link queryDescriptors}): `revoked`, or a `lifecycle` other than `active`, is removal for `revoked`; `expired`,
 *    or a `validUntil` (the record's or the vault's) the phone's clock has passed, is removal for `expired`. `valid`,
 *    `unknown` and a credential no answer lists change nothing.
 * 2. **Removal** (ruling 4's interim, a marker): the intent to tell the agent is written first, keyed
 *    `credential-removed|<agentId>|<memoryId>|<key>`, only for an `active` agent; then ruling 4's marker is `put` at the
 *    item's current version (no `expectedVersion` when the item is gone), unless the item already is a marker for that
 *    credential; then the local record is marked `removed`. Removing the content wins over keeping an agent's edit, so
 *    a changed item is marked too.
 * 3. **Not removed: the item's digest** (ruling 6's interim). The item read back with `memoryGet`; a value whose digest
 *    is not the record's (or no item at all) is `changed`, recorded as `changedAt` and never overwritten. The same
 *    value again clears it.
 * 4. **Telling the agent** (ruling 5's interim): for each intent whose record is marked, one chat line with §6's words
 *    through `AgentControl.sendCredentialRemoved`, whose own intent the chat's `resendPending` sends again. Once the
 *    control has taken it, this intent is removed. With no control bound yet, it waits for the next reconcile.
 *
 * Every step can be re-run: a marker already written is not written again, an item already marked is not looked at
 * again, and an intent is removed only once the control holds the line. A revoked agent's items are marked (the memory
 * outlives the entry) and no message is sent to it: no intent is written for an agent not `active`, and one left from
 * before is dropped once the agent is revoked.
 *
 * Decided here (each is in the PR):
 * - A `lifecycle` of `archived` or `deleted` marks the item `revoked`: the envelope's marker has two reasons (K23-b),
 *   and "revoked" is the one that says the credential is not to be used.
 * - An item gone from the memory (the agent deleted it) is `changed`, not valid: it no longer holds what Keyring wrote.
 * - Only an `active` agent, not past its expiry, is told: an expired one cannot read the memory until Extend, and then
 *   reads the marker under the same key.
 * - The intent key carries the memory as well as the item key the brief names, so one credential in two of an agent's
 *   memories is two lines, each naming its memory.
 * - The chat line for an expired credential is PROPOSED English (ruling 7): §6 words only the revoked one.
 * - The query is never sent with an empty filter (K23-d-Q). vta 0.87.2 (`bf35b6787`, vta-vault `query.rs` `search`)
 *   refuses one before any read (the 0.1 bundle's `filterRequired`), and the query has no per-id filter. The services
 *   ask it with `AGENT_CARD_QUERIES`' filters ({@link GIVEN_STATUS_FILTERS}), each with `includeArchived` and
 *   `includeDeleted`, and read the answers by id. `vault/credentials/get/0.2` is not used here: its answer is `format`
 *   and the body only, with no `status` or `lifecycle` (`cred_vault.rs` `get_0_2_response`; the 0.2 bundle's response
 *   schema).
 * - At that build the query never lists a `revoked` or `expired` credential (`query.rs` `is_excluded_status`, §14
 *   invariant 5), so the vault's `revoked` reaches this step only from a VTA that lists it. On 0.87.2 an archived or
 *   deleted credential (through the two modifiers) and the clock mark the item. A credential no answer lists, which
 *   includes one whose purpose and type no filter names, changes nothing: absence is never removal.
 *
 * @module connected-agents/credentials/reconcile
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import { statusOf } from '../status'
import type { AgentConnection } from '../types'
import {
  type CredentialEnvelope,
  ENVELOPE_TYPE,
  ENVELOPE_VERSION,
  envelopeText,
  type MarkReason,
  markRevoked,
  readEnvelope,
} from './envelope'
import type { CredentialMemoryPort } from './give'
import { type GivenCredential, type GivenStore, valueDigest } from './givenStore'

/** `vault/credentials/query/0.1`, the version vta 0.87.2 serves (and `vtiCardVault.ts` sends). */
export const VAULT_CREDENTIALS_QUERY_01 = 'https://trusttasks.org/spec/vault/credentials/query/0.1'

/** One credential's descriptor, as the query answers it (its bundle's `CredentialDescriptor`), the members read here. */
export type VaultDescriptor = {
  /** `valid`, `expired`, `revoked` or `unknown`. */
  status?: string
  /** `active`, `archived` or `deleted`. */
  lifecycle?: string
  validUntil?: string
}

/** One query's filter: the members of a `vault/credentials/query/0.1` payload that pick what it lists. */
export type VaultQueryFilter = Readonly<Record<string, string>>

/**
 * The query's members the VTA scans on (vta-vault `query.rs` `CredentialQuery::is_empty`; the 0.1 bundle: "At least
 * one of `type`, `communityDid`, `issuerDid`, `purpose` or `status` MUST be present"). `subjectDid`, `includeArchived`
 * and `includeDeleted` do not count.
 */
const SCANNED_MEMBERS = ['type', 'communityDid', 'issuerDid', 'purpose', 'status'] as const

/** Whether `filter` sets a member the VTA scans on, to a non-empty string: a query it does not refuse as empty. */
export function isFilteredQuery(filter: Readonly<Record<string, unknown>>): boolean {
  return SCANNED_MEMBERS.some((member) => typeof filter[member] === 'string' && filter[member] !== '')
}

/**
 * The filters the reconcile's queries are sent with: `AGENT_CARD_QUERIES`' (`vtiCardVault.ts`), the ones that find
 * every community card the agent keeps, by purpose and by type. They are kept here, equal to that list (a test holds
 * them so), so connected-agents does not load the trust-tasks vault module at runtime.
 */
export const GIVEN_STATUS_FILTERS: readonly VaultQueryFilter[] = [
  { purpose: 'membership' },
  { purpose: 'role' },
  { purpose: 'endorsement' },
  { type: 'AuthorityCredential' },
]

/**
 * The vault's descriptors of `credentialIds`: one `vault/credentials/query/0.1` per filter, each with `includeArchived`
 * and `includeDeleted` so an archived or deleted credential is listed with its `lifecycle`. A filter with no scanned
 * member is never sent: it throws before any query. The answers are read by id, the first listing of an id kept, and
 * an id not asked for is dropped. A query that does not answer throws.
 */
export async function queryDescriptors(
  task: (type: string, payload: Record<string, unknown>) => Promise<unknown>,
  filters: readonly VaultQueryFilter[],
  credentialIds: readonly string[]
): Promise<Map<string, VaultDescriptor>> {
  const out = new Map<string, VaultDescriptor>()
  const wanted = new Set(credentialIds)
  if (wanted.size === 0) return out
  if (!filters.every(isFilteredQuery)) throw new Error('an unfiltered vault query is never sent')
  for (const filter of filters) {
    const answer = await task(VAULT_CREDENTIALS_QUERY_01, { ...filter, includeArchived: true, includeDeleted: true })
    for (const [id, descriptor] of descriptorsOf(answer)) {
      if (wanted.has(id) && !out.has(id)) out.set(id, descriptor)
    }
  }
  return out
}

/** The descriptors of a query's answer, by credential id. */
export function descriptorsOf(answer: unknown): Map<string, VaultDescriptor> {
  const out = new Map<string, VaultDescriptor>()
  const list = isObject(answer) && Array.isArray(answer.credentials) ? answer.credentials : []
  for (const raw of list) {
    if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) continue
    out.set(raw.id, {
      ...(typeof raw.status === 'string' ? { status: raw.status } : {}),
      ...(typeof raw.lifecycle === 'string' ? { lifecycle: raw.lifecycle } : {}),
      ...(typeof raw.validUntil === 'string' ? { validUntil: raw.validUntil } : {}),
    })
  }
  return out
}

/** Whether a given credential is to be removed from its memory at `now`, and why; undefined when it stays. */
export function removalReason(
  descriptor: VaultDescriptor | undefined,
  record: Pick<GivenCredential, 'validUntil'>,
  now: number
): MarkReason | undefined {
  if (descriptor?.status === 'revoked') return 'revoked'
  if (descriptor?.lifecycle !== undefined && descriptor.lifecycle !== 'active') return 'revoked'
  if (descriptor?.status === 'expired') return 'expired'
  for (const until of [record.validUntil, descriptor?.validUntil]) {
    const at = until === undefined ? NaN : Date.parse(until)
    if (Number.isFinite(at) && now > at) return 'expired'
  }
  return undefined
}

/**
 * The removal lines whose words §6 does not have yet, by reason, each with the ruling it waits on. They are the text
 * the agent reads, not locale strings, so `PROPOSED_COPY` (locale keys only) does not list them. A test reads §6:
 * a reason not listed here builds §6's line word for word, and a listed one that §6 now quotes fails until it leaves
 * this list (with its words changed to the plan's, if they differ).
 */
export const PROPOSED_REMOVED_LINES: Readonly<Partial<Record<MarkReason, string>>> = {
  expired: 'ruling 7 (7.23 brief, UI/UX lane): PROPOSED English; §6 words only the revoked line',
}

/**
 * The chat line telling the agent (§6, "Telling the agent a credential was revoked"). The expired line is PROPOSED
 * English (ruling 7, listed in {@link PROPOSED_REMOVED_LINES}). It is the text the agent reads, so it is not a locale
 * string.
 */
export function removedLineText(credential: string, memory: string, reason: MarkReason): string {
  return reason === 'revoked'
    ? // §6's words (plan §6, "Telling the agent a credential was revoked"); a test holds them to the plan.
      `Keyring: "${credential}" was revoked, so it has been removed from the memory "${memory}". Stop using what it said.`
    : // PROPOSED English (ruling 7): §6 has no expired line. Listed in PROPOSED_REMOVED_LINES.
      `Keyring: "${credential}" has expired, so it has been removed from the memory "${memory}". Stop using what it said.`
}

/** A line owed to the agent: written before the marker, removed once the chat's control holds the line. */
export type RemovalIntent = {
  agentId: string
  memoryId: string
  key: string
  credentialId: string
  reason: MarkReason
  /** The line, fixed when the intent is written, so every retry sends the same words. */
  text: string
  /** ISO 8601. */
  at: string
}

export const removalIntentKey = (agentId: string, memoryId: string, key: string): string =>
  `credential-removed|${agentId}|${memoryId}|${key}`

export interface RemovalIntentStore {
  list(): Promise<RemovalIntent[]>
  put(intent: RemovalIntent): Promise<void>
  /** Absent is a no-op. */
  remove(agentId: string, memoryId: string, key: string): Promise<void>
}

const REMOVAL_RECORD_TYPE = 'keyring/credential-removed'
const REMOVAL_KIND = 'intent'

export class KeyedRemovalIntentStore implements RemovalIntentStore {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<RemovalIntent[]> {
    return listKeyed<RemovalIntent>(this.agent, REMOVAL_RECORD_TYPE, REMOVAL_KIND)
  }

  public put(intent: RemovalIntent): Promise<void> {
    return putKeyed(
      this.agent,
      REMOVAL_RECORD_TYPE,
      REMOVAL_KIND,
      removalIntentKey(intent.agentId, intent.memoryId, intent.key),
      intent as unknown as Record<string, unknown>
    )
  }

  public remove(agentId: string, memoryId: string, key: string): Promise<void> {
    return deleteKeyed(this.agent, REMOVAL_RECORD_TYPE, REMOVAL_KIND, removalIntentKey(agentId, memoryId, key))
  }
}

/** The chat's sender (`AgentControl.sendCredentialRemoved`): it writes its own intent before it sends. */
export type TellAgent = (
  agentId: string,
  text: string,
  item: { memoryId: string; itemKey: string }
) => Promise<{ result: string }>

export type ReconcileGivenPorts = {
  clock: () => number
  connections: { list(): Promise<AgentConnection[]> }
  given: GivenStore
  /**
   * The vault's descriptors (`vault/credentials/query/0.1`, filtered: {@link queryDescriptors}), by id. Throws when the
   * VTA does not answer.
   */
  descriptors(credentialIds: string[]): Promise<ReadonlyMap<string, VaultDescriptor>>
  memory: Pick<CredentialMemoryPort, 'get' | 'put'>
  /** A memory's name, for the line; its id when the name is not known. */
  memoryName(memoryId: string): Promise<string | undefined>
  intents: RemovalIntentStore
  /** Undefined while the chat's control is not bound: the intents wait for the next reconcile. */
  tell?: TellAgent
}

/** What one run did, each entry `<agentId>|<memoryId>|<credentialId>`. */
export type ReconcileGivenOutcome = {
  marked: string[]
  changed: string[]
  told: string[]
  /** Lines owed and not handed to the control this run (no control, or the call failed). */
  waiting: string[]
}

const labelOf = (r: { agentId: string; memoryId: string; credentialId: string }) =>
  `${r.agentId}|${r.memoryId}|${r.credentialId}`

/** The agent's being told is for an `active` agent not past its expiry only. */
const tellable = (record: AgentConnection | undefined, now: number): record is AgentConnection =>
  record !== undefined && record.state === 'active' && statusOf(record, now) !== 'expired'

/** Ruling 4's marker for the record, built from what the record keeps (never from an item the agent may have edited). */
function markerOf(record: GivenCredential, at: string, reason: MarkReason): string {
  const base: CredentialEnvelope = {
    type: ENVELOPE_TYPE,
    version: ENVELOPE_VERSION,
    credentialId: record.credentialId,
    name: record.name,
    format: record.format,
    issuer: record.issuer,
    claims: {},
    audience: record.audience,
    givenAt: record.givenAt,
    givenFor: record.givenFor,
  }
  return envelopeText(markRevoked(base, at, reason))
}

/** Whether `value` is already ruling 4's marker for `credentialId`. */
function isMarkerFor(value: string, credentialId: string): boolean {
  const read = readEnvelope(value)
  return read.ok && read.envelope.revoked !== undefined && read.envelope.credentialId === credentialId
}

/** One run of the reconcile; see the module's steps. A failure on one record leaves it for the next run. */
export async function reconcileGivenCredentials(ports: ReconcileGivenPorts): Promise<ReconcileGivenOutcome> {
  const outcome: ReconcileGivenOutcome = { marked: [], changed: [], told: [], waiting: [] }
  const now = ports.clock()
  const agents = new Map((await ports.connections.list()).map((r) => [r.id, r]))
  const live = (await ports.given.list()).filter((g) => !g.removed)

  // 1. The vault's status, the same queries for every credential still in a memory. No answer: only the clock decides.
  let descriptors: ReadonlyMap<string, VaultDescriptor> = new Map()
  if (live.length > 0) {
    try {
      descriptors = await ports.descriptors([...new Set(live.map((g) => g.credentialId))])
    } catch {
      // The VTA did not answer: the phone's clock still marks what has expired.
    }
  }

  const names = new Map<string, string>()
  const nameOf = async (memoryId: string) => {
    if (!names.has(memoryId)) names.set(memoryId, (await ports.memoryName(memoryId).catch(() => undefined)) ?? memoryId)
    return names.get(memoryId) as string
  }

  for (const record of live) {
    try {
      const item = await ports.memory.get({ contextId: record.memoryId, key: record.key })
      const reason = removalReason(descriptors.get(record.credentialId), record, now)
      if (reason) {
        // 2. Removal: the intent first, then the marker, then the local record.
        const at = new Date(now).toISOString()
        if (tellable(agents.get(record.agentId), now)) {
          await ports.intents.put({
            agentId: record.agentId,
            memoryId: record.memoryId,
            key: record.key,
            credentialId: record.credentialId,
            reason,
            text: removedLineText(record.name, await nameOf(record.memoryId), reason),
            at,
          })
        }
        let value = item?.value
        if (value === undefined || !isMarkerFor(value, record.credentialId)) {
          value = markerOf(record, at, reason)
          await ports.memory.put({
            contextId: record.memoryId,
            key: record.key,
            value,
            ...(item ? { expectedVersion: item.version } : {}),
          })
        }
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { changedAt: _changedAt, ...kept } = record
        await ports.given.put({ ...kept, removed: { at, reason }, digest: valueDigest(value) })
        outcome.marked.push(labelOf(record))
        continue
      }
      // 3. Not removed: the item still holds what Keyring wrote, or it is changed (never overwritten).
      const ours = item !== undefined && valueDigest(item.value) === record.digest
      if (ours && record.changedAt) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { changedAt: _changedAt, ...kept } = record
        await ports.given.put(kept)
      } else if (!ours) {
        if (!record.changedAt) await ports.given.put({ ...record, changedAt: new Date(now).toISOString() })
        outcome.changed.push(labelOf(record))
      }
    } catch {
      // No answer, or a version race with the agent's own write: this record is looked at again next run.
    }
  }

  // 4. The lines owed, for every record marked by now (this run's or an earlier run's).
  for (const intent of await ports.intents.list()) {
    const agent = agents.get(intent.agentId)
    const label = labelOf(intent)
    if (!agent || agent.state === 'revoked' || agent.state === 'revoking') {
      // No message to a revoked agent (or one no longer on this phone).
      await ports.intents.remove(intent.agentId, intent.memoryId, intent.key).catch(() => undefined)
      continue
    }
    const record = await ports.given.get(intent.agentId, intent.memoryId, intent.credentialId)
    if (!record || Date.parse(record.givenAt) > Date.parse(intent.at)) {
      // Given again since (a re-give overwrote the marker), or no record: nothing is owed any more.
      await ports.intents.remove(intent.agentId, intent.memoryId, intent.key).catch(() => undefined)
      continue
    }
    if (!record.removed) continue // the marker is not written yet: told only once it is
    if (!ports.tell) {
      outcome.waiting.push(label)
      continue
    }
    try {
      await ports.tell(intent.agentId, intent.text, { memoryId: intent.memoryId, itemKey: intent.key })
      // The control holds the line now (its own intent, resent by `resendPending`), or refused it as not active.
      await ports.intents.remove(intent.agentId, intent.memoryId, intent.key)
      outcome.told.push(label)
    } catch {
      outcome.waiting.push(label)
    }
  }
  return outcome
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
