/**
 * The room reads switch on load: its Developer toggle saves it, and the app's state loader reads the saved choice back
 * and hands it to bifold, as the OpenID links switch does (openIdLinksSwitch.test.ts). These rows use bifold's real
 * switch, not a mock, and read it the way the rooms screens do, through isRoomReadsEnabled(), which also needs the
 * rooms tier: the loader turns that on for everyone, so the saved choice alone decides it here.
 */
import { PersistentStorage, TOKENS, isRoomReadsEnabled, setRoomReadsEnabled } from '@bifold/core'
import path from 'path'

import { composeContainers } from '../container-compose'
import { BCLocalStorageKeys, initialState } from '../src/store'

jest.mock('@bifold/core', () => ({
  ...jest.requireActual('@bifold/core'),
  setSharedConnectEnabled: () => undefined,
  setSharedConnectInviteEnabled: () => undefined,
  // The loader also reads the login attempts from the keychain, whose native module isn't in jest; not what this
  // test is about.
  loadLoginAttempt: async () => undefined,
}))
// The same stubs stateCardSwitch.test.ts uses to build the app container under jest.
jest.mock('react-native-webview', () => ({ WebView: () => null }))
jest.mock('../src/utils/logger', () => {
  const log = jest.fn()
  return {
    __esModule: true,
    default: { startEventListeners: jest.fn(), info: log, warn: log, error: log, debug: log, trace: log },
  }
})
const bifoldCoreDir = path.resolve(__dirname, '../../packages/core')
for (const from of [__dirname, bifoldCoreDir]) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- the copy that directory resolves
  const i18nModule = require(require.resolve('i18next', { paths: [from] }))
  const i18n = i18nModule.default ?? i18nModule
  i18n.addResourceBundle ??= jest.fn()
}

const saved = new Map<string, unknown>()

/** Run the app container's state loader once; what it stored, and what bifold's switch now reads. */
const load = async () => {
  const { app } = composeContainers(
    ((key: string) => key) as never,
    () => undefined,
    () => undefined
  )
  const dispatch = jest.fn()
  await app.resolve(TOKENS.LOAD_STATE)(dispatch)
  const state = dispatch.mock.calls[0][0].payload[0]
  return { stored: state.developer.enableRoomReads, on: isRoomReadsEnabled() }
}

beforeEach(() => {
  saved.clear()
  jest
    .spyOn(PersistentStorage.prototype, 'getValueForKey')
    .mockImplementation(async (key: string) => saved.get(key) as never)
})

afterEach(() => {
  jest.restoreAllMocks()
  setRoomReadsEnabled(false)
})

describe('the room reads switch, on load', () => {
  it('is off by default', () => {
    expect(initialState.developer.enableRoomReads).toBe(false)
  })

  it('with nothing saved, it is off (control; starting from on, so a loader that never tells bifold fails)', async () => {
    setRoomReadsEnabled(true)
    expect(await load()).toEqual({ stored: false, on: false })
  })

  it('a saved "on" turns it on again after a restart', async () => {
    saved.set(BCLocalStorageKeys.EnableRoomReads, true)
    expect(await load()).toEqual({ stored: true, on: true })
  })

  it('a saved "off" keeps it off', async () => {
    saved.set(BCLocalStorageKeys.EnableRoomReads, false)
    setRoomReadsEnabled(true)
    expect(await load()).toEqual({ stored: false, on: false })
  })
})
