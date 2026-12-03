/**
 * A room, its details and its parts, each inside the agent-connect root, for every stack that registers them
 * (`roomScreens` in VtaStack and MyAgentStack, and MessageStack's own). They read the agents-in-rooms hooks (the agents
 * section, the composer's agent row and mentions, the member list's Agents: #1204), which need the services above
 * them, and a screen pushed on a stack is under no other screen's root: until 283.12 these had none, and every room
 * said nothing of agents. As Messages is (`withAgentChats`): the plain screen with agent connect off or no VTA
 * administered, else the one shared, ref-counted build (no second chat or mediator session).
 *
 * @module navigators/roomsWithAgents
 */
import Room from '../modules/rooms/screens/Room'
import RoomInfo from '../modules/rooms/screens/RoomInfo'
import RoomPart from '../modules/rooms/screens/RoomPart'

import { withAgentChats } from './withAgentChats'

export const RoomWithAgents = withAgentChats(Room)
export const RoomInfoWithAgents = withAgentChats(RoomInfo)
export const RoomPartWithAgents = withAgentChats(RoomPart)
