/**
 * C6, the headless Keyring-core replay: REAL VTA output for the HCP V0 flow, run
 * through Keyring's HCP readers.
 *
 * Sources (see fixtures/c6-replay/README.md):
 * - VTI A9 golden transcript, VTI main 3a1abb27 (V0 complete, with #2905, and #2935's attempts and lastUseUntil on
 *   revocation.notified), vta-service/tests/it/hcp_demo.transcript.golden.txt
 *   (normalised by hcp_demo.rs; placeholders rehydrated here with the fixed values below);
 * - the 2026-11-29 lab run, openvti-starter lab driver (scripts/hcp-lab.ts) output hcp-lab-run{1,2}.json
 *   (image vta:hcp-684fc0b6 = VTI main 684fc0b6f + hcp; stand-in Management Client in Keyring's place).
 *
 * The VTA side is replaced by a port that answers each task with the captured response's `payload` (or throws a
 * `VtiRefusal` with the captured `trust-task-error` code), exactly as VtaClient.sendTask unwraps a reply
 * (`body.payload`; `trust-task-error` -> `VtiRefusal(code)`). Audit reads are answered from a captured `events` list,
 * filtered by the request's `eventType` and `from` as the VTA's audit/read is specified to (the lab's stand-in sent no
 * filters, so the VTA's own filtering is not exercised by this replay).
 */
import type { Agent } from '@credo-ts/core'
import Ajv from 'ajv/dist/2020'
import { readFileSync } from 'fs'
import { join } from 'path'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { VTA_TASK } from '../../../trust-tasks/module/VtaClient'
import { keepManagerMessage, type VtiApproval } from '../../../trust-tasks/module/vtaAgent'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { PairingLockout, type LockoutStore } from '../../lockout'
import { findHcpApproval, readHcpEffects, type HcpApprovalSource } from '../approvals'
import { createHcpApproveFlow } from '../approveFlow'
import { hcpApproveView } from '../approveView'
import { hcpConnectLink, readHcpConnectLink } from '../connectLink'
import { learnHcpGrantId } from '../grantId'
import { setHcpEnabled } from '../hcpFlag'
import { hcpMatchNumber } from '../matchNumber'
import { addHcpMemory } from '../newMemory'
import { pollHcpNotice, revokeHcpGrant } from '../revoke'
import { beginHcpApproval, HcpConnectionStore, recordHcpApproval } from '../store'
import { hcpSubjectStore } from '../subject'
import {
  HCP_DISCLOSURES_SUMMARY,
  HCP_ENTRIES_CREATE,
  HCP_GRANTS_REQUEST,
  HCP_GRANTS_REVOKE,
  type HcpConnection,
} from '../types'
import type { HcpVtaPort } from '../vtaPort'
import { HCP_AUDIT_READ, readHcpAudit } from '../whatItSaw/audit'
import { readHcpSummary } from '../whatItSaw/summary'
import { hcpPurposeLabel } from '../whatItSaw/labels'
import { hcpWhatItSawView } from '../whatItSaw/view'
import { whatItSawSchemas } from '../whatItSaw/__tests__/fixtures/whatItSawSchemas'
import { expectValid, hcpSchemas } from './fixtures/hcpSchemas'

type Doc = {
  type: string
  id?: string
  issuer?: string
  threadId?: string
  issuedAt?: string
  parentThreadId?: string
  payload: Record<string, any>
}
type Exchange = { section: string; from: string; to: string; transport: string; type: string; doc: Doc }
type LabEntry = { at: string; from?: string; to?: string; type: string; notice?: boolean; doc: Doc }

const DIR = join(__dirname, 'fixtures', 'c6-replay')
const load = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8'))
const GOLDEN: Exchange[] = load('a9-golden-3a1abb27.json').exchanges
const LAB: Record<string, { transcript: LabEntry[] }> = { run1: load('lab-run1.json'), run2: load('lab-run2.json') }

// ---- Rehydrating the golden transcript's placeholders -------------------------------------------------------------
/** An Ed25519 did:key (what the agent client is planned to emit; the A9 fakes' real DID is not in the golden). */
const AGENT_DID_KEY = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const VTA_DID = 'did:webvh:QmReplayVta000000000000000000000000000000000:vta.example'
const KEYRING_DID = 'did:key:z6MknyZhxYKizGbyKw4ZhfNgock231itYRvj3xcyCT6Pqj6A'
const OTHER_AGENT = 'did:key:z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH'
/** `urn:uuid:id-N` -> a fixed lower-case v4 UUID. */
const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = Date.parse('2026-11-29T17:43:00Z')
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z')

function rehydrate<T>(v: T, agent = AGENT_DID_KEY, time = iso(T0)): T {
  const s = (x: string) =>
    x
      .replace(/urn:uuid:id-(\d+)/g, (_m, n) => `urn:uuid:${uuidOf(Number(n))}`)
      .replace(/<other-agent>/g, OTHER_AGENT)
      .replace(/<agent>/g, agent)
      .replace(/<vta>/g, VTA_DID)
      .replace(/<keyring>/g, KEYRING_DID)
      .replace(/<time>/g, time)
      // A digest must be a multibase digest (VTI schema DigestMultibase): a lab run's real one, made distinct per N.
      .replace(/<digest-(\d+)>/g, (_m, n) => `zQmQc3ccTHxRk11dyuWTkH4vugihUMMUPTka9uvShsBRM${n}`)
      .replace(/<(challenge|token|ref|hex|proof)-?(\d*)>/g, (_m, k, n) => `${k}${n}replay`)
  const walk = (x: unknown): unknown =>
    typeof x === 'string'
      ? s(x)
      : Array.isArray(x)
        ? x.map(walk)
        : x && typeof x === 'object'
          ? Object.fromEntries(Object.entries(x).map(([k, val]) => [k, walk(val)]))
          : x
  return walk(v) as T
}

const golden = (pred: (e: Exchange) => boolean) => GOLDEN.filter(pred)
const consentRequests = golden((e) => e.type === VTA_TASK.consentRequest)

/** A golden consent request, rehydrated, with its times set: pushed at `at`, held 10 min, grant term 4 h. */
function goldenConsent(index: number, at = T0, agent = AGENT_DID_KEY): Doc {
  const doc = rehydrate(consentRequests[index].doc, agent)
  doc.issuedAt = iso(at)
  doc.payload.expiresAt = iso(at + 10 * 60_000)
  for (const e of doc.payload.effects) if (e.kind === 'hcpGrantTerm') e.detail.expiresAt = iso(at + 4 * 3600_000)
  return doc
}

/** The document as `vtaAgent` lists it: the DIDComm body it arrives in, through `keepManagerMessage`. */
function received(doc: Doc, now: number): VtiApproval {
  const kept = keepManagerMessage({ id: 'msg-1', type: doc.type, body: doc } as never, now)
  if (!kept || !('approval' in kept)) throw new Error('keepManagerMessage did not keep the consent request')
  return kept.approval
}

function consentSchema() {
  const bundle = load('../vti-task-consent-97fda9813/0.1.bundle.json') as { schema: Record<string, unknown> }
  const ajv = new Ajv({ strict: false, allErrors: true, logger: false })
  ajv.addFormat('date-time', { type: 'string', validate: (v: string) => Number.isFinite(Date.parse(v)) })
  ajv.addFormat('uri', { type: 'string', validate: (v: string) => /^[a-z][a-z0-9+.-]*:[^\s]+$/i.test(v) })
  return ajv.compile(bundle.schema)
}

// ---- A port that answers with captured VTA responses --------------------------------------------------------------
const refusal = (code: string) => Object.assign(new Error('refused'), { name: 'VtiRefusal', code })

type Answer = Record<string, unknown> | { error: string }
function capturedPort(answers: Partial<Record<string, Answer | (() => Answer)>>) {
  const sent: { type: string; payload: Record<string, unknown> }[] = []
  const port: HcpVtaPort = {
    task: async (type, payload) => {
      sent.push({ type, payload })
      const a = answers[type]
      if (a === undefined) throw new Error(`no captured answer for ${type}`)
      const value = typeof a === 'function' ? a() : a
      if ('error' in value && typeof value.error === 'string') throw refusal(value.error)
      if (type === HCP_AUDIT_READ && Array.isArray((value as { events?: unknown }).events)) {
        const from = typeof payload.from === 'string' ? Date.parse(payload.from) : -Infinity
        const events = (value as { events: Record<string, unknown>[] }).events.filter(
          (e) =>
            (payload.eventType === undefined || e.eventType === payload.eventType) &&
            Date.parse(String(e.timestamp)) >= from
        )
        return { ...value, events }
      }
      return value
    },
  }
  return { port, sent }
}

const errorAnswer = (doc: Doc): Answer => ({ error: String(doc.payload.code) })

beforeAll(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
})
afterAll(() => {
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

// =====================================================================================================================
describe('C6 replay: the consent request (A9 golden, sections 2, 14, 15)', () => {
  it('the golden holds three pushed consent requests, each with parentThreadId', () => {
    expect(consentRequests.map((e) => e.section.slice(0, 3))).toEqual(['2. ', '14.', '15.'])
    for (const e of consentRequests) {
      expect(e.doc.payload.taskType).toBe(HCP_GRANTS_REQUEST)
      expect(typeof e.doc.parentThreadId).toBe('string')
    }
  })

  it.each([0, 1, 2])(
    'consent request %i validates against the VTI task-consent/request schema Keyring pins (97fda9813)',
    (i) => {
      const validate = consentSchema()
      const ok = validate(goldenConsent(i).payload)
      if (!ok) throw new Error(JSON.stringify(validate.errors, null, 1))
    }
  )

  it.each([0, 1, 2])(
    'consent request %i arrives through keepManagerMessage and readHcpEffects reads all six §5.1 effects',
    (i) => {
      const doc = goldenConsent(i)
      const approval = received(doc, T0)
      expect(approval.parentThreadId).toBe(doc.parentThreadId)
      expect(approval.taskType).toBe(HCP_GRANTS_REQUEST)
      expect(approval.status).toBe('pending')
      const effects = readHcpEffects(approval)
      expect(effects).toBeDefined()
      expect(effects!.client).toEqual({
        clientId: AGENT_DID_KEY,
        name: 'Agent ….example',
        operator: { id: AGENT_DID_KEY, name: 'Client Operator not configured' },
      })
      expect(effects!.categories).toEqual([{ category: 'preferences', description: 'preferences', actions: ['read'] }])
      expect(effects!.purposes).toEqual([
        {
          purpose: 'https://registry.trustoverip.org/dtg/purpose/task-execution/1',
          description: 'Carry out a task you asked the agent to do',
        },
      ])
      expect(effects!.choices).toEqual([])
      expect(effects!.useUntil).toEqual({ maxUseSeconds: 3600 })
      expect(effects!.term).toEqual({ persistence: 'temporary', expiresAt: iso(T0 + 4 * 3600_000) })
      expect(effects!.directives).toEqual({ followsDirectives: false })
      expect(effects!.rows).toEqual(doc.payload.effects.map((e: { summary: string }) => e.summary))
      const view = hcpApproveView('My travel agent', effects!, doc.parentThreadId!)
      expect(view.clientVid).toBe(AGENT_DID_KEY)
      expect(view.persistence).toBe('temporary')
    }
  )

  it('with an Ed25519 did:key agent, the scanned link finds the request and the approve flow completes', async () => {
    const doc = goldenConsent(0)
    const approval = received(doc, T0)
    const uuid = doc.parentThreadId!.slice('urn:uuid:'.length)
    const link = readHcpConnectLink(hcpConnectLink({ clientVid: AGENT_DID_KEY, uuid }))
    expect(link).toBeDefined()
    expect(findHcpApproval([approval], link!, new Date(T0 + 10_000))).toBe(approval)

    let approvals = [approval]
    const decide = jest.fn(async (id: string, d: 'approve' | 'deny') => {
      approvals = approvals.map((a) => (a.id === id ? { ...a, status: d === 'approve' ? 'approved' : 'denied' } : a))
    })
    const source: HcpApprovalSource = { list: () => approvals, subscribe: () => () => undefined, decide }
    let saved: number[] = []
    const lockStore: LockoutStore = { load: async () => saved, save: async (t) => void (saved = t) }
    const now = T0 + 10_000
    const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    const flow = createHcpApproveFlow({
      source,
      lockout: new PairingLockout(lockStore, () => now),
      clock: () => new Date(now),
      beforeApprove: beginHcpApproval(store),
      onApproved: recordHcpApproval(store),
      setTimer: () => () => undefined,
    })
    const started = await flow.start({ name: 'My travel agent', link: link! })
    expect(started.state).toBe('numberEntry')
    const typed = await flow.typeNumber(hcpMatchNumber(link!.threadId, AGENT_DID_KEY))
    expect(typed.state).toBe('approve')
    const done = await flow.approve()
    expect(done.state).toBe('approved')
    expect(decide.mock.calls.map((c) => c.slice(0, 2))).toEqual([[approval.id, 'approve']])
    const recorded = await store.get(AGENT_DID_KEY)
    expect(recorded).toMatchObject({
      id: AGENT_DID_KEY,
      threadId: doc.parentThreadId,
      expiresAt: iso(T0 + 4 * 3600_000),
      persistence: 'temporary',
      maxUseSeconds: 3600,
    })
  })

  it('with the lab agent client’s real VID (did:peer:2), readHcpEffects reads but no connect link can name it', () => {
    const agent = String(LAB.run1.transcript.find((t) => t.from === 'agent')!.doc.issuer)
    expect(agent.startsWith('did:peer:2.')).toBe(true)
    const effects = readHcpEffects(received(goldenConsent(0, T0, agent), T0))
    expect(effects?.client.clientId).toBe(agent)
    expect(() => hcpConnectLink({ clientVid: agent, uuid: uuidOf(2) })).toThrow('not an Ed25519 did:key')
    const text = `https://link.trustoverip.org/t#_from=${encodeURIComponent(agent)}&_id=${uuidOf(2)}&_type=/vti/flow/hcp-connect/0.1`
    expect(readHcpConnectLink(text)).toBeUndefined()
  })
})

// =====================================================================================================================
describe('C6 replay: Management Client responses (A9 golden, rehydrated)', () => {
  const S = { ...hcpSchemas(), ...whatItSawSchemas() }
  const resp = (suffix: string) => rehydrate(golden((e) => e.type.endsWith(suffix))[0].doc)
  const GRANT = `urn:uuid:${uuidOf(9)}`

  /** Section 17's audit events, given increasing times in log order (the golden keeps none). */
  function goldenAudit() {
    const page = resp('hcp/audit/read/0.1#response').payload
    page.events.forEach((e: { timestamp: string }, i: number) => (e.timestamp = iso(T0 + (i + 1) * 10_000)))
    return page
  }

  /** Two creates through `addHcpMemory` against one captured answer, with a persisted subject cache. */
  async function twoCreates(answer: Record<string, unknown>) {
    const { port, sent } = capturedPort({ [HCP_ENTRIES_CREATE]: answer })
    const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
    const deps = {
      port,
      session: { getState: () => ({ managerDid: KEYRING_DID }) } as never,
      subjects: hcpSubjectStore(agent, VTA_DID),
    }
    const memory = { text: 'Prefers a window seat', language: 'en' as const, now: new Date(T0) }
    const first = await addHcpMemory(deps, memory)
    const second = await addHcpMemory(deps, memory)
    return { first, second, sent, cached: await hcpSubjectStore(agent, VTA_DID).get(KEYRING_DID) }
  }

  /** The person's id as the VTA names it to its Management Client (contract item 10): `<hex-2>`, rehydrated. */
  const PAIRWISE = 'urn:vti:hcp:subject:hex2replay'

  it('entries/create response (the whole Entry, item 9) validates; addHcpMemory takes it and caches its subject', async () => {
    const answer = resp('hcp/entries/create/0.1#response').payload
    expectValid(S[HCP_ENTRIES_CREATE].response, answer)
    expect(answer.entry).not.toHaveProperty('ref')
    // VTI #2905 (contract item 10): the VTA ignores the subject.id a tokenless create sends (the golden's Keyring sent
    // `urn:uuid:id-11`) and answers the person's pairwise id, in subject, assertedBy and the client's operator.
    expect(answer.entry.subject).toEqual({ id: PAIRWISE })
    expect(answer.entry.record.provenance.assertedBy.id).toBe(PAIRWISE)
    expect(answer.entry.record.provenance.submittedByClient).toMatchObject({
      id: KEYRING_DID,
      operator: { id: PAIRWISE },
    })
    const { first, second, sent, cached } = await twoCreates(answer)
    expect(first).toEqual({
      ok: true,
      entry: answer.entry,
      created: { id: `urn:uuid:${uuidOf(13)}`, subjectId: PAIRWISE, version: 1 },
    })
    expect(second).toMatchObject({ ok: true, created: { subjectId: PAIRWISE } })
    expect(cached).toBe(PAIRWISE)
    expect(sent[0].payload.subject).not.toEqual({ id: KEYRING_DID })
    expect(sent[1].payload.subject).toEqual({ id: PAIRWISE })
    expect((sent[1].payload.record as { provenance: { assertedBy: unknown } }).provenance.assertedBy).toEqual({
      id: PAIRWISE,
    })
    for (const s of sent) expect(JSON.stringify(s.payload)).not.toContain(KEYRING_DID)
  })

  // A VTA before #2905 (the demo image, VTI 684fc0b6f) stored and echoed the sent subject.id. Synthesised from the
  // golden answer by putting back only what that VTA answered: still cached, and sent from then on.
  it('entries/create on a VTA before #2905, which echoes the sent subject: still cached and sent after', async () => {
    const ECHOED = `urn:uuid:${uuidOf(11)}`
    const answer = JSON.parse(
      JSON.stringify(resp('hcp/entries/create/0.1#response').payload).replaceAll(PAIRWISE, ECHOED)
    )
    expect(answer.entry.subject).toEqual({ id: ECHOED })
    expectValid(S[HCP_ENTRIES_CREATE].response, answer)
    const { first, sent, cached } = await twoCreates(answer)
    expect(first).toMatchObject({ ok: true, created: { subjectId: ECHOED } })
    expect(cached).toBe(ECHOED)
    expect(sent[1].payload.subject).toEqual({ id: ECHOED })
  })

  it('audit/read names the person on their own context.created by the pairwise id, never the Keyring DID', () => {
    const created = goldenAudit().events.find((e: { eventType: string }) => e.eventType === 'context.created')
    expect(created.grantId).toBeNull()
    expect(created.participants.authorizingPrincipal).toEqual({ id: PAIRWISE })
    expect(created.participants.initiator).toEqual({ id: KEYRING_DID, role: 'management-client' })
  })

  it('grants/revoke response ({}) validates and revokeHcpGrant sets telling', async () => {
    const answer = resp('hcp/grants/revoke/0.1#response').payload
    expect(answer).toEqual({})
    expectValid(S[HCP_GRANTS_REVOKE].response, answer)
    const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    await store.put({
      id: AGENT_DID_KEY,
      name: 'Agent',
      grantId: GRANT,
      threadId: `urn:uuid:${uuidOf(2)}`,
      approvedAt: iso(T0),
      expiresAt: iso(T0 + 4 * 3600_000),
    })
    const { port, sent } = capturedPort({ [HCP_GRANTS_REVOKE]: answer })
    const out = await revokeHcpGrant({ port, store, clock: () => new Date(T0 + 35_000) }, AGENT_DID_KEY)
    expect(sent).toEqual([{ type: HCP_GRANTS_REVOKE, payload: { grantId: GRANT } }])
    expect(out.ok && out.connection.notice).toEqual({ state: 'telling' })
  })

  it('audit/read response (section 17) validates against the vendored audit schema', () => {
    expectValid(S[HCP_AUDIT_READ].response, goldenAudit())
  })

  it('disclosures/summary response (section 16) validates against the vendored schema', () => {
    expectValid(S[HCP_DISCLOSURES_SUMMARY].response, resp('hcp/disclosures/summary/0.1#response').payload)
  })

  it('learnHcpGrantId learns the grant from section 17’s grant.issued (no expiresAt in it)', async () => {
    const { port } = capturedPort({ [HCP_AUDIT_READ]: goldenAudit() })
    const out = await learnHcpGrantId(port, {
      clientVid: AGENT_DID_KEY,
      record: { threadId: `urn:uuid:${uuidOf(2)}`, since: iso(T0), decidedBy: iso(T0 + 5_000) },
    })
    expect(out).toEqual({ ok: true, grantId: GRANT, issuedAt: iso(T0 + 10_000) })
  })

  it('the notice poll reads section 17’s revocation.notified (delivered) as told', async () => {
    const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    const revokedAt = iso(T0 + 35_000) // between grant.revoked (+40 s) and revocation.notified (+50 s) less skew
    await store.put({
      id: AGENT_DID_KEY,
      name: 'Agent',
      grantId: GRANT,
      threadId: `urn:uuid:${uuidOf(2)}`,
      approvalStartedAt: iso(T0),
      approvedAt: iso(T0 + 5_000),
      expiresAt: iso(T0 + 4 * 3600_000),
      revokedAt,
      notice: { state: 'telling' },
    })
    const audit = goldenAudit()
    // VTI #2935 (main 3a1abb27): the delivered notice carries its attempts and lastUseUntil, which the poll ignores.
    const notified = audit.events.find((e: { eventType: string }) => e.eventType === 'revocation.notified')
    expect(notified.data).toMatchObject({ outcome: 'delivered', attempts: 1, lastUseUntil: expect.any(String) })
    const { port } = capturedPort({ [HCP_AUDIT_READ]: audit })
    const out = await pollHcpNotice({ port, store, clock: () => new Date(T0 + 60_000) }, AGENT_DID_KEY)
    expect(out.connection?.notice).toEqual({ state: 'told', at: iso(T0 + 50_000) })
  })

  it('section 9’s refusal (unavailable) makes the notice poll fall back to section 16’s summary (delivered -> told)', async () => {
    const err = rehydrate(golden((e) => e.section.startsWith('9.') && e.type.includes('trust-task-error'))[0].doc)
    expect(err.payload.code).toBe('unavailable')
    const summaryAnswer = resp('hcp/disclosures/summary/0.1#response').payload
    summaryAnswer.clients[0].usableUntil = iso(T0 + 50_000)
    const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    await store.put({
      id: AGENT_DID_KEY,
      name: 'Agent',
      grantId: GRANT,
      threadId: `urn:uuid:${uuidOf(2)}`,
      approvedAt: iso(T0 + 5_000),
      expiresAt: iso(T0 + 4 * 3600_000),
      revokedAt: iso(T0 + 40_000),
      notice: { state: 'telling' },
    })
    const { port, sent } = capturedPort({
      [HCP_AUDIT_READ]: errorAnswer(err),
      [HCP_DISCLOSURES_SUMMARY]: summaryAnswer,
    })
    const out = await pollHcpNotice({ port, store, clock: () => new Date(T0 + 60_000) }, AGENT_DID_KEY)
    expect(sent.map((s) => s.type)).toEqual([HCP_AUDIT_READ, HCP_DISCLOSURES_SUMMARY])
    expect(out.connection?.notice).toEqual({ state: 'told', at: iso(T0 + 50_000) })
  })

  it('the summary fallback settles a second grant of the client kept under its own key, not the client record', async () => {
    const err = rehydrate(golden((e) => e.section.startsWith('9.') && e.type.includes('trust-task-error'))[0].doc)
    const summaryAnswer = resp('hcp/disclosures/summary/0.1#response').payload
    summaryAnswer.clients[0].usableUntil = iso(T0 + 50_000)
    const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    const threadId = `urn:uuid:${uuidOf(2)}`
    const key = `${AGENT_DID_KEY}|${threadId}`
    await store.put({
      id: AGENT_DID_KEY,
      key,
      name: 'Agent',
      grantId: GRANT,
      threadId,
      approvedAt: iso(T0 + 5_000),
      expiresAt: iso(T0 + 4 * 3600_000),
      revokedAt: iso(T0 + 40_000),
      notice: { state: 'telling' },
    })
    const { port } = capturedPort({ [HCP_AUDIT_READ]: errorAnswer(err), [HCP_DISCLOSURES_SUMMARY]: summaryAnswer })
    const out = await pollHcpNotice({ port, store, clock: () => new Date(T0 + 60_000) }, key)
    expect(out.connection?.notice).toEqual({ state: 'told', at: iso(T0 + 50_000) })
    expect((await store.get(key))?.notice).toEqual({ state: 'told', at: iso(T0 + 50_000) })
  })

  it('hcpPurposeLabel labels the purpose IRI the VTA actually sends (context.read.purpose)', () => {
    const read = goldenAudit().events.find((e: { eventType: string }) => e.eventType === 'context.read')
    expect(read.purpose).toBe('https://registry.trustoverip.org/dtg/purpose/task-execution/1')
    expect(hcpPurposeLabel(read.purpose)).toBe('taskExecution')
  })

  it('What my agent saw reads section 17 + 16 into rows and a summary line', async () => {
    const { port } = capturedPort({
      [HCP_AUDIT_READ]: goldenAudit(),
      [HCP_DISCLOSURES_SUMMARY]: resp('hcp/disclosures/summary/0.1#response').payload,
    })
    const audit = await readHcpAudit(port, { client: AGENT_DID_KEY })
    expect(audit.failure).toBeUndefined()
    expect(audit.events.map((e) => e.eventType)).toEqual([
      'grant.issued',
      'context.created',
      'context.read',
      'grant.revoked',
      'revocation.notified',
    ])
    const summary = await readHcpSummary(port, AGENT_DID_KEY)
    expect(summary).toEqual({
      ok: true,
      value: { retrievals: 1, categories: ['preferences'], lastAt: iso(T0), usableUntil: iso(T0) },
    })
    const view = hcpWhatItSawView({ name: 'Agent', grantIds: [GRANT] }, audit, summary, new Date(T0 + 3600_000))
    expect('off' in view).toBe(false)
    if ('off' in view) return
    expect(view.rows.map((r) => r.key)).toEqual([
      'WhatItSawTold',
      'WhatItSawRevoked',
      'WhatItSawRead',
      'WhatItSawConnected',
    ])
    expect(view.summaryLine?.key).toBe('WhatItSawSummaryOneNoUntil')
    expect(view.error).toBeUndefined()
  })
})

// =====================================================================================================================
describe.each(['run1', 'run2'])('C6 replay: lab %s (unnormalised VTA output, vta:hcp-684fc0b6)', (run) => {
  const S = { ...hcpSchemas(), ...whatItSawSchemas() }
  const t = LAB[run].transcript
  const responses = (suffix: string) => t.filter((e) => e.to === 'standin' && e.type.endsWith(suffix))
  const agentVid = String(t.find((e) => e.from === 'agent')!.doc.issuer)
  const grantRequest = t.find((e) => e.from === 'agent' && e.type.includes('grants/request'))!
  const thread = String(grantRequest.doc.threadId)
  const decision = t.find((e) => e.to === 'standin' && e.type.includes('task-consent/decision'))!
  const revokeResp = responses('hcp/grants/revoke/0.1#response')[0]
  const audits = responses('hcp/audit/read/0.1#response')
  const summaries = responses('hcp/disclosures/summary/0.1#response')
  const notice = t.find((e) => e.notice)!
  const grantId = String(notice.doc.payload.grantId)

  /** The connection Keyring would hold: approval started at the next-step reply, approved at the decision reply. */
  const base = (): HcpConnection => ({
    id: agentVid,
    name: 'Lab agent',
    threadId: thread,
    approvalStartedAt: t.find((e) => e.to === 'agent' && e.type.includes('trust-task-next-step'))!.at,
    approvedAt: decision.at,
    expiresAt: '2026-11-29T23:00:00Z',
    persistence: 'temporary',
    maxUseSeconds: 3600,
  })

  it('captured: one revoke, at least two audit reads, the summaries, the notice; no consent request document', () => {
    expect(revokeResp).toBeDefined()
    expect(audits.length).toBeGreaterThanOrEqual(2)
    expect(summaries.length).toBeGreaterThanOrEqual(2)
    expect(notice.doc.type).toBe('https://trusttasks.org/spec/hcp/grants/revoked/0.1')
    expect(t.some((e) => e.type.startsWith(VTA_TASK.consentRequest))).toBe(false)
  })

  it('every captured Management Client response validates against Keyring’s vendored schemas', () => {
    for (const r of audits) expectValid(S[HCP_AUDIT_READ].response, r.doc.payload)
    for (const r of summaries) expectValid(S[HCP_DISCLOSURES_SUMMARY].response, r.doc.payload)
    expectValid(S[HCP_GRANTS_REVOKE].response, revokeResp.doc.payload)
    for (const r of responses('hcp/entries/create/0.1#response'))
      expectValid(S[HCP_ENTRIES_CREATE].response, r.doc.payload)
  })

  it('entries/create responses: addHcpMemory takes the whole Entry and caches the subject it names', async () => {
    for (const r of responses('hcp/entries/create/0.1#response')) {
      const { port } = capturedPort({ [HCP_ENTRIES_CREATE]: r.doc.payload })
      const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
      const subjects = hcpSubjectStore(agent, VTA_DID)
      const manager = 'did:key:z6MkkC3itPscLMw3fPaogcrZE4fW28qRKiJVeUZ2X2sBudzq'
      const out = await addHcpMemory(
        { port, session: { getState: () => ({ managerDid: manager }) } as never, subjects },
        { text: 'I’m vegetarian', language: 'en', now: new Date(r.at) }
      )
      const entry = r.doc.payload.entry
      // The lab's stand-in sent its admin DID as subject.id and VTI 684fc0b6f stored it as given.
      expect(out).toEqual({
        ok: true,
        entry,
        created: { id: entry.id, subjectId: entry.subject.id, version: entry.record.version },
      })
      expect(await subjects.get(manager)).toBe(entry.subject.id)
    }
  })

  it('revoke with no grantId: learns it from the real grant.issued, sends { grantId }, sets telling', async () => {
    const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    await store.put(base())
    const { port, sent } = capturedPort({
      [HCP_AUDIT_READ]: audits[audits.length - 1].doc.payload,
      [HCP_GRANTS_REVOKE]: revokeResp.doc.payload,
    })
    const out = await revokeHcpGrant({ port, store, clock: () => new Date(revokeResp.at) }, agentVid)
    expect(sent.map((s) => s.type)).toEqual([HCP_AUDIT_READ, HCP_GRANTS_REVOKE])
    expect(sent[1].payload).toEqual({ grantId })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.connection.grantId).toBe(grantId)
    expect(out.connection.grantExpiresAt).toBeUndefined() // grant.issued carries no data.expiresAt
    expect(out.connection.notice).toEqual({ state: 'telling' })
  })

  it('the notice poll over each captured audit read: telling before revocation.notified, told after', async () => {
    const notified = (p: Record<string, any>) => p.events.find((e: any) => e.eventType === 'revocation.notified')
    const revokedAt = new Date(revokeResp.at).toISOString()
    for (const a of audits) {
      const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
      await store.put({ ...base(), grantId, revokedAt, notice: { state: 'telling' } })
      const { port } = capturedPort({ [HCP_AUDIT_READ]: a.doc.payload })
      const out = await pollHcpNotice({ port, store, clock: () => new Date(a.at) }, agentVid)
      const n = notified(a.doc.payload)
      if (n) expect(out.connection?.notice).toEqual({ state: 'told', at: n.timestamp })
      else expect(out.connection?.notice).toEqual({ state: 'telling', lastPolledAt: new Date(a.at).toISOString() })
    }
  })

  it('the summary fallback over each captured summary after the revoke', async () => {
    const revokedAt = new Date(revokeResp.at).toISOString()
    for (const s of summaries.filter((x) => x.at > revokeResp.at)) {
      const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
      await store.put({ ...base(), grantId, revokedAt, notice: { state: 'telling' } })
      const { port } = capturedPort({
        [HCP_AUDIT_READ]: { error: 'unavailable' },
        [HCP_DISCLOSURES_SUMMARY]: s.doc.payload,
      })
      const out = await pollHcpNotice({ port, store, clock: () => new Date(s.at) }, agentVid)
      const entry = s.doc.payload.clients[0]
      if (entry.notification === 'delivered')
        expect(out.connection?.notice).toEqual({ state: 'told', at: entry.usableUntil })
      else expect(out.connection?.notice?.state).toBe('telling')
    }
  })

  it('What my agent saw over the last audit read and summary', async () => {
    const { port } = capturedPort({
      [HCP_AUDIT_READ]: audits[audits.length - 1].doc.payload,
      [HCP_DISCLOSURES_SUMMARY]: summaries[summaries.length - 1].doc.payload,
    })
    const audit = await readHcpAudit(port, { client: agentVid })
    const summary = await readHcpSummary(port, agentVid)
    expect(audit.failure).toBeUndefined()
    expect(summary.ok && summary.value?.retrievals).toBe(2)
    const view = hcpWhatItSawView(
      { name: 'Lab agent', grantIds: [grantId] },
      audit,
      summary,
      new Date(audits[audits.length - 1].at)
    )
    if ('off' in view) throw new Error('off')
    expect(view.rows.map((r) => r.key)).toEqual([
      'WhatItSawTold',
      'WhatItSawRevoked',
      'WhatItSawRead',
      'WhatItSawRead',
      'WhatItSawConnected',
    ])
    expect(view.error).toBeUndefined()
    expect(view.summaryLine).toBeDefined()
  })

  it('the summary before any grant (clients: []) reads as no entry', async () => {
    const first = summaries[0]
    expect(first.doc.payload.clients).toEqual([])
    const { port } = capturedPort({ [HCP_DISCLOSURES_SUMMARY]: first.doc.payload })
    expect(await readHcpSummary(port, agentVid)).toEqual({ ok: true, value: undefined })
  })
})
