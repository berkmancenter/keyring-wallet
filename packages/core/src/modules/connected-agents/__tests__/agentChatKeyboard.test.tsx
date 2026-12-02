/**
 * The agent chat's composer stays above the keyboard (run 1 on 283, F4; F3 since). The chat is the contact chat's view
 * (GiftedChat), lifted by GiftedChat's own avoider and never with a second avoider around it, which Chat.tsx records
 * breaking the composer. The avoider's offset is where GiftedChat starts on screen, measured (283.4 on an iPhone: the
 * header's height left out the tabs' safe area above it, and the keyboard covered the message box). The measurement
 * itself is tested with its hook (trust-tasks keyboardOffset.test.ts); here, that it measures the view GiftedChat is in.
 */
import { HeaderHeightContext } from '@react-navigation/elements'
import { act, render } from '@testing-library/react-native'
import React from 'react'
import { type LayoutChangeEvent, View } from 'react-native'
import { GiftedChat } from 'react-native-gifted-chat'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import AgentChatScreen from '../../../screens/agents/AgentChatScreen'
import { testIdWithKey } from '../../../utils/testable'
import AgentChatView, { type AgentChatViewProps } from '../screens/AgentChatView'

const HEADER = 91
// Where GiftedChat's view starts on screen: below the safe area, the header and anything else above it.
const ON_SCREEN = 153

type Measured = {
  measureInWindow?: (cb: (x: number, y: number) => void) => void
  measure?: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void
}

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

// Where each view is on screen. React Native's jest View is a class whose measureInWindow and measure are bare mocks
// that never answer (jest/mocks/View.js, MockNativeMethods): a ref to a View is that instance. So each one answers
// here: the View GiftedChat is drawn in says ON_SCREEN, every other View 0, so a measurement of the wrong view gives 0
// and none at all leaves the header's height.
const placeViews = (tree: ReturnType<typeof show>) => {
  for (const view of tree.UNSAFE_queryAllByType(View)) {
    const y = (view.props as { children?: { type?: unknown } }).children?.type === GiftedChat ? ON_SCREEN : 0
    const instance = view.instance as Measured | null
    if (!instance) continue
    instance.measureInWindow = (cb) => cb(0, y)
    instance.measure = (cb) => cb(0, 0, 400, 600, 0, y)
  }
}

// GiftedChat's avoider (keyboard-controller's; the jest mock draws it as a plain View, given a `behavior`).
const avoider = (tree: ReturnType<typeof show>) =>
  tree.UNSAFE_queryAllByType(KeyboardAvoidingView).filter((v) => v.props.behavior !== undefined)
const laidOut = (tree: ReturnType<typeof show>) => {
  placeViews(tree)
  // The avoider is laid out: GiftedChat hands it the onLayout the chat passed (keyboardAvoidingViewProps).
  const { onLayout } = avoider(tree)[0].props as { onLayout?: (e: LayoutChangeEvent) => void }
  expect(onLayout).toBeDefined()
  act(() => onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } } as LayoutChangeEvent))
}
const offset = (tree: ReturnType<typeof show>) =>
  tree.UNSAFE_getByType(GiftedChat).props.keyboardAvoidingViewProps.keyboardVerticalOffset

describe('the agent chat and the keyboard (F4, F3)', () => {
  it("once laid out, GiftedChat's own avoider is offset by where GiftedChat starts on screen, measured", () => {
    const tree = show()
    laidOut(tree)
    expect(offset(tree)).toBe(ON_SCREEN)
  })

  it("until it is laid out, by the header's height the screen gives", () => {
    expect(offset(show())).toBe(HEADER)
  })

  it("CONTROL: exactly one avoider, GiftedChat's own, and no second one around it (as #1372's was)", () => {
    const tree = show()
    laidOut(tree)
    expect(avoider(tree)).toHaveLength(1)
    expect(avoider(tree)[0].props.keyboardVerticalOffset).toBe(ON_SCREEN)
  })

  it('with the strip shown (not connected), the measured place already counts it: nothing is added', () => {
    const tree = show({ state: 'notConnected', heardFromAgent: false })
    expect(tree.getByTestId(testIdWithKey('AgentChatState'))).toBeTruthy()
    laidOut(tree)
    expect(offset(tree)).toBe(ON_SCREEN)
  })

  it("the screen passes the stack header's height, as the contact chat does", () => {
    mockService = { markSeen: jest.fn(async () => undefined) }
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
