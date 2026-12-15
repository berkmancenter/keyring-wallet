/**
 * The room's agents, and the member list's own agents, with each persona named for the person (283.9, eb): by the
 * name joined as and its community, never its label. The room hooks (connected-agents/rooms/hooks.ts, Brendan's side)
 * still give the labels, with each persona's DID beside its name (his OK, Notes 00:54Z); this names them again from
 * those DIDs where the views draw them, so his loads are unchanged. Until the names are read, or with no record to
 * name one by, a persona is '' (as when the personas cannot be read), which the views already draw without a name.
 *
 * @module rooms/components/roomAgentsNamed
 */
import { useMemo } from 'react'

import { personaInText, type PersonaDisplay } from '../../connected-agents/personaNames'
import {
  useMemberListAgents,
  useRoomAgents,
  type AgentRow,
  type RoomAgentsRoom,
} from '../../connected-agents/rooms/hooks'
import { usePersonaNames } from '../../connected-agents/usePersonaNames'

/**
 * `room` with `persona` named by `displayOf`, else ''; the same object when nothing changes. A room with no
 * `personaDid` is as given: the hook sets the two together, so that is only its empty answer (persona '').
 */
export function withPersonaNamed<R extends { persona: string; personaDid?: string }>(
  room: R,
  displayOf: (did: string) => PersonaDisplay | undefined
): R {
  if (!room.personaDid) return room
  const display = displayOf(room.personaDid)
  const persona = display ? personaInText(display) : ''
  return persona === room.persona ? room : { ...room, persona }
}

type DisplayOf = (did: string) => PersonaDisplay | undefined

/** A persona by its DID, for the person: "<name> · <community>", or '' when it cannot be named. */
const textOf = (displayOf: DisplayOf, did: string): string => {
  const display = displayOf(did)
  return display ? personaInText(display) : ''
}

/**
 * The room's agents with every persona named: the room's own (`withPersonaNamed`), each in-room agent's owner, and the
 * other personas whose agents are kept out. A row or a list with no DID beside it is as given.
 */
export function withPersonasNamed<
  R extends {
    persona: string
    personaDid?: string
    inRoom: { owner: string; ownerPersonaDid?: string }[]
    elsewhere?: { personaNames: string[]; personaDids?: string[]; agents: number }
  },
>(room: R, displayOf: DisplayOf): R {
  const named = withPersonaNamed(room, displayOf)
  const inRoom = room.inRoom.map((r) => (r.ownerPersonaDid ? { ...r, owner: textOf(displayOf, r.ownerPersonaDid) } : r))
  const elsewhere = room.elsewhere?.personaDids
    ? { ...room.elsewhere, personaNames: room.elsewhere.personaDids.map((did) => textOf(displayOf, did)) }
    : room.elsewhere
  return { ...named, inRoom, ...(elsewhere ? { elsewhere } : {}) }
}

/** `useRoomAgents(roomId, held)`, with every persona named for the person. */
export function useRoomAgentsNamed(roomId: string, held?: RoomAgentsRoom): ReturnType<typeof useRoomAgents> {
  const room = useRoomAgents(roomId, held)
  const { displayOf } = usePersonaNames()
  return useMemo(() => withPersonasNamed(room, displayOf), [room, displayOf])
}

/** The member list's own agents with their owners named for the person; other members' agents are as given. */
export function withOwnersNamed(rows: AgentRow[], displayOf: DisplayOf): AgentRow[] {
  return rows.map((r) => (r.ownerPersonaDid ? { ...r, owner: textOf(displayOf, r.ownerPersonaDid) } : r))
}

/** `useMemberListAgents(roomId)`, with the owner of each of the person's own agents named for the person. */
export function useMemberListAgentsNamed(roomId: string): ReturnType<typeof useMemberListAgents> {
  const agents = useMemberListAgents(roomId)
  const { displayOf } = usePersonaNames()
  return useMemo(() => ({ ...agents, own: withOwnersNamed(agents.own, displayOf) }), [agents, displayOf])
}
