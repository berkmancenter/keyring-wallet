/**
 * "Belongs to" on an agent's details (run 1 on 283, F6). Its own module, so the provider does not import the rooms
 * hooks (which import the provider), and a screen test fakes it on its own.
 *
 * @module connected-agents/ownerName
 */
import { useEffect, useState } from 'react'

import { useOptionalConnectedAgentsServices } from './ConnectedAgentsProvider'
import { personaInText } from './personaNames'
import { ownAgentOwner } from './rooms/hooks'
import { usePersonaNames } from './usePersonaNames'

/**
 * The name of the persona an agent belongs to, for "Belongs to" (run 1 on 283, F6: nothing set it, so every agent's
 * line ended blank). Named as the room's member list names it (`ownAgentOwner`): the stored grant's issuer, else the
 * record's `ownerPersonaDid`, by the phone's persona of that DID. Undefined while it is read, for an agent not found,
 * and when no persona of this phone names it. Reads the phone's own store only, never the VTA.
 */
export function useAgentOwnerName(agentId: string): string | undefined {
  // Optional: the agent chat in Messages sits outside the agent screens' root; there no owner is named.
  const services = useOptionalConnectedAgentsServices()
  const names = usePersonaNames()
  const [read, setRead] = useState<{ agentId: string; name?: string }>()
  useEffect(() => {
    if (!services) return undefined
    let live = true
    Promise.all([services.listConnections(), services.personas()])
      .then(([records, personas]) => {
        const record = records.find((r) => r.id === agentId)
        // Which personas count is still this VTA's list; each is named by the person's name there and its community
        // (283.9, eb), never by its label. One not yet named reads as no name.
        const nameOf = (did: string) => {
          const display = personas.some((p) => p.did === did) ? names.displayOf(did) : undefined
          return display ? personaInText(display) : ''
        }
        if (live) setRead({ agentId, name: record ? ownAgentOwner(record, nameOf) || undefined : undefined })
      })
      // A read that fails leaves the line out, as with no name.
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [services, agentId, names])
  // Keyed by the agent: a name read for the agent shown before is never this one's.
  return read?.agentId === agentId ? read.name : undefined
}
