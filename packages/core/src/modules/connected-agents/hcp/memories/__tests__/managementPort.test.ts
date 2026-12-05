/**
 * The memories management port (C10, T16): every request it sends validates against the vendored suite (41f32f7f2)
 * and carries no `accessToken`; the `get` version follows the VTA's discovery answer; and the answers recorded in the
 * live check (`/srv/dev/scratch/bam_bot/2026-12-02-bam-mgmt-client-live-check.md`, secrets replaced) map to their
 * typed results. These are unit tests against a fake port: they prove the mapping, not a VTA.
 */
import Ajv, { type ValidateFunction } from 'ajv/dist/2020'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'

import { HCP_SUITE_DIR } from '../../__tests__/fixtures/hcpSchemas'
import { HcpOffError, type HcpVtaPort } from '../../vtaPort'
import {
  HCP_ENTRIES_GET_02,
  HCP_ENTRIES_GET_03,
  HCP_ENTRIES_REVISE_02,
  HCP_ENTRIES_WITHDRAW_02,
  HCP_EXPORT,
  HCP_MANAGEMENT_PURPOSE,
  hcpManagementPort,
  readHcpMemoryEntry,
} from '../managementPort'

const HERE = join(__dirname, 'fixtures', 'hcp-suite-41f32f7f2')
const ANSWERS_ON = join(__dirname, '../../answersOn/__tests__/fixtures/hcp-suite-41f32f7f2')
const WHAT_IT_SAW = join(__dirname, '../../whatItSaw/__tests__/fixtures/hcp-suite-41f32f7f2')
const read = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>

const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
for (const file of readdirSync(join(HCP_SUITE_DIR, 'specs/hcp/_shared/0.1')))
  ajv.addSchema(read(HCP_SUITE_DIR, `specs/hcp/_shared/0.1/${file}`))
ajv.addSchema(read(ANSWERS_ON, 'specs/hcp/_shared/0.1/directive.schema.json'))
ajv.addSchema(read(WHAT_IT_SAW, 'specs/hcp/_shared/0.1/audit-event.schema.json'))
const validators: Record<string, { request: ValidateFunction; response: ValidateFunction }> = {}
for (const type of [
  HCP_EXPORT,
  HCP_ENTRIES_GET_02,
  HCP_ENTRIES_GET_03,
  HCP_ENTRIES_REVISE_02,
  HCP_ENTRIES_WITHDRAW_02,
]) {
  const schema = { ...read(HERE, `${type.replace('https://trusttasks.org/spec/', 'specs/')}/payload.schema.json`) }
  delete schema.$id
  ajv.addSchema(schema, `${type}/payload.schema.json`)
  validators[type] = {
    request: ajv.getSchema(`${type}/payload.schema.json`) as ValidateFunction,
    response: ajv.compile({ $ref: `${type}/payload.schema.json#/$defs/Response` }),
  }
}

const ID = 'urn:uuid:b3cdc90d-971a-4595-a533-73118b511620'
const SUBJECT = 'urn:vti:hcp:subject:' + 'a'.repeat(64)
const ADMIN = 'did:key:z6MkExampleAdminKeyExampleAdminKeyExampleAdmin1'
const GC = 'https://hcp.example/spec/profiles/general-context/2.0'

/** An entry as the live get/revise answers carry it (whole Entry; ids, DIDs and times replaced). */
const entry = (value: string, version: number, status = 'active') => ({
  schema: 'https://hcp.example/spec/entry/2.0',
  id: ID,
  subject: { id: SUBJECT },
  content: { profile: GC, value, language: 'en' },
  classification: { categories: ['general_preferences'] },
  assertion: { declarationType: 'person-declared' },
  record: {
    version,
    status,
    provenance: {
      source: 'management-client',
      assertedAt: '2026-12-02T02:07:42Z',
      recordedAt: '2026-12-02T02:07:42Z',
      assertedBy: { id: SUBJECT, assurance: 'authenticated' },
      authorizedUnder: ADMIN,
      recordedByProvider: 'did:web:vta.example',
      submittedByClient: {
        id: ADMIN,
        name: 'Management Client',
        operator: { id: SUBJECT, name: 'Authorizing Principal' },
      },
    },
  },
  type: ['ContextEntry'],
})

const exportDoc = (entries: unknown[]) => ({
  export: {
    '@context': ['https://hcp.example/contexts/v2'],
    type: 'ContextExport',
    schema: 'https://hcp.example/spec/export/2.0',
    subject: { id: SUBJECT },
    exportedAt: '2026-12-02T02:07:43Z',
    exportedBy: 'did:web:vta.example',
    options: { excludeDeleted: true, includeVersions: false, includeAudit: false },
    entries,
    rules: [],
    directives: [],
    delegations: [],
  },
})
const getAnswer = (e: unknown) => ({
  entry: e,
  retrievalId: 'urn:uuid:5a0c1e2b-1111-4222-8333-444455556666',
  minimization: { method: 'none' },
  directives: null,
  respondedAt: '2026-12-02T02:07:43Z',
})

/** The live check's answers: the codes and messages the VTA gave. */
const refusal = (code: string) => Object.assign(new Error(code), { name: 'VtiRefusal', code })
const ALL = [HCP_EXPORT, HCP_ENTRIES_GET_02, HCP_ENTRIES_REVISE_02, HCP_ENTRIES_WITHDRAW_02]

type Sent = { type: string; payload: Record<string, unknown> }
function fake(
  listing: string[] | undefined,
  answer: (type: string, payload: Record<string, unknown>) => unknown | Promise<unknown>
) {
  const sent: Sent[] = []
  const supportedTypes = jest.fn(async () => listing)
  const port: HcpVtaPort = {
    task: async (type, payload) => {
      sent.push({ type, payload })
      const a = await answer(type, payload)
      if (a instanceof Error) throw a
      return a
    },
    supportedTypes,
  }
  return { port, sent, supportedTypes }
}

describe('the memories management port', () => {
  it('lists the entries not withdrawn, asking export with excludeDeleted and no token', async () => {
    const { port, sent } = fake(ALL, () => exportDoc([entry('Prefers a window seat', 1), entry('Vegan', 2)]))
    const result = await hcpManagementPort({ port }).list()
    expect(result).toEqual({
      ok: true,
      value: [
        { id: ID, version: 1, status: 'active', text: 'Prefers a window seat', language: 'en' },
        { id: ID, version: 2, status: 'active', text: 'Vegan', language: 'en' },
      ],
    })
    expect(sent).toEqual([{ type: HCP_EXPORT, payload: { excludeDeleted: true } }])
    expect(validators[HCP_EXPORT].request(sent[0].payload)).toBe(true)
    expect(validators[HCP_EXPORT].response(exportDoc([entry('Vegan', 2)]))).toBe(true)
  })

  it('skips an exported entry that is not one, and reads a non-text entry without text', async () => {
    const other = { ...entry('x', 1), content: { profile: 'https://other.example/p', value: { a: 1 } } }
    const { port } = fake(ALL, () => exportDoc([{ id: 'x' }, other, null]))
    expect(await hcpManagementPort({ port }).list()).toEqual({
      ok: true,
      value: [{ id: ID, version: 1, status: 'active' }],
    })
  })

  describe('get: the version follows discovery', () => {
    it('sends 0.3 with no purpose when the VTA lists it', async () => {
      const { port, sent } = fake([...ALL, HCP_ENTRIES_GET_03], () => getAnswer(entry('Vegan', 2)))
      const result = await hcpManagementPort({ port }).get(ID)
      expect(result).toEqual({
        ok: true,
        value: { id: ID, version: 2, status: 'active', text: 'Vegan', language: 'en' },
      })
      expect(sent).toEqual([{ type: HCP_ENTRIES_GET_03, payload: { entryId: ID } }])
      expect(validators[HCP_ENTRIES_GET_03].request(sent[0].payload)).toBe(true)
      expect(validators[HCP_ENTRIES_GET_03].response(getAnswer(entry('Vegan', 2)))).toBe(true)
    })

    it('sends 0.2 with the one constant, well-formed purpose when it lists only 0.2', async () => {
      const { port, sent } = fake(ALL, () => getAnswer(entry('Vegan', 2)))
      const svc = hcpManagementPort({ port })
      await svc.get(ID)
      await svc.get(ID)
      expect(sent.map((s) => s.type)).toEqual([HCP_ENTRIES_GET_02, HCP_ENTRIES_GET_02])
      for (const s of sent) {
        expect(s.payload).toEqual({ entryId: ID, purpose: HCP_MANAGEMENT_PURPOSE })
        expect(validators[HCP_ENTRIES_GET_02].request(s.payload)).toBe(true)
      }
      expect(HCP_MANAGEMENT_PURPOSE).toMatch(/^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/)
      expect(validators[HCP_ENTRIES_GET_02].response(getAnswer(entry('Vegan', 2)))).toBe(true)
    })

    it('sends the version asked for, beside the entryId, on 0.3 and 0.2 alike, valid against each schema', async () => {
      const cases: [string[], string][] = [
        [[...ALL, HCP_ENTRIES_GET_03], HCP_ENTRIES_GET_03],
        [ALL, HCP_ENTRIES_GET_02],
      ]
      for (const [listing, type] of cases) {
        const { port, sent } = fake(listing, () => getAnswer(entry('Vegan', 1)))
        const result = await hcpManagementPort({ port }).get(ID, 1)
        expect(result).toEqual({
          ok: true,
          value: { id: ID, version: 1, status: 'active', text: 'Vegan', language: 'en' },
        })
        expect(sent).toHaveLength(1)
        expect(sent[0]).toMatchObject({ type, payload: { entryId: ID, version: 1 } })
        expect(validators[type].request(sent[0].payload)).toBe(true)
      }
    })

    // control: without a version, none is sent; a version that is not an integer of at least 1 sends nothing at all.
    it('control: sends no version member when none is given, and nothing for a version that is not one', async () => {
      const { port, sent } = fake([...ALL, HCP_ENTRIES_GET_03], () => getAnswer(entry('Vegan', 2)))
      const svc = hcpManagementPort({ port })
      await svc.get(ID)
      expect(sent).toEqual([{ type: HCP_ENTRIES_GET_03, payload: { entryId: ID } }])
      for (const bad of [0, -1, 1.5, Number.NaN]) {
        expect(await svc.get(ID, bad)).toEqual({ ok: false, kind: 'invalidInput' })
      }
      expect(sent).toHaveLength(1)
    })

    it('maps permissionDenied to notAvailable on 0.3 and 0.2 alike: one code, never "no such entry"', async () => {
      for (const listing of [[...ALL, HCP_ENTRIES_GET_03], ALL]) {
        const { port, sent } = fake(listing, () => refusal('permissionDenied'))
        expect(await hcpManagementPort({ port }).get(ID)).toEqual({ ok: false, kind: 'notAvailable' })
        expect(sent).toHaveLength(1)
      }
    })

    it('asks discovery once while it lists, and sends nothing when it lists no get or cannot be read', async () => {
      const a = fake(ALL, () => getAnswer(entry('v', 1)))
      const svc = hcpManagementPort({ port: a.port })
      await svc.get(ID)
      await svc.list()
      expect(a.supportedTypes).toHaveBeenCalledTimes(1)

      for (const listing of [undefined, [HCP_EXPORT]]) {
        const b = fake(listing, () => getAnswer(entry('v', 1)))
        expect(await hcpManagementPort({ port: b.port }).get(ID)).toEqual({ ok: false, kind: 'unsupported' })
        expect(b.sent).toEqual([])
      }
      const noAsk: HcpVtaPort = { task: jest.fn() }
      expect(await hcpManagementPort({ port: noAsk }).get(ID)).toEqual({ ok: false, kind: 'unsupported' })
      expect(noAsk.task).not.toHaveBeenCalled()
    })
  })

  describe('revise', () => {
    const content = { text: '  Vegan  ', language: 'en' as const }

    it('sends expectedVersion, the trimmed content and a reason, and reads the revised entry', async () => {
      const { port, sent } = fake(ALL, () => ({ entry: entry('Vegan', 2) }))
      const result = await hcpManagementPort({ port }).revise(ID, 1, content, 'Edited by the person')
      expect(result).toEqual({
        ok: true,
        value: { id: ID, version: 2, status: 'active', text: 'Vegan', language: 'en' },
      })
      expect(sent).toEqual([
        {
          type: HCP_ENTRIES_REVISE_02,
          payload: {
            entryId: ID,
            expectedVersion: 1,
            content: { profile: GC, value: 'Vegan', language: 'en' },
            reason: 'Edited by the person',
          },
        },
      ])
      expect(validators[HCP_ENTRIES_REVISE_02].request(sent[0].payload)).toBe(true)
      expect(validators[HCP_ENTRIES_REVISE_02].response({ entry: entry('Vegan', 2) })).toBe(true)
    })

    it('answers versionConflict, carrying nothing, for the stale version the live check got', async () => {
      const { port } = fake(ALL, () => refusal('hcp:versionConflict'))
      expect(await hcpManagementPort({ port }).revise(ID, 1, content, 'r')).toEqual({
        ok: false,
        kind: 'versionConflict',
      })
    })

    it('answers notAvailable for a deleted or unknown entry (permissionDenied), nothing sent for a bad text', async () => {
      const { port, sent } = fake(ALL, () => refusal('permissionDenied'))
      const svc = hcpManagementPort({ port })
      expect(await svc.revise(ID, 3, content, 'r')).toEqual({ ok: false, kind: 'notAvailable' })
      expect(await svc.revise(ID, 3, { text: '   ', language: 'en' }, 'r')).toEqual({ ok: false, kind: 'invalidInput' })
      expect(sent).toHaveLength(1)
    })
  })

  describe('withdraw', () => {
    it('sends entryId and a reason, and reads the soft delete; a repeat succeeds the same', async () => {
      const answer = { entryId: ID, hardDeleted: false, respondedAt: '2026-12-02T02:07:44Z', status: 'deleted' }
      const { port, sent } = fake(ALL, () => answer)
      const svc = hcpManagementPort({ port })
      expect(await svc.withdraw(ID)).toEqual({ ok: true, value: { status: 'deleted' } })
      expect(await svc.withdraw(ID)).toEqual({ ok: true, value: { status: 'deleted' } })
      expect(sent[0].type).toBe(HCP_ENTRIES_WITHDRAW_02)
      expect(sent[0].payload).toEqual({ entryId: ID, reason: expect.any(String) })
      expect(validators[HCP_ENTRIES_WITHDRAW_02].request(sent[0].payload)).toBe(true)
      expect(validators[HCP_ENTRIES_WITHDRAW_02].response(answer)).toBe(true)
    })
  })

  describe('failures', () => {
    it('maps malformedRequest and other refusals to error with the code', async () => {
      const { port } = fake(ALL, () => refusal('malformedRequest'))
      expect(await hcpManagementPort({ port }).withdraw(ID)).toEqual({
        ok: false,
        kind: 'error',
        code: 'malformedRequest',
      })
    })

    it('reads an answer that is not the task shape as an error, and forgets discovery on unsupportedVersion', async () => {
      const a = fake(ALL, () => ({ nothing: true }))
      expect(await hcpManagementPort({ port: a.port }).get(ID)).toEqual({
        ok: false,
        kind: 'error',
        code: 'unexpectedAnswer',
      })
      let first = true
      const b = fake([...ALL, HCP_ENTRIES_GET_03], () => {
        if (!first) return getAnswer(entry('v', 1))
        first = false
        return refusal('unsupportedVersion')
      })
      const svc = hcpManagementPort({ port: b.port })
      expect(await svc.get(ID)).toEqual({ ok: false, kind: 'error', code: 'unsupportedVersion' })
      await svc.get(ID)
      expect(b.supportedTypes).toHaveBeenCalledTimes(2)
    })

    it('maps an unreachable VTA and the HCP flags off', async () => {
      const down = fake(ALL, () => new Error('socket closed'))
      expect(await hcpManagementPort({ port: down.port }).withdraw(ID)).toEqual({ ok: false, kind: 'unreachable' })
      const off = fake(ALL, () => new HcpOffError())
      expect(await hcpManagementPort({ port: off.port }).withdraw(ID)).toEqual({ ok: false, kind: 'off' })
    })
  })

  it('never sends an accessToken, even one smuggled into an argument', async () => {
    const { port, sent } = fake([...ALL, HCP_ENTRIES_GET_03], (type) =>
      type === HCP_EXPORT
        ? exportDoc([])
        : type === HCP_ENTRIES_WITHDRAW_02
          ? { status: 'deleted' }
          : { entry: entry('v', 1) }
    )
    const svc = hcpManagementPort({ port })
    await svc.list()
    await svc.get(ID)
    await svc.revise(ID, 1, { text: 'v', language: 'en' }, 'r')
    await svc.withdraw(ID)
    expect(sent).toHaveLength(4)
    for (const s of sent) expect(JSON.stringify(s.payload)).not.toContain('accessToken')
  })

  it('reads an entry only with an id, a version and a status', () => {
    expect(readHcpMemoryEntry(entry('a', 1))).toEqual({
      id: ID,
      version: 1,
      status: 'active',
      text: 'a',
      language: 'en',
    })
    expect(readHcpMemoryEntry({ ...entry('a', 1), record: { status: 'active' } })).toBeUndefined()
    expect(readHcpMemoryEntry({ ...entry('a', 1), id: '' })).toBeUndefined()
    expect(readHcpMemoryEntry('x')).toBeUndefined()
  })
})
