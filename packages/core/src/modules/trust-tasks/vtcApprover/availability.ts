/**
 * iPhone only.
 *
 * @module trust-tasks/vtcApprover/availability
 */
import { Platform, type PlatformIOSStatic } from 'react-native'

export const approverKeysAvailable = (): boolean =>
  Platform.OS === 'ios' && (Platform as PlatformIOSStatic).constants.interfaceIdiom === 'phone'
