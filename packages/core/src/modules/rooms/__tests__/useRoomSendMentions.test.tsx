/**
 * P1, fb-P1d: `useRoomSend` finds the owner's agents a record-path post mentions by their whole handle, and sends
 * their DIDs as `mentions`; the note path never does. With the P1 switch off nothing is mentioned.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../connected-agents/ConnectedAgentsProvider'
import { useRoomMentionables } from '../../connected-agents/rooms/hooks'
import { agentRecord, FIXTURE_NOW } from '../../connected-agents/testing/fixtures'
import type { RecordWrite, RoomsService } from '../types'
import { useRoomSend } from '../useRoomSend'

const ROOM = 'room:first'
const helper = agentRecord({
  id: 'did:key:z6MkHelper',
  agentDid: 'did:key:z6MkHelperNow',
  handle: 'notes-helper-7f3k',
  rooms: [
    {
      roomId: ROOM,
      hostDid: 'did:web:host',
      name: 'First',
      tier: 'open',
      addedAt: new Date(FIXTURE_NOW).toISOString(),
      personaDid: 'did:webvh:p',
      personaContext: 'ctx',
    },
  ],
})

function writing() {
  const records: RecordWrite[] = []
  const notes: unknown[] = []
  const service = {
    postKeyFor: (id: string) => `k-${id}`,
    sendRecord: jest.fn(async (_roomId: string, write: RecordWrite) => {
      records.push(write)
      return { key: 'k', version: 1 }
    }),
    prepareWrite: jest.fn(async (_roomId: string, draft: unknown) => {
      notes.push(draft)
      return { token: 't' }
    }),
    confirmWrite: jest.fn(async () => ({ key: 'k', version: 1 })),
  } as unknown as RoomsService
  return { service, records, notes }
}

const services = { listConnections: async () => [helper] } as unknown as ConnectedAgentsServices
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
)

/** The send hook, once the mentionables have loaded (the same hook `useRoomSend` reads). */
async function open(service: RoomsService, loaded = true) {
  const hook = renderHook(
    () => ({ send: useRoomSend(service, ROOM, () => undefined), mentionables: useRoomMentionables(ROOM) }),
    { wrapper }
  )
  if (loaded) await waitFor(() => expect(hook.result.current.mentionables).toHaveLength(1))
  else await act(async () => new Promise((r) => setTimeout(r, 10)))
  return hook
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => undefined)
}

afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('mentions from useRoomSend', () => {
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
  })

  it("sends the mentioned agent's current DID on the record path", async () => {
    const w = writing()
    const hook = await open(w.service)
    act(() => void hook.result.current.send.send('ask @Notes-Helper-7f3k, please', undefined, { asRecord: true }))
    await flush()
    expect(w.records).toEqual([expect.objectContaining({ type: 'message', mentions: ['did:key:z6MkHelperNow'] })])
  })

  it('control: words without the whole handle mention no one, and the write has no mentions member', async () => {
    const w = writing()
    const hook = await open(w.service)
    act(() => void hook.result.current.send.send('ask notes-helper-7f3k', undefined, { asRecord: true }))
    await flush()
    expect(w.records).toHaveLength(1)
    expect('mentions' in w.records[0]).toBe(false)
  })

  it('a reply carries them too', async () => {
    const w = writing()
    const hook = await open(w.service)
    act(() => void hook.result.current.send.send('@notes-helper-7f3k yes', undefined, { inReplyTo: { key: 'k1' } }))
    await flush()
    expect(w.records).toEqual([
      expect.objectContaining({ inReplyTo: { key: 'k1' }, mentions: ['did:key:z6MkHelperNow'] }),
    ])
  })

  it('the note path never writes mentions', async () => {
    const w = writing()
    const hook = await open(w.service)
    act(() => void hook.result.current.send.send('ask @notes-helper-7f3k'))
    await flush()
    expect(w.records).toHaveLength(0)
    expect(JSON.stringify(w.notes)).not.toContain('mentions')
  })
})

it('with the P1 switch off, a record-path post mentions no one', async () => {
  const w = writing()
  const hook = await open(w.service, false)
  act(() => void hook.result.current.send.send('ask @notes-helper-7f3k', undefined, { asRecord: true }))
  await flush()
  expect(w.records).toHaveLength(1)
  expect('mentions' in w.records[0]).toBe(false)
})
