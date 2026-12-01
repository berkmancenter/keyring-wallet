/**
 * The wallet key is kept in the keychain only while Biometric Unlock is on, or until the wallet first opens.
 *
 * Drives the real AuthProvider over a keychain that records every write, read and removal, and a wallet store that
 * opens only for the key it was made with (and does not exist until the agent has started). "Closing the app" is a new
 * provider over the same keychain and wallet: what is in memory is gone, what is stored stays.
 */
import { act, render } from '@testing-library/react-native'
import React, { useContext } from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes, KeychainServices } from '../src/constants'
import { AuthContext, AuthProvider } from '../src/contexts/auth'
import { setUnfinishedStoreAside } from '../src/utils/unfinishedStore'
import { removeWalletImportCopies } from '../src/utils/walletImport'

type Item = { value: string; behindBiometrics: boolean }
type PinOutcome = 'opened' | 'wrong' | 'unavailable'
type Op = { op: 'set' | 'get' | 'reset'; service: string; behindBiometrics?: boolean }

const mockPhone = {
  keychain: new Map<string, Item>(),
  ops: [] as Op[],
  /** The next removal fails, once: the app stopped, or the keychain refused. */
  failNextReset: false,
  /** The wallet store: absent until the agent first starts. */
  wallet: undefined as { key: string; unreadable?: boolean; unfinished?: boolean } | undefined,
  /** What fails the next time it is asked, for the PIN check's own steps. */
  failing: new Set<'read the salt' | 'read the key' | 'hash' | 'migrate' | 'close'>(),
  state: {
    stateLoaded: true,
    onboarding: { didCompleteOnboarding: false },
    preferences: { useBiometry: false },
    migration: { didMigrateToAskar: true },
    authentication: { didAuthenticate: false },
  },
}

jest.mock('react-native-keychain', () => {
  const api = {
    ACCESS_CONTROL: { BIOMETRY_ANY: 'BiometryAny' },
    ACCESSIBLE: { ALWAYS: 'Always', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly' },
    SECURITY_LEVEL: { ANY: 'ANY' },
    STORAGE_TYPE: { AES_GCM_NO_AUTH: 'AES_GCM_NO_AUTH', RSA: 'RSA' },
    setGenericPassword: async (_user: string, value: string, opts: { service: string; accessControl?: string }) => {
      const behindBiometrics = opts.accessControl !== undefined
      mockPhone.ops.push({ op: 'set', service: opts.service, behindBiometrics })
      mockPhone.keychain.set(opts.service, { value, behindBiometrics })
      return { service: opts.service }
    },
    getGenericPassword: async (opts: { service: string }) => {
      const item = mockPhone.keychain.get(opts.service)
      mockPhone.ops.push({ op: 'get', service: opts.service, behindBiometrics: item?.behindBiometrics })
      const what = opts.service.toLowerCase().includes('salt') ? 'read the salt' : 'read the key'
      if (mockPhone.failing.has(what)) throw new Error('the keychain did not answer')
      return item ? { username: 'user', password: item.value, service: opts.service } : false
    },
    resetGenericPassword: async (opts: { service: string }) => {
      mockPhone.ops.push({ op: 'reset', service: opts.service })
      if (mockPhone.failNextReset) {
        mockPhone.failNextReset = false
        throw new Error('the keychain did not answer')
      }
      // By the item's name alone, whatever protects it: as the library removes it.
      mockPhone.keychain.delete(opts.service)
      return true
    },
    getSupportedBiometryType: async () => 'FaceID',
  }
  return { __esModule: true, default: api, ...api }
})

jest.mock('@openwallet-foundation/askar-react-native', () => ({ askar: {} }))
jest.mock('@credo-ts/react-native', () => ({ agentDependencies: {} }))
jest.mock('../src/utils/migration', () => ({
  migrateToAskar: jest.fn(async () => {
    if (mockPhone.failing.has('migrate')) throw new Error('the old wallet could not be moved')
  }),
}))
jest.mock('../src/utils/walletImport', () => ({ removeWalletImportCopies: jest.fn(async () => undefined) }))
// The store is moved aside by its folder on disk; here it is only recorded. Recognising one is the real code.
jest.mock('../src/utils/unfinishedStore', () => ({
  ...jest.requireActual('../src/utils/unfinishedStore'),
  setUnfinishedStoreAside: jest.fn(async () => '/data/wallet/walletId.unfinished-1'),
}))
jest.mock('@credo-ts/askar', () => {
  class AskarStoreError extends Error {}
  class AskarStoreNotFoundError extends AskarStoreError {}
  class AskarStoreInvalidKeyError extends AskarStoreError {}
  class AskarModule {
    public config: unknown
    public constructor(options: unknown) {
      this.config = options
    }
  }
  class AskarModuleConfig {}
  class AskarStoreManager {}
  return {
    AskarModule,
    AskarModuleConfig,
    AskarStoreManager,
    AskarStoreError,
    AskarStoreNotFoundError,
    AskarStoreInvalidKeyError,
  }
})
jest.mock('@credo-ts/core', () => {
  // The one-off agent the PIN check opens the store with: the store opens only for the key it was made with.
  class Agent {
    public context = {}
    private open = false
    public dependencyManager: { resolve: () => unknown }
    public constructor(options: { modules: { askar: { config: { store: { key: string } } } } }) {
      const { AskarStoreError, AskarStoreNotFoundError, AskarStoreInvalidKeyError } =
        jest.requireMock('@credo-ts/askar')
      const key = options.modules.askar.config.store.key
      this.dependencyManager = {
        resolve: () => ({
          openStore: async () => {
            if (!mockPhone.wallet) throw new AskarStoreNotFoundError('no such store')
            if (mockPhone.wallet.unreadable) throw new Error('the store could not be read')
            // A store whose first making was cut short: the file has no tables, whatever the key.
            if (mockPhone.wallet.unfinished)
              throw Object.assign(
                new AskarStoreError('Error opening store walletId: Error fetching store configuration'),
                { cause: new Error('error returned from database: (code: 1) no such table: config') }
              )
            if (mockPhone.wallet.key !== key) throw new AskarStoreInvalidKeyError('wrong key')
            this.open = true
          },
          isStoreOpen: () => this.open,
          closeStore: async () => {
            if (mockPhone.failing.has('close')) throw new Error('the store could not be closed')
            this.open = false
          },
        }),
      }
    }
  }
  return { ...jest.requireActual('@credo-ts/core'), Agent }
})

const mockDispatch = jest.fn()
jest.mock('../src/contexts/store', () => ({ useStore: () => [mockPhone.state, mockDispatch] }))
const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
jest.mock('../src/container-api', () => ({
  TOKENS: { FN_PIN_HASH_ALGORITHM: 'hash', UTIL_LOGGER: 'logger' },
  useServices: () => [
    async (pin: string, salt: string) => {
      if (mockPhone.failing.has('hash')) throw new Error('the hash could not be made')
      return `key-of(${pin},${salt})`
    },
    mockLogger,
  ],
}))

const PIN = '135790'
const KEY = KeychainServices.Key
const SALT = KeychainServices.Salt
const keyItem = () => mockPhone.keychain.get(KEY)
const keyOps = (op: Op['op']) => mockPhone.ops.filter((o) => o.service === KEY && o.op === op)
const flush = () => act(async () => void (await new Promise((resolve) => setImmediate(resolve))))

/** The app, started: a provider over what the phone stores. Nothing is in memory, and nobody is authenticated. */
function launch() {
  mockPhone.state.authentication.didAuthenticate = false
  let auth: AuthContext | undefined
  const Probe = () => {
    auth = useContext(AuthContext)
    return null
  }
  // A new element each time, so that a render is a render: the provider reads the saved settings when it renders.
  const tree = () => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  )
  const view = render(tree())
  const app = {
    auth: () => auth as AuthContext,
    /** Saved settings changed, or were loaded: the provider sees them at its next render. */
    settings: (change: () => void) => {
      change()
      view.rerender(tree())
    },
    setPin: () => act(async () => app.auth().setPIN(PIN)),
    /** The Biometry step of onboarding, answered. */
    considerBiometry: async (accept: boolean) => {
      await act(async () => void (await app.auth().commitWalletToKeychain(accept)))
      app.settings(() => {
        mockPhone.state.preferences.useBiometry = accept
        // The step marks the person as authenticated, as the screen's dispatch does.
        mockPhone.state.authentication.didAuthenticate = true
      })
    },
    /** The agent starts for the first time: the wallet store is made with the key in memory. */
    agentStarts: () => {
      const key = app.auth().walletSecret?.key
      if (!key) throw new Error('no key in memory to make the wallet with')
      mockPhone.wallet = { key }
    },
    /** The PIN screen: the PIN is right, wrong, or the wallet store could not be opened at all. */
    pin: async (pin = PIN): Promise<PinOutcome> => {
      const seen: { outcome: PinOutcome } = { outcome: 'wrong' }
      await act(async () => {
        try {
          seen.outcome = (await app.auth().checkWalletPIN(pin)) ? 'opened' : 'wrong'
        } catch (error) {
          if ((error as Error).name !== 'WalletStoreUnavailableError') throw error
          seen.outcome = 'unavailable'
        }
      })
      // A right PIN authenticates the person, as the PIN screen's dispatch does.
      if (seen.outcome === 'opened') app.settings(() => (mockPhone.state.authentication.didAuthenticate = true))
      return seen.outcome
    },
    enterPin: async (pin = PIN) => (await app.pin(pin)) === 'opened',
    /** The onboarding stack says no step is left, and whether its agent has opened the wallet. */
    noStepLeft: async (...said: [{ walletOpen?: boolean }?]) => {
      DeviceEventEmitter.emit(EventTypes.DID_COMPLETE_ONBOARDING, ...(said.length ? said : [{ walletOpen: true }]))
      await flush()
    },
    close: () => view.unmount(),
  }
  return app
}

/** Onboarding straight through, on a new phone. */
async function onboarded(acceptBiometrics: boolean) {
  const app = launch()
  await app.setPin()
  await app.considerBiometry(acceptBiometrics)
  app.agentStarts()
  await app.noStepLeft()
  return app
}

/**
 * A phone whose wallet is made, as a start of the app finds it: nothing in memory, and the key item as given.
 * `notYetRemoved` is the item between the wallet being made and the rule being applied: the app was closed before
 * the stack reported no step left, or the removal failed.
 */
async function phoneWith(keyItemIs: 'notYetRemoved' | 'behindBiometrics' | 'absent', biometricUnlock: boolean) {
  const app = await onboarded(false)
  const secret = app.auth().walletSecret as { key: string }
  app.close()
  mockPhone.keychain.delete(KEY)
  if (keyItemIs !== 'absent')
    mockPhone.keychain.set(KEY, {
      value: JSON.stringify({ key: secret.key }),
      behindBiometrics: keyItemIs === 'behindBiometrics',
    })
  mockPhone.state.preferences.useBiometry = biometricUnlock
  mockPhone.ops.length = 0
}

beforeEach(() => {
  mockPhone.keychain.clear()
  mockPhone.ops.length = 0
  mockPhone.failNextReset = false
  mockPhone.failing.clear()
  mockPhone.wallet = undefined
  mockPhone.state.stateLoaded = true
  mockPhone.state.migration.didMigrateToAskar = true
  mockPhone.state.preferences.useBiometry = false
  mockPhone.state.onboarding.didCompleteOnboarding = false
  ;(setUnfinishedStoreAside as jest.Mock).mockClear()
  mockLogger.error.mockClear()
  ;(removeWalletImportCopies as jest.Mock).mockClear()
})

describe('a new phone', () => {
  it('Biometric Unlock declined: the key is kept until the wallet has opened, and not after', async () => {
    const app = launch()
    await app.setPin()
    expect(keyItem()).toMatchObject({ behindBiometrics: false })
    await app.considerBiometry(false)
    // The wallet does not exist yet: the key is still what a PIN can be checked against.
    expect(keyItem()).toBeDefined()
    expect(keyOps('reset')).toHaveLength(keyOps('set').length)
    app.agentStarts()
    expect(keyItem()).toBeDefined()
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
    // The salt stays: with the PIN it opens the wallet.
    expect(mockPhone.keychain.get(SALT)).toBeDefined()
  })

  it('Biometric Unlock accepted: the key is kept behind biometrics, and stays', async () => {
    await onboarded(true)
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
    const app2 = launch()
    await app2.noStepLeft()
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
  })

  it('declined, then every start after: the PIN opens the wallet and the keychain is never asked for the key', async () => {
    const first = await onboarded(false)
    first.close()
    mockPhone.ops.length = 0
    for (let start = 0; start < 3; start++) {
      const app = launch()
      expect(await app.enterPin()).toBe(true)
      await app.noStepLeft()
      expect(await app.auth().verifyPIN(PIN)).toBe(true)
      expect(await app.auth().verifyPIN('000000')).toBe(false)
      app.close()
    }
    expect(keyOps('get')).toEqual([])
    expect(keyOps('set')).toEqual([])
    expect(keyItem()).toBeUndefined()
    // CONTROL: a wrong PIN does not open it, and asks the keychain for no key either.
    const app = launch()
    expect(await app.enterPin('246802')).toBe(false)
    expect(keyOps('get')).toEqual([])
  })
})

describe('the app is closed during onboarding, at each step', () => {
  it('after the PIN was made: on the next start the PIN is checked against the kept key, and the key stays', async () => {
    const first = launch()
    await first.setPin()
    first.close()
    const app = launch()
    expect(await app.enterPin('246802')).toBe(false)
    expect(await app.enterPin()).toBe(true)
    expect(keyItem()).toBeDefined()
    expect(app.auth().walletSecret?.key).toBe(JSON.parse(keyItem()?.value as string).key)
  })

  it('and closed again before the wallet exists: the PIN is still accepted, however often', async () => {
    const first = launch()
    await first.setPin()
    first.close()
    for (let start = 0; start < 3; start++) {
      const app = launch()
      expect(await app.enterPin()).toBe(true)
      await app.considerBiometry(false)
      app.close()
      expect(keyItem()).toBeDefined()
    }
    // And then onboarding finishes: the wallet is made with that key, and the key goes.
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    app.agentStarts()
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
    app.close()
    expect(await launch().enterPin()).toBe(true)
  })

  it('after the wallet was made and before the last step was seen: the PIN opens it, and the key goes then', async () => {
    const first = launch()
    await first.setPin()
    await first.considerBiometry(false)
    first.agentStarts()
    first.close()
    expect(keyItem()).toBeDefined()
    mockPhone.ops.length = 0
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    // The wallet exists, so it is the wallet that says whether the PIN is right: the key is not read.
    expect(keyOps('get')).toEqual([])
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
  })

  it('while the key is being removed: it is removed at the next start instead, and nothing is lost', async () => {
    const first = launch()
    await first.setPin()
    await first.considerBiometry(false)
    first.agentStarts()
    mockPhone.failNextReset = true
    await first.noStepLeft()
    expect(keyItem()).toBeDefined()
    // Said where a report keeps it, by the error's name alone: no message, no value.
    expect(mockLogger.error.mock.calls).toEqual([
      ['[PIN] the wallet key could not be removed from the keychain: Error'],
    ])
    first.close()
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
  })
})

describe('a phone whose wallet is made', () => {
  it('Biometric Unlock off, the app closed before the rule was applied: at the next start it is, and the PIN opens the wallet', async () => {
    await phoneWith('notYetRemoved', false)
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    expect(keyOps('get')).toEqual([])
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
    app.close()
    const again = launch()
    expect(await again.enterPin()).toBe(true)
    await again.noStepLeft()
    expect(keyOps('get')).toEqual([])
    expect(keyOps('set')).toEqual([])
  })

  it('Biometric Unlock on: the key behind biometrics is left alone', async () => {
    await phoneWith('behindBiometrics', true)
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    await app.noStepLeft()
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
    expect(keyOps('reset')).toEqual([])
  })

  it('Biometric Unlock on and no key in the keychain: the PIN still opens the wallet, and nothing is written', async () => {
    await phoneWith('absent', true)
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    expect(app.auth().walletSecret?.key).toBe(mockPhone.wallet?.key)
    await app.noStepLeft()
    expect(keyOps('set')).toEqual([])
    expect(keyOps('get')).toEqual([])
  })

  it('nothing is removed before the saved settings have loaded; CONTROL: once they have, it is', async () => {
    await phoneWith('behindBiometrics', true)
    // As the app starts: the settings are not read yet, and until they are Biometric Unlock reads as off.
    mockPhone.state.stateLoaded = false
    mockPhone.state.preferences.useBiometry = false
    const app = launch()
    // The person is authenticated throughout (biometrics opened the wallet), so only the settings decide here.
    app.settings(() => (mockPhone.state.authentication.didAuthenticate = true))
    await app.noStepLeft()
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
    expect(keyOps('reset')).toEqual([])
    // Loaded, and Biometric Unlock is on: still left alone.
    app.settings(() => {
      mockPhone.state.stateLoaded = true
      mockPhone.state.preferences.useBiometry = true
    })
    await app.noStepLeft()
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
    // CONTROL: loaded, and Biometric Unlock is off: removed.
    app.settings(() => (mockPhone.state.preferences.useBiometry = false))
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
  })

  it('nothing is removed before the person is authenticated: the stack also speaks when it mounts; CONTROL: after, it is', async () => {
    await phoneWith('notYetRemoved', false)
    const app = launch()
    // The stack has mounted and read no steps yet: it says "no step left", and the PIN has not been entered.
    await app.noStepLeft()
    await app.noStepLeft()
    expect(keyItem()).toBeDefined()
    expect(keyOps('reset')).toEqual([])
    expect(await app.enterPin()).toBe(true)
    await app.noStepLeft()
    expect(keyItem()).toBeUndefined()
  })

  it('nothing is removed by an event that does not say the wallet is open; CONTROL: by one that does, it is', async () => {
    await phoneWith('notYetRemoved', false)
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    // Authenticated, and the agent has not opened the wallet yet: the stack mounting in that state says this.
    await app.noStepLeft({ walletOpen: false })
    // An emitter that says nothing about the wallet.
    await app.noStepLeft({})
    await app.noStepLeft(undefined)
    expect(keyItem()).toBeDefined()
    expect(keyOps('reset')).toEqual([])
    await app.noStepLeft({ walletOpen: true })
    expect(keyItem()).toBeUndefined()
  })

  it('a wrong PIN never asks the keychain for the key, with Biometric Unlock on or off', async () => {
    for (const on of [true, false]) {
      await phoneWith(on ? 'behindBiometrics' : 'notYetRemoved', on)
      const app = launch()
      expect(await app.enterPin('246802')).toBe(false)
      expect(keyOps('get')).toEqual([])
      app.close()
      mockPhone.wallet = undefined
      mockPhone.keychain.clear()
    }
  })

  it('a wallet store that cannot be read is a problem to show, not a wrong PIN, and the keychain is not asked', async () => {
    await phoneWith('notYetRemoved', false)
    ;(mockPhone.wallet as { unreadable?: boolean }).unreadable = true
    const app = launch()
    expect(await app.pin()).toBe('unavailable')
    expect(keyOps('get')).toEqual([])
    expect(keyItem()).toBeDefined()
    expect(app.auth().walletSecret).toBeUndefined()
  })

  it.each(['read the salt', 'hash', 'migrate', 'close'] as const)(
    'the check cannot be made (%s fails): a problem to show for a right PIN and a wrong one; CONTROL: then right and wrong',
    async (what) => {
      await phoneWith('notYetRemoved', false)
      if (what === 'migrate') mockPhone.state.migration.didMigrateToAskar = false
      const app = launch()
      mockPhone.failing.add(what)
      expect(await app.pin()).toBe('unavailable')
      // A wrong PIN is refused by the store before anything is closed, so that one is still a wrong PIN.
      expect(await app.pin('246802')).toBe(what === 'close' ? 'wrong' : 'unavailable')
      expect(app.auth().walletSecret).toBeUndefined()
      mockPhone.failing.clear()
      expect(await app.pin('246802')).toBe('wrong')
      expect(await app.pin()).toBe('opened')
    }
  )

  it('no salt on this phone: a problem to show, not a wrong PIN', async () => {
    await phoneWith('notYetRemoved', false)
    mockPhone.keychain.delete(SALT)
    const app = launch()
    expect(await app.pin()).toBe('unavailable')
    expect(await app.pin('246802')).toBe('unavailable')
  })

  it('before the wallet exists, the kept key cannot be read: a problem to show, not a wrong PIN', async () => {
    const first = launch()
    await first.setPin()
    await first.considerBiometry(false)
    first.close()
    const app = launch()
    mockPhone.failing.add('read the key')
    expect(await app.pin()).toBe('unavailable')
    mockPhone.failing.clear()
    // CONTROL: read, it answers right and wrong.
    expect(await app.pin('246802')).toBe('wrong')
    expect(await app.pin()).toBe('opened')
  })

  it('no wallet store and nothing to check the PIN against: a problem to show, not a wrong PIN', async () => {
    await phoneWith('absent', false)
    mockPhone.wallet = undefined
    const app = launch()
    expect(await app.pin()).toBe('unavailable')
    expect(await app.pin('246802')).toBe('unavailable')
    expect(app.auth().walletSecret).toBeUndefined()
    // CONTROL: with the store there, the same two PINs are right and wrong.
    await phoneWith('absent', false)
    const control = launch()
    expect(await control.pin('246802')).toBe('wrong')
    expect(await control.pin()).toBe('opened')
  })
})

describe('Biometric Unlock turned on and off', () => {
  it('turned on while unlocked: the key in memory is stored behind biometrics, and is not removed in that session', async () => {
    const app = await onboarded(false)
    expect(keyItem()).toBeUndefined()
    mockPhone.ops.length = 0
    await act(async () => void (await app.auth().commitWalletToKeychain(true)))
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
    expect(keyOps('get')).toEqual([])
    // The saved setting has not caught up yet, and the last step is seen again: the key is still there.
    await app.noStepLeft()
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
  })

  it('turned off: the key is removed at once', async () => {
    const app = await onboarded(true)
    await act(async () => app.auth().disableBiometrics())
    expect(keyItem()).toBeUndefined()
  })
})

describe('changing the PIN', () => {
  const NEW_PIN = '864209'
  /** The running agent, as the PIN change needs it: its store's key can be rotated. */
  const runningAgent = () => {
    const config = { store: { key: (mockPhone.wallet as { key: string }).key } }
    const { AskarModuleConfig } = jest.requireMock('@credo-ts/askar')
    return {
      context: {},
      dependencyManager: {
        resolve: (token: unknown) =>
          token === AskarModuleConfig
            ? config
            : {
                isStoreOpen: () => true,
                rotateStoreKey: async (_c: unknown, { newKey }: { newKey: string }) => {
                  ;(mockPhone.wallet as { key: string }).key = newKey
                },
              },
      },
    }
  }
  const change = async (app: ReturnType<typeof launch>, useBiometry: boolean) => {
    let ok = false
    await act(async () => void (ok = await app.auth().rekeyWallet(runningAgent() as never, PIN, NEW_PIN, useBiometry)))
    return ok
  }

  it('Biometric Unlock off: the new salt is saved and no key is kept; the new PIN opens the wallet, the old one does not', async () => {
    const app = await onboarded(false)
    const oldSalt = mockPhone.keychain.get(SALT)?.value
    mockPhone.ops.length = 0
    expect(await change(app, false)).toBe(true)
    expect(keyItem()).toBeUndefined()
    expect(keyOps('set')).toEqual([])
    expect(mockPhone.keychain.get(SALT)?.value).not.toBe(oldSalt)
    app.close()
    const next = launch()
    expect(await next.enterPin(PIN)).toBe(false)
    expect(await next.enterPin(NEW_PIN)).toBe(true)
    expect(keyOps('get')).toEqual([])
  })

  it('the salt is saved before anything is removed', async () => {
    const app = await onboarded(false)
    mockPhone.ops.length = 0
    await change(app, false)
    const order = mockPhone.ops.filter((o) => o.op !== 'get').map((o) => `${o.op} ${o.service}`)
    expect(order).toEqual([`set ${SALT}`, `reset ${KEY}`])
  })

  it('the removal fails after the salt is saved: the PIN has still changed, in memory and at the next start', async () => {
    await phoneWith('notYetRemoved', false)
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    mockPhone.failNextReset = true
    expect(await change(app, false)).toBe(true)
    expect(app.auth().walletSecret?.key).toBe(mockPhone.wallet?.key)
    expect(mockLogger.error.mock.calls).toEqual([
      ['[PIN] the wallet key could not be removed from the keychain: Error'],
    ])
    app.close()
    const next = launch()
    expect(await next.enterPin(NEW_PIN)).toBe(true)
    // And the key goes once the wallet has opened.
    await next.noStepLeft()
    expect(keyItem()).toBeUndefined()
  })

  it('Biometric Unlock on: the new key is kept behind biometrics, with the new salt', async () => {
    const app = await onboarded(true)
    expect(await change(app, true)).toBe(true)
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
    expect(JSON.parse(keyItem()?.value as string).key).toBe(mockPhone.wallet?.key)
    await app.noStepLeft()
    expect(keyItem()).toMatchObject({ behindBiometrics: true })
  })

  it('Biometric Unlock off, and the rule not applied yet: a PIN change leaves no key in the keychain', async () => {
    await phoneWith('notYetRemoved', false)
    const app = launch()
    expect(await app.enterPin()).toBe(true)
    expect(await change(app, false)).toBe(true)
    expect(keyItem()).toBeUndefined()
  })
})

describe('at the start of the app', () => {
  it('what an import set aside and did not live to remove is removed, once', async () => {
    launch()
    await flush()
    expect(removeWalletImportCopies).toHaveBeenCalledTimes(1)
  })
})

// The app stopped while the agent first made the store: the store's file is there with no tables, and every open of it
// fails with "no such table: config". During setup, the PIN the kept key matches sets it aside, and the next start
// makes it again; anything else is a problem to show, as before.
describe('a wallet store whose first making was cut short', () => {
  const unfinished = async () => {
    await phoneWith('notYetRemoved', false)
    ;(mockPhone.wallet as { unfinished?: boolean }).unfinished = true
  }

  it('during setup, the right PIN sets it aside and opens as for a store not made yet; the key stays until it opens', async () => {
    await unfinished()
    const app = launch()
    expect(await app.pin()).toBe('opened')
    expect(setUnfinishedStoreAside).toHaveBeenCalledTimes(1)
    // The store of this wallet: the id its saved salt record names.
    const saltRecord = JSON.parse(mockPhone.keychain.get(SALT)?.value ?? '{}') as { id?: string }
    expect(saltRecord.id).toBeTruthy()
    expect((setUnfinishedStoreAside as jest.Mock).mock.calls[0][1]).toBe(saltRecord.id)
    expect(keyItem()).toBeDefined()
    expect(app.auth().walletSecret).toBeDefined()
  })

  it('a wrong PIN is refused, and nothing is moved', async () => {
    await unfinished()
    const app = launch()
    expect(await app.pin('246802')).toBe('wrong')
    expect(setUnfinishedStoreAside).not.toHaveBeenCalled()
    expect(app.auth().walletSecret).toBeUndefined()
  })

  it('CONTROL: after the setup has finished, it is a problem to show, and nothing is moved', async () => {
    await unfinished()
    mockPhone.state.onboarding.didCompleteOnboarding = true
    const app = launch()
    expect(await app.pin()).toBe('unavailable')
    expect(setUnfinishedStoreAside).not.toHaveBeenCalled()
  })

  it('with no key kept to check the PIN against, it is a problem to show, and nothing is moved', async () => {
    await unfinished()
    mockPhone.keychain.delete(KEY)
    const app = launch()
    expect(await app.pin()).toBe('unavailable')
    expect(setUnfinishedStoreAside).not.toHaveBeenCalled()
  })

  it('CONTROL: a store that cannot be read for any other reason is not set aside', async () => {
    await phoneWith('notYetRemoved', false)
    ;(mockPhone.wallet as { unreadable?: boolean }).unreadable = true
    const app = launch()
    expect(await app.pin()).toBe('unavailable')
    expect(setUnfinishedStoreAside).not.toHaveBeenCalled()
  })
})
