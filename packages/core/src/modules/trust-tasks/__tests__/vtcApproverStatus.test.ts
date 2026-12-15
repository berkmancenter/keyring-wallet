/**
 * Whether this phone approves (vtcApprover/approverStatus), run through the real pieces: real approver keys in a faked
 * keychain, a faked agent and a faked community that sign with real Ed25519 keys. A key wrongly deleted locks the
 * person out, so most of these are ways the community's list must not delete one.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { Platform } from 'react-native'
import * as Keychain from 'react-native-keychain'

import { signWithKey, type SignInDidDocument } from '../module/oobSignIn'
import { signInAgentDeps } from '../module/oobSignInAgent'
import { vtaAgent } from '../module/vtaAgent'
import { ApproverKeys } from '../vtcApprover/approverKey'
import { checkApproverStatus, SETTLED_AFTER_MS, type Checking } from '../vtcApprover/approverStatus'
import type { ApproverRecord, ApproverRecordStore } from '../vtcApprover/approverRecords'
import { CommunityReader, sendToTheCommunity } from '../vtcApprover/communityPost'
import { ENROL_TYPE } from '../vtcApprover/enrolRequest'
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
/** When the community signs its replies. */
const REPLIED = '2026-12-03T18:00:00Z'
const SITE = 'https://vtc.example.com'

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
      issuedAt: REPLIED,
      threadId: sent.id,
      payload,
      ...changes,
    },
    key,
    `${VTC}#auth`,
    'authentication'
  )

/** How the faked community answers the list request; replaced per test. */
let answer: (sent: Doc) => unknown | Promise<unknown>

const approver = (did: string, changes: Doc = {}) => ({
  approverDid: did,
  subject: PERSONA,
  enrolledAt: '2026-12-01T00:00:00Z',
  enrolledVia: 'invite',
  ...changes,
})
/** A signed list naming these approvers. */
const listing =
  (...approvers: unknown[]) =>
  (sent: Doc) =>
    communityReply(sent, { approvers })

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

const PLACE = { communityDid: VTC, identityDid: PERSONA, vtaDid: VTA }
const checking = (changes: Partial<Checking> = {}): Checking => ({
  agent: wallet(),
  identity: { vtaDid: VTA, did: PERSONA, contextId: 'ctx', entryId: 'vault_1' },
  communityDid: VTC,
  keys,
  communities: new CommunityReader({
    dids: { resolve: async () => ({ didDocument: { toJSON: () => communityDocument } }) },
  } as never),
  clock: () => NOW,
  ...changes,
})

const LONG_AGO = NOW - SETTLED_AFTER_MS
const sentKey = async (at: number) => {
  const did = await keys.toEnrol(PLACE)
  await keys.markSent(did, at)
  return did
}
const enrolledKey = async () => {
  const did = await sentKey(LONG_AGO)
  await keys.markEnrolled(did)
  return did
}
const stateOf = (did: string) => records.get(did)?.state
const secretKept = () => keychain.__items.size

const realConstants = Platform.constants
beforeEach(() => {
  log = []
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
  keychain.resetGenericPassword.mockImplementation(async ({ service }) => keychain.__items.delete(service))
  jest.mocked(vtaAgent.getState).mockReturnValue({ link: { kind: 'linked', vtaDid: VTA } } as never)
  jest.mocked(vtaAgent.hasAgent).mockReturnValue(true)
  jest.mocked(vtaAgent.withAgentSession).mockImplementation(async (_agent, _vtaDid, use) => {
    log.push('session opens')
    try {
      return await use({ whoAmI: async () => ({}) } as never)
    } finally {
      log.push('session ends')
    }
  })
  jest.mocked(signInAgentDeps).mockReturnValue({
    vta: {
      signTrustTask: jest.fn(async ({ unsignedEnvelope }: { unsignedEnvelope: Doc }) => {
        log.push('agent signs')
        return signWithKey(unsignedEnvelope, personaSecret, `${PERSONA}#key-0`, 'authentication')
      }),
    },
    resolveDid: async () => identityDocument,
  } as never)
  answer = listing()
  jest.mocked(sendToTheCommunity).mockImplementation(async (document) => {
    log.push('send')
    return answer(document as unknown as Doc)
  })
})
afterEach(() => setVtcApproverEnabled(false))

describe('asking', () => {
  test('one list request for this identity, inside one session, with no Face ID', async () => {
    await enrolledKey()
    await checkApproverStatus(checking())
    expect(log).toEqual(['links read', 'session opens', 'agent signs', 'send', 'session ends'])
    const [request] = jest.mocked(sendToTheCommunity).mock.calls[0] as unknown as [Doc]
    expect(request).toMatchObject({ type: ENROL_TYPE.list, payload: { subject: PERSONA } })
    expect(keychain.getGenericPassword).not.toHaveBeenCalled()
  })

  test('with no key sent or enrolled there is nothing to ask', async () => {
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: true })
    const made = await keys.toEnrol(PLACE)
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: true })
    expect(stateOf(made)).toBe('made')
    expect(log).toEqual([])
  })
})

describe('what the list settles', () => {
  test('an enrolled key on the list stays', async () => {
    const did = await enrolledKey()
    answer = listing(approver('did:key:z6MkOther'), approver(did, { label: 'phone', lastUsedAt: REPLIED }))
    expect(await checkApproverStatus(checking())).toEqual({ approves: true, checked: true })
    expect(stateOf(did)).toBe('enrolled')
  })

  test('a sent key on the list is enrolled, however long ago it was sent', async () => {
    for (const at of [NOW, LONG_AGO]) {
      records.clear()
      const did = await sentKey(at)
      answer = listing(approver(did))
      expect(await checkApproverStatus(checking())).toEqual({ approves: true, checked: true })
      expect(records.get(did)).toEqual({ did, ...PLACE, state: 'enrolled' })
    }
  })

  test('an enrolled key not on the list is deleted, its secret too', async () => {
    const did = await enrolledKey()
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: true })
    expect(stateOf(did)).toBeUndefined()
    expect(secretKept()).toBe(0)
  })

  test('a sent key not on the list is deleted only a day after it was sent, to the millisecond', async () => {
    const did = await sentKey(LONG_AGO + 1)
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: true })
    expect(stateOf(did)).toBe('sent')
    expect(secretKept()).toBe(1)

    await keys.markSent(did, LONG_AGO)
    await checkApproverStatus(checking())
    expect(stateOf(did)).toBeUndefined()
    expect(secretKept()).toBe(0)
  })

  test('keys for another identity or community are left alone', async () => {
    const others = [
      { ...PLACE, identityDid: 'did:web:other.example' },
      { ...PLACE, communityDid: 'did:web:other-community.example' },
    ]
    for (const place of others)
      await keys.markEnrolled(await keys.toEnrol(place).then(async (d) => (await keys.markSent(d), d)))
    await enrolledKey()
    await checkApproverStatus(checking())
    expect(
      [...records.values()].map(({ communityDid, identityDid, state }) => [communityDid, identityDid, state])
    ).toEqual(others.map(({ communityDid, identityDid }) => [communityDid, identityDid, 'enrolled']))
  })

  test('a key whose secret can’t be deleted now is never used again', async () => {
    const did = await enrolledKey()
    keychain.resetGenericPassword.mockResolvedValue(false)
    expect((await checkApproverStatus(checking())).approves).toBe(false)
    expect(records.get(did)).toMatchObject({ state: 'ended', endedBy: 'revoked' })
  })
})

describe('when the key was sent is not certain, it is kept', () => {
  test.each([
    ['in the future, as the phone’s clock moved', NOW + SETTLED_AFTER_MS],
    ['at no time kept', undefined],
    ['at null, which counts as 1970', null],
    ['at something that is not a time', 'yesterday'],
  ])('%s', async (_name, sentAt) => {
    const did = await sentKey(LONG_AGO)
    records.set(did, { ...records.get(did)!, sentAt: sentAt as never })
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: true })
    expect(stateOf(did)).toBe('sent')
  })

  test('the community’s time counts, not this phone’s: a phone clock far ahead deletes nothing', async () => {
    const did = await sentKey(NOW - 60_000)
    await checkApproverStatus(checking({ clock: () => NOW + 30 * SETTLED_AFTER_MS }))
    expect(log).toContain('send')
    expect(stateOf(did)).toBe('sent')
  })

  test.each([
    ['no time', null],
    ['something that is not a time', 'soon'],
  ])('the community signs %s', async (_name, issuedAt) => {
    const did = await sentKey(LONG_AGO)
    answer = (sent) => communityReply(sent, { approvers: [] }, { issuedAt })
    await checkApproverStatus(checking())
    expect(log).toContain('send')
    expect(stateOf(did)).toBe('sent')
  })
})

describe('a change while the list is asked for wins over the list', () => {
  test('a setup that finishes meanwhile keeps its key', async () => {
    const did = await sentKey(LONG_AGO)
    answer = async (sent) => {
      const before = communityReply(sent, { approvers: [] })
      await keys.markSent(did, NOW)
      await keys.markEnrolled(did)
      return before
    }
    expect(await checkApproverStatus(checking())).toEqual({ approves: true, checked: true })
    expect(stateOf(did)).toBe('enrolled')
    expect(secretKept()).toBe(1)
  })

  test('a setup that starts again meanwhile keeps its key', async () => {
    const did = await sentKey(LONG_AGO)
    answer = async (sent) => {
      await keys.markSent(did, NOW)
      return communityReply(sent, { approvers: [] })
    }
    await checkApproverStatus(checking())
    expect(records.get(did)).toMatchObject({ state: 'sent', sentAt: NOW })
    expect(secretKept()).toBe(1)
  })

  test('a key ended meanwhile is not enrolled by the list', async () => {
    const did = await sentKey(NOW)
    answer = async (sent) => {
      await keys.end(did, 'left')
      return communityReply(sent, { approvers: [approver(did)] })
    }
    expect((await checkApproverStatus(checking())).approves).toBe(false)
    expect(records.get(did)).toMatchObject({ state: 'ended', endedBy: 'left' })
  })
})

describe('anything but a whole list the community signed changes nothing', () => {
  const error = { type: 'https://trusttasks.org/spec/trust-task-error/0.1' }
  const other = (n: number) => approver(`did:key:z6MkOther${n}`)
  test.each<[string, (sent: Doc) => unknown]>([
    ['no reply', () => undefined],
    ['an unsigned list', (sent) => ({ ...communityReply(sent, { approvers: [] }), proof: null })],
    ['a list someone else signed', (sent) => communityReply(sent, { approvers: [] }, {}, otherSecret)],
    ['a list for another request', (sent) => communityReply(sent, { approvers: [] }, { threadId: 'urn:uuid:old' })],
    ['a signed error', (sent) => communityReply(sent, { code: 'x', message: 'no' }, error)],
    ['a signed error that carries a list', (sent) => communityReply(sent, { approvers: [] }, error)],
    ['a reply with no list', (sent) => communityReply(sent, {})],
    ['a list that is not one', (sent) => communityReply(sent, { approvers: {} })],
    ['a list that says it goes on', (sent) => communityReply(sent, { approvers: [], nextCursor: 'p2' })],
    ['a list longer than a community keeps', listing(...[1, 2, 3, 4, 5, 6].map(other))],
    ['a list with an entry that is not one', listing(other(1), 'did:key:z6MkOther2')],
    ['a list with an entry that names no key', listing({ ...other(1), approverDid: null })],
    ['a list that names another identity', listing(approver('did:key:z6MkX', { subject: 'did:web:other.example' }))],
    ['a list with a revoked entry', listing(approver('did:key:z6MkX', { revokedAt: REPLIED }))],
  ])('%s', async (_name, reply) => {
    const enrolled = await enrolledKey()
    answer = reply
    expect(await checkApproverStatus(checking())).toEqual({ approves: true, checked: false })
    expect(log).toContain('send')
    expect(stateOf(enrolled)).toBe('enrolled')

    records.clear()
    const sent = await sentKey(LONG_AGO)
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: false })
    expect(stateOf(sent)).toBe('sent')
  })

  test('this phone’s key listed as revoked is neither enrolled nor deleted', async () => {
    const did = await sentKey(LONG_AGO)
    answer = listing(approver(did, { revokedAt: REPLIED }))
    expect(await checkApproverStatus(checking())).toEqual({ approves: false, checked: false })
    expect(stateOf(did)).toBe('sent')
  })

  test('the stored links can’t be read, or the agent or community can’t be reached', async () => {
    const did = await enrolledKey()
    const kept = { approves: true, checked: false }
    expect(await checkApproverStatus(checking({ agent: wallet(false) }))).toEqual(kept)
    expect(log).toEqual(['links read'])
    answer = () => Promise.reject(new Error('network down'))
    expect(await checkApproverStatus(checking())).toEqual(kept)
    jest.mocked(vtaAgent.withAgentSession).mockRejectedValue(new Error('unreachable'))
    expect(await checkApproverStatus(checking())).toEqual(kept)
    expect(stateOf(did)).toBe('enrolled')
  })
})
