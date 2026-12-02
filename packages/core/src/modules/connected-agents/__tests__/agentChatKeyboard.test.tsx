/**
 * The agent chat's composer stays above the keyboard (run 1 on 283, F4: the keyboard covered it). As in a room's chat
 * (`RoomKeyboard.test.tsx`): keyboard-controller's view, which lifts on both platforms, by the measured offset. The
 * measurement itself is tested with its hook (trust-tasks keyboardOffset.test.ts).
 */
import { render, within } from '@testing-library/react-native'
import React from 'react'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import AgentChatView, { type AgentChatViewProps } from '../screens/AgentChatView'

const MEASURED = 59

// The hook's answer, one object, so the test can tell its own `onLayout` from any other.
const mockKeyboard = { ref: { current: null }, onLayout: jest.fn(), offset: MEASURED }
jest.mock('../../trust-tasks/screens/keyboardOffset', () => ({
  useMeasuredKeyboardOffset: () => mockKeyboard,
}))

const id = testIdWithKey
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
        onBack={jest.fn()}
        {...over}
      />
    </BasicAppContext>
  )

// The jest mock draws keyboard-controller's view as a plain View, so every View matches its type: it is found by the
// props only it is given, then by what it holds.
const avoidingAround = (tree: ReturnType<typeof show>, testID: string) =>
  tree
    .UNSAFE_getAllByType(KeyboardAvoidingView)
    .filter((v) => v.props.behavior !== undefined)
    .find((v) => within(v).queryByTestId(id(testID)))

describe('the agent chat and the keyboard (F4)', () => {
  it('the message box is inside a view that lifts it on both platforms, by the measured offset', () => {
    const tree = show()
    const avoiding = avoidingAround(tree, 'AgentChatInput')
    expect(avoiding).toBeTruthy()
    expect(avoiding!.props.behavior).toBe('padding')
    expect(avoiding!.props.keyboardVerticalOffset).toBe(MEASURED)
    // It is measured where it is laid out: the hook's own onLayout, so the offset follows the view (review of #1372).
    expect(avoiding!.props.onLayout).toBe(mockKeyboard.onLayout)
    // The messages move with it, so the newest stays above the box.
    expect(within(avoiding!).getByTestId(id('AgentChatBubble'))).toBeTruthy()
    expect(within(avoiding!).getByTestId(id('AgentChatSend'))).toBeTruthy()
  })

  it('CONTROL: the header is not in it, so it stays where it is', () => {
    const tree = show()
    expect(tree.getByTestId(id('AgentChatHeader'))).toBeTruthy()
    expect(avoidingAround(tree, 'AgentChatHeader')).toBeUndefined()
  })
})
