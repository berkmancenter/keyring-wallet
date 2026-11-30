/**
 * The room add's intent (backlog 3, fb-P1c step 3): written before the access-list write, removed once the room is on
 * the record, so a crash between the two leaves something to settle (`settleRoomAdds`, run by the services' reconcile).
 * Keyed records under `keyring/agent-room-add`, one per agent and room.
 *
 * @module connected-agents/rooms/roomIntent
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import type { AgentRoom } from '../types'

export const ROOM_ADD_RECORD_TYPE = 'keyring/agent-room-add'
const ROOM_ADD_INTENT_KIND = 'intent'

/**
 * One add in flight. Beside the brief's `{ agentId, roomId, personaContext, at }` it keeps the room's row as the add
 * would record it (`room`), so the repair can record it without asking the rooms service again.
 */
export type RoomAddIntent = {
  agentId: string
  roomId: string
  personaContext: string
  /** ISO instant the intent was written. */
  at: string
  room: Omit<AgentRoom, 'addedAt' | 'offerRefused'>
  /**
   * The room's name as the room shows it to its members (the community's label), for the offer's `roomName`
   * (room-offer 1.1, WO-67). Absent when the add knew no such name: the room's label was the member's own or a short
   * form of its ID, the community's label is not a name by the mention report's `names` rule (`isDrawableName`), or
   * the intent was written before 1.1. Never empty, and never altered from the label.
   */
  roomName?: string
}

/** Where the intents live. Production: {@link KeyedRoomAddIntentStore}; a test passes a map. */
export interface RoomAddIntentStore {
  list(): Promise<RoomAddIntent[]>
  put(intent: RoomAddIntent): Promise<void>
  remove(agentId: string, roomId: string): Promise<void>
}

export const roomAddIntentKey = (agentId: string, roomId: string): string => `${agentId}|${roomId}`

export class KeyedRoomAddIntentStore implements RoomAddIntentStore {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<RoomAddIntent[]> {
    return listKeyed<RoomAddIntent>(this.agent, ROOM_ADD_RECORD_TYPE, ROOM_ADD_INTENT_KIND)
  }

  public put(intent: RoomAddIntent): Promise<void> {
    return putKeyed(
      this.agent,
      ROOM_ADD_RECORD_TYPE,
      ROOM_ADD_INTENT_KIND,
      roomAddIntentKey(intent.agentId, intent.roomId),
      intent as unknown as Record<string, unknown>
    )
  }

  /** Absent is a no-op. */
  public remove(agentId: string, roomId: string): Promise<void> {
    return deleteKeyed(this.agent, ROOM_ADD_RECORD_TYPE, ROOM_ADD_INTENT_KIND, roomAddIntentKey(agentId, roomId))
  }
}
