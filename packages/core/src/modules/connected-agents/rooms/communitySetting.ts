/**
 * Whether a community says agents are welcome in a room (plan §3.8; backlog 3, Section A ruling 7).
 *
 * **Interim (ruling 7, option a):** the setting is a room-record member `agents`. No community sets one today, and no
 * listing Keyring reads carries it, so every room reads `notStated`, which counts as no (the plan's rule): the add is
 * refused in every room until a community says yes. A room no community hosts reads `notStated` too (fb-P1c, decided:
 * no field marks a room as the person's own, and a room with no `communityDid` is often a custody-only community room).
 *
 * @module connected-agents/rooms/communitySetting
 */

export type CommunityAgentsSetting = 'allowed' | 'notAllowed' | 'notStated'

/**
 * The room record's `agents` member, read strictly: only `true` or `"allowed"` is `allowed`, only `false` or
 * `"notAllowed"` is `notAllowed`, and anything else (absent, another word, another type) is `notStated`, which counts
 * as no. Reading a value already read gives it back, so a port may hand either.
 */
export function communityAgentsSetting(value: unknown): CommunityAgentsSetting {
  if (value === true || value === 'allowed') return 'allowed'
  if (value === false || value === 'notAllowed') return 'notAllowed'
  return 'notStated'
}

/** The member as a room record carries it (ruling 7), or `notStated` for a record that has none. */
export function roomRecordAgentsSetting(record: Record<string, unknown> | undefined): CommunityAgentsSetting {
  return communityAgentsSetting(record?.agents)
}
