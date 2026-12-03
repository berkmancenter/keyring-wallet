/**
 * The rooms port's delegation read (backlog 6, DLG-P; plan §3.16 layer 2): `connectedAgentsServices`' `rooms` gives
 * `memberDelegation` over the registered rooms service's `recordFeaturesIn` and `memberProfileOf`, and `verifyVdc` as
 * Keyring's real `verifyDocumentProof` for `assertionMethod`. Checked with the shared VDC vectors, end to end through
 * `useAgentIdentity`.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider } from '../../ConnectedAgentsProvider'
import { deriveHandle } from '../../handle'
import { connectedAgentsServices, type RoomRecordSource, type VtaSession } from '../../services'
import { DELEGATION_MEMBER } from '../delegationRecord'
import { useAgentIdentity } from '../hooks'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'vdc.json'), 'utf8')) as {
  dids: { ownerPersona: string; agentDid: string; otherAgentDid: string }
  grant: Record<string, unknown>
  acceptance: Record<string, unknown>
}
const OWNER = vectors.dids.ownerPersona
const AGENT = vectors.dids.agentDid
const OTHER_AGENT = vectors.dids.otherAgentDid
/** Inside both credentials' window, as delegationRecord.test.ts. */
const NOW = Date.parse('2026-11-21T12:00:00Z')
const ROOM = 'did:webvh:room:book-club'
const VTA = 'did:webvh:QmVta:vta.example.org'

/** The app's agent as these services use it: records in memory, and DID resolution for the proofs (did:key). */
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

const profileBody = { title: 'Helper', [DELEGATION_MEMBER]: { grant: vectors.grant, acceptance: vectors.acceptance } }

/** A registered rooms service's two reads: the room's profile lists `listed`, and every author's record is `body`. */
function roomsReads(listed: string[], body: Record<string, unknown> | 'none' = profileBody) {
  const recordFeaturesIn = jest.fn(async () => ({ listed, canSeal: true, unresolved: false }))
  const memberProfileOf = jest.fn(async () => (body === 'none' ? undefined : body))
  return { recordFeaturesIn, memberProfileOf }
}

function servicesOver(reads: ReturnType<typeof roomsReads> | undefined) {
  const source: RoomRecordSource = () => reads
  return connectedAgentsServices(
    agent(),
    VTA,
    session,
    async () => [{ did: OWNER, label: 'Noor at home' }],
    () => NOW,
    undefined,
    source
  )
}

const identityOf = (services: ReturnType<typeof servicesOver>, did: string, byAgent = true) =>
  renderHook(() => useAgentIdentity(ROOM, did, { byAgent }), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
    ),
  })

const settle = () => new Promise((r) => setTimeout(r, 20))
/**
 * The pair is checked through the real port, signatures and all: on a loaded machine that took over the default 1 s
 * of `waitFor` (a merge queue run failed on it). The wait is bounded by this instead.
 */
const CHECKED = { timeout: 10_000 }

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe("the rooms port's memberDelegation and verifyVdc (DLG-P)", () => {
  it('a verified pair through the real port answers verified, with its owner, name and handle', async () => {
    const reads = roomsReads(['kind', 'memberProfile', DELEGATION_MEMBER])
    const { result } = identityOf(servicesOver(reads), AGENT)
    await waitFor(() => expect(result.current.kind).toBe('verified'), CHECKED)
    const handle = deriveHandle('Helper', AGENT, [])
    expect(result.current).toEqual({
      kind: 'verified',
      did: AGENT,
      owner: 'Noor at home',
      name: 'Helper',
      ...(handle.ok ? { handle: handle.handle } : {}),
    })
    expect(reads.recordFeaturesIn).toHaveBeenCalledWith(ROOM)
    expect(reads.memberProfileOf).toHaveBeenCalledWith(ROOM, AGENT)
  })

  it("control: a room whose profile doesn't list delegation is not verified, and the record is not read", async () => {
    const reads = roomsReads(['kind', 'memberProfile'])
    const services = servicesOver(reads)
    expect(await services.rooms!.memberDelegation!(ROOM, AGENT)).toEqual({
      profileBody: {},
      roomListsDelegation: false,
    })
    const { result } = identityOf(services, AGENT)
    await waitFor(() => expect(result.current.kind).toBe('unverified'), CHECKED)
    expect(reads.memberProfileOf).not.toHaveBeenCalled()
  })

  it("a record whose subject isn't the author is refused: its author is not verified", async () => {
    // The vectors' pair delegates to AGENT, read here as OTHER_AGENT's record.
    const reads = roomsReads([DELEGATION_MEMBER])
    const { result } = identityOf(servicesOver(reads), OTHER_AGENT)
    await waitFor(() => expect(result.current.kind).toBe('unverified'), CHECKED)
    expect(result.current).toStrictEqual({ kind: 'unverified', did: OTHER_AGENT })
    expect(reads.memberProfileOf).toHaveBeenCalledWith(ROOM, OTHER_AGENT)
  })

  it('with the switch off, nothing is read; control: on, the same port reads', async () => {
    const reads = roomsReads([DELEGATION_MEMBER])
    const services = servicesOver(reads)
    setAgentRoomsEnabled(false)
    expect(await services.rooms!.memberDelegation!(ROOM, AGENT)).toBeUndefined()
    const { result } = identityOf(services, AGENT)
    await settle()
    expect(result.current).toEqual({ kind: 'none' })
    expect(reads.recordFeaturesIn).not.toHaveBeenCalled()
    expect(reads.memberProfileOf).not.toHaveBeenCalled()
    setAgentRoomsEnabled(true)
    expect(await services.rooms!.memberDelegation!(ROOM, AGENT)).toEqual({ profileBody, roomListsDelegation: true })
  })

  it('with no rooms service registered, or no record, nothing is verified', async () => {
    expect(await servicesOver(undefined).rooms!.memberDelegation!(ROOM, AGENT)).toBeUndefined()
    const none = roomsReads([DELEGATION_MEMBER], 'none')
    expect(await servicesOver(none).rooms!.memberDelegation!(ROOM, AGENT)).toBeUndefined()
    const { result } = identityOf(servicesOver(none), AGENT)
    await waitFor(() => expect(result.current.kind).toBe('unverified'), CHECKED)
  })

  it("verifyVdc checks a proof against its controller: the grant by the owner, never by the agent's key", async () => {
    const { verifyVdc } = servicesOver(undefined).rooms!
    expect(await verifyVdc!(vectors.grant, OWNER)).toBe(true)
    expect(await verifyVdc!(vectors.acceptance, AGENT)).toBe(true)
    expect(await verifyVdc!(vectors.grant, AGENT)).toBe(false)
  })
})
