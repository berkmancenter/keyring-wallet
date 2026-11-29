/**
 * Reading an agent's delegation record (backlog 3, fb-P1f; plan §3.16): the shared VDC vectors' pair (`vectors/vdc.json`)
 * in a profile record, checked with Keyring's real proof check. A valid pair names its owner; a subject other than the
 * author is refused, and so is an acceptance by another key; a room that does not list `delegation` is not read.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'

import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import { type VdcProofVerifier } from '../../vdc'
import { DELEGATION_MEMBER, verifyDelegationRecord } from '../delegationRecord'

type Credential = Record<string, unknown> & {
  issuer: string
  validFrom: string
  validUntil: string
  credentialSubject: { id: string; delegation: Record<string, unknown> }
  proof: Record<string, unknown>
}
const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
  dids: { ownerPersona: string; otherPersona: string; agentDid: string; otherAgentDid: string }
  grant: Credential
  acceptance: Credential
  refuse: {
    name: string
    role: 'grant' | 'acceptance'
    credential: Credential
    reason: string
    grant?: Credential
    acceptance?: Credential
  }[]
}
const OWNER = vectors.dids.ownerPersona
const AGENT = vectors.dids.agentDid
const OTHER_AGENT = vectors.dids.otherAgentDid
/** Inside both credentials' window (grant from 11:00, acceptance from 11:01, both until 2026-11-27T11:00Z). */
const NOW = Date.parse('2026-11-21T12:00:00Z')

const resolver = {
  dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
} as unknown as Agent
const realVerify: VdcProofVerifier = (credential, controller) =>
  verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' })

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const body = (delegation: unknown = { grant: vectors.grant, acceptance: vectors.acceptance }) => ({
  title: 'Helper',
  [DELEGATION_MEMBER]: delegation,
})

const check = (
  options: Partial<Parameters<typeof verifyDelegationRecord>[0]> = {},
  verify: VdcProofVerifier = realVerify
) =>
  verifyDelegationRecord({
    profileBody: body(),
    authorDid: AGENT,
    roomListsDelegation: true,
    verify,
    now: NOW,
    ...options,
  })

describe('verifyDelegationRecord (§3.16)', () => {
  // control: the pair every refusal below is measured against passes, with both proofs checked by their issuers.
  it("a valid pair is ok, and names the grant's issuer as the owner", async () => {
    const verify = jest.fn(realVerify)
    expect(await check({}, verify)).toEqual({ ok: true, ownerDid: OWNER })
    expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([OWNER, AGENT])
  })

  describe('a subject other than the author', () => {
    it('is refused, before any proof is checked', async () => {
      const verify = jest.fn(realVerify)
      expect(await check({ authorDid: OTHER_AGENT }, verify)).toEqual({ ok: false, reason: 'subjectNotAuthor' })
      expect(verify).not.toHaveBeenCalled()
    })

    it("is refused for the vectors' grant to another agent, carried in this agent's record", async () => {
      const toOther = vectors.refuse.find((c) => c.reason === 'wrong-subject')
      expect(toOther?.credential.credentialSubject.id).toBe(OTHER_AGENT)
      const pair = { grant: toOther?.credential, acceptance: vectors.acceptance }
      const verify = jest.fn(realVerify)
      expect(await check({ profileBody: body(pair) }, verify)).toEqual({ ok: false, reason: 'subjectNotAuthor' })
      expect(verify).not.toHaveBeenCalled()
    })

    it('control: the same pair with the matching author passes', async () => {
      expect(await check({ authorDid: AGENT })).toEqual({ ok: true, ownerDid: OWNER })
    })
  })

  describe('an acceptance by another key', () => {
    it('is refused when its proof is by another key than the author', async () => {
      const acceptance = clone(vectors.acceptance)
      acceptance.proof.verificationMethod = `${OTHER_AGENT}#${OTHER_AGENT.slice('did:key:'.length)}`
      expect(await check({ profileBody: body({ grant: vectors.grant, acceptance }) })).toEqual({
        ok: false,
        reason: 'acceptance-proof',
      })
    })

    it("is refused when it names the author but is signed by another key: its proof is checked under the author's DID", async () => {
      // A verifier that holds each credential's signer by tag and answers true only for the controller that signed it.
      const signedBy = new Map<unknown, string>()
      const verify: VdcProofVerifier = jest.fn(
        async (credential, controller) => signedBy.get(credential) === controller
      )
      const grant = clone(vectors.grant)
      const acceptance = clone(vectors.acceptance)
      signedBy.set(grant, OWNER)
      signedBy.set(acceptance, OTHER_AGENT)
      expect(await check({ profileBody: body({ grant, acceptance }) }, verify)).toEqual({
        ok: false,
        reason: 'acceptance-proof',
      })
      expect(verify).toHaveBeenLastCalledWith(acceptance, AGENT)
      // control: the same acceptance signed by the author passes this verifier.
      signedBy.set(acceptance, AGENT)
      expect(await check({ profileBody: body({ grant, acceptance }) }, verify)).toEqual({ ok: true, ownerDid: OWNER })
    })

    it('is refused when it names another issuer than the author', async () => {
      const acceptance = clone(vectors.acceptance)
      acceptance.issuer = OTHER_AGENT
      const verify = jest.fn(realVerify)
      expect(await check({ profileBody: body({ grant: vectors.grant, acceptance }) }, verify)).toEqual({
        ok: false,
        reason: 'wrong-issuer',
      })
      expect(verify).not.toHaveBeenCalled()
    })

    it("control: the file's acceptance, signed by the author, passes", async () => {
      expect(await check({ profileBody: body({ grant: vectors.grant, acceptance: vectors.acceptance }) })).toEqual({
        ok: true,
        ownerDid: OWNER,
      })
    })
  })

  describe('a room that does not list delegation', () => {
    it('is notListed, and the record is not read', async () => {
      const read = jest.fn(() => ({ grant: vectors.grant, acceptance: vectors.acceptance }))
      const profileBody = Object.defineProperty({ title: 'Helper' }, DELEGATION_MEMBER, { get: read, enumerable: true })
      const verify = jest.fn(realVerify)
      expect(await check({ profileBody, roomListsDelegation: false }, verify)).toEqual({
        ok: false,
        reason: 'notListed',
      })
      expect(read).not.toHaveBeenCalled()
      expect(verify).not.toHaveBeenCalled()
    })

    // control: the same record in a room that lists it is read and passes.
    it('control: the same record in a room that lists it is read and passes', async () => {
      const read = jest.fn(() => ({ grant: vectors.grant, acceptance: vectors.acceptance }))
      const profileBody = Object.defineProperty({ title: 'Helper' }, DELEGATION_MEMBER, { get: read, enumerable: true })
      expect(await check({ profileBody })).toEqual({ ok: true, ownerDid: OWNER })
      expect(read).toHaveBeenCalled()
    })
  })

  it('a plain name record, with no delegation member, is absent', async () => {
    expect(await check({ profileBody: { title: 'Helper' } })).toEqual({ ok: false, reason: 'absent' })
    expect(await check({ profileBody: body(null) })).toEqual({ ok: false, reason: 'absent' })
  })

  it('reads only own members: a pair inherited through the prototype is absent, or not a pair', async () => {
    const pair = { grant: vectors.grant, acceptance: vectors.acceptance }
    expect(await check({ profileBody: Object.create({ [DELEGATION_MEMBER]: pair }) })).toEqual({
      ok: false,
      reason: 'absent',
    })
    expect(await check({ profileBody: body(Object.create(pair)) })).toEqual({ ok: false, reason: 'not-an-object' })
    // control: the same pair as own members passes.
    expect(await check({ profileBody: body({ ...pair }) })).toEqual({ ok: true, ownerDid: OWNER })
  })

  it('a delegation member that is not an object, or lacks a credential, is refused by shape', async () => {
    expect(await check({ profileBody: body('a pair') })).toEqual({ ok: false, reason: 'not-an-object' })
    expect(await check({ profileBody: body([vectors.grant, vectors.acceptance]) })).toEqual({
      ok: false,
      reason: 'not-an-object',
    })
    expect(await check({ profileBody: body({ grant: vectors.grant }) })).toEqual({ ok: false, reason: 'not-an-object' })
  })

  describe("the grant's issuer", () => {
    it('is refused when it is the author itself: an agent cannot vouch for itself', async () => {
      const grant = clone(vectors.grant)
      grant.issuer = AGENT
      const acceptance = clone(vectors.acceptance)
      acceptance.credentialSubject.id = AGENT
      const verify = jest.fn(async () => true)
      expect(await check({ profileBody: body({ grant, acceptance }) }, verify)).toEqual({
        ok: false,
        reason: 'issuerNotPersona',
      })
      expect(verify).not.toHaveBeenCalled()
    })

    it('is refused when it is not a DID', async () => {
      const grant = clone(vectors.grant)
      for (const issuer of ['Alice', 'did:', 'did:key:', 'DID:key:z6Mk']) {
        grant.issuer = issuer
        expect(await check({ profileBody: body({ grant, acceptance: vectors.acceptance }) })).toEqual({
          ok: false,
          reason: 'issuerNotPersona',
        })
      }
    })

    it("the owner is the grant's issuer, never assumed: a grant by another persona is credited to that persona", async () => {
      const byOther = vectors.refuse.find((c) => c.name.startsWith('a grant issued by another persona'))
      expect(byOther?.credential.issuer).toBe(vectors.dids.otherPersona)
      const pair = { grant: byOther?.credential, acceptance: byOther?.acceptance }
      expect(await check({ profileBody: body(pair) })).toEqual({ ok: true, ownerDid: vectors.dids.otherPersona })
    })
  })

  describe('the validity window at now', () => {
    it('a lapsed pair is refused: a copy stays valid until its validUntil, and no longer', async () => {
      expect(await check({ now: Date.parse(vectors.grant.validUntil) })).toEqual({ ok: false, reason: 'valid-until' })
    })

    it('a pair not yet valid is refused, by the later of the two validFrom', async () => {
      expect(await check({ now: Date.parse(vectors.grant.validFrom) })).toEqual({ ok: false, reason: 'valid-from' })
    })

    it('a now that is not a number fails closed, as lapsed, before any proof', async () => {
      const verify = jest.fn(realVerify)
      expect(await check({ now: NaN }, verify)).toEqual({ ok: false, reason: 'valid-until' })
      expect(verify).not.toHaveBeenCalled()
    })

    // control: one millisecond inside each edge passes.
    it('control: just inside each edge passes', async () => {
      expect(await check({ now: Date.parse(vectors.acceptance.validFrom) })).toEqual({ ok: true, ownerDid: OWNER })
      expect(await check({ now: Date.parse(vectors.grant.validUntil) - 1 })).toEqual({ ok: true, ownerDid: OWNER })
    })
  })

  it("passes the pair's own refusals through, as the vectors name them", async () => {
    const tooLong = vectors.refuse.find((c) => c.reason === 'too-long')
    const otherGrant = vectors.refuse.find((c) => c.reason === 'accepts-other-grant')
    const altered = vectors.refuse.find((c) => c.reason === 'grant-proof')
    expect(
      await check({ profileBody: body({ grant: otherGrant?.grant, acceptance: otherGrant?.credential }) })
    ).toEqual({ ok: false, reason: 'accepts-other-grant' })
    const tooLongResult = await check({
      profileBody: body({ grant: tooLong?.credential, acceptance: tooLong?.acceptance }),
    })
    expect(tooLongResult).toEqual({ ok: false, reason: 'too-long' })
    const alteredResult = await check({
      profileBody: body({ grant: altered?.credential, acceptance: altered?.acceptance }),
    })
    expect(alteredResult).toEqual({ ok: false, reason: 'grant-proof' })
  })
})
