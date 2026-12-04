/**
 * The sender: only a signed document, only to the community it was made for, only while it may still be sent; and the
 * answer's text is read, never JSON already read.
 */
import { DeviceEventEmitter, Platform } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'
import { VTA_UNLINK_BEGUN_EVENT, VTA_UNLINK_OVER_EVENT } from '../module/unlinkEvent'
import { newThrowawayKey, SIGN_IN_POST_TIMEOUT_MS, type SignInDidDocument } from '../module/oobSignIn'
import { vtaAgent } from '../module/vtaAgent'
import { ApproverKeys } from '../vtcApprover/approverKey'
import {
  CommunityReader,
  OutcomeUnknown,
  READ_COMMUNITY_TIMEOUT_MS,
  sendToTheCommunity,
  type Sending,
} from '../vtcApprover/communityPost'
import { agentRefuses } from '../vtcApprover/gate'
import { holdCount, refreshHolds } from '../vtcApprover/holds'
import { lockCount } from '../vtcApprover/lockCount'
import { aboutSigned, markSigned, signedOnce } from '../vtcApprover/signedDocument'
import { setVtcApproverEnabled, VTC_APPROVER_REMOTE_OFF } from '../vtcApprover/vtcApproverFlag'

const mockFetch = jest.fn()
let mockHasFetch = true
jest.mock('expo/fetch', () => ({
  get fetch() {
    if (!mockHasFetch) throw new Error('no native module')
    return mockFetch
  },
}))
jest.mock('../module/vtaAgent', () => ({ vtaAgent: { getState: jest.fn(), hasAgent: jest.fn() } }))
jest.mock('react-native-keychain', () => ({
  ACCESS_CONTROL: {},
  ACCESSIBLE: {},
  STORAGE_TYPE: {},
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}))

const realConstants = Platform.constants
const setPhone = (os = 'ios', interfaceIdiom = 'phone') => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os })
  Object.defineProperty(Platform, 'constants', {
    configurable: true,
    get: () => ({ ...realConstants, interfaceIdiom }),
  })
}

const VTC = 'did:webvh:QmCommScid:vtc.example.com'
const ME = 'did:web:me.example'
const VTA = 'did:web:vta.example'
const URL_ = 'https://vtc.example.com/v1/trust-tasks'
const NOW = Date.parse('2026-12-03T18:00:00Z')
const community: SignInDidDocument = {
  id: VTC,
  service: [{ type: 'TrustTaskHTTPS', serviceEndpoint: 'https://vtc.example.com/v1' }],
}
const once = () => signedOnce(newThrowawayKey(), { recipient: VTC, x: { y: 1 } }, 'authentication', VTC)
let signed = once()
const byIdentity = (about: Record<string, unknown> = {}) =>
  markSigned(
    { recipient: VTC, proof: { proofValue: 'z1' } },
    {
      communityDid: VTC,
      identityDid: ME,
      vtaDid: VTA,
      approver: { did: 'did:key:z6MkA', use: 'stepUp' },
      locks: lockCount(),
      holds: holdCount(),
      ...about,
    }
  )

const keys = new ApproverKeys({
  list: async () => [],
  dids: async () => [],
  put: async () => undefined,
  remove: async () => undefined,
})
const assertUsable = jest.spyOn(keys, 'assertUsable')
const readsAs = (read: (did: string) => Promise<SignInDidDocument>) =>
  Object.assign(new CommunityReader({} as never), { read: jest.fn(read) })
const sending = (changes: Partial<Sending> = {}): Sending => ({
  communities: readsAs(async () => community),
  keys,
  ...changes,
})
const answering = (text: string, rest: Record<string, unknown> = {}) => {
  const json = jest.fn(async () => JSON.parse(text))
  mockFetch.mockImplementation(async () => ({ text: async () => text, json, ...rest }))
  return json
}
const errorOf = (result: Promise<unknown>) =>
  result.then(
    () => 'sent' as never,
    (error) => error
  )
const LINKED = [{ vtaDid: VTA }]

/** The holds start held until the stored links are read once: these agents are linked. */
beforeAll(async () => {
  expect(await refreshHolds({ links: async () => LINKED, refusedNow: () => false }, { endForAgent: jest.fn() })).toBe(
    true
  )
})

const state = (changes: Record<string, unknown> = {}) =>
  (vtaAgent.getState as jest.Mock).mockReturnValue({ link: { kind: 'linked', vtaDid: VTA }, ...changes })

beforeEach(() => {
  jest.clearAllMocks()
  assertUsable.mockResolvedValue(undefined)
  ;(vtaAgent.hasAgent as jest.Mock).mockReturnValue(true)
  setPhone()
  signed = once()
  mockHasFetch = true
  setVtcApproverEnabled(true)
  state()
  answering('{}')
})
afterEach(() => {
  setVtcApproverEnabled(false)
  VTC_APPROVER_REMOTE_OFF.off = false
  jest.useRealTimers()
})

test('sends to the address the community publishes now, and to no other, and answers what came', async () => {
  const json = answering('{"a":{"b":1}}')
  const communities = readsAs(async () => community)
  expect(await sendToTheCommunity(signed, sending({ communities }))).toEqual({ a: { b: 1 } })
  expect(communities.read).toHaveBeenCalledWith(VTC)
  expect(mockFetch).toHaveBeenCalledWith(URL_, {
    method: 'POST',
    body: JSON.stringify(signed),
    headers: { 'content-type': 'application/json' },
    redirect: 'error',
    credentials: 'omit',
    signal: expect.anything(),
  })
  expect(json).not.toHaveBeenCalled()
})

describe('once sending has begun, a failure is not "not sent"', () => {
  test.each([
    ['the connection failed, or a redirect was refused', () => mockFetch.mockRejectedValue(new Error('network'))],
    ['a platform followed a redirect all the same', () => answering('{}', { redirected: true })],
    ['the answer was not JSON', () => answering('<html>')],
    ['the answer names a member twice', () => answering('{"a":1,"a":2}')],
    ['the answer has a number outside the safe integer range', () => answering('{"a":9007199254740993}')],
  ])('%s', async (_name, arrange) => {
    arrange()
    const error = await errorOf(sendToTheCommunity(signed, sending()))
    expect(error).toBeInstanceOf(OutcomeUnknown)
    expect(error.because).toBeInstanceOf(Error)
  })

  test('why an answer was not read is kept', async () => {
    answering('{"a":1,"a":2}')
    expect((await errorOf(sendToTheCommunity(signed, sending()))).because).toMatchObject({ reason: 'duplicateMember' })
  })

  test('a small difference in the address the answer came from changes nothing', async () => {
    answering('{"ok":true}', { url: `${URL_}/`, redirected: false })
    expect(await sendToTheCommunity(signed, sending())).toEqual({ ok: true })
  })

  const givesUp = async () => {
    jest.useFakeTimers()
    const outcome = errorOf(sendToTheCommunity(signed, sending()))
    for (let i = 0; i < 100; i++) await Promise.resolve()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(SIGN_IN_POST_TIMEOUT_MS)
    const error = await outcome
    expect(error).toBeInstanceOf(OutcomeUnknown)
    expect(error.because).toEqual(new Error('no answer in time'))
    expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  }
  test('gives up in time when no answer begins', async () => {
    mockFetch.mockImplementation(() => new Promise(() => undefined))
    await givesUp()
  })
  test('gives up in time when the answer begins and never ends', async () => {
    mockFetch.mockImplementation(async () => ({ text: () => new Promise(() => undefined) }))
    await givesUp()
  })
})

test.each([
  ['an answer', '{}'],
  ['an answer that is refused', '<html>'],
])('leaves no timer behind after %s', async (_name, text) => {
  jest.useFakeTimers()
  answering(text)
  await sendToTheCommunity(signed, sending()).catch(() => undefined)
  expect(mockFetch).toHaveBeenCalled()
  expect(jest.getTimerCount()).toBe(0)
})

describe('what is certainly not sent', () => {
  const notSent = async (document: unknown, changes: Partial<Sending> = {}) => {
    const error = await errorOf(sendToTheCommunity(document as never, sending(changes)))
    expect(mockFetch).not.toHaveBeenCalled()
    return error.reason ?? error.message
  }

  test.each([
    ['unsigned', { recipient: VTC }],
    ['with an empty proof', { recipient: VTC, proof: {} }],
    ['a copy of a signed one', { ...signed }],
    ['nothing', undefined],
  ])('a document that is not signed: %s', async (_name, document) => {
    expect(await notSent(document)).toMatch('not signed')
  })

  test('one addressed to another community than it was made for', async () => {
    const elsewhere = signedOnce(newThrowawayKey(), { recipient: 'did:web:else.example' }, 'authentication', VTC)
    expect(await notSent(elsewhere)).toBe('otherCommunity')
  })

  test('when the document read is another’s', async () => {
    const communities = readsAs(async () => ({ ...community, id: 'did:web:else.example' }))
    expect(await notSent(signed, { communities })).toBe('communityUnread')
  })

  test('with keys or a reader that only look like the phone’s own', async () => {
    const noOp = { assertUsable: async () => undefined } as never
    expect(await notSent(signed, { keys: noOp })).toMatch('approver keys')
    const any = { read: async () => community } as never
    expect(await notSent(signed, { communities: any })).toMatch('CommunityReader')
  })

  test('on a phone this is not for', async () => {
    setPhone('ios', 'pad')
    expect(await notSent(signed)).toBe('notAvailable')
  })

  test('what was made before the wallet was locked', async () => {
    DeviceEventEmitter.emit(WALLET_LOCKED_EVENT)
    expect(await notSent(signed)).toBe('locked')
    expect(await notSent(byIdentity({ approver: undefined, locks: lockCount() - 1 }))).toBe('locked')
  })

  test('an agent refuses this phone only when its own link says so', () => {
    state({ link: { kind: 'revoked', vtaDid: VTA } })
    expect(agentRefuses(VTA)).toBe(true)
    expect(agentRefuses('did:web:other.example')).toBe(false)
    state()
    expect(agentRefuses(VTA)).toBe(false)
  })

  test('while its agent is held, and what was made before a hold started', async () => {
    const pair = { token: 'post-1', vtaDid: VTA }
    const before = byIdentity()
    DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
    // Made during the hold: the count matches, the hold itself refuses it.
    expect(await notSent(byIdentity())).toBe('held')
    DeviceEventEmitter.emit(VTA_UNLINK_OVER_EVENT, pair)
    expect(await notSent(byIdentity())).toBe('held')
    expect(await refreshHolds({ links: async () => LINKED, refusedNow: () => false }, { endForAgent: jest.fn() })).toBe(
      true
    )
    // The hold is lifted, but what was made before it started stays refused.
    expect(await notSent(before)).toBe('held')
    expect(await sendToTheCommunity(byIdentity(), sending())).toEqual({})
  })

  test('when the agent that signed it is not this phone’s any more', async () => {
    ;(vtaAgent.hasAgent as jest.Mock).mockReturnValue(false)
    expect(await notSent(byIdentity())).toBe('agentGone')
    expect(vtaAgent.hasAgent).toHaveBeenCalledWith(VTA)
  })

  test.each([
    ['none', []],
    ['another kind', [{ type: 'SignInPortal', serviceEndpoint: 'https://vtc.example.com' }]],
    ['not https', [{ type: 'TrustTaskHTTPS', serviceEndpoint: 'http://vtc.example.com/v1' }]],
  ])('when the community publishes no address: %s', async (_name, service) => {
    expect(await notSent(signed, { communities: readsAs(async () => ({ ...community, service })) })).toBe('noAddress')
  })

  test('when the phone cannot send to one address only', async () => {
    mockHasFetch = false
    expect(await notSent(signed)).toBe('noStrictSender')
  })

  test('when it is switched off, here or by a release, also while the key was looked at', async () => {
    VTC_APPROVER_REMOTE_OFF.off = true
    expect(await notSent(signed)).toBe('off')
    VTC_APPROVER_REMOTE_OFF.off = false
    assertUsable.mockImplementation(async () => setVtcApproverEnabled(false))
    expect(await notSent(byIdentity())).toBe('off')
  })

  test('when the key may not be used any more', async () => {
    assertUsable.mockRejectedValue(new Error('key ended'))
    expect(await notSent(byIdentity())).toBe('key ended')
    expect(assertUsable).toHaveBeenCalledWith({ communityDid: VTC, identityDid: ME }, 'did:key:z6MkA', 'stepUp')
  })

  test.each([
    ['an unlink is under way', { unlinking: true }],
    ['this agent is being unlinked', { unlinkingOthers: { [VTA]: 'unlinking' } }],
    ['this agent refused the phone', { link: { kind: 'revoked', vtaDid: VTA } }],
  ])('when the agent is leaving, also while the key was looked at: %s', async (_name, changes) => {
    assertUsable.mockImplementation(async () => void state(changes))
    expect(await notSent(byIdentity())).toBe('agentLeaving')
  })

  test('when the request expired, also while the key was looked at', async () => {
    let now = NOW
    assertUsable.mockImplementation(async () => void (now += 1000))
    const clock = () => now
    expect(await notSent(byIdentity({ expiresAt: NOW + 1000 }), { clock })).toBe('expired')
    now = NOW
    await sendToTheCommunity(byIdentity({ expiresAt: NOW + 1001 }), sending({ clock }))
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

test('a refusal carries no approver’s statement, so no key is asked about, but its agent is', async () => {
  await sendToTheCommunity(byIdentity({ approver: undefined }), sending())
  expect(assertUsable).not.toHaveBeenCalled()
  state({ unlinking: true })
  expect((await errorOf(sendToTheCommunity(byIdentity({ approver: undefined }), sending()))).reason).toBe(
    'agentLeaving'
  )
})

test('a document is sent once, whatever came of it', async () => {
  mockFetch.mockRejectedValue(new Error('network'))
  expect(await errorOf(sendToTheCommunity(signed, sending()))).toBeInstanceOf(OutcomeUnknown)
  expect((await errorOf(sendToTheCommunity(signed, sending()))).message).toMatch('not signed')
  expect(mockFetch).toHaveBeenCalledTimes(1)
})

test('two sends at once are one', async () => {
  await Promise.all([1, 2].map(() => errorOf(sendToTheCommunity(signed, sending()))))
  expect(mockFetch).toHaveBeenCalledTimes(1)
})

test('one that was certainly not sent may be sent after all', async () => {
  setVtcApproverEnabled(false)
  expect((await errorOf(sendToTheCommunity(signed, sending()))).reason).toBe('off')
  setVtcApproverEnabled(true)
  await sendToTheCommunity(signed, sending())
  expect(mockFetch).toHaveBeenCalledTimes(1)
})

describe('CommunityReader', () => {
  const readerOf = (resolve: jest.Mock) => new CommunityReader({ dids: { resolve } } as never)
  test('never from the cache or this wallet’s own records, and not kept', async () => {
    const resolve = jest.fn(async () => ({ didDocument: { toJSON: () => community } }))
    expect(await readerOf(resolve).read(VTC)).toEqual(community)
    expect(resolve).toHaveBeenCalledWith(VTC, {
      useCache: false,
      persistInCache: false,
      useLocalCreatedDidRecord: false,
    })
  })
  test.each(['did:webs:vtc.example.com:Eabc', 'did:web:vtc.example.com', 'did:key:z6MkA'])(
    'not for %s',
    async (did) => {
      const resolve = jest.fn()
      expect((await errorOf(readerOf(resolve).read(did))).reason).toBe('communityUnread')
      expect(resolve).not.toHaveBeenCalled()
    }
  )
  test.each([
    ['fails', jest.fn(async () => Promise.reject(new Error('offline')))],
    ['answers none', jest.fn(async () => ({ didDocument: null }))],
  ])('when it %s', async (_name, resolve) => {
    expect((await errorOf(readerOf(resolve).read(VTC))).reason).toBe('communityUnread')
  })
  test('when it does not answer in time, and no timer is left behind', async () => {
    jest.useFakeTimers()
    const read = errorOf(readerOf(jest.fn(() => new Promise(() => undefined))).read(VTC))
    jest.advanceTimersByTime(READ_COMMUNITY_TIMEOUT_MS)
    expect((await read).reason).toBe('communityUnread')
    expect(jest.getTimerCount()).toBe(0)
  })
})

test('a signed document cannot be changed, and is not the one the caller keeps', () => {
  expect(Object.isFrozen(signed)).toBe(true)
  expect(Object.isFrozen(signed.x)).toBe(true)
  const mine = { x: 1, proof: { proofValue: 'z1' } }
  markSigned(mine, { communityDid: VTC, locks: 0, holds: 0 })
  expect(Object.isFrozen(mine)).toBe(false)
  expect(aboutSigned(mine)).toBeUndefined()
})

test.each([{}, { proof: undefined }, { proof: {} }, { proof: { proofValue: '' } }, { proof: { proofValue: 1 } }])(
  'nothing without a proof is marked as signed: %j',
  (document) => {
    expect(() => markSigned(document, { communityDid: VTC, locks: 0, holds: 0 })).toThrow('not signed')
  }
)
