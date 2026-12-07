/**
 * What a room's governance lets agents read there (step R2 of the room reads proposal,
 * docs/plans/agent-connect-plan/2026-12-07-bam.md sections 5.4 and 8.3): two room-record members, read strictly.
 *
 * - `agentReads`, the ceiling: only `"recentPosts"` allows "May read recent messages". Absent, any other word and any
 *   other type are `mentionsOnly`: agents added here are given only the messages that mention them.
 * - `agentReadsAudience`, the class-room mark: `"minors"` marks a room where someone under 18 posts. Absent is
 *   `notStated`. Any other word or type is `unreadable`, which counts as `minors` wherever a decision is made from it
 *   ({@link roomMayOfferRecentPosts}): a mark Keyring cannot read never opens a room up.
 *
 * Separate members, not new values of `agents` (`communitySetting.ts`), because an older Keyring reads `agents`
 * strictly and would take a new value there as "agents may not be added". The owner's switch (R5, R6) decides from
 * them: `roomReadSwitch.ts` `roomReadAvailability`.
 *
 * @module connected-agents/rooms/roomReads
 */

export type RoomAgentReads = 'recentPosts' | 'mentionsOnly'
export type RoomAgentReadsAudience = 'minors' | 'notStated' | 'unreadable'

/** The room record's `agentReads` member, read strictly: only `"recentPosts"` is `recentPosts`. */
export function roomAgentReads(value: unknown): RoomAgentReads {
  return value === 'recentPosts' ? 'recentPosts' : 'mentionsOnly'
}

/** The room record's `agentReadsAudience` member: `"minors"`, absent (`notStated`), or anything else (`unreadable`). */
export function roomAgentReadsAudience(value: unknown): RoomAgentReadsAudience {
  if (value === undefined) return 'notStated'
  return value === 'minors' ? 'minors' : 'unreadable'
}

/** Both members as a room record carries them; a record that is not an object reads as having neither. */
export function roomRecordAgentReads(record: unknown): { reads: RoomAgentReads; audience: RoomAgentReadsAudience } {
  const body = record && typeof record === 'object' && !Array.isArray(record) ? (record as Record<string, unknown>) : {}
  return { reads: roomAgentReads(body.agentReads), audience: roomAgentReadsAudience(body.agentReadsAudience) }
}

/**
 * Whether the room's governance allows an agent's recent-posts window at all: the ceiling says `recentPosts` and the
 * room is not marked, or unreadably marked, as a class room. Every other case is mentions only.
 */
export function roomMayOfferRecentPosts(record: unknown): boolean {
  const { reads, audience } = roomRecordAgentReads(record)
  return reads === 'recentPosts' && audience === 'notStated'
}

/**
 * The room's agent reads ceiling as its governance sets it (R6, section 5.4): "Not allowed" (the existing
 * `agents: "notAllowed"`), "See mentions only", or "May read recent messages".
 */
export type RoomAgentReadsCeiling = 'notAllowed' | 'mentionsOnly' | 'recentPosts'

/** The ceiling a room record states, or undefined where it states none (no `agents: "notAllowed"`, no `agentReads`). */
export function roomAgentReadsCeiling(record: unknown): RoomAgentReadsCeiling | undefined {
  const body = record && typeof record === 'object' && !Array.isArray(record) ? (record as Record<string, unknown>) : {}
  if (body.agents === false || body.agents === 'notAllowed') return 'notAllowed'
  if (body.agentReads === undefined) return undefined
  return roomAgentReads(body.agentReads)
}

/**
 * The room-record members a ceiling is written as. "Not allowed" is `agents: "notAllowed"` alone; the other two say
 * agents are allowed and set `agentReads`. The class-room mark (`agentReadsAudience`) is never written here.
 */
export function roomAgentReadsCeilingMembers(ceiling: RoomAgentReadsCeiling): Record<string, string> {
  if (ceiling === 'notAllowed') return { agents: 'notAllowed' }
  return { agents: 'allowed', agentReads: ceiling }
}

/**
 * Where the room record is read and written (R6). **Assumption:** this codebase has no write path for the room record
 * (Keyring reads none today; `communitySetting` reads `undefined`), so nothing in the app implements this yet and the
 * ceiling setting is not drawn. Tests use a fake. Fallback (same tier): a room-profile member once VTI-Q31 is answered,
 * written through the same interface.
 */
export interface RoomRecordSettings {
  /** The room record's members as read, or undefined when it could not be read. */
  read(roomId: string): Promise<Record<string, unknown> | undefined>
  /** Writes the members given, leaving the others as they are. */
  write(roomId: string, members: Record<string, string>): Promise<void>
}
