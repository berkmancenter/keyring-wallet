/**
 * Connect an agent, opened for a room's persona (283.9): with REAL navigators in the app's shape (a root stack, the
 * tabs, the real My Agent stack) and the room's own `openConnectAgentFor`. A ConnectAgent screen left open for one
 * persona is not reused for another: the second opens its own screen, fresh, for that persona. Opened for none (the
 * tab's Connect), every way in shares one screen, as before. The screen itself is a probe that counts its mounts and
 * keeps a choice in its own state, as the form does.
 */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { openConnectAgentFor } from '../../modules/rooms/components/AddAgentFlow'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import MyAgentStack, { connectAgentScreenId } from '../MyAgentStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// The stack's other screens, as nothing: only ConnectAgent is under test. Each agent screen is drawn bare.
jest.mock('../VtaStack', () => ({ vtaScreens: () => null, roomScreens: () => null }))
jest.mock('../inConnectedAgentsRoot', () => ({ inConnectedAgentsRoot: (Screen: unknown) => Screen }))
jest.mock('../../screens/agents/AgentChatScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../screens/agents/AgentDetailsScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../screens/agents/AgentMemoriesScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../screens/agents/HcpAgentDetailsScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../screens/agents/HcpConnectScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../screens/agents/HcpNewMemoryScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../screens/agents/HcpWhatItSawScreen', () => ({ __esModule: true, default: () => null }))
// The AI agents tab: its Connect, which opens ConnectAgent for no persona.
jest.mock('../../screens/agents/AiAgentsScreen', () => {
  const R = jest.requireActual('react')
  const { Pressable } = jest.requireActual('react-native')
  return {
    __esModule: true,
    default: ({ navigation }: { navigation: { navigate: (screen: string) => void } }) =>
      R.createElement(Pressable, { testID: 'tabConnect', onPress: () => navigation.navigate('Connect an agent') }),
  }
})
// ConnectAgent: shows the persona it was opened for and a choice kept in its own state; counts its mounts.
let mockMounts: string[] = []
jest.mock('../../screens/agents/ConnectAgentScreen', () => {
  const R = jest.requireActual('react')
  const { Pressable, Text } = jest.requireActual('react-native')
  const Probe = ({ route }: { route: { params?: { actingAs?: string } } }) => {
    const opened = route.params?.actingAs ?? 'none'
    const [picked, setPicked] = R.useState('nothing')
    // Once per mount: the persona the screen was first opened for.
    R.useEffect(() => {
      mockMounts.push(opened)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return R.createElement(
      Pressable,
      { testID: 'probe', onPress: () => setPicked('picked') },
      R.createElement(Text, { testID: 'probeText' }, `${opened}:${picked}`)
    )
  }
  return { __esModule: true, default: Probe }
})

const Root = createStackNavigator()
const Tabs = createBottomTabNavigator()
const TabStack = () => (
  <Tabs.Navigator screenOptions={{ unmountOnBlur: true }}>
    <Tabs.Screen name={TabStacks.MyAgentStack} component={MyAgentStack} />
  </Tabs.Navigator>
)
const App = ({ navRef }: { navRef: React.RefObject<any> }) => (
  <BasicAppContext>
    <NavigationContainer ref={navRef}>
      <Root.Navigator>
        <Root.Screen name={Stacks.TabStack} component={TabStack} />
      </Root.Navigator>
    </NavigationContainer>
  </BasicAppContext>
)

const ROOM_A = 'did:webvh:persona-a'
const ROOM_B = 'did:webvh:persona-b'

/** The routes of the My Agent stack, by name and the persona each was opened for. */
const agentStack = (navRef: React.RefObject<any>): string[] => {
  const tab = navRef.current.getRootState().routes[0].state.routes[0]
  return tab.state.routes.map((r: any) => `${r.name}:${r.params?.actingAs ?? '-'}`)
}
const shown = (tree: ReturnType<typeof render>) =>
  tree
    .getAllByTestId('probeText')
    .map((n) => String(n.props.children))
    .at(-1)

beforeEach(() => {
  mockMounts = []
  setAgentConnectEnabled(true)
})
afterEach(() => setAgentConnectEnabled(false))

const start = async () => {
  const navRef = React.createRef<any>()
  const tree = render(<App navRef={navRef} />)
  await act(async () => undefined)
  return { navRef, tree }
}
const openFor = (navRef: React.RefObject<any>, persona: string | undefined) =>
  act(async () => {
    openConnectAgentFor(navRef.current, persona)
  })

test('a room opening Connect for another persona gets its own screen, fresh, over the one left open', async () => {
  const { navRef, tree } = await start()
  await openFor(navRef, ROOM_A)
  // Something chosen on the first, as a person would.
  await act(async () => {
    fireEvent.press(tree.getAllByTestId('probe').at(-1)!)
  })
  expect(shown(tree)).toBe(`${ROOM_A}:picked`)

  await openFor(navRef, ROOM_B)
  expect(mockMounts).toEqual([ROOM_A, ROOM_B])
  expect(shown(tree)).toBe(`${ROOM_B}:nothing`)
  expect(agentStack(navRef)).toEqual([
    `${Screens.AiAgents}:-`,
    `${Screens.ConnectAgent}:${ROOM_A}`,
    `${Screens.ConnectAgent}:${ROOM_B}`,
  ])
})

test('CONTROL: the same persona again returns to its screen, as it was', async () => {
  const { navRef, tree } = await start()
  await openFor(navRef, ROOM_A)
  await act(async () => {
    fireEvent.press(tree.getAllByTestId('probe').at(-1)!)
  })
  await openFor(navRef, ROOM_A)
  expect(mockMounts).toEqual([ROOM_A])
  expect(shown(tree)).toBe(`${ROOM_A}:picked`)
})

test("CONTROL: opened for no persona, the tab's Connect and a room's share one screen", async () => {
  const { navRef, tree } = await start()
  await act(async () => {
    fireEvent.press(tree.getByTestId('tabConnect'))
  })
  await openFor(navRef, undefined)
  expect(mockMounts).toEqual(['none'])
  expect(agentStack(navRef)).toEqual([`${Screens.AiAgents}:-`, `${Screens.ConnectAgent}:-`])
})

test('the id: one per persona, one shared by every other way in', () => {
  expect(connectAgentScreenId({ actingAs: ROOM_A })).toBe(`actingAs:${ROOM_A}`)
  expect(connectAgentScreenId({ actingAs: ROOM_A })).not.toBe(connectAgentScreenId({ actingAs: ROOM_B }))
  expect(connectAgentScreenId(undefined)).toBe('connect')
  expect(connectAgentScreenId({ againFrom: 'did:key:agent' })).toBe('connect')
  expect(connectAgentScreenId({ link: 'https://example.org/pair' })).toBe('connect')
})
