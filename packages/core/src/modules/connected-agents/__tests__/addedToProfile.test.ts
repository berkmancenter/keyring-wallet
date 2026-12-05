/**
 * What this phone added to the profile this session (`addedToProfile.ts`): per memory, by key; the same snapshot until
 * something changes; listeners told of each change; and all of it forgotten when the wallet locks.
 */
import { DeviceEventEmitter } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'
import { addedToProfileKeys, markAddedToProfile, resetAddedToProfile, subscribeAddedToProfile } from '../addedToProfile'

const MEMORY = 'keyring-memory-educat1on'
const OTHER = 'keyring-memory-0ther0000'

afterEach(() => resetAddedToProfile())

describe('addedToProfile', () => {
  it('records a key per memory, and only for that memory', () => {
    markAddedToProfile(MEMORY, 'user/diet')
    expect(addedToProfileKeys(MEMORY).has('user/diet')).toBe(true)
    // CONTROL: another memory, and another key, are not recorded.
    expect(addedToProfileKeys(OTHER).has('user/diet')).toBe(false)
    expect(addedToProfileKeys(MEMORY).has('user/other')).toBe(false)
  })

  it('keeps the same snapshot until a key is added, and tells its listeners once per change', () => {
    const listener = jest.fn()
    const stop = subscribeAddedToProfile(listener)
    const before = addedToProfileKeys(MEMORY)
    expect(addedToProfileKeys(MEMORY)).toBe(before)
    markAddedToProfile(MEMORY, 'user/diet')
    expect(listener).toHaveBeenCalledTimes(1)
    const after = addedToProfileKeys(MEMORY)
    expect(after).not.toBe(before)
    expect(before.has('user/diet')).toBe(false)
    // The same key again changes nothing.
    markAddedToProfile(MEMORY, 'user/diet')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(addedToProfileKeys(MEMORY)).toBe(after)
    stop()
    markAddedToProfile(MEMORY, 'user/two')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('a wallet lock forgets everything added', () => {
    const listener = jest.fn()
    const stop = subscribeAddedToProfile(listener)
    markAddedToProfile(MEMORY, 'user/diet')
    markAddedToProfile(OTHER, 'user/food')
    DeviceEventEmitter.emit(WALLET_LOCKED_EVENT, 'test')
    expect(addedToProfileKeys(MEMORY).size).toBe(0)
    expect(addedToProfileKeys(OTHER).size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(3)
    stop()
  })

  it('CONTROL: another event forgets nothing', () => {
    markAddedToProfile(MEMORY, 'user/diet')
    DeviceEventEmitter.emit('SomethingElse')
    expect(addedToProfileKeys(MEMORY).has('user/diet')).toBe(true)
  })
})
