/**
 * No agent start comes before the saved settings are read.
 *
 * A start needs someone authenticated (the start screen starts nothing before that, `__tests__/screens/Splash.test.tsx`).
 * Only two things authenticate: the stack's own PIN step and the auth context's biometry step. Until the saved
 * settings are read the real onboarding stack has no steps, and mounts the start screen and nothing else, so neither
 * can run. The start itself is held as well: it waits for the settings (`hooks/useWalletMadeHere.ts`).
 */
import { act, render } from '@testing-library/react-native'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import React from 'react'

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

// Every screen of the stack is a stub that says it was mounted.
const mockMounted = new Set<string>()
// A function declaration: the mocks below are set up before this file's own lines run.
function mockScreen(name: string) {
  return () => {
    mockMounted.add(name)
    return null
  }
}
jest.mock('../../screens/AttemptLockout', () => mockScreen('AttemptLockout'))
jest.mock('../../screens/NameWallet', () => mockScreen('NameWallet'))
jest.mock('../../screens/PINCreate', () => mockScreen('PINCreate'))
jest.mock('../../screens/PINEnter', () => mockScreen('PINEnter'))
jest.mock('../../screens/PushNotifications', () => mockScreen('PushNotifications'))
jest.mock('../../modules/vrc/screens/RCardOnboarding', () => mockScreen('RCardOnboarding'))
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
// The store hands out a new object when it changes, and the stack reads its steps again on that.
const mockStore = { state: mockState }
jest.mock('../../contexts/store', () => ({ useStore: () => [mockStore.state, jest.fn()] }))

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
jest.mock('../../container-api', () => {
  const { generateOnboardingWorkflowSteps } = jest.requireActual('../../onboarding')
  const TOKENS = new Proxy({}, { get: (_t, name) => String(name) })
  const services: Record<string, unknown> = {
    CONFIG: { showPreface: false, enablePushNotifications: false },
    SCREEN_SPLASH: mockScreen('Splash'),
    SCREEN_ONBOARDING_PAGES: () => [],
    SCREEN_BIOMETRY: mockScreen('Biometry'),
    SCREEN_ONBOARDING: mockScreen('Onboarding'),
    SCREEN_TERMS: { screen: mockScreen('Terms'), version: 2 },
    FN_ONBOARDING_DONE: () => () => undefined,
    OBJECT_SCREEN_CONFIG: {},
    SCREEN_PREFACE: mockScreen('Preface'),
    SCREEN_UPDATE_AVAILABLE: mockScreen('UpdateAvailable'),
    UTIL_APP_VERSION_MONITOR: undefined,
    ONBOARDING: generateOnboardingWorkflowSteps,
    FN_PIN_HASH_ALGORITHM: async (pin: string, salt: string) => `key-of(${pin},${salt})`,
    UTIL_LOGGER: mockLogger,
  }
  return { TOKENS, useServices: (tokens: string[]) => tokens.map((token) => services[token]) }
})

const flush = () => act(async () => void (await new Promise((resolve) => setImmediate(resolve))))

async function mount() {
  const start = jest.fn()
  const tree = () => (
    <NavigationContainer>
      <AuthProvider>
        <OnboardingStack agent={null as never} initializeAgent={start} />
      </AuthProvider>
    </NavigationContainer>
  )
  const view = render(tree())
  await flush()
  return {
    start,
    /** The saved settings changed: the stack reads its steps again. */
    now: async (change: () => void) => {
      change()
      mockStore.state = { ...mockState }
      view.rerender(tree())
      await flush()
    },
    done: () => view.unmount(),
  }
}

beforeEach(() => {
  mockMounted.clear()
  mockState.stateLoaded = true
  mockState.authentication = { didAuthenticate: false }
  mockStore.state = mockState
})

/** The steps that can authenticate someone: the PIN, made or entered, and the biometry question. */
const AUTHENTICATING = ['PINEnter', 'PINCreate', 'Biometry']

describe('the real onboarding stack before the saved settings are read', () => {
  it('mounts the start screen and nothing else, so no step that authenticates can run', async () => {
    mockState.stateLoaded = false
    const app = await mount()
    expect([...mockMounted]).toEqual(['Splash'])
    for (const step of AUTHENTICATING) expect(mockMounted.has(step)).toBe(false)
    // The stack does not start the agent itself, whatever it mounts.
    expect(app.start).not.toHaveBeenCalled()
    app.done()
  })

  it('CONTROL: once they are read, on a phone with a PIN, the PIN step is mounted', async () => {
    mockState.stateLoaded = false
    const app = await mount()
    expect(mockMounted.has('PINEnter')).toBe(false)
    await app.now(() => (mockState.stateLoaded = true))
    expect(mockMounted.has('PINEnter')).toBe(true)
    expect(app.start).not.toHaveBeenCalled()
    app.done()
  })

  it('CONTROL: mounted with the settings already read, the PIN step is there at once', async () => {
    const app = await mount()
    expect(mockMounted.has('PINEnter')).toBe(true)
    app.done()
  })
})

// What can authenticate someone, read from the source: if a third place appears, this fails, and the claim above
// has to be looked at again.
describe('what marks the person as authenticated', () => {
  const roots = [join(__dirname, '../..'), join(__dirname, '../../../../../app/src')]
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) {
        if (name !== '__tests__' && name !== 'node_modules') walk(full)
      } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(full)
    }
  }
  roots.forEach(walk)
  const dispatching = files
    .filter((file) => /type: DispatchAction\.DID_AUTHENTICATE/.test(readFileSync(file, 'utf8')))
    .map((file) => file.replace(/^.*\/(packages\/core|app)\/src\//, '$1: '))
    .sort()

  it('CONTROL: the search reads both source trees', () => {
    expect(files.some((file) => file.includes('/app/src/hooks/useBCAgentSetup.ts'))).toBe(true)
    expect(files.some((file) => file.endsWith('/contexts/auth.tsx'))).toBe(true)
    expect(files.length).toBeGreaterThan(500)
  })

  it('is the auth context and the onboarding stack, and nothing else in core or the app', () => {
    expect(dispatching).toEqual(['packages/core: contexts/auth.tsx', 'packages/core: navigators/OnboardingStack.tsx'])
  })

  it('in the auth context: the biometry step, and the lock, which only takes it away', () => {
    const auth = readFileSync(join(__dirname, '../../contexts/auth.tsx'), 'utf8')
    const uses = [...auth.matchAll(/type: DispatchAction\.DID_AUTHENTICATE,\n(\s*payload: \[false\],)?/g)]
    expect(uses.map((use) => (use[1] ? 'takes it away' : 'gives it'))).toEqual(['gives it', 'takes it away'])
    // The one that gives it is inside commitWalletToKeychain, which the biometry screens call.
    const commit = auth.slice(auth.indexOf('const commitWalletToKeychain'), auth.indexOf('const checkWalletPIN'))
    expect(commit).toContain('type: DispatchAction.DID_AUTHENTICATE,')
  })

  it('commitWalletToKeychain is called by the biometry screens only', () => {
    const callers = files
      .filter(
        (file) => !file.endsWith('/contexts/auth.tsx') && /commitWalletToKeychain\(/.test(readFileSync(file, 'utf8'))
      )
      .map((file) => file.replace(/^.*\/(packages\/core|app)\/src\//, '$1: '))
      .sort()
    expect(callers).toEqual([
      'app: screens/Biometry.tsx',
      'packages/core: screens/Biometry.tsx',
      'packages/core: screens/ToggleBiometry.tsx',
    ])
  })
})
