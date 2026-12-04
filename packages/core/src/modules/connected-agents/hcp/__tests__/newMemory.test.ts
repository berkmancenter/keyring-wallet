/**
 * A new memory (C3): the `entries/create` payload is exactly the brief's object and validates against the vendored
 * schema; text out of bounds sends nothing; the outcome of the call is read as the brief says. The `subject.id` is the
 * VTA's (VTI demo contract item 9): a placeholder until a create answers one, then the answered one, never the
 * manager DID.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  addHcpMemory,
  hcpCreatePayload,
  HCP_MEMORY_MAX_CHARS,
  HCP_NO_ENTRY,
  type HcpNewMemoryInput,
} from '../newMemory'
import { hcpText } from '../copy'
import { HCP_SUBJECT_KIND, type HcpSubjectCache, hcpSubjectStore, readCreatedEntry } from '../subject'
import { HCP_CONNECTION_RECORD_TYPE } from '../store'
import { HCP_ENTRIES_CREATE } from '../types'
import { HcpOffError, type HcpVtaPort } from '../vtaPort'
import { expectValid, hcpSchemas } from './fixtures/hcpSchemas'

const S = hcpSchemas()
const MANAGER = 'did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp'
const NOW = new Date('2026-11-27T10:30:00.000Z')
/** The canonical subject a VTA answers: the Management Client's pairwise id (vta-service `pairwise_subject_id`). */
const SUBJECT = 'urn:vti:hcp:subject:3f1c0a9e5b7d2c4e6f8a1b3c5d7e9f0a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d0e'
const PLACEHOLDER = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const input = (change: Partial<HcpNewMemoryInput> = {}): HcpNewMemoryInput => ({
  text: '  I prefer replies in short sentences.\n',
  language: 'en',
  subjectId: SUBJECT,
  now: NOW,
  ...change,
})

/** The entry the VTA answers with: a whole Entry, the provider-assigned members filled in, its subject the VTA's. */
const createdEntry = (subjectId = SUBJECT) => ({
  schema: 'https://hcp.example/spec/entry/2.0',
  id: 'urn:uuid:9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
  type: ['ContextEntry'],
  subject: { id: subjectId },
  content: {
    profile: 'https://hcp.example/spec/profiles/general-context/2.0',
    value: 'I prefer replies in short sentences.',
    language: 'en',
  },
  assertion: { declarationType: 'person-declared' },
  classification: { categories: ['general_preferences'] },
  record: {
    status: 'active',
    version: 1,
    provenance: {
      assertedBy: { id: subjectId, assurance: 'authenticated' },
      assertedAt: '2026-11-27T10:30:00.000Z',
      source: 'person-input',
      submittedByClient: { id: MANAGER, name: 'Keyring', operator: { id: MANAGER, name: 'The person' } },
      authorizedUnder: 'management',
      recordedByProvider: 'did:web:vta.example',
      recordedAt: '2026-11-27T10:30:01.000Z',
    },
  },
})

/** A subject cache in memory, keyed by manager DID. */
function memoryCache(initial: Record<string, string> = {}): HcpSubjectCache & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial))
  return { map, get: async (m) => map.get(m), put: async (m, s) => void map.set(m, s) }
}

/** The port, a VTA session whose state's `managerDid` is `manager` (read at each call), and a subject cache. */
function fakePort(
  answer: () => Promise<unknown>,
  manager: { did?: string } = { did: MANAGER },
  subjects: HcpSubjectCache = memoryCache({ [MANAGER]: SUBJECT })
) {
  const task = jest.fn((_type: string, _payload: Record<string, unknown>) => answer())
  const getState = jest.fn(() => ({ managerDid: manager.did }))
  return { deps: { port: { task } as HcpVtaPort, session: { getState }, subjects }, task, getState, manager }
}

/** What the screen gives: the input without the subject. */
const screenInput = (change: Partial<HcpNewMemoryInput> = {}) => {
  const { subjectId: _ignored, ...rest } = input(change)
  return rest
}

const sentSubject = (task: jest.Mock, call = 0) => (task.mock.calls[call][1] as { subject: { id: string } }).subject.id

/** The brief's object ("A new memory (C3)") for `input()`. */
const briefObject = () => ({
  schema: 'https://hcp.example/spec/entry/2.0',
  subject: { id: SUBJECT },
  content: {
    profile: 'https://hcp.example/spec/profiles/general-context/2.0',
    value: 'I prefer replies in short sentences.',
    language: 'en',
  },
  classification: { categories: ['general_preferences'] },
  assertion: { declarationType: 'person-declared' },
  record: {
    provenance: { source: 'person-input', assertedBy: { id: SUBJECT }, assertedAt: '2026-11-27T10:30:00.000Z' },
  },
})

describe('hcpCreatePayload', () => {
  it('is exactly the brief object, with the text trimmed', () => {
    expect(hcpCreatePayload(input())).toStrictEqual(briefObject())
  })

  it('validates against the vendored entries/create schema, in each app language, without accessToken', () => {
    for (const language of ['en', 'fr', 'pt-BR'] as const) {
      const payload = hcpCreatePayload(input({ language }))
      expect(payload).not.toHaveProperty('accessToken')
      expectValid(S[HCP_ENTRIES_CREATE].request, payload)
    }
  })

  // control: a model-inferred memory fails the exactness test above, though the schema alone would take it (it does
  // not check that a model-inferred assertion carries a confidence).
  it('control: the payload with declarationType "model-inferred" fails the exactness test', () => {
    const inferred = { ...hcpCreatePayload(input()), assertion: { declarationType: 'model-inferred' } }
    expect(() => expect(inferred).toStrictEqual(briefObject())).toThrow()
    expect(S[HCP_ENTRIES_CREATE].request(inferred)).toBe(true)
  })
})

describe('addHcpMemory', () => {
  it('sends entries/create once with the payload, and succeeds on a response with entry', async () => {
    const entry = createdEntry()
    expectValid(S[HCP_ENTRIES_CREATE].response, { entry })
    const { deps, task } = fakePort(async () => ({ entry }))
    expect(await addHcpMemory(deps, screenInput())).toEqual({
      ok: true,
      entry,
      created: { id: entry.id, subjectId: SUBJECT, version: 1 },
    })
    expect(task).toHaveBeenCalledTimes(1)
    expect(task).toHaveBeenCalledWith(HCP_ENTRIES_CREATE, hcpCreatePayload(input()))
  })

  it('sends nothing for empty text, text of only spaces, or 4097 characters', async () => {
    const { deps, task } = fakePort(async () => ({ entry: createdEntry() }))
    for (const text of ['', '   \n\t', 'a'.repeat(HCP_MEMORY_MAX_CHARS + 1)]) {
      expect(await addHcpMemory(deps, screenInput({ text }))).toEqual({ ok: false, invalid: true })
    }
    expect(task).not.toHaveBeenCalled()
  })

  // control: the opposite of the case above, at the bounds.
  it('control: one character, and 4096 (counting a character outside the BMP as one), are sent', async () => {
    const { deps, task } = fakePort(async () => ({ entry: createdEntry() }))
    expect((await addHcpMemory(deps, screenInput({ text: 'a' }))).ok).toBe(true)
    expect((await addHcpMemory(deps, screenInput({ text: '😀'.repeat(HCP_MEMORY_MAX_CHARS) }))).ok).toBe(true)
    expect((await addHcpMemory(deps, screenInput({ text: ` ${'a'.repeat(HCP_MEMORY_MAX_CHARS)} ` }))).ok).toBe(true)
    expect(task).toHaveBeenCalledTimes(3)
  })

  it('a VTA that gave no answer gives MemoryNoAnswer, which does not say the memory was not saved', async () => {
    const result = await addHcpMemory(
      fakePort(async () => {
        throw Object.assign(new Error('the VTA did not answer'), { name: 'VtaNoAnswer', code: 'vta:noAnswer' })
      }).deps,
      screenInput()
    )
    expect(result).toEqual({ ok: false, unreachable: true, message: { key: 'MemoryNoAnswer' } })
    expect(hcpText('MemoryNoAnswer', 'en')).toBe(
      "Your VTA didn't answer, so we don't know if this memory was saved. If you save it again, you may have it twice."
    )
  })

  it('unreachable gives MemoryNotSaved; a refusal gives its code and MemoryRefused; no entry is refused', async () => {
    expect(
      await addHcpMemory(
        fakePort(async () => {
          throw new Error('socket closed')
        }).deps,
        screenInput()
      )
    ).toEqual({ ok: false, unreachable: true, message: { key: 'MemoryNotSaved' } })
    expect(
      await addHcpMemory(
        fakePort(async () => {
          throw Object.assign(new Error('no'), { name: 'VtiRefusal', code: 'permissionDenied' })
        }).deps,
        screenInput()
      )
    ).toEqual({ ok: false, refused: 'permissionDenied', message: { key: 'MemoryRefused' } })
    expect(await addHcpMemory(fakePort(async () => ({})).deps, screenInput())).toEqual({
      ok: false,
      refused: HCP_NO_ENTRY,
      message: { key: 'MemoryRefused' },
    })
  })

  it('the HCP flags off gives off, with no message: not MemoryNotSaved', async () => {
    const result = await addHcpMemory(fakePort(async () => Promise.reject(new HcpOffError())).deps, screenInput())
    expect(result).toEqual({ ok: false, off: true })
  })

  it('reads the manager DID from the session at each save: a rotated key has no cached subject yet', async () => {
    const ROTATED_SUBJECT = 'urn:vti:hcp:subject:0e1d2c3b4a5968778695a4b3c2d1e0f00e1d2c3b4a5968778695a4b3c2d1e0f0'
    let answerSubject = SUBJECT
    const { deps, task, getState, manager } = fakePort(async () => ({ entry: createdEntry(answerSubject) }))
    await addHcpMemory(deps, screenInput())
    const ROTATED = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
    manager.did = ROTATED
    answerSubject = ROTATED_SUBJECT
    await addHcpMemory(deps, screenInput())
    await addHcpMemory(deps, screenInput())
    expect(getState).toHaveBeenCalledTimes(3)
    expect(task.mock.calls[0][1]).toStrictEqual(hcpCreatePayload(input()))
    expect(sentSubject(task, 1)).toMatch(PLACEHOLDER)
    expect(sentSubject(task, 2)).toBe(ROTATED_SUBJECT)
  })

  it('with no manager DID on the session, sends nothing and gives MemoryNoVta, never a subject of undefined', async () => {
    for (const did of [undefined, '']) {
      const { deps, task } = fakePort(async () => ({ entry: createdEntry() }), { did })
      expect(await addHcpMemory(deps, screenInput())).toEqual({
        ok: false,
        noManager: true,
        message: { key: 'MemoryNoVta' },
      })
      expect(task).not.toHaveBeenCalled()
    }
  })

  it('takes no manager DID or subject from the screen: one passed in anyway is not used', async () => {
    const { deps, task } = fakePort(async () => ({ entry: createdEntry() }))
    const sneaked = {
      ...screenInput(),
      managerDid: 'did:key:z6MkNotThePhone',
      subjectId: 'did:key:z6MkNotThePhone',
    } as unknown as Parameters<typeof addHcpMemory>[1]
    await addHcpMemory(deps, sneaked)
    expect(task.mock.calls[0][1]).toStrictEqual(hcpCreatePayload(input()))
  })
})

describe('addHcpMemory: the subject is the VTA’s (demo contract item 9)', () => {
  it('first create: sends a placeholder, never the manager DID; caches the answered subject; sends it from then on', async () => {
    const subjects = memoryCache()
    const { deps, task } = fakePort(async () => ({ entry: createdEntry() }), { did: MANAGER }, subjects)
    const first = await addHcpMemory(deps, screenInput())
    expect(first).toMatchObject({ ok: true, created: { subjectId: SUBJECT } })
    expect(sentSubject(task, 0)).toMatch(PLACEHOLDER)
    expect(JSON.stringify(task.mock.calls[0][1])).not.toContain(MANAGER)
    expect(subjects.map.get(MANAGER)).toBe(SUBJECT)
    await addHcpMemory(deps, screenInput())
    expect(task.mock.calls[1][1]).toStrictEqual(hcpCreatePayload(input()))
    expect(JSON.stringify(task.mock.calls[1][1])).not.toContain(MANAGER)
  })

  // control: with no answer cached and no cache at all, nothing is learnt and each create sends a new placeholder.
  it('control: with no cache, each create sends a fresh placeholder', async () => {
    const task = jest.fn(async () => ({ entry: createdEntry() }))
    const deps = { port: { task } as unknown as HcpVtaPort, session: { getState: () => ({ managerDid: MANAGER }) } }
    await addHcpMemory(deps, screenInput())
    await addHcpMemory(deps, screenInput())
    expect(sentSubject(task, 0)).toMatch(PLACEHOLDER)
    expect(sentSubject(task, 1)).toMatch(PLACEHOLDER)
    expect(sentSubject(task, 0)).not.toBe(sentSubject(task, 1))
  })

  it('the answer wins: a cached subject the VTA answers differently is replaced', async () => {
    const subjects = memoryCache({ [MANAGER]: 'urn:uuid:00000000-0000-4000-8000-000000000011' })
    const { deps, task } = fakePort(async () => ({ entry: createdEntry() }), { did: MANAGER }, subjects)
    await addHcpMemory(deps, screenInput())
    expect(sentSubject(task, 0)).toBe('urn:uuid:00000000-0000-4000-8000-000000000011')
    expect(subjects.map.get(MANAGER)).toBe(SUBJECT)
  })

  it('a Disclosure (a ref, no id) is saved but teaches no subject; an answer without subject.id neither', async () => {
    const subjects = memoryCache()
    const disclosure = { ref: 'ref-1', version: 1, content: { profile: 'p', value: 'v' } }
    const { deps } = fakePort(async () => ({ entry: disclosure }), { did: MANAGER }, subjects)
    expect(await addHcpMemory(deps, screenInput())).toEqual({ ok: true, entry: disclosure })
    const { subject: _s, ...noSubject } = createdEntry()
    const second = fakePort(async () => ({ entry: noSubject }), { did: MANAGER }, subjects)
    expect(await addHcpMemory(second.deps, screenInput())).toMatchObject({ ok: true, created: { id: noSubject.id } })
    expect(subjects.map.size).toBe(0)
  })

  it('a cache that fails to read or write does not stop or undo the save', async () => {
    const broken: HcpSubjectCache = {
      get: async () => Promise.reject(new Error('storage')),
      put: async () => Promise.reject(new Error('storage')),
    }
    const { deps, task } = fakePort(async () => ({ entry: createdEntry() }), { did: MANAGER }, broken)
    expect(await addHcpMemory(deps, screenInput())).toMatchObject({ ok: true })
    expect(sentSubject(task)).toMatch(PLACEHOLDER)
  })

  it('a refusal or an unreachable VTA caches nothing', async () => {
    const subjects = memoryCache()
    await addHcpMemory(
      fakePort(async () => Promise.reject(new Error('socket closed')), { did: MANAGER }, subjects).deps,
      screenInput()
    )
    expect(subjects.map.size).toBe(0)
  })
})

describe('readCreatedEntry', () => {
  it('reads id, subject.id and record.version of a whole Entry, and nothing of a Disclosure or junk', () => {
    expect(readCreatedEntry(createdEntry())).toEqual({
      id: 'urn:uuid:9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
      subjectId: SUBJECT,
      version: 1,
    })
    for (const junk of [undefined, null, 'x', [], {}, { ref: 'r' }, { id: '' }, { id: 7 }]) {
      expect(readCreatedEntry(junk)).toBeUndefined()
    }
  })
})

describe('hcpSubjectStore', () => {
  const VTA = 'did:webvh:QmVta:vta.example'
  it('persists per VTA and manager DID, as an HCP record of kind subject, across store instances', async () => {
    const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
    const a = hcpSubjectStore(agent, VTA, () => NOW)
    expect(await a.get(MANAGER)).toBeUndefined()
    await a.put(MANAGER, SUBJECT)
    expect(await hcpSubjectStore(agent, VTA).get(MANAGER)).toBe(SUBJECT)
    expect(await hcpSubjectStore(agent, 'did:webvh:QmOther:other.example').get(MANAGER)).toBeUndefined()
    expect(await a.get('did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK')).toBeUndefined()
    const rows = await agent.genericRecords.findAllByQuery({
      recordType: HCP_CONNECTION_RECORD_TYPE,
      kind: HCP_SUBJECT_KIND,
    })
    expect(rows.map((r) => r.content)).toEqual([
      { vtaDid: VTA, managerDid: MANAGER, subjectId: SUBJECT, learntAt: NOW.toISOString() },
    ])
    await a.put(MANAGER, 'urn:vti:hcp:subject:00')
    expect(await a.get(MANAGER)).toBe('urn:vti:hcp:subject:00')
  })
})
