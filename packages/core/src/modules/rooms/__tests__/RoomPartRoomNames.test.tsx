/**
 * A room's Members part names people by the names they gave themselves in the room, which the room's chat found and
 * kept for the run (rooms/roomNames). The Members part does not read the room's records itself.
 */
import { render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { roomHandle } from '../components/RoomRow'
import { keepRoomNames, resetRoomNames } from '../roomNames'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { CommunityRoomMember, RoomsService } from '../types'

let mockService: RoomsService | undefined
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: { roomId: 'did:webvh:sample:planning', part: 'members' } }),
}))
jest.mock('../../directory/useDirectory', () => ({
  useDirectoryService: () => undefined,
  useDirectoryNames: () => new Map(),
}))

// eslint-disable-next-line @typescript-eslint/no-var-requires
const RoomPart = require('../screens/RoomPart').default

const PLANNING = 'did:webvh:sample:planning'
const ME = { identityWords: '…negative-weird', did: 'did:peer:2.sample-me' }
const RIVER = { identityWords: '…river-stone', did: 'did:peer:2.sample-river' }
const listed: CommunityRoomMember[] = [
  { identity: RIVER, verbs: ['read', 'write'] },
  { identity: ME, verbs: ['read', 'write'] },
]
const riverRow = testIdWithKey(`RoomMember_${roomHandle(RIVER.did)}`)

const show = () =>
  render(
    <BasicAppContext>
      <RoomPart />
    </BasicAppContext>
  )

beforeEach(() => {
  resetRoomNames()
  mockService = createSampleRoomsService()
  const service = mockService
  jest.spyOn(service, 'roomCapabilities').mockImplementation(async (roomId) => ({
    ...(await createSampleRoomsService().roomCapabilities(roomId)),
    listCommunityMembers: { status: 'available', reason: 'ok', detail: 'administrator' },
  }))
  jest.spyOn(service, 'listCommunityMembers').mockResolvedValue(listed)
})

describe("the Members part and the names the room's chat kept", () => {
  // control: giving the part only its own read (none here) leaves River as his stand-in, and this fails.
  test('a member is named by the name they gave themselves in the room', async () => {
    keepRoomNames(mockService, PLANNING, new Map([[RIVER.did, 'River R']]))
    const tree = show()
    await waitFor(() => expect(tree.getByTestId(riverRow)).toHaveTextContent(/Rooms\.RoomNameLabel/))
  })

  test('control: with no names kept, the member is shown as before', async () => {
    const tree = show()
    await waitFor(() => expect(tree.getByTestId(riverRow)).toHaveTextContent(/…river-stone/))
  })
})
