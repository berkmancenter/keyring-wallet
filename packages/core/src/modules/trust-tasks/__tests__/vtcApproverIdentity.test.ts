/**
 * Signing as the identity, against a faked agent that signs with a real Ed25519 key. Every way a wrong answer can come
 * back is refused, and the sign-in code's own check says the same of the same answers.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { DeviceEventEmitter, Platform } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'
import { newThrowawayKey, SignInError, signWithKey, type SignInDidDocument } from '../module/oobSignIn'
import { ensureSignInVaultEntry, identifyAndProve, signInAgentDeps } from '../module/oobSignInAgent'
import { vtaAgent } from '../module/vtaAgent'
import { VtiRefusal } from '../module/vtiAgent'
import { DeviceActionRefused } from '../module/vtaOwner'
import {
  identitySignErrorFrom,
  proofPurposeFor,
  signAsIdentity,
  withIdentityAgent,
} from '../vtcApprover/identitySignature'
import { ApproverKeys } from '../vtcApprover/approverKey'
import { APPROVE_RESPONSE_TYPE, signEnrolStatement } from '../vtcApprover/approverStatement'
import { ENROL_TYPE, listRequest, redeemFinishRequest, redeemStartRequest } from '../vtcApprover/enrolRequest'
import { NotAllowed } from '../vtcApprover/gate'
import { VTA_UNLINK_BEGUN_EVENT, VTA_UNLINK_OVER_EVENT, VTA_UNLINKING_EVENT } from '../module/unlinkEvent'
import { acceptTicket, isHeld, noteAccepted, refreshHolds } from '../vtcApprover/holds'
import { aboutOutgoing, outgoing } from '../vtcApprover/outgoing'
import { aboutSigned } from '../vtcApprover/signedDocument'
import { isVtcApproverEnabled, setVtcApproverEnabled, VTC_APPROVER_REMOTE_OFF } from '../vtcApprover/vtcApproverFlag'

jest.mock('react-native-keychain', () => ({
  ACCESS_CONTROL: {},
  ACCESSIBLE: {},
  STORAGE_TYPE: {},
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}))
jest.mock('../module/vtaAgent', () => ({
  vtaAgent: { withAgentSession: jest.fn(), getState: jest.fn(), hasAgent: jest.fn() },
}))
jest.mock('../module/oobSignInAgent', () => ({
  ...jest.requireActual('../module/oobSignInAgent'),
  ensureSignInVaultEntry: jest.fn(),
  signInAgentDeps: jest.fn(() => ({ vta: { signTrustTask: jest.fn() }, resolveDid: jest.fn() })),
}))

const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const PERSONA = 'did:webvh:QmPersona:persona.example.com'
const VTA = 'did:web:vta.example'
const LINKED = [{ vtaDid: VTA }]

/** Every agent is held until the stored links are read once and it has let this phone in: these have. */
beforeAll(async () => {
  expect(await refreshHolds(async () => LINKED, { endForAgent: jest.fn() })).toBe(true)
  for (const { vtaDid } of LINKED) expect(noteAccepted(acceptTicket(vtaDid))).toEqual(expect.any(Function))
})
const persona = { did: PERSONA, entryId: 'vault_1', communityDid: VTC, vtaDid: VTA }
const realConstants = Platform.constants
const setPhone = (os = 'ios', interfaceIdiom = 'phone') => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os })
  Object.defineProperty(Platform, 'constants', {
    configurable: true,
    get: () => ({ ...realConstants, interfaceIdiom }),
  })
}
const keys = new ApproverKeys({
  list: async () => [],
  dids: async () => [],
  put: async () => undefined,
  remove: async () => undefined,
})
const assertUsable = jest.spyOn(keys, 'assertUsable')
const secret = new Uint8Array(32).fill(5)
const other = new Uint8Array(32).fill(6)

const multikey = (key: Uint8Array) => {
  const prefixed = new Uint8Array(34)
  prefixed.set([0xed, 0x01], 0)
  prefixed.set(ed25519.getPublicKey(key), 2)
  return `z${TypedArrayEncoder.toBase58(prefixed)}`
}
const identityDocument = (assertion = true): SignInDidDocument => ({
  id: PERSONA,
  verificationMethod: [
    { id: `${PERSONA}#key-0`, type: 'Multikey', controller: PERSONA, publicKeyMultibase: multikey(secret) },
  ],
  authentication: [`${PERSONA}#key-0`],
  assertionMethod: assertion ? [`${PERSONA}#key-0`] : [],
})

const PLACE = { communityDid: VTC, identityDid: PERSONA }
const document = (type = APPROVE_RESPONSE_TYPE) => ({
  id: 'urn:uuid:0b0e7a52-5f0c-4c54-9a5c-5f7f1f6f2a10',
  type,
  issuer: PERSONA,
  recipient: VTC,
  issuedAt: '2026-12-03T18:00:00Z',
  payload: { subject: PERSONA, decision: 'approved' },
})
const REDEEM = ENROL_TYPE.redeemStart

/** As the builders mark their own. */
const unsigned = (type = APPROVE_RESPONSE_TYPE) => outgoing(document(type), { ...PLACE, expiresAt: 5 })

type Doc = Record<string, unknown>
const sign = (document: Doc, purpose: 'assertionMethod' | 'authentication', key = secret) =>
  signWithKey(document, key, `${PERSONA}#key-0`, purpose)
const signerThat = (
  answer: (document: Doc) => unknown,
  document: () => Promise<SignInDidDocument> = async () => identityDocument()
) => ({
  vta: {
    signTrustTask: jest.fn(async ({ unsignedEnvelope }: { unsignedEnvelope: Doc }) => answer(unsignedEnvelope) as Doc),
  },
  resolveDid: jest.fn(document),
  keys,
  clock: () => 0,
})
const reasonOf = (result: Promise<unknown>) =>
  result.then(
    () => 'signed',
    (error) => error.reason ?? error
  )

describe('the purpose', () => {
  test('only the answer is an approval', () => {
    expect(proofPurposeFor(APPROVE_RESPONSE_TYPE)).toBe('assertionMethod')
    expect(proofPurposeFor(REDEEM)).toBe('authentication')
    expect(proofPurposeFor(`${APPROVE_RESPONSE_TYPE}#response`)).toBe('authentication')
  })
})

beforeEach(() => {
  jest.clearAllMocks()
  assertUsable.mockResolvedValue(undefined)
  ;(vtaAgent.hasAgent as jest.Mock).mockReturnValue(true)
  setPhone()
  setVtcApproverEnabled(true)
  ;(vtaAgent.getState as jest.Mock).mockReturnValue({ link: { kind: 'linked', vtaDid: 'did:web:vta.example' } })
})
afterEach(() => setVtcApproverEnabled(false))

describe('signAsIdentity', () => {
  test.each([
    ['the answer, for assertionMethod', APPROVE_RESPONSE_TYPE, 'assertionMethod'],
    ['anything else, for authentication', REDEEM, 'authentication'],
  ] as const)('a properly signed document may be sent: %s', async (_name, type, purpose) => {
    const signer = signerThat((document) => sign(document, purpose))
    const signed = await signAsIdentity(signer, persona, unsigned(type))
    expect(aboutSigned(signed)).toMatchObject({ ...PLACE, expiresAt: 5, vtaDid: VTA })
    expect(signed).toMatchObject({ ...document(type), proof: { proofPurpose: purpose } })
    expect(signer.vta.signTrustTask).toHaveBeenCalledWith({ entryId: 'vault_1', unsignedEnvelope: document(type) })
  })

  test('the same document in another order is the same document', async () => {
    const reordered = (document: Doc) => Object.fromEntries(Object.entries(sign(document, 'assertionMethod')).reverse())
    expect(aboutSigned(await signAsIdentity(signerThat(reordered), persona, unsigned()))).toBeDefined()
  })

  const WRONG: [string, (document: Doc) => unknown][] = [
    ['unsigned', (d) => d],
    ['nothing', () => undefined],
    ['two proofs', (d) => ({ ...d, proof: [sign(d, 'assertionMethod').proof, sign(d, 'assertionMethod').proof] })],
    ['a key not named in full', (d) => signWithKey(d, secret, '#key-0', 'assertionMethod')],
    ['a list', () => []],
    ['another key', (d) => sign(d, 'assertionMethod', other)],
    ['a member changed, and signed', (d) => sign({ ...d, recipient: 'did:web:else.example' }, 'assertionMethod')],
    ['a member added, and signed', (d) => sign({ ...d, extra: 1 }, 'assertionMethod')],
    ['a member removed, and signed', ({ recipient: _recipient, ...d }) => sign(d, 'assertionMethod')],
    ['changed after it was signed', (d) => ({ ...sign(d, 'assertionMethod'), id: 'urn:uuid:other' })],
    [
      'the document it was handed changed under it',
      (d) => sign(Object.assign(d, { recipient: 'did:web:else.example' }), 'assertionMethod'),
    ],
  ]
  test.each(WRONG)('what comes back wrong is not sent: %s', async (_name, answer) => {
    expect(await reasonOf(signAsIdentity(signerThat(answer), persona, unsigned()))).toBe('notSignedAsAsked')
  })

  test('an agent that signs approvals for the wrong purpose needs an update', async () => {
    const signer = signerThat((document) => sign(document, 'authentication'))
    expect(await reasonOf(signAsIdentity(signer, persona, unsigned()))).toBe('agentNeedsUpdate')
  })

  test('another document signed as an approval is not accepted', async () => {
    const signer = signerThat((document) => sign(document, 'assertionMethod'))
    expect(await reasonOf(signAsIdentity(signer, persona, unsigned(REDEEM)))).toBe('notSignedAsAsked')
  })

  test('a key the identity does not list for approvals is not accepted', async () => {
    const signer = signerThat(
      (document) => sign(document, 'assertionMethod'),
      async () => identityDocument(false)
    )
    expect(await reasonOf(signAsIdentity(signer, persona, unsigned()))).toBe('notSignedAsAsked')
  })

  const notAsked = async (value: unknown, who = persona) => {
    const signer = signerThat((d) => sign(d, 'assertionMethod'))
    const reason = await reasonOf(signAsIdentity(signer, who, value as never))
    expect(signer.vta.signTrustTask).not.toHaveBeenCalled()
    return reason
  }

  test.each([
    ['made by hand', () => document()],
    ['a copy of one', () => ({ ...unsigned() })],
    ['for another identity', () => outgoing(document(), { ...PLACE, identityDid: 'did:web:else.example' })],
    ['for another community', () => outgoing(document(), { ...PLACE, communityDid: 'did:web:else.example' })],
    ['issued as another', () => outgoing({ ...document(), issuer: 'did:web:else.example' }, PLACE)],
    ['addressed to another', () => outgoing({ ...document(), recipient: 'did:web:else.example' }, PLACE)],
    ['no identity’s', () => outgoing(document(), { communityDid: VTC })],
  ])('a document that is not this flow’s own is not put to the agent: %s', async (_name, make) => {
    expect(await notAsked(make())).toBe('notThisIdentity')
  })

  test('nor is one for another persona’s identity or community', async () => {
    expect(await notAsked(unsigned(), { ...persona, did: 'did:web:else.example' })).toBe('notThisIdentity')
    expect(await notAsked(unsigned(), { ...persona, communityDid: 'did:web:else.example' })).toBe('notThisIdentity')
  })

  test('nor anything while it is switched off, expired, or its agent is leaving', async () => {
    setVtcApproverEnabled(false)
    expect(await notAsked(unsigned())).toBe('off')
    setVtcApproverEnabled(true)
    expect(await notAsked(outgoing(document(), { ...PLACE, expiresAt: 0 }))).toBe('expired')
    ;(vtaAgent.getState as jest.Mock).mockReturnValue({ link: { kind: 'linked', vtaDid: VTA }, unlinking: true })
    expect(await notAsked(unsigned())).toBe('agentLeaving')
  })

  test('nor anything on another phone, made before a lock, or for an agent that is gone', async () => {
    setPhone('ios', 'pad')
    expect(await notAsked(unsigned())).toBe('notAvailable')
    setPhone()
    const before = unsigned()
    DeviceEventEmitter.emit(WALLET_LOCKED_EVENT)
    expect(await notAsked(before)).toBe('locked')
    ;(vtaAgent.hasAgent as jest.Mock).mockReturnValue(false)
    expect(await notAsked(unsigned())).toBe('agentGone')
  })

  test('nor anything while its agent is held, or made before a hold started', async () => {
    const before = unsigned()
    const pair = { token: 'identity-1', vtaDid: VTA }
    DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
    expect(await notAsked(unsigned())).toBe('held')
    DeviceEventEmitter.emit(VTA_UNLINK_OVER_EVENT, pair)
    expect(await refreshHolds(async () => LINKED, { endForAgent: jest.fn() })).toBe(true)
    expect(await notAsked(before)).toBe('held')
    // Made after the hold started, and asked once it is lifted: signed.
    const after = await signAsIdentity(
      signerThat((d) => sign(d, 'assertionMethod')),
      persona,
      unsigned()
    )
    expect(aboutSigned(after)).toMatchObject({ vtaDid: VTA })
  })

  test('nor an approval whose key may not be used any more', async () => {
    assertUsable.mockRejectedValue(new Error('key ended'))
    const approval = outgoing(document(), { ...PLACE, approver: { did: 'did:key:z6MkA', use: 'stepUp' } })
    expect(await notAsked(approval)).toEqual(new Error('key ended'))
    expect(assertUsable).toHaveBeenCalledWith(PLACE, 'did:key:z6MkA', 'stepUp')
  })

  test.each([
    ['could not be read', async () => Promise.reject(new Error('offline')), 'identityUnreachable'],
    ['is another’s', async () => ({ ...identityDocument(), id: 'did:web:else.example' }), 'notSignedAsAsked'],
  ] as const)('the identity’s document %s', async (_name, document, reason) => {
    const signer = signerThat((d) => sign(d, 'assertionMethod'), document as () => Promise<SignInDidDocument>)
    expect(await reasonOf(signAsIdentity(signer, persona, unsigned()))).toBe(reason)
  })

  test('a failed call is said in this flow’s words', async () => {
    const signer = signerThat(() => {
      throw new VtiRefusal('taskFailed', 'vault/sign-trust-task:oobAssertionMethodMissing')
    })
    expect(await reasonOf(signAsIdentity(signer, persona, unsigned()))).toBe('identityCannotApprove')
  })
})

describe('agrees with the sign-in code it copies', () => {
  // `signedByAgent` is private: `identifyAndProve` asks it first, for `authentication`, and posts only once it is happy.
  const signInSays = async (answer: (document: Doc) => unknown) => {
    const post = jest.fn(async () => Promise.reject(new Error('stop')))
    const claimed = {
      requestId: 'q3Vn7Zk2Xo9Rt1LwPb4HdA',
      vtcDid: VTC,
      base: 'https://vtc.example.com/v1',
      portalOrigin: 'https://members.example.com',
      decisionDeadline: Math.floor(Date.now() / 1000) + 120,
      keyA: newThrowawayKey(),
      answer: {},
    }
    const signer = signerThat(answer)
    await identifyAndProve(claimed, '07', { ...signer, post, persona } as never).catch(() => undefined)
    return post.mock.calls.length > 0
  }
  const weSay = async (answer: (document: Doc) => unknown) =>
    (await reasonOf(signAsIdentity(signerThat(answer), persona, unsigned(REDEEM)))) === 'signed'

  const CASES: [string, boolean, (document: Doc) => unknown][] = [
    ['a good one', true, (d) => sign(d, 'authentication')],
    ['the wrong purpose', false, (d) => sign(d, 'assertionMethod')],
    ['unsigned', false, (d) => d],
    ['another key', false, (d) => sign(d, 'authentication', other)],
    ['changed and signed', false, (d) => sign({ ...d, recipient: 'did:web:else.example' }, 'authentication')],
    ['added to and signed', false, (d) => sign({ ...d, extra: 1 }, 'authentication')],
    ['changed after signing', false, (d) => ({ ...sign(d, 'authentication'), id: 'urn:uuid:other' })],
    ['a list', false, () => []],
  ]
  test.each(CASES)('%s: accepted %s', async (_name, accepted, answer) => {
    expect([await signInSays(answer), await weSay(answer)]).toEqual([accepted, accepted])
  })
})

describe('a failed call, in this flow’s words', () => {
  test.each([
    [new DeviceActionRefused('notLinked'), 'agentNotFound'],
    [new DeviceActionRefused('unreachable'), 'agentUnreachable'],
    [new DeviceActionRefused('notPermitted'), 'agentRefused'],
    [new VtiRefusal('taskFailed', 'x', { reason: 'auth:consent_required' }), 'agentNeedsApproval'],
    [new VtiRefusal('unsupportedVersion', 'x'), 'agentNeedsUpdate'],
    [new VtiRefusal('taskFailed', 'vault/sign-trust-task:notFound'), 'noVaultEntry'],
    [new VtiRefusal('taskFailed', 'vault/sign-trust-task:oobUvRequired'), 'agentRefused'],
    [new VtiRefusal('forbidden', 'no'), 'agentRefused'],
    [new SignInError('noVaultEntry'), 'noVaultEntry'],
    [new Error('socket closed'), 'agentUnreachable'],
  ])('%s is %s', (error, reason) => {
    expect(identitySignErrorFrom(error).reason).toBe(reason)
  })
})

/** A session's client whose agent answers. */
const answering = () => ({ whoAmI: jest.fn(async () => ({})) })

describe('withIdentityAgent', () => {
  const agent = {} as never
  const identity = { vtaDid: VTA, did: PERSONA, contextId: 'ctx', entryId: undefined }
  const session = vtaAgent.withAgentSession as jest.Mock
  const ensure = ensureSignInVaultEntry as jest.Mock
  const deps = signInAgentDeps as jest.Mock
  const gate = { keys, clock: () => 0 }
  let asked: jest.Mock
  beforeEach(() => {
    session.mockImplementation(async (_agent, _vtaDid, use) => use(answering()))
    ensure.mockResolvedValue('vault_made')
    asked = jest.fn(async ({ unsignedEnvelope }: { unsignedEnvelope: Doc }) =>
      sign(unsignedEnvelope, 'assertionMethod')
    )
    deps.mockReturnValue({ vta: { signTrustTask: asked }, resolveDid: async () => identityDocument() })
  })

  test('gives one thing to do: have one of this flow’s documents signed, by the identity’s own agent', async () => {
    const signed = await withIdentityAgent(agent, VTC, { ...identity, entryId: 'vault_9' }, gate, (signOne) =>
      signOne(unsigned())
    )
    expect(aboutSigned(signed)).toMatchObject({ ...PLACE, expiresAt: 5, vtaDid: VTA })
    expect(session).toHaveBeenCalledWith(agent, VTA, expect.any(Function))
    expect(asked).toHaveBeenCalledWith({ entryId: 'vault_9', unsignedEnvelope: document() })
    expect(ensure).not.toHaveBeenCalled()
  })

  test('makes the entry when there is none', async () => {
    await withIdentityAgent(agent, VTC, identity, gate, (signOne) => signOne(unsigned()))
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ entryId: 'vault_made' }))
    expect(ensure).toHaveBeenCalledWith(
      VTC,
      { did: PERSONA, contextId: 'ctx', signingKeyId: `${PERSONA}#key-0` },
      expect.anything()
    )
  })

  test('has nothing signed for another community', async () => {
    const other = withIdentityAgent(agent, 'did:web:else.example', identity, gate, (signOne) => signOne(unsigned()))
    expect(await reasonOf(other)).toBe('notThisIdentity')
    expect(asked).not.toHaveBeenCalled()
  })

  test('what the work throws comes through as it was', async () => {
    const mine = new Error('mine')
    await expect(withIdentityAgent(agent, VTC, identity, gate, async () => Promise.reject(mine))).rejects.toBe(mine)
  })

  test('the agent’s own failures are said in this flow’s words, and the work is not started', async () => {
    const use = jest.fn()
    ensure.mockRejectedValue(new SignInError('noVaultEntry'))
    expect(await reasonOf(withIdentityAgent(agent, VTC, identity, gate, use))).toBe('noVaultEntry')
    session.mockRejectedValue(new DeviceActionRefused('notLinked'))
    expect(await reasonOf(withIdentityAgent(agent, VTC, identity, gate, use))).toBe('agentNotFound')
    expect(use).not.toHaveBeenCalled()
  })

  test('nothing is asked or made while it is switched off', async () => {
    setVtcApproverEnabled(false)
    const error = await withIdentityAgent(agent, VTC, identity, gate, jest.fn()).catch((e) => e)
    expect(error).toBeInstanceOf(NotAllowed)
    expect(session).not.toHaveBeenCalled()
    expect(ensure).not.toHaveBeenCalled()
  })

  test.each([
    [
      'an unlink is under way',
      { link: { kind: 'linked', vtaDid: 'did:web:vta2.example' }, unlinking: true },
      'agentLeaving',
    ],
    [
      'this agent is being unlinked',
      { link: { kind: 'notLinked' }, unlinkingOthers: { [VTA]: 'unlinking' } },
      'agentLeaving',
    ],
    ['this agent refused the phone', { link: { kind: 'revoked', vtaDid: VTA } }, 'agentLeaving'],
    [
      'an unlink of it failed',
      { link: { kind: 'linked', vtaDid: VTA }, unlinkingOthers: { [VTA]: 'failed' } },
      'signed',
    ],
    [
      'another is being unlinked',
      { link: { kind: 'linked', vtaDid: VTA }, unlinkingOthers: { 'did:web:vta2.example': 'unlinking' } },
      'signed',
    ],
    ['another refused the phone', { link: { kind: 'revoked', vtaDid: 'did:web:vta2.example' } }, 'signed'],
  ])('when %s', async (_name, value, outcome) => {
    ;(vtaAgent.getState as jest.Mock).mockReturnValue(value)
    expect(await reasonOf(withIdentityAgent(agent, VTC, identity, gate, async () => undefined))).toBe(outcome)
    expect(session).toHaveBeenCalledTimes(outcome === 'signed' ? 1 : 0)
  })

  test('an unlink that begins while the session is waited for: nothing is made or signed', async () => {
    session.mockImplementation(async (_agent, _vtaDid, use) => {
      ;(vtaAgent.getState as jest.Mock).mockReturnValue({ link: { kind: 'linked', vtaDid: VTA }, unlinking: true })
      return use(answering())
    })
    const use = jest.fn()
    expect(await reasonOf(withIdentityAgent(agent, VTC, identity, gate, use))).toBe('agentLeaving')
    expect(ensure).not.toHaveBeenCalled()
    expect(use).not.toHaveBeenCalled()
  })

  describe('the agent lets this phone in only once it has answered', () => {
    const NEW = 'did:web:vta3.example'
    const fromNew = { ...identity, vtaDid: NEW, entryId: 'vault_9' }

    test('a session that connected counts for nothing until its request is answered', async () => {
      let answer!: (value: unknown) => void
      const whoAmI = jest.fn(() => new Promise((resolve) => (answer = resolve)))
      session.mockImplementation(async (_agent, _vtaDid, use) => use({ whoAmI }))
      let heldInside: boolean | undefined
      const work = jest.fn(async () => {
        heldInside = isHeld(NEW)
        return 'done'
      })
      const running = withIdentityAgent(agent, VTC, fromNew, gate, work)
      for (let i = 0; i < 50 && !whoAmI.mock.calls.length; i++) await Promise.resolve()
      expect(whoAmI).toHaveBeenCalled()
      expect(isHeld(NEW)).toBe(true)
      expect(work).not.toHaveBeenCalled()
      answer({})
      expect(await running).toBe('done')
      expect(heldInside).toBe(false)
      // The yes ends with the session.
      expect(isHeld(NEW)).toBe(true)
    })

    test('the yes ends with the session even when the work fails', async () => {
      const FAILS = 'did:web:vta6.example'
      const mine = new Error('mine')
      await expect(
        withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: FAILS }, gate, async () => {
          expect(isHeld(FAILS)).toBe(false)
          throw mine
        })
      ).rejects.toBe(mine)
      expect(isHeld(FAILS)).toBe(true)
    })

    describe('a refusal on the session takes back the yes the agent gave before', () => {
      const X = 'did:web:vta7.example'
      const removed = () => new DeviceActionRefused('accessRevoked', 'not on the access list')
      let endOther: (() => void) | undefined
      beforeEach(() => {
        // Another session, still open, earned a yes from X.
        endOther = noteAccepted(acceptTicket(X))
        expect(isHeld(X)).toBe(false)
      })
      afterEach(() => endOther?.())

      test('refused when the session opens', async () => {
        session.mockRejectedValue(removed())
        expect(await reasonOf(withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: X }, gate, jest.fn()))).toBe(
          'agentRefused'
        )
        expect(isHeld(X)).toBe(true)
      })

      test('refused on its first request', async () => {
        session.mockImplementation(async (_agent, _vtaDid, use) =>
          use({ whoAmI: async () => Promise.reject(removed()) })
        )
        await withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: X }, gate, jest.fn()).catch(() => undefined)
        expect(isHeld(X)).toBe(true)
      })

      test('refused when making the signing entry', async () => {
        ensure.mockRejectedValue(removed())
        await withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: X, entryId: undefined }, gate, jest.fn()).catch(
          () => undefined
        )
        expect(isHeld(X)).toBe(true)
      })

      test('refused when asked to sign', async () => {
        asked.mockRejectedValue(removed())
        const result = withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: X }, gate, (signOne) =>
          signOne(outgoing(document(), { ...PLACE, expiresAt: 5 }))
        )
        await result.catch(() => undefined)
        expect(isHeld(X)).toBe(true)
      })

      test('but a request that only failed takes nothing back', async () => {
        session.mockImplementation(async (_agent, _vtaDid, use) =>
          use({ whoAmI: async () => Promise.reject(new Error('no answer')) })
        )
        await withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: X }, gate, jest.fn()).catch(() => undefined)
        expect(isHeld(X)).toBe(false)
      })
    })

    test('a refusal that comes before the answer wins', async () => {
      const REFUSED = 'did:web:vta4.example'
      session.mockImplementation(async (_agent, _vtaDid, use) =>
        use({
          whoAmI: async () => {
            DeviceEventEmitter.emit(VTA_UNLINKING_EVENT, { vtaDid: REFUSED, revoked: true })
            return {}
          },
        })
      )
      let heldInside: boolean | undefined
      await withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: REFUSED }, gate, async () => {
        heldInside = isHeld(REFUSED)
      })
      // Inside the session, where a yes would count: the refusal before the answer wins.
      expect(heldInside).toBe(true)
      expect(isHeld(REFUSED)).toBe(true)
    })

    test('a request that fails counts for nothing, and the work is not started', async () => {
      const FAILED = 'did:web:vta5.example'
      session.mockImplementation(async (_agent, _vtaDid, use) =>
        use({ whoAmI: async () => Promise.reject(new Error('no answer')) })
      )
      const work = jest.fn()
      await withIdentityAgent(agent, VTC, { ...fromNew, vtaDid: FAILED }, gate, work).catch(() => undefined)
      expect(work).not.toHaveBeenCalled()
      expect(isHeld(FAILED)).toBe(true)
    })
  })

  test('an unlink that begins before the document is signed: the agent is not asked', async () => {
    const result = withIdentityAgent(agent, VTC, identity, gate, (signOne) => {
      ;(vtaAgent.getState as jest.Mock).mockReturnValue({ link: { kind: 'linked', vtaDid: VTA }, unlinking: true })
      return signOne(unsigned())
    })
    expect(await reasonOf(result)).toBe('agentLeaving')
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('an enrolment’s documents', () => {
  const at = Date.parse('2026-12-03T18:00:00.900Z')
  const enrolment = {
    subject: PERSONA,
    communityDid: VTC,
    challenge: 'q3Vn7Zk2Xo9Rt1LwPb4HdA',
    enrollmentId: 'enr_1',
    expiresAt: at + 1000,
  }
  const approver = { did: `did:key:${multikey(other)}`, sign: async (bytes: Uint8Array) => ed25519.sign(bytes, other) }

  test.each([
    [
      'start',
      () => redeemStartRequest(PLACE, { token: 'sua_x', claimCode: 'c' }, at),
      ENROL_TYPE.redeemStart,
      { token: 'sua_x', claimCode: 'c' },
    ],
    ['list', () => listRequest(PLACE, at), ENROL_TYPE.list, { subject: PERSONA }],
  ])('%s is this flow’s own, and no approval', async (_name, make, type, payload) => {
    const request = make()
    expect(request).toMatchObject({ type, issuer: PERSONA, recipient: VTC, issuedAt: '2026-12-03T18:00:00Z', payload })
    const signed = await signAsIdentity(
      signerThat((d) => sign(d, 'authentication')),
      persona,
      request
    )
    expect(aboutSigned(signed)).toMatchObject({ ...PLACE, vtaDid: VTA })
  })

  test('finish carries the statement signed for that enrolment, and is tied to its key', async () => {
    const statement = await signEnrolStatement(enrolment, approver, () => at)
    const request = redeemFinishRequest(statement, 'My iPhone', at)
    expect(request).toMatchObject({
      type: ENROL_TYPE.redeemFinish,
      issuer: PERSONA,
      recipient: VTC,
      payload: { enrollmentId: 'enr_1', approverDid: approver.did, statement, label: 'My iPhone' },
    })
    expect(proofPurposeFor(request.type)).toBe('authentication')
    expect(aboutOutgoing(request)).toMatchObject({
      ...PLACE,
      expiresAt: at + 1000,
      approver: { did: approver.did, use: 'enrol' },
    })
    // Once.
    expect(() => redeemFinishRequest(statement)).toThrow('otherStatement')
    for (const label of [undefined, '']) {
      const another = await signEnrolStatement(enrolment, approver, () => at)
      expect(redeemFinishRequest(another, label).payload).not.toHaveProperty('label')
    }
  })

  test('finish takes no other statement', async () => {
    const statement = await signEnrolStatement(enrolment, approver, () => at)
    expect(() => redeemFinishRequest({ ...statement })).toThrow('otherStatement')
    expect(() => redeemFinishRequest({})).toThrow('otherStatement')
  })
})

describe('the switch', () => {
  beforeEach(() => setVtcApproverEnabled(false))
  afterEach(() => {
    setVtcApproverEnabled(false)
    VTC_APPROVER_REMOTE_OFF.off = false
  })
  test('is off until it is turned on, and a release can turn it off again', () => {
    expect(isVtcApproverEnabled()).toBe(false)
    setVtcApproverEnabled(true)
    expect(isVtcApproverEnabled()).toBe(true)
    VTC_APPROVER_REMOTE_OFF.off = true
    expect(isVtcApproverEnabled()).toBe(false)
    VTC_APPROVER_REMOTE_OFF.off = false
    setVtcApproverEnabled(false)
    expect(isVtcApproverEnabled()).toBe(false)
  })
})
