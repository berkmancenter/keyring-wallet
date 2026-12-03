/**
 * Who may add an agent to a room, and the line that says why (room info's "Add an agent" and the composer's "+" sheet):
 * the tier first (ruling 7), then the community's setting (§3.8, PLAN:644), and where the community has not said, the
 * room's admins and curators may (Alberto, 283.11). Words, not a view: both views read it, and neither imports the other.
 *
 * @module rooms/components/agentAddRule
 */
/** The owner's role in the room, as the room hooks give it (`roleForAgents`): an admin, a curator, or neither. */
export type RoomRoleForAgents = 'admin' | 'curator'

/** The community's say on agents, as the room's hooks give it. */
type Setting = 'yes' | 'no' | 'notStated'
/** The room's tier, as the room's hooks give it. */
type Tier = 'open' | 'attributed'

/**
 * Why "Add an agent" is off, if it is: the tier first (ruling 7), then the community's setting (§3.8, PLAN:644). Where
 * the community has not said, the room's admins and curators may add (Alberto, 283.11), and the others are told only
 * they can.
 */
export const addOffReason = (tier: Tier, setting: Setting, role?: RoomRoleForAgents) => {
  if (tier === 'attributed') return 'ConnectedAgents.AgentsNotInAttributed'
  if (setting === 'no') return 'ConnectedAgents.CommunityNo'
  if (setting === 'notStated' && !role) return 'Rooms.OnlyCuratorsAddAgents'
  return undefined
}

/**
 * The line under an enabled "Add an agent" where the community has not said (Alberto, 283.11): why this person may,
 * by the role the members tab shows. In place of "not stated" above an Add that works. The admin's line wins.
 */
export const addOnReason = (tier: Tier, setting: Setting, role?: RoomRoleForAgents) =>
  tier === 'open' && setting === 'notStated' && role
    ? role === 'admin'
      ? 'Rooms.AdminMayAddAgent'
      : 'Rooms.CuratorMayAddAgent'
    : undefined
