/**
 * Room reads R6, "Posts it was shown here" (`../roomReadLog.ts`): the plugin's room-read-report/1.0 read and kept,
 * keys, authors and times only, never text.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  KeyedRoomReadLogStore,
  MemoryRoomReadLogStore,
  parseRoomReadReport,
  ROOM_READ_REPORT_MAX_ENTRIES,
  ROOM_READ_REPORTS_KEPT,
  type RoomReadLogStore,
} from '../roomReadLog'

/** As the plugin's `report_payload` writes it, with the envelope's `version`. */
const entry = (over: Record<string, unknown> = {}) => ({
  roomId: 'room-1',
  shownAt: '2026-12-07T10:00:00Z',
  grantId: 'g-1',
  mentionKey: 'm-1',
  records: [
    { key: 'k1', version: 1, author: 'did:example:ana' },
    { key: 'k2', version: 3, author: 'did:example:ben' },
  ],
  ...over,
})
const payload = (entries: unknown[]) => ({ version: '1.0', entries })

const SECRET = 'the words of a post'

describe('parseRoomReadReport', () => {
  it("reads the plugin's report shape, recall entries without grantId or mentionKey included", () => {
    const recall = entry({ grantId: undefined, mentionKey: undefined })
    delete (recall as Record<string, unknown>).grantId
    delete (recall as Record<string, unknown>).mentionKey
    const parsed = parseRoomReadReport(payload([entry(), recall]))
    expect(parsed).toEqual({ ok: true, entries: [entry(), recall] })
  })

  it.each([
    ['no payload', null, 'missing'],
    ['no version', { entries: [entry()] }, 'version'],
    ['another major', { version: '2.0', entries: [entry()] }, 'version'],
    ['no entries', { version: '1.0' }, 'missing'],
    ['empty entries', payload([]), 'entries'],
    ['too many entries', payload(Array.from({ length: ROOM_READ_REPORT_MAX_ENTRIES + 1 }, () => entry())), 'entries'],
    ['an entry without records', payload([entry({ records: [] })]), 'entry'],
    ['a bad shownAt', payload([entry({ shownAt: 'soon' })]), 'entry'],
    ['a record without author', payload([entry({ records: [{ key: 'k', version: 1 }] })]), 'entry'],
    ['a negative version', payload([entry({ records: [{ key: 'k', version: -1, author: 'a' }] })]), 'entry'],
    ['an empty roomId', payload([entry({ roomId: '' })]), 'entry'],
  ])('refuses %s', (_name, p, reason) => {
    expect(parseRoomReadReport(p)).toEqual({ ok: false, reason })
  })

  it('never keeps text a report carries beside the members it reads', () => {
    const withText = entry({
      text: SECRET,
      records: [{ key: 'k1', version: 1, author: 'did:example:ana', text: SECRET, cleartext: SECRET }],
    })
    const parsed = parseRoomReadReport({ ...payload([withText]), text: SECRET })
    expect(parsed.ok).toBe(true)
    expect(JSON.stringify(parsed)).not.toContain(SECRET)
  })
})

const stores: [string, () => RoomReadLogStore][] = [
  ['memory', () => new MemoryRoomReadLogStore()],
  ['keyed', () => new KeyedRoomReadLogStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)],
]

describe.each(stores)('the %s store', (_name, make) => {
  const add = (store: RoomReadLogStore, envelopeId: string, entries: unknown[], at = '2026-12-07T10:00:01Z') => {
    const parsed = parseRoomReadReport(payload(entries))
    if (!parsed.ok) throw new Error(parsed.reason)
    return store.add({ agentId: 'agent-1', envelopeId, at, entries: parsed.entries })
  }

  it("lists one room's posts for one agent, newest first", async () => {
    const store = make()
    await add(store, 'e1', [entry()])
    await add(store, 'e2', [
      entry({
        shownAt: '2026-12-07T11:00:00Z',
        mentionKey: undefined,
        records: [{ key: 'k3', version: 1, author: 'c' }],
      }),
      entry({ roomId: 'room-2' }),
    ])
    const rows = await store.list('agent-1', 'room-1')
    expect(rows.map((r) => r.key)).toEqual(['k3', 'k1', 'k2'])
    expect(rows[0]).toEqual({ key: 'k3', version: 1, author: 'c', shownAt: '2026-12-07T11:00:00Z' })
    expect(rows[1]).toMatchObject({ author: 'did:example:ana', mentionKey: 'm-1' })
    expect(await store.list('agent-2', 'room-1')).toEqual([])
    expect(await store.list('agent-1', 'room-2')).toHaveLength(2)
  })

  it('keeps the same batch once (same envelope id, sent twice by the plugin)', async () => {
    const store = make()
    await add(store, 'e1', [entry()])
    await add(store, 'e1', [entry()])
    expect(await store.list('agent-1', 'room-1')).toHaveLength(2)
  })

  it(`keeps the newest ${ROOM_READ_REPORTS_KEPT} reports per agent`, async () => {
    const store = make()
    for (let i = 0; i <= ROOM_READ_REPORTS_KEPT; i++)
      await add(
        store,
        `e${String(i).padStart(4, '0')}`,
        [entry({ records: [{ key: `k${i}`, version: 1, author: 'a' }] })],
        new Date(Date.UTC(2026, 11, 7, 0, 0, i)).toISOString()
      )
    const keys = (await store.list('agent-1', 'room-1')).map((r) => r.key)
    expect(keys).toHaveLength(ROOM_READ_REPORTS_KEPT)
    expect(keys).not.toContain('k0')
  })
})
