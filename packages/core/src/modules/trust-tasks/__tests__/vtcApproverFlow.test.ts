/**
 * One answer to a step-up request (vtcApprover/approveFlow), run through the real pieces against a faked agent and a
 * faked community. Each step writes a line to a log, so the tests can check the order: the agent answers before Face
 * ID, and the answer is sent before the session ends.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { Platform } from 'react-native'

import { signWithKey, type SignInDidDocument } from '../module/oobSignIn'
import { signInAgentDeps } from '../module/oobSignInAgent'
import { vtaAgent } from '../module/vtaAgent'
import { approveStepUp, declineStepUp, type Answering } from '../vtcApprover/approveFlow'
import { ApproverKeys, ApproverKeyError } from '../vtcApprover/approverKey'
import { CommunityReader, sendToTheCommunity } from '../vtcApprover/communityPost'
import { isHeld } from '../vtcApprover/holds'
import { checkShownStepUp, SHOWN_REQUEST_TYPE, type ShownStepUp } from '../vtcApprover/shownStepUp'
import { stepUpDigest } from '../vtcApprover/stepUpDigest'
import { setVtcApproverEnabled } from '../vtcApprover/vtcApproverFlag'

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
  signInAgentDeps: jest.fn(),
}))
jest.mock('../vtcApprover/communityPost', () => ({
  ...jest.requireActual('../vtcApprover/communityPost'),
  sendToTheCommunity: jest.fn(),
}))

const NOW = Date.parse('2026-12-03T18:00:00.750Z')
const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const PERSONA = 'did:webvh:QmPersona:persona.example.com'
const VTA = 'did:web:vta.example'

const didKeyOf = (key: Uint8Array) => {
  const prefixed = new Uint8Array(34)
  prefixed.set([0xed, 0x01], 0)
  prefixed.set(ed25519.getPublicKey(key), 2)
  return `did:key:z${TypedArrayEncoder.toBase58(prefixed)}`
}
const approverSecret = new Uint8Array(32).fill(7)
const APPROVER = didKeyOf(approverSecret)
const personaSecret = new Uint8Array(32).fill(5)
const communitySecret = new Uint8Array(32).fill(4)

const operation = { type: 'https://trusttasks.org/spec/acl/grant/0.1', payload: { role: 'admin' } }
const CHALLENGE = 'q3Vn7Zk2Xo9Rt1LwPb4HdA'

/** A step-up that passed the checks: there is no other way to have one. */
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
            boundTo: stepUpDigest(operation.type, operation.payload, CHALLENGE),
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

const identityDocument: SignInDidDocument = {
  id: PERSONA,
  verificationMethod: [
    {
      id: `${PERSONA}#key-0`,
      type: 'Multikey',
      controller: PERSONA,
      publicKeyMultibase: didKeyOf(personaSecret).slice('did:key:'.length),
    },
  ],
  authentication: [`${PERSONA}#key-0`],
  assertionMethod: [`${PERSONA}#key-0`],
}

/** What happened, in order. */
let log: string[]
/** Whether the agent was held when the answer was sent. */
let heldAtSend: boolean | undefined

/** A wallet whose stored links are the agent's, or whose read fails. */
const wallet = (readable = true) =>
  ({
    genericRecords: {
      findAllByQuery: jest.fn(async () => {
        log.push('links read')
        if (!readable) throw new Error('wallet locked')
        return [{ content: { vtaDid: VTA, label: 'agent', linkedAt: '2026-12-01T00:00:00Z' } }]
      }),
    },
  }) as never

const keys = new ApproverKeys({
  list: async () => [],
  dids: async () => [],
  put: async () => undefined,
  remove: async () => undefined,
})
jest.spyOn(keys, 'assertUsable').mockResolvedValue(undefined)
const signer = jest.spyOn(keys, 'signer')

const answering = (changes: Partial<Answering> = {}): Answering => ({
  agent: wallet(),
  identity: { vtaDid: VTA, did: PERSONA, contextId: 'ctx', entryId: 'vault_1' },
  keys,
  communities: new CommunityReader({} as never),
  clock: () => NOW,
  ...changes,
})

let shown: ShownStepUp
beforeAll(async () => {
  shown = await checkedStepUp()
})

const realConstants = Platform.constants
beforeEach(() => {
  log = []
  heldAtSend = undefined
  jest.clearAllMocks()
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' })
  Object.defineProperty(Platform, 'constants', {
    configurable: true,
    get: () => ({ ...realConstants, interfaceIdiom: 'phone' }),
  })
  setVtcApproverEnabled(true)
  jest.mocked(vtaAgent.getState).mockReturnValue({ link: { kind: 'linked', vtaDid: VTA } } as never)
  jest.mocked(vtaAgent.hasAgent).mockReturnValue(true)
  jest.mocked(vtaAgent.withAgentSession).mockImplementation(async (_agent, _vtaDid, use) => {
    log.push('session opens')
    try {
      return await use({
        whoAmI: async () => {
          log.push('agent answers')
          return {}
        },
      } as never)
    } finally {
      log.push('session ends')
    }
  })
  jest.mocked(signInAgentDeps).mockReturnValue({
    vta: {
      signTrustTask: jest.fn(async ({ unsignedEnvelope }: { unsignedEnvelope: Record<string, unknown> }) => {
        log.push('agent signs')
        return signWithKey(unsignedEnvelope, personaSecret, `${PERSONA}#key-0`, 'assertionMethod')
      }),
    },
    resolveDid: async () => identityDocument,
  } as never)
  signer.mockImplementation(async () => ({
    did: APPROVER,
    sign: async (bytes: Uint8Array) => {
      log.push('face id')
      return ed25519.sign(bytes, approverSecret)
    },
  }))
  jest.mocked(sendToTheCommunity).mockImplementation(async () => {
    log.push('send')
    heldAtSend = isHeld(VTA)
    return { ok: true }
  })
})
afterEach(() => setVtcApproverEnabled(false))

describe('approving', () => {
  test('runs in order, everything that signs or sends inside one session', async () => {
    const answered = await approveStepUp(shown, answering(), 'Approve')
    // The reply as it came, and the sent document's own id, for the reply to be matched to it.
    const [sentDocument] = jest.mocked(sendToTheCommunity).mock.calls[0]
    expect(answered).toEqual({ answer: { ok: true }, sent: { decision: 'approved', id: sentDocument.id } })
    expect(sentDocument.id).toMatch(/^urn:uuid:/)
    expect(log).toEqual([
      'links read',
      'session opens',
      'agent answers',
      'face id',
      'agent signs',
      'send',
      'session ends',
    ])
    expect(heldAtSend).toBe(false)
    expect(signer).toHaveBeenCalledWith({ communityDid: VTC, identityDid: PERSONA }, APPROVER, 'stepUp', 'Approve')
  })

  test('the answer it sends is an approval carrying the approver’s statement', async () => {
    await approveStepUp(shown, answering(), 'Approve')
    const [sent] = jest.mocked(sendToTheCommunity).mock.calls[0]
    const payload = sent.payload
    expect(payload).toMatchObject({ decision: 'approved', evidence: { kind: 'approverSigned' } })
  })

  test('Face ID cancelled: the agent signs nothing, nothing is sent, and the session still ends', async () => {
    signer.mockImplementation(async () => ({
      did: APPROVER,
      sign: async () => {
        log.push('face id')
        throw new ApproverKeyError('cancelled')
      },
    }))
    await expect(approveStepUp(shown, answering(), 'Approve')).rejects.toMatchObject({ reason: 'cancelled' })
    expect(log).toEqual(['links read', 'session opens', 'agent answers', 'face id', 'session ends'])
  })

  test('the agent failing to sign: nothing is sent, and the session still ends', async () => {
    jest.mocked(signInAgentDeps).mockReturnValue({
      vta: {
        signTrustTask: jest.fn(async () => {
          log.push('agent signs')
          throw new Error('the agent could not sign')
        }),
      },
      resolveDid: async () => identityDocument,
    } as never)
    await expect(approveStepUp(shown, answering(), 'Approve')).rejects.toThrow()
    expect(sendToTheCommunity).not.toHaveBeenCalled()
    expect(log).toEqual(['links read', 'session opens', 'agent answers', 'face id', 'agent signs', 'session ends'])
  })

  test('a send that fails still ends the session, and its error comes through', async () => {
    const failed = new Error('no answer from the community')
    jest.mocked(sendToTheCommunity).mockRejectedValue(failed)
    await expect(approveStepUp(shown, answering(), 'Approve')).rejects.toBe(failed)
    expect(log[log.length - 1]).toBe('session ends')
  })
})

describe('declining', () => {
  test('signs and sends inside one session, with no Face ID', async () => {
    const answered = await declineStepUp(shown, answering())
    const [sentDocument] = jest.mocked(sendToTheCommunity).mock.calls[0]
    expect(answered).toEqual({ answer: { ok: true }, sent: { decision: 'declined', id: sentDocument.id } })
    expect(log).toEqual(['links read', 'session opens', 'agent answers', 'agent signs', 'send', 'session ends'])
    expect(heldAtSend).toBe(false)
    expect(signer).not.toHaveBeenCalled()
    const [sent] = jest.mocked(sendToTheCommunity).mock.calls[0]
    expect(sent.payload).toMatchObject({ decision: 'denied' })
  })
})

describe('nothing is signed or sent', () => {
  test.each([
    ['approving', () => approveStepUp(shown, answering({ agent: wallet(false) }), 'Approve')],
    ['declining', () => declineStepUp(shown, answering({ agent: wallet(false) }))],
  ])('when the stored links can’t be read: %s', async (_name, run) => {
    await expect(run()).rejects.toMatchObject({ name: 'NotAnswered', reason: 'linksUnread' })
    expect(log).toEqual(['links read'])
  })

  test('for a request that is for another identity', async () => {
    const other = answering({ identity: { vtaDid: VTA, did: 'did:web:other.example', contextId: 'c' } })
    expect(await approveStepUp(shown, other, 'Approve').catch((e) => e.reason)).toBe('otherIdentity')
    expect(log).toEqual([])
  })

  test('for a request the checks did not let through', async () => {
    const lookalike = { ...shown } as ShownStepUp
    expect(await approveStepUp(lookalike, answering(), 'Approve').catch((e) => e.reason)).toBe('notChecked')
    expect(await declineStepUp(lookalike, answering()).catch((e) => e.reason)).toBe('notChecked')
    expect(log).toEqual([])
  })
})
