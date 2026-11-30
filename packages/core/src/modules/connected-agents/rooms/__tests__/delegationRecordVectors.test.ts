/**
 * Backlog 7 part 2 (ACC-DR; plan §7.14, clause 11): every refusal in `vectors/vdc.json` run through
 * `verifyDelegationRecord`, as an agent's profile record would carry it, plus an acceptance with no proof at all, which
 * the vectors do not carry. The vectors are read, never edited.
 *
 * `verifyVdcPair` checks a pair against a known owner; `verifyDelegationRecord` has no owner to check against and takes
 * the grant's issuer as the owner (§3.16). So two of the vectors' reasons read differently here, and the table below
 * names each one:
 *
 * - "a grant to another agent" (`wrong-subject`) is `subjectNotAuthor`: the grant's subject is not the record's author.
 * - "a grant issued by another persona" (`wrong-issuer`) is NOT refused today: it is accepted and credited to that
 *   persona. Whether it should be refused is a plan question for its owners, so the test named for it pins today's
 *   answer only. The two-defect case (that issuer AND an altered grant) is therefore refused by its proof, last.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'

import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import { type VdcProofVerifier } from '../../vdc'
import { DELEGATION_MEMBER, type DelegationCheck, verifyDelegationRecord } from '../delegationRecord'

type Credential = Record<string, unknown> & {
  issuer: string
  validFrom: string
  validUntil: string
  credentialSubject: { id: string; delegation: Record<string, unknown> }
  proof?: unknown
}
type RefuseCase = {
  name: string
  role: 'grant' | 'acceptance'
  credential: Credential
  reason: string
  grant?: Credential
  acceptance?: Credential
}
const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
  dids: { ownerPersona: string; otherPersona: string; agentDid: string; otherAgentDid: string }
  grant: Credential
  acceptance: Credential
  refuse: RefuseCase[]
}
const OWNER = vectors.dids.ownerPersona
const OTHER_PERSONA = vectors.dids.otherPersona
const AGENT = vectors.dids.agentDid
/** Inside every vector pair's window (grants from 2026-11-20T11:00Z, acceptances a minute later, until 11-27). */
const NOW = Date.parse('2026-11-21T12:00:00Z')

const resolver = {
  dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
} as unknown as Agent
const realVerify: VdcProofVerifier = (credential, controller) =>
  verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' })

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** The pair a refuse case stands for, per the vectors' `rules.cases`: a grant case with its acceptance, and back. */
const pairOf = (c: RefuseCase) =>
  c.role === 'grant' ? { grant: c.credential, acceptance: c.acceptance } : { grant: c.grant, acceptance: c.credential }

/** The agent's own profile record carrying the pair, read in a room that lists `delegation`, by Keyring's real check. */
const check = (pair: { grant: unknown; acceptance: unknown }, verify: VdcProofVerifier = realVerify) =>
  verifyDelegationRecord({
    profileBody: { title: 'Helper', [DELEGATION_MEMBER]: pair },
    authorDid: AGENT,
    roomListsDelegation: true,
    verify,
    now: NOW,
  })

/**
 * Each refuse case at the tip, by name: the vectors' reason (checked, so a changed vector shows here), what
 * `verifyDelegationRecord` answers, and which proofs it checks first (`[]`: refused before any proof).
 */
const CASES: Record<string, { vector: string; record: DelegationCheck; proofsChecked: string[] }> = {
  "a grant issued by another persona than the owner's": {
    vector: 'wrong-issuer',
    // Today's behaviour, pinned and not endorsed: see the plan question in the file's header.
    record: { ok: true, ownerDid: OTHER_PERSONA },
    proofsChecked: [OTHER_PERSONA, AGENT],
  },
  'a grant to another agent': {
    vector: 'wrong-subject',
    record: { ok: false, reason: 'subjectNotAuthor' },
    proofsChecked: [],
  },
  'a grant that lives longer than 7 days': {
    vector: 'too-long',
    record: { ok: false, reason: 'too-long' },
    proofsChecked: [],
  },
  'a grant carrying accepts, which only an acceptance carries': {
    vector: 'grant-carries-accepts',
    record: { ok: false, reason: 'grant-carries-accepts' },
    proofsChecked: [],
  },
  'a grant whose scope changed after it was signed': {
    vector: 'grant-proof',
    record: { ok: false, reason: 'grant-proof' },
    proofsChecked: [OWNER],
  },
  'an acceptance of another grant': {
    vector: 'accepts-other-grant',
    record: { ok: false, reason: 'accepts-other-grant' },
    proofsChecked: [],
  },
  'two defects, pinning the order: issued by another persona AND altered after signing; the proofs are checked last, so the reason is wrong-issuer':
    {
      vector: 'wrong-issuer',
      // With no owner to compare, the other persona's issuer is not a refusal here, so the altered grant's proof is.
      record: { ok: false, reason: 'grant-proof' },
      proofsChecked: [OTHER_PERSONA],
    },
}
const REFUSED = vectors.refuse.filter((c) => CASES[c.name] && CASES[c.name].record.ok === false)

describe("verifyDelegationRecord, the vectors' refusals (ACC-DR, §7.14 clause 11)", () => {
  // control: the vectors' good pair verifies, both proofs checked by their issuers.
  it("control: the vectors' good pair verifies, and names the owner persona", async () => {
    const verify = jest.fn(realVerify)
    expect(await check({ grant: vectors.grant, acceptance: vectors.acceptance }, verify)).toEqual({
      ok: true,
      ownerDid: OWNER,
    })
    expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([OWNER, AGENT])
  })

  it('every refuse case in the vectors is in this table, with the reason the vectors give it', () => {
    expect(vectors.refuse.map((c) => c.name).sort()).toEqual(Object.keys(CASES).sort())
    for (const c of vectors.refuse) expect([c.name, c.reason]).toEqual([c.name, CASES[c.name].vector])
  })

  it.each(REFUSED.map((c) => [c.name, (CASES[c.name].record as { reason: string }).reason, c] as const))(
    '%s: refused as %s',
    async (_name, _reason, c) => {
      const verify = jest.fn(realVerify)
      const expected = CASES[c.name]
      expect(await check(pairOf(c), verify)).toEqual(expected.record)
      expect(verify.mock.calls.map(([, controller]) => controller)).toEqual(expected.proofsChecked)
    }
  )

  it("an acceptance of another grant is refused by the digest, though both of the pair's proofs are genuine", async () => {
    // Shows the digest is the only thing that refuses it: each credential's own proof verifies by its issuer.
    const c = vectors.refuse.find((r) => r.reason === 'accepts-other-grant')
    expect(c?.grant).toEqual(vectors.grant)
    expect(await realVerify(c?.grant as Credential, OWNER)).toBe(true)
    expect(await realVerify(c?.credential as Credential, AGENT)).toBe(true)
    expect(await check(pairOf(c as RefuseCase))).toEqual({ ok: false, reason: 'accepts-other-grant' })
  })

  describe('an acceptance with no proof', () => {
    it('is not among the vectors, so it is built here from the good acceptance', () => {
      expect(vectors.refuse.some((c) => !('proof' in c.credential))).toBe(false)
      expect(vectors.acceptance.proof).toBeDefined()
    })

    it.each([
      ['with no proof member', (a: Credential) => delete a.proof],
      ['with a null proof', (a: Credential) => (a.proof = null)],
    ])('%s is refused as acceptance-proof, after the grant verifies', async (_name, strip) => {
      const acceptance = clone(vectors.acceptance)
      strip(acceptance)
      const verify = jest.fn(realVerify)
      expect(await check({ grant: vectors.grant, acceptance }, verify)).toEqual({
        ok: false,
        reason: 'acceptance-proof',
      })
      expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([OWNER, AGENT])
    })
  })

  describe('a grant issued by another persona than the owner (a plan question; today it is accepted)', () => {
    it("pins today's behaviour: the vectors' case is accepted and credited to that persona, not refused", async () => {
      const c = vectors.refuse.find((r) => r.name === "a grant issued by another persona than the owner's")
      expect(c?.credential.issuer).toBe(OTHER_PERSONA)
      const verify = jest.fn(realVerify)
      expect(await check(pairOf(c as RefuseCase), verify)).toEqual({ ok: true, ownerDid: OTHER_PERSONA })
      expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([OTHER_PERSONA, AGENT])
    })
  })
})
