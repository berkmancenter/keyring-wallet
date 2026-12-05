/**
 * An agent's details, opened from its chat in Messages and in Contacts, with REAL navigators in the app's shape, the
 * real Messages and Contacts stacks and the real chat screen: the chat's Details opens them in the same stack, and Back
 * returns to the chat. Before, they opened on the My Agent tab, which unmounted the chat's tab, and Back went to the AI
 * agents. The details are a probe; the chat's hooks are stood in for.
 */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'
import ContactStack from '../ContactStack'
import MessageStack from '../MessageStack'
import MyAgentStack from '../MyAgentStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('../VtaStack', () => ({ vtaScreens: () => null, roomScreens: () => null }))
// The wrapper is left out here: the probes need none of its services. requestsAndDetailsRoots.test.tsx has the real one.
jest.mock('../inConnectedAgentsRoot', () => ({ inConnectedAgentsRoot: (Screen: unknown) => Screen }))
jest.mock('../withAgentChats', () => ({ withAgentChats: (Screen: unknown) => Screen }))
jest.mock('../roomsWithAgents', () => ({
  RoomWithAgents: () => null,
  RoomInfoWithAgents: () => null,
  RoomPartWithAgents: () => null,
}))
function mockProbe(testID: string) {
  const R = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  return {
    __esModule: true,
    default: ({ route }: { route?: { params?: { agentId?: string } } }) =>
      R.createElement(Text, { testID }, route?.params?.agentId ?? testID),
  }
}
jest.mock('../../screens/Messages', () => mockProbe('messages'))
jest.mock('../../modules/vrc/screens/ListContacts', () => mockProbe('contacts'))
jest.mock('../../modules/vrc/components/WitnessHeaderButton', () => ({ __esModule: true, default: () => null }))
jest.mock('../../components/tour/AttachTourStep', () => ({
  AttachTourStep: ({ children }: { children: unknown }) => children,
}))
jest.mock('../../screens/agents/AiAgentsScreen', () => mockProbe('aiAgents'))
jest.mock('../../screens/agents/AgentDetailsScreen', () => mockProbe('details'))
jest.mock('../../modules/trust-tasks/screens/VtaRequests', () => mockProbe('requests'))
jest.mock('../../components/chat/useChatAttended', () => ({ useChatAttended: () => true }))
jest.mock('../../modules/connected-agents/ownerName', () => ({ useAgentOwnerName: () => undefined }))
const mockService = { markSeen: async () => undefined }
jest.mock('../../modules/connected-agents/chat/useAgentChat', () => ({
  ...jest.requireActual('../../modules/connected-agents/chat/useAgentChat'),
  useAgentChatService: () => mockService,
  useAgentChat: () => ({
    messages: [],
    reports: [],
    state: 'connected',
    stopped: false,
    unanswered: 0,
    send: async () => undefined,
    retry: async () => undefined,
  }),
}))

const Root = createStackNavigator()
const Tabs = createBottomTabNavigator()
const TabStack = () => (
  <Tabs.Navigator screenOptions={{ unmountOnBlur: true }}>
    <Tabs.Screen name={TabStacks.ContactStack} component={ContactStack} />
    <Tabs.Screen name={TabStacks.MessageStack} component={MessageStack} />
    <Tabs.Screen name={TabStacks.MyAgentStack} component={MyAgentStack} />
  </Tabs.Navigator>
)

const A = { agentId: 'did:key:a', name: 'Alpha' }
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
/** The focused tab, and the routes of the stack the focused screen is in, by name. */
const where = (state: any): { tab?: string; stack: string[] } => {
  const tabs = state.routes[state.index].state
  const tab = tabs?.routes[tabs.index]
  return { tab: tab?.name, stack: tab?.state?.routes.map((r: { name: string }) => r.name) ?? [] }
}

beforeEach(() => setAgentConnectEnabled(true))
afterEach(() => setAgentConnectEnabled(false))

describe.each([
  ['Messages', TabStacks.MessageStack, Screens.Messages],
  ['Contacts', TabStacks.ContactStack, Screens.Contacts],
])('from an agent chat in %s', (_, tab, list) => {
  it("the chat's Details opens the details in the same stack, and Back returns to the chat", async () => {
    const { view, navRef } = await show()
    act(() =>
      navRef.current.navigate(Stacks.TabStack, {
        screen: tab,
        // As the app opens a chat on another tab (openChatOf): the stack's list stays under it.
        params: { screen: Screens.AgentChat, params: A, initial: false },
      })
    )
    await settle()
    expect(where(navRef.current.getRootState())).toEqual({ tab, stack: [list, Screens.AgentChat] })
    fireEvent.press(view.getByTestId(testIdWithKey('AgentChatDetails')))
    await settle()
    expect(view.getByTestId('details')).toHaveTextContent(A.agentId)
    expect(where(navRef.current.getRootState())).toEqual({
      tab,
      stack: [list, Screens.AgentChat, Screens.AgentDetails],
    })
    act(() => navRef.current.goBack())
    await settle()
    expect(view.queryByTestId('details')).toBeNull()
    expect(where(navRef.current.getRootState())).toEqual({ tab, stack: [list, Screens.AgentChat] })
    // The chat is shown again: its header's Details is there.
    expect(view.getByTestId(testIdWithKey('AgentChatDetails'))).toBeTruthy()
    view.unmount()
  })
})

it('CONTROL: with agent connect off, neither stack registers the details', async () => {
  setAgentConnectEnabled(false)
  const { view, navRef } = await show()
  for (const tab of [TabStacks.ContactStack, TabStacks.MessageStack]) {
    act(() => navRef.current.navigate(Stacks.TabStack, { screen: tab }))
    await settle()
    const tabs = navRef.current.getRootState().routes[0].state
    expect(tabs.routes[tabs.index].state.routeNames).not.toContain(Screens.AgentDetails)
  }
  view.unmount()
})
