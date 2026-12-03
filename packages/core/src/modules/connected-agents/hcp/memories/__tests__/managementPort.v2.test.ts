/**
 * The V2 management tasks of the management port: every request validates against the schemas in
 * `fixtures/hcp-suite-v2-56aa838d8` (trust-tasks-tf `main`, plus the merged chunked-transfer PR #1486), every answer
 * maps to a typed result, and every method answers `unsupported` without sending when the VTA does not list its type.
 * Unit tests against a fake port: they prove the mapping and the gating, not a VTA.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import Ajv, { type ValidateFunction } from 'ajv/dist/2020'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'

import { HcpOffError, type HcpVtaPort } from '../../vtaPort'
import {
  AUDIT_VERIFY,
  HCP_DIRECTIVES_LIST,
  HCP_DIRECTIVES_REMOVE,
  HCP_DIRECTIVES_SET,
  HCP_ENTRIES_CONFIRM,
  HCP_ENTRIES_HARD_DELETE,
  HCP_ENTRIES_RESTRICT_PURPOSES,
  HCP_ENTRIES_SET_CATEGORIES,
  HCP_ENTRIES_WITHDRAW_02,
  HCP_EXPORT,
  HCP_EXPORT_INITIATE,
  HCP_GRANTS_LIST,
  HCP_IMPORT,
  HCP_IMPORT_FINALIZE,
  HCP_IMPORT_INITIATE,
  HCP_RULES_LIST,
  HCP_RULES_REMOVE,
  HCP_RULES_SET,
  HCP_TRANSFER_END,
  HCP_TRANSFER_GET_CHUNK,
  HCP_TRANSFER_PUT_CHUNK,
  HCP_IMPORT_SINGLE_MAX_BYTES,
  HCP_MAX_CHUNK_SIZE,
  HCP_MAX_TRANSFER_BYTES,
  HCP_MIN_CHUNK_SIZE,
  hcpManagementPort,
  type HcpManagementPort,
} from '../managementPort'

const DIR = join(__dirname, 'fixtures', 'hcp-suite-v2-56aa838d8')
const readJson = (file: string) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Record<string, unknown>

const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
for (const file of readdirSync(join(DIR, 'specs/hcp/_shared/0.1')))
  ajv.addSchema(readJson(`specs/hcp/_shared/0.1/${file}`))
// These three have an `$id` without a file name, but are referenced by file path: add each under the URL of its file.
for (const file of [
  'specs/_framework/0.2/framework.schema.json',
  'specs/_framework/0.3/framework.schema.json',
  'specs/_framework/0.4/framework.schema.json',
  'specs/vta/_shared/0.1/backup-transfer.schema.json',
]) {
  const schema = { ...readJson(file) }
  delete schema.$id
  ajv.addSchema(schema, `https://trusttasks.org/${file.replace(/^specs\//, 'spec/')}`)
}

const validators: Record<string, { request: ValidateFunction; response: ValidateFunction }> = {}
for (const type of [
  HCP_GRANTS_LIST,
  HCP_DIRECTIVES_LIST,
  HCP_DIRECTIVES_SET,
  HCP_DIRECTIVES_REMOVE,
  HCP_RULES_SET,
  HCP_RULES_LIST,
  HCP_RULES_REMOVE,
  HCP_ENTRIES_HARD_DELETE,
  HCP_ENTRIES_CONFIRM,
  HCP_ENTRIES_SET_CATEGORIES,
  HCP_ENTRIES_RESTRICT_PURPOSES,
  HCP_IMPORT,
  HCP_EXPORT,
  AUDIT_VERIFY,
  HCP_EXPORT_INITIATE,
  HCP_TRANSFER_GET_CHUNK,
  HCP_TRANSFER_END,
  HCP_IMPORT_INITIATE,
  HCP_TRANSFER_PUT_CHUNK,
  HCP_IMPORT_FINALIZE,
]) {
  const schema = { ...readJson(`${type.replace('https://trusttasks.org/spec/', 'specs/')}/payload.schema.json`) }
  delete schema.$id
  ajv.addSchema(schema, `${type}/payload.schema.json`)
  validators[type] = {
    request: ajv.getSchema(`${type}/payload.schema.json`) as ValidateFunction,
    response: ajv.compile({ $ref: `${type}/payload.schema.json#/$defs/Response` }),
  }
}

const URN = (n: number) => `urn:uuid:b3cdc90d-971a-4595-a533-${String(n).padStart(12, '0')}`
const ID = URN(1)
const SUBJECT = 'urn:vti:hcp:subject:' + 'a'.repeat(64)
const NOW = '2026-12-02T02:07:42Z'

const entry = (version: number) => ({
  schema: 'https://hcp.example/spec/entry/2.0',
  id: ID,
  subject: { id: SUBJECT },
  content: { profile: 'https://hcp.example/spec/profiles/general-context/2.0', value: 'v', language: 'en' },
  classification: { categories: ['general_preferences'] },
  assertion: { declarationType: 'person-declared' },
  record: {
    version,
    status: 'active',
    provenance: {
      source: 'management-client',
      assertedAt: NOW,
      recordedAt: NOW,
      assertedBy: { id: SUBJECT, assurance: 'authenticated' },
      authorizedUnder: 'did:key:z6MkExampleAdminKeyExampleAdminKeyExampleAdmin1',
      recordedByProvider: 'did:web:vta.example',
      submittedByClient: { id: 'did:key:z6MkExample', name: 'Management Client', operator: { id: SUBJECT, name: 'P' } },
    },
  },
  type: ['ContextEntry'],
})
const directive = {
  directiveId: URN(2),
  action: 'share',
  effect: 'ask-first',
  text: 'ask me first',
  setBy: SUBJECT,
  createdAt: NOW,
}
const rule = { ruleId: URN(3), effect: 'deny', operators: ['did:web:ops.example'], setBy: SUBJECT, createdAt: NOW }
const grant = {
  grantId: URN(4),
  subject: { id: SUBJECT },
  authorizingPrincipal: { id: SUBJECT },
  client: { id: 'did:key:z6MkAgent', name: 'An agent', operator: { id: 'did:web:op.example', name: 'Op' } },
  access: [
    {
      type: 'https://hcp.example/spec/authorization/context-access',
      actions: ['read'],
      categories: ['general_preferences'],
      purposes: [{ code: 'https://registry.trustoverip.org/dtg/purpose/task-execution/1', description: 'd' }],
    },
  ],
  grantType: 'temporary',
  issuedAt: NOW,
  expiresAt: '2026-12-03T02:07:42Z',
  status: 'active',
}
const exportDoc = (pad = '') => ({
  '@context': ['https://hcp.example/contexts/v2'],
  type: 'ContextExport',
  schema: 'https://hcp.example/spec/export/2.0',
  subject: { id: SUBJECT },
  exportedAt: NOW,
  exportedBy: 'did:web:vta.example',
  options: { excludeDeleted: true, includeVersions: false, includeAudit: false },
  entries: pad ? [{ pad }] : [],
  rules: [],
  directives: [],
  delegations: [],
})

const answers: Record<string, unknown> = {
  [HCP_GRANTS_LIST]: { grants: [grant], nextCursor: 'next' },
  [HCP_DIRECTIVES_LIST]: { directives: [directive] },
  [HCP_DIRECTIVES_SET]: { directive },
  [HCP_DIRECTIVES_REMOVE]: {},
  [HCP_RULES_LIST]: { rules: [rule] },
  [HCP_RULES_SET]: { rule },
  [HCP_RULES_REMOVE]: {},
  [HCP_ENTRIES_HARD_DELETE]: { entryId: ID, hardDeleted: true, respondedAt: NOW },
  [HCP_ENTRIES_CONFIRM]: { entry: entry(2) },
  [HCP_ENTRIES_SET_CATEGORIES]: { entry: entry(2) },
  [HCP_ENTRIES_RESTRICT_PURPOSES]: { entry: entry(2) },
  [HCP_IMPORT]: { outcomes: [{ id: ID, outcome: 'imported' }], dryRun: true },
  [HCP_EXPORT]: { export: exportDoc() },
  [AUDIT_VERIFY]: {
    verified: true,
    entriesExamined: 3,
    entriesVerified: 3,
    legacySkipped: 0,
    unparseableSkipped: 0,
    ext: { 'org.openvtc.vta': { checkpoints: { status: 'consistent', verifiedCheckpoints: 2, attestedEntries: 3 } } },
  },
}

/** Each method with a call that sends exactly one task of the given type. */
const CALLS: Array<[string, string, (p: HcpManagementPort) => Promise<{ ok: boolean }>]> = [
  ['listGrants', HCP_GRANTS_LIST, (p) => p.listGrants({ status: 'active', limit: 10, cursor: 'c' })],
  ['listDirectives', HCP_DIRECTIVES_LIST, (p) => p.listDirectives()],
  [
    'setDirective',
    HCP_DIRECTIVES_SET,
    (p) => p.setDirective({ action: 'share', effect: 'ask-first', text: 'ask me first', categories: ['health'] }),
  ],
  ['removeDirective', HCP_DIRECTIVES_REMOVE, (p) => p.removeDirective(URN(2))],
  ['listRules', HCP_RULES_LIST, (p) => p.listRules()],
  ['setRule', HCP_RULES_SET, (p) => p.setRule({ operators: ['did:web:ops.example'], categories: ['health'] })],
  ['removeRule', HCP_RULES_REMOVE, (p) => p.removeRule(URN(3))],
  ['hardDelete', HCP_ENTRIES_HARD_DELETE, (p) => p.hardDelete(ID)],
  ['confirmEntry', HCP_ENTRIES_CONFIRM, (p) => p.confirmEntry(ID, 'confirmed', 1)],
  ['setEntryCategories', HCP_ENTRIES_SET_CATEGORIES, (p) => p.setEntryCategories(ID, ['health'], 1)],
  [
    'restrictEntryPurposes',
    HCP_ENTRIES_RESTRICT_PURPOSES,
    (p) => p.restrictEntryPurposes(ID, ['https://registry.trustoverip.org/dtg/purpose/task-execution/1'], 1),
  ],
  ['importContext', HCP_IMPORT, (p) => p.importContext(exportDoc(), { dryRun: true, categoryMap: { a: 'b' } })],
  ['exportContext', HCP_EXPORT, (p) => p.exportContext({ excludeDeleted: true })],
  ['auditCheckpoints', AUDIT_VERIFY, (p) => p.auditCheckpoints()],
]
const MUTATING = [
  'setDirective',
  'removeDirective',
  'setRule',
  'removeRule',
  'hardDelete',
  'confirmEntry',
  'setEntryCategories',
  'restrictEntryPurposes',
  'importContext',
]

type Sent = { type: string; payload: Record<string, unknown> }
function fake(listing: string[] | undefined, answer: (type: string, payload: Record<string, unknown>) => unknown) {
  const sent: Sent[] = []
  const port: HcpVtaPort = {
    task: async (type, payload) => {
      sent.push({ type, payload })
      const a = answer(type, payload)
      if (a instanceof Error) throw a
      return a
    },
    supportedTypes: async () => listing,
  }
  return { port, sent }
}
const refusal = (code: string) => Object.assign(new Error(code), { name: 'VtiRefusal', code })
const ALL_V2 = [...new Set(CALLS.map((c) => c[1]))]

describe('the V2 management tasks', () => {
  it.each(CALLS)('%s sends a request the spec accepts, with no token, and reads the answer', async (_n, type, call) => {
    const { port, sent } = fake(ALL_V2, (t) => answers[t])
    const result = await call(hcpManagementPort({ port }))
    expect(result.ok).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].type).toBe(type)
    const v = validators[type]
    expect(v.request(sent[0].payload)).toBe(true)
    expect(v.response(answers[type])).toBe(true)
    expect(JSON.stringify(sent[0].payload)).not.toContain('accessToken')
  })

  it.each(CALLS)('%s is unsupported, sending nothing, when the VTA does not list %s', async (_n, type, call) => {
    for (const listing of [ALL_V2.filter((t) => t !== type), [HCP_ENTRIES_WITHDRAW_02], undefined, []]) {
      const { port, sent } = fake(listing, (t) => answers[t])
      expect(await call(hcpManagementPort({ port }))).toEqual({ ok: false, kind: 'unsupported' })
      expect(sent).toEqual([])
    }
  })

  it('maps the answers to typed values', async () => {
    const { port } = fake(ALL_V2, (t) => answers[t])
    const svc = hcpManagementPort({ port })
    expect(await svc.listGrants()).toEqual({
      ok: true,
      value: {
        grants: [
          {
            grantId: URN(4),
            status: 'active',
            issuedAt: NOW,
            expiresAt: '2026-12-03T02:07:42Z',
            clientId: 'did:key:z6MkAgent',
            clientName: 'An agent',
          },
        ],
        nextCursor: 'next',
      },
    })
    expect(await svc.listDirectives()).toEqual({
      ok: true,
      value: [{ directiveId: URN(2), action: 'share', effect: 'ask-first', text: 'ask me first', createdAt: NOW }],
    })
    expect(await svc.listRules()).toEqual({
      ok: true,
      value: [{ ruleId: URN(3), effect: 'deny', operators: ['did:web:ops.example'], createdAt: NOW }],
    })
    expect(await svc.hardDelete(ID)).toEqual({ ok: true, value: { entryId: ID, respondedAt: NOW } })
    const confirmed = await svc.confirmEntry(ID, 'rejected', 1)
    expect(confirmed.ok && confirmed.value.version).toBe(2)
    expect(await svc.importContext(exportDoc())).toEqual({
      ok: true,
      value: { outcomes: [{ id: ID, outcome: 'imported' }], dryRun: true },
    })
    expect(await svc.exportContext()).toEqual({ ok: true, value: exportDoc() })
  })

  it('maps refusals: not-this-client, a stale version, other codes, unreachable and off', async () => {
    const run = async (answer: unknown) =>
      hcpManagementPort({ port: fake(ALL_V2, () => answer).port }).confirmEntry(ID, 'confirmed', 1)
    expect(await run(refusal('permissionDenied'))).toEqual({ ok: false, kind: 'notAvailable' })
    expect(await run(refusal('hcp:versionConflict'))).toEqual({ ok: false, kind: 'versionConflict' })
    expect(await run(refusal('malformedRequest'))).toEqual({ ok: false, kind: 'error', code: 'malformedRequest' })
    expect(await run(new Error('socket'))).toEqual({ ok: false, kind: 'unreachable' })
    expect(await run(new HcpOffError())).toEqual({ ok: false, kind: 'off' })
    expect(await run({ entry: 'x' })).toEqual({ ok: false, kind: 'error', code: 'unexpectedAnswer' })
    expect(await run({ nope: 1 })).toEqual({ ok: false, kind: 'error', code: 'unexpectedAnswer' })
  })

  it('refuses a malformed input without sending', async () => {
    const { port, sent } = fake(ALL_V2, (t) => answers[t])
    const svc = hcpManagementPort({ port })
    const bad = { ok: false, kind: 'invalidInput' }
    expect(await svc.setRule({ categories: ['health'] })).toEqual(bad) // needs operators or requires
    expect(await svc.setRule({ operators: [] })).toEqual(bad)
    expect(await svc.setDirective({ action: 'share', effect: 'deny', text: '  ' })).toEqual(bad)
    expect(await svc.removeDirective('not-a-urn')).toEqual(bad)
    expect(await svc.hardDelete('')).toEqual(bad)
    expect(await svc.confirmEntry(ID, 'confirmed', 0)).toEqual(bad)
    expect(await svc.setEntryCategories(ID, [], 1)).toEqual(bad)
    expect(await svc.setEntryCategories(ID, ['a', 'a'], 1)).toEqual(bad)
    expect(await svc.restrictEntryPurposes(ID, ['x', 'x'], 1)).toEqual(bad)
    expect(await svc.listGrants({ limit: 0 })).toEqual(bad)
    expect(sent).toEqual([])
  })

  it('lifts a purpose restriction with null (the spec allows it) and sends no token', async () => {
    const { port, sent } = fake(ALL_V2, (t) => answers[t])
    await hcpManagementPort({ port }).restrictEntryPurposes(ID, null, 3)
    expect(sent[0].payload).toEqual({ entryId: ID, permittedPurposes: null, expectedVersion: 3 })
    expect(validators[HCP_ENTRIES_RESTRICT_PURPOSES].request(sent[0].payload)).toBe(true)
  })

  it('never sends an accessToken: a top-level one is dropped, one at any depth of an imported document is refused', async () => {
    const { port, sent } = fake(ALL_V2, (t) => answers[t])
    const svc = hcpManagementPort({ port })
    for (const [, , call] of CALLS) await call(svc)
    for (const s of sent) expect(Object.keys(s.payload)).not.toContain('accessToken')
    const before = sent.length
    const nested = { ...exportDoc(), entries: [{ deep: [{ accessToken: 'secret' }] }] }
    expect(await svc.importContext({ ...exportDoc(), accessToken: 'secret' })).toEqual({
      ok: false,
      kind: 'invalidInput',
    })
    expect(await svc.importContext(nested)).toEqual({ ok: false, kind: 'invalidInput' })
    expect(sent).toHaveLength(before)
    expect(JSON.stringify(sent)).not.toContain('secret')
  })

  it('refuses a malformed categoryMap without sending', async () => {
    const { port, sent } = fake(ALL_V2, (t) => answers[t])
    const svc = hcpManagementPort({ port })
    const bad = { ok: false, kind: 'invalidInput' }
    expect(await svc.importContext(exportDoc(), { categoryMap: { a: '' } })).toEqual(bad)
    expect(await svc.importContext(exportDoc(), { categoryMap: { '': 'b' } })).toEqual(bad)
    expect(await svc.importContext(exportDoc(), { categoryMap: { a: 5 as unknown as string } })).toEqual(bad)
    expect(sent).toEqual([])
  })

  it('refuses an answer about another entry than the one asked about', async () => {
    const other = URN(9)
    const { port } = fake(ALL_V2, (t) =>
      t === HCP_ENTRIES_HARD_DELETE
        ? { entryId: other, hardDeleted: true, respondedAt: NOW }
        : { entry: { ...entry(2), id: other } }
    )
    const svc = hcpManagementPort({ port })
    const wrong = { ok: false, kind: 'error', code: 'unexpectedAnswer' }
    expect(await svc.hardDelete(ID)).toEqual(wrong)
    expect(await svc.confirmEntry(ID, 'confirmed', 1)).toEqual(wrong)
    expect(await svc.setEntryCategories(ID, ['health'], 1)).toEqual(wrong)
    expect(await svc.restrictEntryPurposes(ID, null, 1)).toEqual(wrong)
  })

  describe('a retry of a mutating call', () => {
    // The fake mints a document id per `task` call, as `VtaClient.task` does (`urn:uuid:` per document).
    it.each(MUTATING)('%s: the second attempt is a new call, so a new document with a new id', async (name) => {
      const call = CALLS.find((c) => c[0] === name)!
      const documents: Array<{ id: string; type: string; payload: Record<string, unknown> }> = []
      let n = 0
      let failNext = true
      const port: HcpVtaPort = {
        task: async (type, payload) => {
          documents.push({ id: URN(100 + ++n), type, payload })
          if (failNext) {
            failNext = false
            throw new Error('connection lost after the send')
          }
          return answers[type]
        },
        supportedTypes: async () => ALL_V2,
      }
      const svc = hcpManagementPort({ port })
      expect(await call[2](svc)).toEqual({ ok: false, kind: 'unreachable' })
      expect(await call[2](svc)).toMatchObject({ ok: true })
      expect(documents).toHaveLength(2)
      expect(documents[1].id).not.toBe(documents[0].id)
      // The content is the same request; nothing in it is an id or key that would make it the same document.
      expect(documents[1].payload).toEqual(documents[0].payload)
      expect(documents[1].payload).not.toBe(documents[0].payload)
      expect(
        Object.keys(documents[0].payload).filter((k) => /^(id|documentId|threadId|nonce|idempotency)/i.test(k))
      ).toEqual([])
    })

    it('a refused attempt is not remembered either: the next call goes out again', async () => {
      let sentCount = 0
      const port: HcpVtaPort = {
        task: async (type) => {
          sentCount++
          if (sentCount === 1) throw refusal('hcp:versionConflict')
          return answers[type]
        },
        supportedTypes: async () => ALL_V2,
      }
      const svc = hcpManagementPort({ port })
      expect(await svc.hardDelete(ID)).toEqual({ ok: false, kind: 'versionConflict' })
      expect(await svc.hardDelete(ID)).toMatchObject({ ok: true })
      expect(sentCount).toBe(2)
    })
  })

  it('logs nothing: no console output while every method runs, including refusals', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(() => undefined)
    )
    try {
      for (const answer of [undefined, refusal('malformedRequest'), new Error('x')]) {
        const { port } = fake(ALL_V2, (t) => answer ?? answers[t])
        const svc = hcpManagementPort({ port })
        for (const [, , call] of CALLS) await call(svc)
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  describe('signed audit checkpoints', () => {
    const verify = (extra: Record<string, unknown>) => ({ ...(answers[AUDIT_VERIFY] as object), ...extra })
    it('reads ext checkpoints', async () => {
      const { port } = fake([AUDIT_VERIFY], () => answers[AUDIT_VERIFY])
      expect(await hcpManagementPort({ port }).auditCheckpoints()).toEqual({
        ok: true,
        value: {
          chainVerified: true,
          checkpoints: { status: 'consistent', verifiedCheckpoints: 2, attestedEntries: 3 },
        },
      })
    })
    it('answers no checkpoints from a VTA that sends none', async () => {
      const { port } = fake([AUDIT_VERIFY], () => verify({ ext: undefined }))
      expect(await hcpManagementPort({ port }).auditCheckpoints()).toEqual({ ok: true, value: { chainVerified: true } })
    })
    it('refuses an ext checkpoints member that is not a report, rather than reading it as none', async () => {
      const { port } = fake([AUDIT_VERIFY], () => verify({ ext: { 'org.openvtc.vta': { checkpoints: 'consistent' } } }))
      expect(await hcpManagementPort({ port }).auditCheckpoints()).toEqual({
        ok: false,
        kind: 'error',
        code: 'unexpectedAnswer',
      })
    })
    it('carries a status that is not consistent', async () => {
      const { port } = fake([AUDIT_VERIFY], () =>
        verify({
          verified: false,
          ext: { 'org.openvtc.vta': { checkpoints: { status: 'truncated', detail: 'x', verifiedCheckpoints: 1 } } },
        })
      )
      const r = await hcpManagementPort({ port }).auditCheckpoints()
      expect(r).toEqual({
        ok: true,
        value: { chainVerified: false, checkpoints: { status: 'truncated', verifiedCheckpoints: 1 } },
      })
    })
  })

  describe('the answers a live VTA (VTI main 6c236552, 2026-12-02) gave', () => {
    // From `/srv/dev/scratch/bam_bot/2026-12-02-bam-vti-main-image-evidence/mc-v2-result.json`, ids as recorded.
    const LIVE_DISCOVERY_HCP = [
      'hcp/audit/read/0.1',
      'hcp/directives/list/0.1',
      'hcp/directives/remove/0.1',
      'hcp/directives/set/0.1',
      'hcp/disclosures/summary/0.1',
      'hcp/entries/confirm/0.1',
      'hcp/entries/create/0.1',
      'hcp/entries/get/0.1',
      'hcp/entries/get/0.2',
      'hcp/entries/get/0.3',
      'hcp/entries/hard-delete/0.1',
      'hcp/entries/query/0.1',
      'hcp/entries/restrict-purposes/0.1',
      'hcp/entries/revise/0.1',
      'hcp/entries/revise/0.2',
      'hcp/entries/set-categories/0.1',
      'hcp/entries/withdraw/0.1',
      'hcp/entries/withdraw/0.2',
      'hcp/export/0.1',
      'hcp/grants/list/0.1',
      'hcp/grants/read-own/0.1',
      'hcp/grants/relinquish/0.1',
      'hcp/grants/request/0.1',
      'hcp/grants/revoke/0.1',
      'hcp/import/0.1',
      'hcp/rules/list/0.1',
      'hcp/rules/remove/0.1',
      'hcp/rules/set/0.1',
      'hcp/shares/report/0.1',
    ].map((t) => `https://trusttasks.org/spec/${t}`)
    const liveGrant = {
      access: [
        {
          actions: ['read'],
          categories: ['general_preferences'],
          purposes: [
            { code: 'https://registry.trustoverip.org/dtg/purpose/task-execution/1', description: 'Carry out a task' },
          ],
          type: 'https://hcp.example/spec/authorization/context-access',
        },
      ],
      authorizingPrincipal: { id: SUBJECT },
      client: {
        id: 'did:key:z6MkqKq3J4WuKdTZmtVobUaJ6endxF7vaNU3kJacfAstYc8q',
        name: 'Agent',
        operator: { id: 'urn:keyring:lab:op', name: 'Op' },
      },
      expiresAt: '2026-12-03T04:44:13Z',
      grantId: 'urn:uuid:29439ef9-07b1-4cc7-951d-595f967b419e',
      grantType: 'temporary',
      issuedAt: '2026-12-03T00:44:13Z',
      status: 'active',
      subject: { id: SUBJECT },
    }

    it('lists every V2 management type except the chunked ones (vta-service 0.94.0 lists those) and the checkpoint carrier', () => {
      const v2 = [
        HCP_GRANTS_LIST,
        HCP_DIRECTIVES_LIST,
        HCP_DIRECTIVES_SET,
        HCP_DIRECTIVES_REMOVE,
        HCP_RULES_SET,
        HCP_RULES_LIST,
        HCP_RULES_REMOVE,
        HCP_ENTRIES_HARD_DELETE,
        HCP_ENTRIES_CONFIRM,
        HCP_ENTRIES_SET_CATEGORIES,
        HCP_ENTRIES_RESTRICT_PURPOSES,
        HCP_IMPORT,
        HCP_EXPORT,
      ]
      for (const t of v2) expect(LIVE_DISCOVERY_HCP).toContain(t)
      for (const t of [HCP_EXPORT_INITIATE, HCP_TRANSFER_GET_CHUNK, HCP_TRANSFER_END])
        expect(LIVE_DISCOVERY_HCP).not.toContain(t)
    })

    it('reads the recorded list answers (a grant, no directives, no rules)', async () => {
      expect(validators[HCP_GRANTS_LIST].response({ grants: [liveGrant] })).toBe(true)
      const { port } = fake(LIVE_DISCOVERY_HCP, (t) =>
        t === HCP_GRANTS_LIST ? { grants: [liveGrant] } : t === HCP_DIRECTIVES_LIST ? { directives: [] } : { rules: [] }
      )
      const svc = hcpManagementPort({ port })
      const grants = await svc.listGrants()
      expect(grants.ok && grants.value.grants.map((g) => [g.grantId, g.status, g.clientName])).toEqual([
        ['urn:uuid:29439ef9-07b1-4cc7-951d-595f967b419e', 'active', 'Agent'],
      ])
      expect(await svc.listDirectives()).toEqual({ ok: true, value: [] })
      expect(await svc.listRules()).toEqual({ ok: true, value: [] })
    })

    it('exposes none of the V2 methods on the older VTA that lists only the memories tasks', async () => {
      const { port, sent } = fake(
        LIVE_DISCOVERY_HCP.filter((t) => /entries\/(get|revise|withdraw)|hcp\/export\/0\.1/.test(t)),
        () => undefined
      )
      const svc = hcpManagementPort({ port })
      for (const [name, , call] of CALLS)
        if (name !== 'exportContext') expect(await call(svc)).toEqual({ ok: false, kind: 'unsupported' })
      expect(sent).toEqual([])
    })
  })

  describe('the chunked export (PR #1486, merged)', () => {
    const CHUNKED = [HCP_EXPORT_INITIATE, HCP_TRANSFER_GET_CHUNK, HCP_TRANSFER_END]
    const doc = exportDoc('x'.repeat(40000))
    const bytes = TypedArrayEncoder.fromUtf8String(JSON.stringify(doc))
    const chunkSize = 16384
    const chunks = Array.from({ length: Math.ceil(bytes.length / chunkSize) }, (_, i) =>
      bytes.slice(i * chunkSize, (i + 1) * chunkSize)
    )
    const digest = (b: Uint8Array) => 'z' + TypedArrayEncoder.toBase58(Uint8Array.from([0x12, 0x20, ...sha256(b)]))
    const descriptor = {
      bundleId: '5a0c1e2b-1111-4222-8333-444455556666',
      algorithm: 'chunkedTrustTask',
      chunks: { chunkSize, chunkCount: chunks.length, chunkDigests: chunks.map(digest) },
      expectedSha256: bytesToHex(sha256(bytes)),
      expectedSizeBytes: bytes.length,
      expiresAt: '2026-12-02T03:07:42Z',
    }
    const chunkAnswer = (i: number, data: Uint8Array = chunks[i]) => ({
      bundleId: descriptor.bundleId,
      index: i,
      digestMultibase: digest(chunks[i]),
      data: TypedArrayEncoder.toBase64Url(data),
      expiresAt: descriptor.expiresAt,
    })

    function chunkedFake(listing: string[], opts: { single?: unknown; corrupt?: boolean } = {}) {
      return fake(listing, (type, payload) => {
        if (type === HCP_EXPORT) return opts.single ?? refusal('hcp/export:tooLarge')
        if (type === HCP_EXPORT_INITIATE) return { descriptor }
        if (type === HCP_TRANSFER_GET_CHUNK) {
          const i = payload.index as number
          return chunkAnswer(i, opts.corrupt && i === 1 ? chunks[0] : chunks[i])
        }
        if (type === HCP_TRANSFER_END) return { bundleId: descriptor.bundleId, ended: true }
        return undefined
      })
    }

    it('is used when the single document is too large, verifies every chunk, and ends the transfer', async () => {
      const { port, sent } = chunkedFake([HCP_EXPORT, ...CHUNKED])
      expect(await hcpManagementPort({ port }).exportContext({ includeVersions: true })).toEqual({
        ok: true,
        value: doc,
      })
      expect(sent.map((s) => s.type)).toEqual([
        HCP_EXPORT,
        HCP_EXPORT_INITIATE,
        ...chunks.map(() => HCP_TRANSFER_GET_CHUNK),
        HCP_TRANSFER_END,
      ])
      for (const s of sent.slice(1)) {
        expect(validators[s.type].request(s.payload)).toBe(true)
        expect(Object.keys(s.payload)).not.toContain('accessToken')
      }
      expect(validators[HCP_EXPORT_INITIATE].response({ descriptor })).toBe(true)
      expect(validators[HCP_TRANSFER_GET_CHUNK].response(chunkAnswer(0))).toBe(true)
    })

    it('is used alone when only the chunked tasks are listed', async () => {
      const { port, sent } = chunkedFake(CHUNKED)
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({ ok: true, value: doc })
      expect(sent[0].type).toBe(HCP_EXPORT_INITIATE)
    })

    it('is never sent when the VTA lists it only in part, or not at all (a VTA today)', async () => {
      for (const listing of [
        [HCP_EXPORT],
        [HCP_EXPORT, HCP_EXPORT_INITIATE],
        [HCP_EXPORT, HCP_TRANSFER_GET_CHUNK, HCP_TRANSFER_END],
      ]) {
        const { port, sent } = chunkedFake(listing)
        expect(await hcpManagementPort({ port }).exportContext()).toEqual({
          ok: false,
          kind: 'error',
          code: 'hcp/export:tooLarge',
        })
        expect(sent.map((s) => s.type)).toEqual([HCP_EXPORT])
      }
    })

    it('does not use it for a refusal other than too large', async () => {
      const { port, sent } = chunkedFake([HCP_EXPORT, ...CHUNKED], { single: refusal('permissionDenied') })
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({ ok: false, kind: 'notAvailable' })
      expect(sent).toHaveLength(1)
    })

    it('refuses a chunk that does not match its digest (after one re-request) and still ends the transfer', async () => {
      const { port, sent } = chunkedFake(CHUNKED, { corrupt: true })
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({
        ok: false,
        kind: 'error',
        code: 'chunkDigest',
      })
      expect(sent.filter((s) => s.type === HCP_TRANSFER_GET_CHUNK && s.payload.index === 1)).toHaveLength(2)
      expect(sent[sent.length - 1].type).toBe(HCP_TRANSFER_END)
    })

    /** A fake for an export of arbitrary bytes, split at `chunkSize`, with the descriptor as given (or overridden). */
    function bytesFake(raw: Uint8Array, override: Record<string, unknown> = {}, serve?: (i: number) => Uint8Array) {
      const parts = Array.from({ length: Math.ceil(raw.length / chunkSize) }, (_, i) =>
        raw.slice(i * chunkSize, (i + 1) * chunkSize)
      )
      const d = {
        ...descriptor,
        chunks: { chunkSize, chunkCount: parts.length, chunkDigests: parts.map(digest) },
        expectedSha256: bytesToHex(sha256(raw)),
        expectedSizeBytes: raw.length,
        ...override,
      }
      return fake(CHUNKED, (type, payload) => {
        if (type === HCP_EXPORT_INITIATE) return { descriptor: d }
        if (type === HCP_TRANSFER_GET_CHUNK) {
          const i = payload.index as number
          return chunkAnswer(i, serve ? serve(i) : parts[i])
        }
        return { bundleId: descriptor.bundleId, ended: true }
      })
    }
    const lastIsEnd = (sent: Sent[]) => sent[sent.length - 1].type === HCP_TRANSFER_END

    it('refuses a chunk longer than the chunk size, and ends the transfer', async () => {
      const { port, sent } = bytesFake(bytes, {}, (i) => (i === 0 ? bytes.slice(0, chunkSize + 10) : chunks[i]))
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({
        ok: false,
        kind: 'error',
        code: 'chunkDigest',
      })
      expect(lastIsEnd(sent)).toBe(true)
    })

    it('refuses a manifest claiming more than the cap or a chunk size over the bound, fetching nothing', async () => {
      for (const override of [
        {
          expectedSizeBytes: 64 * 1024 * 1024 + 1,
          chunks: {
            chunkSize: 262144,
            chunkCount: 257,
            chunkDigests: Array(257).fill(descriptor.chunks.chunkDigests[0]),
          },
        },
        {
          chunks: {
            ...descriptor.chunks,
            chunkSize: 262145,
            chunkCount: 1,
            chunkDigests: [descriptor.chunks.chunkDigests[0]],
          },
        },
      ]) {
        const { port, sent } = bytesFake(bytes, override)
        expect(await hcpManagementPort({ port }).exportContext()).toEqual({
          ok: false,
          kind: 'error',
          code: 'unexpectedAnswer',
        })
        expect(sent.map((s) => s.type)).toEqual([HCP_EXPORT_INITIATE, HCP_TRANSFER_END])
      }
    })

    it('refuses a whole export whose digest is not the committed one', async () => {
      const { port, sent } = bytesFake(bytes, { expectedSha256: 'a'.repeat(64) })
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({
        ok: false,
        kind: 'error',
        code: 'exportDigest',
      })
      expect(lastIsEnd(sent)).toBe(true)
    })

    it('refuses a size that the chunks do not add up to', async () => {
      // Claims one byte more than served: the last chunk is then one byte short of what the manifest implies.
      const { port, sent } = bytesFake(bytes, { expectedSizeBytes: bytes.length + 1 })
      expect(await hcpManagementPort({ port }).exportContext()).toMatchObject({ ok: false, kind: 'error' })
      expect(lastIsEnd(sent)).toBe(true)
    })

    it('refuses bytes that are not a JSON object', async () => {
      for (const text of ['not json at all', '[1,2,3]']) {
        const { port, sent } = bytesFake(TypedArrayEncoder.fromUtf8String(text))
        expect(await hcpManagementPort({ port }).exportContext()).toEqual({
          ok: false,
          kind: 'error',
          code: 'unexpectedAnswer',
        })
        expect(lastIsEnd(sent)).toBe(true)
      }
    })

    it('ends a transfer whose descriptor is refused, when its bundle can be named', async () => {
      const { port, sent } = fake(CHUNKED, (type) =>
        type === HCP_EXPORT_INITIATE
          ? { descriptor: { ...descriptor, expectedSha256: 'nothex' } }
          : { bundleId: descriptor.bundleId, ended: true }
      )
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({
        ok: false,
        kind: 'error',
        code: 'unexpectedAnswer',
      })
      expect(sent.map((s) => s.type)).toEqual([HCP_EXPORT_INITIATE, HCP_TRANSFER_END])
      expect(sent[1].payload).toEqual({ bundleId: descriptor.bundleId })
    })

    it('refuses a manifest whose count does not follow from its size', async () => {
      const bad = {
        ...descriptor,
        chunks: {
          ...descriptor.chunks,
          chunkCount: chunks.length + 1,
          chunkDigests: [...descriptor.chunks.chunkDigests, digest(chunks[0])],
        },
      }
      const { port, sent } = fake(CHUNKED, (type) => (type === HCP_EXPORT_INITIATE ? { descriptor: bad } : undefined))
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({
        ok: false,
        kind: 'error',
        code: 'unexpectedAnswer',
      })
      expect(sent.map((s) => s.type)).toEqual([HCP_EXPORT_INITIATE, HCP_TRANSFER_END])
    })
  })

  describe('the export limits a VTA enforces (vta-service 0.94.0, measured)', () => {
    const CHUNKED = [HCP_EXPORT_INITIATE, HCP_TRANSFER_GET_CHUNK, HCP_TRANSFER_END]
    const raw = TypedArrayEncoder.fromUtf8String(JSON.stringify(exportDoc('z'.repeat(1000))))
    const digest = (b: Uint8Array) => 'z' + TypedArrayEncoder.toBase58(Uint8Array.from([0x12, 0x20, ...sha256(b)]))
    const descriptorWith = (chunkSize: number) => ({
      bundleId: 'b-1',
      algorithm: 'chunkedTrustTask',
      chunks: { chunkSize, chunkCount: 1, chunkDigests: [digest(raw)] },
      expectedSha256: bytesToHex(sha256(raw)),
      expectedSizeBytes: raw.length,
      expiresAt: NOW,
    })
    const served = (chunkSize: number) =>
      fake(CHUNKED, (type, payload) => {
        if (type === HCP_EXPORT_INITIATE) return { descriptor: descriptorWith(chunkSize) }
        if (type === HCP_TRANSFER_GET_CHUNK)
          return {
            bundleId: 'b-1',
            index: payload.index,
            digestMultibase: digest(raw),
            data: TypedArrayEncoder.toBase64Url(raw),
            expiresAt: NOW,
          }
        return { bundleId: 'b-1', ended: true }
      })

    it('accepts a descriptor at the floor and at the ceiling of the chunk size, and no other', async () => {
      expect(HCP_MIN_CHUNK_SIZE).toBe(16384)
      expect(HCP_MAX_CHUNK_SIZE).toBe(262144)
      for (const ok of [16384, 262144]) {
        const { port } = served(ok)
        expect(await hcpManagementPort({ port }).exportContext()).toMatchObject({ ok: true })
      }
      for (const bad of [16383, 1000, 1, 262145, 300000]) {
        const { port, sent } = served(bad)
        expect(await hcpManagementPort({ port }).exportContext()).toEqual({
          ok: false,
          kind: 'error',
          code: 'unexpectedAnswer',
        })
        // Nothing is pulled, and the transfer the VTA opened is ended.
        expect(sent.map((x) => x.type)).toEqual([HCP_EXPORT_INITIATE, HCP_TRANSFER_END])
      }
    })

    it('never asks for a chunk size: the initiate request has no maxChunkSize', async () => {
      const { port, sent } = served(16384)
      await hcpManagementPort({ port }).exportContext({ excludeDeleted: true })
      expect(sent[0].payload).toEqual({ excludeDeleted: true })
      expect(validators[HCP_EXPORT_INITIATE].request(sent[0].payload)).toBe(true)
    })

    it('falls back to the chunked export on the exact code hcp/export:tooLarge, and on a suffix match', async () => {
      for (const code of ['hcp/export:tooLarge', 'something/else:tooLarge']) {
        const { port, sent } = fake([HCP_EXPORT, ...CHUNKED], (type, payload) =>
          type === HCP_EXPORT
            ? refusal(code)
            : type === HCP_EXPORT_INITIATE
              ? { descriptor: descriptorWith(16384) }
              : type === HCP_TRANSFER_GET_CHUNK
                ? {
                    bundleId: 'b-1',
                    index: payload.index,
                    digestMultibase: digest(raw),
                    data: TypedArrayEncoder.toBase64Url(raw),
                    expiresAt: NOW,
                  }
                : { bundleId: 'b-1', ended: true }
        )
        expect(await hcpManagementPort({ port }).exportContext()).toMatchObject({ ok: true })
        expect(sent[1].type).toBe(HCP_EXPORT_INITIATE)
      }
    })

    it('does not fall back on a near miss of the code', async () => {
      for (const code of ['hcp/export:tooLargeX', 'hcp/export:toolarge', 'tooLarge']) {
        const { port, sent } = fake([HCP_EXPORT, ...CHUNKED], () => refusal(code))
        expect(await hcpManagementPort({ port }).exportContext()).toEqual({ ok: false, kind: 'error', code })
        expect(sent).toHaveLength(1)
      }
    })

    it('answers hcp/export/initiate:tooLarge as a plain error, pulling nothing', async () => {
      const { port, sent } = fake(CHUNKED, () => refusal('hcp/export/initiate:tooLarge'))
      expect(await hcpManagementPort({ port }).exportContext()).toEqual({
        ok: false,
        kind: 'error',
        code: 'hcp/export/initiate:tooLarge',
      })
      expect(sent.map((x) => x.type)).toEqual([HCP_EXPORT_INITIATE])
    })
  })

  describe('requestThreadId on a grant', () => {
    const THREAD = 'urn:uuid:93cddcf0-9471-4818-b982-a9887d20dbc1'
    it('is surfaced when the VTA lists it, and absent on an older VTA', async () => {
      const withThread = { ...grant, grantId: URN(5), requestThreadId: THREAD }
      const answer = { grants: [withThread, grant, { ...grant, grantId: URN(6), requestThreadId: '' }] }
      expect(validators[HCP_GRANTS_LIST].response({ grants: [withThread, grant] })).toBe(true)
      const { port } = fake(ALL_V2, () => answer)
      const result = await hcpManagementPort({ port }).listGrants()
      expect(result.ok && result.value.grants.map((g) => g.requestThreadId)).toEqual([THREAD, undefined, undefined])
      expect(result.ok && 'requestThreadId' in result.value.grants[1]).toBe(false)
    })
  })

  describe('the chunked import (PR #1486, merged)', () => {
    const IMPORT_SET = [
      HCP_IMPORT_INITIATE,
      HCP_TRANSFER_PUT_CHUNK,
      HCP_IMPORT_FINALIZE,
      HCP_TRANSFER_GET_CHUNK,
      HCP_TRANSFER_END,
    ]
    const LISTING = [HCP_IMPORT, ...IMPORT_SET]
    const utf8 = (v: unknown) => TypedArrayEncoder.fromUtf8String(JSON.stringify(v))
    const digest = (b: Uint8Array) => 'z' + TypedArrayEncoder.toBase58(Uint8Array.from([0x12, 0x20, ...sha256(b)]))
    const doc = exportDoc('y'.repeat(300000))
    const docBytes = utf8(doc)
    const IMPORT_ID = '1a2b3c4d-0000-4000-8000-000000000001'
    const RESULT_ID = '1a2b3c4d-0000-4000-8000-000000000002'
    const outcome = { outcomes: [{ id: ID, outcome: 'imported' }], dryRun: true }

    const resultDescriptor = (bytes: Uint8Array, id = RESULT_ID, over: Record<string, unknown> = {}) => {
      const size = 16384
      const parts = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) =>
        bytes.slice(i * size, (i + 1) * size)
      )
      return {
        parts,
        descriptor: {
          bundleId: id,
          algorithm: 'chunkedTrustTask',
          chunks: { chunkSize: size, chunkCount: parts.length, chunkDigests: parts.map(digest) },
          expectedSha256: bytesToHex(sha256(bytes)),
          expectedSizeBytes: bytes.length,
          expiresAt: NOW,
          ...over,
        },
      }
    }

    interface Opts {
      result?: unknown
      resultId?: string
      resultOver?: Record<string, unknown>
      corruptResultChunk?: boolean
      resultGetFails?: boolean
      initiate?: unknown
      put?: (index: number) => unknown
      finalize?: unknown
    }
    function importFake(listing: string[], opts: Opts = {}) {
      const stored: Uint8Array[] = []
      let count = 0
      const res = resultDescriptor(utf8(opts.result ?? outcome), opts.resultId ?? RESULT_ID, opts.resultOver)
      const f = fake(listing, (type, payload) => {
        if (type === HCP_IMPORT_INITIATE) {
          count = (payload.chunks as { chunkCount: number }).chunkCount
          return opts.initiate ?? { bundleId: IMPORT_ID, expiresAt: NOW }
        }
        if (type === HCP_TRANSFER_PUT_CHUNK) {
          const index = payload.index as number
          const custom = opts.put?.(index)
          if (custom !== undefined) return custom
          stored[index] = TypedArrayEncoder.fromBase64Url(payload.data as string)
          return {
            bundleId: payload.bundleId,
            index,
            stored: true,
            remainingCount: count - 1 - index,
            expiresAt: NOW,
          }
        }
        if (type === HCP_IMPORT_FINALIZE) return opts.finalize ?? { result: res.descriptor }
        if (type === HCP_TRANSFER_GET_CHUNK) {
          if (opts.resultGetFails) return new Error('connection lost')
          const i = payload.index as number
          const part = opts.corruptResultChunk && i === 0 ? new Uint8Array(res.parts[0].length) : res.parts[i]
          return {
            bundleId: res.descriptor.bundleId,
            index: i,
            digestMultibase: digest(res.parts[i]),
            data: TypedArrayEncoder.toBase64Url(part),
            expiresAt: NOW,
          }
        }
        if (type === HCP_TRANSFER_END) return { bundleId: payload.bundleId, ended: true }
        return undefined
      })
      return { ...f, stored, res }
    }
    const types = (sent: Sent[]) => sent.map((x) => x.type)
    const ended = (sent: Sent[]) => sent.filter((x) => x.type === HCP_TRANSFER_END).map((x) => x.payload.bundleId)

    it('uploads every chunk against its pre-committed digest, finalizes, pulls the result, and ends both transfers', async () => {
      const { port, sent, stored, res } = importFake(LISTING)
      const result = await hcpManagementPort({ port }).importContext(doc, { dryRun: true, categoryMap: { a: 'b' } })
      expect(result).toEqual({ ok: true, value: { outcomes: [{ id: ID, outcome: 'imported' }], dryRun: true } })
      expect(types(sent)).toEqual([
        HCP_IMPORT_INITIATE,
        HCP_TRANSFER_PUT_CHUNK,
        HCP_TRANSFER_PUT_CHUNK,
        HCP_IMPORT_FINALIZE,
        ...res.parts.map(() => HCP_TRANSFER_GET_CHUNK),
        HCP_TRANSFER_END,
        HCP_TRANSFER_END,
      ])
      expect(ended(sent)).toEqual([IMPORT_ID, RESULT_ID])
      // Every request and the answers the fake gave are what the spec accepts.
      for (const s of sent) expect(validators[s.type].request(s.payload)).toBe(true)
      expect(validators[HCP_IMPORT_INITIATE].response({ bundleId: IMPORT_ID, expiresAt: NOW })).toBe(true)
      expect(validators[HCP_IMPORT_FINALIZE].response({ result: res.descriptor })).toBe(true)
      expect(
        validators[HCP_TRANSFER_PUT_CHUNK].response({
          bundleId: IMPORT_ID,
          index: 1,
          stored: true,
          remainingCount: 0,
          expiresAt: NOW,
        })
      ).toBe(true)
      // The commitment: size, whole digest, every chunk's digest, and the options, before any chunk moves.
      const init = sent[0].payload as {
        expectedSha256: string
        expectedSizeBytes: number
        dryRun: boolean
        categoryMap: unknown
        chunks: { chunkSize: number; chunkCount: number; chunkDigests: string[] }
      }
      expect(init.expectedSizeBytes).toBe(docBytes.length)
      expect(init.expectedSha256).toBe(bytesToHex(sha256(docBytes)))
      expect(init.dryRun).toBe(true)
      expect(init.categoryMap).toEqual({ a: 'b' })
      expect(init.chunks.chunkSize).toBeGreaterThanOrEqual(HCP_MIN_CHUNK_SIZE)
      expect(init.chunks.chunkSize).toBeLessThanOrEqual(HCP_MAX_CHUNK_SIZE)
      expect(init.chunks.chunkCount).toBe(2)
      expect(init.chunks.chunkDigests).toEqual(stored.map(digest))
      // What went up is the document, byte for byte, and each chunk carries its own digest.
      expect(TypedArrayEncoder.toUtf8String(Uint8Array.from(stored.flatMap((c) => [...c])))).toBe(JSON.stringify(doc))
      for (const put of sent.filter((x) => x.type === HCP_TRANSFER_PUT_CHUNK))
        expect(put.payload.digestMultibase).toBe(init.chunks.chunkDigests[put.payload.index as number])
      expect(JSON.stringify(sent.map((x) => x.payload))).not.toContain('accessToken')
    })

    it('ends one transfer once when the result is staged under the import transfer id', async () => {
      const { port, sent } = importFake(LISTING, { resultId: IMPORT_ID })
      expect(await hcpManagementPort({ port }).importContext(doc)).toMatchObject({ ok: true })
      expect(ended(sent)).toEqual([IMPORT_ID])
    })

    it('sends no dryRun or categoryMap that was not given', async () => {
      const { port, sent } = importFake(LISTING)
      await hcpManagementPort({ port }).importContext(doc)
      expect(Object.keys(sent[0].payload).sort()).toEqual(['chunks', 'expectedSha256', 'expectedSizeBytes'])
    })

    it('is gated on all of initiate, put-chunk, finalize, get-chunk and end: a partial listing sends the one document', async () => {
      for (const missing of IMPORT_SET) {
        const { port, sent } = importFake(LISTING.filter((t) => t !== missing))
        await hcpManagementPort({ port }).importContext(doc)
        expect(types(sent)).toEqual([HCP_IMPORT])
      }
    })

    it('is unsupported, sending nothing, when neither the chunked set nor hcp/import is listed', async () => {
      for (const listing of [IMPORT_SET.slice(0, 4), [HCP_EXPORT], undefined, []]) {
        const { port, sent } = importFake(listing as string[])
        expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'unsupported' })
        expect(sent).toEqual([])
      }
    })

    it('keeps a document that fits one chunk on the one-document task', async () => {
      const small = exportDoc('s'.repeat(100))
      expect(utf8(small).length).toBeLessThan(HCP_IMPORT_SINGLE_MAX_BYTES)
      const { port, sent } = importFake(LISTING)
      await hcpManagementPort({ port }).importContext(small)
      expect(types(sent)).toEqual([HCP_IMPORT])
    })

    it('refuses over 64 MiB locally as tooLarge, sending nothing', async () => {
      const { port, sent } = importFake(LISTING)
      const huge = exportDoc('h'.repeat(HCP_MAX_TRANSFER_BYTES))
      expect(await hcpManagementPort({ port }).importContext(huge)).toEqual({ ok: false, kind: 'tooLarge' })
      expect(sent).toEqual([])
    })

    it("maps the VTA's hcp/import/initiate:tooLarge to tooLarge, with no transfer to end", async () => {
      const { port, sent } = importFake(LISTING, { initiate: refusal('hcp/import/initiate:tooLarge') })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'tooLarge' })
      expect(types(sent)).toEqual([HCP_IMPORT_INITIATE])
    })

    it('refuses an accessToken at any depth, sending nothing', async () => {
      const { port, sent } = importFake(LISTING)
      const svc = hcpManagementPort({ port })
      expect(await svc.importContext({ ...doc, entries: [{ nested: { accessToken: 'secret' } }] })).toEqual({
        ok: false,
        kind: 'invalidInput',
      })
      expect(await svc.importContext({ ...doc, accessToken: 'secret' })).toEqual({ ok: false, kind: 'invalidInput' })
      expect(sent).toEqual([])
    })

    it('reports an unknown outcome for a result chunk that does not match its digest, and still ends both transfers', async () => {
      const { port, sent } = importFake(LISTING, { corruptResultChunk: true })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'outcomeUnknown' })
      expect(ended(sent)).toEqual([IMPORT_ID, RESULT_ID])
    })

    it('reports an unknown outcome for a staged result whose whole digest is not the committed one, and ends both', async () => {
      const { port, sent } = importFake(LISTING, { resultOver: { expectedSha256: 'a'.repeat(64) } })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'outcomeUnknown' })
      expect(ended(sent)).toEqual([IMPORT_ID, RESULT_ID])
    })

    it('reports an unknown outcome for a result descriptor below the minimum or over the maximum chunk size, pulling nothing', async () => {
      for (const chunkSize of [16383, 262145]) {
        const base = resultDescriptor(utf8(outcome)).descriptor
        const { port, sent } = importFake(LISTING, {
          finalize: { result: { ...base, chunks: { ...base.chunks, chunkSize } } },
        })
        expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'outcomeUnknown' })
        expect(sent.some((x) => x.type === HCP_TRANSFER_GET_CHUNK)).toBe(false)
        expect(ended(sent)).toContain(IMPORT_ID)
      }
    })

    it('reports an unknown outcome for a result that is not an import answer, and ends both', async () => {
      const { port, sent } = importFake(LISTING, { result: { nothing: true } })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'outcomeUnknown' })
      expect(ended(sent)).toEqual([IMPORT_ID, RESULT_ID])
    })

    it('reports an unknown outcome when the result cannot be fetched after finalize, ending both transfers', async () => {
      const { port, sent } = importFake(LISTING, { resultGetFails: true })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({ ok: false, kind: 'outcomeUnknown' })
      expect(ended(sent)).toEqual([IMPORT_ID, RESULT_ID])
    })

    it('reports an unknown outcome for a finalize answer that is not readable, but a real error for one the VTA refuses', async () => {
      const unreadable = importFake(LISTING, { finalize: { nothing: true } })
      expect(await hcpManagementPort({ port: unreadable.port }).importContext(doc)).toEqual({
        ok: false,
        kind: 'outcomeUnknown',
      })
      expect(ended(unreadable.sent)).toEqual([IMPORT_ID])
      const refused = importFake(LISTING, { finalize: refusal('hcp/import/finalize:incomplete') })
      expect(await hcpManagementPort({ port: refused.port }).importContext(doc)).toEqual({
        ok: false,
        kind: 'error',
        code: 'hcp/import/finalize:incomplete',
      })
    })

    it('requires each put-chunk answer to say exactly how many chunks remain', async () => {
      for (const put of [
        (i: number) =>
          i === 0 ? { bundleId: IMPORT_ID, index: 0, stored: true, remainingCount: 0, expiresAt: NOW } : undefined,
        (i: number) =>
          i === 0 ? { bundleId: IMPORT_ID, index: 0, stored: true, remainingCount: 2, expiresAt: NOW } : undefined,
      ]) {
        const { port, sent } = importFake(LISTING, { put })
        expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({
          ok: false,
          kind: 'error',
          code: 'unexpectedAnswer',
        })
        expect(sent.some((x) => x.type === HCP_IMPORT_FINALIZE)).toBe(false)
        expect(ended(sent)).toEqual([IMPORT_ID])
      }
    })

    /** An export document whose UTF-8 JSON is exactly `n` bytes, with multibyte characters (so it has fewer chars). */
    const docOfBytes = (n: number) => {
      const base = utf8(exportDoc('a')).length - 1
      const need = n - base
      const d = exportDoc('\u00e9'.repeat(1000) + 'x'.repeat(need - 2000))
      expect(utf8(d)).toHaveLength(n)
      expect(JSON.stringify(d).length).toBeLessThan(n)
      return d
    }

    it('keeps exactly 262144 UTF-8 bytes on the one-document task and sends 262145 in chunks', async () => {
      const one = importFake(LISTING)
      await hcpManagementPort({ port: one.port }).importContext(docOfBytes(HCP_IMPORT_SINGLE_MAX_BYTES))
      expect(types(one.sent)).toEqual([HCP_IMPORT])
      const two = importFake(LISTING)
      await hcpManagementPort({ port: two.port }).importContext(docOfBytes(HCP_IMPORT_SINGLE_MAX_BYTES + 1))
      expect(types(two.sent)[0]).toBe(HCP_IMPORT_INITIATE)
      expect((two.sent[0].payload as { expectedSizeBytes: number }).expectedSizeBytes).toBe(
        HCP_IMPORT_SINGLE_MAX_BYTES + 1
      )
    })

    it('accepts exactly 64 MiB and refuses one byte more, locally', async () => {
      const exact = importFake(LISTING)
      const ok = await hcpManagementPort({ port: exact.port }).importContext(docOfBytes(HCP_MAX_TRANSFER_BYTES))
      expect(ok).toMatchObject({ ok: true })
      const init = exact.sent[0].payload as { expectedSizeBytes: number; chunks: { chunkCount: number } }
      expect(init.expectedSizeBytes).toBe(HCP_MAX_TRANSFER_BYTES)
      expect(init.chunks.chunkCount).toBe(256)
      const over = importFake(LISTING)
      expect(
        await hcpManagementPort({ port: over.port }).importContext(docOfBytes(HCP_MAX_TRANSFER_BYTES + 1))
      ).toEqual({ ok: false, kind: 'tooLarge' })
      expect(over.sent).toEqual([])
    })

    it('ends the transfer when a put-chunk is refused, and does not finalize', async () => {
      const { port, sent } = importFake(LISTING, {
        put: (i) => (i === 1 ? refusal('hcp/transfer/put-chunk:digestMismatch') : undefined),
      })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({
        ok: false,
        kind: 'error',
        code: 'hcp/transfer/put-chunk:digestMismatch',
      })
      expect(types(sent)).toEqual([
        HCP_IMPORT_INITIATE,
        HCP_TRANSFER_PUT_CHUNK,
        HCP_TRANSFER_PUT_CHUNK,
        HCP_TRANSFER_END,
      ])
      expect(ended(sent)).toEqual([IMPORT_ID])
    })

    it('ends the transfer when a put-chunk answer is not for this chunk or leaves chunks missing', async () => {
      for (const put of [
        (i: number) =>
          i === 0 ? { bundleId: 'other', index: 0, stored: true, remainingCount: 1, expiresAt: NOW } : undefined,
        (i: number) =>
          i === 1 ? { bundleId: IMPORT_ID, index: 1, stored: true, remainingCount: 1, expiresAt: NOW } : undefined,
      ]) {
        const { port, sent } = importFake(LISTING, { put })
        expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({
          ok: false,
          kind: 'error',
          code: 'unexpectedAnswer',
        })
        expect(sent.some((x) => x.type === HCP_IMPORT_FINALIZE)).toBe(false)
        expect(ended(sent)).toEqual([IMPORT_ID])
      }
    })

    it('ends the transfer when finalize is refused, and passes the code through', async () => {
      const { port, sent } = importFake(LISTING, { finalize: refusal('hcp/import/finalize:digestMismatch') })
      expect(await hcpManagementPort({ port }).importContext(doc)).toEqual({
        ok: false,
        kind: 'error',
        code: 'hcp/import/finalize:digestMismatch',
      })
      expect(ended(sent)).toEqual([IMPORT_ID])
    })

    it('says unreachable, ends the transfer, and the retry is a new transfer with new documents', async () => {
      const documents: Array<{ id: string; type: string; payload: Record<string, unknown> }> = []
      let n = 0
      let failNext = true
      const res = resultDescriptor(utf8(outcome))
      const port: HcpVtaPort = {
        task: async (type, payload) => {
          documents.push({ id: URN(200 + ++n), type, payload })
          if (type === HCP_IMPORT_FINALIZE && failNext) {
            failNext = false
            throw new Error('connection lost after the send')
          }
          if (type === HCP_IMPORT_INITIATE)
            return { bundleId: `1a2b3c4d-0000-4000-8000-${String(documents.length).padStart(12, '0')}`, expiresAt: NOW }
          if (type === HCP_TRANSFER_PUT_CHUNK)
            return {
              bundleId: payload.bundleId,
              index: payload.index,
              stored: true,
              remainingCount: payload.index === 0 ? 1 : 0,
              expiresAt: NOW,
            }
          if (type === HCP_IMPORT_FINALIZE) return { result: res.descriptor }
          if (type === HCP_TRANSFER_GET_CHUNK) {
            const i = payload.index as number
            return {
              bundleId: RESULT_ID,
              index: i,
              digestMultibase: digest(res.parts[i]),
              data: TypedArrayEncoder.toBase64Url(res.parts[i]),
              expiresAt: NOW,
            }
          }
          return { bundleId: payload.bundleId, ended: true }
        },
        supportedTypes: async () => LISTING,
      }
      const svc = hcpManagementPort({ port })
      expect(await svc.importContext(doc)).toEqual({ ok: false, kind: 'unreachable' })
      expect(documents[documents.length - 1].type).toBe(HCP_TRANSFER_END)
      const firstRun = documents.length
      expect(await svc.importContext(doc)).toMatchObject({ ok: true })
      const first = documents.slice(0, firstRun)
      const second = documents.slice(firstRun)
      expect(second[0].type).toBe(HCP_IMPORT_INITIATE)
      expect(new Set([...first, ...second].map((d) => d.id)).size).toBe(documents.length)
      // A new transfer: the second initiate names no bundle of the first, and the payloads carry no id or key.
      expect(second[0].payload).toEqual(first[0].payload)
      expect(first.find((d) => d.type === HCP_TRANSFER_END)!.payload.bundleId).not.toBe(
        second.find((d) => d.type === HCP_TRANSFER_END)!.payload.bundleId
      )
    })
  })
})
