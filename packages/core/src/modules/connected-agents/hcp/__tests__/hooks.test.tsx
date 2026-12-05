/**
 * The HCP hooks (backlog 2, fb-W1) over fake ports and a real `HcpConnectionStore` on in-memory records: the list
 * reconciles first, the approve flow records before and after the approval, leaving before Approve cancels, and the
 * actions reach the VTA port.
 */
import type { Agent } from '@credo-ts/core'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import type { VtiApproval } from '../../../trust-tasks/module/vtaAgent'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import type { HcpApprovalSource } from '../approvals'
import { HCP_CANCEL_REASON } from '../approveFlow'
import { HCP_GRANT_ISSUED_EVENT } from '../grantId'
import { setHcpEnabled } from '../hcpFlag'
import {
  HcpPortsProvider,
  useHcpActions,
  useHcpAnswers,
  useHcpApproveFlow,
  useHcpConnections,
  HCP_LIST_RECONCILE_WAIT_MS,
  useHcpPorts,
  useHcpReadNotes,
  type HcpPorts,
} from '../hooks'
import { HCP_ENTRIES_GET_03, hcpManagementPort } from '../memories/managementPort'
import { hcpStatus } from '../status'
import { HcpConnectionStore } from '../store'
import { hcpSubjectStore } from '../subject'
import { HCP_AUDIT_READ } from '../whatItSaw/audit'
import { auditEvent } from '../whatItSaw/__tests__/fixtures/fakeVta'
import { whatItSawNoteKey } from '../whatItSaw/view'
import { HCP_ENTRIES_CREATE, HCP_GRANTS_REVOKE, type HcpConnection } from '../types'
import { CLIENT_VID, GRANT, HELD_AT, hcpApproval, LINK, NUMBER, THREAD } from './fixtures/hcpApproval'

jest.mock('../../../trust-tasks/module/vtaAgent', () => ({ vtaAgent: {} }))

const NOW = HELD_AT + 10 * 1000
const MANAGER = 'did:webvh:QmManager:vta.example.org'
const VTA_SUBJECT = 'urn:vti:hcp:subject:5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a'

function fakeSource(initial: VtiApproval[]) {
  let approvals = initial
  const listeners = new Set<() => void>()
  const decide = jest.fn(async (id: string, decision: 'approve' | 'deny', _reason?: string, _options?: unknown) => {
    approvals = approvals.map((a) =>
      a.id === id ? { ...a, status: decision === 'approve' ? 'approved' : 'denied' } : a
    )
    listeners.forEach((l) => l())
  })
  const source: HcpApprovalSource = {
    list: () => approvals,
    subscribe: (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    decide,
  }
  return { source, decide, listening: () => listeners.size }
}

function setup(approvals: VtiApproval[] = [hcpApproval()]) {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const store = new HcpConnectionStore(agent)
  const { source, decide, listening } = fakeSource(approvals)
  const sent: { type: string; payload: Record<string, unknown> }[] = []
  const ports: HcpPorts = {
    port: {
      task: async (type, payload) => {
        sent.push({ type, payload })
        return type === HCP_ENTRIES_CREATE ? { entry: { id: 'entry-1', subject: { id: VTA_SUBJECT } } } : {}
      },
    },
    store,
    source,
    lockout: { state: async () => ({ locked: false }), recordWrongNumber: async () => ({ locked: false }) },
    session: { getState: () => ({ managerDid: MANAGER }) },
    subjects: hcpSubjectStore(agent, 'did:webvh:QmVta:vta.example'),
    clock: () => new Date(NOW),
  }
  const order: string[] = []
  const services = {
    reconcile: async () => {
      order.push('reconcile')
    },
  } as unknown as ConnectedAgentsServices
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>
      <HcpPortsProvider ports={ports}>{children}</HcpPortsProvider>
    </ConnectedAgentsProvider>
  )
  return { ports, store, decide, listening, sent, order, wrapper }
}

const connection = (change: Partial<HcpConnection> = {}): HcpConnection => ({
  id: CLIENT_VID,
  name: 'Notes',
  grantId: GRANT,
  threadId: THREAD,
  approvedAt: new Date(NOW).toISOString(),
  expiresAt: new Date(NOW + 14400 * 1000).toISOString(),
  ...change,
})

beforeEach(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
})
afterEach(() => {
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

describe('useHcpPorts', () => {
  it('outside an HcpPortsProvider (HCP off) it says so', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => useHcpPorts())).toThrow(/HcpPortsProvider/)
  })
})

describe('useHcpConnections', () => {
  it('reads the store, reconciles, then reads it again', async () => {
    const { store, order, wrapper } = setup()
    const list = store.list.bind(store)
    jest.spyOn(store, 'list').mockImplementation(async () => {
      order.push('list')
      return list()
    })
    await store.put(connection())
    const { result } = renderHook(() => useHcpConnections(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(order).toEqual(['list', 'reconcile', 'list'])
    expect(result.current.connections.map((c) => c.grantId)).toEqual([GRANT])
  })

  describe('stored first', () => {
    // A reconcile the test settles by hand; `services` is the one `setup` built, so its reconcile is replaced here.
    function held() {
      const s = setup()
      // Every reconcile call keeps its own resolver, so a test can settle an older one after a newer one.
      const resolvers: (() => void)[] = []
      let fail: (e: Error) => void = () => undefined
      const services = {
        reconcile: jest.fn(
          () =>
            new Promise<void>((resolve, reject) => {
              resolvers.push(resolve)
              fail = reject
            })
        ),
      } as unknown as ConnectedAgentsServices
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <ConnectedAgentsProvider services={services}>
          <HcpPortsProvider ports={s.ports}>{children}</HcpPortsProvider>
        </ConnectedAgentsProvider>
      )
      return {
        ...s,
        services,
        wrapper,
        release: () => resolvers.forEach((r) => r()),
        releaseAt: (i: number) => resolvers[i](),
        fail: (e: Error) => fail(e),
      }
    }
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    // Alberto, 283.13: pull to refresh's spinner stops once the stored list is drawn, not when the reconcile ends.
    it('pull resolves once the stored list is drawn again, with the reconcile still held; the reconcile still redraws', async () => {
      const { store, wrapper, services, release } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      await store.put(connection({ grantId: 'grant-two', id: 'did:key:z6MkHcpTwo' }))
      let pulled = false
      await act(async () => {
        void result.current.pull().then(() => (pulled = true))
      })
      expect(pulled).toBe(true)
      expect(result.current.connections).toHaveLength(2)
      // The reconcile the pull started is still out, and the list still says it is loading.
      expect(services.reconcile).toHaveBeenCalledTimes(2)
      expect(result.current.loading).toBe(true)
      await act(async () => release())
      await waitFor(() => expect(result.current.loading).toBe(false))
    })

    it("a pull asks for the VTA's grant list before its reconcile; opening the list does not", async () => {
      const s = setup()
      const order: string[] = []
      const services = {
        reconcile: jest.fn(async () => {
          order.push('reconcile')
        }),
        askListedGrantsNow: jest.fn(() => {
          order.push('askListedGrantsNow')
        }),
      } as unknown as ConnectedAgentsServices
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <ConnectedAgentsProvider services={services}>
          <HcpPortsProvider ports={s.ports}>{children}</HcpPortsProvider>
        </ConnectedAgentsProvider>
      )
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.loading).toBe(false))
      // control: opening the list reconciles without asking for the grant list out of turn.
      expect(order).toEqual(['reconcile'])
      await act(async () => {
        await result.current.pull()
      })
      await waitFor(() => expect(order).toEqual(['reconcile', 'askListedGrantsNow', 'reconcile']))
      // A plain refresh does not ask either.
      await act(async () => {
        await result.current.refresh()
      })
      expect(order.filter((o) => o === 'askListedGrantsNow')).toHaveLength(1)
    })

    it('draws the stored rows before the reconcile settles', async () => {
      const { store, wrapper, services } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      expect(services.reconcile).toHaveBeenCalledTimes(1)
      expect(result.current.connections.map((c) => c.grantId)).toEqual([GRANT])
    })

    it('an empty store stays loading until the reconcile adds a connection, then shows the row', async () => {
      const { store, wrapper, release } = held()
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000)
      })
      expect(result.current.loading).toBe(true)
      expect(result.current.connections).toEqual([])
      await store.put(connection())
      await act(async () => {
        release()
      })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      expect(result.current.loading).toBe(false)
    })

    it('an empty store and a reconcile that never settles: loading ends after the wait with an empty list', async () => {
      const { wrapper } = held()
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await act(async () => {
        await jest.advanceTimersByTimeAsync(HCP_LIST_RECONCILE_WAIT_MS - 1)
      })
      expect(result.current.loading).toBe(true)
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2)
      })
      expect(result.current.loading).toBe(false)
      expect(result.current.connections).toEqual([])
    })

    it('a failing read after the reconcile keeps the list and rejects nothing', async () => {
      const { store, wrapper, release } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      jest.spyOn(store, 'list').mockRejectedValue(new Error('read failed'))
      await act(async () => {
        release()
      })
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.connections).toHaveLength(1)
    })

    it('shows the stored rows when the reconcile never settles, and refresh stops waiting for it', async () => {
      const { store, wrapper } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      let settled = false
      await act(async () => {
        void result.current.refresh().then(() => (settled = true))
        await jest.advanceTimersByTimeAsync(HCP_LIST_RECONCILE_WAIT_MS - 1)
      })
      expect(settled).toBe(false)
      expect(result.current.loading).toBe(true)
      await act(async () => {
        await jest.advanceTimersByTimeAsync(2)
      })
      expect(settled).toBe(true)
      expect(result.current.connections).toHaveLength(1)
      expect(result.current.loading).toBe(false)
    })

    it('keeps the stored rows when the reconcile throws', async () => {
      const { store, wrapper, fail } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      await act(async () => {
        fail(new Error('boom'))
      })
      expect(result.current.connections).toHaveLength(1)
    })

    it('redraws from the store after the reconcile settles, even past the wait', async () => {
      const { store, wrapper, release } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      // The reconcile adds a connection; it is shown once the reconcile ends.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(HCP_LIST_RECONCILE_WAIT_MS + 1)
      })
      await store.put(connection({ id: 'did:example:other', threadId: 'thread-2' }))
      await act(async () => {
        release()
      })
      await waitFor(() => expect(result.current.connections).toHaveLength(2))
    })

    it('sets nothing after unmount', async () => {
      const { store, wrapper, release } = held()
      await store.put(connection())
      const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      const { result, unmount } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      unmount()
      await store.put(connection({ id: 'did:example:other', threadId: 'thread-2' }))
      await act(async () => {
        release()
        await jest.advanceTimersByTimeAsync(HCP_LIST_RECONCILE_WAIT_MS + 1)
      })
      expect(result.current.connections).toHaveLength(1)
      expect(errors).not.toHaveBeenCalled()
      errors.mockRestore()
    })

    it('a late read of an older refresh does not overwrite a newer one', async () => {
      const { store, wrapper, release, releaseAt } = held()
      await store.put(connection())
      const { result } = renderHook(() => useHcpConnections(), { wrapper })
      await waitFor(() => expect(result.current.connections).toHaveLength(1))
      // The first refresh still waits on its reconcile when a second one starts and draws a newer store.
      await store.put(connection({ id: 'did:example:other', threadId: 'thread-2' }))
      await act(async () => {
        void result.current.refresh()
      })
      await waitFor(() => expect(result.current.connections).toHaveLength(2))
      // The store changes again, then the second refresh finishes: it draws three rows.
      await store.put(connection({ id: 'did:example:third', threadId: 'thread-3' }))
      await act(async () => {
        releaseAt(1)
      })
      await waitFor(() => expect(result.current.connections).toHaveLength(3))
      // Any read now answers one row; the older refresh's late redraw must not show it.
      jest.spyOn(store, 'list').mockResolvedValue([connection()])
      await act(async () => {
        releaseAt(0)
      })
      expect(result.current.connections).toHaveLength(3)
      release()
    })
  })

  // C7, C2: the list shows the statuses "Expired" and "Revoked", so it lists those connections, each with its status.
  it('lists an expired and a revoked connection beside a connected one (hcpStatus words each)', async () => {
    const { store, wrapper } = setup()
    const fiveHoursBefore = new Date(NOW - 5 * 3600 * 1000).toISOString()
    // A 4-hour grant approved five hours ago, so it expired an hour ago.
    const expired = connection({
      id: 'did:example:expired',
      grantId: 'urn:uuid:6c1e7f2a-8b3d-4e5f-9a0b-1c2d3e4f5a6b',
      approvedAt: fiveHoursBefore,
      expiresAt: new Date(NOW - 3600 * 1000).toISOString(),
    })
    const revoked = connection({
      id: 'did:example:revoked',
      grantId: 'urn:uuid:7d2f8a3b-9c4e-4f60-8b1c-2d3e4f5a6b7c',
      // Approved two hours ago, revoked a second ago, two hours before it would have expired.
      approvedAt: new Date(NOW - 2 * 3600 * 1000).toISOString(),
      expiresAt: new Date(NOW + 2 * 3600 * 1000).toISOString(),
      revokedAt: new Date(NOW - 1000).toISOString(),
      notice: { state: 'telling' },
    })
    await store.put(connection())
    await store.put(expired)
    await store.put(revoked)
    const { result } = renderHook(() => useHcpConnections(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    const byId = new Map(result.current.connections.map((c) => [c.id, hcpStatus(c, new Date(NOW)).key]))
    expect(byId).toEqual(
      new Map([
        [CLIENT_VID, 'StatusConnectedUntil'],
        ['did:example:expired', 'StatusExpired'],
        ['did:example:revoked', 'StatusRevoked'],
      ])
    )
  })
})

describe('useHcpApproveFlow', () => {
  it('scan, match and approve: the approval in flight first, then the connection', async () => {
    const { store, decide, wrapper } = setup()
    const putInFlight = jest.spyOn(store, 'putInFlight')
    const { result } = renderHook(() => useHcpApproveFlow(), { wrapper })
    expect(result.current.state).toEqual({ state: 'idle' })
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
    })
    expect(result.current.state.state).toBe('numberEntry')
    await act(async () => {
      await result.current.typeNumber(NUMBER)
    })
    expect(result.current.state.state).toBe('approve')
    await act(async () => {
      await result.current.approve()
    })
    expect(result.current.state.state).toBe('approved')
    expect(putInFlight.mock.invocationCallOrder[0]).toBeLessThan(decide.mock.invocationCallOrder[0])
    expect(decide).toHaveBeenCalledWith('consent-1', 'approve', undefined, { skipHook: true })
    // No grantId yet: a §5.1 request names none; the record is the scanned thread's.
    expect(await store.get(CLIENT_VID)).toMatchObject({ threadId: THREAD, name: 'Notes' })
    expect((await store.get(CLIENT_VID))?.grantId).toBeUndefined()
    expect(await store.listInFlight()).toEqual([])
  })

  it('after the approval it tries to learn the grant id: a grant already issued is saved on the record', async () => {
    const { ports, store, wrapper } = setup()
    const issuedAt = new Date(HELD_AT + 5 * 1000).toISOString()
    ports.port.task = async (type, payload) => {
      if (type === HCP_AUDIT_READ && payload.eventType === HCP_GRANT_ISSUED_EVENT)
        return { events: [auditEvent(HCP_GRANT_ISSUED_EVENT, issuedAt, { grantId: GRANT })] }
      return {}
    }
    const { result } = renderHook(() => useHcpApproveFlow(), { wrapper })
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
    })
    await act(async () => {
      await result.current.typeNumber(NUMBER)
    })
    await act(async () => {
      await result.current.approve()
    })
    expect(result.current.state.state).toBe('approved')
    await waitFor(async () => expect((await store.get(CLIENT_VID))?.grantId).toBe(GRANT))
  })

  // B (12-05 run): Done's "Connected until" is the grant's own end as recorded, read from the store after the approval.
  it("recorded: the stored connection after the approval, and again with the grant's own end once it is learnt", async () => {
    const { ports, store, wrapper } = setup()
    const issuedAt = new Date(HELD_AT + 5 * 1000).toISOString()
    const grantEnd = new Date(HELD_AT + 5 * 1000 + 3600 * 1000).toISOString()
    ports.port.task = async (type, payload) => {
      if (type === HCP_AUDIT_READ && payload.eventType === HCP_GRANT_ISSUED_EVENT)
        return {
          events: [auditEvent(HCP_GRANT_ISSUED_EVENT, issuedAt, { grantId: GRANT, data: { expiresAt: grantEnd } })],
        }
      return {}
    }
    const { result } = renderHook(() => useHcpApproveFlow(), { wrapper })
    expect(result.current.recorded).toBeUndefined()
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
    })
    await act(async () => {
      await result.current.typeNumber(NUMBER)
    })
    expect(result.current.recorded).toBeUndefined()
    await act(async () => {
      await result.current.approve()
    })
    await waitFor(() => expect(result.current.recorded?.grantExpiresAt).toBe(grantEnd))
    expect(result.current.recorded).toEqual(await store.get(CLIENT_VID))
    // control: the request's own end is another time, and is not the one given back as the grant's.
    expect(result.current.recorded?.expiresAt).not.toBe(grantEnd)
  })

  // control: no grant learnt yet gives the stored connection with no grant end, so Done shows no time.
  it('control: recorded has no grant end while the grant is not learnt', async () => {
    const { ports, wrapper } = setup()
    ports.port.task = async () => ({ events: [] })
    const { result } = renderHook(() => useHcpApproveFlow(), { wrapper })
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
      await result.current.typeNumber(NUMBER)
      await result.current.approve()
    })
    await waitFor(() => expect(result.current.recorded).toMatchObject({ id: CLIENT_VID, threadId: THREAD }))
    expect(result.current.recorded?.grantExpiresAt).toBeUndefined()
  })

  it('a failed or empty learn right after the approval does not fail it', async () => {
    for (const task of [
      async () => {
        throw new Error('timeout')
      },
      async () => ({ events: [] }),
    ]) {
      const { ports, store, wrapper } = setup()
      ports.port.task = task
      const { result, unmount } = renderHook(() => useHcpApproveFlow(), { wrapper })
      await act(async () => {
        await result.current.start({ name: 'Notes', link: LINK })
      })
      await act(async () => {
        await result.current.typeNumber(NUMBER)
      })
      await act(async () => {
        await result.current.approve()
      })
      expect(result.current.state.state).toBe('approved')
      expect(await store.get(CLIENT_VID)).toMatchObject({ threadId: THREAD })
      expect((await store.get(CLIENT_VID))?.grantId).toBeUndefined()
      unmount()
    }
  })

  it('leaving the screen after the request was found cancels: the request is denied and the flow stops listening', async () => {
    // control: taking 'numberEntry' out of CANCEL_ON_LEAVE (hooks.ts) makes this fail: nothing is denied, and the
    // flow still listens after the screen is gone.
    const { decide, listening, wrapper } = setup()
    const { result, unmount } = renderHook(() => useHcpApproveFlow(), { wrapper })
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
    })
    expect(result.current.state.state).toBe('numberEntry')
    expect(listening()).toBe(1)
    await act(async () => {
      unmount()
    })
    expect(decide).toHaveBeenCalledWith('consent-1', 'deny', HCP_CANCEL_REASON)
    expect(listening()).toBe(0)
  })

  it('leaving while still waiting for the request cancels without a deny (none was found)', async () => {
    const { decide, listening, wrapper } = setup([])
    const { result, unmount } = renderHook(() => useHcpApproveFlow(), { wrapper })
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
    })
    expect(result.current.state.state).toBe('waiting')
    unmount()
    expect(decide).not.toHaveBeenCalled()
    expect(listening()).toBe(0)
  })

  it('leaving after the end sends nothing more', async () => {
    const done = setup()
    const { result, unmount } = renderHook(() => useHcpApproveFlow(), { wrapper: done.wrapper })
    await act(async () => {
      await result.current.start({ name: 'Notes', link: LINK })
      await result.current.typeNumber(NUMBER)
      await result.current.approve()
    })
    expect(result.current.state.state).toBe('approved')
    unmount()
    expect(done.decide.mock.calls).toEqual([['consent-1', 'approve', undefined, { skipHook: true }]])
  })
})

describe('useHcpActions', () => {
  it("revoke sends hcp/grants/revoke for the record's grant, and marks it revoked", async () => {
    const { store, sent, wrapper } = setup()
    await store.put(connection())
    const { result } = renderHook(() => useHcpActions(), { wrapper })
    let outcome: Awaited<ReturnType<typeof result.current.revoke>> | undefined
    await act(async () => {
      outcome = await result.current.revoke(CLIENT_VID)
    })
    expect(outcome).toMatchObject({ ok: true, connection: { revokedAt: new Date(NOW).toISOString() } })
    expect(sent).toEqual([{ type: HCP_GRANTS_REVOKE, payload: { grantId: GRANT } }])
  })

  it('remove takes an ended connection out of the store, sending nothing, and leaves a live one', async () => {
    const { store, sent, wrapper } = setup()
    await store.put(connection())
    const { result } = renderHook(() => useHcpActions(), { wrapper })
    let outcome: Awaited<ReturnType<typeof result.current.remove>> | undefined
    await act(async () => {
      outcome = await result.current.remove(CLIENT_VID)
    })
    expect(outcome).toEqual({ ok: false, code: 'live' })
    await store.update(CLIENT_VID, (c) => ({
      ...c,
      revokedAt: new Date(NOW).toISOString(),
      notice: { state: 'ended' },
    }))
    await act(async () => {
      outcome = await result.current.remove(CLIENT_VID)
    })
    expect(outcome).toMatchObject({ ok: true })
    expect(await store.get(CLIENT_VID)).toBeUndefined()
    expect(sent).toEqual([])
  })

  it('newMemory sends hcp/entries/create, not about the manager DID, then about the subject the VTA answered', async () => {
    const { sent, wrapper } = setup()
    const { result } = renderHook(() => useHcpActions(), { wrapper })
    let outcome: Awaited<ReturnType<typeof result.current.newMemory>> | undefined
    await act(async () => {
      outcome = await result.current.newMemory({ text: 'I prefer mornings', language: 'en', now: new Date(NOW) })
    })
    expect(outcome).toMatchObject({ ok: true, created: { id: 'entry-1', subjectId: VTA_SUBJECT } })
    await act(async () => {
      await result.current.newMemory({ text: 'I prefer evenings', language: 'en', now: new Date(NOW) })
    })
    expect(sent.map((s) => s.type)).toEqual([HCP_ENTRIES_CREATE, HCP_ENTRIES_CREATE])
    expect(JSON.stringify(sent[0].payload)).not.toContain(MANAGER)
    expect(sent[1].payload.subject).toEqual({ id: VTA_SUBJECT })
  })
})

describe('useHcpAnswers', () => {
  const target = { connectionId: CLIENT_VID, name: 'Notes', operatorId: 'did:example:operator' }

  it('a failed read draws no row, and reload reads again', async () => {
    const { ports, wrapper } = setup()
    const read = jest.fn().mockRejectedValueOnce(new Error('store locked')).mockResolvedValue({ state: 'off' })
    const answers = { read, putIntent: jest.fn(), removeIntent: jest.fn(), complete: jest.fn(), locked: jest.fn() }
    const withAnswers = ({ children }: { children: React.ReactNode }) =>
      wrapper({ children: <HcpPortsProvider ports={{ ...ports, answers }}>{children}</HcpPortsProvider> })
    const { result } = renderHook(() => useHcpAnswers(target, 'en'), { wrapper: withAnswers })
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    expect(result.current.view).toBeUndefined()

    act(() => result.current.reload())
    await waitFor(() => expect(result.current.view?.state).toBe('off'))
    expect(read).toHaveBeenCalledTimes(2)
  })
})

describe('useHcpReadNotes', () => {
  const NOTE = { entryId: 'urn:uuid:6a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d', version: 1 }

  it('fetches nothing until asked, then each note once, through the management port, by entryId and version', async () => {
    const s = setup()
    const asked: Record<string, unknown>[] = []
    s.ports.management = hcpManagementPort({
      port: {
        supportedTypes: async () => [HCP_ENTRIES_GET_03],
        task: async (_type, payload) => {
          asked.push(payload)
          return {
            entry: { id: payload.entryId, record: { version: 1, status: 'active' }, content: { value: 'Grade: 10' } },
          }
        },
      },
    })
    const { result, rerender } = renderHook(() => useHcpReadNotes(), { wrapper: s.wrapper })
    rerender({})
    expect(result.current?.states.size).toBe(0)
    expect(asked).toEqual([])
    act(() => result.current?.load([NOTE]))
    await waitFor(() =>
      expect(result.current?.states.get(whatItSawNoteKey(NOTE))).toEqual({
        kind: 'text',
        text: 'Grade: 10',
        changed: false,
      })
    )
    act(() => result.current?.load([NOTE]))
    rerender({})
    expect(asked).toEqual([{ entryId: NOTE.entryId, version: 1 }])
  })

  // control: with no management port in the ports, there are no notes, and no read opens.
  it('control: undefined without a management port', () => {
    const s = setup()
    const { result } = renderHook(() => useHcpReadNotes(), { wrapper: s.wrapper })
    expect(result.current).toBeUndefined()
  })
})
