/**
 * The room read grant (step R3) against the plugin's vector `room-read-grant-1.0.json`, copied unchanged: Keyring's
 * copy of the plugin's reading gives every case's `expect`, and every grant Keyring writes is one the plugin takes.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import {
  buildRoomReadGrant,
  readRoomReadGrant,
  ROOM_READ_GRANT_TYPE,
  ROOM_READ_WINDOW_MAX,
  type RoomReadWindow,
} from '../readGrant'

type Case = {
  name: string
  set?: Record<string, unknown>
  remove?: string[]
  grant?: unknown
  room?: string
  agent?: string
  now?: string
  expect:
    | { valid: true; window: RoomReadWindow; endsAt: string | null }
    | { valid: false; refusal: string; member?: string }
}
type Vector = { room: string; agent: string; now: string; grant: Record<string, unknown>; cases: Case[] }

const vector: Vector = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'vectors', 'room-read-grant-1.0.json'), 'utf8')
)

function grantOf(c: Case): unknown {
  if ('grant' in c) return c.grant
  const g: Record<string, unknown> = { ...vector.grant, ...(c.set ?? {}) }
  for (const k of c.remove ?? []) delete g[k]
  return g
}

describe("the room read grant against the plugin's room-read-grant-1.0 vector", () => {
  it('keeps its cases, among them the four R3 names', () => {
    expect(vector.cases.length).toBeGreaterThanOrEqual(40)
    const refusals = new Set(vector.cases.map((c) => (c.expect.valid ? undefined : c.expect.refusal)))
    for (const r of ['unknownScope', 'wrongRoom', 'wrongAgent', 'ended']) expect(refusals).toContain(r)
  })

  it.each(vector.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const read = readRoomReadGrant(
      grantOf(c),
      c.room ?? vector.room,
      c.agent ?? vector.agent,
      new Date(c.now ?? vector.now)
    )
    if (c.expect.valid) {
      expect(read).toMatchObject({ ok: true })
      if (!read.ok) return
      expect(read.grant.window).toEqual(c.expect.window)
      expect(read.grant.endsAt?.toISOString() ?? null).toBe(
        c.expect.endsAt === null ? null : new Date(c.expect.endsAt).toISOString()
      )
    } else {
      expect(read).toEqual({
        ok: false,
        refusal: c.expect.refusal,
        ...(c.expect.member ? { member: c.expect.member } : {}),
      })
    }
  })
})

describe('buildRoomReadGrant', () => {
  const base = vector.grant as {
    grantId: string
    room: string
    agent: string
    grantor: string
    notBefore: string
    notBeforeVersion: number
    endsAt: string
    issuedAt: string
  }
  const input = {
    grantId: base.grantId,
    room: base.room,
    agent: base.agent,
    grantor: base.grantor,
    notBefore: new Date(base.notBefore),
    notBeforeVersion: base.notBeforeVersion,
    endsAt: new Date(base.endsAt),
    issuedAt: new Date(base.issuedAt),
  }

  it("writes the vector's grant exactly, with D69's bounds when no window is given", () => {
    expect(buildRoomReadGrant(input)).toEqual(vector.grant)
    expect(JSON.stringify(buildRoomReadGrant(input))).toBe(JSON.stringify(vector.grant))
  })

  it('writes every time in whole seconds, rounding notBefore up so nothing before the notice enters', () => {
    const g = buildRoomReadGrant({
      ...input,
      notBefore: new Date('2026-12-07T10:00:00.001Z'),
      issuedAt: new Date('2026-12-07T10:00:05.900Z'),
      endsAt: new Date('2026-12-14T00:00:00.700Z'),
    })
    expect(g.notBefore).toBe('2026-12-07T10:00:01Z')
    expect(g.issuedAt).toBe('2026-12-07T10:00:05Z')
    expect(g.endsAt).toBe('2026-12-14T00:00:00Z')
    expect(readRoomReadGrant(g, g.room, g.agent, new Date(vector.now)).ok).toBe(true)
  })

  it('writes endsAt null for "Until I turn it off", which never ends', () => {
    const g = buildRoomReadGrant({ ...input, endsAt: null })
    expect(g.endsAt).toBeNull()
    expect(readRoomReadGrant(g, g.room, g.agent, new Date('2099-01-01T00:00:00Z'))).toMatchObject({
      ok: true,
      grant: { endsAt: null },
    })
  })

  it('keeps a lower window as given', () => {
    const window = { maxPosts: 5, maxChars: 200, maxBytes: 4096 }
    expect(buildRoomReadGrant({ ...input, window }).window).toEqual(window)
  })

  it('refuses to write what the plugin would refuse or cap', () => {
    expect(() => buildRoomReadGrant({ ...input, window: { ...ROOM_READ_WINDOW_MAX, maxPosts: 21 } })).toThrow(
      /window.maxPosts/
    )
    expect(() => buildRoomReadGrant({ ...input, window: { ...ROOM_READ_WINDOW_MAX, maxBytes: 0 } })).toThrow(
      /window.maxBytes/
    )
    expect(() => buildRoomReadGrant({ ...input, endsAt: new Date(base.notBefore) })).toThrow(/endsAt/)
    expect(() => buildRoomReadGrant({ ...input, grantId: base.grantId.toUpperCase() })).toThrow(/grantId/)
    expect(() => buildRoomReadGrant({ ...input, room: 'room-b' })).toThrow(/malformed: room\)/)
  })

  it('names the type the plugin reads', () => {
    expect(buildRoomReadGrant(input).type).toBe(ROOM_READ_GRANT_TYPE)
  })
})
