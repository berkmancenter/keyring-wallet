/**
 * A code that arrives while a Connect is open never takes its place (IN-1283), with REAL navigators in the app's shape
 * and the real My Agent stack. Both connect screens are probes that go through the steps in their own state, as the real
 * ones do: the step they are at must still be there after the code, and they must still be able to finish.
 */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import {
  agentCodeOnHold,
  connectInProgress,
  heldAgentCode,
  openAgentCode,
  takeAgentCode,
} from '../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../modules/connected-agents/hcp/hcpFlag'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import MyAgentStack from '../MyAgentStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../VtaStack', () => ({ vtaScreens: () => null, roomScreens: () => null }))
jest.mock('../inConnectedAgentsRoot', () => ({ inConnectedAgentsRoot: (Screen: unknown) => Screen }))
jest.mock('../../screens/agents/AgentChatScreen', () => mockOpen())
jest.mock('../../screens/agents/AgentDetailsScreen', () => mockOpen())
jest.mock('../../screens/agents/AgentMemoriesScreen', () => mockOpen())
jest.mock('../../screens/agents/MemoryItemsScreen', () => mockOpen())
jest.mock('../../screens/agents/HcpAgentDetailsScreen', () => mockOpen())
jest.mock('../../screens/agents/HcpNewMemoryScreen', () => mockOpen())
jest.mock('../../screens/agents/HcpWhatItSawScreen', () => mockOpen())
jest.mock('../../screens/agents/YourProfileScreen', () => mockOpen())
jest.mock('../../screens/agents/AiAgentsScreen', () => {
  const R = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  return { __esModule: true, default: () => R.createElement(Text, { testID: 'list' }, 'list') }
})
function mockOpen() {
  const R = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  return { __esModule: true, default: () => R.createElement(Text, { testID: 'open' }, 'open') }
}
let mockUnmounts = 0
const mockLinks: unknown[] = []
// A press goes to the next step: naming, number, approval, done.
// A declaration, so the mocks below, which load before any `const` here, can call it.
function mockSteps() {
  const R = jest.requireActual('react')
  const { Pressable, Text } = jest.requireActual('react-native')
  const Steps = ({ route }: { route: { params?: { link?: string } } }) => {
    const [step, setStep] = R.useState(0)
    mockLinks.push(route.params?.link)
    R.useEffect(() => () => void (mockUnmounts += 1), [])
    // As the real screens say it: running until it is done.
    jest.requireActual('../../modules/connected-agents/agentCodeHooks').useConnectRunning(step < 3)
    return R.createElement(
      Pressable,
      { testID: 'next', onPress: () => setStep(step + 1) },
      R.createElement(Text, { testID: 'step' }, ['naming', 'number', 'approval', 'done'][step])
    )
  }
  return { __esModule: true, default: Steps }
}
jest.mock('../../screens/agents/ConnectAgentScreen', () => mockSteps())
jest.mock('../../screens/agents/HcpConnectScreen', () => mockSteps())

const KEY = `did:key:z6Mk${'h'.repeat(44)}`
const HCP = `https://link.trustoverip.org/t#_from=${KEY}&_id=3f2b8c1a-6d4e-4f5a-9b7c-8d9e0f1a2b3c&_type=%2Fvti%2Fflow%2Fhcp-connect%2F0.1`
const BASE = `https://link.trustoverip.org/t#_from=${KEY}&_id=abc&_exp=9999999999&_type=%2Fvti%2Fflow%2Fagent-connect%2F0.1`

const Root = createStackNavigator()
const Tabs = createBottomTabNavigator()
const TabStack = () => (
  <Tabs.Navigator screenOptions={{ unmountOnBlur: true }}>
    <Tabs.Screen name={TabStacks.MyAgentStack} component={MyAgentStack} />
  </Tabs.Navigator>
)
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)))
const open = async (screen: Screens) => {
  const navRef = React.createRef<any>()
  const view = render(
    <BasicAppContext>
      <NavigationContainer ref={navRef}>
        <Root.Navigator>
          <Root.Screen name={Stacks.TabStack} component={TabStack} />
        </Root.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )
  await settle()
  act(() =>
    navRef.current.navigate(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: { screen, params: { link: 'the first' }, initial: false },
    })
  )
  await settle()
  return { view, nav: { navigate: (name: string, params?: object) => navRef.current.navigate(name, params) }, navRef }
}

beforeEach(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
  takeAgentCode()
  mockUnmounts = 0
  mockLinks.length = 0
})
afterAll(() => {
  takeAgentCode()
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

describe.each([
  ['the base connect', Screens.ConnectAgent],
  ['the HCP connect', Screens.HcpConnect],
])('%s, when a link is opened from outside', (_, screen) => {
  it.each([
    ['naming', 0],
    ['number', 1],
    ['approval', 2],
  ] as const)('at %s: it stays at its step, finishes, and the new code goes nowhere', async (step, presses) => {
    const { view, nav } = await open(screen)
    for (let i = 0; i < presses; i++) fireEvent.press(view.getByTestId('next'))
    expect(view.getByTestId('step')).toHaveTextContent(step)
    for (const code of [HCP, BASE]) {
      let outcome: string | undefined
      act(() => void (outcome = openAgentCode(code, nav, 'outside')))
      expect(outcome).toBe('busy')
    }
    await settle()
    expect(mockUnmounts).toBe(0)
    expect(view.getByTestId('step')).toHaveTextContent(step)
    expect(heldAgentCode()).toBeUndefined()
    // The screen never got another link than its own.
    expect(new Set(mockLinks)).toEqual(new Set(['the first']))
    for (let i = presses; i < 3; i++) fireEvent.press(view.getByTestId('next'))
    expect(view.getByTestId('step')).toHaveTextContent('done')
    view.unmount()
    expect(connectInProgress()).toBe(false)
  })

  it('CONTROL: once it is done, it is not running: a code opens the AI agents tab', async () => {
    const { view, nav } = await open(screen)
    for (let i = 0; i < 3; i++) fireEvent.press(view.getByTestId('next'))
    expect(connectInProgress()).toBe(false)
    let outcome: string | undefined
    act(() => void (outcome = openAgentCode(HCP, nav, 'outside')))
    await settle()
    expect(outcome).toBe('opened')
    expect(view.getByTestId('list')).toBeTruthy()
    view.unmount()
  })

  it('CONTROL: once it is closed, the same code opens the AI agents tab', async () => {
    const { view, nav, navRef } = await open(screen)
    act(() => navRef.current.goBack())
    await settle()
    expect(connectInProgress()).toBe(false)
    act(() => void openAgentCode(HCP, nav, 'outside'))
    await settle()
    expect(view.getByTestId('list')).toBeTruthy()
    expect(heldAgentCode()?.code).toBe(HCP)
    view.unmount()
  })
})

describe.each([
  ["an agent's details", Screens.AgentDetails],
  ['a new memory', Screens.HcpNewMemory],
  ['an agent chat', Screens.AgentChat],
  ['the memories', Screens.AgentMemories],
  ['a memory', Screens.MemoryItems],
  ["a Memory access agent's details", Screens.HcpAgentDetails],
  ['what it read', Screens.HcpWhatItSaw],
  ['Your profile', Screens.YourProfile],
])('%s, when a link is opened from outside', (_, screen) => {
  it('stays open; the code waits until it is closed', async () => {
    const { view, nav, navRef } = await open(screen)
    expect(view.getByTestId('open')).toBeTruthy()
    let outcome: string | undefined
    act(() => void (outcome = openAgentCode(HCP, nav, 'outside')))
    await settle()
    expect(outcome).toBe('waits')
    expect(view.getByTestId('open')).toBeTruthy()
    expect(heldAgentCode()?.code).toBe(HCP)
    act(() => navRef.current.goBack())
    await settle()
    expect(agentCodeOnHold()).toBe(false)
    expect(heldAgentCode()?.code).toBe(HCP)
    view.unmount()
  })
})
