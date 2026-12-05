/**
 * A memory's items, read only, and the rule for "Add to my profile" (plan §3.19, step 7.31 part 2). Every request and
 * answer the fake VTA gives is validated against `vta/memory/list/0.3`'s own schema at the pin
 * (`fixtures/memory-list-0.3`), as the count's suite does, so neither side can take a shape the VTA would not.
 */
import Ajv from 'ajv/dist/2020'
import { readFileSync } from 'fs'
import { join } from 'path'

import { MEMORY_LIST_TASK, type MemoryPort } from '../memories'
import {
  addToProfileOffered,
  boundToAnAgent,
  deleteMemoryItem,
  deleteOffered,
  editOffered,
  HIDDEN_KEY_PREFIXES,
  isOpenKey,
  itemWords,
  listMemoryItems,
  MEMORY_ITEMS_MAX_PAGES,
  MEMORY_ITEMS_PAGE,
  MEMORY_VALUE_MAX_BYTES,
  memoryTextTooLong,
  type MemoryWritePort,
  newNoteKey,
  NOT_PROFILE_KEY_PREFIXES,
  NOTE_KEY,
  personNote,
  profileFact,
  profileText,
  saveMemoryItem,
  utf8Bytes,
} from '../memoryItems'
import { agentRecord } from '../testing/fixtures'

const DIR = join(__dirname, 'fixtures', 'memory-list-0.3')
const read = (file: string) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Record<string, unknown>

function schemas() {
  const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
  const under = (file: string, url: string) => {
    const s = { ...read(file) }
    delete s.$id
    ajv.addSchema(s, url)
  }
  const record = new URL('../../../_shared/0.1/memory-record.schema.json', MEMORY_LIST_TASK).href
  const acl = new URL('../../../acl/_shared/0.3/acl-entry.schema.json', record).href
  under('memory-record-0.1.schema.json', record)
  under('acl-entry-0.3.schema.json', acl)
  under('framework-0.2.schema.json', new URL('../../../../_framework/0.2/framework.schema.json', MEMORY_LIST_TASK).href)
  under('framework-0.4.schema.json', new URL('../../../_framework/0.4/framework.schema.json', acl).href)
  ajv.addSchema(read('vta-memory-list-0.3.payload.schema.json'))
  const request = ajv.getSchema(MEMORY_LIST_TASK)
  if (!request) throw new Error('no schema for vta/memory/list/0.3')
  return { request, response: ajv.compile({ $ref: `${MEMORY_LIST_TASK}#/$defs/Response` }) }
}
const S = schemas()

function expectValid(validate: (v: unknown) => boolean, value: unknown) {
  if (!validate(value)) throw new Error(JSON.stringify((validate as { errors?: unknown }).errors, null, 1))
}

const MEMORY = 'keyring-memory-educat1on'

type Item = { contextId: string; key: string; version: number; deleted: boolean; updatedAt: string; value?: string }
const live = (key: string, value: string, updatedAt: string, version = 1): Item => ({
  contextId: MEMORY,
  key,
  version,
  deleted: false,
  updatedAt,
  value,
})
const tombstone = (key: string, updatedAt: string): Item => ({
  contextId: MEMORY,
  key,
  version: 9,
  deleted: true,
  updatedAt,
})

/** The plugin's record (`vta-agent-memory`'s `MemoryRecord`), as it stores one in the value. */
const pluginRecord = (name: string, description: string, body = 'The whole note.') =>
  JSON.stringify({
    v: 2,
    name,
    type: 'user',
    description,
    body,
    links: [],
    updatedAt: '2026-12-01T10:00:00Z',
  })

/** A fake VTA answering `vta/memory/list/0.3` from pages of items, each request and answer held to the schema. */
function memoryVta(pages: Item[][], edit: (a: Record<string, unknown>, index: number) => unknown = (a) => a) {
  const sent: Record<string, unknown>[] = []
  const port: Pick<MemoryPort, 'task'> = {
    async task(type, payload) {
      expect(type).toBe(MEMORY_LIST_TASK)
      expectValid(S.request, payload)
      sent.push(payload)
      const index = payload.cursor === undefined ? 0 : Number(String(payload.cursor).slice(1))
      const answer = edit(
        {
          items: pages[index] ?? [],
          highWatermark: 99,
          ...(index + 1 < pages.length ? { nextCursor: `c${index + 1}` } : {}),
        },
        index
      )
      if (answer instanceof Error) throw answer
      expectValid(S.response, answer)
      return answer
    },
  }
  return { port, sent }
}

describe('listMemoryItems (§3.19): vta/memory/list/0.3 with values, every page', () => {
  it('reads every page with values, and lists the items newest first', async () => {
    const { port, sent } = memoryVta([
      [live('user/a', 'Oldest', '2026-11-01T10:00:00Z'), live('user/b', 'Newest', '2026-12-03T10:00:00Z')],
      [live('user/c', 'Middle', '2026-11-20T10:00:00Z')],
    ])
    const answer = await listMemoryItems(port, MEMORY)
    expect(answer).toEqual({
      ok: true,
      items: [
        { key: 'user/b', text: 'Newest', updatedAt: '2026-12-03T10:00:00Z', version: 1 },
        { key: 'user/c', text: 'Middle', updatedAt: '2026-11-20T10:00:00Z', version: 1 },
        { key: 'user/a', text: 'Oldest', updatedAt: '2026-11-01T10:00:00Z', version: 1 },
      ],
    })
    expect(sent).toEqual([
      { contextId: MEMORY, includeValues: true, limit: MEMORY_ITEMS_PAGE },
      { contextId: MEMORY, includeValues: true, limit: MEMORY_ITEMS_PAGE, cursor: 'c1' },
    ])
  })

  it('leaves out deleted items (tombstones), archive/ and credential/ keys', async () => {
    const { port } = memoryVta([
      [
        live('user/kept', 'Kept', '2026-12-01T10:00:00Z'),
        tombstone('user/gone', '2026-12-02T10:00:00Z'),
        live('archive/user/kept/v1', 'An old copy', '2026-12-02T10:00:00Z'),
        live('credential/urn%3Auuid%3A1', '{"vc":"…"}', '2026-12-02T10:00:00Z'),
      ],
    ])
    const answer = await listMemoryItems(port, MEMORY)
    expect(answer.ok && answer.items.map((i) => i.key)).toEqual(['user/kept'])
  })

  it('CONTROL: the same items with open keys are all listed, so the filter is the prefix and the tombstone', async () => {
    const { port } = memoryVta([
      [
        live('user/kept', 'Kept', '2026-12-01T10:00:00Z'),
        live('user/gone', 'Not gone', '2026-12-02T10:00:00Z'),
        live('project/archive', 'An archive project', '2026-12-02T10:00:00Z'),
        live('reference/credential', 'About credentials', '2026-12-02T10:00:00Z'),
      ],
    ])
    const answer = await listMemoryItems(port, MEMORY)
    expect(answer.ok && answer.items.map((i) => i.key).sort()).toEqual([
      'project/archive',
      'reference/credential',
      'user/gone',
      'user/kept',
    ])
  })

  it('shows a plugin record by its name and its fact (never its description), and any other value by its text', async () => {
    const { port } = memoryVta([
      [
        live(
          'user/diet',
          pluginRecord('Diet', 'Load when choosing food', 'Vegetarian since 2019'),
          '2026-12-02T10:00:00Z'
        ),
        live('user/note-abcdefghij', '  I prefer mornings.  ', '2026-12-01T10:00:00Z', 7),
      ],
    ])
    const answer = await listMemoryItems(port, MEMORY)
    expect(answer.ok && answer.items).toEqual([
      {
        key: 'user/diet',
        title: 'Diet',
        text: 'Vegetarian since 2019',
        record: true,
        profileText: 'Vegetarian since 2019',
        updatedAt: '2026-12-02T10:00:00Z',
        version: 1,
      },
      { key: 'user/note-abcdefghij', text: 'I prefer mornings.', updatedAt: '2026-12-01T10:00:00Z', version: 7 },
    ])
  })

  it('a refused page, an answer that is not a listing, or a cursor given twice is a failure, never part of a memory', async () => {
    const refused = memoryVta([[live('user/a', 'A', '2026-12-01T10:00:00Z')], []], (a, i) =>
      i === 1 ? new Error('refused') : a
    )
    expect(await listMemoryItems(refused.port, MEMORY)).toEqual({ ok: false })
    const notListing: Pick<MemoryPort, 'task'> = { task: async () => ({ nothing: true }) }
    expect(await listMemoryItems(notListing, MEMORY)).toEqual({ ok: false })
    const looping: Pick<MemoryPort, 'task'> = {
      task: async () => ({ items: [], highWatermark: 1, nextCursor: 'same' }),
    }
    expect(await listMemoryItems(looping, MEMORY)).toEqual({ ok: false })
  })

  it(`more than ${MEMORY_ITEMS_MAX_PAGES} pages is a failure`, async () => {
    let n = 0
    const endless: Pick<MemoryPort, 'task'> = {
      task: async () => ({ items: [], highWatermark: 1, nextCursor: `c${++n}` }),
    }
    expect(await listMemoryItems(endless, MEMORY)).toEqual({ ok: false })
    expect(n).toBe(MEMORY_ITEMS_MAX_PAGES)
  })

  it('an empty memory is a listing with no items', async () => {
    expect(await listMemoryItems(memoryVta([[]]).port, MEMORY)).toEqual({ ok: true, items: [] })
  })
})

/** The coordinator's case: a real record as the plugin writes one, with the agent's cue and guidance in it. */
const FOOD = JSON.stringify({
  v: 2,
  name: 'Food preferences',
  type: 'user',
  description: 'Load when choosing or suggesting food',
  body: 'Vegetarian, no peanuts.\n\n**Why:** they told me at lunch.\n**How to apply:** suggest veggie places.',
  links: [],
  updatedAt: '2026-12-05T00:00:00Z',
})

describe('profileText: only the fact goes to the profile', () => {
  it("a real plugin record: its body's fact, nothing of the description or the Why/How lines", () => {
    expect(profileText(FOOD)).toBe('Vegetarian, no peanuts.')
    expect(profileText(FOOD)).not.toContain('Load when')
    expect(profileText(FOOD)).not.toMatch(/why|how to apply|lunch|veggie places/i)
  })

  it('CONTROL: a body with no guidance lines is kept whole', () => {
    const body = 'Vegetarian, no peanuts.\nAllergic to shellfish too.\n\nPrefers spicy food.'
    expect(profileText(pluginRecord('Food', 'Load when choosing food', body))).toBe(body)
  })

  it('CONTROL: a plain value that is not a record keeps its text', () => {
    expect(profileText('  I prefer mornings.\nWhy: I sleep early.  ')).toBe('I prefer mornings.\nWhy: I sleep early.')
    expect(profileText('{"name":"x"}')).toBe('{"name":"x"}')
  })

  it('a record with an empty body (or a body of guidance only) falls back to its name, never its description', () => {
    expect(profileText(pluginRecord('Food preferences', 'Load when choosing food', ''))).toBe('Food preferences')
    expect(profileText(pluginRecord('Food preferences', 'Load when choosing food', '**Why:** asked.'))).toBe(
      'Food preferences'
    )
  })

  it.each([
    ['Why: x'],
    ['why: x'],
    ['**Why:** x'],
    ['*Why:* x'],
    ['**Why**: x'],
    ['- How to apply: x'],
    ['## HOW TO APPLY: x'],
    ['  **How to apply:** x'],
  ])('drops a guidance line written "%s" and every line after it', (line) => {
    expect(profileText(pluginRecord('N', 'cue', `Fact one.\n${line}\nMore after.`))).toBe('Fact one.')
  })

  it('CONTROL: a line that only mentions why, or has no colon after it, is kept', () => {
    const body = 'Why not: no.\nAsks why often.\nWhy this matters'
    expect(profileText(pluginRecord('N', 'cue', `Fact.\n${body}`))).toBe(`Fact.\n${body}`)
  })
})

describe('itemWords', () => {
  it('a record shows its name over the first line of its fact, never its description', () => {
    expect(itemWords(FOOD)).toEqual({
      title: 'Food preferences',
      text: 'Vegetarian, no peanuts.',
      record: true,
      profileText: 'Vegetarian, no peanuts.',
    })
    expect(itemWords(pluginRecord('Diet', 'cue', 'Line one.\nLine two.'))).toEqual({
      title: 'Diet',
      text: 'Line one.',
      record: true,
      profileText: 'Line one.\nLine two.',
    })
  })

  it('a record with no name shows its fact alone; one whose body holds no fact shows its name alone', () => {
    expect(itemWords(pluginRecord('', 'Only a description', 'Body text'))).toEqual({
      text: 'Body text',
      record: true,
      profileText: 'Body text',
    })
    expect(itemWords(pluginRecord('Only a name', 'A description', ''))).toEqual({
      text: 'Only a name',
      record: true,
      profileText: 'Only a name',
    })
  })

  it('CONTROL: JSON that is not the record shape, and text that is not JSON, are shown as their text', () => {
    expect(itemWords('{"name":"x"}')).toEqual({ text: '{"name":"x"}' })
    expect(itemWords('[1,2]')).toEqual({ text: '[1,2]' })
    expect(itemWords('"quoted"')).toEqual({ text: '"quoted"' })
    expect(itemWords('plain words')).toEqual({ text: 'plain words' })
  })
})

describe('"Add to my profile": where it is offered (§3.19)', () => {
  const BOUND = 'keyring-memory-b0und00000'
  const VTA = 'did:webvh:vta.example'

  it("a memory in an agent record's memoryContexts is bound; CONTROL: one in none is not", () => {
    const records = [agentRecord({ memoryContexts: [BOUND], vtaDid: VTA, state: 'active' })]
    expect(boundToAnAgent(records, BOUND, VTA)).toBe(true)
    expect(boundToAnAgent(records, 'keyring-memory-other0000', VTA)).toBe(false)
    expect(boundToAnAgent([], BOUND, VTA)).toBe(false)
  })

  it.each(['pairing', 'notFinished', 'revoked'] as const)('CONTROL: a %s record binds nothing', (state) => {
    expect(boundToAnAgent([agentRecord({ memoryContexts: [BOUND], vtaDid: VTA, state })], BOUND, VTA)).toBe(false)
  })

  it('an expired agent still binds its memory; a record of another VTA does not', () => {
    expect(boundToAnAgent([agentRecord({ memoryContexts: [BOUND], vtaDid: VTA, state: 'expired' })], BOUND, VTA)).toBe(
      true
    )
    expect(
      boundToAnAgent([agentRecord({ memoryContexts: [BOUND], vtaDid: 'did:other', state: 'active' })], BOUND, VTA)
    ).toBe(false)
  })

  it("a memory named only in `contexts` (an agent's act, not its memories) is not bound", () => {
    const record = agentRecord({ memoryContexts: [], contexts: [BOUND], vtaDid: VTA, state: 'active' })
    expect(boundToAnAgent([record], BOUND, VTA)).toBe(false)
  })

  it('offered only with all three: a bound memory, a fact about the person and a VTA that serves HCP', () => {
    const offered = (over: { key?: string; record?: true; memoryBound?: boolean; hcpServed?: boolean }) =>
      addToProfileOffered(
        { key: over.key ?? 'user/diet', record: over.record },
        { memoryBound: over.memoryBound ?? true, hcpServed: over.hcpServed ?? true }
      )
    expect(offered({})).toBe(true)
    expect(offered({ record: true })).toBe(true)
    expect(offered({ memoryBound: false })).toBe(false)
    expect(offered({ hcpServed: false })).toBe(false)
    expect(offered({ key: 'credential/urn%3Auuid%3A1' })).toBe(false)
    expect(offered({ key: 'archive/user/diet/v1' })).toBe(false)
    expect(offered({ key: 'feedback/terse', record: true })).toBe(false)
  })

  it('a user/ item is offered, record or not; feedback/, project/ and reference/ never are', () => {
    expect(profileFact({ key: 'user/food-preferences', record: true })).toBe(true)
    expect(profileFact({ key: 'user/food-preferences' })).toBe(true)
    for (const key of ['feedback/terse-replies', 'project/launch', 'reference/dashboard', 'Feedback/x', 'PROJECT/y']) {
      expect([key, profileFact({ key, record: true })]).toEqual([key, false])
      // Not even as plain words: the key says it is the agent's working note.
      expect([key, profileFact({ key })]).toEqual([key, false])
    }
    expect(NOT_PROFILE_KEY_PREFIXES).toEqual(['feedback/', 'project/', 'reference/'])
  })

  it('CONTROL: a plain value under any other open key is offered; a record under one is not', () => {
    expect(profileFact({ key: 'note-abcdefghij' })).toBe(true)
    expect(profileFact({ key: 'misc/notes' })).toBe(true)
    expect(profileFact({ key: 'misc/notes', record: true })).toBe(false)
    expect(profileFact({ key: 'credential/urn%3Auuid%3A1' })).toBe(false)
  })

  it('the hidden prefixes are exactly archive/ and credential/', () => {
    expect(HIDDEN_KEY_PREFIXES).toEqual(['archive/', 'credential/'])
    expect(isOpenKey('user/archive/x')).toBe(true)
    expect(isOpenKey('credentials/x')).toBe(true)
  })
})

/** A refusal as `VtaClient` throws one (`vtaTaskRefusal`): its name and the VTA's code. */
const refusal = (code: string) => Object.assign(new Error(code), { name: 'VtiRefusal', code })
/** The VTA took the task and gave no answer in time (`VtaClient`'s `VtaNoAnswer`). */
const noAnswer = () => Object.assign(new Error('no answer'), { name: 'VtaNoAnswer', code: 'vta:noAnswer' })

function writePort(fail?: () => Error) {
  const puts: Parameters<MemoryWritePort['put']>[0][] = []
  const deletes: Parameters<MemoryWritePort['delete']>[0][] = []
  const port: MemoryWritePort = {
    async put(item) {
      puts.push(item)
      if (fail) throw fail()
      return { version: 12 }
    },
    async delete(item) {
      deletes.push(item)
      if (fail) throw fail()
      return { existed: true }
    },
  }
  return { port, puts, deletes }
}

describe('"Add a memory" (§3.19, step 7.31 part 3): the key and the put', () => {
  const bytes = (fill: number) => (length: number) => new Uint8Array(length).fill(fill)

  it('a new key is user/note- and 10 base32 characters from the generator, nothing else', () => {
    expect(newNoteKey(bytes(0))).toBe('user/note-aaaaaaaaaa')
    expect(newNoteKey(bytes(31))).toBe('user/note-7777777777')
    const seq = (length: number) => Uint8Array.from({ length }, (_, i) => i * 3)
    expect(newNoteKey(seq)).toMatch(NOTE_KEY)
    // CONTROL: a different draw is a different key.
    expect(newNoteKey(bytes(1))).not.toBe(newNoteKey(bytes(2)))
  })

  it('puts the trimmed text under the key with expectedVersion 0, and no part of the text is in the key', async () => {
    const { port, puts } = writePort()
    const key = newNoteKey(() => Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))
    const text = '  I take the bus on Tuesdays.  '
    expect(await saveMemoryItem(port, { contextId: MEMORY, key, text, expectedVersion: 0 })).toEqual({
      ok: true,
      version: 12,
    })
    expect(puts).toEqual([{ contextId: MEMORY, key, value: 'I take the bus on Tuesdays.', expectedVersion: 0 }])
    const suffix = key.slice('user/note-'.length)
    for (const word of ['take', 'bus', 'tuesdays', 'i-take'])
      expect([word, suffix.includes(word)]).toEqual([word, false])
  })

  it('an edit sends the version it was given', async () => {
    const { port, puts } = writePort()
    await saveMemoryItem(port, {
      contextId: MEMORY,
      key: 'user/note-abcdefghij',
      text: 'New words',
      expectedVersion: 7,
    })
    expect(puts[0]).toMatchObject({ key: 'user/note-abcdefghij', value: 'New words', expectedVersion: 7 })
  })

  it('sends nothing for empty text, text over 64 KiB, or a key not of the note shape (archive/, credential/ too)', async () => {
    const { port, puts } = writePort()
    const ok = { contextId: MEMORY, key: 'user/note-abcdefghij', expectedVersion: 0 }
    expect(await saveMemoryItem(port, { ...ok, text: '   ' })).toEqual({ ok: false, reason: 'invalid' })
    expect(await saveMemoryItem(port, { ...ok, text: 'x'.repeat(MEMORY_VALUE_MAX_BYTES + 1) })).toEqual({
      ok: false,
      reason: 'tooLong',
    })
    for (const key of [
      'archive/user/note-abcdefghij/v1',
      'credential/urn%3Auuid%3A1',
      'user/diet',
      'user/note-ABCDEFGHIJ',
      'user/note-abcdefghi',
      'user/note-abcdefghijk',
      'user/note-abcdefgh1j',
    ])
      expect([key, await saveMemoryItem(port, { ...ok, key, text: 'Words' })]).toEqual([
        key,
        { ok: false, reason: 'invalid' },
      ])
    expect(puts).toEqual([])
    // CONTROL: exactly the limit is sent.
    expect(await saveMemoryItem(port, { ...ok, text: 'x'.repeat(MEMORY_VALUE_MAX_BYTES) })).toMatchObject({ ok: true })
    expect(puts).toHaveLength(1)
  })

  it('the limit counts UTF-8 bytes, not characters', () => {
    expect(utf8Bytes('aé€😀')).toBe(1 + 2 + 3 + 4)
    expect(memoryTextTooLong('€'.repeat(MEMORY_VALUE_MAX_BYTES / 3))).toBe(false)
    expect(memoryTextTooLong('€'.repeat(MEMORY_VALUE_MAX_BYTES / 3 + 1))).toBe(true)
    // Trimmed first: spaces around do not count.
    expect(memoryTextTooLong(`  ${'x'.repeat(MEMORY_VALUE_MAX_BYTES)}  `)).toBe(false)
  })

  it.each([
    ['vta/memory/put:valueTooLarge', 'tooLong'],
    ['vta/memory/put:versionConflict', 'conflict'],
    ['vta/memory/put:consentRequired', 'refused'],
  ])('a refusal %s is %s', async (code, reason) => {
    const { port } = writePort(() => refusal(code))
    expect(
      await saveMemoryItem(port, { contextId: MEMORY, key: 'user/note-abcdefghij', text: 'x', expectedVersion: 0 })
    ).toEqual({ ok: false, reason })
  })

  it("the VTA's silence is noAnswer; CONTROL: anything else thrown is unreachable", async () => {
    const item = { contextId: MEMORY, key: 'user/note-abcdefghij', text: 'x', expectedVersion: 0 }
    expect(await saveMemoryItem(writePort(noAnswer).port, item)).toEqual({ ok: false, reason: 'noAnswer' })
    expect(await saveMemoryItem(writePort(() => new Error('offline')).port, item)).toEqual({
      ok: false,
      reason: 'unreachable',
    })
  })
})

describe('which item gets which action (§3.19, "Add, Edit, Delete"): the key shape, actions only', () => {
  it("a note-shaped key with a plain value is the person's shape: Edit (with a version) and Delete", () => {
    const note = { key: 'user/note-abcdefghij', version: 4 }
    expect(personNote(note)).toBe(true)
    expect(editOffered(note)).toBe(true)
    expect(deleteOffered(note)).toBe(true)
  })

  it('CONTROL: the same key holding a plugin record gets Delete only', () => {
    const record = { key: 'user/note-abcdefghij', record: true as const, version: 4 }
    expect(personNote(record)).toBe(false)
    expect(editOffered(record)).toBe(false)
    expect(deleteOffered(record)).toBe(true)
  })

  it('CONTROL: any other key gets Delete only, a plain value or not', () => {
    for (const key of [
      'user/diet',
      'user/note-abcdefghi',
      'user/note-abcdefghijk',
      'user/note-ABCDEFGHIJ',
      'note-abcdefghij',
      'misc/user/note-abcdefghij',
      'feedback/terse',
    ]) {
      expect([key, editOffered({ key, version: 4 })]).toEqual([key, false])
      expect([key, deleteOffered({ key })]).toEqual([key, true])
    }
  })

  it('CONTROL: a note with no listed version is not offered Edit (nothing to send as expectedVersion)', () => {
    expect(editOffered({ key: 'user/note-abcdefghij' })).toBe(false)
  })

  it('archive/ and credential/ keys get no action', () => {
    for (const key of ['archive/user/note-abcdefghij/v1', 'credential/urn%3Auuid%3A1']) {
      expect([key, editOffered({ key, version: 4 }), deleteOffered({ key })]).toEqual([key, false, false])
    }
  })
})

describe('Delete (step 7.31 part 3): vta/memory/delete/0.3 of one item', () => {
  it('sends the delete of that key in that memory', async () => {
    const { port, deletes } = writePort()
    expect(await deleteMemoryItem(port, { contextId: MEMORY, key: 'user/diet' })).toEqual({ ok: true })
    expect(deletes).toEqual([{ contextId: MEMORY, key: 'user/diet' }])
  })

  it('sends nothing for an archive/ or credential/ key', async () => {
    const { port, deletes } = writePort()
    for (const key of ['archive/user/diet/v1', 'credential/urn%3Auuid%3A1', ''])
      expect(await deleteMemoryItem(port, { contextId: MEMORY, key })).toEqual({ ok: false, reason: 'invalid' })
    expect(deletes).toEqual([])
  })

  it('a failure is a value: no answer, unreachable, refused', async () => {
    const item = { contextId: MEMORY, key: 'user/diet' }
    expect(await deleteMemoryItem(writePort(noAnswer).port, item)).toEqual({ ok: false, reason: 'noAnswer' })
    expect(await deleteMemoryItem(writePort(() => new Error('x')).port, item)).toEqual({
      ok: false,
      reason: 'unreachable',
    })
    expect(await deleteMemoryItem(writePort(() => refusal('vta/memory/delete:forbidden')).port, item)).toEqual({
      ok: false,
      reason: 'refused',
    })
  })
})
