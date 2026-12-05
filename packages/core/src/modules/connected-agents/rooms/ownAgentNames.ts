/**
 * The names of the phone's own connected agents, by every key their records know, for the room screen's member names.
 *
 * An agent the person connected posts in a room under its own DID. Other members' phones name it from the room (its
 * profile record), but the owner's phone has a better source: its own record, with the name the person gave it in
 * Keyring. Without this, the owner saw their own agent's replies as "Member …{tail} · AI agent" whenever the agent's
 * profile record was missing from the room (report T6GD-RSA4).
 *
 * Only the phone's own records are read: nothing the room says can put a name here.
 *
 * @module connected-agents/rooms/ownAgentNames
 */
import { useCallback } from 'react'

import { useLoaded, useOptionalConnectedAgentsServices } from '../ConnectedAgentsProvider'
import type { AgentConnection } from '../types'

const NONE: ReadonlyMap<string, string> = new Map()

/**
 * Each own agent's Keyring name by its first key (`id`) and its current key (`agentDid`), since a post may carry
 * either. A record still pairing or not finished names nothing: it never posted. Where two records claim one key, a
 * record not revoked wins, so a revoked record's name never hides the working one. Exported for tests.
 */
export function ownAgentNamesOf(records: readonly AgentConnection[]): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  const fromLive = new Set<string>()
  for (const r of records) {
    if (r.state === 'pairing' || r.state === 'notFinished') continue
    const name = r.name.trim()
    if (!name) continue
    const live = r.state !== 'revoked'
    for (const did of new Set([r.id, r.agentDid])) {
      if (!did || fromLive.has(did) || (names.has(did) && !live)) continue
      names.set(did, name)
      if (live) fromLive.add(did)
    }
  }
  return names
}

/**
 * {@link ownAgentNamesOf} over the phone's records, read once when the room screen mounts. Empty outside a
 * ConnectedAgentsProvider, until the read settles, and on any failure, so names fall back to what the room says.
 */
export function useOwnAgentNames(): ReadonlyMap<string, string> {
  const services = useOptionalConnectedAgentsServices()
  const load = useCallback(async () => {
    if (!services) return NONE
    try {
      return ownAgentNamesOf(await services.listConnections())
    } catch {
      return NONE
    }
  }, [services])
  const { value } = useLoaded(load, NONE)
  return services ? value : NONE
}
