/**
 * A room on a small phone. IN-1248 (a tester on an iPhone 12 mini; Alberto: "All of it"): with the keyboard up, a room's
 * header card, "Writing as" and the composer left a sliver of chat, and the keyboard could not be put away. And on
 * 283.18 (Alberto): the header card said the bar's name again. Now:
 *
 * - the keyboard goes down with a drag on the chat (interactive on iOS, on-drag on Android) or a tap on its empty space;
 * - there is no header card: the bar says the room, where it is and its kind, and opens its details (RoomBarTitle);
 * - "Writing as" is drawn 30 pt tall, with a 44 pt target.
 */
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Platform, StyleSheet } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { RoomComposer } from '../components/RoomComposer'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { RoomsService } from '../types'
import { barTitles, drawBar } from './fixtures/roomBar'

let mockService: RoomsService | undefined
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: { roomId: mockRoomId } }),
}))
// The rooms Messages already has a row for: none unless a test gives some.
let mockRows: { roomId: string; roomName: string; nameFrom: string; communityDid: string; tier?: string }[] = []
jest.mock('../useRoomRows', () => ({
  ...jest.requireActual('../useRoomRows'),
  useRoomRows: () => ({ rows: mockRows, failed: false }),
}))
const PLANNING = 'did:webvh:sample:planning'
const WELCOME = 'did:webvh:sample:welcome-desk'
let mockRoomId = PLANNING
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Room = require('../screens/Room').default
const navigation = jest.requireMock('@react-navigation/native').useNavigation() as {
  navigate: jest.Mock
  setOptions: jest.Mock
}
const id = (key: string) => testIdWithKey(key)

const show = async () => {
  const tree = render(
    <BasicAppContext>
      <Room />
    </BasicAppContext>
  )
  await waitFor(() => tree.getByTestId(id('RoomComposer')))
  return tree
}

beforeEach(() => {
  mockRoomId = PLANNING
  mockRows = []
  mockService = createSampleRoomsService()
  navigation.setOptions.mockClear()
  navigation.navigate.mockClear()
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

  it('the bar says the room\'s name once it is known, and only a plain "Room" before it', async () => {
    // The room's read never answers.
    const service = mockService as RoomsService
    jest.spyOn(service, 'getRoom').mockImplementation(() => new Promise(() => undefined))
    const before = render(
      <BasicAppContext>
        <Room />
      </BasicAppContext>
    )
    await waitFor(() => expect(navigation.setOptions).toHaveBeenCalled())
    expect(new Set(barTitles())).toEqual(new Set(['Rooms.Room']))
    const plain = drawBar()
    expect(plain.getByText('Rooms.Room')).toBeTruthy()
    expect(plain.queryByTestId(id('RoomDetailsOpen'))).toBeNull()
    expect(plain.queryByTestId(id('RoomBarWhere'))).toBeNull()
    expect(plain.queryByTestId(id('RoomBarChevron'), { includeHiddenElements: true })).toBeNull()
    before.unmount()
    // CONTROL: read, the bar is the room's.
    mockService = createSampleRoomsService()
    await show()
    await waitFor(() => expect(barTitles()).toContain('Planning'))
    expect(drawBar().getByTestId(id('RoomBarName'))).toHaveTextContent('Planning')
  })

  // The review of #1505 (measured): a room opened in place of another (the same route, another roomId: an ending-access
  // notice does it) kept the one before in `room` until its own read answered, and the bar named the room left.
  it.each(['never answers', 'fails'])(
    "a room opened in place of another, whose read %s: never the first one's name, line or details in the bar",
    async (how) => {
      const tree = await show()
      await waitFor(() => expect(barTitles()).toContain('Planning'))
      const service = mockService as RoomsService
      const getRoom = service.getRoom.bind(service)
      jest
        .spyOn(service, 'getRoom')
        .mockImplementation((roomId) =>
          roomId !== WELCOME
            ? getRoom(roomId)
            : how === 'fails'
              ? Promise.reject(new Error('down'))
              : new Promise(() => undefined)
        )
      mockRoomId = WELCOME
      navigation.setOptions.mockClear()
      tree.rerender(
        <BasicAppContext>
          <Room />
        </BasicAppContext>
      )
      await waitFor(() => expect(navigation.setOptions).toHaveBeenCalled())
      expect(barTitles()).not.toContain('Planning')
      for (let i = 0; i < navigation.setOptions.mock.calls.length; i++) {
        const bar = drawBar(i)
        expect(bar.queryByText('Planning')).toBeNull()
        const opens = bar.queryByTestId(id('RoomDetailsOpen'))
        if (opens) fireEvent.press(opens)
        bar.unmount()
      }
      // And nothing in the bar opens the room left.
      expect(navigation.navigate).not.toHaveBeenCalledWith(Screens.RoomInfo, { roomId: PLANNING })
    }
  )

  // With a row on Messages the second room is known at once, so its bar is a button before its own read answers: the tap
  // must open the second room. With the same name on both, nothing about the title changes to prompt a new one.
  it.each([
    ['another name', 'Book club'],
    ['the same name', 'Planning'],
  ])('a room opened in place of another, its row on Messages with %s: a tap opens its own details', async (_, name) => {
    const tree = await show()
    await waitFor(() => expect(barTitles()).toContain('Planning'))
    // CONTROL: the first room's bar opens the first room.
    const first = drawBar()
    fireEvent.press(first.getByTestId(id('RoomDetailsOpen')))
    expect(navigation.navigate).toHaveBeenLastCalledWith(Screens.RoomInfo, { roomId: PLANNING })
    first.unmount()
    navigation.navigate.mockClear()
    // The second room's read never answers; its row is there.
    const service = mockService as RoomsService
    const getRoom = service.getRoom.bind(service)
    jest
      .spyOn(service, 'getRoom')
      .mockImplementation((roomId) => (roomId === WELCOME ? new Promise(() => undefined) : getRoom(roomId)))
    mockRows = [
      { roomId: WELCOME, roomName: name, nameFrom: 'community', communityDid: 'did:webvh:sample:c', tier: 'private' },
    ]
    mockRoomId = WELCOME
    tree.rerender(
      <BasicAppContext>
        <Room />
      </BasicAppContext>
    )
    const bar = drawBar()
    expect(bar.getByTestId(id('RoomBarName'))).toHaveTextContent(name)
    // Its own kind too, not the first room's.
    expect(bar.getByTestId(id('RoomBarKind'))).toHaveTextContent(/Rooms\.TierPrivate/)
    fireEvent.press(bar.getByTestId(id('RoomDetailsOpen')))
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.RoomInfo, { roomId: WELCOME })
  })

  it("CONTROL: once the second room's read answers, the bar is its own, and opens its own details", async () => {
    const tree = await show()
    mockRoomId = WELCOME
    tree.rerender(
      <BasicAppContext>
        <Room />
      </BasicAppContext>
    )
    const name = String((await (mockService as RoomsService).getRoom(WELCOME)).name)
    await waitFor(() => expect(barTitles()).toContain(name))
    const bar = drawBar()
    expect(bar.getByTestId(id('RoomBarName'))).toHaveTextContent(name)
    fireEvent.press(bar.getByTestId(id('RoomDetailsOpen')))
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.RoomInfo, { roomId: WELCOME })
  })

  it('there is no header card over the chat', async () => {
    const tree = await show()
    expect(tree.queryByTestId(id('RoomHeader'))).toBeNull()
    expect(tree.queryByTestId(id('RoomWhere'))).toBeNull()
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
