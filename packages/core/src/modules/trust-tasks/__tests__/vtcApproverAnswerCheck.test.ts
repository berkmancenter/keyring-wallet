/**
 * Checking the community's reply (vtcApprover/answerCheck). "Approved" only for a reply the community signed, to the
 * document this phone sent, saying it recorded the approval for the operation the person saw. Every other reply may
 * have gone through. Replies here are signed with real Ed25519 keys, as the community signs them.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { signWithKey } from '../module/oobSignIn'
import { checkAnswer, type SentAnswer } from '../vtcApprover/answerCheck'
import { APPROVE_RESPONSE_TYPE } from '../vtcApprover/approverStatement'
import { CommunityReader } from '../vtcApprover/communityPost'
import { checkShownStepUp, SHOWN_REQUEST_TYPE, type ShownStepUp } from '../vtcApprover/shownStepUp'
import { stepUpDigest } from '../vtcApprover/stepUpDigest'

const NOW = Date.parse('2026-12-03T18:00:00.750Z')
const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const PERSONA = 'did:webvh:QmPersona:persona.example.com'
const SENT_ID = 'urn:uuid:5b1d6f3e-2c4a-4e8b-9f10-1a2b3c4d5e6f'

const didKeyOf = (key: Uint8Array) => {
  const prefixed = new Uint8Array(34)
  prefixed.set([0xed, 0x01], 0)
  prefixed.set(ed25519.getPublicKey(key), 2)
  return `did:key:z${TypedArrayEncoder.toBase58(prefixed)}`
}
const communitySecret = new Uint8Array(32).fill(4)
const otherSecret = new Uint8Array(32).fill(9)
const APPROVER = didKeyOf(new Uint8Array(32).fill(7))

const operation = { type: 'https://trusttasks.org/spec/acl/grant/0.1', payload: { role: 'admin' } }
const CHALLENGE = 'q3Vn7Zk2Xo9Rt1LwPb4HdA'
const BOUND_TO = stepUpDigest(operation.type, operation.payload, CHALLENGE)

const communityDocument = {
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
}

/** A reader whose resolver answers the community's document, or fails. */
const reader = (document: unknown = communityDocument) =>
  new CommunityReader({
    dids: {
      resolve: async () => {
        if (document instanceof Error) throw document
        return { didDocument: { toJSON: () => document } }
      },
    },
  } as never)

let shown: ShownStepUp
beforeAll(async () => {
  shown = await checkShownStepUp(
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
      communityDocument,
      identities: [PERSONA],
      approverOf: () => APPROVER,
      receivedAt: NOW,
    }
  )
})

const approved: SentAnswer = { decision: 'approved', id: SENT_ID }
const declined: SentAnswer = { decision: 'declined', id: SENT_ID }

type Doc = Record<string, unknown>
/** The community's reply to the sent document, signed as the community signs it, with any part changed. */
const reply = (
  payload: Doc,
  changes: Doc = {},
  {
    key = communitySecret,
    method = `${VTC}#auth`,
    purpose = 'authentication',
  }: { key?: Uint8Array; method?: string; purpose?: 'authentication' | 'assertionMethod' } = {}
) =>
  signWithKey(
    {
      id: 'urn:uuid:7f6e5d4c-3b2a-4190-8f7e-6d5c4b3a2910',
      type: `${APPROVE_RESPONSE_TYPE}#response`,
      issuer: VTC,
      recipient: PERSONA,
      issuedAt: '2026-12-03T18:00:01Z',
      threadId: SENT_ID,
      payload,
      ...changes,
    },
    key,
    method,
    purpose
  )
const recorded = (changes: Doc = {}, signing: Parameters<typeof reply>[2] = {}) =>
  reply({ status: 'recorded', boundTo: BOUND_TO }, changes, signing)
const kindOf = async (answer: unknown, sent = approved, communities = reader()) =>
  (await checkAnswer(answer, shown, sent, communities)).kind

describe('approved', () => {
  test('a signed "recorded" for this operation, in reply to the approval sent', async () => {
    expect(await kindOf(recorded())).toBe('approved')
  })

  test('the reply may carry our own thread, when we sent one', async () => {
    const threaded: SentAnswer = { ...approved, threadId: 'urn:uuid:thread' }
    expect(await kindOf(recorded({ threadId: 'urn:uuid:thread' }), threaded)).toBe('approved')
    expect(await kindOf(recorded(), threaded)).toBe('mayHaveGone')
  })
})

describe('may have gone through, never approved', () => {
  test.each([
    ['another operation', () => recorded({ payload: { status: 'recorded', boundTo: 'zOther' } })],
    ['no operation named', () => recorded({ payload: { status: 'recorded' } })],
    ['a reply to another document', () => recorded({ threadId: 'urn:uuid:another' })],
    ['a reply with no thread', () => recorded({ threadId: null })],
    ['a reply from someone else', () => recorded({ issuer: 'did:webvh:QmOther:other.example' })],
    ['a reply to another identity', () => recorded({ recipient: 'did:webvh:QmElse:else.example' })],
    ['a reply of another type', () => recorded({ type: `${APPROVE_RESPONSE_TYPE}` })],
    ['a status Keyring does not know', () => reply({ status: 'elevated', boundTo: BOUND_TO })],
    ['no payload', () => recorded({ payload: null })],
    ['signed by another key', () => recorded({}, { key: otherSecret })],
    ['signed for another purpose', () => recorded({}, { purpose: 'assertionMethod' })],
    ['signed with a key the community does not list', () => recorded({}, { method: `${VTC}#other` })],
  ])('%s', async (_name, make) => {
    expect(await kindOf(make())).toBe('mayHaveGone')
  })

  test('a reply changed after it was signed', async () => {
    const changed = { ...recorded(), payload: { status: 'recorded', boundTo: BOUND_TO, extra: 1 } }
    expect(await kindOf(changed)).toBe('mayHaveGone')
  })

  test('an unsigned reply', async () => {
    const unsigned: Doc = { ...recorded() }
    delete unsigned.proof
    expect(await kindOf(unsigned)).toBe('mayHaveGone')
  })

  test.each([
    ['nothing', undefined],
    ['text', 'recorded'],
    ['a list', [recorded()]],
  ])('%s', async (_name, answer) => {
    expect(await kindOf(answer)).toBe('mayHaveGone')
  })

  test('"recorded" after a decline', async () => {
    expect(await kindOf(recorded(), declined)).toBe('mayHaveGone')
  })

  test('when the community’s document can’t be read, or is another’s', async () => {
    expect(await kindOf(recorded(), approved, reader(new Error('offline')))).toBe('mayHaveGone')
    expect(await kindOf(recorded(), approved, reader({ ...communityDocument, id: 'did:webvh:QmX:x.example' }))).toBe(
      'mayHaveGone'
    )
  })
})

describe('declined, and not accepted', () => {
  test('a signed "rejected" after a decline: the decline was taken', async () => {
    expect(await kindOf(reply({ status: 'rejected', reason: 'Declined on this phone' }), declined)).toBe('declined')
  })

  test('a signed "rejected" after an approval: not accepted, with their reason', async () => {
    const checked = await checkAnswer(
      reply({ status: 'rejected', reason: 'quorum not met' }),
      shown,
      approved,
      reader()
    )
    expect(checked).toEqual({ kind: 'notAccepted', theirWords: 'quorum not met' })
  })

  test('a signed error: not accepted, with its message, whichever answer was sent', async () => {
    const error = reply(
      { code: 'challengeExpired', message: 'the step-up this challenge belonged to has expired' },
      { type: 'https://trusttasks.org/spec/trust-task-error/0.1' }
    )
    for (const sent of [approved, declined]) {
      expect(await checkAnswer(error, shown, sent, reader())).toEqual({
        kind: 'notAccepted',
        theirWords: 'the step-up this challenge belonged to has expired',
      })
    }
  })

  test('an error signed by someone else may have gone through', async () => {
    const error = reply(
      { code: 'challengeExpired', message: 'expired' },
      { type: 'https://trusttasks.org/spec/trust-task-error/0.1' },
      { key: otherSecret }
    )
    expect(await kindOf(error)).toBe('mayHaveGone')
  })
})
