/** Writing is offered, and made, only by the details of the room on the screen. */
import { act, renderHook } from '@testing-library/react-native'

import { toInertText } from '../inertText'
import type { Room, RoomsService } from '../types'
import { useRecordSending } from '../useRecordSending'

const A = 'did:webvh:r:a'
const B = 'did:webvh:r:b'
const roomOf = (roomId: string): Room => ({
  roomId,
  name: toInertText('A room'),
  nameFrom: 'community',
  source: 'community',
  tier: 'attributed',
  verbs: ['read', 'write'],
  standing: 'member',
  actingAs: { did: 'did:peer:2.me' },
})

const using = async (room: Room | undefined, shown: string) => {
  const sendRecord = jest.fn(async () => ({ key: 'k', version: 1 }))
  const recordFeaturesIn = jest.fn(async () => ({
    listed: ['kind', 'inReplyTo', 'writtenAt'],
    canSeal: true,
    unresolved: false,
  }))
  const service = { recordSendingOn: () => true, recordFeaturesIn, sendRecord } as unknown as RoomsService
  const view = renderHook(() => useRecordSending(service, room, shown))
  await act(async () => undefined)
  return { now: () => view.result.current, sendRecord, recordFeaturesIn }
}
const WRITE = { type: 'withdraw', key: 'k' } as const

it("the shown room's own details: offered, and written there", async () => {
  const t = await using(roomOf(A), A)
  expect(t.now()).toMatchObject({ on: true, replies: true, reactions: true })
  await t.now().send(WRITE)
  expect(t.sendRecord.mock.calls).toEqual([[A, WRITE]])
})

it.each<[string, Room | undefined]>([
  ["another room's details", roomOf(A)],
  ['no details yet', undefined],
])('%s: nothing is offered, asked or written', async (_name, room) => {
  const t = await using(room, B)
  expect(t.now()).toMatchObject({ on: false, replies: false, reactions: false, typedMessages: false })
  await expect(t.now().send(WRITE)).rejects.toThrow()
  expect(t.recordFeaturesIn).not.toHaveBeenCalled()
  expect(t.sendRecord).not.toHaveBeenCalled()
})
