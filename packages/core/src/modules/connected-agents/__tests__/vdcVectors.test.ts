/**
 * The VDC grant and acceptance, cross-checked against the independently generated vectors (`vectors/vdc.json`,
 * version 1, `scripts/agent-connect/control_message_vectors.py --vdc`): the pair is accepted by `verifyVdcPair` with
 * Keyring's real proof check, the grant's digest is the file's, and every refusal case, checked as a pair, gives the
 * `VdcProblem` the file names. The proofs come last (`rules.order`), pinned by the two-defect case.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'
import { taskDigestMultibase } from '@bifold/trust-tasks'

import { verifyDocumentProof } from '../../trust-tasks/documentProof'
import { type VdcProblem, type VdcProofVerifier, verifyVdcPair } from '../vdc'

type Credential = Record<string, unknown> & { credentialSubject: { delegation: { accepts?: string } } }
interface RefuseCase {
  name: string
  role: 'grant' | 'acceptance'
  credential: Credential
  reason: VdcProblem
  /** For a grant case, the acceptance made for that grant. */
  acceptance?: Credential
  /** For an acceptance case, its grant. */
  grant?: Credential
}
const vectors = JSON.parse(readFileSync(join(__dirname, '..', 'vectors', 'vdc.json'), 'utf8')) as {
  version: number
  rules: Record<string, string>
  ownerPersonaDid: string
  agentDid: string
  grant: Credential
  grantDigest: string
  acceptance: Credential
  refuse: RefuseCase[]
}

/** Keyring's own check, over an agent that resolves any did:key locally: what `AgentControl` uses by default. */
const resolver = {
  dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
} as unknown as Agent
const realVerify: VdcProofVerifier = (credential, controller) =>
  verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' })

const pairOf = (c: RefuseCase) =>
  c.role === 'grant' ? { grant: c.credential, acceptance: c.acceptance } : { grant: c.grant, acceptance: c.credential }

const check = (pair: { grant: unknown; acceptance: unknown }, verify: VdcProofVerifier = realVerify) =>
  verifyVdcPair({ ...pair, ownerPersonaDid: vectors.ownerPersonaDid, agentDid: vectors.agentDid, verify })

describe('the shared vectors (vectors/vdc.json), read by Keyring', () => {
  it('is the version this reader knows, with the cases it was read for', () => {
    expect(vectors.version).toBe(1)
    // A file cut short would pass the loop below on fewer cases: the count is part of the check.
    expect(vectors.refuse).toHaveLength(7)
    expect(vectors.rules.order).toMatch(/^shape, issuer, subject, validity, digest, then the proofs/)
  })

  it("accepts the file's grant and acceptance as a pair, with Keyring's real proof check", async () => {
    expect(await check({ grant: vectors.grant, acceptance: vectors.acceptance })).toEqual({ ok: true })
  })

  it("the grant's digest is the file's, and the acceptance accepts it", () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { proof: _proof, ...unsigned } = vectors.grant
    expect(taskDigestMultibase(vectors.grant)).toBe(vectors.grantDigest)
    // The digest is of the grant without its proof: the same with or without it.
    expect(taskDigestMultibase(unsigned)).toBe(vectors.grantDigest)
    expect(vectors.acceptance.credentialSubject.delegation.accepts).toBe(vectors.grantDigest)
  })

  it.each(vectors.refuse.map((c) => [c.name, c] as const))('refuses, as a pair: %s', async (_name, c) => {
    expect(await check(pairOf(c))).toEqual({ ok: false, reason: c.reason })
  })

  it('the proofs come last: a refusal before them never reaches the verifier, and a proof refusal does', async () => {
    for (const c of vectors.refuse) {
      const verify = jest.fn(realVerify)
      await check(pairOf(c), verify)
      if (c.reason === 'grant-proof' || c.reason === 'acceptance-proof') expect(verify).toHaveBeenCalled()
      else expect(verify).not.toHaveBeenCalled()
    }
  })

  it('CONTROL: the accepted pair reaches the verifier for both proofs, the grant by the owner and the acceptance by the agent', async () => {
    const verify = jest.fn(realVerify)
    expect(await check({ grant: vectors.grant, acceptance: vectors.acceptance }, verify)).toEqual({ ok: true })
    expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([vectors.ownerPersonaDid, vectors.agentDid])
  })

  it("CONTROL: no refusal case is the good pair in disguise: the credential under test differs from the file's good one", () => {
    for (const c of vectors.refuse)
      expect(c.credential).not.toEqual(c.role === 'grant' ? vectors.grant : vectors.acceptance)
  })
})
