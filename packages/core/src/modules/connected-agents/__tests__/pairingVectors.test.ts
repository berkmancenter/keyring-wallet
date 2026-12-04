/**
 * The shared pairing vectors (D63; bam-4 findings 2, 3, 6, 7 and 8, bam-5 R1 to R11), read by Keyring before any
 * pairing code exists: `vectors/pairing.json`, `vectors/fingerprint.json` and `vectors/mediators.json`, written by
 * `scripts/agent-connect/pairing_vectors.py` and copied unchanged into the plugin's fixtures.
 *
 * This reads each case with the rules the plan states, in the plan's order, and holds every case to its recorded
 * outcome. Proofs are checked with Keyring's own `verifyDocumentProof`. The phone's pairing code, when it comes, is held
 * to these same files.
 */
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey } from '@credo-ts/core'

import { verifyDocumentProof } from '../../trust-tasks/documentProof'

const read = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, '..', 'vectors', name), 'utf8')) as T

type Reason = 'schema' | 'proof' | 'issuer' | 'recipient' | 'request' | 'claimant' | 'replyMediator' | 'unknownVerdict'

interface Doc extends Record<string, unknown> {
  type: string
  id: string
  issuer: string
  recipient: string
  issuedAt: string
  payload: Record<string, unknown>
  proof: Record<string, unknown>
}

interface Receiver {
  did: string
  requestId: string
  mediator?: string
  claimant?: string
  agent?: string
  drew?: string
  pinnedVta?: string
  pinnedGranter?: string
}

interface Case {
  name: string
  receiver: Receiver
  document: Doc
  expect: 'accept' | 'refuse'
  reason?: Reason
}

interface Answered {
  name: string
  receiver: Receiver
  document: Doc
  verdict: { result: string; code?: string }
}

const pairing = read<{
  version: number
  testKeysOnly: boolean
  rules: Record<string, string>
  link: { _id: string; _from: string; _m: string; _n: string }
  valid: Case[]
  refuse: Case[]
  verdicts: Answered[]
  numberEntry: { cases: { typed: string; sent: string | null }[] }
}>('pairing.json')
const fingerprints = read<{ version: number; cases: { did: string; shown: string }[] }>('fingerprint.json')
const mediators = read<{
  version: number
  mediators: Record<string, string>
  links: { _m: string; outcome: 'host' | 'unknownId' | 'malformed'; host?: string }[]
}>('mediators.json')

/** Resolves any did:key locally: all a proof check needs here. */
const verifier = { dids: { resolveDidDocument: async (did: string) => DidKey.fromDid(did).didDocument } } as never

const PREFIX = 'keyring/agent/'
const CODES = ['numberMismatch', 'expired', 'claimed', 'pinMismatch']
const RESULTS = ['waiting', 'proceed', 'refused']
/** A full DID with no fragment, query or whitespace (R5). */
const FULL_DID = /^did:[a-z0-9]+:[^\s#?]+$/
/** RFC 3339 UTC, to the second, as the vectors write it. */
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

const MEMBERS: Record<string, string[]> = {
  'pair-claim': ['version', 'requestId', 'claimant', 'replyMediator'],
  'pair-number': ['version', 'requestId', 'agentDid', 'claimant', 'number', 'vtaDid', 'granterDid'],
  'pair-verdict': ['version', 'requestId', 'result', 'code', 'graceEndsAt'],
}

const kindOf = (doc: Doc) => doc.type.slice(PREFIX.length).replace(/\/[^/]+$/, '')
const typeVersion = (doc: Doc) => doc.type.slice(doc.type.lastIndexOf('/') + 1)
const all = [...pairing.valid, ...pairing.refuse, ...pairing.verdicts]

/** R6: exactly the row's members at 1.0; a higher minor ignores the members this reader does not know. */
function schemaProblem(doc: Doc): string | undefined {
  const kind = kindOf(doc)
  const p = doc.payload
  const allowed = MEMBERS[kind]
  if (!allowed) return 'unknown type'
  if (p.version !== typeVersion(doc)) return 'payload.version is not the type version'
  const higherMinor = p.version !== '1.0'
  if (!higherMinor && Object.keys(p).some((m) => !allowed.includes(m))) return 'a member 1.0 does not have'
  const str = (m: string) => typeof p[m] === 'string'
  if (kind === 'pair-claim') {
    if (!['requestId', 'claimant', 'replyMediator'].every(str)) return 'missing or not a string'
    if (!FULL_DID.test(p.claimant as string)) return 'claimant not a full DID'
  }
  if (kind === 'pair-number') {
    if (!['requestId', 'agentDid', 'claimant', 'number', 'vtaDid', 'granterDid'].every(str))
      return 'missing or not a string'
    if (!/^[0-9]{6}$/.test(p.number as string)) return 'number not six digits'
    for (const m of ['agentDid', 'claimant', 'vtaDid', 'granterDid'])
      if (!FULL_DID.test(p[m] as string)) return `${m} not a full DID`
  }
  if (kind === 'pair-verdict') {
    if (!str('requestId') || !str('result')) return 'missing or not a string'
    if ('code' in p && p.result !== 'refused') return 'code without refused'
    if ('graceEndsAt' in p !== (p.result === 'proceed')) return 'graceEndsAt only and always with proceed'
    if ('graceEndsAt' in p && !UTC.test(String(p.graceEndsAt))) return 'graceEndsAt not RFC 3339 UTC'
  }
  return undefined
}

/** An eddsa-jcs-2022 assertionMethod proof that verifies by the document's own issuer. */
async function proofHolds(doc: Doc): Promise<boolean> {
  const { type, cryptosuite, proofPurpose } = doc.proof
  if (type !== 'DataIntegrityProof' || cryptosuite !== 'eddsa-jcs-2022' || proofPurpose !== 'assertionMethod')
    return false
  return verifyDocumentProof(verifier, doc, doc.issuer, { proofPurpose: 'assertionMethod' })
}

/**
 * One case, read as its receiver reads it. The agent: proof and schema, the issuer is the recorded claimant, the
 * recipient, the request id and K_t (bam-4 finding 2 step 6), then a claim's own members. The phone: the proof, the
 * issuer is the link's _from, the recipient, the request id, the schema (bam-5 R9).
 */
async function outcome(c: { receiver: Receiver; document: Doc }): Promise<'accept' | Reason> {
  const { document: doc, receiver } = c
  const p = doc.payload
  if (!(await proofHolds(doc))) return 'proof'
  if (kindOf(doc) === 'pair-verdict') {
    if (doc.issuer !== receiver.agent) return 'issuer'
    if (doc.recipient !== receiver.did) return 'recipient'
    if (p.requestId !== receiver.requestId) return 'request'
    if (!String(p.version).startsWith('1.')) return 'unknownVerdict'
    if (schemaProblem(doc)) return 'schema'
    if (!RESULTS.includes(p.result as string)) return 'unknownVerdict'
    if (p.result === 'refused' && !CODES.includes(p.code as string)) return 'unknownVerdict'
    return 'accept'
  }
  if (schemaProblem(doc)) return 'schema'
  if (kindOf(doc) === 'pair-number' && doc.issuer !== receiver.claimant) return 'issuer'
  if (doc.recipient !== receiver.did) return 'recipient'
  if (p.requestId !== receiver.requestId) return 'request'
  if (kindOf(doc) === 'pair-number' && p.agentDid !== receiver.did) return 'request'
  if (p.claimant !== doc.issuer) return 'claimant'
  if (kindOf(doc) === 'pair-claim') {
    const host = receiver.mediator
    return p.replyMediator === host || p.replyMediator === `did:web:${host}` ? 'accept' : 'replyMediator'
  }
  return 'accept'
}

/** What the agent answers a number that passed every check: one attempt, then the pin only on a match. */
function agentVerdict(c: Answered): { result: string; code?: string } {
  const p = c.document.payload
  if (p.number !== c.receiver.drew) return { result: 'refused', code: 'numberMismatch' }
  const pinned = c.receiver.pinnedVta !== undefined
  if (pinned && (p.vtaDid !== c.receiver.pinnedVta || p.granterDid !== c.receiver.pinnedGranter))
    return { result: 'refused', code: 'pinMismatch' }
  return { result: 'proceed' }
}

describe('vectors/pairing.json, read by Keyring', () => {
  it('is the version this reader knows, signed with test keys only, with the cases it was read for', () => {
    expect(pairing.version).toBe(1)
    expect(pairing.testKeysOnly).toBe(true)
    // A file cut short would pass the loops below on fewer cases: the counts are part of the check.
    expect(pairing.valid).toHaveLength(11)
    expect(pairing.refuse).toHaveLength(34)
    expect(pairing.verdicts).toHaveLength(6)
    expect(pairing.rules.order).toMatch(/^the agent's order of bam-4 finding 2 step 6/)
  })

  it.each(pairing.valid.map((c) => [c.name, c] as const))('accepts: %s', async (_name, c) => {
    expect(c.expect).toBe('accept')
    expect(await outcome(c)).toBe('accept')
  })

  it.each(pairing.refuse.map((c) => [c.name, c] as const))('refuses: %s', async (_name, c) => {
    expect(c.expect).toBe('refuse')
    expect(await outcome(c)).toBe(c.reason)
  })

  it.each(pairing.verdicts.map((c) => [c.name, c] as const))('the agent answers: %s', async (_name, c) => {
    expect(await outcome(c)).toBe('accept')
    expect(agentVerdict(c)).toEqual(c.verdict)
  })

  it('every proof in the file verifies, except the ones changed after signing or not assertionMethod eddsa-jcs-2022', async () => {
    const broken = new Set(
      pairing.refuse
        .filter((c) => /changed after it was signed|proof purpose|cryptosuite/.test(c.name))
        .map((c) => c.name)
    )
    for (const c of all) expect([c.name, await proofHolds(c.document)]).toEqual([c.name, !broken.has(c.name)])
    expect(broken.size).toBe(5)
  })

  it("every document's payload.version is its type's version, but the one case of a mismatch, and its id a urn:uuid of its own", () => {
    const docs = all.map((c) => c.document)
    const mismatched = all.filter((c) => c.document.payload.version !== typeVersion(c.document)).map((c) => c.name)
    expect(mismatched).toEqual(["a claim whose payload.version is not its type's version"])
    expect(docs.every((d) => /^urn:uuid:[0-9a-f-]{36}$/.test(d.id))).toBe(true)
    expect(new Set(docs.map((d) => d.id)).size).toBe(docs.length)
  })

  it("every graceEndsAt is RFC 3339 UTC, at most 420 s after its verdict's issuedAt (R3)", () => {
    const withGrace = all.map((c) => c.document).filter((d) => 'graceEndsAt' in d.payload)
    expect(withGrace.length).toBeGreaterThan(0)
    for (const d of withGrace) {
      const grace = String(d.payload.graceEndsAt)
      expect(grace).toMatch(UTC)
      const seconds = (Date.parse(grace) - Date.parse(d.issuedAt)) / 1000
      expect(seconds).toBeGreaterThan(0)
      expect(seconds).toBeLessThanOrEqual(420)
    }
  })

  it("the link's _id is 22 characters, and every case's receiver is the link's", () => {
    expect(pairing.link._id).toHaveLength(22)
    const host = mediators.mediators[pairing.link._m]
    for (const c of all) {
      expect([c.name, c.receiver.requestId]).toEqual([c.name, pairing.link._id])
      if (kindOf(c.document) === 'pair-verdict')
        expect([c.name, c.receiver.agent]).toEqual([c.name, pairing.link._from])
      else {
        expect([c.name, c.receiver.did]).toEqual([c.name, pairing.link._from])
        expect([c.name, c.receiver.mediator]).toEqual([c.name, host])
      }
    }
  })

  it.each(pairing.numberEntry.cases.map((c) => [c.typed, c.sent] as const))(
    'the number typed as %j is sent as %j (R8)',
    (typed, sent) => {
      const cleaned = typed.replace(/[\s-]/g, '')
      expect(/^[0-9]{6}$/.test(cleaned) ? cleaned : null).toBe(sent)
    }
  )
})

/** RFC 4648 base32, lowercase, no padding. */
function base32(bytes: Buffer): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31]
  return out
}

/** bam-4 finding 8, from its words: a did:web or did:webvh by its host, else the fingerprint. */
function shownName(did: string): string {
  const web = /^did:(web|webvh):(.+)$/.exec(did)
  if (web) {
    const parts = web[2].split(':')
    return web[1] === 'web' ? parts[0] : parts[1]
  }
  const text = base32(createHash('sha256').update(did, 'utf8').digest())
  return `${text.slice(0, 5)}-${text.slice(5, 10)}`
}

describe('vectors/fingerprint.json, read by Keyring', () => {
  it('is version 1, with a case for each way a DID is named', () => {
    expect(fingerprints.version).toBe(1)
    expect(fingerprints.cases.map((c) => c.did.split(':')[1])).toEqual(['web', 'webvh', 'key', 'peer'])
  })

  it.each(fingerprints.cases.map((c) => [c.did.slice(0, 40), c] as const))('%s… is shown as recorded', (_d, c) => {
    expect(shownName(c.did)).toBe(c.shown)
  })

  it('a fingerprint is two groups of five lowercase base32 characters', () => {
    const fps = fingerprints.cases.filter((c) => !/^did:(web|webvh):/.test(c.did))
    expect(fps.every((c) => /^[a-z2-7]{5}-[a-z2-7]{5}$/.test(c.shown))).toBe(true)
  })
})

/** bam-5 R10: a value with a dot is a host; without one, a registry id of 1 to 4 lowercase letters or digits. */
function readMediator(m: string): { outcome: 'host' | 'unknownId' | 'malformed'; host?: string } {
  if (m.includes('.'))
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(m) ? { outcome: 'host', host: m } : { outcome: 'malformed' }
  if (!/^[a-z0-9]{1,4}$/.test(m)) return { outcome: 'malformed' }
  const host = mediators.mediators[m]
  return host ? { outcome: 'host', host } : { outcome: 'unknownId' }
}

describe('vectors/mediators.json, read by Keyring', () => {
  it("holds 1.0's one entry: wm, the wallet mailbox (R10)", () => {
    expect(mediators.version).toBe(1)
    expect(mediators.mediators).toEqual({ wm: 'mediator-v2.asml.berkmancenter.org' })
  })

  it.each(mediators.links.map((l) => [l._m, l] as const))('a link with _m=%s reads as recorded', (m, l) => {
    expect(readMediator(m)).toEqual(l.host ? { outcome: l.outcome, host: l.host } : { outcome: l.outcome })
  })

  it('covers a known id, a host, an unknown id and malformed values', () => {
    expect(new Set(mediators.links.map((l) => l.outcome))).toEqual(new Set(['host', 'unknownId', 'malformed']))
  })
})
