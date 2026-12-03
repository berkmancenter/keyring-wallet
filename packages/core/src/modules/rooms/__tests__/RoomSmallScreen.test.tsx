/**
 * IN-1248 (a tester on an iPhone 12 mini; Alberto: "All of it"): with the keyboard up, a room's header card, "Writing
 * as" and the composer left a sliver of chat, and the keyboard could not be put away. Now:
 *
 * - the keyboard goes down with a drag on the chat (interactive on iOS, on-drag on Android) or a tap on its empty space;
 * - the room's name is the bar's title once the room is known (it was "Room");
 * - the header card folds away while the keyboard is up, and comes back once it goes down;
 * - the header's community-and-date line is one line;
 * - "Writing as" is drawn 30 pt tall, with a 44 pt target.
 */
import { act, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Platform, StyleSheet } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { RoomComposer } from '../components/RoomComposer'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { RoomsService } from '../types'

let mockService: RoomsService | undefined
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: { roomId: 'did:webvh:sample:planning' } }),
}))
// keyboard-controller as jestSetup draws it, with its app-wide events kept so a test can say the keyboard moved.
const mockKeyboard: Record<string, Set<() => void>> = { keyboardWillShow: new Set(), keyboardWillHide: new Set() }
jest.mock('react-native-keyboard-controller', () => {
  const { ScrollView, View } = jest.requireActual('react-native')
  return {
    KeyboardProvider: ({ children }: { children: unknown }) => children,
    KeyboardAwareScrollView: ScrollView,
    KeyboardAvoidingView: View,
    KeyboardEvents: {
      addListener: (event: string, listener: () => void) => {
        mockKeyboard[event]?.add(listener)
        return { remove: () => mockKeyboard[event]?.delete(listener) }
      },
    },
    OverKeyboardView: ({ visible, children }: { visible: boolean; children: unknown }) => (visible ? children : null),
  }
})
const keyboard = (event: 'keyboardWillShow' | 'keyboardWillHide') =>
  act(() => {
    for (const listener of mockKeyboard[event]) listener()
  })

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Room = require('../screens/Room').default
const navigation = jest.requireMock('@react-navigation/native').useNavigation() as { setOptions: jest.Mock }
const id = (key: string) => testIdWithKey(key)

const show = async () => {
  const tree = render(
    <BasicAppContext>
      <Room />
    </BasicAppContext>
  )
  await waitFor(() => tree.getByTestId(id('RoomHeader')))
  return tree
}

beforeEach(() => {
  mockService = createSampleRoomsService()
  navigation.setOptions.mockClear()
})

describe('a room on a small phone, with the keyboard up (IN-1248)', () => {
  it('the chat puts the keyboard away with a drag (following the finger on iOS) or a tap on its empty space', async () => {
    const tree = await show()
    const posts = tree.getByTestId(id('RoomPosts'))
    expect(posts.props.keyboardDismissMode).toBe('interactive')
    expect(posts.props.keyboardShouldPersistTaps).toBe('handled')
  })

  it('on Android, a drag puts it away (interactive is iOS only)', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      const tree = await show()
      expect(tree.getByTestId(id('RoomPosts')).props.keyboardDismissMode).toBe('on-drag')
    } finally {
      os.restore()
    }
  })

  it("the bar's title is the room's name once the room is known, never anything else", async () => {
    const tree = await show()
    const name = tree.getByTestId(id('RoomTitle')).props.children
    await waitFor(() => expect(navigation.setOptions).toHaveBeenCalledWith({ title: name }))
    for (const [options] of navigation.setOptions.mock.calls) expect(options).toEqual({ title: name })
  })

  it('the header card folds away while the keyboard is up, and comes back once it goes down', async () => {
    const tree = await show()
    await keyboard('keyboardWillShow')
    expect(tree.queryByTestId(id('RoomHeader'))).toBeNull()
    // The composer stays, and so does "Writing as" (who the member writes as matters most while typing).
    expect(tree.getByTestId(id('RoomComposer'))).toBeTruthy()
    await keyboard('keyboardWillHide')
    expect(tree.getByTestId(id('RoomHeader'))).toBeTruthy()
  })

  it('control: with the keyboard down the header card is there, as before', async () => {
    const tree = await show()
    expect(tree.getByTestId(id('RoomHeader'))).toBeTruthy()
    expect(tree.getByTestId(id('RoomTitle'))).toBeTruthy()
  })

  it("the header's community-and-date line is one line", async () => {
    const tree = await show()
    expect(tree.getByTestId(id('RoomWhere')).props.numberOfLines).toBe(1)
  })
})

describe('"Writing as" (IN-1248)', () => {
  it('is drawn 30 pt tall, and touched over 44', () => {
    const tree = render(
      <BasicAppContext>
        <RoomComposer
          onSend={() => true}
          postingAs="Writing as Alberto L"
          postingAsName="Alberto L"
          onPressPostingAs={() => undefined}
        />
      </BasicAppContext>
    )
    const row = tree.getByTestId(id('RoomComposerPostingAsButton'))
    const style = StyleSheet.flatten(row.props.style)
    expect(style.minHeight).toBe(30)
    const slop = row.props.hitSlop as { top: number; bottom: number }
    expect(style.minHeight + slop.top + slop.bottom).toBe(44)
  })
})
