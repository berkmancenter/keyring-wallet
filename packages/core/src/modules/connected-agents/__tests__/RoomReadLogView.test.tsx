/**
 * Room reads R6, "Posts it was shown here" (`../screens/RoomReadLogView.tsx`): keys, authors and times, never text.
 * The test translation answers the key (`__mocks__/react-i18next.ts`), so lines are checked by key and testID.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { MemoryRoomReadLogStore, parseRoomReadReport } from '../rooms/roomReadLog'
import { RoomReadLogLink, RoomReadLogView } from '../screens/RoomReadLogView'

const id = testIdWithKey
const SECRET = 'meet me at the station at noon'

/** A report as an agent might send it, with text beside the members Keyring reads. */
const REPORT = {
  version: '1.0',
  text: SECRET,
  entries: [
    {
      roomId: 'room-1',
      shownAt: '2026-12-07T10:00:00Z',
      mentionKey: 'm-1',
      text: SECRET,
      records: [{ key: 'k1', version: 1, author: 'did:example:ana', text: SECRET, cleartext: SECRET, body: SECRET }],
    },
    {
      roomId: 'room-1',
      shownAt: '2026-12-07T09:00:00Z',
      records: [{ key: 'k2', version: 2, author: 'did:example:ben', text: SECRET }],
    },
  ],
}

const allText = (tree: ReturnType<typeof render>) => JSON.stringify(tree.toJSON())

describe('RoomReadLogView', () => {
  it('lists authors and when they were shown, and never a post text, even one the report carried', async () => {
    const store = new MemoryRoomReadLogStore()
    const parsed = parseRoomReadReport(REPORT)
    if (!parsed.ok) throw new Error(parsed.reason)
    await store.add({ agentId: 'a1', envelopeId: 'e1', at: '2026-12-07T10:00:01Z', entries: parsed.entries })
    const rows = await store.list('a1', 'room-1')
    const tree = render(
      <BasicAppContext>
        <RoomReadLogView agentName="Tutor" roomName="Study group" rows={rows} />
      </BasicAppContext>
    )
    expect(tree.getAllByTestId(id('RoomReadLogRow'))).toHaveLength(2)
    expect(tree.getByText('did:example:ana')).toBeTruthy()
    expect(tree.getByText('did:example:ben')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.RoomReadLogTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.RoomReadLogWithMention')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.RoomReadLogInRecall')).toBeTruthy()
    expect(allText(tree)).not.toContain(SECRET)
  })

  it('says so when nothing was reported', () => {
    const tree = render(
      <BasicAppContext>
        <RoomReadLogView agentName="Tutor" roomName="Study group" rows={[]} />
      </BasicAppContext>
    )
    expect(tree.getByTestId(id('RoomReadLogEmpty'))).toBeTruthy()
  })
})

describe('RoomReadLogLink', () => {
  it('draws nothing without readLog (the room reads switch off)', () => {
    const tree = render(
      <BasicAppContext>
        <RoomReadLogLink agentId="a1" agentName="Tutor" roomId="room-1" roomName="Study group" port={{}} />
      </BasicAppContext>
    )
    expect(tree.queryByTestId(id('RoomReadLogOpen'))).toBeNull()
  })

  it("opens the agent's log for the room", async () => {
    const readLog = jest.fn(async () => [
      { key: 'k1', version: 1, author: 'did:example:ana', shownAt: '2026-12-07T10:00:00Z' },
    ])
    const tree = render(
      <BasicAppContext>
        <RoomReadLogLink agentId="a1" agentName="Tutor" roomId="room-1" roomName="Study group" port={{ readLog }} />
      </BasicAppContext>
    )
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('RoomReadLogOpen')))
    })
    expect(readLog).toHaveBeenCalledWith('a1', 'room-1')
    expect(tree.getByText('did:example:ana')).toBeTruthy()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('RoomReadLogClose')))
    })
    expect(tree.queryByTestId(id('RoomReadLog'))).toBeNull()
  })
})
