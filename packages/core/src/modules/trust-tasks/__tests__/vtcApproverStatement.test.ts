/**
 * The approver's statement and the answer that carries it: a real key signs, and the proof is checked as a community
 * checks it, from the did:key alone. The payloads are checked against upstream's own published schemas.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'
import { PAYLOAD_SCHEMA as RESPONSE_SCHEMA } from '@openvtc/trust-tasks/auth/step-up/approve-response/0.6/payload'
import { PAYLOAD_SCHEMA as ATTEST_SCHEMA } from '@openvtc/trust-tasks/auth/step-up/approver/attest/0.1/payload'
import Ajv2020 from 'ajv/dist/2020'

import { jcsCanonicalize, verifyDocumentProof } from '../documentProof'
import { signWithKey } from '../module/oobSignIn'
import {
  approvedAnswer,
  APPROVE_RESPONSE_TYPE,
  ATTEST_TYPE,
  DECLINED_REASON,
  declinedAnswer,
  signEnrolStatement,
  signStepUpStatement,
} from '../vtcApprover/approverStatement'
import { aboutOutgoing } from '../vtcApprover/outgoing'
import { checkShownStepUp, SHOWN_REQUEST_TYPE, type ShownStepUp } from '../vtcApprover/shownStepUp'
import { stepUpDigest } from '../vtcApprover/stepUpDigest'
import vector from './fixtures/vtcApproverPluginVector.json'

const NOW = Date.parse('2026-12-03T18:00:00.750Z')
const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const PERSONA = 'did:webvh:QmPersona:persona.example.com'

const secret = new Uint8Array(32).fill(7)
const didKeyOf = (key: Uint8Array, kind = 0xed) => {
  const prefixed = new Uint8Array(2 + 32)
  prefixed.set([kind, 0x01], 0)
  prefixed.set(ed25519.getPublicKey(key), 2)
  return `did:key:z${TypedArrayEncoder.toBase58(prefixed)}`
}
const APPROVER = didKeyOf(secret)
// The same key under the X25519 prefix: it would sign, but not as an Ed25519 did:key.
const otherKind = didKeyOf(secret, 0xec)
const approver = { did: APPROVER, sign: async (bytes: Uint8Array) => ed25519.sign(bytes, secret) }

const operation = { type: 'https://trusttasks.org/spec/acl/grant/0.1', payload: { role: 'admin' } }
const CHALLENGE = 'q3Vn7Zk2Xo9Rt1LwPb4HdA'
const BOUND_TO = stepUpDigest(operation.type, operation.payload, CHALLENGE)
const EXPIRES = Date.parse('2026-12-03T18:04:00Z')

/** A step-up that passed the checks: there is no other way to have one. */
const communitySecret = new Uint8Array(32).fill(4)
const checkedStepUp = (): Promise<ShownStepUp> =>
  checkShownStepUp(
    {
      request: signWithKey(
        {
          id: 'urn:uuid:0b0e7a52-5f0c-4c54-9a5c-5f7f1f6f2a10',
          type: SHOWN_REQUEST_TYPE,
          issuer: VTC,
          recipient: PERSONA,
          issuedAt: '2026-12-03T18:00:00Z',
          expiresAt: '2026-12-03T18:04:00Z',
          payload: {
            subject: PERSONA,
            challenge: CHALLENGE,
            boundTo: BOUND_TO,
            reason: 'grant admin',
            accepts: ['approverSigned'],
            approvers: [APPROVER],
          },
        },
        communitySecret,
        `${VTC}#auth`,
        'authentication'
      ),
      operation: JSON.parse(JSON.stringify(operation)),
    },
    {
      communityDid: VTC,
      communityDocument: {
        id: VTC,
        verificationMethod: [
          {
            id: `${VTC}#auth`,
            type: 'Multikey',
            controller: VTC,
            publicKeyMultibase: didKeyOf(communitySecret).slice('did:key:'.length),
          },
        ],
        authentication: [`${VTC}#auth`],
      },
      identities: [PERSONA],
      approverOf: () => APPROVER,
      receivedAt: NOW,
    }
  )
let shown: ShownStepUp
beforeAll(async () => {
  shown = await checkedStepUp()
})
const at = () => NOW

const ajv = new Ajv2020({ strict: false })
const conforms = (schema: unknown, payload: unknown) => ajv.compile(schema as object)(payload) as boolean

/** What a community resolves a did:key to: its one key, for the relationship asked. */
const didKeyAgent = (relationship: 'authentication' | 'assertionMethod') =>
  ({
    dids: {
      resolveDidDocument: async (did: string) => ({
        id: did,
        verificationMethod: [
          { id: `${did}#${did.slice(8)}`, type: 'Multikey', controller: did, publicKeyMultibase: did.slice(8) },
        ],
        [relationship]: [`${did}#${did.slice(8)}`],
      }),
    },
  }) as never

describe('signStepUpStatement', () => {
  test('says what it should, and conforms to the published schema', async () => {
    const statement = await signStepUpStatement(shown, approver, at)
    expect(statement).toMatchObject({
      type: ATTEST_TYPE,
      issuer: APPROVER,
      recipient: VTC,
      issuedAt: '2026-12-03T18:00:00Z',
      payload: { purpose: 'stepUp', subject: PERSONA, audience: VTC, challenge: CHALLENGE, boundTo: BOUND_TO },
      proof: { proofPurpose: 'authentication', cryptosuite: 'eddsa-jcs-2022' },
    })
    expect(conforms(ATTEST_SCHEMA, statement.payload)).toBe(true)
    // The control: the schema refuses what it should.
    expect(conforms(ATTEST_SCHEMA, { ...(statement.payload as object), purpose: 'other' })).toBe(false)
  })

  test('verifies for authentication, and for nothing else or after a change', async () => {
    const statement = await signStepUpStatement(shown, approver, at)
    const forAuthentication = { proofPurpose: 'authentication' as const }
    expect(await verifyDocumentProof(didKeyAgent('authentication'), statement, APPROVER, forAuthentication)).toBe(true)
    expect(
      await verifyDocumentProof(didKeyAgent('assertionMethod'), statement, APPROVER, {
        proofPurpose: 'assertionMethod',
      })
    ).toBe(false)
    const changed = { ...statement, payload: { ...(statement.payload as object), boundTo: 'zOther' } }
    expect(await verifyDocumentProof(didKeyAgent('authentication'), changed, APPROVER, forAuthentication)).toBe(false)
  })

  test("has the same form as the browser plugin's, whose proof verifies here too", async () => {
    // The same key made both.
    expect(vector.statement.issuer).toBe(APPROVER)
    const forAuthentication = { proofPurpose: 'authentication' as const }
    expect(
      await verifyDocumentProof(didKeyAgent('authentication'), vector.statement, APPROVER, forAuthentication)
    ).toBe(true)
    const statement = await signStepUpStatement(shown, approver, at)
    const names = (value: object) => Object.keys(value).sort()
    expect(names(statement)).toEqual(names(vector.statement))
    expect(names(statement.payload as object)).toEqual(names(vector.statement.payload))
    expect(names(statement.proof as object)).toEqual(names(vector.statement.proof))
    expect((statement.proof as { verificationMethod: string }).verificationMethod).toBe(
      vector.statement.proof.verificationMethod
    )
  })

  test('each one has a new id: the community takes each once', async () => {
    const [a, b] = await Promise.all([1, 2].map(() => signStepUpStatement(shown, approver, at)))
    expect(a.id).toMatch(/^urn:uuid:/)
    expect(a.id).not.toBe(b.id)
  })

  const refusedBeforePrompt = async (step: ShownStepUp, did: string, clock: () => number = at) => {
    const sign = jest.fn(approver.sign)
    const reason = await signStepUpStatement(step, { did, sign }, clock).then(
      () => 'signed',
      (error) => error.reason
    )
    expect(sign).not.toHaveBeenCalled()
    return reason
  }

  test('a step-up that did not come from the checks is refused before any prompt', async () => {
    expect(await refusedBeforePrompt({ ...shown }, APPROVER)).toBe('notChecked')
  })

  test('an approver other than the one checked is refused before any prompt', async () => {
    expect(await refusedBeforePrompt(shown, didKeyOf(new Uint8Array(32).fill(8)))).toBe('badApprover')
  })

  test('an expired request is refused before any prompt', async () => {
    expect(await refusedBeforePrompt(shown, APPROVER, () => EXPIRES)).toBe('expired')
  })

  test('a request that expires while the prompt is open is not signed for; one just inside is', async () => {
    const signedAt = async (after: number) => {
      const times = [NOW, after]
      return signStepUpStatement(shown, approver, () => times.shift() as number).then(
        () => 'signed',
        (error) => error.reason
      )
    }
    expect(await signedAt(EXPIRES - 1)).toBe('signed')
    expect(await signedAt(EXPIRES)).toBe('expired')
  })

  test.each([
    ['another key’s signature', async (bytes: Uint8Array) => ed25519.sign(bytes, new Uint8Array(32).fill(8))],
    ['a signature over something else', async () => ed25519.sign(new Uint8Array(64), secret)],
    ['not a signature', async () => new Uint8Array(3)],
  ])('a signature that is not the approver’s is never handed on: %s', async (_name, sign) => {
    await expect(signStepUpStatement(shown, { did: APPROVER, sign }, at)).rejects.toMatchObject({
      reason: 'badSignature',
    })
  })

  test('a cancelled prompt is passed on as it came', async () => {
    const cancelled = new Error('cancelled')
    const sign = async () => Promise.reject(cancelled)
    await expect(signStepUpStatement(shown, { did: APPROVER, sign }, at)).rejects.toBe(cancelled)
  })
})

describe('signEnrolStatement', () => {
  const enrolment = {
    subject: PERSONA,
    communityDid: VTC,
    challenge: CHALLENGE,
    enrollmentId: 'enr_1',
    expiresAt: EXPIRES,
  }

  test('is signed as an enrolment, bound to its id', async () => {
    const statement = await signEnrolStatement(enrolment, approver, at)
    expect(statement.payload).toEqual({
      purpose: 'enrol',
      subject: PERSONA,
      audience: VTC,
      challenge: CHALLENGE,
      boundTo: 'enr_1',
    })
    expect(conforms(ATTEST_SCHEMA, statement.payload)).toBe(true)
  })

  test.each([NaN, Infinity, -Infinity])(
    'an expiry that is not a time (%s) is refused before any prompt',
    async (expiresAt) => {
      const sign = jest.fn(approver.sign)
      await expect(signEnrolStatement({ ...enrolment, expiresAt }, { did: APPROVER, sign }, at)).rejects.toMatchObject({
        reason: 'badTerms',
      })
      expect(sign).not.toHaveBeenCalled()
    }
  )

  test('one that expired is not signed for, before the prompt or after it', async () => {
    const sign = jest.fn(approver.sign)
    const signedAt = (...times: number[]) =>
      signEnrolStatement(enrolment, { did: APPROVER, sign }, () => times.shift() as number).then(
        () => 'signed',
        (error) => error.reason
      )
    expect(await signedAt(EXPIRES)).toBe('expired')
    expect(sign).not.toHaveBeenCalled()
    expect(await signedAt(NOW, EXPIRES - 1)).toBe('signed')
    expect(await signedAt(NOW, EXPIRES)).toBe('expired')
  })

  test.each([
    ['a short challenge', { challenge: 'short' }],
    ['a long challenge', { challenge: 'x'.repeat(513) }],
    ['no id', { enrollmentId: '' }],
    ['a long id', { enrollmentId: 'x'.repeat(257) }],
    ['a subject that is not a DID', { subject: 'persona' }],
    ['a community that is not a DID', { communityDid: 'community' }],
  ])('bad terms are refused before any prompt: %s', async (_name, change) => {
    const sign = jest.fn(approver.sign)
    await expect(signEnrolStatement({ ...enrolment, ...change }, { did: APPROVER, sign }, at)).rejects.toMatchObject({
      reason: 'badTerms',
    })
    expect(sign).not.toHaveBeenCalled()
  })

  test.each([
    ['not a did:key', 'did:web:phone.example', PERSONA],
    ['a did:key of another kind of key', 'did:key:zDnaerDaTF5BXEavCrfRZEk316dpbLsfPDZ3WJ5hRTPFU2169', PERSONA],
    ['a key of the same size, named as another kind', otherKind, PERSONA],
    ['not decodable', 'did:key:z0OIl', PERSONA],
    ['the identity itself', APPROVER, APPROVER],
  ])('a bad approver is refused before any prompt: %s', async (_name, did, subject) => {
    const sign = jest.fn(approver.sign)
    await expect(signEnrolStatement({ ...enrolment, subject }, { did, sign }, at)).rejects.toMatchObject({
      reason: 'badApprover',
    })
    expect(sign).not.toHaveBeenCalled()
  })
})

describe('the answer', () => {
  test('a yes carries the statement exactly as signed, unsigned itself', async () => {
    const statement = await signStepUpStatement(shown, approver, at)
    const asSigned = jcsCanonicalize(statement)
    const answer = approvedAnswer(shown, statement, NOW)
    expect(answer).toMatchObject({
      type: APPROVE_RESPONSE_TYPE,
      issuer: PERSONA,
      recipient: VTC,
      issuedAt: '2026-12-03T18:00:00Z',
    })
    expect(answer).not.toHaveProperty('proof')
    const payload = answer.payload as { evidence: { statement: unknown } }
    expect(jcsCanonicalize(payload.evidence.statement)).toBe(asSigned)
    // 0.6's schema: 0.7 keeps the same members and the vendored package does not carry it yet.
    expect(conforms(RESPONSE_SCHEMA, answer.payload)).toBe(true)
    expect(conforms(RESPONSE_SCHEMA, { ...(answer.payload as object), decision: 'maybe' })).toBe(false)
  })

  test('a no carries no statement, and says why', () => {
    const answer = declinedAnswer(shown, NOW)
    expect(answer.payload).toEqual({
      subject: PERSONA,
      challenge: shown.challenge,
      decision: 'denied',
      deniedReason: DECLINED_REASON,
      evidence: { kind: 'didSigned' },
    })
    expect(conforms(RESPONSE_SCHEMA, answer.payload)).toBe(true)
  })

  test('a step-up that did not come from the checks is not answered', () => {
    expect(() => declinedAnswer({ ...shown }, NOW)).toThrow('notChecked')
  })

  test('a yes takes only the statement signed for this very step-up', async () => {
    const statement = await signStepUpStatement(shown, approver, at)
    const again = await checkedStepUp()
    const enrolment = await signEnrolStatement(
      { subject: PERSONA, communityDid: VTC, challenge: CHALLENGE, enrollmentId: 'enr_1', expiresAt: EXPIRES },
      approver,
      at
    )
    expect(() => approvedAnswer(shown, {}, NOW)).toThrow('otherStatement')
    expect(() => approvedAnswer(shown, { ...statement }, NOW)).toThrow('otherStatement')
    expect(() => approvedAnswer(shown, enrolment, NOW)).toThrow('otherStatement')
    expect(() => approvedAnswer(again, statement, NOW)).toThrow('otherStatement')
    expect(() => approvedAnswer(shown, statement, NOW)).not.toThrow()
    // Once.
    expect(() => approvedAnswer(shown, statement, NOW)).toThrow('otherStatement')
  })

  test('a statement, and an answer, cannot be changed', async () => {
    const statement = await signStepUpStatement(shown, approver, at)
    const answer = approvedAnswer(shown, statement, NOW)
    expect(Object.isFrozen(statement.payload)).toBe(true)
    expect(Object.isFrozen(answer.payload)).toBe(true)
  })

  test('what an answer is for is kept beside it', async () => {
    const about = { communityDid: VTC, identityDid: PERSONA, expiresAt: EXPIRES }
    expect(aboutOutgoing(declinedAnswer(shown, NOW))).toMatchObject(about)
    const yes = approvedAnswer(shown, await signStepUpStatement(shown, approver, at), NOW)
    expect(aboutOutgoing(yes)).toMatchObject({ ...about, approver: { did: APPROVER, use: 'stepUp' } })
    expect(aboutOutgoing({ ...declinedAnswer(shown, NOW) })).toBeUndefined()
  })

  test('has every member the person’s agent needs before it signs', () => {
    for (const member of ['id', 'type', 'issuer', 'recipient', 'issuedAt', 'payload']) {
      expect(declinedAnswer(shown, NOW)).toHaveProperty(member)
    }
  })
})
