/**
 * Which of the person's own connected agents a memory-access request is from, for naming it in Requests and on the
 * approve screen opened from there: "Tutor (your AI agent)".
 *
 * The only basis is the agent's HCP binding (`keyring/agent/hcp-binding/1.0`, `../../connected-agents/chat/hcpBinding.ts`),
 * which the chat's control (`../../connected-agents/chat/control.ts`) stores on the agent's record as `hcpBinding` only
 * once both signatures verify: the agent's chat key over the envelope, and the HCP key over the binding. A request
 * whose client VID is a record's bound `hcpDid` is that agent's, by the rule the AI agents list joins a reader to its
 * agent by (`boundRecordOf`, `../../connected-agents/linked/rows.ts`): the record's access has not ended, the binding is
 * on the VTA this phone is connected to, and the newest binding wins. With no VTA known, nothing matches.
 *
 * Never a name, a label or anything the request says of itself: a request has nothing but its key here. The name shown
 * is the one the person gave the agent in Keyring.
 *
 * Read only: the records are listed and nothing is written. Requests lists them when it opens and, while a request it
 * drew in the last minute matches no binding, every few seconds (`awaitsOwnAgentBinding`): the binding can arrive just
 * after the request it names.
 *
 * @module trust-tasks/screens/ownAgentReaders
 */
import { useCallback } from 'react'

import {
  type ConnectedAgentsServices,
  useLoaded,
  useOptionalConnectedAgentsServices,
} from '../../connected-agents/ConnectedAgentsProvider'
import { boundRecordOf } from '../../connected-agents/linked/rows'
import type { AgentConnection } from '../../connected-agents/types'

/** The log line's prefix: whether a request was matched to an agent by its binding. Never a DID, a key or a name. */
export const REQUESTS_LOG_PREFIX = '[TrustTasks:Requests]'

/**
 * The name of the person's own agent whose verified binding names `clientVid` on `vtaDid` at `now`, or undefined: with
 * no VTA, no such record, or a record with no name.
 */
export function ownAgentNameOf(
  clientVid: string,
  records: readonly AgentConnection[],
  vtaDid: string | undefined,
  now: number
): string | undefined {
  if (!vtaDid || !clientVid) return undefined
  const name = boundRecordOf({ id: clientVid, vtaDid }, records, now)?.name.trim()
  return name ? name : undefined
}

/** How many of `records` hold a binding at all: said in the log line, so a run shows whether one was stored. */
export function bindingsHeld(records: readonly AgentConnection[]): number {
  return records.filter((r) => r.hcpBinding !== undefined).length
}

/** The phone's own agent records, or none outside a provider or when the read fails. */
export async function readOwnRecords(services: ConnectedAgentsServices | undefined): Promise<AgentConnection[]> {
  if (!services) return []
  try {
    return await services.listConnections()
  } catch {
    return []
  }
}

const NONE: readonly AgentConnection[] = []

/**
 * {@link readOwnRecords}, read when the screen mounts and again on `reread`: `records` is undefined until the first
 * read settles (so nothing is said to match nothing before the records are known), and none outside a provider.
 */
export function useOwnAgentRecords(): { records: readonly AgentConnection[] | undefined; reread: () => Promise<void> } {
  const services = useOptionalConnectedAgentsServices()
  const load = useCallback(() => readOwnRecords(services), [services])
  const { value, refresh } = useLoaded<readonly AgentConnection[] | undefined>(load, undefined)
  return { records: services ? value : NONE, reread: refresh }
}

/** How often Requests reads the records again while a request may still be waiting for its agent's binding. */
export const OWN_AGENT_REREAD_MS = 3_000
/**
 * How long after a request is first drawn its agent's binding may still arrive. The agent's chat sends the binding
 * once its HCP identity exists, which is made for the first request it sends, so the binding comes just after that
 * request: the row can be drawn first and the binding stored moments later, and the row kept "Someone asks".
 */
export const OWN_AGENT_REREAD_FOR_MS = 60_000

/**
 * Whether Requests should read the records again: they have been read, and a waiting request drawn as a reader card
 * (`firstSeen`: its id and when this screen first drew it) matches no binding yet and was first drawn less than
 * {@link OWN_AGENT_REREAD_FOR_MS} ago. A request from a site or from someone else's agent never matches, so it stops being a reason after that time.
 */
export function awaitsOwnAgentBinding(
  waiting: readonly { requester: string; firstSeen: number }[],
  records: readonly AgentConnection[] | undefined,
  vtaDid: string | undefined,
  now: number
): boolean {
  if (!records || !vtaDid) return false
  return waiting.some(
    (w) =>
      now - w.firstSeen < OWN_AGENT_REREAD_FOR_MS && ownAgentNameOf(w.requester, records, vtaDid, now) === undefined
  )
}

/** The log line for one request: matched to an agent by its binding, or not, with how many bindings are held. */
export function ownAgentLogLine(matched: boolean, records: readonly AgentConnection[]): string {
  const held = bindingsHeld(records)
  return matched
    ? `${REQUESTS_LOG_PREFIX} a memory-access request is from your own agent, by its binding (${held} held)`
    : `${REQUESTS_LOG_PREFIX} a memory-access request matches no agent's binding (${held} held)`
}
