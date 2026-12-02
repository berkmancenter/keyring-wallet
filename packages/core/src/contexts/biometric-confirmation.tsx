/**
 * Biometric Confirmation Context
 *
 * UI-based biometric confirmation for VRC signing.
 * This context provides a way to trigger the biometric confirmation modal
 * from background VRC issuance code. It bridges the gap between the
 * non-React VRC manager and the React UI layer.
 *
 * @module biometric-confirmation
 */

import React, { createContext, useCallback, useContext, useState, useRef } from 'react'
import { DeviceEventEmitter } from 'react-native'

import BiometricConfirmationModal from '../components/modals/BiometricConfirmationModal'
import { WALLET_LOCKED_EVENT } from '../utils/walletLocked'

export type BiometricConfirmationStatus = 'confirmed' | 'cancelled' | 'error' | 'not_available'

/** How the hardware key's own prompt authenticates. */
export type HardwareAuthMode = 'biometric' | 'passcode'

/**
 * How the person confirms: the hardware key's prompt, or, with Biometric Unlock
 * off in Keyring, their Keyring PIN (`keyringPin`): the app removes its
 * biometric copy of the wallet key then, so there is nothing for Face ID or a
 * fingerprint to open (IN-452). On a phone with no biometrics set up at all, the Keyring PIN too
 * (`keyringPinNoBiometrics`): the step always confirms, never goes ahead unasked. And the Keyring PIN when the phone
 * cannot ask for its own lock for an approval (`keyringPinFallback`, vrc-biometric's requestOwnerConfirmationWithUI).
 */
export type AuthMode = HardwareAuthMode | 'keyringPin' | 'keyringPinNoBiometrics' | 'keyringPinFallback'

export interface BiometricConfirmationRequest {
  counterpartyName: string
  connectionId: string
  timestamp: string
  /**
   * Skip native biometric (loadWalletKey) because hardware signing
   * will trigger its own biometric prompt
   */
  skipNativeBiometric?: boolean
  /** Whether the user will authenticate with biometric or device passcode */
  authMode?: AuthMode
  /** What is being signed, when it is not a relationship credential (e.g. a vetting step). */
  copy?: BiometricConfirmationCopy
}

/** The modal's title and description for a signing act other than a VRC. */
export interface BiometricConfirmationCopy {
  title: string
  description: string
}

export interface BiometricConfirmationResponse {
  status: BiometricConfirmationStatus
  timestamp: string
  error?: string
}

export interface BiometricConfirmationContextType {
  /**
   * Request biometric confirmation from the user via modal
   * Returns a promise that resolves when user completes or cancels
   */
  requestConfirmation: (counterpartyName: string, connectionId: string) => Promise<BiometricConfirmationResponse>

  /**
   * Current pending request (for modal to display)
   */
  pendingRequest: BiometricConfirmationRequest | null

  /**
   * Whether modal is currently visible
   */
  isModalVisible: boolean

  /**
   * Called by modal when user confirms with biometrics
   */
  onConfirm: () => void

  /**
   * Called by modal when user cancels
   */
  onCancel: () => void

  /**
   * Called by modal when biometric fails with error
   */
  onError: (error: string) => void
}

export const BiometricConfirmationContext = createContext<BiometricConfirmationContextType>(
  null as unknown as BiometricConfirmationContextType
)

export const useBiometricConfirmation = (): BiometricConfirmationContextType => {
  const context = useContext(BiometricConfirmationContext)
  if (!context) {
    throw new Error('useBiometricConfirmation must be used within a BiometricConfirmationProvider')
  }
  return context
}

// Global reference for non-React code to access the context
let globalRequestConfirmation:
  | ((
      counterpartyName: string,
      connectionId: string,
      skipNativeBiometric?: boolean,
      authMode?: AuthMode,
      copy?: BiometricConfirmationCopy
    ) => Promise<BiometricConfirmationResponse>)
  | null = null

/**
 * Request biometric confirmation from non-React code (e.g., VRC manager)
 * This is the bridge between the Credo event handlers and the React UI
 *
 * @param skipNativeBiometric - If true, skip loadWalletKey biometric
 *   because hardware signing will trigger its own biometric prompt
 * @param authMode - Whether to show biometric or passcode UI
 */
export async function requestBiometricConfirmationUI(
  counterpartyName: string,
  connectionId: string,
  skipNativeBiometric: boolean = false,
  authMode: AuthMode = 'biometric',
  copy?: BiometricConfirmationCopy
): Promise<BiometricConfirmationResponse> {
  if (!globalRequestConfirmation) {
    // Nothing can ask the person: 'not_available', which the confirm step reads as a stop and says so, never as a
    // pass (IN-452; it used to read it as success, so the action went ahead unasked).
    // eslint-disable-next-line no-console
    console.warn('[BiometricConfirmation] Provider not mounted: nothing can ask, so the step stops')
    return {
      status: 'not_available',
      timestamp: new Date().toISOString(),
      error: 'BiometricConfirmationProvider not mounted',
    }
  }

  return globalRequestConfirmation(counterpartyName, connectionId, skipNativeBiometric, authMode, copy)
}

export const BiometricConfirmationProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [pendingRequest, setPendingRequest] = useState<BiometricConfirmationRequest | null>(null)
  const [isModalVisible, setIsModalVisible] = useState(false)

  // Use ref to store the resolve function for the current request
  const resolveRef = useRef<((response: BiometricConfirmationResponse) => void) | null>(null)

  const requestConfirmation = useCallback(
    async (
      counterpartyName: string,
      connectionId: string,
      skipNativeBiometric: boolean = false,
      authMode: AuthMode = 'biometric',
      copy?: BiometricConfirmationCopy
    ): Promise<BiometricConfirmationResponse> => {
      const timestamp = new Date().toISOString()

      // Create a promise that will be resolved when user completes action
      return new Promise((resolve) => {
        resolveRef.current = resolve

        setPendingRequest({
          counterpartyName,
          connectionId,
          timestamp,
          skipNativeBiometric,
          authMode,
          copy,
        })
        setIsModalVisible(true)
      })
    },
    []
  )

  const onConfirm = useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current({
        status: 'confirmed',
        timestamp: new Date().toISOString(),
      })
      resolveRef.current = null
    }
    setIsModalVisible(false)
    setPendingRequest(null)
  }, [])

  const onCancel = useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current({
        status: 'cancelled',
        timestamp: new Date().toISOString(),
      })
      resolveRef.current = null
    }
    setIsModalVisible(false)
    setPendingRequest(null)
  }, [])

  // The app locked (a timeout, a log out, or a PIN lockout): an open confirmation ends as cancelled, so nothing goes
  // ahead and the sheet does not stay over the unlock screen.
  React.useEffect(() => {
    const locked = DeviceEventEmitter.addListener(WALLET_LOCKED_EVENT, () => onCancel())
    return () => locked.remove()
  }, [onCancel])

  const onError = useCallback((error: string) => {
    if (resolveRef.current) {
      resolveRef.current({
        status: 'error',
        timestamp: new Date().toISOString(),
        error,
      })
      resolveRef.current = null
    }
    setIsModalVisible(false)
    setPendingRequest(null)
  }, [])

  // Register the global function for non-React access
  React.useEffect(() => {
    globalRequestConfirmation = requestConfirmation

    return () => {
      globalRequestConfirmation = null
    }
  }, [requestConfirmation])

  const value: BiometricConfirmationContextType = {
    requestConfirmation,
    pendingRequest,
    isModalVisible,
    onConfirm,
    onCancel,
    onError,
  }

  return (
    <BiometricConfirmationContext.Provider value={value}>
      {children}
      <BiometricConfirmationModal />
    </BiometricConfirmationContext.Provider>
  )
}

export default BiometricConfirmationProvider
