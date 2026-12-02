/**
 * The agent chat's composer stays above the keyboard (run 1 on 283, F4; F3 since). The chat is the contact chat's view
 * (GiftedChat), so it is lifted as the contact chat's is: by GiftedChat's own avoider, offset by the stack header's
 * height (`screens/Chat.tsx`), and never with a second avoider around it, which Chat.tsx records breaking the composer.
 */
import { HeaderHeightContext } from '@react-navigation/elements'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { GiftedChat } from 'react-native-gifted-chat'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import AgentChatScreen from '../../../screens/agents/AgentChatScreen'
import { testIdWithKey } from '../../../utils/testable'
import AgentChatView, { type AgentChatViewProps } from '../screens/AgentChatView'

const HEADER = 91

let mockService: object | undefined
jest.mock('../chat/useAgentChat', () => ({
  ...jest.requireActual('../chat/useAgentChat'),
  useAgentChatService: () => mockService,
  useAgentChat: () => ({ messages: [], reports: [], state: 'connected', stopped: false, send: jest.fn() }),
}))

const show = (over: Partial<AgentChatViewProps> = {}) =>
  render(
    <BasicAppContext>
      <AgentChatView
        name="Notes helper"
        messages={[{ id: 'm1', mine: true, text: 'hello', at: '2026-12-01T21:50:00Z' }]}
        state="connected"
        stopped={false}
        onSend={jest.fn()}
        formatTime={() => '21:50'}
        keyboardOffset={HEADER}
        {...over}
      />
    </BasicAppContext>
  )

describe('the agent chat and the keyboard (F4, F3)', () => {
  it("GiftedChat's own avoider lifts the composer, by the offset the screen gives (the header's height)", () => {
    const gifted = show().UNSAFE_getByType(GiftedChat)
    expect(gifted.props.keyboardAvoidingViewProps).toEqual({ keyboardVerticalOffset: HEADER })
  })

  it("CONTROL: exactly one avoider, GiftedChat's own, and no second one around it (as #1372's was)", () => {
    // GiftedChat's avoider is keyboard-controller's too. The jest mock draws it as a plain View: an avoider is a view
    // given a `behavior`.
    const avoiders = show()
      .UNSAFE_queryAllByType(KeyboardAvoidingView)
      .filter((v) => v.props.behavior !== undefined)
    expect(avoiders).toHaveLength(1)
    expect(avoiders[0].props.keyboardVerticalOffset).toBe(HEADER)
  })

  // Review of #1384: the strip sits above the avoider, so the avoider starts lower by the strip's height.
  it('with the strip shown (not connected), the offset is the header and the strip, as measured', () => {
    const tree = show({ state: 'notConnected', heardFromAgent: false })
    fireEvent(tree.getByTestId(testIdWithKey('AgentChatState')), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 40 } },
    })
    expect(tree.UNSAFE_getByType(GiftedChat).props.keyboardAvoidingViewProps).toEqual({
      keyboardVerticalOffset: HEADER + 40,
    })
  })

  it('CONTROL: with no strip (connected), the header alone', () => {
    expect(show({ state: 'connected' }).UNSAFE_getByType(GiftedChat).props.keyboardAvoidingViewProps).toEqual({
      keyboardVerticalOffset: HEADER,
    })
  })

  it("the screen passes the stack header's height, as the contact chat does", () => {
    mockService = {}
    const tree = render(
      <BasicAppContext>
        <HeaderHeightContext.Provider value={HEADER}>
          <AgentChatScreen
            navigation={{ goBack: jest.fn(), navigate: jest.fn(), setOptions: jest.fn() }}
            route={{ params: { agentId: 'did:key:z6MkNotes', name: 'Notes' } }}
          />
        </HeaderHeightContext.Provider>
      </BasicAppContext>
    )
    expect(tree.UNSAFE_getByType(AgentChatView).props.keyboardOffset).toBe(HEADER)
  })
})
