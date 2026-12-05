/**
 * The member's own name in a room, for their sheet: whether this room takes one, the name they have there now, and
 * sending a new one (`RecordWrite` `memberName`). Nothing is offered unless all of these hold:
 * - names are switched on (`isRoomNameWritingOn()`: the release's switch or the Developer options toggle);
 * - the service sends records, and sending is on (`ROOMS_RECORD_SENDING`, shared with replies and reactions);
 * - the room is a sealed (`attributed`) one, or an open one while {@link ROOM_NAMES_IN_OPEN_ROOMS};
 * - the room's profile lists `kind` and `memberProfile`, and on a sealed room the agent seals them.
 *
 * @module rooms/useRoomNameWrite
 */
import { useCallback, useEffect, useState } from 'react'

import { listsMemberNames } from './real/recordWrites'
import { isRoomNameWritingOn, ROOM_NAMES_IN_OPEN_ROOMS } from './roomNameWritingSwitch'
import type { RoomsService, RoomTier } from './types'

export interface RoomNameWrite {
  /** The name the member has in this room now, as the room's records say; undefined for none. */
  current?: string
  /** An open room: its host can read the name too, and the confirm step says so. */
  open: boolean
  /** Sends the name; an empty one removes it. Rejects when it was not sent. */
  send: (name: string) => Promise<void>
  /**
   * Reads the name on the member's own community card, given only where the card shows it to the public
   * (`publicCardNameOf`): the name box offers it as one tap. Absent where the room screen has no directory.
   */
  publicCardName?: () => Promise<string | undefined>
}

/**
 * The member's name in this room, or undefined where none can be sent. `current` is the name the room's records give
 * them now; `onSent` runs after a send succeeds (the room reads its records again, so the new name shows).
 * `publicCardName` is handed through to the name box as it is.
 */
export function useRoomNameWrite(
  service: RoomsService | undefined,
  roomId: string,
  tier: RoomTier | 'unknown' | undefined,
  current: string | undefined,
  onSent?: () => void,
  publicCardName?: () => Promise<string | undefined>
): RoomNameWrite | undefined {
  const [takes, setTakes] = useState(false)
  const tierTakes = tier === 'attributed' || (tier === 'open' && ROOM_NAMES_IN_OPEN_ROOMS)
  const on = isRoomNameWritingOn() && tierTakes && !!service?.sendRecord && service.recordSendingOn?.() !== false

  useEffect(() => {
    setTakes(false)
    if (!on || !service?.recordFeaturesIn) return
    let live = true
    service.recordFeaturesIn(roomId).then(
      (features) => {
        if (live) setTakes(listsMemberNames(features) && (tier === 'open' || features.canSeal))
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [on, service, roomId, tier])

  const send = useCallback(
    async (name: string) => {
      if (!service?.sendRecord) throw new Error('this service sends no records')
      await service.sendRecord(roomId, { type: 'memberName', name })
      onSent?.()
    },
    [service, roomId, onSent]
  )

  return on && takes ? { current, open: tier === 'open', send, publicCardName } : undefined
}
