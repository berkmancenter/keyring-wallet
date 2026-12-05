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
  HIDDEN_KEY_PREFIXES,
  isOpenKey,
  itemWords,
  listMemoryItems,
  MEMORY_ITEMS_MAX_PAGES,
  MEMORY_ITEMS_PAGE,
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
        { key: 'user/b', text: 'Newest', updatedAt: '2026-12-03T10:00:00Z' },
        { key: 'user/c', text: 'Middle', updatedAt: '2026-11-20T10:00:00Z' },
        { key: 'user/a', text: 'Oldest', updatedAt: '2026-11-01T10:00:00Z' },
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

  it('shows a plugin record by its name and description, and any other value by its text', async () => {
    const { port } = memoryVta([
      [
        live('user/diet', pluginRecord('Diet', 'Vegetarian since 2019'), '2026-12-02T10:00:00Z'),
        live('user/note-abcdefghij', '  I prefer mornings.  ', '2026-12-01T10:00:00Z'),
      ],
    ])
    const answer = await listMemoryItems(port, MEMORY)
    expect(answer.ok && answer.items).toEqual([
      { key: 'user/diet', title: 'Diet', text: 'Vegetarian since 2019', updatedAt: '2026-12-02T10:00:00Z' },
      { key: 'user/note-abcdefghij', text: 'I prefer mornings.', updatedAt: '2026-12-01T10:00:00Z' },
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

describe('itemWords', () => {
  it('a record with an empty description shows its body; one with no name shows its words alone', () => {
    expect(itemWords(pluginRecord('Diet', '', 'Body text'))).toEqual({ title: 'Diet', text: 'Body text' })
    expect(itemWords(pluginRecord('', 'Only a description'))).toEqual({ text: 'Only a description' })
    expect(itemWords(pluginRecord('Only a name', '', ''))).toEqual({ text: 'Only a name' })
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

  it('offered only with all three: a bound memory, an open key and a VTA that serves HCP', () => {
    const offered = (over: Partial<Parameters<typeof addToProfileOffered>[0]>) =>
      addToProfileOffered({ key: 'user/diet', memoryBound: true, hcpServed: true, ...over })
    expect(offered({})).toBe(true)
    expect(offered({ memoryBound: false })).toBe(false)
    expect(offered({ hcpServed: false })).toBe(false)
    expect(offered({ key: 'credential/urn%3Auuid%3A1' })).toBe(false)
    expect(offered({ key: 'archive/user/diet/v1' })).toBe(false)
  })

  it('the hidden prefixes are exactly archive/ and credential/', () => {
    expect(HIDDEN_KEY_PREFIXES).toEqual(['archive/', 'credential/'])
    expect(isOpenKey('user/archive/x')).toBe(true)
    expect(isOpenKey('credentials/x')).toBe(true)
  })
})
