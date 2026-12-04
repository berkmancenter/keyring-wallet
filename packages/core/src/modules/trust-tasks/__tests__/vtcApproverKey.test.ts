/**
 * The approver keys over a faked react-native-keychain: one for each place, behind the current Face ID, used only in
 * the state it is for, never replaced or deleted by itself.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'
import { DeviceEventEmitter, Platform } from 'react-native'
import * as Keychain from 'react-native-keychain'

import { VTA_UNLINK_BEGUN_EVENT, VTA_UNLINK_OVER_EVENT } from '../module/unlinkEvent'
import { ApproverKeys } from '../vtcApprover/approverKey'
import { approverKeysAvailable } from '../vtcApprover/availability'
import { GenericRecordsApproverStore, type ApproverRecord } from '../vtcApprover/approverRecords'
import { acceptTicket, noteAccepted, refreshHolds } from '../vtcApprover/holds'

jest.mock('react-native-keychain', () => {
  const items = new Map<string, { username: string; password: string; options: Record<string, unknown> }>()
  return {
    __items: items,
    ACCESS_CONTROL: { BIOMETRY_CURRENT_SET: 'BiometryCurrentSet', BIOMETRY_ANY: 'BiometryAny' },
    ACCESSIBLE: {
      WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'AccessibleWhenPasscodeSetThisDeviceOnly',
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
    },
    STORAGE_TYPE: { AES_GCM: 'KeystoreAESGCM' },
    setGenericPassword: jest.fn(),
    getGenericPassword: jest.fn(),
    resetGenericPassword: jest.fn(),
  }
})

const mock = Keychain as unknown as {
  __items: Map<string, { username: string; password: string; options: Record<string, unknown> }>
  setGenericPassword: jest.Mock
  getGenericPassword: jest.Mock
  resetGenericPassword: jest.Mock
}

/** The wallet's record store, as far as the records use it. */
function walletAgent() {
  let nextId = 0
  const records: { id: string; content: unknown; tags: Record<string, string> }[] = []
  return {
    records,
    genericRecords: {
      // Copies, as a real store answers: a change counts only once it is written.
      findAllByQuery: async (query: Record<string, string>) =>
        records
          .filter(({ tags }) => Object.entries(query).every(([name, value]) => tags[name] === value))
          .map((record) => ({
            ...JSON.parse(JSON.stringify(record)),
            getTag: (name: string) => record.tags[name],
          })),
      save: async (record: { content: unknown; tags: Record<string, string> }) => {
        records.push({ id: String(nextId++), ...record })
      },
      update: async (record: { id: string; content: unknown }) => {
        const kept = records.find(({ id }) => id === record.id)
        if (kept) kept.content = JSON.parse(JSON.stringify(record.content))
      },
      delete: async (record: { id: string }) => {
        records.splice(
          records.findIndex(({ id }) => id === record.id),
          1
        )
      },
    },
  }
}

const LINKED = [{ vtaDid: 'did:web:vta.example' }, { vtaDid: 'did:web:vta2.example' }]

/** Every agent is held until the stored links are read once and it has let this phone in: these have. */
beforeAll(async () => {
  expect(await refreshHolds(async () => LINKED, { endForAgent: jest.fn() })).toBe(true)
  for (const { vtaDid } of LINKED) expect(noteAccepted(acceptTicket(vtaDid))).toEqual(expect.any(Function))
})

const PLACE = {
  communityDid: 'did:web:community.example',
  identityDid: 'did:web:me.example',
  vtaDid: 'did:web:vta.example',
}
const BYTES = new Uint8Array(64).fill(1)

let agent: ReturnType<typeof walletAgent>
let store: GenericRecordsApproverStore
let keys: ApproverKeys
const realOS = Platform.OS
const realConstants = Platform.constants
const setOS = (os: string, interfaceIdiom = 'phone') => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os })
  Object.defineProperty(Platform, 'constants', {
    configurable: true,
    get: () => ({ ...realConstants, interfaceIdiom }),
  })
}

beforeEach(() => {
  setOS('ios')
  mock.__items.clear()
  jest.clearAllMocks()
  mock.setGenericPassword.mockImplementation(async (username, password, options) => {
    mock.__items.set(options.service, { username, password, options })
    return { service: options.service, storage: 'keychain' }
  })
  mock.getGenericPassword.mockImplementation(async ({ service }) => mock.__items.get(service) ?? false)
  mock.resetGenericPassword.mockImplementation(async ({ service }) => {
    mock.__items.delete(service)
    return true
  })
  agent = walletAgent()
  store = new GenericRecordsApproverStore(agent as never)
  keys = new ApproverKeys(store)
})
afterAll(() => setOS(realOS))

const serviceOf = (did: string) => `keyring.vtc-approver.${did.slice(8)}`
const stateOf = async (did: string) => (await store.list()).find((r) => r.did === did)?.state
const enrolled = async (place = PLACE) => {
  const did = await keys.toEnrol(place)
  await keys.markSent(did)
  await keys.markEnrolled(did)
  return did
}
const reasonOf = (result: Promise<unknown>) =>
  result.then(
    () => 'done',
    (error) => error.reason ?? error
  )

describe('making a key', () => {
  test('behind the current Face ID, on this phone only, never in a backup', async () => {
    const did = await keys.toEnrol(PLACE)
    expect(did).toMatch(/^did:key:z6Mk/)
    const item = mock.__items.get(serviceOf(did))!
    expect(item.password).toMatch(/^[0-9a-f]{64}$/)
    expect(item.options).toEqual({
      service: serviceOf(did),
      accessControl: 'BiometryCurrentSet',
      accessible: 'AccessibleWhenPasscodeSetThisDeviceOnly',
    })
  })

  test('the record holds no secret, and the name says nothing of the community', async () => {
    const did = await keys.toEnrol(PLACE)
    expect(await store.list()).toEqual([{ did, ...PLACE, state: 'made' }])
    expect(JSON.stringify(agent.records)).not.toContain(mock.__items.get(serviceOf(did))!.password)
    expect([...mock.__items.keys()].join()).not.toMatch(/community|me\.example/)
  })

  test('another community, or another identity, has another key', async () => {
    const dids = [
      await keys.toEnrol(PLACE),
      await keys.toEnrol({ ...PLACE, communityDid: 'did:web:other.example' }),
      await keys.toEnrol({ ...PLACE, identityDid: 'did:web:me2.example' }),
    ]
    expect(new Set(dids).size).toBe(3)
  })

  test('two asks at once make one key', async () => {
    const [a, b] = await Promise.all([keys.toEnrol(PLACE), new ApproverKeys(store).toEnrol(PLACE)])
    expect(a).toBe(b)
    expect(mock.__items.size).toBe(1)
  })

  test.each(['made', 'sent'] as const)('one that did not finish (%s) is used again', async (state) => {
    const did = await keys.toEnrol(PLACE)
    if (state === 'sent') await keys.markSent(did)
    expect(await keys.toEnrol(PLACE)).toBe(did)
    expect(mock.setGenericPassword).toHaveBeenCalledTimes(1)
  })

  test('one that did not finish follows the identity to another agent', async () => {
    const did = await keys.toEnrol(PLACE)
    expect(await keys.toEnrol({ ...PLACE, vtaDid: 'did:web:vta2.example' })).toBe(did)
    await keys.endForAgent(PLACE.vtaDid)
    expect(await stateOf(did)).toBe('made')
    await keys.endForAgent('did:web:vta2.example')
    expect(await stateOf(did)).toBe('ended')
  })

  test('one in use follows the identity to another agent', async () => {
    const did = await enrolled()
    const other = await enrolled({ ...PLACE, identityDid: 'did:web:me2.example' })
    await keys.heldBy(PLACE.identityDid, 'did:web:vta2.example')
    await keys.endForAgent(PLACE.vtaDid)
    expect([await stateOf(did), await stateOf(other)]).toEqual(['enrolled', 'ended'])
    await keys.endForAgent('did:web:vta2.example')
    expect(await stateOf(did)).toBe('ended')
  })

  test('asking to enrol where one is in use also says which agent holds the identity', async () => {
    const did = await enrolled()
    expect(await reasonOf(keys.toEnrol({ ...PLACE, vtaDid: 'did:web:vta2.example' }))).toBe('exists')
    expect((await store.list())[0]).toEqual({ did, ...PLACE, vtaDid: 'did:web:vta2.example', state: 'enrolled' })
  })

  test('an ended key keeps the agent it ended with', async () => {
    const did = await enrolled()
    await keys.end(did, 'left')
    await keys.heldBy(PLACE.identityDid, 'did:web:vta2.example')
    expect((await store.list())[0].vtaDid).toBe(PLACE.vtaDid)
  })

  test('a key and a record that could both not be handled say why the key was not kept', async () => {
    mock.setGenericPassword.mockResolvedValue(false)
    jest.spyOn(store, 'remove').mockRejectedValue(new Error('store closed'))
    expect(await reasonOf(keys.toEnrol(PLACE))).toBe('unavailable')
  })

  test('one in use is not replaced; one that ended may be followed by another', async () => {
    const did = await enrolled()
    expect(await reasonOf(keys.toEnrol(PLACE))).toBe('exists')
    await keys.end(did, 'lost')
    expect(await keys.toEnrol(PLACE)).not.toBe(did)
    expect(await stateOf(did)).toBe('ended')
  })

  test.each([
    ['refused', async () => Promise.reject(new Error('no biometrics'))],
    ['answered with nothing', async () => false],
  ])('a key that could not be stored leaves no record: %s', async (_name, answer) => {
    mock.setGenericPassword.mockImplementation(answer)
    expect(await reasonOf(keys.toEnrol(PLACE))).toBe('unavailable')
    expect(await store.list()).toEqual([])
  })

  test('a record that could not be kept makes no key', async () => {
    jest.spyOn(store, 'put').mockRejectedValue(new Error('store closed'))
    expect(await reasonOf(keys.toEnrol(PLACE))).toEqual(new Error('store closed'))
    expect(mock.setGenericPassword).not.toHaveBeenCalled()
  })
})

describe('which phones', () => {
  test.each([
    ['android', 'phone'],
    ['ios', 'pad'],
    ['ios', 'mac'],
    ['ios', 'unknown'],
  ])('iPhone only, not %s %s: nothing is made or read', async (os, idiom) => {
    const did = await enrolled()
    jest.clearAllMocks()
    setOS(os, idiom)
    expect(approverKeysAvailable()).toBe(false)
    expect(await reasonOf(keys.toEnrol({ ...PLACE, communityDid: 'did:web:other.example' }))).toBe('notAvailable')
    expect(await reasonOf(keys.signer(PLACE, did, 'stepUp', 'Approve'))).toBe('notAvailable')
    expect(mock.setGenericPassword).not.toHaveBeenCalled()
    expect(mock.getGenericPassword).not.toHaveBeenCalled()
  })
})

describe('signing', () => {
  test('reads the key through Face ID, and signs with the key its name promises', async () => {
    const did = await enrolled()
    const { sign } = await keys.signer(PLACE, did, 'stepUp', 'Approve')
    expect(mock.getGenericPassword).not.toHaveBeenCalled()
    const signature = await sign(BYTES)
    expect(mock.getGenericPassword).toHaveBeenCalledWith({
      service: serviceOf(did),
      accessControl: 'BiometryCurrentSet',
      authenticationPrompt: { title: 'Approve' },
    })
    const publicKey = TypedArrayEncoder.fromBase58(did.slice('did:key:z'.length)).slice(2)
    expect(ed25519.verify(signature, BYTES, publicKey)).toBe(true)
  })

  test('each signature asks again', async () => {
    const { sign } = await keys.signer(PLACE, await enrolled(), 'stepUp', 'Approve')
    await sign(BYTES)
    await sign(BYTES)
    expect(mock.getGenericPassword).toHaveBeenCalledTimes(2)
  })

  test('a key approves only once bound, and is enrolled with only once marked as sent', async () => {
    const did = await keys.toEnrol(PLACE)
    const may = async () => [
      await reasonOf(keys.signer(PLACE, did, 'stepUp', 'x')),
      await reasonOf(keys.signer(PLACE, did, 'enrol', 'x')),
    ]
    expect(await may()).toEqual(['notUsable', 'notUsable'])
    await keys.markSent(did)
    expect(await may()).toEqual(['notUsable', 'done'])
    await keys.markEnrolled(did)
    expect(await may()).toEqual(['done', 'notUsable'])
    await keys.end(did, 'revoked')
    expect(await may()).toEqual(['notUsable', 'notUsable'])
  })

  test('one that ends while the screen is open does not sign', async () => {
    const did = await enrolled()
    const { sign } = await keys.signer(PLACE, did, 'stepUp', 'Approve')
    await keys.endForAgent(PLACE.vtaDid)
    expect(await reasonOf(sign(BYTES))).toBe('notUsable')
    expect(mock.getGenericPassword).not.toHaveBeenCalled()
  })

  test('one that ends while Face ID is on screen does not sign', async () => {
    const did = await enrolled()
    const { sign } = await keys.signer(PLACE, did, 'stepUp', 'Approve')
    mock.getGenericPassword.mockImplementation(async ({ service }) => {
      await keys.end(did, 'revoked')
      return mock.__items.get(service)
    })
    expect(await reasonOf(sign(BYTES))).toBe('notUsable')
  })

  describe('while its agent is held', () => {
    const lift = async (pair: { token: string; vtaDid: string }) => {
      DeviceEventEmitter.emit(VTA_UNLINK_OVER_EVENT, pair)
      expect(await refreshHolds(async () => LINKED, keys)).toBe(true)
    }

    test('it signs nothing, and signs again once the hold is lifted', async () => {
      const did = await enrolled()
      const pair = { token: 'key-1', vtaDid: PLACE.vtaDid }
      DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
      expect(await reasonOf(keys.assertUsable(PLACE, did, 'stepUp'))).toBe('held')
      expect(await reasonOf(keys.signer(PLACE, did, 'stepUp', 'x'))).toBe('held')
      await lift(pair)
      expect(await reasonOf(keys.signer(PLACE, did, 'stepUp', 'x'))).toBe('done')
      // Held, not ended.
      expect((await store.list())[0].state).toBe('enrolled')
    })

    test('a hold that starts while Face ID is up stops the signature, even once lifted', async () => {
      const did = await enrolled()
      const pair = { token: 'key-2', vtaDid: PLACE.vtaDid }
      const { sign } = await keys.signer(PLACE, did, 'stepUp', 'Approve')
      mock.getGenericPassword.mockImplementation(async ({ service }) => {
        DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
        await lift(pair)
        return mock.__items.get(service)
      })
      expect(await reasonOf(sign(BYTES))).toBe('held')
    })

    test('a hold on another agent stops only its own keys', async () => {
      const did = await enrolled()
      const pair = { token: 'key-3', vtaDid: 'did:web:vta2.example' }
      DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
      expect(await reasonOf(keys.assertUsable(PLACE, did, 'stepUp'))).toBe('done')
      await lift(pair)
    })
  })

  test.each([
    ['after signing', async () => undefined, 'done'],
    ['when the key ends meanwhile', async (did: string) => keys.end(did, 'revoked'), 'notUsable'],
  ])('the secret is cleared from memory %s', async (_name, meanwhile, outcome) => {
    const did = await enrolled()
    const secret = mock.__items.get(serviceOf(did))!.password
    const { sign } = await keys.signer(PLACE, did, 'stepUp', 'Approve')
    mock.getGenericPassword.mockImplementation(async ({ service }) => {
      await meanwhile(did)
      return mock.__items.get(service)
    })
    const cleared: string[] = []
    const fill = Uint8Array.prototype.fill
    jest.spyOn(Uint8Array.prototype, 'fill').mockImplementation(function (this: Uint8Array, ...args) {
      cleared.push(Array.from(this, (b) => b.toString(16).padStart(2, '0')).join(''))
      return fill.apply(this, args as never)
    })
    expect(await reasonOf(sign(BYTES))).toBe(outcome)
    jest.mocked(Uint8Array.prototype.fill).mockRestore()
    expect(cleared).toContain(secret)
  })

  test.each(['stepUp', 'enrol'] as const)('a key is used only at its own place: %s', async (use) => {
    const did = await keys.toEnrol(PLACE)
    await keys.markSent(did)
    if (use === 'stepUp') await keys.markEnrolled(did)
    expect(await reasonOf(keys.signer(PLACE, did, use, 'x'))).toBe('done')
    for (const other of [{ communityDid: 'did:web:other.example' }, { identityDid: 'did:web:me2.example' }]) {
      expect(await reasonOf(keys.signer({ ...PLACE, ...other }, did, use, 'x'))).toBe('notUsable')
    }
  })

  test('a record with no key says lost; ended, it makes way for a new one', async () => {
    const did = await keys.toEnrol(PLACE)
    mock.__items.delete(serviceOf(did))
    expect(await keys.toEnrol(PLACE)).toBe(did)
    await keys.markSent(did)
    const { sign } = await keys.signer(PLACE, did, 'enrol', 'x')
    expect(await reasonOf(sign(BYTES))).toBe('lost')
    await keys.end(did, 'lost')
    const next = await keys.toEnrol(PLACE)
    expect(next).not.toBe(did)
    await keys.remove(did, 'unreadable')
    expect((await store.list()).map((r) => r.did)).toEqual([next])
  })

  test('a key this phone has no record of is not used', async () => {
    expect(await reasonOf(keys.signer(PLACE, 'did:key:z6MkUnknown', 'stepUp', 'x'))).toBe('notUsable')
  })

  test.each([
    ['cancelled', new Error('User canceled the operation.'), 'cancelled'],
    ['failed', new Error('keychain busy'), 'unavailable'],
  ])('%s', async (_name, error, reason) => {
    const { sign } = await keys.signer(PLACE, await enrolled(), 'stepUp', 'Approve')
    mock.getGenericPassword.mockRejectedValue(error)
    expect(await reasonOf(sign(BYTES))).toBe(reason)
  })

  test.each([
    ['no longer read', undefined],
    ['another key under its name', '07'.repeat(32)],
    ['not a key', 'abcd'],
  ])('lost: %s. It is said, and nothing is made in its place', async (_name, password) => {
    const did = await enrolled()
    const { sign } = await keys.signer(PLACE, did, 'stepUp', 'Approve')
    if (password) mock.__items.get(serviceOf(did))!.password = password
    else mock.__items.delete(serviceOf(did))
    jest.clearAllMocks()
    expect(await reasonOf(sign(BYTES))).toBe('lost')
    expect(mock.setGenericPassword).not.toHaveBeenCalled()
    expect(await stateOf(did)).toBe('enrolled')
  })
})

describe('what is enrolled', () => {
  test('only a bound key, at its own place', async () => {
    const did = await keys.toEnrol(PLACE)
    expect(await keys.enrolledAt(PLACE)).toBeUndefined()
    await keys.markSent(did)
    expect(await keys.enrolledAt(PLACE)).toBeUndefined()
    await keys.markEnrolled(did)
    expect(await keys.enrolledAt(PLACE)).toBe(did)
    expect(await keys.enrolledAt({ ...PLACE, communityDid: 'did:web:other.example' })).toBeUndefined()
    expect(await keys.enrolledAt({ ...PLACE, identityDid: 'did:web:me2.example' })).toBeUndefined()
    await keys.end(did, 'revoked')
    expect(await keys.enrolledAt(PLACE)).toBeUndefined()
  })

  test('only one that was sent can be bound', async () => {
    expect(await reasonOf(keys.markEnrolled(await keys.toEnrol(PLACE)))).toBe('notUsable')
  })

  test('a record of another shape is not read as one', async () => {
    await store.put({ did: 'did:key:z6MkBad', ...PLACE, state: 'ready' } as unknown as ApproverRecord)
    await store.put({ did: 'did:key:z6MkBad2', state: 'enrolled' } as unknown as ApproverRecord)
    expect(await store.list()).toEqual([])
  })
})

describe('ending and deleting', () => {
  test('an agent going ends its keys at once, and deletes none', async () => {
    const mine = await enrolled()
    const others = await enrolled({ ...PLACE, communityDid: 'did:web:other.example', vtaDid: 'did:web:vta2.example' })
    await keys.endForAgent(PLACE.vtaDid)
    expect([await stateOf(mine), await stateOf(others)]).toEqual(['ended', 'enrolled'])
    expect(mock.resetGenericPassword).not.toHaveBeenCalled()
    expect(mock.__items.size).toBe(2)
  })

  test('leaving a community ends its keys only', async () => {
    const mine = await enrolled()
    const others = await enrolled({ ...PLACE, communityDid: 'did:web:other.example' })
    await keys.endForCommunity(PLACE.communityDid)
    expect([await stateOf(mine), await stateOf(others)]).toEqual(['ended', 'enrolled'])
  })

  test('the first reason is kept', async () => {
    const did = await enrolled()
    await keys.end(did, 'revoked')
    await keys.endForAgent(PLACE.vtaDid)
    expect((await store.list())[0].endedBy).toBe('revoked')
  })

  test('only an ended key is deleted, secret and record', async () => {
    const did = await enrolled()
    expect(await reasonOf(keys.remove(did, 'leftThere'))).toBe('notUsable')
    expect(mock.__items.size).toBe(1)
    await keys.end(did, 'left')
    await keys.remove(did, 'leftThere')
    expect(mock.__items.size).toBe(0)
    expect(await store.list()).toEqual([])
  })

  test.each([
    ['refused', async () => Promise.reject(new Error('busy'))],
    ['answered with nothing', async () => false],
  ])('a secret that could not be deleted keeps its record: %s', async (_name, answer) => {
    const did = await enrolled()
    await keys.end(did, 'left')
    mock.resetGenericPassword.mockImplementation(answer)
    expect(await reasonOf(keys.remove(did, 'leftThere'))).toBe('unavailable')
    expect(await stateOf(did)).toBe('ended')
  })

  test.each([
    ['lost', 'unreadable'],
    ['revoked', 'revokedThere'],
    ['agentGone', 'linkGone'],
    ['left', 'leftThere'],
  ] as const)('a key ended by %s is deleted only once that is confirmed: %s', async (why, confirmed) => {
    const did = await enrolled()
    await keys.end(did, why)
    for (const wrong of (['unreadable', 'revokedThere', 'linkGone', 'leftThere'] as const).filter(
      (c) => c !== confirmed
    )) {
      expect(await reasonOf(keys.remove(did, wrong))).toBe('notUsable')
    }
    expect(mock.__items.size).toBe(1)
    await keys.remove(did, confirmed)
    expect(mock.__items.size).toBe(0)
  })

  test('a key in use is not deleted, whatever else its record says', async () => {
    const did = await enrolled()
    const [record] = await store.list()
    await store.put({ ...record, endedBy: 'left' })
    expect(await reasonOf(keys.remove(did, 'leftThere'))).toBe('notUsable')
    expect(mock.__items.size).toBe(1)
  })

  test('one that could not be ended does not keep the others from ending, and it is said', async () => {
    const first = await enrolled()
    const second = await enrolled({ ...PLACE, communityDid: 'did:web:other.example' })
    const put = store.put.bind(store)
    jest.spyOn(store, 'put').mockImplementation(async (record) => {
      if (record.did === first) throw new Error('store busy')
      return put(record)
    })
    expect(await reasonOf(keys.endForAgent(PLACE.vtaDid))).toEqual(new Error('store busy'))
    expect([await stateOf(first), await stateOf(second)]).toEqual(['enrolled', 'ended'])
  })

  test('only a key never sent is given up: one sent may be bound', async () => {
    const did = await keys.toEnrol(PLACE)
    await keys.markSent(did)
    expect(await reasonOf(keys.abandon(did))).toBe('notUsable')
    expect(mock.__items.size).toBe(1)
    const other = await keys.toEnrol({ ...PLACE, communityDid: 'did:web:other.example' })
    await keys.abandon(other)
    expect(mock.__items.has(serviceOf(other))).toBe(false)
  })

  test('deleting one leaves the others, secret and record', async () => {
    const mine = await enrolled()
    const others = await enrolled({ ...PLACE, communityDid: 'did:web:other.example' })
    await keys.end(mine, 'left')
    await keys.remove(mine, 'leftThere')
    expect((await store.list()).map(({ did }) => did)).toEqual([others])
    expect([...mock.__items.keys()]).toEqual([serviceOf(others)])
  })

  test('a wallet reset deletes a key whose record cannot be read, and goes on past one it could not delete', async () => {
    const stuck = await enrolled()
    const unreadable = await enrolled({ ...PLACE, communityDid: 'did:web:other.example' })
    agent.records.find(({ tags }) => tags.did === unreadable)!.content = { what: 'else' }
    mock.resetGenericPassword.mockImplementation(async ({ service }) => {
      if (service === serviceOf(stuck)) return false
      return mock.__items.delete(service)
    })
    expect(await reasonOf(keys.removeAll())).toBe('unavailable')
    expect([...mock.__items.keys()]).toEqual([serviceOf(stuck)])
    expect(agent.records.map(({ tags }) => tags.did)).toEqual([stuck])
  })

  test('a wallet reset deletes every key', async () => {
    await enrolled()
    await keys.toEnrol({ ...PLACE, communityDid: 'did:web:other.example' })
    await keys.removeAll()
    expect(mock.__items.size).toBe(0)
    expect(await store.list()).toEqual([])
  })
})
