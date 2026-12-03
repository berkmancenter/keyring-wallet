/**
 * fb-P1d's hooks (backlog 3, "The seam with eb"): `useRoomMentionables`, `useMemberListAgents` and `useAgentIdentity`.
 * Each answers empty or `'none'` with `isAgentRoomsEnabled()` false; control: the switch on.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { PetnamesProvider } from '../../../rooms/components/memberWords'
import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { deriveHandle } from '../../handle'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection, AgentRoom } from '../../types'
import type { VdcProofVerifier } from '../../vdc'
import { DELEGATION_MEMBER } from '../delegationRecord'
import {
  delegatedIdentity,
  isAgentIdentitySettled,
  type MemberDelegationPort,
  roomAgentsChanged,
  useAgentIdentity,
  useMemberListAgents,
  useRoomMentionables,
} from '../hooks'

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

  it('leaves out an expired or revoking agent still in this room (§7.13: the "+" then picks a file at once)', async () => {
    // Both are in the room's "Agents in this room" (IN_ROOM_STATES), but neither is active, so neither may make the
    // composer's "+" open its sheet, and neither is mentionable.
    const expired = agentRecord({
      id: 'did:key:z6MkLapsed',
      name: 'Lapsed',
      handle: 'lapsed-5abc',
      state: 'expired',
      rooms: [row(ROOM)],
    })
    const { result } = renderHook(() => useRoomMentionables(ROOM), {
      wrapper: wrapper([expired, revoking, here]),
    })
    // control: the active agent in the same room is listed, so the answer has loaded.
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current.map((m) => m.agentId)).toEqual([here.id])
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
      // ownerPersonaDid: beside the owner's name, so a view names it for the person (283.9; additive, Brendan's OK).
      {
        did: 'did:key:z6MkHereNow',
        name: 'Here',
        handle: 'here-1abc',
        owner: 'Ada at work',
        ownerPersonaDid: PERSONA,
        agentId: here.id,
      },
      {
        did: revoking.agentDid,
        name: 'Going',
        handle: 'going-4abc',
        owner: 'Ada at work',
        ownerPersonaDid: PERSONA,
        agentId: revoking.id,
      },
    ])
    // others is empty: these services have no rooms port to read the authors' profile records through (DLG-L's
    // tests, memberListOthers.test.tsx, give one).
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
    await waitFor(() => expect(person.result.current).toEqual({ kind: 'none' }))
  })

  it("with no rooms port, another party's agent is unverified, never verified", async () => {
    // The services above have no rooms port at all: verified is never reached without one.
    const agent = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkStranger', { byAgent: true }), {
      wrapper: wrapper([]),
    })
    await waitFor(() => expect(agent.result.current.kind).toBe('unverified'))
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

/**
 * IDN-L (backlog 5 part 2): while its read is out the hook answers `'loading'`, separate from `'none'`, so the sheet can
 * draw neither body; once it settles, the identity.
 */
describe('useAgentIdentity: loading', () => {
  /** Services whose `listConnections` answers only when `release` is called. */
  function held(records: AgentConnection[]) {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const services = {
      clock: () => FIXTURE_NOW,
      listConnections: async () => {
        await gate
        return records
      },
      personas: async () => [{ did: PERSONA, name: 'Ada at work' }],
    } as unknown as ConnectedAgentsServices
    const Wrap = ({ children }: { children: React.ReactNode }) => (
      <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
    )
    return { Wrap, release: () => act(async () => release()) }
  }

  it("is 'loading' until its read settles, never 'none'; control: then the own agent", async () => {
    const { Wrap, release } = held([here])
    const { result } = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkHereNow', { byAgent: true }), {
      wrapper: Wrap,
    })
    await settle()
    expect(result.current).toEqual({ kind: 'loading' })
    expect(isAgentIdentitySettled(result.current)).toBe(false)
    await release()
    await waitFor(() => expect(result.current.kind).toBe('own'))
    expect(isAgentIdentitySettled(result.current)).toBe(true)
  })

  it("a post that isn't an agent's is 'loading', then settles as 'none'", async () => {
    const { Wrap, release } = held([here])
    const { result } = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkStranger'), { wrapper: Wrap })
    await settle()
    expect(result.current).toEqual({ kind: 'loading' })
    await release()
    await waitFor(() => expect(result.current).toEqual({ kind: 'none' }))
    await settle()
    expect(result.current).toEqual({ kind: 'none' })
    expect(isAgentIdentitySettled(result.current)).toBe(true)
  })

  it('asking for another author is loading again, never the answer for the one before', async () => {
    const { result, rerender } = renderHook(
      ({ did, byAgent }: { did: string; byAgent: boolean }) => useAgentIdentity(ROOM, did, { byAgent }),
      { wrapper: wrapper([here]), initialProps: { did: 'did:key:z6MkHereNow', byAgent: true } }
    )
    await waitFor(() => expect(result.current.kind).toBe('own'))
    const seen: string[] = []
    rerender({ did: 'did:key:z6MkStranger', byAgent: false })
    seen.push(result.current.kind)
    await waitFor(() => expect(result.current).toEqual({ kind: 'none' }))
    // The first render for the new author is loading, not the own agent's answer, nor 'none' before its read.
    expect(seen).toEqual(['loading'])
  })

  it("with the switch off it is 'none' from the first render, never 'loading'", async () => {
    setAgentRoomsEnabled(false)
    const { Wrap } = held([here])
    const seen: string[] = []
    const { result } = renderHook(
      () => {
        const answer = useAgentIdentity(ROOM, 'did:key:z6MkHereNow', { byAgent: true })
        seen.push(answer.kind)
        return answer
      },
      { wrapper: Wrap }
    )
    await settle()
    expect(result.current).toEqual({ kind: 'none' })
    expect(new Set(seen)).toEqual(new Set(['none']))
    // control: with the switch on, the same services answer 'loading' while the read is held.
    setAgentRoomsEnabled(true)
    const on = renderHook(() => useAgentIdentity(ROOM, 'did:key:z6MkHereNow', { byAgent: true }), {
      wrapper: held([here]).Wrap,
    })
    expect(on.result.current).toEqual({ kind: 'loading' })
  })
})

/**
 * `verified` (§3.16, fb-P1f): only from `verifyDelegationRecord`'s `ok` on the author's profile record, read through
 * the rooms port's optional `memberDelegation`, with the shared VDC vectors and Keyring's real proof check; and only
 * with a name for the owner, the way the rooms screens name a member.
 */
describe('useAgentIdentity: a verified delegation', () => {
  const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
    dids: { ownerPersona: string; agentDid: string; otherAgentDid: string }
    grant: Record<string, unknown>
    acceptance: Record<string, unknown>
  }
  const OWNER = vectors.dids.ownerPersona
  const AGENT = vectors.dids.agentDid
  /** Inside both credentials' window, as delegationRecord.test.ts. */
  const NOW = Date.parse('2026-11-21T12:00:00Z')
  const resolver = {
    dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
  } as unknown as Agent
  const realVerify: VdcProofVerifier = (credential, controller) =>
    verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' })
  const profileBody = (delegation: unknown = { grant: vectors.grant, acceptance: vectors.acceptance }) => ({
    title: 'Helper',
    [DELEGATION_MEMBER]: delegation,
  })

  type Read = Awaited<ReturnType<NonNullable<MemberDelegationPort['memberDelegation']>>>
  function delegationWrapper(
    read: Read | (() => Promise<Read>),
    options: { personas?: { did: string; name: string }[]; directoryNames?: Map<string, string> } = {}
  ) {
    const memberDelegation = jest.fn(async () => (typeof read === 'function' ? read() : read))
    const port: MemberDelegationPort = { memberDelegation, verifyVdc: realVerify }
    const services = {
      clock: () => NOW,
      listConnections: async () => [here],
      personas: async () => options.personas ?? [],
      rooms: port,
    } as unknown as ConnectedAgentsServices
    const Wrap = ({ children }: { children: React.ReactNode }) => (
      <ConnectedAgentsProvider services={services}>
        <PetnamesProvider names={new Map()} directoryNames={options.directoryNames}>
          {children}
        </PetnamesProvider>
      </ConnectedAgentsProvider>
    )
    return { Wrap, memberDelegation }
  }
  const asked = (Wrap: React.FC<{ children: React.ReactNode }>, post: { byAgent?: boolean } = { byAgent: true }) =>
    renderHook(() => useAgentIdentity(ROOM, AGENT, post), { wrapper: Wrap })

  it("ok, with the owner one of this phone's personas, is verified: its title, handle and owner", async () => {
    const { Wrap, memberDelegation } = delegationWrapper(
      { profileBody: profileBody(), roomListsDelegation: true },
      { personas: [{ did: OWNER, name: 'Noor at home' }] }
    )
    const { result } = asked(Wrap)
    await waitFor(() => expect(result.current.kind).toBe('verified'))
    const handle = deriveHandle('Helper', AGENT, [])
    expect(handle.ok).toBe(true)
    expect(result.current).toEqual({
      kind: 'verified',
      did: AGENT,
      owner: 'Noor at home',
      name: 'Helper',
      handle: handle.ok ? handle.handle : undefined,
    })
    expect(memberDelegation).toHaveBeenCalledWith(ROOM, AGENT)
  })

  it('ok, with the owner named on their directory card, is verified with that name, even on a post not marked', async () => {
    const { Wrap } = delegationWrapper(
      { profileBody: profileBody(), roomListsDelegation: true },
      { directoryNames: new Map([[OWNER, 'Noor']]) }
    )
    const { result } = asked(Wrap, {})
    await waitFor(() => expect(result.current.kind).toBe('verified'))
    // The test translator gives the key: the label the rooms screens put on a directory card's name.
    expect(result.current).toMatchObject({ kind: 'verified', owner: 'Rooms.DirectoryNameLabel' })
  })

  it('ok, with no name for the owner, is unverified: "Belongs to" is never drawn from the DID alone', async () => {
    const { Wrap } = delegationWrapper({ profileBody: profileBody(), roomListsDelegation: true })
    const { result } = asked(Wrap)
    await waitFor(() => expect(result.current.kind).toBe('unverified'))
    expect(result.current).toEqual({ kind: 'unverified', did: AGENT, calledName: 'Helper' })
  })

  it('a room whose profile does not list delegation (notListed) is unverified', async () => {
    const { Wrap } = delegationWrapper(
      { profileBody: profileBody(), roomListsDelegation: false },
      { personas: [{ did: OWNER, name: 'Noor at home' }] }
    )
    const { result } = asked(Wrap)
    await waitFor(() => expect(result.current.kind).toBe('unverified'))
  })

  it("a refused pair (an acceptance by another key) is unverified; on a person's post, none", async () => {
    const forged = profileBody({
      grant: vectors.grant,
      acceptance: { ...vectors.acceptance, proof: vectors.grant.proof },
    })
    const options = { personas: [{ did: OWNER, name: 'Noor at home' }] }
    const agent = asked(delegationWrapper({ profileBody: forged, roomListsDelegation: true }, options).Wrap)
    await waitFor(() => expect(agent.result.current.kind).toBe('unverified'))
    const person = asked(delegationWrapper({ profileBody: forged, roomListsDelegation: true }, options).Wrap, {})
    // 'loading' while the proof is checked (IDN-L), then 'none'.
    await waitFor(() => expect(person.result.current).toEqual({ kind: 'none' }))
  })

  it('no record, or a read that fails, is unverified', async () => {
    const options = { personas: [{ did: OWNER, name: 'Noor at home' }] }
    const none = asked(delegationWrapper(undefined, options).Wrap)
    await waitFor(() => expect(none.result.current.kind).toBe('unverified'))
    const failed = asked(delegationWrapper(() => Promise.reject(new Error('unreachable')), options).Wrap)
    await waitFor(() => expect(failed.result.current.kind).toBe('unverified'))
  })

  it('control: the same pair, but a proof check that says no, is unverified', async () => {
    const verify = jest.fn(async () => false)
    const answer = await delegatedIdentity(
      {
        clock: () => NOW,
        rooms: {
          memberDelegation: async () => ({ profileBody: profileBody(), roomListsDelegation: true }),
          verifyVdc: verify,
        },
      } as unknown as ConnectedAgentsServices,
      ROOM,
      AGENT,
      () => 'Noor at home'
    )
    expect(answer).toBeUndefined()
    expect(verify).toHaveBeenCalled()
  })
})
