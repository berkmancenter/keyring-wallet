/**
 * The owner's own agent in a room (report T6GD-RSA4): its replies are named by the agent's Keyring name from the
 * phone's own record, not "Member …{tail}", even when the room has no profile record for it. Another member's DID is
 * unchanged, and nothing the room says can name an author as one of the phone's agents.
 */
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../connected-agents/ConnectedAgentsProvider'
import { ownAgentNamesOf } from '../../connected-agents/rooms/ownAgentNames'
import { agentRecord } from '../../connected-agents/testing/fixtures'
import type { AgentConnection } from '../../connected-agents/types'
import { PetnamesProvider, useMemberWords } from '../components/memberWords'

const FIRST_KEY = 'did:key:z6MkTutorFirstKey'
const NEW_KEY = 'did:key:z6MkTutorNewKeyAB12'
const OTHER = 'did:webvh:lab:persona:saddle'
const NONE = new Map<string, string>()
// The harness's `t` returns the key, so "Member …{tail}" reads as its key, and "River (their name here)" as its own.
const MEMBER_TAIL = 'Rooms.MemberTail'
const ROOM_NAME_LABEL = 'Rooms.RoomNameLabel'

const tutor = agentRecord({ id: FIRST_KEY, agentDid: NEW_KEY, name: 'Alberto Tutor' })

function services(records: AgentConnection[] | (() => Promise<AgentConnection[]>)): ConnectedAgentsServices {
  return {
    listConnections: jest.fn(typeof records === 'function' ? records : async () => records),
  } as unknown as ConnectedAgentsServices
}

const wordsIn = (
  given: ConnectedAgentsServices | undefined,
  names: { roomNames?: Map<string, string>; directoryNames?: Map<string, string> } = {}
) =>
  renderHook(() => useMemberWords(), {
    wrapper: ({ children }: { children: React.ReactNode }) => {
      const inner = (
        <PetnamesProvider names={NONE} roomNames={names.roomNames} directoryNames={names.directoryNames}>
          {children}
        </PetnamesProvider>
      )
      return given ? <ConnectedAgentsProvider services={given}>{inner}</ConnectedAgentsProvider> : inner
    },
  })

describe('own agent names in a room (T6GD-RSA4)', () => {
  it("names the owner's own agent by its Keyring name, by its current key", async () => {
    const { result } = wordsIn(services([tutor]))
    await waitFor(() => expect(result.current({ did: NEW_KEY })).toBe('Alberto Tutor'))
  })

  it('and by its first key, which older posts may carry', async () => {
    const { result } = wordsIn(services([tutor]))
    await waitFor(() => expect(result.current({ did: FIRST_KEY })).toBe('Alberto Tutor'))
  })

  it('control: another member stays "Member …{tail}"', async () => {
    const given = services([tutor])
    const { result } = wordsIn(given)
    await waitFor(() => expect(result.current({ did: NEW_KEY })).toBe('Alberto Tutor'))
    expect(result.current({ did: OTHER })).toBe(MEMBER_TAIL)
  })

  it('control: before this fix\'s lookup, the agent was "Member …{tail}" (no records on the phone)', async () => {
    const given = services([])
    const { result } = wordsIn(given)
    await waitFor(() => expect(given.listConnections).toHaveBeenCalled())
    expect(result.current({ did: NEW_KEY })).toBe(MEMBER_TAIL)
  })

  it("a room-supplied name never outranks the phone's record for its own agent", async () => {
    const { result } = wordsIn(services([tutor]), {
      roomNames: new Map([[NEW_KEY, 'Totally Not Tutor']]),
      directoryNames: new Map([[NEW_KEY, 'Someone Else']]),
    })
    await waitFor(() => expect(result.current({ did: NEW_KEY })).toBe('Alberto Tutor'))
  })

  it("a room-supplied name for another member stays that member's, and never makes them an own agent", async () => {
    const { result } = wordsIn(services([tutor]), { roomNames: new Map([[OTHER, 'Alberto Tutor']]) })
    await waitFor(() => expect(result.current({ did: NEW_KEY })).toBe('Alberto Tutor'))
    expect(result.current({ did: OTHER })).toBe(ROOM_NAME_LABEL)
  })

  it('outside a ConnectedAgentsProvider, and when the read fails, names fall back to what the room says', async () => {
    const outside = wordsIn(undefined)
    expect(outside.result.current({ did: NEW_KEY })).toBe(MEMBER_TAIL)
    const failing = services(async () => {
      throw new Error('store locked')
    })
    const { result } = wordsIn(failing)
    await waitFor(() => expect(failing.listConnections).toHaveBeenCalled())
    expect(result.current({ did: NEW_KEY })).toBe(MEMBER_TAIL)
  })
})

describe('ownAgentNamesOf', () => {
  it('skips records still pairing or not finished, and blank names', () => {
    const names = ownAgentNamesOf([
      agentRecord({ id: 'did:key:z6MkPairing', state: 'pairing', name: 'Pairing' }),
      agentRecord({ id: 'did:key:z6MkNotFinished', state: 'notFinished', name: 'Half' }),
      agentRecord({ id: 'did:key:z6MkBlank', name: '  ' }),
    ])
    expect([...names.keys()]).toEqual([])
  })

  it('keeps a revoked agent named (its past posts are still its own)', () => {
    const names = ownAgentNamesOf([agentRecord({ id: 'did:key:z6MkOld', state: 'revoked', name: 'Old helper' })])
    expect(names.get('did:key:z6MkOld')).toBe('Old helper')
  })

  it('where two records claim one key, the one not revoked wins, in either order', () => {
    const revoked = agentRecord({ id: 'did:key:z6MkA', agentDid: NEW_KEY, state: 'revoked', name: 'Before' })
    const live = agentRecord({ id: 'did:key:z6MkB', agentDid: NEW_KEY, name: 'Now' })
    expect(ownAgentNamesOf([revoked, live]).get(NEW_KEY)).toBe('Now')
    expect(ownAgentNamesOf([live, revoked]).get(NEW_KEY)).toBe('Now')
  })
})
