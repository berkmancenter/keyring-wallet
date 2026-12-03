/**
 * An HCP grant approved from Requests (`vtaAgent.decide`): the hook writes the approval in flight first and the
 * connection after, refuses terms the scan would refuse, and does nothing with HCP off.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setHcpEnabled } from '../hcpFlag'
import { hcpDecideHook } from '../requestsHook'
import { HcpConnectionStore } from '../store'
import { HCP_GRANTS_REQUEST } from '../types'
import { CLIENT_VID, HELD_AT, THREAD, hcpApproval } from './fixtures/hcpApproval'

const NOW = HELD_AT + 60 * 1000

function setup() {
  const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
  const port = { call: jest.fn(async () => ({ ok: true })) } as never
  const hook = hcpDecideHook({ store, port, clock: () => new Date(NOW) })
  return { store, hook }
}

describe('the Requests approval hook', () => {
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  afterEach(() => {
    setAgentConnectEnabled(false)
    setHcpEnabled(false)
  })

  it('is for hcp/grants/request', () => {
    expect(hcpApproval().taskType).toBe(HCP_GRANTS_REQUEST)
  })

  it('before: writes the approval in flight, naming the thread, and approves nothing yet', async () => {
    const { store, hook } = setup()
    await expect(hook.before(hcpApproval())).resolves.toBeUndefined()
    expect(await store.getInFlight(THREAD)).toMatchObject({ id: CLIENT_VID, name: 'hcp-cli', approvalId: 'consent-1' })
    expect(await store.list()).toEqual([])
  })

  it('before: if the write fails, it throws so that nothing is approved', async () => {
    const { store, hook } = setup()
    jest.spyOn(store, 'putInFlight').mockRejectedValueOnce(new Error('disk full'))
    await expect(hook.before(hcpApproval())).rejects.toThrow('disk full')
  })

  it('before: a request that cannot be read is not approved', async () => {
    const { hook } = setup()
    await expect(hook.before(hcpApproval({ parentThreadId: undefined }))).rejects.toThrow()
  })

  it('before: a term the scan would refuse is refused, and nothing is written', async () => {
    const { store, hook } = setup()
    const effects = (hcpApproval().effects as unknown[]).map((e) =>
      (e as { kind: string }).kind === 'hcpGrantTerm'
        ? { ...(e as object), detail: { persistence: 'temporary', expiresAt: '2026-11-29T10:00:00Z' } }
        : e
    )
    const verdict = await hook.before(hcpApproval({ effects }))
    expect(verdict).toEqual({ refuse: expect.stringMatching(/24 hours/) })
    expect(await store.listInFlight()).toEqual([])
  })

  it('before: a grant that is not temporary is refused', async () => {
    const { hook } = setup()
    const effects = (hcpApproval().effects as unknown[]).map((e) =>
      (e as { kind: string }).kind === 'hcpGrantTerm'
        ? { ...(e as object), detail: { persistence: 'persistent', expiresAt: '2026-11-27T14:00:00Z' } }
        : e
    )
    expect(await hook.before(hcpApproval({ effects }))).toEqual({ refuse: expect.stringMatching(/temporary/) })
  })

  it("after: the connection says no number was checked, the name is the agent's own, and the flight is gone", async () => {
    const { store, hook } = setup()
    await hook.before(hcpApproval())
    await hook.after(hcpApproval())
    const [c] = await store.list()
    expect(c).toMatchObject({ id: CLIENT_VID, name: 'hcp-cli', threadId: THREAD, unchecked: true })
    expect(await store.listInFlight()).toEqual([])
    expect(await store.threadApproved(THREAD)).toBe(true)
  })

  it('two live grants for one client are both kept', async () => {
    const { store, hook } = setup()
    const other = hcpApproval({ id: 'consent-2', parentThreadId: 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f' })
    await hook.before(hcpApproval())
    await hook.after(hcpApproval())
    await hook.before(other)
    await hook.after(other)
    expect(await store.list()).toHaveLength(2)
    expect(await store.listRetiring()).toEqual([])
  })

  it('with HCP off nothing is written', async () => {
    setHcpEnabled(false)
    const { store, hook } = setup()
    await hook.before(hcpApproval())
    await hook.after(hcpApproval())
    expect(await store.listInFlight()).toEqual([])
    expect(await store.list()).toEqual([])
  })
})
