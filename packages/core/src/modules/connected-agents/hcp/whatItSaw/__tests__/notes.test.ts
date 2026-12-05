/**
 * The notes behind a read (`../notes.ts`) against a fake management port: the version read is asked for by `entryId`
 * and `version`; a refused or unknown version falls back to the current one, with "changed" when it is another version;
 * a withdrawn note reads as deleted; a note that is not the person's own shows nothing; no answer is a failure, and the
 * cache fetches each note once, again only on a retry of a failure. Unit tests: they prove the mapping, not a VTA.
 */
import type { HcpManagementResult, HcpMemoryEntry } from '../../memories/managementPort'
import { createHcpNotesCache, readHcpNote, type HcpNotesPort } from '../notes'
import { whatItSawNoteKey } from '../view'

const A = 'urn:uuid:6a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const B = 'urn:uuid:7b2e3d4c-5f6a-4b7c-9d8e-0f1a2b3c4d5e'

type Answer = HcpManagementResult<HcpMemoryEntry> | Error
const entry = (id: string, version: number, text?: string, status = 'active'): Answer => ({
  ok: true,
  value: { id, version, status, ...(text !== undefined ? { text, language: 'en' } : {}) },
})
const failure = (kind: 'notAvailable' | 'unreachable' | 'off' | 'unsupported'): Answer => ({ ok: false, kind })
const refused = (code: string): Answer => ({ ok: false, kind: 'error', code })

/** A port answering each get from `answer(entryId, version)`, recording every call. */
function port(answer: (entryId: string, version?: number) => Answer) {
  const calls: { entryId: string; version?: number }[] = []
  const notes: HcpNotesPort = {
    get: async (entryId, version) => {
      calls.push(version === undefined ? { entryId } : { entryId, version })
      const a = answer(entryId, version)
      if (a instanceof Error) throw a
      return a
    },
  }
  return { port: notes, calls }
}

describe('readHcpNote', () => {
  it('asks for the version read, by entryId and version, and shows its text', async () => {
    const vta = port((id, v) => (v === 1 ? entry(id, 1, 'Name: Maya Rivera') : entry(id, 2, 'Name: Maya R.')))
    expect(await readHcpNote(vta.port, { entryId: A, version: 1 })).toEqual({
      kind: 'text',
      text: 'Name: Maya Rivera',
      changed: false,
    })
    expect(vta.calls).toEqual([{ entryId: A, version: 1 }])
  })

  it('draws the text as the memories list does: a plugin record by its name and description', async () => {
    const record = JSON.stringify({ name: 'Grade', description: '10', body: 'ignored' })
    const vta = port((id) => entry(id, 1, record))
    expect(await readHcpNote(vta.port, { entryId: A, version: 1 })).toEqual({
      kind: 'text',
      title: 'Grade',
      text: '10',
      changed: false,
    })
  })

  it('an unknown version falls back to the current one, shown as changed since it was read', async () => {
    const vta = port((id, v) => (v === undefined ? entry(id, 3, 'Grade: 11') : failure('notAvailable')))
    expect(await readHcpNote(vta.port, { entryId: A, version: 2 })).toEqual({
      kind: 'text',
      text: 'Grade: 11',
      changed: true,
    })
    expect(vta.calls).toEqual([{ entryId: A, version: 2 }, { entryId: A }])
  })

  it('a VTA refusing the version member falls back to the current one, with "changed"', async () => {
    const vta = port((id, v) => (v === undefined ? entry(id, 2, 'Grade: 11') : refused('malformedRequest')))
    expect(await readHcpNote(vta.port, { entryId: A, version: 1 })).toMatchObject({ kind: 'text', changed: true })
  })

  // control: the current version that is the one read did not change: no line.
  it('control: a fallback whose current version is the one read is not "changed"', async () => {
    const vta = port((id, v) => (v === undefined ? entry(id, 2, 'Grade: 10') : refused('malformedRequest')))
    expect(await readHcpNote(vta.port, { entryId: A, version: 2 })).toEqual({
      kind: 'text',
      text: 'Grade: 10',
      changed: false,
    })
  })

  it('a VTA that ignores the version and answers a newer one shows it as changed', async () => {
    const vta = port((id) => entry(id, 4, 'Grade: 12'))
    expect(await readHcpNote(vta.port, { entryId: A, version: 1 })).toMatchObject({ kind: 'text', changed: true })
    expect(vta.calls).toHaveLength(1)
  })

  it('a note the person withdrew reads as deleted, at the version read or on the fallback', async () => {
    const exact = port((id) => entry(id, 1, 'Grade: 10', 'deleted'))
    expect(await readHcpNote(exact.port, { entryId: A, version: 1 })).toEqual({ kind: 'deleted' })
    const fallback = port((id, v) => (v === undefined ? entry(id, 2, 'Grade: 11', 'deleted') : failure('notAvailable')))
    expect(await readHcpNote(fallback.port, { entryId: A, version: 1 })).toEqual({ kind: 'deleted' })
  })

  it("not the person's own: refused on both reads, or an answer about another entry, shows nothing", async () => {
    const refusedBoth = port(() => failure('notAvailable'))
    expect(await readHcpNote(refusedBoth.port, { entryId: A, version: 1 })).toEqual({ kind: 'hidden' })
    expect(refusedBoth.calls).toEqual([{ entryId: A, version: 1 }, { entryId: A }])
    const other = port(() => entry(B, 1, 'Someone else'))
    expect(await readHcpNote(other.port, { entryId: A, version: 1 })).toEqual({ kind: 'hidden' })
    const otherOnFallback = port((_, v) => (v === undefined ? entry(B, 2, 'Someone else') : failure('notAvailable')))
    expect(await readHcpNote(otherOnFallback.port, { entryId: A, version: 1 })).toEqual({ kind: 'hidden' })
  })

  // control: the person's own entry, the same answer but for the id asked about, shows its text.
  it("control: the person's own entry shows its text", async () => {
    const own = port((id) => entry(id, 1, 'Mine'))
    expect(await readHcpNote(own.port, { entryId: A, version: 1 })).toMatchObject({ kind: 'text', text: 'Mine' })
  })

  it('a note with no plain text shows nothing, never its structure', async () => {
    const vta = port((id) => entry(id, 1))
    expect(await readHcpNote(vta.port, { entryId: A, version: 1 })).toEqual({ kind: 'hidden' })
  })

  it('no answer is a failure, never a fallback: unreachable, flags off, not listed, or a throw', async () => {
    const kinds: ('unreachable' | 'off' | 'unsupported')[] = ['unreachable', 'off', 'unsupported']
    for (const kind of kinds) {
      const vta = port(() => failure(kind))
      expect(await readHcpNote(vta.port, { entryId: A, version: 1 })).toEqual({ kind: 'failed' })
      expect(vta.calls).toHaveLength(1)
    }
    const throws = port(() => new Error('timeout'))
    expect(await readHcpNote(throws.port, { entryId: A, version: 1 })).toEqual({ kind: 'failed' })
    const fallbackFails = port((id, v) => (v === undefined ? failure('unreachable') : failure('notAvailable')))
    expect(await readHcpNote(fallbackFails.port, { entryId: A, version: 1 })).toEqual({ kind: 'failed' })
  })
})

describe('createHcpNotesCache', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('fetches each note once, keeps it, and tells its listeners', async () => {
    const vta = port((id) => entry(id, 1, id === A ? 'a' : 'b'))
    const cache = createHcpNotesCache(vta.port)
    const listener = jest.fn()
    cache.subscribe(listener)
    expect(cache.snapshot().size).toBe(0)
    cache.load([{ entryId: A, version: 1 }])
    expect(cache.snapshot().get(whatItSawNoteKey({ entryId: A, version: 1 }))).toEqual({ kind: 'loading' })
    await settle()
    cache.load([
      { entryId: A, version: 1 },
      { entryId: B, version: 1 },
    ])
    await settle()
    expect(vta.calls).toEqual([
      { entryId: A, version: 1 },
      { entryId: B, version: 1 },
    ])
    expect(cache.snapshot().get(whatItSawNoteKey({ entryId: B, version: 1 }))).toMatchObject({ text: 'b' })
    expect(listener).toHaveBeenCalled()
  })

  it('retries only a failed note, and shows its answer then', async () => {
    let up = false
    const vta = port((id) => (up ? entry(id, 1, 'back') : failure('unreachable')))
    const cache = createHcpNotesCache(vta.port)
    const note = { entryId: A, version: 1 }
    cache.load([note])
    await settle()
    expect(cache.snapshot().get(whatItSawNoteKey(note))).toEqual({ kind: 'failed' })
    up = true
    cache.retry(note)
    await settle()
    expect(cache.snapshot().get(whatItSawNoteKey(note))).toMatchObject({ kind: 'text', text: 'back' })
    // control: a retry of a note that did not fail sends nothing.
    cache.retry(note)
    await settle()
    expect(vta.calls).toHaveLength(2)
  })
})
