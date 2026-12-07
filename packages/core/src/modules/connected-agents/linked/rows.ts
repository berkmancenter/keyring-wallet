/**
 * One agent, one row (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md sections 1.1 and 4.2).
 *
 * An agent connected both ways has two records: an `AgentConnection` (its memory key `K_a`, the entry on the VTA's
 * access list) and an `HcpConnection` (a separate `did:key` with a grant). A verified link writes a field on each,
 * naming the other by id. This module reads those fields and builds the AI agents list: a linked pair is one row, drawn
 * where its agent-connect record stands, and never also as two rows.
 *
 * **The binding (12-05).** An agent that holds an HCP identity says so itself: its signed `keyring/agent/hcp-binding/1.0`
 * (`../chat/control.ts`) is stored on its agent-connect record as `hcpBinding`. An HCP connection whose client
 * (`connection.id`, the client's VID) is a record's bound `hcpDid`, on the same VTA, belongs to that record
 * ({@link boundRecordOf}): it is joined at read time, and nothing is written on the HCP side. Decided: one plugin keeps one
 * HCP identity per VTA on a computer, so two of the person's agents can bind the same `hcpDid`; the connection then
 * belongs to the newest binding (latest `boundAt`) among records whose access has not ended (`active`, and not
 * `accessEnded` by `../driver.ts`). A binding of a revoked, expired, ended, revoking, unfinished or pairing record never
 * counts, and one connection is never joined to two rows. The binding join is on for everyone; the linked switch
 * (`./linkedFlag.ts`) gates only the pair of link fields above, which nothing writes yet.
 *
 * It reads records only. Verifying and writing a link, and the Revoke that ends both halves, are not here.
 *
 * @module connected-agents/linked/rows
 */
import type { AgentConnection } from '../types'
import type { HcpConnection } from '../hcp/types'

import { accessEnded } from '../driver'
import { hcpHandle, hcpStatusKept, hcpStatusLive } from '../hcp/status'

/** One row of the AI agents list. */
export type AiAgentRow =
  /** `bound`: the HCP connections its binding joined to it ({@link boundRecordOf}), not drawn as rows of their own. */
  | { kind: 'base'; record: AgentConnection; bound?: HcpConnection[] }
  | { kind: 'hcp'; connection: HcpConnection }
  /** Both records of one agent, joined by a verified link. */
  | { kind: 'linked'; record: AgentConnection; connection: HcpConnection }

/** Where one half of a Revoke stands. */
export type HalfState = 'ended' | 'pending' | 'refused' | 'unreachable'

/** The one status a linked row shows, read from both halves. */
export type LinkedStatus =
  /** Both halves are connected. */
  | { state: 'connected' }
  /** The term ran out on either half. */
  | { state: 'expired' }
  /** A Revoke started and not both halves have ended. */
  | { state: 'revoking'; grant: HalfState; entry: HalfState }
  /** Both halves ended. */
  | { state: 'revoked' }

/**
 * Whether the two records point at each other. Both fields must be set, each naming the other, and the two records
 * must be on the same VTA when both say which. A field on one side only is not a link: the two stay two rows.
 */
export function isLinkedPair(record: AgentConnection, connection: HcpConnection): boolean {
  if (record.hcpLink?.hcpId !== hcpHandle(connection)) return false
  if (connection.agentLink?.agentId !== record.id) return false
  if (connection.vtaDid !== undefined && connection.vtaDid !== record.vtaDid) return false
  return true
}

/** Whether `record`'s binding counts at `now`: its access has not ended (`active`, and not ended by `accessEnded`). */
function bindingCounts(record: AgentConnection, now: number): boolean {
  return record.state === 'active' && !accessEnded(record, now)
}

/**
 * The agent-connect record an HCP connection belongs to by a binding, or undefined: among the records whose binding
 * counts at `now` and names the connection's client (`connection.id`), on the same VTA when the connection says which,
 * the one bound last (latest `boundAt`; the first in `records` on a tie). One record at most, so the connection is
 * never joined to two rows. Only `id` and `vtaDid` are read, so a memory-access request's client VID and VTA find its
 * agent by the same rule (`../../trust-tasks/screens/ownAgentReaders.ts`).
 */
export function boundRecordOf(
  connection: Pick<HcpConnection, 'id' | 'vtaDid'>,
  records: readonly AgentConnection[],
  now: number
): AgentConnection | undefined {
  let found: { record: AgentConnection; at: number } | undefined
  for (const record of records) {
    const binding = record.hcpBinding
    if (!binding || binding.hcpDid !== connection.id || !bindingCounts(record, now)) continue
    if (connection.vtaDid !== undefined && connection.vtaDid !== record.vtaDid) continue
    const at = Date.parse(binding.boundAt)
    if (!found || at > found.at) found = { record, at }
  }
  return found?.record
}

/**
 * Whether an HCP connection belongs to one of `records` by a binding at `now` ({@link boundRecordOf}): then the AI
 * agents list draws it as that agent's, never as a row of its own. For any screen that lists HCP connections apart.
 */
export function isJoinedToAgent(connection: HcpConnection, records: readonly AgentConnection[], now: number): boolean {
  return boundRecordOf(connection, records, now) !== undefined
}

/**
 * The AI agents list. Agent-connect records first, then HCP connections, each in its store's order. An HCP connection
 * a binding joins to a record (for everyone, {@link boundRecordOf}) is that record's (`bound` on its row) and is not
 * drawn again. With the linked switch on, a linked pair is also one `linked` row in its agent-connect record's place,
 * and its HCP connection is not drawn again.
 */
export function aiAgentRows(
  records: readonly AgentConnection[],
  connections: readonly HcpConnection[],
  linkedOn: boolean,
  now: number
): AiAgentRow[] {
  const rows: AiAgentRow[] = []
  const joined = new Set<string>()
  // Each connection a binding joins, by the id of the one record it belongs to.
  const bound = new Map<string, HcpConnection[]>()
  for (const connection of connections) {
    const owner = boundRecordOf(connection, records, now)
    if (owner) bound.set(owner.id, [...(bound.get(owner.id) ?? []), connection])
  }
  for (const record of records) {
    // A connection names one record (`agentLink`), so at most one record here can be joined to it.
    const connection = linkedOn ? connections.find((c) => isLinkedPair(record, c)) : undefined
    const mine = bound.get(record.id) ?? []
    for (const c of mine) joined.add(hcpHandle(c))
    if (connection) {
      joined.add(hcpHandle(connection))
      rows.push({ kind: 'linked', record, connection })
    } else {
      rows.push(mine.length > 0 ? { kind: 'base', record, bound: mine } : { kind: 'base', record })
    }
  }
  for (const connection of connections) {
    if (!joined.has(hcpHandle(connection))) rows.push({ kind: 'hcp', connection })
  }
  return rows
}

/** The profile access an agent has now through its bound HCP connection, for its details. */
export type ProfileAccess = {
  /** The live connection whose grant would end. */
  connection: HcpConnection
  /** When that grant ends (an ISO instant), or undefined when it has no end (kept connected). */
  until?: string
}

/**
 * The profile access of agent `agentId` at `now`: a live HCP connection ({@link hcpStatusLive}) the binding joins to
 * it ({@link boundRecordOf}), the one ending last, or undefined when it has none. A revoked or expired connection is
 * still the agent's (it is not drawn as a row of its own) but gives no access.
 */
export function profileAccessOf(
  agentId: string,
  records: readonly AgentConnection[],
  connections: readonly HcpConnection[],
  now: number
): ProfileAccess | undefined {
  let found: ProfileAccess | undefined
  const ends = (access: ProfileAccess) => (access.until === undefined ? Infinity : Date.parse(access.until))
  for (const connection of connections) {
    if (boundRecordOf(connection, records, now)?.id !== agentId) continue
    const status = hcpStatusKept(connection, new Date(now))
    if (!hcpStatusLive(status)) continue
    const access: ProfileAccess =
      status.key === 'StatusConnectedUntil' ? { connection, until: status.params.time } : { connection }
    if (!found || ends(access) > ends(found)) found = access
  }
  return found
}

/**
 * The status of a linked row, from what each record holds. A half has ended when its record says so: the grant's
 * `revokedAt`, the entry's `revoked` state. `lastTry` is what the last Revoke of each half came to, while it has not
 * ended; without it, a half not yet ended reads `pending`.
 *
 * It never says `revoked` until both halves have ended.
 */
export function linkedStatus(
  record: AgentConnection,
  connection: HcpConnection,
  now: Date,
  lastTry?: { grant?: HalfState; entry?: HalfState }
): LinkedStatus {
  const grantEnded = connection.revokedAt !== undefined
  const entryEnded = record.state === 'revoked'
  if (grantEnded && entryEnded) return { state: 'revoked' }
  const started = grantEnded || entryEnded || record.state === 'revoking' || lastTry !== undefined
  if (started) {
    return {
      state: 'revoking',
      grant: grantEnded ? 'ended' : (lastTry?.grant ?? 'pending'),
      entry: entryEnded ? 'ended' : (lastTry?.entry ?? 'pending'),
    }
  }
  const entryExpired =
    record.state === 'expired' || (record.expiresAt !== undefined && Date.parse(record.expiresAt) <= now.getTime())
  if (entryExpired || hcpStatusKept(connection, now).key === 'StatusExpired') return { state: 'expired' }
  return { state: 'connected' }
}
