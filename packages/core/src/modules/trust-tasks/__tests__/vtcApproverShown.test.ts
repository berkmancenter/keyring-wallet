/**
 * Community step-ups: the digest against upstream's fixed values, and every check on a shown step-up. The community
 * signs with a real Ed25519 key, so each check runs on a real proof.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { signWithKey } from '../module/oobSignIn'
import { stepUpDigest } from '../vtcApprover/stepUpDigest'
import {
  checkShownStepUp,
  isCheckedStepUp,
  MAX_CLOCK_DIFFERENCE_MS,
  SHOWN_REQUEST_TYPE,
  type ShownStepUpExpectations,
} from '../vtcApprover/shownStepUp'

// Made by running the browser plugin's own code (vta-browser-plugin de43213, `domain-digest.ts` and
// `approver-attest.ts`) with a fixed key, time and id.
import vector from './fixtures/vtcApproverPluginVector.json'

const GRANT = 'https://trusttasks.org/spec/acl/grant/0.1'

describe('stepUpDigest', () => {
  // vti-common/src/task_consent/mod.rs `digest_matches_its_pinned_vectors`, VTI 97fda9813.
  const payload = { role: 'admin', did: 'did:key:z6MkA' }

  test("equals upstream's fixed values", () => {
    expect(stepUpDigest(GRANT, payload)).toBe('zQmcC7Puan5QbvK5HZ5HWSzrfr7m9pLk8ajR6JRfvB2BG7k')
    expect(stepUpDigest(GRANT, payload, 'chal')).toBe('zQmc1qnh2HJTpPzHCsPV81Dred9WPgqRKBooU7WYZdGqJEi')
  })

  test('the order of members does not matter; the type, the payload and the challenge do', () => {
    const same = stepUpDigest(GRANT, payload, 'chal')
    expect(stepUpDigest(GRANT, { did: 'did:key:z6MkA', role: 'admin' }, 'chal')).toBe(same)
    expect(stepUpDigest(`${GRANT}1`, payload, 'chal')).not.toBe(same)
    expect(stepUpDigest(GRANT, { ...payload, role: 'member' }, 'chal')).not.toBe(same)
    expect(stepUpDigest(GRANT, payload, 'chal2')).not.toBe(same)
  })

  test("equals the browser plugin's value for a fuller operation", () => {
    expect(stepUpDigest(vector.operation.type, vector.operation.payload, vector.challenge)).toBe(vector.boundTo)
  })

  test('lengths are counted in bytes', () => {
    // Worked out apart from this code, from the written rule (node:crypto, UTF-8 byte lengths).
    expect(stepUpDigest(GRANT, { label: 'é' }, 'chal')).toBe('zQmPG4fjWZevApEfH73LYjknQXrh7AbgHLJeLWtag8sZj6z')
  })
})

const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const PERSONA = 'did:webvh:QmPersona:persona.example.com'
const APPROVER = 'did:key:z6MkApprover'
const CHALLENGE = 'q3Vn7Zk2Xo9Rt1LwPb4HdA'
const NOW = Date.parse('2026-12-03T18:00:00Z')
const at = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z')

const multikey = (publicKey: Uint8Array) => {
  const prefixed = new Uint8Array(2 + publicKey.length)
  prefixed.set([0xed, 0x01], 0)
  prefixed.set(publicKey, 2)
  return `z${TypedArrayEncoder.toBase58(prefixed)}`
}

const authSecret = new Uint8Array(32).fill(4)
const assertSecret = new Uint8Array(32).fill(3)
const method = (name: string, secret: Uint8Array) => ({
  id: `${VTC}#${name}`,
  type: 'Multikey',
  controller: VTC,
  publicKeyMultibase: multikey(ed25519.getPublicKey(secret)),
})
const communityDocument = {
  id: VTC,
  verificationMethod: [method('auth', authSecret), method('assert', assertSecret)],
  authentication: [`${VTC}#auth`],
  assertionMethod: [`${VTC}#assert`],
}

const operation = { type: GRANT, payload: { role: 'admin', did: 'did:key:z6MkA' } as Record<string, unknown> }

type Changes = {
  request?: Record<string, unknown>
  payload?: Record<string, unknown>
  operation?: unknown
  sign?: (document: Record<string, unknown>) => Record<string, unknown>
}

const signAsCommunity = (document: Record<string, unknown>) =>
  signWithKey(document, authSecret, `${VTC}#auth`, 'authentication')

function reply(changes: Changes = {}) {
  const document = {
    id: 'urn:uuid:0b0e7a52-5f0c-4c54-9a5c-5f7f1f6f2a10',
    type: SHOWN_REQUEST_TYPE,
    issuer: VTC,
    recipient: PERSONA,
    issuedAt: at(NOW),
    expiresAt: at(NOW + 240_000),
    payload: {
      subject: PERSONA,
      challenge: CHALLENGE,
      boundTo: stepUpDigest(operation.type, operation.payload, CHALLENGE),
      reason: 'grant admin',
      accepts: ['approverSigned'],
      approvers: ['did:key:z6MkOther', APPROVER],
      ...changes.payload,
    },
    ...changes.request,
  }
  return { request: (changes.sign ?? signAsCommunity)(document), operation: changes.operation ?? operation }
}

const expected = (changes: Partial<ShownStepUpExpectations> = {}): ShownStepUpExpectations => ({
  communityDid: VTC,
  communityDocument,
  identities: [PERSONA],
  approverOf: (identity) => (identity === PERSONA ? APPROVER : undefined),
  receivedAt: NOW,
  ...changes,
})

const refused = async (shown: unknown, want = expected()) =>
  checkShownStepUp(shown, want).then(
    () => 'accepted',
    (error) => error.reason ?? error
  )

describe('checkShownStepUp', () => {
  test('a good step-up is accepted, with what the person reads and what the answer copies', async () => {
    expect(await checkShownStepUp(reply(), expected())).toEqual({
      communityDid: VTC,
      subject: PERSONA,
      approverDid: APPROVER,
      challenge: CHALLENGE,
      boundTo: stepUpDigest(operation.type, operation.payload, CHALLENGE),
      reason: 'grant admin',
      operation,
      expiresAt: NOW + 240_000,
    })
  })

  test.each([
    ['nothing', undefined],
    ['no request', { operation }],
    ['no operation', { request: reply().request }],
    [
      'another document type',
      reply({ request: { type: 'https://trusttasks.org/spec/auth/step-up/approve-request/0.4' } }),
    ],
    ['a short challenge', reply({ payload: { challenge: 'short' } })],
    ['no reason', reply({ payload: { reason: undefined } })],
    ['addressed to somebody other than its subject', reply({ request: { recipient: 'did:web:else.example' } })],
    ['no issuedAt', reply({ request: { issuedAt: undefined } })],
    ['an issuedAt that is not a date', reply({ request: { issuedAt: 'now' } })],
    ['an issuedAt in another form', reply({ request: { issuedAt: 'Thu, 03 Dec 2026 18:00:00 GMT' } })],
    ['no expiry', reply({ request: { expiresAt: undefined } })],
    ['an operation whose payload is not an object', reply({ operation: { type: GRANT, payload: 'x' } })],
  ])('malformed: %s', async (_name, shown) => {
    expect(await refused(shown)).toBe('malformed')
  })

  test.each([
    ['unsigned', reply({ sign: (d) => d })],
    ['another issuer', reply({ request: { issuer: 'did:web:else.example' } })],
    [
      'a key the community never authorised for this',
      reply({ sign: (d) => signWithKey(d, assertSecret, `${VTC}#assert`, 'authentication') }),
    ],
    [
      'a proof made for another purpose',
      reply({ sign: (d) => signWithKey(d, authSecret, `${VTC}#auth`, 'assertionMethod') }),
    ],
    [
      'somebody else’s key under the community’s name',
      reply({ sign: (d) => signWithKey(d, new Uint8Array(32).fill(9), `${VTC}#auth`, 'authentication') }),
    ],
    ['changed after it was signed', reply({ sign: (d) => ({ ...signAsCommunity(d), expiresAt: at(NOW + 241_000) }) })],
  ])('not from the community: %s', async (_name, shown) => {
    expect(await refused(shown)).toBe('notFromCommunity')
  })

  test('a DID document that is not the community’s own vouches for nothing', async () => {
    const want = expected({ communityDocument: { ...communityDocument, id: 'did:web:else.example' } })
    expect(await refused(reply(), want)).toBe('notFromCommunity')
  })

  test('an identity this phone does not have there', async () => {
    expect(await refused(reply(), expected({ identities: ['did:web:mine.example'] }))).toBe('otherIdentity')
  })

  test('a clock too far either way stops it; one just inside does not', async () => {
    for (const way of [1, -1]) {
      const inside = expected({ receivedAt: NOW + way * MAX_CLOCK_DIFFERENCE_MS })
      const outside = expected({ receivedAt: NOW + way * (MAX_CLOCK_DIFFERENCE_MS + 1) })
      expect(await refused(reply(), inside)).toBe('accepted')
      expect(await refused(reply(), outside)).toBe('clock')
    }
  })

  test('a clock five minutes fast is said to be the clock, not an expired request', async () => {
    expect(await refused(reply(), expected({ receivedAt: NOW + 300_000 }))).toBe('clock')
  })

  test('expired', async () => {
    const shown = reply({ request: { expiresAt: at(NOW + 10_000) } })
    expect(await refused(shown, expected({ receivedAt: NOW + 9_999 }))).toBe('accepted')
    expect(await refused(shown, expected({ receivedAt: NOW + 10_000 }))).toBe('expired')
  })

  test.each([
    ['for a session', { sessionId: 'sess-1' }],
    ['bound to nothing', { boundTo: undefined }],
  ])('not one operation: %s', async (_name, payload) => {
    expect(await refused(reply({ payload }))).toBe('notOneOperation')
  })

  test.each([
    ['another kind only', ['webauthn']],
    ['not a list', 'approverSigned'],
  ])('an approver’s signature is not accepted: %s', async (_name, accepts) => {
    expect(await refused(reply({ payload: { accepts } }))).toBe('approverNotAccepted')
  })

  test('this phone’s approver is missing, not on the list, or the identity itself', async () => {
    expect(await refused(reply(), expected({ approverOf: () => undefined }))).toBe('approverNotListed')
    expect(await refused(reply({ payload: { approvers: ['did:key:z6MkOther'] } }))).toBe('approverNotListed')
    expect(await refused(reply({ payload: { approvers: undefined } }))).toBe('approverNotListed')
    const itself = reply({ payload: { approvers: [PERSONA] } })
    expect(await refused(itself, expected({ approverOf: () => PERSONA }))).toBe('approverNotListed')
  })

  test.each([
    ['another payload', { type: GRANT, payload: { role: 'member', did: 'did:key:z6MkA' } }],
    ['another type', { type: `${GRANT}1`, payload: operation.payload }],
    ['one member more', { type: GRANT, payload: { ...operation.payload, scope: 'all' } }],
  ])('the operation shown is not the one bound: %s', async (_name, shownOperation) => {
    expect(await refused(reply({ operation: shownOperation }))).toBe('bindingMismatch')
  })

  // As JSON text, read the way the phone reads a reply.
  const withNumber = (text: string) => {
    const payload = JSON.parse(`{"list":[{"n":[${text}]}]}`)
    let boundTo = 'zAny'
    try {
      boundTo = stepUpDigest(GRANT, payload, CHALLENGE)
    } catch {
      // No canonical form: the check on the numbers comes first.
    }
    return reply({ operation: { type: GRANT, payload }, payload: { boundTo } })
  }

  test.each(['0', '1.5', '-1.5', '9007199254740991', '-9007199254740991'])(
    'a number in the safe integer range is accepted: %s',
    async (text) => {
      expect(await refused(withNumber(text))).toBe('accepted')
    }
  )

  test.each(['9007199254740992', '9007199254740993', '-9007199254740992', '-9007199254740993', '1e400', '-1e400'])(
    'a number outside the safe integer range is refused: %s',
    async (text) => {
      expect(await refused(withNumber(text))).toBe('numberNotExact')
    }
  )

  test('what comes back is marked as checked and cannot be changed; a copy is not marked', async () => {
    const step = await checkShownStepUp(reply({ operation: JSON.parse(JSON.stringify(operation)) }), expected())
    expect(isCheckedStepUp(step)).toBe(true)
    expect(isCheckedStepUp({ ...step })).toBe(false)
    expect(Object.isFrozen(step)).toBe(true)
    expect(Object.isFrozen(step.operation.payload)).toBe(true)
  })

  test('the reason is counted in characters', async () => {
    expect(await refused(reply({ payload: { reason: '😀'.repeat(500) } }))).toBe('accepted')
    expect(await refused(reply({ payload: { reason: '😀'.repeat(501) } }))).toBe('malformed')
  })

  test.each(['toJSON', '__proto__'])('an operation with a member named %s is refused', async (name) => {
    const payload = JSON.parse(`{"list":[{"${name}":1}]}`)
    expect(await refused(reply({ operation: { type: GRANT, payload } }))).toBe('malformed')
  })

  test('an operation nested too deep to read is refused, not a crash', async () => {
    let deep: Record<string, unknown> = {}
    for (let i = 0; i < 200_000; i++) deep = { deep }
    expect(await refused(reply({ operation: { type: GRANT, payload: deep } }))).toBe('malformed')
  })
})
