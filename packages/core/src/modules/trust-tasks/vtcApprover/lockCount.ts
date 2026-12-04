/**
 * How often the wallet has been locked since the app started. What was made before a lock is not signed or sent after
 * it: whoever unlocks starts again.
 *
 * @module trust-tasks/vtcApprover/lockCount
 */
import { DeviceEventEmitter } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'

let locks = 0
DeviceEventEmitter.addListener(WALLET_LOCKED_EVENT, () => {
  locks++
})

export const lockCount = (): number => locks
