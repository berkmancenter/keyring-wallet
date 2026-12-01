import 'reflect-metadata'
import { AskarModule, AskarModuleConfig, AskarStoreManager, AskarStoreNotFoundError } from '@credo-ts/askar'
import { DeviceEventEmitter } from 'react-native'
import { Agent, ConsoleLogger, LogLevel } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/react-native'
import { askar } from '@openwallet-foundation/askar-react-native'
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DispatchAction } from './reducers/store'
import { useStore } from './store'
import {
  isBiometricsActive,
  loadWalletKey,
  loadWalletSalt,
  loadWalletSecret,
  secretForPIN,
  storeWalletSalt,
  storeWalletSecret,
  wipeWalletKey,
} from '../services/keychain'
import { WalletSecret } from '../types/security'
import { migrateToAskar } from '../utils/migration'
import { dropReturnState, keepReturnState } from '../utils/navReturn'
import { WALLET_LOCKED_EVENT } from '../utils/walletLocked'
import { BifoldError } from '../types/error'
import { EventTypes } from '../constants'
import { useServices, TOKENS } from '../container-api'

export interface AuthContext {
  lockOutUser: (reason: LockoutReason) => void
  checkWalletPIN: (PIN: string) => Promise<boolean>
  getWalletSecret: () => Promise<WalletSecret | undefined>
  walletSecret?: WalletSecret
  removeSavedWalletSecret: () => void
  disableBiometrics: () => Promise<void>
  setPIN: (PIN: string) => Promise<void>
  commitWalletToKeychain: (useBiometry: boolean) => Promise<boolean>
  isBiometricsActive: () => Promise<boolean>
  verifyPIN: (PIN: string) => Promise<boolean>
  rekeyWallet: (agent: Agent, oldPin: string, newPin: string, useBiometry?: boolean) => Promise<boolean>
}

export const AuthContext = createContext<AuthContext>(null as unknown as AuthContext)
export enum LockoutReason {
  Timeout = 'Timeout',
  Logout = 'Logout',
}

export const AuthProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [walletSecret, setWalletSecret] = useState<WalletSecret>()
  const [store, dispatch] = useStore()
  const { t } = useTranslation()
  const [hashPIN, logger] = useServices([TOKENS.FN_PIN_HASH_ALGORITHM, TOKENS.UTIL_LOGGER])
  /** This session stored the key behind biometrics: it is never removed by the effect below in the same session. */
  const protectedKeyStored = useRef(false)

  const setPIN = useCallback(
    async (PIN: string): Promise<void> => {
      const secret = await secretForPIN(PIN, hashPIN)
      await storeWalletSecret(secret)
    },
    [hashPIN]
  )

  const getWalletSecret = useCallback(async (): Promise<WalletSecret | undefined> => {
    if (walletSecret) {
      return walletSecret
    }

    const secret = await loadWalletSecret(t('Biometry.UnlockPromptTitle'), t('Biometry.UnlockPromptDescription'))

    setWalletSecret(secret)

    return secret
  }, [t, walletSecret])

  const commitWalletToKeychain = useCallback(
    async (useBiometry: boolean): Promise<boolean> => {
      const secret = await getWalletSecret()
      if (!secret) {
        return false
      }

      // set did authenticate to true if we can get wallet credentials
      dispatch({
        type: DispatchAction.DID_AUTHENTICATE,
      })
      if (useBiometry) {
        await storeWalletSecret(secret, useBiometry)
        protectedKeyStored.current = true
      }
      // Without Biometric Unlock nothing is removed here: this runs in onboarding, before the wallet exists, and the
      // key in the keychain is then the only thing a PIN can be checked against if the app is closed (see
      // `checkWalletPIN`). It is removed once the wallet has opened (the effect below).

      return true
    },
    [dispatch, getWalletSecret]
  )

  const checkWalletPIN = useCallback(
    async (PIN: string): Promise<boolean> => {
      try {
        const secret = await loadWalletSalt()
        if (!secret?.salt) {
          return false
        }

        const hash = await hashPIN(PIN, secret.salt)

        if (!store.migration.didMigrateToAskar) {
          await migrateToAskar(secret.id, hash)
          dispatch({
            type: DispatchAction.DID_MIGRATE_TO_ASKAR,
          })
        }

        const validationAgent = new Agent({
          config: {
            logger: new ConsoleLogger(LogLevel.Off),
            autoUpdateStorageOnStartup: false,
          },
          modules: {
            askar: new AskarModule({
              askar,
              store: { id: secret.id, key: hash },
            }),
          },
          dependencies: agentDependencies,
        })

        const storeManager = validationAgent.dependencyManager.resolve(AskarStoreManager)

        try {
          try {
            await storeManager.openStore(validationAgent.context)
          } catch (openError) {
            // DIAGNOSTIC (2026-08-26): openStore's real error is otherwise lost —
            // the validation agent logs at LogLevel.Off and the outer catch below
            // is bare. Without this a store that refuses to open is indistinguishable
            // from a wrong PIN, which is exactly the ambiguity we hit on device.
            logger?.error?.(
              `[PIN] openStore failed — storeId=${secret.id} saltLen=${secret.salt?.length} ` +
                `hashLen=${hash?.length} didCompleteOnboarding=${store.onboarding.didCompleteOnboarding} ` +
                `error=${(openError as Error)?.name}: ${(openError as Error)?.message}`
            )
            // The Askar store is only created during agent initialization (Splash).
            // If the user force-closed the app during onboarding before Splash ran,
            // the store doesn't exist yet and openStore() will fail for any PIN.
            // Verify the PIN against the stored key in the keychain instead. Only then: a store that exists and
            // does not open is a wrong PIN, or a store that cannot be read, and the keychain is not asked.
            if (openError instanceof AskarStoreNotFoundError) {
              const storedKey = await loadWalletKey()
              if (!storedKey || storedKey.key !== hash) {
                return false
              }
              setWalletSecret({ id: secret.id, key: hash, salt: secret.salt })
              // The key stays in the keychain: the wallet still does not exist, so a second close before it does
              // must find the key there again. It is removed once the wallet has opened (the effect below).
              return true
            }
            throw openError
          }
        } finally {
          if (storeManager.isStoreOpen(validationAgent.context)) {
            await storeManager.closeStore(validationAgent.context)
          }
        }

        setWalletSecret({ id: secret.id, key: hash, salt: secret.salt })
        return true
      } catch (e) {
        // DIAGNOSTIC (2026-08-26): see above — a bare catch here turned every
        // failure mode into a silent "wrong PIN".
        logger?.error?.(`[PIN] checkWalletPIN failed — ${(e as Error)?.name}: ${(e as Error)?.message}`)
        return false
      }
    },
    [dispatch, logger, store.migration.didMigrateToAskar, hashPIN, store.onboarding.didCompleteOnboarding]
  )

  const removeSavedWalletSecret = useCallback(() => {
    setWalletSecret(undefined)
  }, [])

  const lockOutUser = useCallback(
    (reason: LockoutReason) => {
      // An inactivity lock comes back to where the person was; a log out does not (utils/navReturn.ts).
      if (reason === LockoutReason.Timeout) keepReturnState()
      else dropReturnState()
      removeSavedWalletSecret()
      DeviceEventEmitter.emit(WALLET_LOCKED_EVENT, reason)
      dispatch({
        type: DispatchAction.DID_AUTHENTICATE,
        payload: [false],
      })
      dispatch({
        type: DispatchAction.LOCKOUT_UPDATED,
        payload: [{ displayNotification: reason === LockoutReason.Timeout }],
      })
    },
    [removeSavedWalletSecret, dispatch]
  )

  const disableBiometrics = useCallback(async () => {
    await wipeWalletKey(true)
  }, [])

  const rekeyWallet = useCallback(
    async (agent: Agent, oldPin: string, newPin: string, useBiometry?: boolean): Promise<boolean> => {
      try {
        if (!agent) {
          logger.warn('No agent set, cannot rekey wallet')
          return false
        }

        const secret = await loadWalletSalt()
        if (!secret) {
          logger.warn('No wallet secret found, cannot rekey wallet')
          return false
        }

        const oldKey = await hashPIN(oldPin, secret.salt)
        const newSecret = await secretForPIN(newPin, hashPIN)
        if (!newSecret.key) {
          return false
        }

        const storeManager = agent.dependencyManager.resolve(AskarStoreManager)
        const askarModuleConfig = agent.dependencyManager.resolve(AskarModuleConfig)
        if (askarModuleConfig.store.key !== oldKey) {
          logger.warn('Old PIN is incorrect')
          return false
        }

        if (!storeManager.isStoreOpen(agent.context)) {
          await storeManager.openStore(agent.context)
        }

        await storeManager.rotateStoreKey(agent.context, { newKey: newSecret.key })
        askarModuleConfig.store.key = newSecret.key

        if (useBiometry) {
          await storeWalletSecret(newSecret, true)
        } else {
          // Without Biometric Unlock the new PIN and the new salt open the wallet; the key is not kept. The salt
          // first, since it is what the next unlock needs.
          await storeWalletSalt({ id: newSecret.id, salt: newSecret.salt })
          await wipeWalletKey(false)
        }
        setWalletSecret(newSecret)
      } catch (err) {
        logger.error('Error rekeying wallet', err as Error)
        return false
      }
      return true
    },
    [hashPIN, logger]
  )

  const verifyPIN = useCallback(
    async (PIN: string) => {
      try {
        const credentials = await getWalletSecret()
        if (!credentials) {
          throw new Error('Get wallet credentials error')
        }
        const key = await hashPIN(PIN, credentials.salt)
        if (credentials.key !== key) {
          return false
        }

        return true
      } catch (err: unknown) {
        const error = new BifoldError(
          t('Error.Title1042'),
          t('Error.Message1042'),
          (err as Error)?.message ?? err,
          1042
        )
        DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
        return false
      }
    },
    [getWalletSecret, t, hashPIN]
  )

  // The wallet key is kept in the keychain only while Biometric Unlock is on, or until the wallet first opens.
  //
  // During initial onboarding it is kept so that PIN verification still works if the app is force-closed before the
  // wallet is created. The onboarding stack says when no step is left: its last two are "authenticated" and "the
  // agent is initialised" (`generateOnboardingWorkflowSteps`), so by then the wallet exists and has opened with the
  // key in memory. That happens at the end of onboarding and after every unlock. If Biometric Unlock is off then,
  // the key is removed and the PIN with the salt opens the wallet from there on.
  //
  // Removing it is by the item's name alone, whatever protects it, so it is done only when the saved settings have
  // loaded and say Biometric Unlock is off, and never in a session that stored the key behind biometrics.
  const settings = useRef({ loaded: store.stateLoaded, useBiometry: store.preferences.useBiometry })
  settings.current = { loaded: store.stateLoaded, useBiometry: store.preferences.useBiometry }
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(EventTypes.DID_COMPLETE_ONBOARDING, () => {
      const { loaded, useBiometry } = settings.current
      if (!loaded || useBiometry || protectedKeyStored.current) return
      wipeWalletKey(false).catch((err: unknown) => {
        logger?.error?.(`[PIN] the wallet key could not be removed from the keychain: ${(err as Error)?.name}`)
      })
    })
    return () => sub.remove()
  }, [logger])

  return (
    <AuthContext.Provider
      value={{
        lockOutUser,
        checkWalletPIN,
        getWalletSecret,
        removeSavedWalletSecret,
        disableBiometrics,
        commitWalletToKeychain,
        setPIN,
        isBiometricsActive,
        rekeyWallet,
        walletSecret,
        verifyPIN,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
