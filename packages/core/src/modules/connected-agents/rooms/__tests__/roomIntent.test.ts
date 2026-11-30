/** The room add's intent store (fb-P1c step 3), over keyed records: one per agent and room. */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { KeyedRoomAddIntentStore, type RoomAddIntent } from '../roomIntent'

const intent = (agentId: string, roomId: string): RoomAddIntent => ({
  agentId,
  roomId,
  personaContext: 'ctx',
  at: '2026-11-28T12:00:00.000Z',
  room: { roomId, hostDid: 'did:web:h', name: 'Room', tier: 'open', personaDid: 'did:webvh:p', personaContext: 'ctx' },
})

describe('KeyedRoomAddIntentStore', () => {
  it('keeps one intent per agent and room, and removes only the one named', async () => {
    const store = new KeyedRoomAddIntentStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
    await store.put(intent('a', 'r1'))
    await store.put(intent('a', 'r2'))
    await store.put(intent('a', 'r1'))
    expect((await store.list()).map((i) => i.roomId).sort()).toEqual(['r1', 'r2'])
    await store.remove('a', 'r1')
    expect((await store.list()).map((i) => i.roomId)).toEqual(['r2'])
    // control: removing an absent one is a no-op.
    await store.remove('a', 'r9')
    expect(await store.list()).toHaveLength(1)
  })
})
