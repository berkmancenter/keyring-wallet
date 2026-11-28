/**
 * P1's room hooks (backlog 3, "The seam with eb"; Section B's types, with fb's "Differs" lines). Every one answers
 * empty, `false` or `'none'` with `isAgentRoomsEnabled()` false, outside a `ConnectedAgentsProvider` (the rooms screens
 * may sit outside `ConnectedAgentsRoot`), or with no rooms service.
 *
 * - `useRoomAgents(roomId)` and `useAddAgentToRoom(roomId)`: fb-P1c (step 7.13).
 *
 * The result types are Section B's, declared here because the views that will own them (`AgentRoomSection.tsx`,
 * `AgentRoomSheet.tsx`, T1) are not on the branch yet; when they land they import these, or declare the same.
 *
 * **Differs from eb's proposal** (fb's lines, which win):
 * - `setting` is never `'yes'` for a room no community hosts: no field marks a room as the person's own.
 * - `addable` leaves out an agent whose `ownerPersonaDid` is not the persona the owner acts as in the room (ruling 4).
 * - `AddRoomOutcome` gains `'notAddable'` (an agent that left `addable` between the list and the press, and Rule B's
 *   kind) and `'offerRefused'`: the room is recorded, and the agent's chat refused its offer, which is spent and never
 *   sent again (fb-P1b). Its own line, never a retry.
 * - `inRoom` rows carry `offerRefused: true` for that room, so the section can say so after the sheet closes.
 * - `useRoomAgents` also answers `refresh`, for the view to call after an add.
 *
 * @module connected-agents/rooms/hooks
 */
import { useCallback } from 'react'

import { useRoomsService } from '../../rooms/useRoomsService'
import type { Room } from '../../rooms/types'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { type ConnectedAgentsServices, useLoaded, useOptionalConnectedAgentsServices } from '../ConnectedAgentsProvider'
import { statusOf } from '../status'
import type { AgentConnection, AgentConnectionState } from '../types'
import type { AddToRoomResult, RoomAgentsPort } from './addToRoom'

// ---- Section B's types (T1) --------------------------------------------------------------------------------------

export type RoomAgentsSetting = 'yes' | 'no' | 'notStated'
export type RoomAgentsTier = 'open' | 'attributed'
export interface RoomAgentInRoom {
  agentId: string
  name: string
  memoryNames: string[]
  /** fb's addition: this room's offer was refused by the agent's chat, and is not sent again. */
  offerRefused?: true
}
export interface RoomAgentAddable {
  agentId: string
  name: string
  memoryNames: string[]
  /** Null exactly when its record lists a room of this persona; else the persona's context, by its name. */
  widens: { context: string } | null
}
export interface RoomAgents {
  /** False: the section, the "+" sheet's agent row and the mentions are all absent. */
  offered: boolean
  setting: RoomAgentsSetting
  /** The persona the owner acts as in this room, by its name. */
  persona: string
  /** Meaningful only when offered. */
  tier: RoomAgentsTier
  inRoom: RoomAgentInRoom[]
  addable: RoomAgentAddable[]
}
export type AddRoomOutcome =
  | 'added'
  | 'refused'
  | 'unreachable'
  | 'accessChanged'
  | 'settingNo'
  | 'settingNotStated'
  | 'notAddable'
  | 'offerRefused'

export const NO_ROOM_AGENTS: RoomAgents = {
  offered: false,
  setting: 'notStated',
  persona: '',
  tier: 'open',
  inRoom: [],
  addable: [],
}

/** The states whose agent is shown as in a room: it may still have access (a `revoking` agent may). */
export const IN_ROOM_STATES: readonly AgentConnectionState[] = ['active', 'expired', 'revoking']

const roomRow = (record: AgentConnection, roomId: string) => (record.rooms ?? []).find((r) => r.roomId === roomId)

/**
 * The services when every gate is open: the switch, a provider whose services have the rooms port. Undefined
 * otherwise. Read at each render, so a switch turned off shuts the hooks at the next one.
 */
function useP1Services(): (ConnectedAgentsServices & { rooms: RoomAgentsPort }) | undefined {
  const services = useOptionalConnectedAgentsServices()
  const on = isAgentRoomsEnabled()
  return on && services?.rooms ? (services as ConnectedAgentsServices & { rooms: RoomAgentsPort }) : undefined
}

/**
 * The room's agents as the room info draws them (fb-P1c). Exported for tests; the hook is {@link useRoomAgents}.
 * `room` is the rooms service's `getRoom`, whose `actingAs` is the persona the owner acts as there.
 */
export async function roomAgentsFor(
  services: ConnectedAgentsServices,
  rooms: NonNullable<ConnectedAgentsServices['rooms']>,
  room: Pick<Room, 'roomId' | 'tier' | 'communityDid' | 'actingAs'>
): Promise<RoomAgents> {
  if (room.tier !== 'open' && room.tier !== 'attributed') return NO_ROOM_AGENTS
  const actingAs = room.actingAs.did
  const [records, names, personas, setting, personaContext] = await Promise.all([
    services.listConnections(),
    services.memoryNames().catch(() => ({}) as Record<string, string>),
    services.personas().catch(() => [] as { did: string; name: string }[]),
    room.communityDid
      ? rooms.communitySetting(room.communityDid, room.roomId).catch(() => 'notStated' as const)
      : Promise.resolve('notStated' as const),
    rooms.personaContextOf(actingAs).catch(() => undefined),
  ])
  const persona = personas.find((p) => p.did === actingAs)?.name ?? ''
  const memoryNamesOf = (r: AgentConnection) =>
    r.memoryContexts.map((c) => names[c]).filter((n): n is string => typeof n === 'string' && n.length > 0)
  const now = services.clock()
  const inRoom = records
    .filter((r) => IN_ROOM_STATES.includes(r.state) && roomRow(r, room.roomId) !== undefined)
    .map(
      (r): RoomAgentInRoom => ({
        agentId: r.id,
        name: r.name,
        memoryNames: memoryNamesOf(r),
        ...(roomRow(r, room.roomId)?.offerRefused ? { offerRefused: true as const } : {}),
      })
    )
  // The persona's context by its name; a context with no name is drawn as the persona it belongs to.
  const contextName = (personaContext && names[personaContext]) || persona
  const addable = records
    .filter(
      (r) =>
        r.state === 'active' &&
        statusOf(r, now) !== 'expired' &&
        roomRow(r, room.roomId) === undefined &&
        r.ownerPersonaDid === actingAs
    )
    .map(
      (r): RoomAgentAddable => ({
        agentId: r.id,
        name: r.name,
        memoryNames: memoryNamesOf(r),
        // From the record's rooms, never from what `act` happens to hold.
        widens: (r.rooms ?? []).some((x) => x.personaDid === actingAs) ? null : { context: contextName },
      })
    )
  return {
    offered: true,
    setting: setting === 'allowed' ? 'yes' : setting === 'notAllowed' ? 'no' : 'notStated',
    persona,
    tier: room.tier === 'attributed' ? 'attributed' : 'open',
    inRoom,
    addable,
  }
}

/** fb-P1c's mapping of the add's result onto the view's outcome. */
export function addRoomOutcomeOf(result: AddToRoomResult): AddRoomOutcome {
  if (result.ok) return result.offer === 'refused' ? 'offerRefused' : 'added'
  switch (result.code) {
    // The room is recorded; the reconcile re-issues the grant (`reissueDueGrants`).
    case 'vdc':
      return 'added'
    case 'refused':
      return 'refused'
    case 'unreachable':
      return 'unreachable'
    case 'notApplied':
    case 'notListed':
      return 'accessChanged'
    case 'communityNo':
      return 'settingNo'
    case 'communityNotStated':
      return 'settingNotStated'
    case 'noRecord':
    case 'notOffered':
    case 'alreadyInRoom':
    case 'tierNotSupported':
    case 'otherPersona':
    case 'notAiAgent':
      return 'notAddable'
  }
}

/** The agents in a room and those that can be added (T1, step 7.13). {@link NO_ROOM_AGENTS} with any gate shut. */
export function useRoomAgents(roomId: string): RoomAgents & { refresh: () => Promise<void> } {
  const services = useP1Services()
  const roomsService = useRoomsService()
  const load = useCallback(async () => {
    if (!services || !roomsService) return NO_ROOM_AGENTS
    try {
      return await roomAgentsFor(services, services.rooms, await roomsService.getRoom(roomId))
    } catch {
      return NO_ROOM_AGENTS
    }
  }, [services, roomsService, roomId])
  const { value, refresh } = useLoaded(load, NO_ROOM_AGENTS)
  // A gate shut since the last load answers empty at once, not the last load's answer.
  return { ...(services && roomsService ? value : NO_ROOM_AGENTS), refresh }
}

/**
 * The add (T1, step 7.13). The room and the community's setting are read again at the press, so a setting changed
 * since the list is `'settingNo'` or `'settingNotStated'`, and an agent that left `addable` is `'notAddable'`.
 */
export function useAddAgentToRoom(roomId: string): { add(agentId: string): Promise<AddRoomOutcome> } {
  const services = useP1Services()
  const roomsService = useRoomsService()
  const add = useCallback(
    async (agentId: string): Promise<AddRoomOutcome> => {
      if (!services || !roomsService) return 'notAddable'
      let room: Room
      try {
        room = await roomsService.getRoom(roomId)
      } catch {
        return 'unreachable'
      }
      try {
        const result = await services.rooms.add({
          agentId,
          room: {
            roomId: room.roomId,
            tier: room.tier,
            host: room.host,
            communityDid: room.communityDid,
            name: String(room.name),
          },
          actingAs: room.actingAs.did,
        })
        return addRoomOutcomeOf(result)
      } catch {
        // A store that could not be written, or a control that threw: the view's promise never rejects.
        return 'unreachable'
      }
    },
    [services, roomsService, roomId]
  )
  return { add }
}
