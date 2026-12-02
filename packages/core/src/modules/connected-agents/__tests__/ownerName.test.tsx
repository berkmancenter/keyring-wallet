/**
 * "Belongs to" (run 1 on 283, F6): `useAgentOwnerName` names the persona an agent belongs to from the phone's records
 * and personas, as the room's member list does, so the details never end the line in nothing.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../ConnectedAgentsProvider'
import { useAgentOwnerName } from '../ownerName'
import { agentRecord } from '../testing/fixtures'

const ADA = 'did:webvh:persona.example:ada'
const BEA = 'did:webvh:persona.example:bea'
const PERSONAS = [
  { did: ADA, name: 'Ada' },
  { did: BEA, name: 'Bea' },
]

function services(over: Partial<ConnectedAgentsServices> = {}): ConnectedAgentsServices {
  return {
    listConnections: jest.fn(async () => [
      agentRecord({ id: 'did:key:z6MkOne', ownerPersonaDid: ADA }),
      agentRecord({ id: 'did:key:z6MkTwo', ownerPersonaDid: ADA, vdcGrant: { issuer: BEA } }),
    ]),
    personas: jest.fn(async () => PERSONAS),
    ...over,
  } as unknown as ConnectedAgentsServices
}

const owner = (agentId: string, given = services()) =>
  renderHook(({ id }: { id: string }) => useAgentOwnerName(id), {
    initialProps: { id: agentId },
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <ConnectedAgentsProvider services={given}>{children}</ConnectedAgentsProvider>
    ),
  })

describe('useAgentOwnerName (F6)', () => {
  it("names the record's owner persona", async () => {
    const { result } = owner('did:key:z6MkOne')
    await waitFor(() => expect(result.current).toBe('Ada'))
  })

  it("names the persona that signed the agent's grant, where it differs (as the room's member list does)", async () => {
    const { result } = owner('did:key:z6MkTwo')
    await waitFor(() => expect(result.current).toBe('Bea'))
  })

  it('reads the phone only: the records and the personas, never a reconcile', async () => {
    const given = services({ reconcile: jest.fn(async () => undefined) })
    const { result } = owner('did:key:z6MkOne', given)
    await waitFor(() => expect(result.current).toBe('Ada'))
    expect(given.reconcile).not.toHaveBeenCalled()
  })

  // Each read is let finish before the answer is checked: undefined is also what the hook gives before it has read.
  const settled = async (given: ConnectedAgentsServices) => {
    await waitFor(() => expect(given.personas).toHaveBeenCalled())
    await act(async () => undefined)
  }

  it('an agent not on the phone has no name', async () => {
    const given = services()
    const { result } = owner('did:key:z6MkGone', given)
    await settled(given)
    expect(result.current).toBeUndefined()
  })

  it('an owner no persona of the phone names has no name, never an empty one', async () => {
    const given = services({ personas: jest.fn(async () => []) })
    const { result } = owner('did:key:z6MkOne', given)
    await settled(given)
    expect(result.current).toBeUndefined()
  })

  it('a read that fails has no name', async () => {
    const given = services({
      personas: jest.fn(async () => {
        throw new Error('the store cannot be read now')
      }),
    })
    const { result } = owner('did:key:z6MkOne', given)
    await settled(given)
    expect(result.current).toBeUndefined()
  })

  it("CONTROL: a name read for one agent is never shown as another's", async () => {
    let release: (records: ReturnType<typeof agentRecord>[]) => void = () => undefined
    const first = jest.fn(async () => [agentRecord({ id: 'did:key:z6MkOne', ownerPersonaDid: ADA })])
    const given = services({ listConnections: first })
    const { result, rerender } = owner('did:key:z6MkOne', given)
    await waitFor(() => expect(result.current).toBe('Ada'))
    first.mockImplementation(() => new Promise((resolve) => (release = resolve)))
    rerender({ id: 'did:key:z6MkTwo' })
    // Ada was read for the first agent: until the second's read lands, the line has no name.
    expect(result.current).toBeUndefined()
    release([agentRecord({ id: 'did:key:z6MkTwo', ownerPersonaDid: BEA })])
    await waitFor(() => expect(result.current).toBe('Bea'))
  })
})
