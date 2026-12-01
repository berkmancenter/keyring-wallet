import 'reflect-metadata'
import {
  AskarModule,
  AskarModuleConfig,
  AskarStoreInvalidKeyError,
  AskarStoreManager,
  AskarStoreNotFoundError,
} from '@credo-ts/askar'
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
import { isUnfinishedStore, setUnfinishedStoreAside } from '../utils/unfinishedStore'
import { removeWalletImportCopies } from '../utils/walletImport'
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

/**
 * The PIN could not be checked, and not because it is wrong: the wallet store is missing or cannot be read, or
 * something the check needs (the salt, the hash, the keychain) failed. `checkWalletPIN` throws it, so that the PIN
 * screen shows a problem and does not count a wrong attempt.
 */
export class WalletStoreUnavailableError extends Error {
  public constructor(cause: unknown) {
    super((cause as Error)?.message ?? 'The wallet store could not be opened')
    this.name = 'WalletStoreUnavailableError'
  }
}
export enum LockoutReason {
  Timeout = 'Timeout',
  Logout = 'Logout',
}

export const AuthProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [walletSecret, setWalletSecret] = useState<WalletSecret>()
  const [store, dispatch] = useStore()
  const { t } = useTranslation()
  const [hashPIN, logger] = useServices([TOKENS.FN_PIN_HASH_ALGORITHM, TOKENS.UTIL_LOGGER])
  /** This session stored the key behind biometrics: the effect below does not remove it in the same session. */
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
      // key in the keychain is then what a PIN is checked against if the app is closed (see `checkWalletPIN`). The
      // effect below removes it once the wallet has opened.

      return true
    },
    [dispatch, getWalletSecret]
  )

  const checkWalletPIN = useCallback(
    async (PIN: string): Promise<boolean> => {
      try {
        const secret = await loadWalletSalt()
        // With no salt no PIN can be checked, right or wrong.
        if (!secret?.salt) throw new WalletStoreUnavailableError(new Error('No wallet salt on this phone'))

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
            // A wrong PIN is a store that exists and refuses this key. Nothing else is.
            if (openError instanceof AskarStoreInvalidKeyError) return false
            // The Askar store is only created during agent initialization (Splash).
            // If the user force-closed the app during onboarding before Splash ran,
            // the store doesn't exist yet and openStore() will fail for any PIN.
            // Verify the PIN against the stored key in the keychain instead.
            if (openError instanceof AskarStoreNotFoundError) {
              const storedKey = await loadWalletKey()
              if (storedKey) {
                if (storedKey.key !== hash) return false
                setWalletSecret({ id: secret.id, key: hash, salt: secret.salt })
                // The key stays in the keychain: the wallet still does not exist, so if the app is closed again before
                // it does, the PIN is checked against the key again. The effect below removes it once it has opened.
                return true
              }
            }
            // A store whose first making was cut short (the app stopped while the agent first started): its file is
            // there with no tables, and it can never be opened. Only while the setup has not finished, so nothing has
            // been written to it, and only for the PIN the kept key matches: it is moved aside, and the next start
            // makes the store again, as for one not made yet.
            if (!store.onboarding.didCompleteOnboarding && isUnfinishedStore(openError)) {
              const storedKey = await loadWalletKey()
              if (storedKey) {
                if (storedKey.key !== hash) return false
                const aside = await setUnfinishedStoreAside(validationAgent, secret.id)
                logger?.warn?.(`[PIN] an unfinished wallet store was moved aside, to be made again: ${aside}`)
                setWalletSecret({ id: secret.id, key: hash, salt: secret.salt })
                return true
              }
            }
            // The store is missing with nothing to check the PIN against, or it cannot be read: not a wrong PIN.
            throw new WalletStoreUnavailableError(openError)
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
        // A wrong PIN is answered above, by the store refusing the key, and nowhere else. Whatever lands here is a
        // check that could not be made: the PIN screen's to show as a problem, and not a wrong attempt.
        throw e instanceof WalletStoreUnavailableError ? e : new WalletStoreUnavailableError(e)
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
          // Without Biometric Unlock the new PIN and the new salt open the wallet, and the key is not kept. The salt
          // first: it is what the next unlock needs. If the key cannot be removed now, the PIN has still changed, and
          // the effect below removes the key at the next unlock.
          await storeWalletSalt({ id: newSecret.id, salt: newSecret.salt })
          await wipeWalletKey(false).catch((err: unknown) => {
            logger.error(`[PIN] the wallet key could not be removed from the keychain: ${(err as Error)?.name}`)
          })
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
  // wallet is created. Once the wallet has opened, with Biometric Unlock off, the key is removed, and the PIN with the
  // salt opens the wallet.
  //
  // "The wallet has opened" is read from three things together. The onboarding stack emits its event when it finds no
  // step left to show. It also emits when it mounts, before it has read its steps, so the event alone says nothing.
  // With the event the stack says whether the agent it was handed is initialised, which is the wallet having opened
  // in this run of the app; and the person must be authenticated in this session, which follows only from the PIN
  // or biometrics having been accepted. An event that does not say the wallet is open removes nothing.
  //
  // The keychain removes an item by its name. So the removal is asked only when the saved settings have loaded and
  // say Biometric Unlock is off, and not in a session that stored the key behind biometrics.
  const signals = useRef({ loaded: false, useBiometry: false, authenticated: false })
  signals.current = {
    loaded: store.stateLoaded,
    useBiometry: store.preferences.useBiometry,
    authenticated: store.authentication.didAuthenticate,
  }
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(
      EventTypes.DID_COMPLETE_ONBOARDING,
      (said?: { walletOpen?: boolean }) => {
        const { loaded, useBiometry, authenticated } = signals.current
        if (!loaded || !authenticated || said?.walletOpen !== true) return
        if (useBiometry || protectedKeyStored.current) return
        wipeWalletKey(false).catch((err: unknown) => {
          logger?.error?.(`[PIN] the wallet key could not be removed from the keychain: ${(err as Error)?.name}`)
        })
      }
    )
    return () => sub.remove()
  }, [logger])

  // A copy of the wallet store set aside by an import that the app did not live to finish is removed at the start.
  useEffect(() => {
    removeWalletImportCopies().catch(() => undefined)
  }, [])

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
