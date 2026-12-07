/**
 * Step R2's Room info line (room reads proposal 2026-12-07-bam.md section 5.4): "Agents added here are given the
 * messages that mention them. Their owners can also ask them about this room's posts privately." Drawn in Room info for
 * a room with an agent, not for a room with none, and only with the room reads switch on (so a build with the rooms
 * tier on draws nothing new).
 *
 * The test translation answers the key (`__mocks__/react-i18next.ts`), so the line is checked by key and testID.
 */
import { act, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { NOTES_HELPER, ROOM_AGENTS, STUDY_BUDDY } from '../../connected-agents/__tests__/fixtures/screenStatesRooms'
import type { RoomAgents } from '../../connected-agents/rooms/hooks'
import { setRoomReadsEnabled } from '../../connected-agents/roomReadsFlag'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { RoomsService } from '../types'

let mockService: RoomsService | undefined
let mockRoomAgents: RoomAgents & { refresh: () => Promise<void> }
jest.mock('../../connected-agents/rooms/hooks', () => ({
  ...jest.requireActual('../../connected-agents/rooms/hooks'),
  useRoomAgents: () => mockRoomAgents,
  useAddAgentToRoom: () => ({ add: jest.fn() }),
}))
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('../../connected-agents/usePersonaNames', () => {
  const display = (did: string) => (did === 'did:web:ada-at-work' ? { did, name: 'Ada', community: 'Work' } : undefined)
  const names = {
    ready: true,
    failed: false,
    displayOf: display,
    displaysOf: (dids: string[]) => dids.map(display).filter(Boolean),
    vtaOf: () => undefined,
  }
  return { usePersonaNames: () => names }
})
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: { roomId: 'did:webvh:sample:planning' } }),
}))

const id = (key: string) => testIdWithKey(key)

const openRoomInfo = async (room: Partial<RoomAgents>) => {
  mockRoomAgents = { ...ROOM_AGENTS, refresh: jest.fn(async () => undefined), ...room }
  mockService = createSampleRoomsService()
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const RoomInfo = require('../screens/RoomInfo').default as React.FC
  const tree = render(
    <BasicAppContext>
      <RoomInfo />
    </BasicAppContext>
  )
  await waitFor(() => tree.getByTestId(id('RoomTitle')))
  await act(async () => undefined)
  return tree
}

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
  setRoomReadsEnabled(true)
})

afterEach(() => {
  setRoomReadsEnabled(false)
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe("Room info's room reads line", () => {
  test('a room with one agent shows the line', async () => {
    const tree = await openRoomInfo({ inRoom: [NOTES_HELPER], addable: [STUDY_BUDDY] })
    expect(tree.getByTestId(id('AgentRoomSection'))).toBeTruthy()
    expect(tree.getByTestId(id('AgentRoomReads'))).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.AgentsGivenMentions')).toBeTruthy()
  })

  test('a room with no agent does not, though the section is drawn', async () => {
    const tree = await openRoomInfo({ inRoom: [], addable: [STUDY_BUDDY] })
    // Control: the section is there (its "Add an agent"), so the line's absence is the rule's, not the section's.
    expect(tree.getByTestId(id('AgentRoomAdd'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentRoomReads'))).toBeNull()
  })

  test('with the room reads switch off, a room with an agent shows no line', async () => {
    setRoomReadsEnabled(false)
    const tree = await openRoomInfo({ inRoom: [NOTES_HELPER], addable: [STUDY_BUDDY] })
    expect(tree.getByTestId(id('AgentRoomSection'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentRoomReads'))).toBeNull()
  })
})
