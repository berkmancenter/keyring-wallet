/**
 * P1's developer switch row, "Agents in rooms (P1)" (backlog 3, Section B, Part B3-Z): a second row under R4's agent
 * connect row, in its pattern. It is off by default, disabled while agent connect is off, saved in the store, and
 * handed to bifold's setAgentRoomsEnabled by the app's start-up apply on the next launch. Like R4's rows it is drawn
 * only in a build that carries agent connect (agentConnectAvailableInBuild(), #1131).
 */
import {
  AuthProvider,
  ContainerProvider,
  MainContainer,
  PersistentStorage,
  StoreProvider,
  TOKENS,
  ThemeProvider,
  testIdWithKey,
  useStore,
} from '@bifold/core'
import { act, fireEvent, render } from '@testing-library/react-native'
import path from 'path'
import React, { PropsWithChildren, useMemo } from 'react'
import { Switch } from 'react-native'
import { container } from 'tsyringe'

import { composeContainers } from '../../../container-compose'
import { KeyRingThemeNames } from '@/constants'
import { themes } from '@/theme'

import { BCLocalStorageKeys, BCState, initialState, reducer } from '../../store'
import Developer from '../Developer'

const mockSetAgentConnectEnabled = jest.fn()
const mockSetHcpEnabled = jest.fn()
const mockSetAgentRoomsEnabled = jest.fn()
// Whether the build carries agent connect (KEYRING_AGENT_CONNECT_BUILD=1, agentConnectBuild.ts): a test build here,
// as test-builds.yml makes one; the store-build case below turns it off.
let mockAvailableInBuild = true
jest.mock('@bifold/core', () => ({
  ...jest.requireActual('@bifold/core'),
  agentConnectAvailableInBuild: () => mockAvailableInBuild,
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
// The same stubs developerAgentConnect.test.tsx uses to build the app container under jest: a registered screen
// imports react-native-webview, and AppContainer.init() starts the app logger's event listeners.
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

const AGENT_ROW = testIdWithKey('ToggleEnableAgentConnect')
const ROOMS_ROW = testIdWithKey('ToggleEnableAgentRooms')

/** The developer state the screen's store holds, read after each press. */
let seen: BCState['developer'] | undefined
const Probe = () => {
  const [store] = useStore<BCState>()
  seen = store.developer
  return null
}

/** The app's context (as `BasicAppContext`), with the store starting from `state`. */
const AppContext: React.FC<PropsWithChildren<{ state: BCState }>> = ({ state, children }) => {
  const context = useMemo(() => new MainContainer(container.createChildContainer()).init(), [])
  return (
    <ContainerProvider value={context}>
      <StoreProvider initialState={state} reducer={reducer}>
        <ThemeProvider themes={themes} defaultThemeName={KeyRingThemeNames.KeyRing}>
          {children}
        </ThemeProvider>
      </StoreProvider>
    </ContainerProvider>
  )
}

const developer = (state: BCState = initialState) =>
  render(
    <AppContext state={state}>
      <AuthProvider>
        <Developer />
        <Probe />
      </AuthProvider>
    </AppContext>
  )

/** The Switch inside a row. */
const switchIn = (tree: ReturnType<typeof developer>, testID: string) =>
  tree.getByTestId(testID).findByType(Switch as unknown as React.ComponentType)

/** Whether the rooms row reads on, with agent connect turned on first, for a store starting from `state`. */
const roomsRowOnceAgentConnectIsOn = async (state: BCState) => {
  const tree = developer(state)
  await act(async () => fireEvent.press(tree.getByTestId(AGENT_ROW)))
  return { tree, on: switchIn(tree, ROOMS_ROW).props.value as boolean }
}

/** What the phone has saved (PersistentStorage), as the next launch reads it. */
const saved = new Map<string, unknown>()

/** Run the app container's state loader once, as on the next launch; what it stored, and what it told bifold. */
const nextLaunch = async () => {
  const { app } = composeContainers(
    ((key: string) => key) as never,
    () => undefined,
    () => undefined
  )
  const dispatch = jest.fn()
  await app.resolve(TOKENS.LOAD_STATE)(dispatch)
  const state = dispatch.mock.calls[0][0].payload[0] as BCState
  return { stored: state.developer.enableAgentRooms, told: mockSetAgentRoomsEnabled.mock.calls.at(-1)?.[0] }
}

beforeEach(() => {
  // Silence the Switch's "dispatchCommand was called with a ref" warning, as Developer.test.tsx does.
  jest.spyOn(console, 'error').mockImplementation(() => null)
  saved.clear()
  jest.spyOn(PersistentStorage, 'storeValueForKey').mockImplementation(async (key: string, value: unknown) => {
    saved.set(key, value)
  })
  jest
    .spyOn(PersistentStorage.prototype, 'getValueForKey')
    .mockImplementation(async (key: string) => saved.get(key) as never)
  mockSetAgentConnectEnabled.mockClear()
  mockSetHcpEnabled.mockClear()
  mockSetAgentRoomsEnabled.mockClear()
  seen = undefined
})
afterEach(() => {
  mockAvailableInBuild = true
  jest.restoreAllMocks()
})

describe('the "Agents in rooms (P1)" developer row', () => {
  it('is off by default', async () => {
    expect(initialState.developer.enableAgentRooms).toBe(false)
    const { tree, on } = await roomsRowOnceAgentConnectIsOn(initialState)
    expect(on).toBe(false)
    expect(seen?.enableAgentRooms).toBe(false)
    expect(tree.getByText('Developer.EnableAgentRooms')).toBeTruthy()
    // With nothing saved, the next launch tells bifold it is off.
    expect(await nextLaunch()).toEqual({ stored: false, told: false })
  })

  it('// control: a default of true fails the first case', async () => {
    // The first case's check, run on a store whose default is true: the row reads on, so the first case would fail.
    const defaultTrue = { ...initialState, developer: { ...initialState.developer, enableAgentRooms: true } }
    expect((await roomsRowOnceAgentConnectIsOn(defaultTrue)).on).toBe(true)
  })

  it('turning it on calls setAgentRoomsEnabled(true) on the next launch', async () => {
    const tree = developer()
    await act(async () => fireEvent.press(tree.getByTestId(AGENT_ROW)))
    await act(async () => fireEvent.press(tree.getByTestId(ROOMS_ROW)))
    expect(seen?.enableAgentRooms).toBe(true)
    expect(switchIn(tree, ROOMS_ROW).props.value).toBe(true)
    expect(saved.get(BCLocalStorageKeys.EnableAgentRooms)).toBe(true)
    // The press tells bifold at once too (R4's pattern); the next launch must tell it again from what was saved.
    mockSetAgentRoomsEnabled.mockClear()
    expect(await nextLaunch()).toEqual({ stored: true, told: true })
    // And turning it off again is what the launch after that applies.
    await act(async () => fireEvent.press(tree.getByTestId(ROOMS_ROW)))
    expect(saved.get(BCLocalStorageKeys.EnableAgentRooms)).toBe(false)
    mockSetAgentRoomsEnabled.mockClear()
    expect(await nextLaunch()).toEqual({ stored: false, told: false })
  })

  it('with agent connect off, it is disabled, and a press changes nothing', async () => {
    const tree = developer()
    expect(switchIn(tree, ROOMS_ROW).props.disabled).toBe(true)
    expect(tree.getByTestId(ROOMS_ROW).props.accessibilityState).toEqual({ disabled: true })
    await act(async () => fireEvent.press(tree.getByTestId(ROOMS_ROW)))
    expect(seen?.enableAgentRooms).toBe(false)
    expect(mockSetAgentRoomsEnabled).not.toHaveBeenCalled()
    expect(saved.has(BCLocalStorageKeys.EnableAgentRooms)).toBe(false)
    // A saved "on" still reads off, and disabled, once agent connect is switched off again.
    await act(async () => fireEvent.press(tree.getByTestId(AGENT_ROW)))
    expect(switchIn(tree, ROOMS_ROW).props.disabled).toBe(false)
    await act(async () => fireEvent.press(tree.getByTestId(ROOMS_ROW)))
    await act(async () => fireEvent.press(tree.getByTestId(AGENT_ROW)))
    expect(seen).toMatchObject({ enableAgentConnect: false, enableAgentRooms: true })
    expect(switchIn(tree, ROOMS_ROW).props.value).toBe(false)
    expect(switchIn(tree, ROOMS_ROW).props.disabled).toBe(true)
  })

  it('a store build does not draw it (agentConnectAvailableInBuild(), #1131)', () => {
    mockAvailableInBuild = false
    expect(developer().queryByTestId(ROOMS_ROW)).toBeNull()
  })
})
