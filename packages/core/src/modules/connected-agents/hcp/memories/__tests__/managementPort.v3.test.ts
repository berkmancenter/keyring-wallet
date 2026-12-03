/**
 * The management port on HCP draft-3 (324c4ee, vta-service 0.95.0): `revise` 0.3, `withdraw` 0.3 and `import` 0.2 are
 * sent where the VTA lists them (the writes with the one management purpose, which is REQUIRED there), the 0.2, 0.2 and
 * 0.1 of before otherwise, and the completion-only answer (`{ completion }`, HCP 5.6) reads as a committed operation.
 * Requests are checked against the vendored schemas (`fixtures/hcp-suite-v3-324c4ee`). Unit tests against a fake port.
 */
import Ajv, { type ValidateFunction } from 'ajv/dist/2020'
import { readFileSync } from 'fs'
import { join } from 'path'

import type { HcpVtaPort } from '../../vtaPort'
import {
  HCP_ENTRIES_GET_03,
  HCP_ENTRIES_REVISE_02,
  HCP_ENTRIES_REVISE_03,
  HCP_ENTRIES_WITHDRAW_02,
  HCP_ENTRIES_WITHDRAW_03,
  HCP_EXPORT,
  HCP_IMPORT,
  HCP_IMPORT_02,
  HCP_MANAGEMENT_PURPOSE,
  hcpManagementPort,
} from '../managementPort'

const DIR = join(__dirname, 'fixtures', 'hcp-suite-v3-324c4ee')
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
const validators: Record<string, { request: ValidateFunction; response: ValidateFunction }> = {}
for (const type of [HCP_ENTRIES_REVISE_03, HCP_ENTRIES_WITHDRAW_03, HCP_IMPORT_02]) {
  const file = `specs/${type.replace('https://trusttasks.org/spec/', '')}/payload.schema.json`
  const schema = JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Record<string, unknown>
  delete schema.$id
  ajv.addSchema(schema, `${type}/payload.schema.json`)
  validators[type] = {
    request: ajv.getSchema(`${type}/payload.schema.json`) as ValidateFunction,
    response: ajv.compile({ $ref: `${type}/payload.schema.json#/$defs/Response` }),
  }
}

const ID = 'urn:uuid:b3cdc90d-971a-4595-a533-73118b511620'
const SUBJECT = 'urn:vti:hcp:subject:' + 'a'.repeat(64)
const GC = 'https://hcp.example/spec/profiles/general-context/2.0'
const COMPLETION = { completion: { outcome: 'committed', representation: 'not-included' } }
const entry = (value: string, version: number) => ({
  schema: 'https://hcp.example/spec/entry/2.0',
  id: ID,
  subject: { id: SUBJECT },
  content: { profile: GC, value, language: 'en' },
  classification: { categories: ['general_preferences'] },
  assertion: { declarationType: 'person-declared' },
  record: { version, status: 'active', provenance: { source: 'management-client' } },
})

const NEW = [HCP_EXPORT, HCP_ENTRIES_GET_03, HCP_ENTRIES_REVISE_03, HCP_ENTRIES_WITHDRAW_03, HCP_IMPORT_02, HCP_IMPORT]
const OLD = [HCP_EXPORT, HCP_ENTRIES_GET_03, HCP_ENTRIES_REVISE_02, HCP_ENTRIES_WITHDRAW_02, HCP_IMPORT]

type Sent = { type: string; payload: Record<string, unknown> }
function fake(listing: string[] | undefined, answer: (type: string, payload: Record<string, unknown>) => unknown) {
  const sent: Sent[] = []
  const port: HcpVtaPort = {
    task: async (type, payload) => {
      sent.push({ type, payload })
      return answer(type, payload)
    },
    supportedTypes: async () => listing,
  }
  return { port, sent }
}
const content = { text: 'Vegan', language: 'en' as const }

describe('revise on draft-3', () => {
  it('sends 0.3 with the management purpose where the VTA lists it', async () => {
    const { port, sent } = fake(NEW, () => ({ entry: entry('Vegan', 2) }))
    const result = await hcpManagementPort({ port }).revise(ID, 1, content, 'Edited by the person')
    expect(result).toMatchObject({ ok: true, value: { id: ID, version: 2, text: 'Vegan' } })
    expect(sent).toHaveLength(1)
    expect(sent[0].type).toBe(HCP_ENTRIES_REVISE_03)
    expect(sent[0].payload.purpose).toBe(HCP_MANAGEMENT_PURPOSE)
    expect(sent[0].payload).not.toHaveProperty('accessToken')
    expect(validators[HCP_ENTRIES_REVISE_03].request(sent[0].payload)).toBe(true)
  })

  it('a request without a purpose is not a valid 0.3 request (what the schema requires)', () => {
    const { purpose: _purpose, ...rest } = {
      entryId: ID,
      expectedVersion: 1,
      content: { profile: GC, value: 'x', language: 'en' },
      reason: 'r',
      purpose: HCP_MANAGEMENT_PURPOSE,
    }
    expect(validators[HCP_ENTRIES_REVISE_03].request(rest)).toBe(false)
  })

  it('falls back to 0.2, with no purpose, where only 0.2 is listed', async () => {
    const { port, sent } = fake(OLD, () => ({ entry: entry('Vegan', 2) }))
    expect((await hcpManagementPort({ port }).revise(ID, 1, content, 'r')).ok).toBe(true)
    expect(sent[0].type).toBe(HCP_ENTRIES_REVISE_02)
    expect(sent[0].payload).not.toHaveProperty('purpose')
  })

  it('reads the entry back after a completion-only answer (the revision committed)', async () => {
    expect(validators[HCP_ENTRIES_REVISE_03].response(COMPLETION)).toBe(true)
    const { port, sent } = fake(NEW, (type) =>
      type === HCP_ENTRIES_REVISE_03 ? COMPLETION : { entry: entry('Vegan', 2) }
    )
    const result = await hcpManagementPort({ port }).revise(ID, 1, content, 'r')
    expect(result).toMatchObject({ ok: true, value: { id: ID, version: 2 } })
    expect(sent.map((s) => s.type)).toEqual([HCP_ENTRIES_REVISE_03, HCP_ENTRIES_GET_03])
  })

  it('answers unsupported, sending nothing, where neither version is listed', async () => {
    const { port, sent } = fake([HCP_EXPORT], () => ({}))
    expect(await hcpManagementPort({ port }).revise(ID, 1, content, 'r')).toEqual({ ok: false, kind: 'unsupported' })
    expect(sent).toHaveLength(0)
  })
})

describe('withdraw on draft-3', () => {
  it('sends 0.3 with the management purpose and reads the soft delete', async () => {
    const answer = { entryId: ID, hardDeleted: false, respondedAt: '2026-12-03T02:07:44Z', status: 'deleted' }
    const { port, sent } = fake(NEW, () => answer)
    expect(await hcpManagementPort({ port }).withdraw(ID)).toEqual({ ok: true, value: { status: 'deleted' } })
    expect(sent[0].type).toBe(HCP_ENTRIES_WITHDRAW_03)
    expect(sent[0].payload).toEqual({ entryId: ID, reason: expect.any(String), purpose: HCP_MANAGEMENT_PURPOSE })
    expect(validators[HCP_ENTRIES_WITHDRAW_03].request(sent[0].payload)).toBe(true)
    expect(validators[HCP_ENTRIES_WITHDRAW_03].response(answer)).toBe(true)
  })

  it('reads a completion-only answer as committed', async () => {
    expect(validators[HCP_ENTRIES_WITHDRAW_03].response(COMPLETION)).toBe(true)
    const { port } = fake(NEW, () => COMPLETION)
    expect(await hcpManagementPort({ port }).withdraw(ID)).toEqual({ ok: true, value: { status: 'deleted' } })
  })

  it('does not take a completion-only member with others as one', async () => {
    const { port } = fake(NEW, () => ({ ...COMPLETION, extra: 1 }))
    expect((await hcpManagementPort({ port }).withdraw(ID)).ok).toBe(false)
  })

  it('falls back to 0.2, with no purpose, where only 0.2 is listed', async () => {
    const { port, sent } = fake(OLD, () => ({ entryId: ID, status: 'deleted' }))
    expect((await hcpManagementPort({ port }).withdraw(ID)).ok).toBe(true)
    expect(sent[0].type).toBe(HCP_ENTRIES_WITHDRAW_02)
    expect(sent[0].payload).toEqual({ entryId: ID, reason: expect.any(String) })
  })
})

describe('import on draft-3', () => {
  const doc = { schema: 'https://hcp.example/spec/export/2.0', entries: [] }
  const answer = { outcomes: [{ id: ID, outcome: 'imported' }], dryRun: true }

  it('sends 0.2 where the VTA lists it, the same request as 0.1', async () => {
    const { port, sent } = fake(NEW, () => answer)
    const result = await hcpManagementPort({ port }).importContext(doc, { dryRun: true })
    expect(result.ok).toBe(true)
    expect(sent[0].type).toBe(HCP_IMPORT_02)
    expect(sent[0].payload).toEqual({ export: doc, dryRun: true })
    expect(validators[HCP_IMPORT_02].response(answer)).toBe(true)
  })

  it('falls back to 0.1 where only 0.1 is listed', async () => {
    const { port, sent } = fake(OLD, () => answer)
    expect((await hcpManagementPort({ port }).importContext(doc, { dryRun: true })).ok).toBe(true)
    expect(sent[0].type).toBe(HCP_IMPORT)
  })
})
