/**
 * The room's agents with the room's persona named for the person (283.9, eb): by the name joined as and its
 * community, never its label. `useRoomAgents` (connected-agents/rooms/hooks.ts, Brendan's side) still gives the label
 * as `persona`; this names it again from `personaDid` where the room info and the composer draw it, so his file is
 * unchanged. Until the names are read, or with no record to name it by, the persona is '' (as when the personas
 * cannot be read), which the views already draw without a name.
 *
 * @module rooms/components/roomAgentsNamed
 */
import { useMemo } from 'react'

import { personaInText, type PersonaDisplay } from '../../connected-agents/personaNames'
import { useRoomAgents } from '../../connected-agents/rooms/hooks'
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

/** `useRoomAgents(roomId)`, with the room's persona named for the person. */
export function useRoomAgentsNamed(roomId: string): ReturnType<typeof useRoomAgents> {
  const room = useRoomAgents(roomId)
  const { displayOf } = usePersonaNames()
  return useMemo(() => withPersonaNamed(room, displayOf), [room, displayOf])
}
