/**
 * fb-P1d's hooks (backlog 3, "The seam with eb"): `useRoomMentionables`, `useMemberListAgents` and `useAgentIdentity`.
 * Each answers empty or `'none'` with `isAgentRoomsEnabled()` false; control: the switch on.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection, AgentRoom } from '../../types'
import { roomAgentsChanged, useAgentIdentity, useMemberListAgents, useRoomMentionables } from '../hooks'

// The rooms service the screens hold: the hooks here must not ask it (a member's members list is adminOnly).
const mockRoomsService: { listCommunityMembers?: jest.Mock } = {}
jest.mock('../../../rooms/useRoomsService', () => ({ useRoomsService: () => mockRoomsService }))

const PERSONA = 'did:webvh:persona.example:ada'
const ROOM = 'room-book-club'

const row = (roomId: string): AgentRoom => ({
  roomId,
  hostDid: 'did:web:host.example',
  name: roomId,
  tier: 'open',
  addedAt: new Date(FIXTURE_NOW).toISOString(),
  personaDid: PERSONA,
  personaContext: 'persona-ctx-ada',
})

const here = agentRecord({
  id: 'did:key:z6MkHere',
  agentDid: 'did:key:z6MkHereNow',
  name: 'Here',
  handle: 'here-1abc',
  rooms: [row(ROOM)],
})
const elsewhere = agentRecord({
  id: 'did:key:z6MkElse',
  name: 'Elsewhere',
  handle: 'else-2abc',
  rooms: [row('room-other')],
})
const revoked = agentRecord({
  id: 'did:key:z6MkGone',
  name: 'Gone',
  handle: 'gone-3abc',
  state: 'revoked',
  rooms: [row(ROOM)],
})
const revoking = agentRecord({
  id: 'did:key:z6MkGoing',
  name: 'Going',
  handle: 'going-4abc',
  state: 'revoking',
  rooms: [row(ROOM)],
})

function wrapper(records: AgentConnection[], calls: string[] = []) {
  const services = {
    clock: () => FIXTURE_NOW,
    listConnections: async () => {
      calls.push('listConnections')
      return records
    },
    personas: async () => [{ did: PERSONA, name: 'Ada at work' }],
  } as unknown as ConnectedAgentsServices
  const Wrap = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )
  return Wrap
}

const settle = () => new Promise((r) => setTimeout(r, 10))

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('useRoomMentionables', () => {
  it('lists only own active agents with this room in rooms; control: an agent in another room is absent', async () => {
    const { result } = renderHook(() => useRoomMentionables(ROOM), { wrapper: wrapper([here, elsewhere, revoked]) })
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current).toEqual([
      { agentId: here.id, name: 'Here', handle: 'here-1abc', agentDid: 'did:key:z6MkHereNow' },
    ])
  })

  it('is empty with the switch off', async () => {
    setAgentRoomsEnabled(false)
    const { result } = renderHook(() => useRoomMentionables(ROOM), { wrapper: wrapper([here]) })
    await settle()
    expect(result.current).toEqual([])
  })

  it('loads again after an add, so a mention just after it finds the agent', async () => {
    const records: AgentConnection[] = [elsewhere]
    const { result } = renderHook(() => useRoomMentionables(ROOM), { wrapper: wrapper(records) })
    await settle()
    expect(result.current).toEqual([])
    // The add recorded this room on the record, and `useAddAgentToRoom` said so.
    records[0] = { ...elsewhere, rooms: [...(elsewhere.rooms ?? []), row(ROOM)] }
    act(() => roomAgentsChanged())
    await waitFor(() => expect(result.current.map((m) => m.agentId)).toEqual([elsewhere.id]))
  })

  it('control: without the notice it keeps its first answer', async () => {
    const records: AgentConnection[] = [elsewhere]
    const { result } = renderHook(() => useRoomMentionables(ROOM), { wrapper: wrapper(records) })
    await settle()
    records[0] = { ...elsewhere, rooms: [...(elsewhere.rooms ?? []), row(ROOM)] }
    await settle()
    expect(result.current).toEqual([])
  })
})

describe('useMemberListAgents', () => {
  it('lists the own agents in this room from the records alone: the community members list (adminOnly) is never asked', async () => {
    const calls: string[] = []
    const listCommunityMembers = jest.fn(async () => {
      throw new Error('adminOnly')
    })
    mockRoomsService.listCommunityMembers = listCommunityMembers
    const { result } = renderHook(() => useMemberListAgents(ROOM), {
      wrapper: wrapper([here, elsewhere, revoked, revoking], calls),
    })
    await waitFor(() => expect(result.current.own).toHaveLength(2))
    expect(listCommunityMembers).not.toHaveBeenCalled()
    expect(calls).toEqual(['listConnections'])
    expect(result.current.own).toEqual([
      { did: 'did:key:z6MkHereNow', name: 'Here', handle: 'here-1abc', owner: 'Ada at work', agentId: here.id },
      { did: revoking.agentDid, name: 'Going', handle: 'going-4abc', owner: 'Ada at work', agentId: revoking.id },
    ])
    // others stays empty while no profile lists delegation (and fb-P1f is not on this branch).
    expect(result.current.others).toEqual([])
  })

  it('is empty with the switch off; control: on, it is not (above)', async () => {
    setAgentRoomsEnabled(false)
    const { result } = renderHook(() => useMemberListAgents(ROOM), { wrapper: wrapper([here]) })
    await settle()
    expect(result.current).toEqual({ own: [], others: [] })
  })
})

describe('useAgentIdentity', () => {
  it('is own for an own agent, by its current key', async () => {
    const { result } = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkHereNow', { byAgent: true }), {
      wrapper: wrapper([here]),
    })
    await waitFor(() => expect(result.current.kind).toBe('own'))
    expect(result.current).toEqual({
      kind: 'own',
      agentId: here.id,
      name: 'Here',
      handle: 'here-1abc',
      owner: 'Ada at work',
    })
  })

  it('is own with revoked for a revoked own agent', async () => {
    const { result } = renderHook(() => useAgentIdentity(ROOM, revoked.agentDid, { byAgent: true }), {
      wrapper: wrapper([revoked]),
    })
    await waitFor(() => expect(result.current.kind).toBe('own'))
    expect(result.current).toMatchObject({ kind: 'own', revoked: true })
  })

  it("is unverified for another party's agent, and none for a person", async () => {
    const agent = renderHook(
      () => useAgentIdentity(ROOM, 'did:key:z6MkStranger', { byAgent: true, calledName: 'Helper' }),
      {
        wrapper: wrapper([here]),
      }
    )
    await waitFor(() => expect(agent.result.current.kind).toBe('unverified'))
    expect(agent.result.current).toEqual({ kind: 'unverified', did: 'did:key:z6MkStranger', calledName: 'Helper' })
    // control: the same DID on a person's post is none.
    const person = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkStranger'), { wrapper: wrapper([here]) })
    await settle()
    expect(person.result.current).toEqual({ kind: 'none' })
  })

  it('is none with the switch off, even for an own agent', async () => {
    setAgentRoomsEnabled(false)
    const { result } = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkHereNow', { byAgent: true }), {
      wrapper: wrapper([here]),
    })
    await settle()
    expect(result.current).toEqual({ kind: 'none' })
  })
})
