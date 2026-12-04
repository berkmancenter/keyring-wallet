/**
 * A chat opened for one contact and then for another, as a message notice opens it: REAL navigators, the real Contacts
 * stack and the real chat screen. The notice opens the chat on the route already open, with the new contact.
 */
import { useAgent, useBasicMessagesByConnectionId, useConnectionById } from '@bifold/react-hooks'
import { DidCommConnectionRecord, DidCommDidExchangeRole, DidCommDidExchangeState } from '@credo-ts/didcomm'
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import * as network from '../../src/contexts/network'
import { useChatMessagesByConnection } from '../../src/hooks/chat-messages'
import { sendChatText } from '../../src/modules/chat/send'
import ContactStack from '../../src/navigators/ContactStack'
import { Screens, Stacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../../src/modules/vrc/components/WitnessHeaderButton', () => ({ __esModule: true, default: () => null }))
jest.mock('../../src/components/tour/AttachTourStep', () => ({
  AttachTourStep: ({ children }: { children: unknown }) => children,
}))
jest.mock('../../src/modules/vrc/screens/ListContacts', () => ({ __esModule: true, default: () => null }))
jest.mock('../../src/hooks/chat-messages', () => ({
  ...jest.requireActual('../../src/hooks/chat-messages'),
  useChatMessagesByConnection: jest.fn(),
}))
jest.mock('../../src/modules/chat/send', () => ({
  sendChatText: jest.fn(async () => ({ carriedAs: 'chat' })),
}))
jest.mock('../../src/modules/chat/shown', () => ({ chatEventsShown: jest.fn(async () => undefined) }))

const connection = new DidCommConnectionRecord({
  id: '1',
  createdAt: new Date(2024, 1, 1),
  state: DidCommDidExchangeState.Completed,
  role: DidCommDidExchangeRole.Requester,
  theirDid: 'did:example:123',
  theirLabel: 'Alice',
})

type Kept = { id: string; content: { text?: unknown } }
// The mocked agent's generic records, kept in memory for each test.
const kept = new Map<string, Kept>()
const agent = (useAgent as jest.Mock)().agent as {
  genericRecords: Record<'findById' | 'save' | 'update' | 'delete', jest.Mock>
  config: { logger: { warn: jest.Mock } }
}
const records = agent.genericRecords

const field = (tree: ReturnType<typeof render>) => tree.getByPlaceholderText('Chat.MessagePlaceholder')
// Send shows once the field holds text. Its own view renders no
// children under jest's touchable mock, so it is found by gifted-chat's touchable.
const send = (tree: ReturnType<typeof render>) => tree.queryByTestId('GC_SEND_TOUCHABLE')

beforeEach(() => {
  jest.clearAllMocks()
  kept.clear()
  records.findById.mockImplementation(async (id: string) => kept.get(id) ?? null)
  records.save.mockImplementation(async (record: Kept) => void kept.set(record.id, record))
  records.update.mockImplementation(async (record: Kept) => void kept.set(record.id, record))
  records.delete.mockImplementation(async (record: Kept) => void kept.delete(record.id))
  // @ts-expect-error useConnectionById will be replaced with a mock which will have this method
  useConnectionById.mockReturnValue(connection)
  // @ts-expect-error useBasicMessagesByConnectionId will be replaced with a mock which will have this method
  useBasicMessagesByConnectionId.mockReturnValue([])
  jest.spyOn(network, 'useNetwork').mockImplementation(() => ({
    silentAssertConnectedNetwork: () => true,
    assertNetworkConnected: () => true,
    assertInternetReachable: jest.fn(),
    assertMediatorReachable: jest.fn(),
    displayNetInfoModal: jest.fn(),
    hideNetInfoModal: jest.fn(),
  }))
  ;(useChatMessagesByConnection as jest.Mock).mockReturnValue([])
})

afterAll(() => {
  // Back to the shared mock's quiet store for whatever runs next in this worker.
  records.findById.mockImplementation(async () => null)
  for (const write of [records.save, records.update, records.delete]) write.mockImplementation(async () => undefined)
})

const Root = createStackNavigator()
const Home: React.FC = () => null
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)))
const show = async () => {
  const navRef = React.createRef<any>()
  const tree = render(
    <BasicAppContext>
      <NavigationContainer ref={navRef}>
        <Root.Navigator>
          <Root.Screen name="Home" component={Home} />
          <Root.Screen name={Stacks.ContactStack} component={ContactStack} />
        </Root.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )
  await settle()
  const nav = { navigate: (name: string, params?: object) => navRef.current.navigate(name, params) }
  const open = async (connectionId: string) => {
    // As a message notice opens it (InAppMessageNotifier).
    act(() => nav.navigate(Stacks.ContactStack, { screen: Screens.Chat, params: { connectionId } }))
    // Laid out at once, as on a phone, before the kept draft is read.
    for (const wrapper of tree.getAllByTestId('GC_WRAPPER'))
      fireEvent(wrapper, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } })
    await settle()
  }
  return { tree, open, routes: () => navRef.current.getRootState() }
}

describe('a chat opened for another contact', () => {
  it('starts with an empty field', async () => {
    const { tree, open } = await show()
    await open('1')
    fireEvent.changeText(field(tree), 'for one')
    await open('2')
    expect(field(tree).props.value ?? '').toBe('')
    expect(send(tree)).toBeNull()
    expect(sendChatText).not.toHaveBeenCalled()
    tree.unmount()
  })

  it("keeps what was typed as the first chat's draft, and it is back when that chat opens again", async () => {
    const { tree, open } = await show()
    await open('1')
    fireEvent.changeText(field(tree), 'for one')
    await open('2')
    await waitFor(() => expect(kept.get('chat-draft:1')?.content.text).toBe('for one'))
    expect(kept.has('chat-draft:2')).toBe(false)
    await open('1')
    await waitFor(() => expect(field(tree).props.value).toBe('for one'))
    tree.unmount()
  })

  it('CONTROL: opened again for the same contact, its field stays as it was', async () => {
    const { tree, open } = await show()
    await open('1')
    fireEvent.changeText(field(tree), 'for one')
    await open('1')
    expect(field(tree).props.value).toBe('for one')
    tree.unmount()
  })
})
