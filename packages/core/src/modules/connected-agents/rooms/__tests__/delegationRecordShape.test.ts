/**
 * Plan §7.14, clause 11, its open half (P1-ACC-2's report): §7 step 4's shape refusals sent through
 * `verifyDelegationRecord`, as an agent's profile record would carry them. `vdc.test.ts` pins each one for
 * `vdcShapeProblem` and `verifyVdcPair`; here each goes through the record check itself, which a reader in a room runs.
 *
 * The refusals: no `DTGCredential` in `type`, `issuerScope` missing or other-valued, no `validUntil`, `scope` missing
 * or empty, an acceptance carrying `scope`, and a wrong `@context` order. Each is checked on every role it applies to.
 *
 * Two pairs carry them:
 *
 * - A pair built here with Keyring's own builders and a fake signer (as in `vdc.test.ts`). Each defect is re-signed,
 *   and a grant's defect gets an acceptance of that very grant, so the pair otherwise verifies and the shape is the
 *   only thing that can refuse it. The control shows the same pair, undefected, is `ok`.
 * - The shared vectors' good pair (`vectors/vdc.json`, read, never edited), with Keyring's real proof check. The
 *   defect is not re-signed, so its proof would fail too: the answer is still the shape's, as shape comes first.
 *
 * In both, no proof is checked: the record is refused before any.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'
import canonicalize from 'canonicalize'

import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import {
  DTG_CONTEXT_V1,
  type SignedVdc,
  type UnsignedVdc,
  type VdcProblem,
  type VdcProofVerifier,
  type VdcSigner,
  W3C_VC_V2_CONTEXT,
  buildVdcAcceptance,
  buildVdcGrant,
  issueVdc,
  vdcScopeFor,
} from '../../vdc'
import { DELEGATION_MEMBER, verifyDelegationRecord } from '../delegationRecord'

type Role = 'grant' | 'acceptance'
type Credential = Record<string, unknown>
type Mutate = (vc: Credential) => void

/** The defects of §7 step 4 this clause names, each with the roles it applies to and the reason it is refused for. */
const delegation = (vc: Credential) => (vc.credentialSubject as { delegation: Record<string, unknown> }).delegation
const DEFECTS: [name: string, roles: Role[], mutate: Mutate, reason: VdcProblem][] = [
  [
    'no DTGCredential in type',
    ['grant', 'acceptance'],
    (vc) => (vc.type = ['VerifiableCredential', 'DelegationCredential']),
    'type',
  ],
  ['a missing issuerScope', ['grant', 'acceptance'], (vc) => delete vc.issuerScope, 'issuer-scope'],
  ['an other-valued issuerScope', ['grant', 'acceptance'], (vc) => (vc.issuerScope = 'public'), 'issuer-scope'],
  ['no validUntil', ['grant', 'acceptance'], (vc) => delete vc.validUntil, 'valid-until'],
  ['a missing scope', ['grant'], (vc) => delete delegation(vc).scope, 'scope'],
  ['an empty scope', ['grant'], (vc) => (delegation(vc).scope = []), 'scope'],
  [
    'an acceptance carrying scope',
    ['acceptance'],
    (vc) => (delegation(vc).scope = ['keyring.agent.chat']),
    'acceptance-carries-scope',
  ],
  [
    'a wrong @context order',
    ['grant', 'acceptance'],
    (vc) => (vc['@context'] = [DTG_CONTEXT_V1, W3C_VC_V2_CONTEXT]),
    'context',
  ],
]
const ROWS = DEFECTS.flatMap(([name, roles, mutate, reason]) =>
  roles.map((role) => [`${name}, on the ${role}`, role, mutate, reason] as const)
)

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** The agent's own profile record carrying the pair, read in a room that lists `delegation`. */
const check = (
  pair: { grant: unknown; acceptance: unknown },
  authorDid: string,
  verify: VdcProofVerifier,
  now: number
) =>
  verifyDelegationRecord({
    profileBody: { title: 'Helper', [DELEGATION_MEMBER]: pair },
    authorDid,
    roomListsDelegation: true,
    verify,
    now,
  })

describe('verifyDelegationRecord, §7 step 4 shape refusals (§7.14 clause 11)', () => {
  describe("a pair built by Keyring's builders, each defect re-signed so the pair otherwise verifies", () => {
    const PERSONA = 'did:webvh:QmPersona:persona.example.org'
    const K_A = 'did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp'
    const ISSUED = Date.parse('2026-11-25T12:00:00Z')
    /** An hour into the pair's window: after both credentials' validFrom, well before validUntil. */
    const NOW = ISSUED + 60 * 60 * 1000

    /** A fake signature: the issuer and the claims' canonical form, so changing either breaks it. */
    const fakeProofValue = (issuer: string, claims: unknown) => `fake:${issuer}:${canonicalize(claims)}`
    const signer: VdcSigner = {
      async sign(credential: UnsignedVdc): Promise<SignedVdc> {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { proof: _old, ...claims } = credential as UnsignedVdc & { proof?: unknown }
        return { ...claims, proof: { proofValue: fakeProofValue(claims.issuer, claims) } } as SignedVdc
      },
    }
    const fakeVerify: VdcProofVerifier = async (credential, controller) => {
      const { proof, ...claims } = credential as { proof?: { proofValue?: string } }
      return proof?.proofValue === fakeProofValue(controller, claims)
    }

    async function pair(role?: Role, mutate?: Mutate) {
      const original = await issueVdc(
        buildVdcGrant({
          personaDid: PERSONA,
          agentDid: K_A,
          scope: vdcScopeFor({ memory: true, roomAdded: false }),
          now: ISSUED,
        }),
        signer
      )
      let grant = original
      if (role === 'grant' && mutate) {
        const defective = clone(original) as Credential
        mutate(defective)
        grant = await signer.sign(defective as unknown as UnsignedVdc)
      }
      // An acceptance of this very grant, running to the original window's end if the grant lost its validUntil.
      const unsigned = buildVdcAcceptance(grant, ISSUED + 60_000) as unknown as Credential
      unsigned.validUntil ??= original.validUntil
      if (role === 'acceptance' && mutate) mutate(unsigned)
      const acceptance = await signer.sign(unsigned as unknown as UnsignedVdc)
      return { grant, acceptance }
    }

    it('control: the same pair, undefected, is ok, names the persona, and has both proofs checked', async () => {
      const verify = jest.fn(fakeVerify)
      expect(await check(await pair(), K_A, verify, NOW)).toEqual({ ok: true, ownerDid: PERSONA })
      expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([PERSONA, K_A])
    })

    it.each(ROWS)('%s: refused before any proof', async (_name, role, mutate, reason) => {
      const verify = jest.fn(fakeVerify)
      expect(await check(await pair(role, mutate), K_A, verify, NOW)).toEqual({ ok: false, reason })
      expect(verify).not.toHaveBeenCalled()
    })
  })

  describe("the shared vectors' good pair with Keyring's real proof check, each defect not re-signed", () => {
    const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
      dids: { ownerPersona: string; agentDid: string }
      grant: Credential
      acceptance: Credential
    }
    const OWNER = vectors.dids.ownerPersona
    const AGENT = vectors.dids.agentDid
    /** Inside the vectors' pair window (grant from 2026-11-20T11:00Z, acceptance a minute later, until 11-27). */
    const NOW = Date.parse('2026-11-21T12:00:00Z')

    const resolver = {
      dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
    } as unknown as Agent
    const realVerify: VdcProofVerifier = (credential, controller) =>
      verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' })

    it("control: the vectors' good pair is ok, and names the owner persona", async () => {
      const verify = jest.fn(realVerify)
      const pair = { grant: vectors.grant, acceptance: vectors.acceptance }
      expect(await check(pair, AGENT, verify, NOW)).toEqual({ ok: true, ownerDid: OWNER })
      expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([OWNER, AGENT])
    })

    it.each(ROWS)('%s: refused for its shape, before any proof', async (_name, role, mutate, reason) => {
      const pair = { grant: clone(vectors.grant), acceptance: clone(vectors.acceptance) }
      mutate(pair[role])
      const verify = jest.fn(realVerify)
      expect(await check(pair, AGENT, verify, NOW)).toEqual({ ok: false, reason })
      expect(verify).not.toHaveBeenCalled()
    })
  })
})
