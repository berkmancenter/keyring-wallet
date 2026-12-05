/**
 * A room's Members part and the community's directory (283.14, Alberto's second phone): the part asks the directory
 * about the members it lists, so a member who shows a card to members is named by it and their sheet offers "View
 * card". Before, the part asked about no one: a member whose name was not already kept from a post read "Member …xxxx",
 * with no card to open.
 */
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { roomHandle } from '../components/RoomRow'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { CommunityRoomMember, RoomsService } from '../types'

let mockService: RoomsService | undefined
let mockParams: Record<string, string> | undefined
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: mockParams }),
}))
// The names members wrote on their own directory cards, as the directory gives them to the room: only for the DIDs
// the screen asks about, as the real hook asks only about those (and shows names it kept before).
let mockCards = new Map<string, string>()
const mockUseDirectoryNames = jest.fn(
  (_service: unknown, _communityDid?: string, dids: readonly string[] = []) =>
    new Map([...mockCards].filter(([did]) => dids.includes(did)))
)
jest.mock('../../directory/useDirectory', () => ({
  useDirectoryService: () => undefined,
  useDirectoryNames: (service: unknown, communityDid?: string, dids?: readonly string[]) =>
    mockUseDirectoryNames(service, communityDid, dids),
}))

// eslint-disable-next-line @typescript-eslint/no-var-requires
const RoomPart = require('../screens/RoomPart').default
const navigation = jest.requireMock('@react-navigation/native').useNavigation() as { navigate: jest.Mock }

const PLANNING = 'did:webvh:sample:planning'
const COMMUNITY = 'did:webvh:sample:test-vtc'
const ME = { identityWords: '…negative-weird', did: 'did:peer:2.sample-me' }
const RIVER = { identityWords: '…river-stone', did: 'did:peer:2.sample-river' }
const id = (key: string) => testIdWithKey(key)

const listed: CommunityRoomMember[] = [
  { identity: RIVER, verbs: ['read', 'write', 'curate'] },
  { identity: ME, verbs: ['read', 'write'] },
]

const show = (part = 'members') => {
  mockParams = { roomId: PLANNING, part }
  return render(
    <BasicAppContext>
      <RoomPart />
    </BasicAppContext>
  )
}

beforeEach(() => {
  mockService = createSampleRoomsService()
  mockCards = new Map()
  mockUseDirectoryNames.mockClear()
  navigation.navigate.mockClear()
  const service = mockService
  jest.spyOn(service, 'roomCapabilities').mockImplementation(async (roomId) => ({
    ...(await createSampleRoomsService().roomCapabilities(roomId)),
    listCommunityMembers: { status: 'available', reason: 'ok', detail: 'administrator' },
  }))
  jest.spyOn(service, 'listCommunityMembers').mockResolvedValue(listed)
})

describe('the Members part asks the directory about the members it lists (283.14)', () => {
  // control: passing no DIDs again (the NO_DIDS of before) leaves River as "…river-stone" and fails this.
  test('the listed members are asked about, and one who shows a card is named by it', async () => {
    mockCards = new Map([[RIVER.did, 'River Q']])
    const tree = show()
    const river = id(`RoomMember_${roomHandle(RIVER.did)}`)
    await waitFor(() => expect(tree.getByTestId(river)).toHaveTextContent(/Rooms\.DirectoryNameLabel/))
    expect(mockUseDirectoryNames).toHaveBeenLastCalledWith(undefined, COMMUNITY, [RIVER.did, ME.did])
  })

  test('their sheet offers "View card", which opens their card by DID', async () => {
    mockCards = new Map([[RIVER.did, 'River Q']])
    const tree = show()
    const river = id(`RoomMember_${roomHandle(RIVER.did)}`)
    await waitFor(() => expect(tree.getByTestId(river)).toHaveTextContent(/Rooms\.DirectoryNameLabel/))
    fireEvent.press(tree.getByTestId(river))
    await waitFor(() => tree.getByTestId(id('RoomIdentityViewCard')))
    fireEvent.press(tree.getByTestId(id('RoomIdentityViewCard')))
    expect(navigation.navigate).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: {
        screen: Screens.CommunityMemberCard,
        params: { communityDid: COMMUNITY, memberDid: RIVER.did, standIn: '…river-stone' },
        initial: false,
      },
    })
  })

  test('a member with no card: no name, and the sheet says there is no card to show (no button)', async () => {
    const tree = show()
    const river = id(`RoomMember_${roomHandle(RIVER.did)}`)
    await waitFor(() => expect(tree.getByTestId(river)).toHaveTextContent(/…river-stone/))
    fireEvent.press(tree.getByTestId(river))
    await waitFor(() => tree.getByTestId(id('RoomIdentityNoCard')))
    expect(tree.queryByTestId(id('RoomIdentityViewCard'))).toBeNull()
  })

  test('control: the other parts ask about no one, as before', async () => {
    show('files')
    await waitFor(() => expect(mockUseDirectoryNames).toHaveBeenCalled())
    for (const call of mockUseDirectoryNames.mock.calls) expect(call[2]).toEqual([])
  })
})

describe('"View card" on a member\'s row', () => {
  // control: drawing no link on the row (as before) fails this.
  test('a member who shows a card has "View card" on their row, which opens their card by DID', async () => {
    mockCards = new Map([[RIVER.did, 'River Q']])
    const tree = show()
    const link = id(`RoomMemberViewCard_${roomHandle(RIVER.did)}`)
    await waitFor(() => tree.getByTestId(link))
    expect(tree.getByTestId(link).props.accessibilityLabel).toMatch(/^Directory\.ViewCard, /)
    fireEvent.press(tree.getByTestId(link))
    expect(navigation.navigate).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: {
        screen: Screens.CommunityMemberCard,
        params: { communityDid: COMMUNITY, memberDid: RIVER.did, standIn: '…river-stone' },
        initial: false,
      },
    })
  })

  test("control: no link for a member with no card, nor on the member's own row even with one", async () => {
    mockCards = new Map([[ME.did, 'Me on my card']])
    const tree = show()
    await waitFor(() =>
      expect(tree.getByTestId(id(`RoomMember_${roomHandle(RIVER.did)}`))).toHaveTextContent(/…river-stone/)
    )
    expect(tree.queryByTestId(id(`RoomMemberViewCard_${roomHandle(RIVER.did)}`))).toBeNull()
    expect(tree.queryByTestId(id(`RoomMemberViewCard_${roomHandle(ME.did)}`))).toBeNull()
  })
})
