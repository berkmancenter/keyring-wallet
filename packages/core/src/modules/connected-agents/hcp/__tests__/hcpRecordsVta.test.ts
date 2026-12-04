/**
 * HCP records remember the VTA they were made through; the store takes one lock for all of a client's records; a
 * removed connection stays removed; and a connection's end is read from the VTA's grant list where it answers.
 */
import type { Agent } from '@credo-ts/core'
import { act, renderHook } from '@testing-library/react-native'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { hcpGrantStatusFromVta, removeHcpConnection } from '../grantEnd'
import { setHcpEnabled } from '../hcpFlag'
import { reconcileHcpApprovals, type HcpReconcileDeps } from '../reconcile'
import { pollHcpNotice, revokeHcpGrant, useHcpNotice } from '../revoke'
import { HcpConnectionStore } from '../store'
import type { HcpApprovalInFlight, HcpConnection, HcpRetiringGrant } from '../types'
import type { HcpVtaPort } from '../vtaPort'
import { CLIENT_VID, GRANT, HELD_AT, hcpApproval, OTHER_THREAD, THREAD } from './fixtures/hcpApproval'

const VTA_A = 'did:web:vta-a.example'
const VTA_B = 'did:web:vta-b.example'
const MINUTE = 60 * 1000
const iso = (ms: number) => new Date(ms).toISOString()
const NOW = HELD_AT + 10 * MINUTE
const FAR = iso(HELD_AT + 24 * 60 * MINUTE)
const PAST = iso(HELD_AT + MINUTE)

const fakeAgent = () => ({ genericRecords: memoryGenericRecords() }) as unknown as Agent

const connection = (change: Partial<HcpConnection> = {}): HcpConnection => ({
  id: CLIENT_VID,
  name: 'My notes agent',
  grantId: GRANT,
  threadId: THREAD,
  approvedAt: iso(HELD_AT),
  expiresAt: FAR,
  ...change,
})

const flight = (change: Partial<HcpApprovalInFlight> = {}): HcpApprovalInFlight => ({
  id: CLIENT_VID,
  name: 'My notes agent',
  grantId: GRANT,
  threadId: THREAD,
  approvalId: 'consent-1',
  approvalExpiresAt: iso(HELD_AT + 5 * MINUTE),
  expiresAt: PAST,
  startedAt: iso(HELD_AT),
  ...change,
})

beforeEach(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
})
afterEach(() => setHcpEnabled(false))

describe('records remember the VTA they were made through', () => {
  it('a store with a VTA writes it on an approval in flight, a connection, a second grant and a retired grant', async () => {
    const store = new HcpConnectionStore(fakeAgent(), VTA_A)
    await store.putInFlight(flight())
    expect((await store.getInFlight(THREAD))?.vtaDid).toBe(VTA_A)
    await store.complete(connection())
    expect((await store.get(CLIENT_VID))?.vtaDid).toBe(VTA_A)
    expect(await store.getInFlight(THREAD)).toBeUndefined()
    // A newer connection for the client retires the older grant, which keeps the VTA.
    await store.complete(connection({ threadId: OTHER_THREAD, grantId: undefined, approvedAt: iso(HELD_AT + MINUTE) }))
    expect((await store.listRetiring())[0]?.vtaDid).toBe(VTA_A)
    const second = await store.addGrant(
      connection({ threadId: 'urn:uuid:aaaaaaaa-0000-4000-8000-000000000001' }),
      new Date(NOW)
    )
    expect(second.vtaDid).toBe(VTA_A)
  })

  it('a record that names its own VTA keeps it; a store with no VTA writes none', async () => {
    const withVta = new HcpConnectionStore(fakeAgent(), VTA_A)
    await withVta.complete(connection({ vtaDid: VTA_B }))
    expect((await withVta.get(CLIENT_VID))?.vtaDid).toBe(VTA_B)
    const plain = new HcpConnectionStore(fakeAgent())
    await plain.complete(connection())
    expect((await plain.get(CLIENT_VID))?.vtaDid).toBeUndefined()
  })

  it('a record written before the field existed reads, updates and keeps no VTA', async () => {
    const store = new HcpConnectionStore(fakeAgent(), VTA_A)
    await store.put(connection())
    await store.update(CLIENT_VID, (c) => ({ ...c, name: 'Renamed' }))
    expect(await store.get(CLIENT_VID)).toEqual(connection({ name: 'Renamed' }))
  })
})

describe('the reconcile and a revoke ask nothing about a record of another VTA', () => {
  const setup = async (vta: string | undefined, session: string | undefined) => {
    const store = new HcpConnectionStore(fakeAgent())
    await store.putInFlight(flight(vta ? { vtaDid: vta } : {}))
    const retiring: HcpRetiringGrant = {
      id: CLIENT_VID,
      ...(vta ? { vtaDid: vta } : {}),
      name: 'Old',
      grantId: 'urn:uuid:11111111-1111-4111-8111-111111111111',
      threadId: OTHER_THREAD,
      expiresAt: FAR,
      retiredAt: iso(HELD_AT),
    }
    await store.complete(
      connection({ threadId: 'urn:uuid:bbbbbbbb-0000-4000-8000-000000000002', approvedAt: iso(HELD_AT - MINUTE) })
    )
    // A retiring record straight into the store's own record type, as `complete` writes one.
    await (store as unknown as { retire(c: HcpRetiringGrant, at: Date): Promise<void> }).retire(retiring, new Date(NOW))
    const task = jest.fn(async () => ({ events: [] }))
    const deps: HcpReconcileDeps = {
      store,
      source: { list: () => [hcpApproval({ id: 'consent-1', status: 'denied' })] },
      port: { task } as unknown as HcpVtaPort,
      clock: () => new Date(NOW),
      ...(session ? { vtaDid: session } : {}),
    }
    return { deps, store, task }
  }

  it('leaves an approval in flight and a retiring grant of another VTA as they are and sends nothing', async () => {
    const { deps, store, task } = await setup(VTA_A, VTA_B)
    const out = await reconcileHcpApprovals(deps)
    expect(out.map((o) => o.outcome)).toEqual(['otherVta', 'otherVta'])
    expect(task).not.toHaveBeenCalled()
    expect(await store.getInFlight(THREAD)).toBeDefined()
    expect(await store.listRetiring()).toHaveLength(1)
  })

  it.each([
    ['the same VTA', VTA_A, VTA_A],
    ['no VTA on the record', undefined, VTA_B],
    ['no VTA in the session', VTA_A, undefined],
  ])('reconciles as before with %s', async (_n, vta, session) => {
    const { deps, task } = await setup(vta, session)
    const out = await reconcileHcpApprovals(deps)
    expect(out.every((o) => o.outcome !== 'otherVta')).toBe(true)
    expect(task).toHaveBeenCalled()
  })

  it('revoke of a connection of another VTA sends nothing and changes nothing; a poll leaves it as it is', async () => {
    const store = new HcpConnectionStore(fakeAgent())
    await store.put(connection({ vtaDid: VTA_A }))
    const task = jest.fn()
    const deps = { port: { task } as unknown as HcpVtaPort, store, clock: () => new Date(NOW), vtaDid: VTA_B }
    expect(await revokeHcpGrant(deps, CLIENT_VID)).toEqual({ ok: false, otherVta: true })
    await store.put(connection({ vtaDid: VTA_A, revokedAt: iso(HELD_AT), notice: { state: 'telling' } }))
    const polled = await pollHcpNotice(deps, CLIENT_VID)
    expect(polled.connection?.notice).toEqual({ state: 'telling' })
    expect(task).not.toHaveBeenCalled()
    // The same connection with the session of its own VTA is asked about.
    task.mockRejectedValue(new Error('down'))
    await pollHcpNotice({ ...deps, vtaDid: VTA_A }, CLIENT_VID)
    expect(task).toHaveBeenCalled()
  })

  it("the mounted notice poll leaves a revoked grant of another VTA as it is, and polls one of the session's VTA", async () => {
    jest.useFakeTimers({ now: NOW })
    try {
      const store = new HcpConnectionStore(fakeAgent())
      await store.put(connection({ vtaDid: VTA_A, revokedAt: iso(NOW), notice: { state: 'telling' } }))
      const task = jest.fn().mockRejectedValue(new Error('down'))
      const mount = (vtaDid: string) =>
        renderHook(() =>
          useHcpNotice(
            { port: { task } as unknown as HcpVtaPort, store, clock: () => new Date(), scope: `s-${vtaDid}`, vtaDid },
            CLIENT_VID
          )
        )
      const other = mount(VTA_B)
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30 * 1000)
      })
      expect(task).not.toHaveBeenCalled()
      expect(other.result.current?.notice).toEqual({ state: 'telling' })
      other.unmount()
      const own = mount(VTA_A)
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30 * 1000)
      })
      expect(task).toHaveBeenCalled()
      own.unmount()
    } finally {
      jest.useRealTimers()
    }
  })

  it("the mounted notice poll leaves no timer for another VTA's grant revoked over 25 hours ago", async () => {
    jest.useFakeTimers({ now: NOW + 26 * 60 * MINUTE })
    try {
      const store = new HcpConnectionStore(fakeAgent())
      await store.put(connection({ vtaDid: VTA_A, revokedAt: iso(NOW), notice: { state: 'telling' } }))
      const task = jest.fn()
      const { unmount } = renderHook(() =>
        useHcpNotice(
          { port: { task } as unknown as HcpVtaPort, store, clock: () => new Date(), scope: 'late', vtaDid: VTA_B },
          CLIENT_VID
        )
      )
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000)
      })
      expect(task).not.toHaveBeenCalled()
      expect(jest.getTimerCount()).toBe(0)
      unmount()
    } finally {
      jest.useRealTimers()
    }
  })
})

describe("one lock covers all of a client's records", () => {
  it("a concurrent save of a second grant's record does not overwrite another change to it", async () => {
    const store = new HcpConnectionStore(fakeAgent())
    const second = connection({ key: `${CLIENT_VID}|${OTHER_THREAD}`, threadId: OTHER_THREAD, grantId: undefined })
    await store.put(connection())
    await store.put(second)
    const handle = `${CLIENT_VID}|${OTHER_THREAD}`
    // addGrant for the same client holds the client's lock while it writes a third record; an update of the second
    // record and a whole-record save of it queue behind it in order, and the later write is the later change.
    const order: string[] = []
    await Promise.all([
      store.update(handle, (c) => {
        order.push('update')
        return { ...c, revokedAt: iso(NOW), notice: { state: 'telling' } }
      }),
      store.addGrant(connection({ threadId: 'urn:uuid:cccccccc-0000-4000-8000-000000000003' }), new Date(NOW)),
      store.update(handle, (c) => {
        order.push('update2')
        return { ...c, name: 'Renamed' }
      }),
    ])
    expect(order).toEqual(['update', 'update2'])
    expect(await store.get(handle)).toEqual({
      ...second,
      revokedAt: iso(NOW),
      notice: { state: 'telling' },
      name: 'Renamed',
    })
    expect(await store.list()).toHaveLength(3)
  })

  it("a save of a second grant and an update of the client's first record run one after the other", async () => {
    const store = new HcpConnectionStore(fakeAgent())
    const handle = `${CLIENT_VID}|${OTHER_THREAD}`
    const second = connection({ key: handle, threadId: OTHER_THREAD })
    await store.put(second)
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    // A piece of work holding the client's lock is held open: a save of the client's other record and an update of
    // the second grant's record must both wait for it.
    const slow = (store as unknown as { locked<T>(id: string, w: () => Promise<T>): Promise<T> }).locked(
      CLIENT_VID,
      async () => {
        log.push('lock-start')
        await gate
        log.push('lock-end')
      }
    )
    const save = store.put(connection({ name: 'Saved' })).then(() => log.push('saved'))
    const update = store.update(handle, (c) => ({ ...c, name: 'Updated' })).then(() => log.push('updated'))
    await new Promise((r) => setTimeout(r, 20))
    expect(log).not.toContain('saved')
    expect(log).not.toContain('updated')
    release()
    await Promise.all([slow, save, update])
    expect(log.indexOf('lock-end')).toBeLessThan(log.indexOf('saved'))
    expect(log.indexOf('lock-end')).toBeLessThan(log.indexOf('updated'))
  })
})

describe('a removed connection stays removed', () => {
  it('an approval in flight for its thread left behind goes with it, and the reconcile does not bring it back', async () => {
    const store = new HcpConnectionStore(fakeAgent())
    await store.put(connection({ revokedAt: iso(HELD_AT), notice: { state: 'told', at: iso(HELD_AT) } }))
    await store.putInFlight(flight())
    const removed = await store.removeEnded(CLIENT_VID, new Date(NOW))
    expect(removed.ok).toBe(true)
    expect(await store.getInFlight(THREAD)).toBeUndefined()
    const task = jest.fn(async () => ({ events: [] }))
    const deps: HcpReconcileDeps = {
      store,
      source: { list: () => [hcpApproval({ id: 'consent-1', status: 'approved' })] },
      port: { task } as unknown as HcpVtaPort,
      clock: () => new Date(NOW),
    }
    expect(await reconcileHcpApprovals(deps)).toEqual([])
    expect(await store.get(CLIENT_VID)).toBeUndefined()
  })

  it('removing a connection leaves an approval in flight for another thread', async () => {
    const store = new HcpConnectionStore(fakeAgent())
    await store.put(connection({ revokedAt: iso(HELD_AT), notice: { state: 'told', at: iso(HELD_AT) } }))
    await store.putInFlight(flight({ threadId: OTHER_THREAD }))
    await store.removeEnded(CLIENT_VID, new Date(NOW))
    expect(await store.getInFlight(OTHER_THREAD)).toBeDefined()
  })
})

/**
 * A VTA's grant list as the spec has it (HCP 9.4.6): only the active grants unless a status is asked for. `filter`
 * false is a VTA that does not take the argument (it answers the active ones whatever is asked); `unreachable` fails.
 */
const fakeGrantList = (
  all: Array<{ grantId: string; status: string }>,
  { filter = true, unreachable = false } = {}
) => {
  const calls: Array<Record<string, unknown>> = []
  const listGrants = jest.fn(async (options: { status?: string; cursor?: string; limit?: number } = {}) => {
    calls.push(options)
    if (unreachable) return { ok: false as const, kind: 'unreachable' as const }
    const asked = filter ? (options.status ?? 'active') : 'active'
    return { ok: true as const, value: { grants: all.filter((g) => g.status === asked) } }
  })
  return { listGrants, calls }
}

describe('the end of a connection is read from the VTA where it answers', () => {
  const grants = (status: string, extra: Record<string, unknown> = {}) => ({
    listGrants: jest.fn(async () => ({
      ok: true as const,
      value: { grants: [{ grantId: GRANT, status }], ...extra },
    })),
  })

  it('a grant the VTA lists as active is not removed although the phone clock is past its end', async () => {
    const store = new HcpConnectionStore(fakeAgent())
    await store.put(connection({ expiresAt: PAST }))
    const deps = { store, management: grants('active'), clock: () => new Date(NOW) }
    expect(await removeHcpConnection(deps, CLIENT_VID)).toEqual({ ok: false, code: 'live' })
    expect(await store.get(CLIENT_VID)).toBeDefined()
  })

  it('a grant the VTA lists as expired or revoked is removed although the phone clock reads it as running', async () => {
    for (const status of ['expired', 'revoked']) {
      const store = new HcpConnectionStore(fakeAgent())
      await store.put(connection())
      const deps = { store, management: grants(status), clock: () => new Date(NOW) }
      expect((await removeHcpConnection(deps, CLIENT_VID)).ok).toBe(true)
      expect(await store.get(CLIENT_VID)).toBeUndefined()
    }
  })

  it.each([
    ['no management port', undefined],
    ['a failed answer', { listGrants: jest.fn(async () => ({ ok: false as const, kind: 'unreachable' })) }],
    ['a grant that is not listed', { listGrants: jest.fn(async () => ({ ok: true as const, value: { grants: [] } })) }],
  ])('with %s the phone clock decides', async (_n, management) => {
    const ended = new HcpConnectionStore(fakeAgent())
    await ended.put(connection({ expiresAt: PAST }))
    const mgmt = management as never
    expect(
      (await removeHcpConnection({ store: ended, management: mgmt, clock: () => new Date(NOW) }, CLIENT_VID)).ok
    ).toBe(true)
    const live = new HcpConnectionStore(fakeAgent())
    await live.put(connection())
    expect(
      await removeHcpConnection({ store: live, management: mgmt, clock: () => new Date(NOW) }, CLIENT_VID)
    ).toEqual({
      ok: false,
      code: 'live',
    })
  })

  it('a connection of another VTA that is not revoked is not removed or asked about; a revoked one is removed', async () => {
    const store = new HcpConnectionStore(fakeAgent())
    await store.put(connection({ vtaDid: VTA_A, expiresAt: PAST }))
    const management = grants('expired')
    const deps = { store, management, clock: () => new Date(NOW), vtaDid: VTA_B }
    expect(await removeHcpConnection(deps, CLIENT_VID)).toEqual({ ok: false, code: 'otherVta' })
    expect(management.listGrants).not.toHaveBeenCalled()
    await store.update(CLIENT_VID, (c) => ({
      ...c,
      revokedAt: iso(HELD_AT),
      notice: { state: 'told', at: iso(HELD_AT) },
    }))
    expect((await removeHcpConnection(deps, CLIENT_VID)).ok).toBe(true)
    expect(management.listGrants).not.toHaveBeenCalled()
  })

  it('reads on to the next page of the grant list, and gives no answer after the last', async () => {
    const listGrants = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, value: { grants: [{ grantId: 'x', status: 'active' }], nextCursor: 'c2' } })
      .mockResolvedValueOnce({ ok: true, value: { grants: [{ grantId: GRANT, status: 'expired' }] } })
    expect(await hcpGrantStatusFromVta({ listGrants }, GRANT)).toBe('expired')
    expect(listGrants).toHaveBeenLastCalledWith({ limit: 1000, cursor: 'c2' })
    expect(
      await hcpGrantStatusFromVta(
        { listGrants: jest.fn(async () => ({ ok: true, value: { grants: [] } })) } as never,
        GRANT
      )
    ).toBeUndefined()
    expect(await hcpGrantStatusFromVta({ listGrants }, undefined)).toBeUndefined()
  })
})

describe('the grants lookup also asks for ended grants', () => {
  it.each(['revoked', 'expired'] as const)(
    'a grant the VTA lists only as %s is found when the active list does not hold it',
    async (status) => {
      const vta = fakeGrantList([
        { grantId: 'other', status: 'active' },
        { grantId: GRANT, status },
      ])
      expect(await hcpGrantStatusFromVta(vta, GRANT)).toBe(status)
      expect(vta.calls[0]).toEqual({ limit: 1000 })
      expect(vta.calls.some((c) => c.status === status)).toBe(true)
    }
  )

  it('an active grant is found with one call', async () => {
    const vta = fakeGrantList([{ grantId: GRANT, status: 'active' }])
    expect(await hcpGrantStatusFromVta(vta, GRANT)).toBe('active')
    expect(vta.listGrants).toHaveBeenCalledTimes(1)
  })

  it('a grant listed nowhere is no answer', async () => {
    const vta = fakeGrantList([{ grantId: 'other', status: 'revoked' }])
    expect(await hcpGrantStatusFromVta(vta, GRANT)).toBeUndefined()
  })

  it('Remove: a grant the VTA lists as revoked is removed although the phone clock reads it as running', async () => {
    for (const status of ['revoked', 'expired']) {
      const store = new HcpConnectionStore(fakeAgent())
      await store.put(connection())
      const deps = { store, management: fakeGrantList([{ grantId: GRANT, status }]), clock: () => new Date(NOW) }
      expect((await removeHcpConnection(deps, CLIENT_VID)).ok).toBe(true)
      expect(await store.get(CLIENT_VID)).toBeUndefined()
    }
  })

  it('a VTA that does not take the filter leaves the phone clock to decide', async () => {
    const all = [{ grantId: GRANT, status: 'revoked' }]
    expect(await hcpGrantStatusFromVta(fakeGrantList(all, { filter: false }), GRANT)).toBeUndefined()
    const ended = new HcpConnectionStore(fakeAgent())
    await ended.put(connection({ expiresAt: PAST }))
    const deps = (store: HcpConnectionStore) => ({
      store,
      management: fakeGrantList(all, { filter: false }),
      clock: () => new Date(NOW),
    })
    expect((await removeHcpConnection(deps(ended), CLIENT_VID)).ok).toBe(true)
    const live = new HcpConnectionStore(fakeAgent())
    await live.put(connection())
    expect(await removeHcpConnection(deps(live), CLIENT_VID)).toEqual({ ok: false, code: 'live' })
  })

  it('an unreachable VTA leaves the phone clock to decide', async () => {
    const vta = fakeGrantList([{ grantId: GRANT, status: 'revoked' }], { unreachable: true })
    expect(await hcpGrantStatusFromVta(vta, GRANT)).toBeUndefined()
    expect(vta.listGrants).toHaveBeenCalledTimes(1)
    const live = new HcpConnectionStore(fakeAgent())
    await live.put(connection())
    expect(await removeHcpConnection({ store: live, management: vta, clock: () => new Date(NOW) }, CLIENT_VID)).toEqual(
      { ok: false, code: 'live' }
    )
  })
})
