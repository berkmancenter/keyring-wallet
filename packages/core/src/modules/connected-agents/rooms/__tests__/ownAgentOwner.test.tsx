/**
 * Backlog 7 part 7 (OWN-VDC; Plan §6, "read from the VDC's issuer, resolved to the persona's name"): the identity
 * sheet names an own agent's owner from the stored grant's `issuer`, not from the record's `ownerPersonaDid`.
 *
 * The fixture has two personas on the phone, so reading `ownerPersonaDid` in place of the issuer is seen: a record
 * whose `ownerPersonaDid` is one persona and whose grant was issued by the other.
 * - Control: a grant and a record that agree name that persona.
 * - Mutation: `owner: ownerName(own.ownerPersonaDid)` in place of `ownAgentOwner(own, ownerName)` in `useAgentIdentity`
 *   turns "a grant issued by the second persona" red (it names "Ada at work").
 * - With P1 off, nothing is read and the answer is `none`.
 */
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { buildVdcGrant, vdcScopeOf } from '../../vdc'
import { ownAgentOwner, useAgentIdentity } from '../hooks'

// The rooms service the screens hold: `useAgentIdentity` never asks it for an own agent.
jest.mock('../../../rooms/useRoomsService', () => ({ useRoomsService: () => ({}) }))

const WORK = 'did:webvh:persona.example:ada-work'
const HOME = 'did:webvh:persona.example:ada-home'
const PERSONAS = [
  { did: WORK, name: 'Ada at work' },
  { did: HOME, name: 'Ada at home' },
]
const ROOM = 'room-book-club'
const AGENT_DID = 'did:key:z6MkOwnVdcAgent'

/** A grant as Keyring stores it: `buildVdcGrant`'s shape, issued by `issuer`, with a proof. */
const grantBy = (issuer: string): Record<string, unknown> => ({
  ...buildVdcGrant({
    personaDid: issuer,
    agentDid: AGENT_DID,
    scope: vdcScopeOf({ memoryContexts: [], rooms: [] }),
    now: FIXTURE_NOW,
  }),
  proof: { type: 'DataIntegrityProof', proofValue: 'zFixture' },
})

const own = (overrides: Partial<AgentConnection>) =>
  agentRecord({ id: AGENT_DID, agentDid: AGENT_DID, name: 'Notes helper', ownerPersonaDid: WORK, ...overrides })

function wrapper(records: AgentConnection[], calls: string[] = []) {
  const services = {
    clock: () => FIXTURE_NOW,
    listConnections: async () => {
      calls.push('listConnections')
      return records
    },
    personas: async () => {
      calls.push('personas')
      return PERSONAS
    },
  } as unknown as ConnectedAgentsServices
  const Wrap = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )
  return Wrap
}

async function ownerShown(records: AgentConnection[]): Promise<string> {
  const { result } = renderHook(() => useAgentIdentity(ROOM, AGENT_DID, { byAgent: true }), {
    wrapper: wrapper(records),
  })
  await waitFor(() => expect(result.current.kind).toBe('own'))
  const identity = result.current
  if (identity.kind !== 'own') throw new Error('not own')
  return identity.owner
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

describe("OWN-VDC: an own agent's owner is named from the stored grant's issuer", () => {
  it('control: a grant and a record that agree name that persona', async () => {
    expect(await ownerShown([own({ vdcGrant: grantBy(WORK) })])).toBe('Ada at work')
  })

  it("a grant issued by the second persona names that persona, not the record's ownerPersonaDid", async () => {
    expect(await ownerShown([own({ vdcGrant: grantBy(HOME) })])).toBe('Ada at home')
  })

  it('decided here: a record with no stored grant keeps the name from its ownerPersonaDid', async () => {
    expect(await ownerShown([own({ vdcGrant: undefined })])).toBe('Ada at work')
    expect(await ownerShown([own({ ownerPersonaDid: HOME, vdcGrant: undefined })])).toBe('Ada at home')
  })

  it("decided here: an issuer that is none of this phone's personas keeps the name from ownerPersonaDid", async () => {
    expect(await ownerShown([own({ vdcGrant: grantBy('did:webvh:persona.example:someone-else') })])).toBe('Ada at work')
  })

  it('decided here: an issuer that is not a string keeps the name from ownerPersonaDid', async () => {
    expect(await ownerShown([own({ vdcGrant: { ...grantBy(HOME), issuer: { id: HOME } } })])).toBe('Ada at work')
  })

  it('ownAgentOwner reads the issuer first, then ownerPersonaDid', () => {
    const name = (did: string) => PERSONAS.find((p) => p.did === did)?.name ?? ''
    expect(ownAgentOwner({ ownerPersonaDid: WORK, vdcGrant: grantBy(HOME) }, name)).toBe('Ada at home')
    expect(ownAgentOwner({ ownerPersonaDid: WORK, vdcGrant: grantBy(WORK) }, name)).toBe('Ada at work')
    expect(ownAgentOwner({ ownerPersonaDid: HOME }, name)).toBe('Ada at home')
  })

  it('with P1 off, nothing is read and the answer is none, even for an own agent with a grant', async () => {
    setAgentRoomsEnabled(false)
    const calls: string[] = []
    const { result } = renderHook(() => useAgentIdentity(ROOM, AGENT_DID, { byAgent: true }), {
      wrapper: wrapper([own({ vdcGrant: grantBy(HOME) })], calls),
    })
    await settle()
    expect(result.current).toEqual({ kind: 'none' })
    expect(calls).toEqual([])
  })

  it('control for P1 off: with it on, the same render reads the records and the personas', async () => {
    const calls: string[] = []
    const { result } = renderHook(() => useAgentIdentity(ROOM, AGENT_DID, { byAgent: true }), {
      wrapper: wrapper([own({ vdcGrant: grantBy(HOME) })], calls),
    })
    await waitFor(() => expect(result.current.kind).toBe('own'))
    expect(calls).toEqual(expect.arrayContaining(['listConnections', 'personas']))
  })
})
