/**
 * Members' names for themselves in a room (`memberProfile` records, `rooms/_shared/0.3` `MemberProfileRecord`): such a
 * record is never drawn as a note, a message or a reaction, and its title names its author by the spec's choosing
 * rule. Any other kind this client does not know is still a note, as `RecordKind` requires.
 */
import { postOf, placeOf } from '../roomPosts'
import { memberNameOf, MEMBER_NAME_MAX, roomNamesOf, type NameRecord } from '../roomNames'
import { parseBrowse } from '../real/wire'
import { toInertText } from '../inertText'
import type { Note, NoteSummary } from '../types'

const RIVER = 'did:peer:2.river'
const PINE = 'did:peer:2.pine'

const listed = (over: Partial<NoteSummary> = {}): NoteSummary => ({
  key: 'k1',
  version: 1,
  status: 'active',
  pinned: false,
  ...over,
})
const read = (over: Partial<Note> = {}): Note => ({
  ...listed(over),
  body: toInertText(''),
  flags: { containsLink: false, looksLikeInstruction: false },
  check: { verdict: 'consistent', detail: 'test' },
  ...over,
})
const name = (author: string, title: string, over: Partial<NameRecord> = {}): NameRecord => ({
  key: `name-${author}`,
  version: 1,
  status: 'active',
  author: { did: author },
  kind: 'memberProfile',
  title: toInertText(title),
  ...over,
})

describe('where a name record is drawn', () => {
  // control: dropping the memberProfile case from placeOf draws it as a note, and this fails.
  test('a memberProfile record, once read, is drawn nowhere: not a note, a message or a reaction', () => {
    const post = postOf(read({ kind: 'memberProfile', title: toInertText('River'), author: { did: RIVER } }))
    expect(placeOf(post)).toBe('nowhere')
  })

  test('control: a kind this client does not know is still a note, as RecordKind requires', () => {
    expect(placeOf(postOf(read({ kind: 'poll', title: toInertText('Lunch?') })))).toBe('notes')
    expect(placeOf(postOf(read({ kind: 'poll' })))).toBe('notes')
  })

  // An open room's listing names the kind: a name record is placed before it is read, so the chat never draws it as
  // an unread note line with the person's name as its title.
  test('a listed name record, not read yet, is drawn nowhere', () => {
    const post = postOf(listed({ kind: 'memberProfile', title: toInertText('River') }))
    expect(post.unread).toBe(true)
    expect(placeOf(post)).toBe('nowhere')
  })

  test('control: any other listed kind is not used before a read, so the record is placed as before', () => {
    expect(placeOf(postOf(listed({ kind: 'message' })))).toBe('chat')
    expect(placeOf(postOf(listed({ kind: 'reaction' })))).toBe('chat')
    expect(placeOf(postOf(listed({ kind: 'note', title: toInertText('Agenda') })))).toBe('notes')
  })
})

describe("an open room's listing", () => {
  const row = (kind?: string) => ({
    key: 'k1',
    version: 2,
    status: 'active',
    title: 'River',
    ...(kind ? { kind } : {}),
  })

  // control: not keeping the kind leaves it undefined, and this fails.
  test('keeps a row kind of memberProfile', () => {
    expect(parseBrowse({ records: [row('memberProfile')] }).records[0].kind).toBe('memberProfile')
  })

  test('control: drops every other kind, so those records are placed as before', () => {
    for (const kind of ['message', 'reaction', 'note', 'poll', undefined])
      expect(parseBrowse({ records: [row(kind)] }).records[0]).not.toHaveProperty('kind')
  })
})

describe('what a name record names', () => {
  test('its title names its author', () => {
    expect(roomNamesOf([name(RIVER, 'River')]).get(RIVER)).toBe('River')
  })

  // control: ignoring the stored times (taking the first record met) fails both orders.
  test('of two records by one author, the one the host stored most recently wins, whatever the order', () => {
    const older = name(RIVER, 'Old name', { key: 'a', bodyStoredAt: '2026-12-01T10:00:00Z' })
    const newer = name(RIVER, 'New name', { key: 'b', bodyStoredAt: '2026-12-02T10:00:00Z' })
    expect(roomNamesOf([older, newer]).get(RIVER)).toBe('New name')
    expect(roomNamesOf([newer, older]).get(RIVER)).toBe('New name')
  })

  test('stored at the same time, the greater version wins; with no bodyStoredAt, updatedAt is used', () => {
    const at = '2026-12-02T10:00:00Z'
    const low = name(RIVER, 'Low', { key: 'a', version: 3, bodyStoredAt: at })
    const high = name(RIVER, 'High', { key: 'b', version: 7, bodyStoredAt: at })
    expect(roomNamesOf([high, low]).get(RIVER)).toBe('High')
    const byUpdate = [
      name(PINE, 'Earlier', { key: 'c', updatedAt: '2026-12-01T10:00:00Z' }),
      name(PINE, 'Later', { key: 'd', updatedAt: '2026-12-03T10:00:00Z' }),
    ]
    expect(roomNamesOf(byUpdate).get(PINE)).toBe('Later')
  })

  // control: falling back to an older record when the newest is empty gives "Old name", and this fails.
  test('an empty newest title withdraws the name: no name, never the older one', () => {
    const older = name(RIVER, 'Old name', { key: 'a', bodyStoredAt: '2026-12-01T10:00:00Z' })
    const withdrawn = name(RIVER, '   ', { key: 'b', bodyStoredAt: '2026-12-02T10:00:00Z' })
    expect(roomNamesOf([older, withdrawn]).has(RIVER)).toBe(false)
  })

  test('a retracted record, a record of another kind, or one with no author gives no name', () => {
    expect(roomNamesOf([name(RIVER, 'River', { status: 'retracted' })]).size).toBe(0)
    expect(roomNamesOf([name(RIVER, 'River', { kind: 'note' })]).size).toBe(0)
    expect(roomNamesOf([name(RIVER, 'River', { author: undefined })]).size).toBe(0)
  })

  test('a rewrite by another member names that member, never the first author', () => {
    // River wrote the record's first version; its current version is by Pine, so it is Pine's claim about Pine.
    const names = roomNamesOf([name(PINE, 'Pine', { key: `name-${RIVER}` })])
    expect(names.get(PINE)).toBe('Pine')
    expect(names.has(RIVER)).toBe(false)
  })

  test('a name is one line of at most 64 characters with no control characters', () => {
    expect(memberNameOf('  River  ')).toBe('River')
    expect(memberNameOf('a'.repeat(MEMBER_NAME_MAX))).toBe('a'.repeat(MEMBER_NAME_MAX))
    expect(memberNameOf('a'.repeat(MEMBER_NAME_MAX + 1))).toBeUndefined()
    expect(memberNameOf('Riv\ner')).toBeUndefined()
    expect(memberNameOf('Riv\u2028er')).toBeUndefined()
    expect(memberNameOf('Riv\u0085er')).toBeUndefined()
    expect(memberNameOf('')).toBeUndefined()
  })
})
