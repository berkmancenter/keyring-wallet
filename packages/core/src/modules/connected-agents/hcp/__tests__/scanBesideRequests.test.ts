/**
 * A scan and the Requests hook on one `vtaAgent`, over a real `HcpConnectionStore` on in-memory records, the real approve
 * flow and reconcile, and a fake VTA: the scan does not run the Requests hook (it writes its own records), and an
 * approval from Requests does.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { VtaAgentController } from '../../../trust-tasks/module/vtaAgent'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import type { HcpApprovalSource } from '../approvals'
import { createHcpApproveFlow } from '../approveFlow'
import { setHcpEnabled } from '../hcpFlag'
import { reconcileHcpApprovals } from '../reconcile'
import { registerHcpDecideHook } from '../requestsHook'
import { HcpConnectionStore, beginHcpApproval, recordHcpApproval } from '../store'
import type { HcpConnection } from '../types'
import { CLIENT_VID, HELD_AT, LINK, NUMBER, OTHER_THREAD, THREAD, hcpApproval } from './fixtures/hcpApproval'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const NOW = HELD_AT + 10 * 1000
const OLDER_AT = new Date(HELD_AT - 60 * 60 * 1000)
const clock = () => new Date(NOW)

function setup() {
  const store = new HcpConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
  const port = { call: jest.fn(async () => ({ ok: true })) } as never
  const decideConsent = jest.fn(async () => ({ status: 'granted' }))
  const vta = new VtaAgentController()
  vta.configure({ decisionDeadlineMs: 50, confirmOwner: jest.fn(async () => ({ ok: true as const })) } as never)
  const internals = vta as unknown as {
    current?: { client: unknown; vtaDid: string }
    set(next: Record<string, unknown>): void
  }
  internals.current = { client: { decideConsent }, vtaDid: 'did:webvh:vta' }
  internals.set({ approvals: [hcpApproval()] })
  registerHcpDecideHook((type, hook) => vta.registerDecideHook(type, hook), { store, port, clock })
  const source: HcpApprovalSource = {
    list: () => vta.getState().approvals,
    subscribe: (l) => vta.subscribe(l),
    decide: (id, decision, reason, options) => vta.decide(id, decision, reason, options),
  }
  const flow = createHcpApproveFlow({
    source,
    lockout: { state: () => ({ state: 'open' }) as never, recordWrongNumber: () => ({ state: 'open' }) as never },
    clock,
    beforeApprove: beginHcpApproval(store),
    onApproved: (view, at) => recordHcpApproval(store)(view, at),
  })
  const reconcile = () => reconcileHcpApprovals({ store, source, port, clock })
  /** A live grant for the client from an earlier link, written before the scan. */
  const seedOlder = () =>
    store.complete(
      {
        id: CLIENT_VID,
        name: 'hcp-cli',
        threadId: OTHER_THREAD,
        approvedAt: OLDER_AT.toISOString(),
        expiresAt: '2026-11-27T14:00:00Z',
        persistence: 'temporary',
      } as HcpConnection,
      OLDER_AT
    )
  return { store, vta, decideConsent, flow, reconcile, seedOlder }
}

describe('a scan beside the Requests hook', () => {
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  afterEach(() => {
    setAgentConnectEnabled(false)
    setHcpEnabled(false)
  })

  async function scan(t: ReturnType<typeof setup>) {
    await t.flow.start({ name: 'My helper', link: LINK })
    await t.flow.typeNumber(NUMBER)
    await t.flow.approve()
    expect(t.flow.state().state).toBe('approved')
  }

  it('a scan beside a live grant for the client leaves one row, the checked one', async () => {
    const t = setup()
    await t.seedOlder()
    await scan(t)
    await t.reconcile()
    const rows = await t.store.list()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: CLIENT_VID, threadId: THREAD })
    expect(rows[0]).not.toHaveProperty('unchecked')
    expect(await t.store.listInFlight()).toEqual([])
  })

  it('a scan keeps the time the approval started', async () => {
    const t = setup()
    await scan(t)
    const [row] = await t.store.list()
    expect(row.approvalStartedAt).toBe(new Date(NOW).toISOString())
    expect(row).not.toHaveProperty('unchecked')
  })

  it('a scan sends the approval once', async () => {
    const t = setup()
    await scan(t)
    expect(t.decideConsent).toHaveBeenCalledTimes(1)
  })

  it('an approval from Requests still runs the hook: unchecked, and kept beside a live grant', async () => {
    const t = setup()
    await t.seedOlder()
    await t.vta.decide('consent-1', 'approve')
    const rows = await t.store.list()
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.threadId === THREAD)).toMatchObject({ unchecked: true })
  })
})
