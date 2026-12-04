/**
 * An agent's chat opened from Contacts, with REAL navigators and the real Contacts stack: it opens over the list, in the
 * same stack, and Back is the list. The list and the chat are probes; what the list's tap asks for is agentRoutes' test.
 */
import { NavigationContainer } from '@react-navigation/native'
import { act, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { Screens } from '../../types/navigators'
import ContactStack from '../ContactStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// The wrapper is left out here: the probes need none of its services. contactsAgentChatRoot.test.tsx has the real one.
jest.mock('../inConnectedAgentsRoot', () => ({ inConnectedAgentsRoot: (Screen: unknown) => Screen }))
jest.mock('../../modules/vrc/components/WitnessHeaderButton', () => ({ __esModule: true, default: () => null }))
jest.mock('../../components/tour/AttachTourStep', () => ({
  AttachTourStep: ({ children }: { children: unknown }) => children,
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
jest.mock('../../modules/vrc/screens/ListContacts', () => mockProbe('list'))
jest.mock('../../screens/agents/AgentChatScreen', () => mockProbe('chat'))
jest.mock('../../screens/Chat', () => mockProbe('personChat'))
jest.mock('../../modules/vrc/screens/ContactDetails', () => mockProbe('contact'))

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)))
const open = async () => {
  const navRef = React.createRef<any>()
  const view = render(
    <BasicAppContext>
      <NavigationContainer ref={navRef}>
        <ContactStack />
      </NavigationContainer>
    </BasicAppContext>
  )
  await settle()
  return { view, navRef }
}
afterEach(() => setAgentConnectEnabled(false))

it('opens over the list, and Back is the list', async () => {
  setAgentConnectEnabled(true)
  const { view, navRef } = await open()
  expect(view.getByTestId('list')).toBeTruthy()
  act(() => navRef.current.navigate(Screens.AgentChat, { agentId: 'did:key:agent-1', name: 'Bea' }))
  await settle()
  expect(view.getByTestId('chat')).toHaveTextContent('did:key:agent-1')
  expect(navRef.current.getState().routes.map((r: { name: string }) => r.name)).toEqual([
    Screens.Contacts,
    Screens.AgentChat,
  ])
  act(() => navRef.current.goBack())
  await settle()
  expect(view.queryByTestId('chat')).toBeNull()
  expect(view.getByTestId('list')).toBeTruthy()
  view.unmount()
})

it('CONTROL: with agent connect off, the chat is not registered', async () => {
  setAgentConnectEnabled(false)
  const { view, navRef } = await open()
  // The stack's own state, which the container gives once something is asked of it: the list is there, the chat is not.
  act(() => navRef.current.navigate(Screens.Contacts))
  await settle()
  const { routeNames } = navRef.current.getRootState()
  expect(routeNames).toContain(Screens.Contacts)
  expect(routeNames).not.toContain(Screens.AgentChat)
  view.unmount()
})
