/**
 * Agent connect, its HCP lane and agents in rooms left Developer options (Alberto, 2026-12-02): on for everyone. The
 * Developer screen has no row for them, the store keeps no setting, and the app's start-up turns all three on before
 * the first stack mounts, whatever a phone saved while they were switches. (Which list the AI agents tab draws, HCP's
 * or the base one, is decided by what the VTA serves: bifold's hcp/useHcpLane.)
 */
import { AuthProvider, PersistentStorage, TOKENS, testIdWithKey } from '@bifold/core'
import { render } from '@testing-library/react-native'
import path from 'path'
import React from 'react'

import { composeContainers } from '../../../container-compose'
import { BasicAppContext } from '../../../__mocks__/helpers/app'
import { BCLocalStorageKeys, initialState } from '../../store'
import Developer from '../Developer'

const mockSetAgentConnectEnabled = jest.fn()
const mockSetHcpEnabled = jest.fn()
const mockSetAgentRoomsEnabled = jest.fn()
jest.mock('@bifold/core', () => ({
  ...jest.requireActual('@bifold/core'),
  setAgentConnectEnabled: (enabled: boolean) => mockSetAgentConnectEnabled(enabled),
  setHcpEnabled: (enabled: boolean) => mockSetHcpEnabled(enabled),
  setAgentRoomsEnabled: (enabled: boolean) => mockSetAgentRoomsEnabled(enabled),
  // The loader also reads the login attempts from the keychain, whose native module isn't in jest.
  loadLoginAttempt: async () => undefined,
}))
const mockNavigation = jest.fn()
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}))
// The same stubs sharedConnectSwitch.test.ts uses to build the app container under jest: a registered screen imports
// react-native-webview, and AppContainer.init() starts the app logger's event listeners.
jest.mock('react-native-webview', () => ({ WebView: () => null }))
jest.mock('../../utils/logger', () => {
  const log = jest.fn()
  return {
    __esModule: true,
    default: { startEventListeners: jest.fn(), info: log, warn: log, error: log, debug: log, trace: log },
  }
})
const bifoldCoreDir = path.resolve(__dirname, '../../../../packages/core')
for (const from of [__dirname, bifoldCoreDir]) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires -- the copy that directory resolves
  const i18nModule = require(require.resolve('i18next', { paths: [from] }))
  const i18n = i18nModule.default ?? i18nModule
  i18n.addResourceBundle ??= jest.fn()
}

const developer = () =>
  render(
    <BasicAppContext>
      <AuthProvider>
        <Developer />
      </AuthProvider>
    </BasicAppContext>
  )

const saved = new Map<string, unknown>()

beforeEach(() => {
  // Silence the Switch's "dispatchCommand was called with a ref" warning, as Developer.test.tsx does.
  jest.spyOn(console, 'error').mockImplementation(() => null)
  jest.spyOn(PersistentStorage, 'storeValueForKey').mockImplementation(async () => undefined)
  saved.clear()
  jest
    .spyOn(PersistentStorage.prototype, 'getValueForKey')
    .mockImplementation(async (key: string) => saved.get(key) as never)
  mockSetAgentConnectEnabled.mockClear()
  mockSetHcpEnabled.mockClear()
  mockSetAgentRoomsEnabled.mockClear()
})
afterEach(() => jest.restoreAllMocks())

describe('agent features are not Developer switches any more', () => {
  it('the Developer screen has no row for agent connect, the HCP lane or agents in rooms', () => {
    const tree = developer()
    for (const id of ['ToggleEnableAgentConnect', 'ToggleEnableHcp', 'ToggleEnableAgentRooms'])
      expect([id, tree.queryByTestId(testIdWithKey(id))]).toEqual([id, null])
    // CONTROL: the screen is drawn, with its other switches.
    expect(tree.getByTestId(testIdWithKey('ToggleEnableTrustedApprovers'))).toBeTruthy()
  })

  it('the store keeps no setting for them', () => {
    expect(Object.keys(initialState.developer)).toEqual(
      expect.not.arrayContaining(['enableAgentConnect', 'enableHcp', 'enableAgentRooms'])
    )
  })
})

describe('the start-up turns all three on (container-imp.ts)', () => {
  /** Run the app container's state loader once; what it told bifold, last, for each. */
  const load = async () => {
    const { app } = composeContainers(
      ((key: string) => key) as never,
      () => undefined,
      () => undefined
    )
    await app.resolve(TOKENS.LOAD_STATE)(jest.fn())
    return [mockSetAgentConnectEnabled, mockSetHcpEnabled, mockSetAgentRoomsEnabled].map(
      (m) => m.mock.calls.at(-1)?.[0]
    )
  }

  it('with nothing saved: on, all three', async () => {
    expect(await load()).toEqual([true, true, true])
  })

  it('a stored value that cannot be read does not keep them off: turned on before any read', async () => {
    jest.spyOn(PersistentStorage.prototype, 'getValueForKey').mockImplementation(async () => {
      throw new Error('storage unavailable')
    })
    const { app } = composeContainers(
      ((key: string) => key) as never,
      () => undefined,
      () => undefined
    )
    await app
      .resolve(TOKENS.LOAD_STATE)(jest.fn())
      .catch(() => undefined)
    expect([mockSetAgentConnectEnabled, mockSetHcpEnabled, mockSetAgentRoomsEnabled].map((m) => m.mock.calls)).toEqual([
      [[true]],
      [[true]],
      [[true]],
    ])
  })

  it('CONTROL: what a phone saved while they were switches (off) is not read: still on, all three', async () => {
    saved.set(BCLocalStorageKeys.EnableAgentConnect, false)
    saved.set(BCLocalStorageKeys.EnableHcp, false)
    saved.set(BCLocalStorageKeys.EnableAgentRooms, false)
    expect(await load()).toEqual([true, true, true])
    // Each is told once, with true: nothing turns one off again.
    for (const m of [mockSetAgentConnectEnabled, mockSetHcpEnabled, mockSetAgentRoomsEnabled])
      expect(m.mock.calls).toEqual([[true]])
  })
})
