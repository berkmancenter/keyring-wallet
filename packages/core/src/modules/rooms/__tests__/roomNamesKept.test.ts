/**
 * The names members give themselves in a room, kept in memory for the run so the room's other screens can use them.
 * Kept per service and per room, and forgotten when the wallet locks.
 */
import { DeviceEventEmitter } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'
import { keepRoomNames, keptRoomNames, resetRoomNames } from '../roomNames'

const ROOM = 'did:webvh:r:one'
const NAMES = new Map([['did:peer:2.river', 'River']])

afterEach(() => resetRoomNames())

describe('room names kept for the run', () => {
  test('kept per service and per room', () => {
    const service = {}
    keepRoomNames(service, ROOM, NAMES)
    expect(keptRoomNames(service, ROOM).get('did:peer:2.river')).toBe('River')
    // control: another room, or another service (another agent), has none.
    expect(keptRoomNames(service, 'did:webvh:r:two').size).toBe(0)
    expect(keptRoomNames({}, ROOM).size).toBe(0)
  })

  // control: not listening for the lock leaves the names in memory, and this fails.
  test('a wallet lock forgets them', () => {
    const service = {}
    keepRoomNames(service, ROOM, NAMES)
    DeviceEventEmitter.emit(WALLET_LOCKED_EVENT)
    expect(keptRoomNames(service, ROOM).size).toBe(0)
  })
})
