/**
 * The wallet key and the real onboarding stack: when the stack itself says "no step left", and what follows from it.
 *
 * The stack is the real one, with its screens stubbed, over the real `generateOnboardingWorkflowSteps` and the real
 * AuthProvider; the keychain records what is removed.
 */
import { act, render } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes, KeychainServices } from '../../constants'
import { AuthProvider } from '../../contexts/auth'
import OnboardingStack from '../OnboardingStack'

// The real navigation library: the stack's own effect is what speaks here.
jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/stack')
const { NavigationContainer } = jest.requireActual('@react-navigation/native')

const mockKeychain = { items: new Map<string, string>(), removed: [] as string[] }
jest.mock('react-native-keychain', () => {
  const api = {
    ACCESS_CONTROL: { BIOMETRY_ANY: 'BiometryAny' },
    ACCESSIBLE: { ALWAYS: 'Always', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly' },
    SECURITY_LEVEL: { ANY: 'ANY' },
    STORAGE_TYPE: { AES_GCM_NO_AUTH: 'AES_GCM_NO_AUTH', RSA: 'RSA' },
    setGenericPassword: async (_user: string, value: string, opts: { service: string }) => {
      mockKeychain.items.set(opts.service, value)
      return { service: opts.service }
    },
    getGenericPassword: async (opts: { service: string }) => {
      const value = mockKeychain.items.get(opts.service)
      return value ? { username: 'user', password: value, service: opts.service } : false
    },
    resetGenericPassword: async (opts: { service: string }) => {
      mockKeychain.removed.push(opts.service)
      mockKeychain.items.delete(opts.service)
      return true
    },
    getSupportedBiometryType: async () => null,
  }
  return { __esModule: true, default: api, ...api }
})

jest.mock('@openwallet-foundation/askar-react-native', () => ({ askar: {} }))
jest.mock('@credo-ts/react-native', () => ({ agentDependencies: {} }))
jest.mock('../../utils/migration', () => ({ migrateToAskar: jest.fn() }))
jest.mock('../../utils/walletImport', () => ({ removeWalletImportCopies: jest.fn(async () => undefined) }))
jest.mock('@credo-ts/askar', () => {
  class AskarStoreError extends Error {}
  return {
    AskarModule: class AskarModule {},
    AskarModuleConfig: class AskarModuleConfig {},
    AskarStoreManager: class AskarStoreManager {},
    AskarStoreNotFoundError: class AskarStoreNotFoundError extends AskarStoreError {},
    AskarStoreInvalidKeyError: class AskarStoreInvalidKeyError extends AskarStoreError {},
  }
})

// Every screen of the stack is a stub: only which one is shown matters here.
jest.mock('../../screens/AttemptLockout', () => () => null)
jest.mock('../../screens/NameWallet', () => () => null)
jest.mock('../../screens/PINCreate', () => () => null)
jest.mock('../../screens/PINEnter', () => () => null)
jest.mock('../../screens/PushNotifications', () => () => null)
jest.mock('../../modules/vrc/screens/RCardOnboarding', () => () => null)
jest.mock('../../screens/OnboardingPages', () => ({ createCarouselStyle: () => ({}) }))
jest.mock('../defaultStackOptions', () => ({ useDefaultStackOptions: () => ({ headerShown: false }) }))
jest.mock('../../contexts/theme', () => ({ useTheme: () => ({ OnboardingTheme: {} }) }))

const mockState = {
  stateLoaded: true,
  onboarding: {
    didSeePreface: true,
    didCompleteTutorial: true,
    didAgreeToTerms: 2,
    didCreatePIN: true,
    didConsiderBiometry: true,
    didConsiderPushNotifications: true,
    didNameWallet: true,
    didSetupRCard: true,
    didCompleteOnboarding: false,
  },
  loginAttempt: { servedPenalty: true, loginAttempts: 0 },
  authentication: { didAuthenticate: false },
  preferences: { useBiometry: false, enableWalletNaming: false },
  attestation: { isAttestationComplete: true },
  migration: { didMigrateToAskar: true },
  rCard: { profiles: [] },
}
jest.mock('../../contexts/store', () => ({ useStore: () => [mockState, jest.fn()] }))

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
jest.mock('../../container-api', () => {
  const { generateOnboardingWorkflowSteps } = jest.requireActual('../../onboarding')
  const Stub = () => null
  const TOKENS = new Proxy({}, { get: (_t, name) => String(name) })
  const services: Record<string, unknown> = {
    CONFIG: { showPreface: false, enablePushNotifications: false },
    SCREEN_SPLASH: Stub,
    SCREEN_ONBOARDING_PAGES: () => [],
    SCREEN_BIOMETRY: Stub,
    SCREEN_ONBOARDING: Stub,
    SCREEN_TERMS: { screen: Stub, version: 2 },
    FN_ONBOARDING_DONE: () => () => undefined,
    OBJECT_SCREEN_CONFIG: {},
    SCREEN_PREFACE: Stub,
    SCREEN_UPDATE_AVAILABLE: Stub,
    UTIL_APP_VERSION_MONITOR: undefined,
    ONBOARDING: generateOnboardingWorkflowSteps,
    FN_PIN_HASH_ALGORITHM: async (pin: string, salt: string) => `key-of(${pin},${salt})`,
    UTIL_LOGGER: mockLogger,
  }
  return { TOKENS, useServices: (tokens: string[]) => tokens.map((token) => services[token]) }
})

const KEY = KeychainServices.Key
const flush = () => act(async () => void (await new Promise((resolve) => setImmediate(resolve))))

/**
 * The app, as it mounts: the AuthProvider first, and listening, and only then the stack. In one render the stack
 * would speak before the provider listens, and its first event would be held by no rule at all.
 */
async function mount(agent: unknown = null) {
  const said: { walletOpen: unknown[] } = { walletOpen: [] }
  const sub = DeviceEventEmitter.addListener(EventTypes.DID_COMPLETE_ONBOARDING, (payload?: { walletOpen?: boolean }) =>
    said.walletOpen.push(payload?.walletOpen)
  )
  const tree = (current: unknown, withStack: boolean) => (
    <NavigationContainer>
      <AuthProvider>
        {withStack ? <OnboardingStack agent={current as never} initializeAgent={jest.fn()} /> : null}
      </AuthProvider>
    </NavigationContainer>
  )
  const view = render(tree(agent, false))
  await flush()
  // CONTROL: nothing has spoken before the stack is there.
  expect(said.walletOpen).toEqual([])
  view.rerender(tree(agent, true))
  await flush()
  return {
    said,
    /** Something in the saved state or the agent changed: the stack reads its steps again. */
    now: async (next: unknown, change: () => void) => {
      change()
      // A new object, as the store hands one out when it changes.
      mockState.authentication = { ...mockState.authentication }
      view.rerender(tree(next, true))
      await flush()
    },
    done: () => {
      sub.remove()
      view.unmount()
    },
  }
}

beforeEach(() => {
  mockKeychain.items.clear()
  mockKeychain.removed.length = 0
  mockKeychain.items.set(KEY, JSON.stringify({ key: 'the wallet key' }))
  mockState.authentication = { didAuthenticate: false }
  mockState.preferences.useBiometry = false
})

const RUNNING = { isInitialized: true }

describe('the real onboarding stack and the wallet key', () => {
  it('the stack says "no step left" as it mounts, with Enter PIN still to come: nothing is removed', async () => {
    const app = await mount()
    // Measured: the stack emits before it has read its steps, with nobody authenticated; it says the wallet is not open.
    expect(app.said.walletOpen.length).toBeGreaterThan(0)
    expect(app.said.walletOpen).not.toContain(true)
    expect(mockKeychain.removed).toEqual([])
    expect(mockKeychain.items.has(KEY)).toBe(true)
    app.done()
  })

  it("it mounts at the lock screen with the last session's agent still there, nobody authenticated: nothing is removed", async () => {
    const app = await mount(RUNNING)
    // The stack says the wallet is open, which it is; the person has not entered the PIN.
    expect(app.said.walletOpen).toContain(true)
    expect(mockKeychain.removed).toEqual([])
    expect(mockKeychain.items.has(KEY)).toBe(true)
    app.done()
  })

  it('it mounts with the person authenticated and no agent yet: it speaks, and nothing is removed', async () => {
    mockState.authentication = { didAuthenticate: true }
    const app = await mount()
    expect(app.said.walletOpen.length).toBeGreaterThan(0)
    expect(app.said.walletOpen).not.toContain(true)
    expect(mockKeychain.removed).toEqual([])
    expect(mockKeychain.items.has(KEY)).toBe(true)
    app.done()
  })

  it('authenticated, and the agent not yet running: the stack shows its last step, and nothing is removed', async () => {
    const app = await mount()
    const before = app.said.walletOpen.length
    await app.now(null, () => (mockState.authentication.didAuthenticate = true))
    expect(app.said.walletOpen).toHaveLength(before)
    expect(mockKeychain.removed).toEqual([])
    app.done()
  })

  it('an agent handed over before it is initialised is not a wallet that has opened: nothing is removed', async () => {
    const app = await mount()
    await app.now({ isInitialized: false }, () => (mockState.authentication.didAuthenticate = true))
    expect(app.said.walletOpen).not.toContain(true)
    expect(mockKeychain.removed).toEqual([])
    app.done()
  })

  it('authenticated and the agent running: the stack says "no step left" and that the wallet is open, and the key is removed', async () => {
    const app = await mount()
    const before = app.said.walletOpen.length
    await app.now(RUNNING, () => (mockState.authentication.didAuthenticate = true))
    expect(app.said.walletOpen.slice(before)).toContain(true)
    expect(mockKeychain.removed).toEqual([KEY])
    expect(mockKeychain.items.has(KEY)).toBe(false)
    app.done()
  })

  it('CONTROL: the same with Biometric Unlock on: the stack says it, and the key stays', async () => {
    mockState.preferences.useBiometry = true
    const app = await mount()
    await app.now(RUNNING, () => (mockState.authentication.didAuthenticate = true))
    expect(app.said.walletOpen).toContain(true)
    expect(mockKeychain.removed).toEqual([])
    expect(mockKeychain.items.has(KEY)).toBe(true)
    app.done()
  })
})
