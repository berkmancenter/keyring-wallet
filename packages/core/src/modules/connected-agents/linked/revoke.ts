/**
 * The combined Revoke for an agent linked both ways (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md
 * section 1.2), over the two revokes that already exist:
 *
 * 1. The grant first: `revokeHcpGrant` (`../hcp/revoke.ts`), so the agent loses what it can read about the person
 *    before its memories and rooms.
 * 2. The access entry second: `revokeAgentConnection` (`../revoke.ts`), always tried, whatever the grant answered
 *    (refused, unreachable, not yet issued, ambiguous) and even if the grant's call threw.
 *
 * Each half is kept on its own record, as each function keeps it today (`revokedAt` on the HCP record, `state` on the
 * agent-connect record), so after a restart the records say what ended. "Try again" is the same call: a half that
 * already ended is not sent again.
 *
 * A record with no link is revoked by its own function only. Here that means an agent-connect record that is not one
 * half of a linked pair (or the linked switch is off, or HCP is off): only its entry is revoked, and its grant half
 * reads `ended`, since it has no grant to end.
 *
 * One combined Revoke per agent at a time: a second call while one runs gets the running one's promise (the same
 * answer), and sends nothing of its own.
 *
 * @module connected-agents/linked/revoke
 */
import type { HcpRevokeDeps, HcpRevokeResult } from '../hcp/revoke'
import type { HcpConnection } from '../hcp/types'
import type { RevokeDeps, RevokeOutcome } from '../revoke'
import type { AgentConnection } from '../types'

import { revokeHcpGrant } from '../hcp/revoke'
import { hcpHandle } from '../hcp/status'
import { revokeAgentConnection } from '../revoke'
import { isLinkedAgentsEnabled } from './linkedFlag'
import { isLinkedPair, type HalfState } from './rows'

/** Where each half stands after a combined Revoke: what the Revoke sheet draws. */
export type LinkedRevokeAnswer = { grant: HalfState; entry: HalfState }

/** The deps of each half, as the screens already build them. */
export interface LinkedRevokeDeps {
  /** The agent-connect half: `revokeAgentConnection`'s deps (`useRevokeDeps()`). */
  base: RevokeDeps<AgentConnection>
  /** The HCP half: `revokeHcpGrant`'s deps (as `useHcpActions()` builds them). Absent with HCP off: nothing is linked. */
  hcp?: HcpRevokeDeps
}

/**
 * One half's answer as a {@link HalfState}. `undefined` is a call that threw.
 *
 * The grant (`HcpRevokeResult`):
 * - `ok` (the record has `revokedAt`): `ended`;
 * - refused by the VTA (`RevokeRefused`): `refused`;
 * - `unreachable`: `unreachable`;
 * - nothing was sent: not yet issued (`RevokeNotYetIssued`), can't tell which grant (`RevokeGrantAmbiguous`), no record
 *   (`missing`), HCP off (`off`), made through another VTA (`otherVta`): `pending`. The grant has not ended and the
 *   VTA did not refuse anything.
 *
 * The entry (`RevokeOutcome`):
 * - `revoked`: `ended`;
 * - `unreachable`: `unreachable`;
 * - `notConfirmed`, whatever the reason: `pending`. Its own screens say "Revoke not confirmed": the entry may still be
 *   there, and no reason is a plain refusal.
 *
 * A call that threw: `pending` (not ended, nothing known).
 */
export function halfState(answer: HcpRevokeResult | RevokeOutcome | undefined): HalfState {
  if (answer === undefined) return 'pending'
  if ('kind' in answer) {
    if (answer.kind === 'revoked') return 'ended'
    if (answer.kind === 'unreachable') return 'unreachable'
    return 'pending'
  }
  if (answer.ok) return 'ended'
  if ('unreachable' in answer) return 'unreachable'
  if ('refused' in answer && answer.message.key === 'RevokeRefused') return 'refused'
  return 'pending'
}

/** The combined Revoke running now, by the agent-connect store and the agent's id. */
const running = new WeakMap<object, Map<string, Promise<LinkedRevokeAnswer>>>()

/** The last answer of each agent's combined Revoke, by the agent-connect store and the agent's id. In memory only. */
const lastTries = new WeakMap<object, Map<string, LinkedRevokeAnswer>>()
const listeners = new Set<() => void>()

/**
 * The last combined Revoke's answer for this agent, kept in memory until the app restarts, or undefined. `store` is the
 * agent-connect store of the deps it ran with (`useRevokeDeps().store`).
 */
export function lastLinkedTry(store: object, agentId: string): LinkedRevokeAnswer | undefined {
  return lastTries.get(store)?.get(agentId)
}

/** Be told when a combined Revoke ends (for `useSyncExternalStore`). Answers the unsubscribe. */
export function subscribeLinkedTries(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function keep(store: object, agentId: string, answer: LinkedRevokeAnswer): void {
  let mine = lastTries.get(store)
  if (!mine) lastTries.set(store, (mine = new Map()))
  mine.set(agentId, answer)
  for (const listener of listeners) listener()
}

/**
 * Revoke both halves of agent `agentId` (its agent-connect record's id): the grant, then the entry. Answers where each
 * half stands. Throws only when there is no agent-connect record of that id; nothing is sent then.
 *
 * A second call while one runs for the same agent and store answers the running one's promise, and sends nothing.
 */
export function revokeLinkedAgent(deps: LinkedRevokeDeps, agentId: string): Promise<LinkedRevokeAnswer> {
  const store = deps.base.store
  let mine = running.get(store)
  if (!mine) running.set(store, (mine = new Map()))
  const now = mine.get(agentId)
  if (now) return now
  const table = mine
  const job = runLinkedRevoke(deps, agentId).then((answer) => {
    keep(store, agentId, answer)
    return answer
  })
  table.set(agentId, job)
  // Each job removes only its own entry. Both branches settle, so this side chain never rejects.
  const clear = () => {
    if (table.get(agentId) === job) table.delete(agentId)
  }
  job.then(clear, clear)
  return job
}

async function runLinkedRevoke(deps: LinkedRevokeDeps, agentId: string): Promise<LinkedRevokeAnswer> {
  const record = await deps.base.store.get(agentId)
  if (!record) throw new Error(`[linked] no agent connection ${agentId}`)

  // 1. The grant. Whatever happens here, the entry below is still tried.
  let grant: HalfState
  try {
    const linked = await linkedHalf(deps, record)
    if (!linked || linked.connection.revokedAt !== undefined) {
      // Not linked: no grant to end. Already revoked: not sent again.
      grant = 'ended'
    } else {
      grant = halfState(await revokeHcpGrant(linked.hcp, hcpHandle(linked.connection)))
    }
  } catch {
    grant = 'pending'
  }

  // 2. The entry, always. A record already revoked is not sent again.
  let entry: HalfState
  try {
    const current = await deps.base.store.get(agentId)
    entry = current?.state === 'revoked' ? 'ended' : halfState(await revokeAgentConnection(deps.base, agentId))
  } catch {
    entry = 'pending'
  }
  return { grant, entry }
}

/**
 * The HCP connection linked to `record`, with the HCP deps, or undefined when there is none: the switch off, HCP off,
 * no link on the record, no such connection, or the two do not name each other.
 */
async function linkedHalf(
  deps: LinkedRevokeDeps,
  record: AgentConnection
): Promise<{ hcp: HcpRevokeDeps; connection: HcpConnection } | undefined> {
  const hcp = deps.hcp
  if (!isLinkedAgentsEnabled() || !hcp || !record.hcpLink) return undefined
  const connection = await hcp.store.get(record.hcpLink.hcpId)
  return connection && isLinkedPair(record, connection) ? { hcp, connection } : undefined
}
