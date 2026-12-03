/**
 * The views' hooks name the room hooks' personas from the DIDs beside them (283.9; Brendan's OK, Notes 00:54Z): the
 * room hooks are called as they are, once, and only what they answer is renamed.
 */
import { renderHook } from '@testing-library/react-native'

import { useMemberListAgentsNamed, useRoomAgentsNamed } from '../components/roomAgentsNamed'

const ADA = 'did:web:ada-at-work'
const mockRoomAgents = jest.fn()
const mockMemberAgents = jest.fn()
jest.mock('../../connected-agents/rooms/hooks', () => ({
  useRoomAgents: (roomId: string) => mockRoomAgents(roomId),
  useMemberListAgents: (roomId: string) => mockMemberAgents(roomId),
}))
jest.mock('../../connected-agents/usePersonaNames', () => {
  const display = (did: string) => (did === 'did:web:ada-at-work' ? { did, name: 'Ada', community: 'Work' } : undefined)
  const names = { ready: true, failed: false, displayOf: display, displaysOf: () => [], vtaOf: () => undefined }
  return { usePersonaNames: () => names }
})

describe('the views’ room hooks, named', () => {
  it('useRoomAgentsNamed: the persona, each in-room owner and the other personas, from their DIDs', () => {
    mockRoomAgents.mockReturnValue({
      offered: true,
      persona: 'keyring-mw-ada',
      personaDid: ADA,
      inRoom: [{ agentId: 'a1', name: 'Here', memoryNames: [], owner: 'keyring-mw-ada', ownerPersonaDid: ADA }],
      addable: [],
      elsewhere: { personaNames: ['keyring-mw-ada'], personaDids: [ADA], agents: 1 },
      refresh: jest.fn(),
    })
    const { result } = renderHook(() => useRoomAgentsNamed('room-1'))
    expect(mockRoomAgents).toHaveBeenCalledWith('room-1')
    expect(result.current.persona).toBe('Ada · Work')
    expect(result.current.inRoom[0].owner).toBe('Ada · Work')
    expect(result.current.elsewhere?.personaNames).toEqual(['Ada · Work'])
  })

  it("useMemberListAgentsNamed: each of the person's own agents' owners; another member's agent as given", () => {
    mockMemberAgents.mockReturnValue({
      own: [{ did: 'did:key:own', name: 'Mine', handle: 'mine-1', owner: 'keyring-mw-ada', ownerPersonaDid: ADA }],
      others: [{ did: 'did:key:theirs', name: 'Theirs', handle: 'theirs-1', owner: 'Bea' }],
    })
    const { result } = renderHook(() => useMemberListAgentsNamed('room-1'))
    expect(result.current.own.map((r) => r.owner)).toEqual(['Ada · Work'])
    expect(result.current.others.map((r) => r.owner)).toEqual(['Bea'])
  })
})
