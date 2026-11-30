/**
 * The member list's Agents section lists another member's verified agent (backlog 6, DLG-L; Plan :1398, "includes a
 * verified other agent with the second caption and never on a claim alone"). The rooms port lists the room's authors'
 * `memberProfile` bodies (`memberDelegations`, over the registered rooms service's `memberProfiles`), and
 * `useMemberListAgents` puts in `others` only the pairs `verifyDelegationRecord` verifies, with the shared VDC vectors
 * and Keyring's real proof check.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'
import { render, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { BasicAppContext } from '../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../utils/testable'
import AgentsSection from '../../../rooms/components/AgentsSection'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { deriveHandle } from '../../handle'
import { connectedAgentsServices, type RoomRecordSource, type VtaSession } from '../../services'
import { agentRecord } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { DELEGATION_MEMBER } from '../delegationRecord'
import { useMemberListAgents } from '../hooks'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

type Credential = Record<string, unknown> & { proof: Record<string, unknown> }
const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
  dids: { ownerPersona: string; agentDid: string; otherAgentDid: string }
  grant: Credential
  acceptance: Credential
}
const OWNER = vectors.dids.ownerPersona
const AGENT = vectors.dids.agentDid
const OTHER_AGENT = vectors.dids.otherAgentDid
const NOW = Date.parse('2026-11-21T12:00:00Z')
const ROOM = 'did:webvh:room:book-club'
const VTA = 'did:webvh:QmVta:vta.example.org'

const agent = () =>
  ({
    genericRecords: memoryGenericRecords(),
    kms: { randomBytes: ({ length }: { length: number }) => new Uint8Array(length).fill(7) },
    dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
  }) as unknown as Agent
const session: VtaSession = {
  withAgentSession: async () => {
    throw new Error('no VTA in this test')
  },
  getState: () => ({ managerDid: 'did:peer:2.admin' }),
}

const verifiedBody = { title: 'Helper', [DELEGATION_MEMBER]: { grant: vectors.grant, acceptance: vectors.acceptance } }
type Profile = { authorDid: string; profileBody: Record<string, unknown> }

/** A registered rooms service's reads: the room's profile lists `listed`, and its authors' profiles are `profiles`. */
function roomsReads(listed: string[], profiles: Profile[]) {
  return {
    recordFeaturesIn: jest.fn(async () => ({ listed, canSeal: true, unresolved: false })),
    memberProfiles: jest.fn(async () => profiles),
  }
}

/** The real services over those reads, with the owner one of this phone's personas and `records` as its agents. */
function servicesOver(reads: ReturnType<typeof roomsReads>, records: AgentConnection[] = []): ConnectedAgentsServices {
  const source: RoomRecordSource = () => reads
  const services = connectedAgentsServices(
    agent(),
    VTA,
    session,
    async () => [{ did: OWNER, label: 'Noor at home' }],
    () => NOW,
    undefined,
    source
  )
  return { ...services, listConnections: async () => records }
}

const listOf = (services: ConnectedAgentsServices) =>
  renderHook(() => useMemberListAgents(ROOM), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
    ),
  })

const settle = () => new Promise((r) => setTimeout(r, 30))

const HELPER_ROW = {
  did: AGENT,
  name: 'Helper',
  handle: (() => {
    const h = deriveHandle('Helper', AGENT, [])
    return h.ok ? h.handle : ''
  })(),
  owner: 'Noor at home',
}

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe("the member list's other agents (DLG-L)", () => {
  it('a verified other agent is listed, and the section draws the second caption', async () => {
    const reads = roomsReads([DELEGATION_MEMBER], [{ authorDid: AGENT, profileBody: verifiedBody }])
    const { result } = listOf(servicesOver(reads))
    await waitFor(() => expect(result.current.others).toHaveLength(1))
    expect(result.current).toEqual({ own: [], others: [HELPER_ROW] })
    expect(reads.memberProfiles).toHaveBeenCalledWith(ROOM)
    const tree = render(
      <BasicAppContext>
        <AgentsSection own={result.current.own} others={result.current.others} onOpen={() => undefined} />
      </BasicAppContext>
    )
    expect(tree.getByTestId(testIdWithKey('AgentsSectionCaption'))).toHaveTextContent(
      /ConnectedAgents\.AgentsSectionCaptionOthers$/
    )
    expect(tree.getByText('Helper')).toBeTruthy()
  })

  it("control: a record with no delegation, or one that fails the check, isn't listed", async () => {
    const forged = {
      ...verifiedBody,
      [DELEGATION_MEMBER]: { grant: vectors.grant, acceptance: { ...vectors.acceptance, proof: vectors.grant.proof } },
    }
    const reads = roomsReads(
      [DELEGATION_MEMBER],
      [
        { authorDid: 'did:key:z6MkPlainMember', profileBody: { title: 'Sam' } },
        { authorDid: AGENT, profileBody: forged },
        // The vectors' genuine pair, claimed by another author: its subject is not that author.
        { authorDid: OTHER_AGENT, profileBody: verifiedBody },
      ]
    )
    const { result } = listOf(servicesOver(reads))
    await waitFor(() => expect(reads.memberProfiles).toHaveBeenCalled())
    await settle()
    expect(result.current).toEqual({ own: [], others: [] })
    // control: the genuine pair under its own author is listed by the same services.
    const genuine = roomsReads([DELEGATION_MEMBER], [{ authorDid: AGENT, profileBody: verifiedBody }])
    const control = listOf(servicesOver(genuine))
    await waitFor(() => expect(control.result.current.others).toEqual([HELPER_ROW]))
  })

  it("a room whose profile doesn't list delegation lists none, and its records aren't read", async () => {
    const reads = roomsReads(['kind', 'memberProfile'], [{ authorDid: AGENT, profileBody: verifiedBody }])
    const { result } = listOf(servicesOver(reads))
    await waitFor(() => expect(reads.recordFeaturesIn).toHaveBeenCalledWith(ROOM))
    await settle()
    expect(result.current.others).toEqual([])
    expect(reads.memberProfiles).not.toHaveBeenCalled()
  })

  it("an own agent isn't listed twice: it is own, never also another member's", async () => {
    const own = agentRecord({
      id: AGENT,
      agentDid: AGENT,
      name: 'My helper',
      handle: 'my-helper-1abc',
      ownerPersonaDid: OWNER,
      rooms: [
        {
          roomId: ROOM,
          hostDid: 'did:web:host.example',
          name: 'Book club',
          tier: 'open',
          addedAt: new Date(NOW).toISOString(),
          personaDid: OWNER,
          personaContext: 'persona-ctx',
        },
      ],
    })
    const reads = roomsReads([DELEGATION_MEMBER], [{ authorDid: AGENT, profileBody: verifiedBody }])
    const { result } = listOf(servicesOver(reads, [own]))
    await waitFor(() => expect(result.current.own).toHaveLength(1))
    await waitFor(() => expect(reads.memberProfiles).toHaveBeenCalled())
    await settle()
    expect(result.current.own.map((r) => r.did)).toEqual([AGENT])
    expect(result.current.others).toEqual([])
    // A swapped key's old record id is the agent too.
    const swapped = { ...own, agentDid: 'did:key:z6MkSwappedKey' }
    const after = listOf(
      servicesOver(roomsReads([DELEGATION_MEMBER], [{ authorDid: AGENT, profileBody: verifiedBody }]), [swapped])
    )
    await waitFor(() => expect(after.result.current.own).toHaveLength(1))
    await settle()
    expect(after.result.current.others).toEqual([])
  })

  it('with the switch off, nothing is read; control: on, the same port reads', async () => {
    const reads = roomsReads([DELEGATION_MEMBER], [{ authorDid: AGENT, profileBody: verifiedBody }])
    const services = servicesOver(reads)
    setAgentRoomsEnabled(false)
    const { result } = listOf(services)
    await settle()
    expect(result.current).toEqual({ own: [], others: [] })
    expect(await services.rooms!.memberDelegations!(ROOM)).toBeUndefined()
    expect(reads.recordFeaturesIn).not.toHaveBeenCalled()
    expect(reads.memberProfiles).not.toHaveBeenCalled()
    setAgentRoomsEnabled(true)
    expect(await services.rooms!.memberDelegations!(ROOM)).toEqual({
      roomListsDelegation: true,
      profiles: [{ authorDid: AGENT, profileBody: verifiedBody }],
    })
  })

  it('a verified pair whose owner has no name is not listed: "Belongs to" is never drawn from the DID', async () => {
    const reads = roomsReads([DELEGATION_MEMBER], [{ authorDid: AGENT, profileBody: verifiedBody }])
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => NOW,
      undefined,
      () => reads
    )
    const { result } = listOf({ ...services, listConnections: async () => [] })
    await waitFor(() => expect(reads.memberProfiles).toHaveBeenCalled())
    await settle()
    expect(result.current.others).toEqual([])
  })
})
