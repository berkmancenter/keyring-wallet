/**
 * Requests is in the My Agent tab, where the tab's badge counts what waits, with REAL navigators in the app's shape and
 * the real My Agent stack and AI agents screen. The AI agents' row opens Requests, a notification's link opens it, and
 * Back from it reaches the AI agents. Requests itself is a probe; its own screen is VtaRequestsScreen's test.
 */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { myAgentLinkParams, myAgentLinkRoute, requestsRoute } from '../../modules/trust-tasks/module/vtiLinks'
import { requestsHome } from '../../modules/trust-tasks/screens/VtaRequests'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'
import MyAgentStack from '../MyAgentStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('../VtaStack', () => ({ vtaScreens: () => null, roomScreens: () => null }))
// The wrapper is left out here: the probes need none of its services. requestsAndDetailsRoots.test.tsx has the real one.
jest.mock('../inConnectedAgentsRoot', () => ({ inConnectedAgentsRoot: (Screen: unknown) => Screen }))
function mockProbe(testID: string) {
  const R = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  return { __esModule: true, default: () => R.createElement(Text, { testID }, testID) }
}
jest.mock('../../modules/trust-tasks/screens/VtaRequests', () => ({
  ...mockProbe('requests'),
  requestsHome: jest.requireActual('../../modules/trust-tasks/screens/VtaRequests').requestsHome,
}))
jest.mock('../../screens/agents/AgentChatScreen', () => mockProbe('chat'))
jest.mock('../../screens/agents/AgentDetailsScreen', () => mockProbe('details'))
jest.mock('../../screens/agents/ConnectAgentScreen', () => mockProbe('connect'))
jest.mock('../../screens/agents/AgentMemoriesScreen', () => mockProbe('memories'))
// The AI agents screen is the real one, its list left at the lane check: the row above the list is what is read here.
jest.mock('../../modules/connected-agents/hcp/useHcpLane', () => ({ useHcpLane: () => 'checking' }))
jest.mock('../../screens/agents/useAgentCodeArrival', () => ({
  useAgentCodeArrival: () => ({ refusal: undefined, dismiss: () => undefined }),
}))
let mockWaiting = 0
jest.mock('../../modules/trust-tasks/module/waitingRequests', () => ({
  ...jest.requireActual('../../modules/trust-tasks/module/waitingRequests'),
  useWaitingRequestsCount: () => mockWaiting,
}))

const Root = createStackNavigator()
const Tabs = createBottomTabNavigator()
const Other = () => null
const TabStack = () => (
  <Tabs.Navigator screenOptions={{ unmountOnBlur: true }}>
    <Tabs.Screen name={TabStacks.ContactStack} component={Other} />
    <Tabs.Screen name={TabStacks.MyAgentStack} component={MyAgentStack} />
  </Tabs.Navigator>
)

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)))
const show = async () => {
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
  return { view, navRef }
}
/** The routes of the stack the focused screen is in, by name. */
const focusedStack = (state: any): string[] => {
  const route = state.routes[state.index]
  return route.state ? focusedStack(route.state) : state.routes.map((r: { name: string }) => r.name)
}

beforeEach(() => {
  setAgentConnectEnabled(true)
  mockWaiting = 0
})
afterEach(() => setAgentConnectEnabled(false))

it('the tab the badge is on opens on the AI agents, whose row opens Requests; Back is the AI agents', async () => {
  mockWaiting = 2
  const { view, navRef } = await show()
  act(() => navRef.current.navigate(Stacks.TabStack, { screen: TabStacks.MyAgentStack }))
  await settle()
  expect(view.getByTestId(testIdWithKey('AiAgentsRequestsRowCount'))).toHaveTextContent('Requests.RowWaiting')
  fireEvent.press(view.getByTestId(testIdWithKey('AiAgentsRequestsRow')))
  await settle()
  expect(view.getByTestId('requests')).toBeTruthy()
  expect(focusedStack(navRef.current.getRootState())).toEqual([Screens.AiAgents, Screens.VtaRequests])
  act(() => navRef.current.goBack())
  await settle()
  expect(view.queryByTestId('requests')).toBeNull()
  expect(view.getByTestId(testIdWithKey('AiAgentsRequestsRow'))).toBeTruthy()
  view.unmount()
})

it('CONTROL: with nothing waiting, the AI agents have no Requests row', async () => {
  const { view, navRef } = await show()
  act(() => navRef.current.navigate(Stacks.TabStack, { screen: TabStacks.MyAgentStack }))
  await settle()
  expect(view.getByTestId(testIdWithKey('AiAgentsChecking'))).toBeTruthy()
  expect(view.queryByTestId(testIdWithKey('AiAgentsRequestsRow'))).toBeNull()
  view.unmount()
})

it("a notification's link, from another tab, opens Requests in the My Agent tab over the AI agents", async () => {
  const route = myAgentLinkRoute('VtaRequests')
  expect(route).toEqual(requestsRoute())
  const { view, navRef } = await show()
  expect(focusedStack(navRef.current.getRootState())).toEqual([TabStacks.ContactStack, TabStacks.MyAgentStack])
  act(() => navRef.current.navigate(route.name, route.params))
  await settle()
  expect(view.getByTestId('requests')).toBeTruthy()
  expect(focusedStack(navRef.current.getRootState())).toEqual([Screens.AiAgents, Screens.VtaRequests])
  act(() => navRef.current.goBack())
  await settle()
  expect(focusedStack(navRef.current.getRootState())).toEqual([Screens.AiAgents])
  view.unmount()
})

it('CONTROL: with agent connect off, the link goes to the tab of old, with its own params', () => {
  setAgentConnectEnabled(false)
  expect(requestsRoute()).toBeUndefined()
  expect(myAgentLinkRoute('VtaRequests')).toEqual({
    name: Stacks.TabStack,
    params: { screen: TabStacks.MyAgentStack, params: myAgentLinkParams('VtaRequests') },
  })
})

it('with nothing under it, Requests goes back to the AI agents where they are, else to the VTA home', () => {
  expect(requestsHome([Screens.AiAgents, Screens.VtaRequests], Screens.VtaAgent)).toBe(Screens.AiAgents)
  // Control: in the VTA's own stack (agent connect off), the home it was given.
  expect(requestsHome([Screens.VtaAgent, Screens.VtaRequests], Screens.VtaAgent)).toBe(Screens.VtaAgent)
  expect(requestsHome(undefined, Screens.MyAgent)).toBe(Screens.MyAgent)
})
