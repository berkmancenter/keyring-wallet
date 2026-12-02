/**
 * VRC Biometric Confirmation
 *
 * Handles user confirmation for VRC signing with biometric authentication.
 *
 * CONFIRMATION MODES:
 * 1. UI-only: Shows modal, uses wallet key biometric
 * 2. Hardware signing: Shows modal, then triggers hardware key signing
 *
 * FLOW:
 * 1. Check if biometrics available
 * 2. Show confirmation modal (BiometricConfirmationModal)
 * 3. User confirms → trigger biometric auth
 * 4. For hardware signing: sign VRC content with Secure Enclave / TEE key
 * 5. Send DIDComm notification to counterparty if cancelled/failed
 */

import { Agent } from '@credo-ts/core'
import i18next from 'i18next'
import { AppState, AppStateStatus } from 'react-native'
import Toast from 'react-native-toast-message'

import { LocalStorageKeys } from '../../constants'
import {
  requestBiometricConfirmationUI,
  BiometricConfirmationResponse,
  type BiometricConfirmationCopy,
  type HardwareAuthMode,
} from '../../contexts/biometric-confirmation'
import { isBiometricsActive } from '../../services/keychain'
import { PersistentStorage } from '../../services/storage'
import { Preferences } from '../../types/state'
import { confirmOwner, deviceCanOwn } from '../trust-tasks/module/ownerConfirm'
import { signVrcWithHardwareKey, isHardwareSigningAvailable, VrcHardwareSignature } from './vrc-hardware-signing'

const LOG_PREFIX = '[VRC:Biometric]'
const MAX_SIGNING_RETRIES = 2
const FOREGROUND_WAIT_TIMEOUT_MS = 15000

/**
 * Resolve whether VRC hardware signing should use biometric or passcode UI.
 * Requires both system biometrics enrolled AND the user's app preference (useBiometry) enabled.
 *
 * Platform parity note (passcode mode):
 * - Android: native signing uses DEVICE_CREDENTIAL only — passcode prompt, no fingerprint.
 * - iOS: Apple does not allow passcode-only when Face ID/Touch ID is enrolled. The OS may
 *   show biometrics first; the user can tap "Enter Passcode". Evidence records DevicePasscode
 *   to reflect app policy (user opted out of biometrics), not necessarily what the OS showed first.
 */
export async function resolveHardwareSigningAuthMode(): Promise<HardwareAuthMode> {
  const [biometricsAvailable, preferences] = await Promise.all([
    isBiometricsActive(),
    PersistentStorage.fetchValueForKey<Preferences>(LocalStorageKeys.Preferences),
  ])
  const useBiometry = preferences?.useBiometry ?? false
  return biometricsAvailable && useBiometry ? 'biometric' : 'passcode'
}

/**
 * Wait for the app to return to active foreground state.
 * Used to retry signing after iOS generateAssertion fails due to brief background transition.
 * Resolves true when active, false on timeout.
 */
function waitForForeground(timeoutMs: number = FOREGROUND_WAIT_TIMEOUT_MS): Promise<boolean> {
  if (AppState.currentState === 'active') {
    return Promise.resolve(true)
  }

  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        subscription.remove()
        resolve(false)
      }
    }, timeoutMs)

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (!settled && nextState === 'active') {
        settled = true
        clearTimeout(timer)
        subscription.remove()
        resolve(true)
      }
    })
  })
}

export interface BiometricConfirmationResult {
  success: boolean
  reason: 'confirmed' | 'cancelled' | 'not_available' | 'not_enabled' | 'error' | 'skipped'
  error?: Error
  timestamp: string
  hardwareSignature?: VrcHardwareSignature
}

export type { VrcHardwareSignature }

/** DIDComm message prefix for biometric status notifications */
export const BIOMETRIC_STATUS_MESSAGE_PREFIX = 'vrc:biometric-status:'

/**
 * Send biometric status notification to counterparty via DIDComm.
 * Best-effort - failures are silently ignored.
 */
export async function sendBiometricStatusNotification(
  agent: Agent,
  connectionId: string,
  status: 'not-verified' | 'error',
  reason?: string
): Promise<void> {
  const timestamp = new Date().toISOString()
  const message = `${BIOMETRIC_STATUS_MESSAGE_PREFIX}${status}:${timestamp}${reason ? `:${reason}` : ''}`

  try {
    await agent.modules.didcomm.basicMessages.sendMessage(connectionId, message)
  } catch {
    // Best-effort notification - don't fail the flow
  }
}

/** What the sheet answered, as a confirmation's result. Logs it; tells the person when nothing could ask (IN-452). */
function resultOfSheet(
  response: BiometricConfirmationResponse,
  logger: Agent['config']['logger']
): BiometricConfirmationResult {
  switch (response.status) {
    case 'confirmed':
      logger.info(`${LOG_PREFIX} ✓ Confirmed`)
      return { success: true, reason: 'confirmed', timestamp: response.timestamp }

    case 'cancelled':
      logger.info(`${LOG_PREFIX} ✗ Cancelled`)
      return { success: false, reason: 'cancelled', timestamp: response.timestamp }

    case 'error':
      logger.error(`${LOG_PREFIX} ✗ Error: ${response.error}`)
      return {
        success: false,
        reason: 'error',
        error: new Error(response.error || 'Unknown error'),
        timestamp: response.timestamp,
      }

    // Nothing asked the person: the action does not go ahead, and the person is told, since every caller
    // returns quietly on a failed confirm and no one cancelled anything here (IN-452).
    case 'not_available':
      logger.info(`${LOG_PREFIX} confirm: nothing could ask, so the action stops`)
      Toast.show({
        // ToastType.Error: its module pulls in the theme, which this one must not load.
        type: 'error',
        text1: i18next.t('Biometry.ConfirmNobodyAsked'),
      })
      return { success: false, reason: 'not_available', timestamp: response.timestamp }

    default:
      return {
        success: false,
        reason: 'error',
        error: new Error(`Unknown status: ${response.status}`),
        timestamp: response.timestamp,
      }
  }
}

/**
 * Request biometric confirmation via UI modal.
 * @param agent - Credo agent
 * @param counterpartyName - Name to display in confirmation modal
 * @param connectionId - Connection ID for DIDComm notifications
 */
export async function requestBiometricConfirmationWithUI(
  agent: Agent,
  counterpartyName: string,
  connectionId: string,
  copy?: BiometricConfirmationCopy
): Promise<BiometricConfirmationResult> {
  const logger = agent.config.logger

  try {
    // A phone with no Face ID or fingerprint set up confirms with the Keyring PIN too: the step
    // always confirms, it never goes ahead unasked.
    const biometricsOnPhone = await isBiometricsActive()

    // Keyring's own setting, not the phone's: with Biometric Unlock off the app
    // has removed the key Face ID or a fingerprint would open, so the sheet asks
    // for the Keyring PIN. An unread setting tries biometrics, and the sheet
    // offers the PIN if the key is not there (IN-452).
    let useBiometry: boolean | undefined
    try {
      useBiometry = (await PersistentStorage.fetchValueForKey<Preferences>(LocalStorageKeys.Preferences))?.useBiometry
    } catch {
      useBiometry = undefined
    }
    const authMode = !biometricsOnPhone ? 'keyringPinNoBiometrics' : useBiometry === false ? 'keyringPin' : 'biometric'
    if (authMode === 'keyringPin') logger.info(`${LOG_PREFIX} confirm with the Keyring PIN: Biometric Unlock is off`)
    if (authMode === 'keyringPinNoBiometrics') {
      logger.info(`${LOG_PREFIX} confirm with the Keyring PIN: no biometrics set up on the phone`)
    }

    const response: BiometricConfirmationResponse = await requestBiometricConfirmationUI(
      counterpartyName,
      connectionId,
      false,
      authMode,
      copy
    )

    return resultOfSheet(response, logger)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    logger.error(`${LOG_PREFIX} ✗ Exception: ${errorMessage}`)

    return {
      success: false,
      reason: 'error',
      error: error instanceof Error ? error : new Error(errorMessage),
      timestamp: new Date().toISOString(),
    }
  }
}

/**
 * The confirmation an approval asks for, every time: the same sheet as {@link requestBiometricConfirmationWithUI},
 * saying what is approved in the caller's words, then the phone's own lock (`confirmOwner`: face, fingerprint or the
 * phone's passcode), the check every agent approval uses. It never reads the wallet key, so how that key is stored on
 * this phone changes nothing here.
 *
 * - The phone can ask for its lock: the sheet's confirm closes it, then the lock is asked. Only its confirmation is a
 *   success. A cancel says nothing; a failed check is told, and the action does not go ahead.
 * - The phone cannot ask for its lock (`deviceCanOwn` false): the sheet asks for the Keyring PIN, typed and checked
 *   there, as it does on a phone with no biometrics.
 */
export async function requestOwnerConfirmationWithUI(
  agent: Agent,
  counterpartyName: string,
  connectionId: string,
  copy: BiometricConfirmationCopy
): Promise<BiometricConfirmationResult> {
  const logger = agent.config.logger
  try {
    const phoneCanAsk = await deviceCanOwn()
    if (!phoneCanAsk) logger.info(`${LOG_PREFIX} confirm with the Keyring PIN: the phone cannot ask for its lock here`)
    const response: BiometricConfirmationResponse = await requestBiometricConfirmationUI(
      counterpartyName,
      connectionId,
      // The sheet's confirm only closes it when the phone's lock is asked next; otherwise it asks for the PIN.
      phoneCanAsk,
      phoneCanAsk ? 'biometric' : 'keyringPinFallback',
      copy
    )
    const sheet = resultOfSheet(response, logger)
    if (!sheet.success || !phoneCanAsk) return sheet

    const owner = await confirmOwner(copy.title)
    const timestamp = new Date().toISOString()
    if (owner?.ok === true) {
      logger.info(`${LOG_PREFIX} ✓ Confirmed with the phone's lock`)
      return { success: true, reason: 'confirmed', timestamp }
    }
    if (owner?.reason === 'cancelled') {
      logger.info(`${LOG_PREFIX} ✗ Cancelled at the phone's lock`)
      return { success: false, reason: 'cancelled', timestamp }
    }
    const reason = owner?.reason === 'unavailable' ? 'not_available' : 'error'
    logger.info(`${LOG_PREFIX} ✗ The phone's lock did not confirm (${owner?.reason ?? 'no answer'})`)
    Toast.show({
      type: 'error',
      text1: i18next.t(reason === 'not_available' ? 'Biometry.ConfirmNobodyAsked' : 'CreateAgent.NotConfirmed'),
    })
    return { success: false, reason, timestamp }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    logger.error(`${LOG_PREFIX} ✗ Exception: ${errorMessage}`)
    return {
      success: false,
      reason: 'error',
      error: error instanceof Error ? error : new Error(errorMessage),
      timestamp: new Date().toISOString(),
    }
  }
}
/**
 * Request biometric confirmation with hardware signing.
 *
 * FLOW:
 * 1. Check hardware signing availability
 * 2. Check biometrics availability
 * 3. Show confirmation modal (skipNativeBiometric=true)
 * 4. User confirms → sign VRC with hardware key (triggers biometric)
 * 5. Return hardware signature for inclusion in evidence block
 *
 * @param agent - Credo agent
 * @param counterpartyName - Name for modal display
 * @param connectionId - Connection ID for DIDComm notifications
 * @param vrcContent - VRC JSON string to sign
 */
export async function requestBiometricWithHardwareSigning(
  agent: Agent,
  counterpartyName: string,
  connectionId: string,
  vrcContent: string
): Promise<BiometricConfirmationResult> {
  const logger = agent.config.logger
  logger.info(`${LOG_PREFIX} ▶ Starting hardware signing for ${counterpartyName}`)

  try {
    // Check hardware signing availability
    if (!(await isHardwareSigningAvailable())) {
      logger.info(`${LOG_PREFIX} Hardware signing unavailable, using UI-only`)
      return requestBiometricConfirmationWithUI(agent, counterpartyName, connectionId)
    }

    // Biometric UI only when device biometrics are enrolled AND user opted in during onboarding
    const authMode = await resolveHardwareSigningAuthMode()
    logger.info(`${LOG_PREFIX} Auth mode: ${authMode}`)

    // Show modal (skip wallet biometric - hardware signing will prompt its own auth)
    const uiResponse: BiometricConfirmationResponse = await requestBiometricConfirmationUI(
      counterpartyName,
      connectionId,
      true, // skipNativeBiometric
      authMode
    )

    if (uiResponse.status === 'cancelled') {
      logger.info(`${LOG_PREFIX} ✗ Cancelled by user`)
      return { success: false, reason: 'cancelled', timestamp: uiResponse.timestamp }
    }

    if (uiResponse.status === 'error') {
      return {
        success: false,
        reason: 'error',
        error: new Error(uiResponse.error || 'Unknown error'),
        timestamp: uiResponse.timestamp,
      }
    }

    if (uiResponse.status === 'not_available') {
      return { success: true, reason: 'not_available', timestamp: uiResponse.timestamp }
    }

    // Perform hardware signing (triggers biometric prompt) with retry for transient iOS failures
    let signingResult = await signVrcWithHardwareKey(agent, vrcContent, authMode)
    let retryCount = 0

    while (!signingResult.success && signingResult.retryable && retryCount < MAX_SIGNING_RETRIES) {
      retryCount++
      logger.warn(
        `${LOG_PREFIX} Signing failed (retryable) — waiting for app to return to foreground [attempt ${retryCount}/${MAX_SIGNING_RETRIES}]`
      )

      const returned = await waitForForeground()
      if (!returned) {
        logger.warn(`${LOG_PREFIX} Timed out waiting for foreground — giving up`)
        break
      }

      // Small delay after foreground to let the system settle
      await new Promise((resolve) => setTimeout(resolve, 500))
      logger.info(`${LOG_PREFIX} App is active — retrying hardware signing`)
      signingResult = await signVrcWithHardwareKey(agent, vrcContent, authMode)
    }

    if (!signingResult.success) {
      if (signingResult.reason === 'cancelled') {
        logger.info(`${LOG_PREFIX} ✗ Hardware signing cancelled`)
        return { success: false, reason: 'cancelled', timestamp: new Date().toISOString() }
      }

      logger.error(`${LOG_PREFIX} ✗ Hardware signing failed: ${signingResult.error}`)
      return {
        success: false,
        reason: 'error',
        error: new Error(signingResult.error || 'Hardware signing failed'),
        timestamp: new Date().toISOString(),
      }
    }

    logger.info(
      `${LOG_PREFIX} ✓ Hardware signing complete [${signingResult.signature?.keyStorage}]${
        retryCount > 0 ? ` (after ${retryCount} retry)` : ''
      }`
    )

    return {
      success: true,
      reason: 'confirmed',
      timestamp: new Date().toISOString(),
      hardwareSignature: signingResult.signature,
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    logger.error(`${LOG_PREFIX} ✗ Exception: ${errorMessage}`)

    return {
      success: false,
      reason: 'error',
      error: error instanceof Error ? error : new Error(errorMessage),
      timestamp: new Date().toISOString(),
    }
  }
}
