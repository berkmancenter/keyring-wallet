/**
 * One agent, one row (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md sections 1.1 and 4.2).
 *
 * An agent connected both ways has two records: an `AgentConnection` (its memory key `K_a`, the entry on the VTA's
 * access list) and an `HcpConnection` (a separate `did:key` with a grant). A verified link writes a field on each,
 * naming the other by id. This module reads those fields and builds the AI agents list: a linked pair is one row, drawn
 * where its agent-connect record stands, and never also as two rows.
 *
 * It reads records only. Verifying and writing a link, and the Revoke that ends both halves, are not here.
 *
 * @module connected-agents/linked/rows
 */
import type { AgentConnection } from '../types'
import type { HcpConnection } from '../hcp/types'

import { hcpHandle, hcpStatusKept } from '../hcp/status'

/** One row of the AI agents list. */
export type AiAgentRow =
  | { kind: 'base'; record: AgentConnection }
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

/**
 * The AI agents list. With the switch off, every record is its own row: agent-connect records first, then HCP
 * connections, each in its store's order. With it on, a linked pair is one `linked` row in its agent-connect record's
 * place, and its HCP connection is not drawn again.
 */
export function aiAgentRows(
  records: readonly AgentConnection[],
  connections: readonly HcpConnection[],
  linkedOn: boolean
): AiAgentRow[] {
  const rows: AiAgentRow[] = []
  const joined = new Set<string>()
  for (const record of records) {
    // A connection names one record (`agentLink`), so at most one record here can be joined to it.
    const connection = linkedOn ? connections.find((c) => isLinkedPair(record, c)) : undefined
    if (connection) {
      joined.add(hcpHandle(connection))
      rows.push({ kind: 'linked', record, connection })
    } else {
      rows.push({ kind: 'base', record })
    }
  }
  for (const connection of connections) {
    if (!joined.has(hcpHandle(connection))) rows.push({ kind: 'hcp', connection })
  }
  return rows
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
