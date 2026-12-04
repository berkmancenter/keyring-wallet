/**
 * An agent's chat, opened for one agent and then for another in the same stack, with REAL navigators, the real stacks and
 * the real chat screen. The chat's hooks are stood in for.
 */
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { openChatOf } from '../../components/InAppMessageNotifier'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'
import ContactStack from '../ContactStack'
import MessageStack from '../MessageStack'
import MyAgentStack from '../MyAgentStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../VtaStack', () => ({ vtaScreens: () => null, roomScreens: () => null }))
jest.mock('../inConnectedAgentsRoot', () => ({ inConnectedAgentsRoot: (Screen: unknown) => Screen }))
jest.mock('../withAgentChats', () => ({ withAgentChats: (Screen: unknown) => Screen }))
jest.mock('../roomsWithAgents', () => ({
  RoomWithAgents: () => null,
  RoomInfoWithAgents: () => null,
  RoomPartWithAgents: () => null,
}))
jest.mock('../../screens/Messages', () => ({ __esModule: true, default: () => null }))
jest.mock('../../modules/vrc/screens/ListContacts', () => ({ __esModule: true, default: () => null }))
jest.mock('../../modules/vrc/components/WitnessHeaderButton', () => ({ __esModule: true, default: () => null }))
jest.mock('../../components/tour/AttachTourStep', () => ({
  AttachTourStep: ({ children }: { children: unknown }) => children,
}))
jest.mock('../../screens/agents/AiAgentsScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../../components/chat/useChatAttended', () => ({ useChatAttended: () => true }))
jest.mock('../../modules/connected-agents/ownerName', () => ({ useAgentOwnerName: () => undefined }))
const mockSent: [string, string][] = []
const mockService = { markSeen: async () => undefined }
jest.mock('../../modules/connected-agents/chat/useAgentChat', () => ({
  ...jest.requireActual('../../modules/connected-agents/chat/useAgentChat'),
  useAgentChatService: () => mockService,
  useAgentChat: (agentId: string) => ({
    messages: [],
    reports: [],
    state: 'connected',
    stopped: false,
    unanswered: 0,
    send: async (text: string) => void mockSent.push([agentId, text]),
    retry: async () => undefined,
  }),
}))

const Root = createStackNavigator()
const Tabs = createBottomTabNavigator()
const TabStack = () => (
  <Tabs.Navigator screenOptions={{ unmountOnBlur: true }}>
    <Tabs.Screen name={TabStacks.MessageStack} component={MessageStack} />
    <Tabs.Screen name={TabStacks.MyAgentStack} component={MyAgentStack} />
    <Tabs.Screen name={TabStacks.ContactStack} component={ContactStack} />
  </Tabs.Navigator>
)

const A = { agentId: 'did:key:a', name: 'Alpha' }
const B = { agentId: 'did:key:b', name: 'Beta' }
type Nav = { navigate: (name: string, params?: object) => void }
const OPENERS: [string, (nav: Nav, agent: typeof A) => void][] = [
  ['Messages, as a message notice opens it', (nav, agent) => openChatOf(nav, { kind: 'agent', ...agent })],
  [
    'My Agent',
    (nav, agent) =>
      nav.navigate(Stacks.TabStack, {
        screen: TabStacks.MyAgentStack,
        params: { screen: Screens.AgentChat, initial: false, params: agent },
      }),
  ],
  [
    'Contacts',
    (nav, agent) =>
      nav.navigate(Stacks.TabStack, {
        screen: TabStacks.ContactStack,
        params: { screen: Screens.AgentChat, initial: false, params: agent },
      }),
  ],
]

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
  return { view, nav: { navigate: (name: string, params?: object) => navRef.current.navigate(name, params) } as Nav }
}
type View = Awaited<ReturnType<typeof show>>['view']
/** gifted-chat draws its composer only after its first layout with a height. */
const laidOut = async (view: View) => {
  await settle()
  for (const wrapper of view.getAllByTestId('GC_WRAPPER'))
    fireEvent(wrapper, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } })
  await settle()
}
const field = (view: View) => view.getByTestId(testIdWithKey('AgentChatInput'))

beforeEach(() => {
  setAgentConnectEnabled(true)
  mockSent.length = 0
})
afterEach(() => setAgentConnectEnabled(false))

describe.each(OPENERS)('%s', (_, open) => {
  it('each agent starts with an empty field', async () => {
    const { view, nav } = await show()
    act(() => open(nav, A))
    await laidOut(view)
    fireEvent.changeText(field(view), 'for Alpha')
    expect(field(view).props.value).toBe('for Alpha')

    act(() => open(nav, B))
    await laidOut(view)
    expect(field(view).props.value ?? '').toBe('')
    fireEvent.press(view.getByTestId('GC_SEND_TOUCHABLE'))
    expect(mockSent).toEqual([])

    fireEvent.changeText(field(view), 'for Beta')
    fireEvent.press(view.getByTestId('GC_SEND_TOUCHABLE'))
    expect(mockSent).toEqual([[B.agentId, 'for Beta']])
    view.unmount()
  })

  it('CONTROL: opened again for the same agent, its field stays as it was', async () => {
    const { view, nav } = await show()
    act(() => open(nav, A))
    await laidOut(view)
    fireEvent.changeText(field(view), 'for Alpha')
    act(() => open(nav, A))
    await laidOut(view)
    expect(field(view).props.value).toBe('for Alpha')
    view.unmount()
  })
})
