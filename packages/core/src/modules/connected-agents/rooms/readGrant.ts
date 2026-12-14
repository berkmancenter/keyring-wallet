/**
 * The room read grant, `keyring/agent/room-read-grant/1.0`: the owner's "Read recent posts here" for one agent in one
 * room, described once (`docs/plans/agent-connect-plan/2026-12-07-bam.md` §3, step R3).
 *
 * Keyring writes it ({@link buildRoomReadGrant}) and, from room offer 1.4 on, will send it inside the offer as
 * `readGrant`; the plugin reads it and enforces it. {@link readRoomReadGrant} is the plugin's reading, written out here,
 * so Keyring can draw what the agent will hold to (confirm sheet, notice, badge) from the same rules.
 *
 * **Nothing calls either yet.** No offer carries a grant and no screen reads one until steps R5 and R4, so nothing the
 * app does changes.
 *
 * Both are held to the plugin's vector `../vectors/room-read-grant-1.0.json`, copied unchanged (see the vectors'
 * README). The reader's rules, in the plugin's order:
 * - `type` exactly {@link ROOM_READ_GRANT_TYPE}; `grantId` a lowercase UUID v4; `room`, `agent`, `grantor` DIDs.
 * - `window`: three positive integers, each capped at D69's bound ({@link ROOM_READ_WINDOW_MAX}).
 * - `notBefore` RFC 3339 UTC (`Z`) in whole seconds; `notBeforeVersion` a non-negative integer; `endsAt` RFC 3339 UTC
 *   or `null`, and present; `issuedAt` RFC 3339 UTC. Members this version does not know are ignored.
 * - A `scope` other than `recentPosts` is `unknownScope`; then the room, the agent (exact), and the time: at `endsAt`
 *   the grant has ended, with no grace.
 *
 * Any refusal means the room is mentions only.
 *
 * @module connected-agents/rooms/readGrant
 */

export const ROOM_READ_GRANT_TYPE = 'keyring/agent/room-read-grant/1.0'
export const ROOM_READ_SCOPE = 'recentPosts'
/** D69's bounds (the plugin's `room_recent`): a grant may ask for less, never more. */
export const ROOM_READ_WINDOW_MAX = Object.freeze({ maxPosts: 20, maxChars: 1000, maxBytes: 12288 })
/** The longest DID a grant may name, in UTF-8 bytes. */
export const ROOM_READ_MAX_DID_BYTES = 2048

export type RoomReadWindow = { maxPosts: number; maxChars: number; maxBytes: number }

/** The grant as written and sent. */
export type RoomReadGrant = {
  type: typeof ROOM_READ_GRANT_TYPE
  grantId: string
  room: string
  agent: string
  grantor: string
  scope: typeof ROOM_READ_SCOPE
  window: RoomReadWindow
  /** The host `createdAt` of the room's `agentRecentPosts` notice, read back: nothing created earlier is shown. */
  notBefore: string
  /** The host `version` of that notice; informative only. */
  notBeforeVersion: number
  /** `null` only for "Until I turn it off". */
  endsAt: string | null
  issuedAt: string
}

export type RoomReadRefusal =
  | 'notAnObject'
  | 'wrongType'
  | 'malformed'
  | 'unknownScope'
  | 'wrongRoom'
  | 'wrongAgent'
  | 'ended'

/** A grant as the plugin takes it: its window capped, its times read. */
export type ReadRoomReadGrant = {
  grantId: string
  room: string
  agent: string
  grantor: string
  window: RoomReadWindow
  notBefore: Date
  notBeforeVersion: number
  endsAt: Date | null
  issuedAt: Date
}

export type RoomReadGrantReading =
  | { ok: true; grant: ReadRoomReadGrant }
  | { ok: false; refusal: RoomReadRefusal; member?: string }

class Refused extends Error {
  constructor(
    readonly refusal: RoomReadRefusal,
    readonly member?: string
  ) {
    super(refusal)
  }
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const RFC3339_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/
// eslint-disable-next-line no-control-regex
const SPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f-\u009f]/u

function utf8Length(s: string): number {
  let n = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4
  }
  return n
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(o: Record<string, unknown>, member: string): string {
  const v = o[member]
  if (typeof v !== 'string' || v.length === 0) throw new Refused('malformed', member)
  return v
}

function did(o: Record<string, unknown>, member: string): string {
  const s = str(o, member)
  const ok =
    s.startsWith('did:') && s.length > 4 && utf8Length(s) <= ROOM_READ_MAX_DID_BYTES && !SPACE_OR_CONTROL.test(s)
  if (!ok) throw new Refused('malformed', member)
  return s
}

/** RFC 3339 in UTC, written with `Z`; `fraction` is the fractional second's digits, or '' when there are none. */
function parseUtc(s: string): { at: Date; fraction: string } | undefined {
  const m = RFC3339_UTC.exec(s)
  if (!m) return undefined
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number)
  const fraction = m[7] ?? ''
  const ms = fraction ? Math.floor(Number(`0.${fraction}`) * 1000) : 0
  const at = new Date(Date.UTC(y, mo - 1, d, h, mi, se, ms))
  // Refuse what Date.UTC would roll over (a 31 November, a 25th hour, a 60th second).
  if (
    at.getUTCFullYear() !== y ||
    at.getUTCMonth() !== mo - 1 ||
    at.getUTCDate() !== d ||
    at.getUTCHours() !== h ||
    at.getUTCMinutes() !== mi ||
    at.getUTCSeconds() !== se
  )
    return undefined
  return { at, fraction }
}

function time(o: Record<string, unknown>, member: string): { at: Date; fraction: string } {
  const t = parseUtc(str(o, member))
  if (!t) throw new Refused('malformed', member)
  return t
}

function windowOf(v: unknown): RoomReadWindow {
  if (!isObject(v)) throw new Refused('malformed', 'window')
  const bound = (member: keyof RoomReadWindow): number => {
    const n = v[member]
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw new Refused('malformed', 'window')
    return Math.min(n, ROOM_READ_WINDOW_MAX[member])
  }
  return { maxPosts: bound('maxPosts'), maxChars: bound('maxChars'), maxBytes: bound('maxBytes') }
}

function parse(value: unknown): ReadRoomReadGrant {
  if (!isObject(value)) throw new Refused('notAnObject')
  if (value.type !== ROOM_READ_GRANT_TYPE) throw new Refused('wrongType')
  const grantId = str(value, 'grantId')
  if (!UUID_V4.test(grantId)) throw new Refused('malformed', 'grantId')
  const room = did(value, 'room')
  const agent = did(value, 'agent')
  const grantor = did(value, 'grantor')
  const scope = str(value, 'scope')
  const window = windowOf(value.window)
  const notBefore = time(value, 'notBefore')
  if (/[1-9]/.test(notBefore.fraction)) throw new Refused('malformed', 'notBefore')
  const nbv = value.notBeforeVersion
  if (typeof nbv !== 'number' || !Number.isSafeInteger(nbv) || nbv < 0)
    throw new Refused('malformed', 'notBeforeVersion')
  if (!('endsAt' in value)) throw new Refused('malformed', 'endsAt')
  const endsAt = value.endsAt === null ? null : time(value, 'endsAt').at
  const issuedAt = time(value, 'issuedAt').at
  // The scope last among the members, as the plugin does: a malformed grant is malformed whatever its scope.
  if (scope !== ROOM_READ_SCOPE) throw new Refused('unknownScope')
  return { grantId, room, agent, grantor, window, notBefore: notBefore.at, notBeforeVersion: nbv, endsAt, issuedAt }
}

/**
 * The plugin's reading of a grant for the offer's room `roomId`, the agent `agentDid`, at `now`. Never throws.
 */
export function readRoomReadGrant(value: unknown, roomId: string, agentDid: string, now: Date): RoomReadGrantReading {
  try {
    const grant = parse(value)
    if (grant.room !== roomId) return { ok: false, refusal: 'wrongRoom' }
    if (grant.agent !== agentDid) return { ok: false, refusal: 'wrongAgent' }
    if (grant.endsAt && now.getTime() >= grant.endsAt.getTime()) return { ok: false, refusal: 'ended' }
    return { ok: true, grant }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, refusal: e.refusal, ...(e.member ? { member: e.member } : {}) }
    throw e
  }
}

/** A time as the grant writes it: RFC 3339 UTC in whole seconds. */
function wholeSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export type RoomReadGrantInput = {
  grantId: string
  room: string
  agent: string
  grantor: string
  /** The notice record's host `createdAt` as read back. A fraction of a second is rounded up, never down, so nothing
   * created before the notice enters the window. */
  notBefore: Date
  notBeforeVersion: number
  /** `null` for "Until I turn it off". */
  endsAt: Date | null
  issuedAt: Date
  /** D69's bounds when absent. */
  window?: RoomReadWindow
}

/**
 * The grant Keyring writes. Throws on input the plugin would refuse, so no grant is sent that the agent would not
 * take: a window over D69's bounds, an end not after `notBefore`, a malformed id or DID.
 */
export function buildRoomReadGrant(input: RoomReadGrantInput): RoomReadGrant {
  const ms = input.notBefore.getTime()
  const notBefore = new Date(Math.ceil(ms / 1000) * 1000)
  const window = input.window ?? { ...ROOM_READ_WINDOW_MAX }
  for (const k of ['maxPosts', 'maxChars', 'maxBytes'] as const) {
    if (!Number.isSafeInteger(window[k]) || window[k] < 1 || window[k] > ROOM_READ_WINDOW_MAX[k])
      throw new Error(`room read grant: window.${k} out of range`)
  }
  if (input.endsAt && input.endsAt.getTime() <= notBefore.getTime())
    throw new Error('room read grant: endsAt must be after notBefore')
  const grant: RoomReadGrant = {
    type: ROOM_READ_GRANT_TYPE,
    grantId: input.grantId,
    room: input.room,
    agent: input.agent,
    grantor: input.grantor,
    scope: ROOM_READ_SCOPE,
    window: { maxPosts: window.maxPosts, maxChars: window.maxChars, maxBytes: window.maxBytes },
    notBefore: wholeSeconds(notBefore),
    notBeforeVersion: input.notBeforeVersion,
    endsAt: input.endsAt ? wholeSeconds(input.endsAt) : null,
    issuedAt: wholeSeconds(input.issuedAt),
  }
  // The plugin's reading, at the moment it was issued, must take it as written.
  const read = readRoomReadGrant(grant, grant.room, grant.agent, notBefore)
  if (!read.ok)
    throw new Error(
      `room read grant: the plugin would refuse it (${read.refusal}${read.member ? `: ${read.member}` : ''})`
    )
  return grant
}
