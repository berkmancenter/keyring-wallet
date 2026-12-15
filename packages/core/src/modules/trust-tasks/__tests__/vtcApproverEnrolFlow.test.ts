/**
 * Setting up approvals on this phone (vtcApprover/enrolFlow), run through the real pieces: a real approver key in a
 * faked keychain, a faked agent and a faked community that sign with real Ed25519 keys. Each step writes a line to a
 * log, so the tests can check the order. The invite's token and claim code must never show in an error, a log line
 * or a saved record.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { Platform } from 'react-native'
import * as Keychain from 'react-native-keychain'

import { signWithKey, type SignInDidDocument } from '../module/oobSignIn'
import { signInAgentDeps } from '../module/oobSignInAgent'
import { vtaAgent } from '../module/vtaAgent'
import { ApproverKeys } from '../vtcApprover/approverKey'
import type { ApproverRecord, ApproverRecordStore } from '../vtcApprover/approverRecords'
import { CommunityReader, sendToTheCommunity } from '../vtcApprover/communityPost'
import { ENROL_TYPE } from '../vtcApprover/enrolRequest'
import { aboutSigned } from '../vtcApprover/signedDocument'
import { enrolApprover, inviteToken, NotEnrolled, type Enrolling } from '../vtcApprover/enrolFlow'
import { setVtcApproverEnabled } from '../vtcApprover/vtcApproverFlag'

jest.mock('react-native-keychain', () => {
  const items = new Map<string, { username: string; password: string }>()
  return {
    __items: items,
    ACCESS_CONTROL: { BIOMETRY_CURRENT_SET: 'BiometryCurrentSet' },
    ACCESSIBLE: { WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'AccessibleWhenPasscodeSetThisDeviceOnly' },
    STORAGE_TYPE: {},
    setGenericPassword: jest.fn(),
    getGenericPassword: jest.fn(),
    resetGenericPassword: jest.fn(),
  }
})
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

const keychain = Keychain as unknown as {
  __items: Map<string, { username: string; password: string }>
  setGenericPassword: jest.Mock
  getGenericPassword: jest.Mock
  resetGenericPassword: jest.Mock
}

const NOW = Date.parse('2026-12-03T18:00:00Z')
const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const PERSONA = 'did:webvh:QmPersona:persona.example.com'
const VTA = 'did:web:vta.example'
const SITE = 'https://vtc.example.com'
const TOKEN = 'tok_SECRET_9f8e7d6c5b4a'
const CLAIM = 'CLAIM-SECRET-4321'
const LINK = `${SITE}/admin/enrol-approver#token=${TOKEN}`

const didKeyOf = (key: Uint8Array) => {
  const prefixed = new Uint8Array(34)
  prefixed.set([0xed, 0x01], 0)
  prefixed.set(ed25519.getPublicKey(key), 2)
  return `did:key:z${TypedArrayEncoder.toBase58(prefixed)}`
}
const personaSecret = new Uint8Array(32).fill(5)
const communitySecret = new Uint8Array(32).fill(4)
const otherSecret = new Uint8Array(32).fill(9)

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
  service: [{ id: `${VTC}#tasks`, type: 'TrustTaskHTTPS', serviceEndpoint: `${SITE}/v1` }],
}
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
let now: number
/** The records the approver keys keep. */
let records: Map<string, ApproverRecord>
const store: ApproverRecordStore = {
  list: async () => [...records.values()],
  dids: async () => [...records.keys()],
  put: async (record) => {
    records.set(record.did, { ...record })
  },
  remove: async (did) => {
    records.delete(did)
  },
}
const keys = new ApproverKeys(store)

type Doc = Record<string, unknown>
/** The community's reply to a document, signed as the community signs it. */
const communityReply = (sent: Doc, payload: Doc, changes: Doc = {}, key = communitySecret) =>
  signWithKey(
    {
      id: `urn:uuid:reply-${String(sent.id).slice(-6)}`,
      type: `${sent.type}#response`,
      issuer: VTC,
      recipient: PERSONA,
      issuedAt: '2026-12-03T18:00:01Z',
      threadId: sent.id,
      payload,
      ...changes,
    },
    key,
    `${VTC}#auth`,
    'authentication'
  )

const START_ANSWER = {
  enrollmentId: 'enr_1',
  challenge: 'cHallenge-0123456789abcdef',
  audience: VTC,
  expiresAt: '2026-12-03T18:10:00Z',
}

/** How the faked community answers each document; replaced per test. */
let answerStart: (sent: Doc) => unknown
let answerFinish: (sent: Doc) => unknown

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

const enrolling = (changes: Partial<Enrolling> = {}): Enrolling => ({
  agent: wallet(),
  identity: { vtaDid: VTA, did: PERSONA, contextId: 'ctx', entryId: 'vault_1' },
  communityDid: VTC,
  keys,
  communities: new CommunityReader({
    dids: { resolve: async () => ({ didDocument: { toJSON: () => communityDocument } }) },
  } as never),
  clock: () => now,
  ...changes,
})
const invite = { link: LINK, claimCode: CLAIM }

const realConstants = Platform.constants
beforeEach(() => {
  log = []
  now = NOW
  records = new Map()
  keychain.__items.clear()
  jest.clearAllMocks()
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' })
  Object.defineProperty(Platform, 'constants', {
    configurable: true,
    get: () => ({ ...realConstants, interfaceIdiom: 'phone' }),
  })
  setVtcApproverEnabled(true)
  keychain.setGenericPassword.mockImplementation(async (username, password, options) => {
    keychain.__items.set(options.service, { username, password })
    return { service: options.service }
  })
  keychain.getGenericPassword.mockImplementation(async ({ service }) => {
    log.push('face id')
    return keychain.__items.get(service) ?? false
  })
  keychain.resetGenericPassword.mockImplementation(async ({ service }) => keychain.__items.delete(service))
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
      signTrustTask: jest.fn(async ({ unsignedEnvelope }: { unsignedEnvelope: Doc }) => {
        log.push(`agent signs ${unsignedEnvelope.type === ENROL_TYPE.redeemStart ? 'start' : 'finish'}`)
        return signWithKey(unsignedEnvelope, personaSecret, `${PERSONA}#key-0`, 'authentication')
      }),
    },
    resolveDid: async () => identityDocument,
  } as never)
  answerStart = (sent) => communityReply(sent, START_ANSWER)
  answerFinish = (sent) =>
    communityReply(sent, {
      approver: {
        approverDid: (sent.payload as Doc).approverDid,
        subject: PERSONA,
        enrolledAt: '2026-12-03T18:00:02Z',
        enrolledVia: 'invite',
      },
    })
  jest.mocked(sendToTheCommunity).mockImplementation(async (document) => {
    const sent = document as unknown as Doc
    const start = sent.type === ENROL_TYPE.redeemStart
    log.push(`send ${start ? 'start' : 'finish'}`)
    return start ? answerStart(sent) : answerFinish(sent)
  })
})
afterEach(() => setVtcApproverEnabled(false))

const stateOf = () => [...records.values()].map((record) => record.state)

describe('setting up', () => {
  test('runs in order, inside one session, and the key ends up enrolled', async () => {
    const result = await enrolApprover(invite, enrolling(), 'Set up approvals')
    expect(result).toEqual({ kind: 'enrolled', approverDid: [...records.keys()][0] })
    expect(log).toEqual([
      'links read',
      'session opens',
      'agent answers',
      'agent signs start',
      'send start',
      'face id',
      'agent signs finish',
      'send finish',
      'session ends',
    ])
    expect(stateOf()).toEqual(['enrolled'])
  })

  test('the token and claim code go only into the start document', async () => {
    await enrolApprover(invite, enrolling(), 'Set up approvals')
    const [start] = jest.mocked(sendToTheCommunity).mock.calls[0] as unknown as [Doc]
    expect(start.payload).toEqual({ token: TOKEN, claimCode: CLAIM })
    const [finish] = jest.mocked(sendToTheCommunity).mock.calls[1] as unknown as [Doc]
    expect(JSON.stringify(finish)).not.toContain(TOKEN)
    expect(JSON.stringify(finish)).not.toContain(CLAIM)
  })

  test('the key is marked sent before Face ID', async () => {
    let stateAtFaceId: string[] = []
    keychain.getGenericPassword.mockImplementation(async ({ service }) => {
      stateAtFaceId = stateOf()
      return keychain.__items.get(service) ?? false
    })
    await enrolApprover(invite, enrolling(), 'Set up approvals')
    expect(stateAtFaceId).toEqual(['sent'])
  })

  test('a key left sent keeps when it was sent', async () => {
    answerFinish = () => undefined
    await enrolApprover(invite, enrolling(), 'x')
    expect([...records.values()][0]).toMatchObject({ state: 'sent', sentAt: NOW })
  })
})

describe('the invite link', () => {
  test.each([
    ['another website', `https://evil.example.com/admin/enrol-approver#token=${TOKEN}`],
    ['plain http', `http://vtc.example.com/admin/enrol-approver#token=${TOKEN}`],
    ['the token in the query', `${SITE}/admin/enrol-approver?token=${TOKEN}`],
    ['a query before the token', `${SITE}/admin/enrol-approver?next=1#token=${TOKEN}`],
    ['another path', `${SITE}/admin/install#token=${TOKEN}`],
    ['no token', `${SITE}/admin/enrol-approver#`],
    ['a user name before the host', `https://vtc.example.com@evil.example.com/admin/enrol-approver#token=${TOKEN}`],
    ['not a link', 'enrol me'],
  ])('%s: refused, and nothing is sent', async (_name, link) => {
    const error = await enrolApprover({ link, claimCode: CLAIM }, enrolling(), 'x').catch((e) => e)
    expect(error).toBeInstanceOf(NotEnrolled)
    expect(error.reason).toBe('badLink')
    expect(log).toEqual([])
  })

  test('the token is read from the # part, among other parts too', () => {
    expect(inviteToken(`${SITE}/admin/enrol-approver#token=abc`, communityDocument)).toBe('abc')
    expect(inviteToken(`${SITE}/admin/enrol-approver#x=1&token=a%2Fb&y=2`, communityDocument)).toBe('a/b')
    expect(inviteToken(`  HTTPS://VTC.example.com/admin/enrol-approver#token=abc `, communityDocument)).toBe('abc')
  })

  test('a missing claim code sends nothing', async () => {
    const error = await enrolApprover({ link: LINK, claimCode: '  ' }, enrolling(), 'x').catch((e) => e)
    expect(error.reason).toBe('noClaimCode')
    expect(log).toEqual([])
  })
})

describe('nothing more is sent', () => {
  test('when the stored links can’t be read', async () => {
    const error = await enrolApprover(invite, enrolling({ agent: wallet(false) }), 'x').catch((e) => e)
    expect(error.reason).toBe('linksUnread')
    expect(log).toEqual(['links read'])
  })

  test.each([
    ['unsigned', (sent: Doc) => ({ ...communityReply(sent, START_ANSWER), proof: null })],
    ['signed by someone else', (sent: Doc) => communityReply(sent, START_ANSWER, {}, otherSecret)],
    ['for another community', (sent: Doc) => communityReply(sent, { ...START_ANSWER, audience: 'did:web:x.example' })],
    ['a reply to another document', (sent: Doc) => communityReply(sent, START_ANSWER, { threadId: 'urn:uuid:x' })],
    ['with no challenge', (sent: Doc) => communityReply(sent, { ...START_ANSWER, challenge: null })],
    ['with an expiry that is not a time', (sent: Doc) => communityReply(sent, { ...START_ANSWER, expiresAt: 'soon' })],
  ])('after a start reply that is %s: no key is made, nothing is signed', async (_name, answer) => {
    answerStart = answer
    expect(await enrolApprover(invite, enrolling(), 'x')).toEqual({ kind: 'mayHaveGone' })
    expect(records.size).toBe(0)
    expect(log).not.toContain('face id')
    expect(log[log.length - 1]).toBe('session ends')
  })

  test('a signed refusal of the invite: not accepted, with the community’s words', async () => {
    answerStart = (sent) =>
      communityReply(
        sent,
        { code: 'claimCodeInvalid', message: 'the claim code does not match' },
        { type: 'https://trusttasks.org/spec/trust-task-error/0.1' }
      )
    expect(await enrolApprover(invite, enrolling(), 'x')).toEqual({
      kind: 'notAccepted',
      theirWords: 'the claim code does not match',
    })
    expect(records.size).toBe(0)
  })
})

describe('the community’s expiry', () => {
  test('passed before Face ID: nothing is signed with the key, and finish is never sent', async () => {
    answerStart = (sent) => communityReply(sent, { ...START_ANSWER, expiresAt: '2026-12-03T17:59:00Z' })
    const error = await enrolApprover(invite, enrolling(), 'x').catch((e) => e)
    expect(error.reason).toBe('expired')
    expect(log).not.toContain('face id')
    expect(log).not.toContain('send finish')
  })

  test('passed while Face ID was up: finish is never sent', async () => {
    keychain.getGenericPassword.mockImplementation(async ({ service }) => {
      log.push('face id')
      // The person leaves Face ID up past the community's expiry.
      now = Date.parse('2026-12-03T18:10:01Z')
      return keychain.__items.get(service) ?? false
    })
    const error = await enrolApprover(invite, enrolling(), 'x').catch((e) => e)
    expect(error.reason).toBe('expired')
    expect(log).toContain('face id')
    expect(log).not.toContain('agent signs finish')
    expect(log).not.toContain('send finish')
  })
})

describe('the expiry the gate checks', () => {
  test('finish carries the community’s expiry, so the gate refuses it once that has passed', async () => {
    let finishExpiry: number | undefined
    jest.mocked(sendToTheCommunity).mockImplementation(async (document) => {
      const sent = document as unknown as Doc
      if (sent.type === ENROL_TYPE.redeemStart) return answerStart(sent)
      finishExpiry = aboutSigned(document)?.expiresAt
      return answerFinish(sent)
    })
    await enrolApprover(invite, enrolling(), 'x')
    expect(finishExpiry).toBe(Date.parse(START_ANSWER.expiresAt))
  })
})

describe('after finish', () => {
  test('a reply naming another key: may have gone through, and the key stays sent for a retry', async () => {
    answerFinish = (sent) => communityReply(sent, { approver: { approverDid: 'did:key:z6MkOther', subject: PERSONA } })
    expect(await enrolApprover(invite, enrolling(), 'x')).toEqual({ kind: 'mayHaveGone' })
    expect(stateOf()).toEqual(['sent'])
  })

  test('a reply naming another identity may have gone through', async () => {
    answerFinish = (sent) =>
      communityReply(sent, {
        approver: { approverDid: (sent.payload as Doc).approverDid, subject: 'did:web:other.example' },
      })
    expect(await enrolApprover(invite, enrolling(), 'x')).toEqual({ kind: 'mayHaveGone' })
    expect(stateOf()).toEqual(['sent'])
  })

  test('a retry after "may have gone through" uses the same key again', async () => {
    answerFinish = () => undefined
    expect(await enrolApprover(invite, enrolling(), 'x')).toEqual({ kind: 'mayHaveGone' })
    const [first] = records.keys()
    answerFinish = (sent) =>
      communityReply(sent, { approver: { approverDid: (sent.payload as Doc).approverDid, subject: PERSONA } })
    expect(await enrolApprover(invite, enrolling(), 'x')).toEqual({ kind: 'enrolled', approverDid: first })
    expect(records.size).toBe(1)
  })

  test('Face ID cancelled: nothing is sent for finish, and the session still ends', async () => {
    keychain.getGenericPassword.mockImplementation(async () => {
      log.push('face id')
      throw new Error('User canceled the operation.')
    })
    const error = await enrolApprover(invite, enrolling(), 'x').catch((e) => e)
    expect(error.reason).toBe('cancelled')
    expect(log).not.toContain('send finish')
    expect(log[log.length - 1]).toBe('session ends')
  })
})

describe('the token and claim code stay secret', () => {
  test('no error, log line or saved record holds them, whichever way it ends', async () => {
    const said: string[] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        said.push(args.map(String).join(' '))
      })
    )
    const errors: unknown[] = []
    const defaultStart = answerStart
    const run = async (changes: () => void) => {
      // Each run from a phone with no approver key yet, against the community's usual answers.
      records.clear()
      keychain.__items.clear()
      now = NOW
      answerStart = defaultStart
      changes()
      const outcome = await enrolApprover(invite, enrolling(), 'x').catch((error) => {
        errors.push(error)
        return undefined
      })
      errors.push(outcome)
    }
    await run(() => undefined)
    await run(() => {
      answerStart = () => undefined
    })
    await run(() => {
      answerStart = (sent) => communityReply(sent, { ...START_ANSWER, expiresAt: '2026-12-03T17:00:00Z' })
    })
    await run(() => {
      jest.mocked(sendToTheCommunity).mockRejectedValueOnce(new Error('network down'))
    })
    for (const link of [
      `https://evil.example/admin/enrol-approver#token=${TOKEN}`,
      // A token that can't be decoded.
      `${SITE}/admin/enrol-approver#token=${TOKEN}%E0%A4%A`,
      'bad',
    ]) {
      await enrolApprover({ link, claimCode: CLAIM }, enrolling(), 'x').catch((error) => errors.push(error))
    }
    spies.forEach((spy) => spy.mockRestore())

    const everything = [
      ...said,
      ...errors.map((error) =>
        error instanceof Error ? `${error.name} ${error.message} ${error.stack ?? ''}` : JSON.stringify(error)
      ),
      JSON.stringify([...records.values()]),
      JSON.stringify([...keychain.__items.values()]),
    ].join('\n')
    expect(errors.length).toBeGreaterThan(4)
    expect(everything).not.toContain(TOKEN)
    expect(everything).not.toContain(CLAIM)
  })
})
