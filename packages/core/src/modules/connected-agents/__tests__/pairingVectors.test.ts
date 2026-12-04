/**
 * The shared pairing vectors (D63; bam-4 findings 6 and 8, bam-5 R1 to R11), read by Keyring before any pairing code
 * exists: `vectors/pairing.json`, `vectors/fingerprint.json` and `vectors/mediators.json`, written by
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

type Reason = 'schema' | 'binding' | 'request' | 'replyMediator' | 'proof' | 'recipient' | 'unknownVerdict'

interface Doc extends Record<string, unknown> {
  type: string
  id: string
  issuer: string
  recipient: string
  issuedAt: string
  payload: Record<string, unknown>
  proof: Record<string, unknown>
}

interface Case {
  name: string
  receiver: { did: string; requestId: string; mediator?: string; claimant?: string; agent?: string }
  document: Doc
  expect: 'accept' | 'refuse'
  reason?: Reason
}

const pairing = read<{
  version: number
  testKeysOnly: boolean
  rules: Record<string, string>
  link: { _id: string; _from: string; _m: string; _n: string }
  valid: Case[]
  refuse: Case[]
  numberEntry: { cases: { typed: string; sent: string | null }[] }
}>('pairing.json')
const fingerprints = read<{ version: number; cases: { did: string; shown: string }[] }>('fingerprint.json')
const mediators = read<{ version: number; mediators: Record<string, string> }>('mediators.json')

/** Resolves any did:key locally: all a proof check needs here. */
const verifier = { dids: { resolveDidDocument: async (did: string) => DidKey.fromDid(did).didDocument } } as never

const PREFIX = 'keyring/agent/'
const CODES = ['numberMismatch', 'expired', 'claimed', 'pinMismatch']
const RESULTS = ['waiting', 'proceed', 'refused']
/** A full DID with no fragment, query or whitespace (R5). */
const FULL_DID = /^did:[a-z0-9]+:[^\s#?]+$/

const MEMBERS: Record<string, string[]> = {
  'pair-claim': ['version', 'requestId', 'claimant', 'replyMediator'],
  'pair-number': ['version', 'requestId', 'agentDid', 'claimant', 'number', 'vtaDid', 'granterDid'],
  'pair-verdict': ['version', 'requestId', 'result', 'code', 'graceEndsAt'],
}

const kindOf = (doc: Doc) => doc.type.slice(PREFIX.length).replace(/\/[^/]+$/, '')

/** R6: exactly the row's members at 1.0; a higher minor ignores the members this reader does not know. */
function schemaProblem(doc: Doc): string | undefined {
  const kind = kindOf(doc)
  const p = doc.payload
  const allowed = MEMBERS[kind]
  if (!allowed) return 'unknown type'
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
  }
  return undefined
}

/** One case, read as its receiver reads it, in the plan's order: proof, recipient, request, schema, binding. */
async function outcome(c: Case): Promise<'accept' | Reason> {
  const { document: doc, receiver } = c
  const atPhone = kindOf(doc) === 'pair-verdict'
  // R9: a verdict counts only from the link's _from. The agent checks the claimant's own proof, then binds it below.
  if (atPhone && doc.issuer !== receiver.agent) return 'proof'
  if (!(await verifyDocumentProof(verifier, doc, doc.issuer, { proofPurpose: 'assertionMethod' }))) return 'proof'
  if (doc.recipient !== receiver.did) return 'recipient'
  if (doc.payload.requestId !== receiver.requestId) return 'request'
  const version = String(doc.payload.version)
  if (!version.startsWith('1.')) return atPhone ? 'unknownVerdict' : 'schema'
  if (schemaProblem(doc)) return 'schema'
  const p = doc.payload
  if (atPhone) {
    if (!RESULTS.includes(p.result as string)) return 'unknownVerdict'
    if (p.result === 'refused' && !CODES.includes(p.code as string)) return 'unknownVerdict'
    return 'accept'
  }
  if (p.claimant !== doc.issuer) return 'binding'
  if (kindOf(doc) === 'pair-claim') {
    const host = receiver.mediator
    return p.replyMediator === host || p.replyMediator === `did:web:${host}` ? 'accept' : 'replyMediator'
  }
  if (p.agentDid !== receiver.did || p.claimant !== receiver.claimant) return 'binding'
  return 'accept'
}

describe('vectors/pairing.json, read by Keyring', () => {
  it('is the version this reader knows, signed with test keys only, with the cases it was read for', () => {
    expect(pairing.version).toBe(1)
    expect(pairing.testKeysOnly).toBe(true)
    // A file cut short would pass the loops below on fewer cases: the counts are part of the check.
    expect(pairing.valid).toHaveLength(11)
    expect(pairing.refuse).toHaveLength(27)
    expect(pairing.rules.order).toMatch(/^the proof first/)
  })

  it.each(pairing.valid.map((c) => [c.name, c] as const))('accepts: %s', async (_name, c) => {
    expect(c.expect).toBe('accept')
    expect(await outcome(c)).toBe('accept')
  })

  it.each(pairing.refuse.map((c) => [c.name, c] as const))('refuses: %s', async (_name, c) => {
    expect(c.expect).toBe('refuse')
    expect(await outcome(c)).toBe(c.reason)
  })

  it('every proof in the file verifies, except the ones changed after signing', async () => {
    const changed = new Set(pairing.refuse.filter((c) => /changed after it was signed/.test(c.name)).map((c) => c.name))
    for (const c of [...pairing.valid, ...pairing.refuse]) {
      const ok = await verifyDocumentProof(verifier, c.document, c.document.issuer, { proofPurpose: 'assertionMethod' })
      expect([c.name, ok]).toEqual([c.name, !changed.has(c.name)])
    }
    expect(changed.size).toBe(3)
  })

  it("every document has a urn:uuid id of its own, and the link names this file's agent and request", () => {
    const docs = [...pairing.valid, ...pairing.refuse].map((c) => c.document)
    expect(docs.every((d) => /^urn:uuid:[0-9a-f-]{36}$/.test(d.id))).toBe(true)
    expect(new Set(docs.map((d) => d.id)).size).toBe(docs.length)
    expect(pairing.link._from).toBe(pairing.valid[0].receiver.did)
    expect(pairing.link._id).toBe(pairing.valid[0].receiver.requestId)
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

describe('vectors/mediators.json, read by Keyring', () => {
  it("holds 1.0's one entry: wm, the wallet mailbox (R10)", () => {
    expect(mediators.version).toBe(1)
    expect(mediators.mediators).toEqual({ wm: 'mediator-v2.asml.berkmancenter.org' })
  })

  it("the link in pairing.json names a registered mediator, and its claims' replyMediator is that host", () => {
    const host = mediators.mediators[pairing.link._m]
    expect(host).toBeDefined()
    expect(pairing.valid[0].receiver.mediator).toBe(host)
  })
})
