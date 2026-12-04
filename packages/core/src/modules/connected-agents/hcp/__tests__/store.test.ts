/**
 * The HCP connection record (C2): put, get, list and update over the module's keyed generic records, one record per
 * client VID, apart from the base path's `AgentConnectionStore`; and the record part 2's `onApproved` writes.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { AgentConnectionStore } from '../../store'
import { agentRecord } from '../../testing/fixtures'
import {
  beginHcpApproval,
  hcpApprovalInFlight,
  hcpConnectionFromApproval,
  HcpConnectionStore,
  recordHcpApproval,
} from '../store'
import type { HcpApprovalInFlight, HcpApprovalView, HcpConnection } from '../types'
import { CLIENT_VID, GRANT, GRANT_EXPIRES_AT, OTHER_THREAD, OTHER_VID, THREAD } from './fixtures/hcpApproval'

const SECOND_THREAD = OTHER_THREAD
const OLDER_THREAD = 'urn:uuid:00000000-0000-4000-8000-0000000000a1'
/** What a record keeps of the view's terms (S12, S5): the operator as reported and the persistence. */
const TERMS = { operator: 'Example Labs', persistence: 'temporary' }

function fakeAgent() {
  const genericRecords = memoryGenericRecords()
  return { agent: { genericRecords } as unknown as Agent, genericRecords }
}

const connection = (change: Partial<HcpConnection> = {}): HcpConnection => ({
  id: CLIENT_VID,
  name: 'My notes agent',
  grantId: GRANT,
  threadId: THREAD,
  approvedAt: '2026-11-27T10:01:00.000Z',
  expiresAt: GRANT_EXPIRES_AT,
  ...change,
})

/** The record written for {@link view}: no grantId, since a §5.1 request names none. */
const { grantId: _noGrant, ...approved } = connection()

const view = (change: Partial<HcpApprovalView> = {}): HcpApprovalView => ({
  title: { key: 'ApproveTitle', params: { name: 'My notes agent' } },
  rows: [],
  readable: {
    client: { row: 0, name: 'My notes agent', clientId: CLIENT_VID },
    term: { row: 0, expiresAt: GRANT_EXPIRES_AT },
  },
  warning: { key: 'ApproveOwnTerminal' },
  notSignIn: { key: 'ApproveNotSignIn' },
  approve: { key: 'Approve' },
  clientVid: CLIENT_VID,
  threadId: THREAD,
  expiresAt: GRANT_EXPIRES_AT,
  operator: 'Example Labs',
  persistence: 'temporary',
  ...change,
})

describe('HcpConnectionStore', () => {
  it('puts, gets and lists one record per client VID: a second put replaces the first', async () => {
    const { agent, genericRecords } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    await store.put(connection({ name: 'Renamed' }))
    await store.put(connection({ id: OTHER_VID, name: 'Other' }))
    expect(genericRecords.records).toHaveLength(2)
    expect(genericRecords.records[0].tags).toEqual({
      recordType: 'keyring/hcp-connection',
      kind: 'connection',
      key: CLIENT_VID,
    })
    expect(await store.get(CLIENT_VID)).toEqual(connection({ name: 'Renamed' }))
    expect((await store.list()).map((c) => c.name).sort()).toEqual(['Other', 'Renamed'])
    expect(await store.get('did:key:z6MkNeverThere')).toBeUndefined()
  })

  it('update changes one record under its lock, and two concurrent updates keep both changes', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    await Promise.all([
      store.update(CLIENT_VID, (c) => ({ ...c, revokedAt: '2026-11-27T11:00:00.000Z' })),
      store.update(CLIENT_VID, (c) => ({ ...c, notice: { state: 'telling' } })),
    ])
    expect(await store.get(CLIENT_VID)).toEqual(
      connection({ revokedAt: '2026-11-27T11:00:00.000Z', notice: { state: 'telling' } })
    )
  })

  it('update of an absent record writes nothing and gives undefined; a change of id throws', async () => {
    const { agent, genericRecords } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    expect(await store.update(CLIENT_VID, (c) => ({ ...c, name: 'x' }))).toBeUndefined()
    expect(genericRecords.records).toHaveLength(0)
    await store.put(connection())
    await expect(store.update(CLIENT_VID, (c) => ({ ...c, id: OTHER_VID }))).rejects.toThrow('cannot change')
    expect(await store.get(CLIENT_VID)).toEqual(connection())
  })

  it('an update that returns the record it was given writes nothing', async () => {
    const { agent, genericRecords } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    genericRecords.update.mockClear()
    await store.update(CLIENT_VID, (c) => c)
    expect(genericRecords.update).not.toHaveBeenCalled()
  })

  it("does not list an AgentConnectionStore record, and AgentConnectionStore does not list this store's", async () => {
    const { agent } = fakeAgent()
    const hcp = new HcpConnectionStore(agent)
    const base = new AgentConnectionStore(agent)
    await hcp.put(connection({ id: agentRecord().id }))
    await base.put(agentRecord())
    expect((await hcp.list()).map((c) => c.name)).toEqual(['My notes agent'])
    expect((await base.list()).map((c) => c.name)).toEqual([agentRecord().name])
    expect((await hcp.get(agentRecord().id))?.grantId).toBe(GRANT)
  })

  // control: the same two stores over one record type would see each other's records.
  it('control: a record under the base store type is not an HCP record', async () => {
    const { agent, genericRecords } = fakeAgent()
    await new AgentConnectionStore(agent).put(agentRecord())
    expect(genericRecords.records).toHaveLength(1)
    expect(await new HcpConnectionStore(agent).list()).toEqual([])
  })
})

describe('the record written on approval', () => {
  it('approvedAt is the instant decide resolved, expiresAt the grant term’s, the name the person gave', () => {
    const at = new Date('2026-11-27T10:01:02.345Z')
    expect(hcpConnectionFromApproval(view(), at)).toEqual({
      ...approved,
      ...TERMS,
      approvedAt: '2026-11-27T10:01:02.345Z',
    })
  })

  it('carries a grantId, the operator as reported, the persistence and maxUseSeconds (S12)', () => {
    const at = new Date('2026-11-27T10:01:00.000Z')
    const operator = { id: 'did:web:labs.example', name: 'Example Labs' }
    expect(hcpConnectionFromApproval(view({ grantId: GRANT, maxUseSeconds: 600, operator }), at)).toEqual({
      ...connection(),
      ...TERMS,
      operator,
      maxUseSeconds: 600,
    })
  })

  it('recordHcpApproval puts that record', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await recordHcpApproval(store)(view(), new Date('2026-11-27T10:01:00.000Z'))
    expect(await store.list()).toEqual([{ ...approved, ...TERMS }])
  })
})

describe('the approval in flight', () => {
  const APPROVAL = { id: 'consent-1', expiresAt: '2026-11-27T10:05:00.000Z' }
  const STARTED = new Date('2026-11-27T10:00:30.000Z')
  const inFlight = (): HcpApprovalInFlight => inFlightFor(THREAD)

  it('beginHcpApproval writes it under its own kind, keyed by thread, and lists no connection', async () => {
    const { agent, genericRecords } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await beginHcpApproval(store)(view(), APPROVAL, STARTED)
    expect(hcpApprovalInFlight(view(), APPROVAL, STARTED)).toEqual(inFlight())
    expect(await store.listInFlight()).toEqual([inFlight()])
    expect(await store.getInFlight(THREAD)).toEqual(inFlight())
    expect(genericRecords.records[0].tags).toEqual({
      recordType: 'keyring/hcp-connection',
      kind: 'approving',
      key: THREAD,
    })
    expect(await store.list()).toEqual([])
  })

  it('records a grantId the request named', () => {
    expect(hcpApprovalInFlight(view({ grantId: GRANT }), APPROVAL, STARTED)).toEqual({
      ...inFlight(),
      grantId: GRANT,
    })
  })

  it('leaves an existing connection for the client as it is until the new approval completes', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    const earlier = connection({ threadId: SECOND_THREAD })
    await store.put(earlier)
    await beginHcpApproval(store)(view(), APPROVAL, STARTED)
    expect(await store.get(CLIENT_VID)).toEqual(earlier)
  })

  it('recordHcpApproval makes it the connection and removes it, as one step', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await beginHcpApproval(store)(view(), APPROVAL, STARTED)
    await recordHcpApproval(store)(view(), new Date('2026-11-27T10:01:00.000Z'))
    // The approval's start is kept from the approval in flight: the lower bound of every later lookup (B1).
    expect(await store.list()).toEqual([{ ...approved, ...TERMS, approvalStartedAt: STARTED.toISOString() }])
    expect(await store.listInFlight()).toEqual([])
  })

  // control: completing another thread's grant for the same client does not remove this one.
  it('control: removeInFlight and complete keep an approval in flight for another thread', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.putInFlight(inFlight())
    expect(await store.removeInFlight(CLIENT_VID, SECOND_THREAD)).toBe(false)
    await store.complete(connection({ threadId: SECOND_THREAD }))
    expect(await store.listInFlight()).toEqual([inFlight()])
    expect(await store.removeInFlight(CLIENT_VID, THREAD)).toBe(true)
    expect(await store.listInFlight()).toEqual([])
  })

  it("a second approval for the same client is written beside the first, never over it; each is its thread's", async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    const second = { ...inFlightFor(SECOND_THREAD), approvalId: 'consent-2' }
    await store.putInFlight(inFlight())
    await store.putInFlight(second)
    expect(await store.listInFlight()).toEqual(expect.arrayContaining([inFlight(), second]))
    expect(await store.listInFlight()).toHaveLength(2)
    expect(await store.getInFlight(THREAD)).toEqual(inFlight())
    expect(await store.getInFlight(SECOND_THREAD)).toEqual(second)
    // Removing one, or completing one, leaves the other.
    expect(await store.removeInFlight(OTHER_VID, THREAD)).toBe(false)
    await store.complete(connection({ threadId: SECOND_THREAD }))
    expect(await store.listInFlight()).toEqual([inFlight()])
  })
})

describe('a connection replaced while its grant may be live', () => {
  const NOW = new Date('2026-11-27T12:00:00.000Z')
  const retired = {
    id: CLIENT_VID,
    name: 'My notes agent',
    grantId: GRANT,
    threadId: THREAD,
    expiresAt: GRANT_EXPIRES_AT,
    approvedAt: '2026-11-27T10:01:00.000Z',
    retiredAt: NOW.toISOString(),
  }

  it('complete over a live connection for another thread keeps that grant as retiring, in the same step', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    const newer = connection({ grantId: undefined, threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' })
    await store.complete(newer, NOW)
    expect(await store.get(CLIENT_VID)).toEqual(newer)
    expect(await store.listRetiring()).toEqual([retired])
    expect(await store.removeRetiring(OTHER_VID, THREAD)).toBe(false)
    expect(await store.removeRetiring(CLIENT_VID, THREAD)).toBe(true)
    expect(await store.listRetiring()).toEqual([])
  })

  it('a retired grant whose id was never learnt is kept without one, keyed by its thread', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(approved)
    await store.complete(connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' }), NOW)
    const { grantId: _none, ...withoutId } = retired
    expect(await store.listRetiring()).toEqual([withoutId])
  })

  it('rememberGrant keeps a learnt grant on a retiring grant or an approval in flight that names none', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    const { grantId: _g, ...unlearnt } = connection()
    await store.put(unlearnt)
    await store.complete(connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' }), NOW)
    const learnt = { grantId: GRANT, grantIssuedAt: '2026-11-27T10:01:05.000Z' }
    expect(await store.rememberGrant('retiring', CLIENT_VID, THREAD, learnt)).toBe(true)
    expect((await store.listRetiring())[0]).toMatchObject(learnt)
    // Never over a grant already named, nor another client's record.
    expect(await store.rememberGrant('retiring', CLIENT_VID, THREAD, { ...learnt, grantId: 'x' })).toBe(false)
    expect(await store.rememberGrant('retiring', OTHER_VID, THREAD, learnt)).toBe(false)
    await store.putInFlight(inFlightFor(OLDER_THREAD))
    expect(await store.rememberGrant('approving', CLIENT_VID, OLDER_THREAD, learnt)).toBe(true)
    expect(await store.getInFlight(OLDER_THREAD)).toMatchObject(learnt)
  })

  it('N5: hasThread is true for a thread with a connection, an approval in flight or a retiring grant', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    expect(await store.hasThread(THREAD)).toBe(false)
    await store.putInFlight(inFlightFor(OLDER_THREAD))
    expect(await store.hasThread(OLDER_THREAD)).toBe(true)
    await store.put(connection())
    expect(await store.hasThread(THREAD)).toBe(true)
    await store.complete(connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' }), NOW)
    await store.put(connection({ threadId: SECOND_THREAD }))
    expect(await store.hasThread(THREAD)).toBe(true)
  })

  it('heldFor lists every approval Keyring holds for the client, with its window', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection({ approvalStartedAt: '2026-11-27T10:00:30.000Z' }))
    await store.putInFlight(inFlightFor(OLDER_THREAD))
    await store.putInFlight({ ...inFlightFor(SECOND_THREAD), id: OTHER_VID })
    expect(await store.heldFor(CLIENT_VID)).toEqual([
      { threadId: THREAD, grantId: GRANT, since: '2026-11-27T10:00:30.000Z', decidedBy: '2026-11-27T10:01:00.000Z' },
      { threadId: OLDER_THREAD, since: '2026-11-27T10:00:30.000Z', decidedBy: '2026-11-27T10:05:00.000Z' },
    ])
  })

  it('records written before the §5.1 contract (keyed by grantId, no expiresAt) are ignored, never listed', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    const legacy = { id: CLIENT_VID, name: 'n', grantId: GRANT, threadId: THREAD, retiredAt: '2026-11-27T10:00:00Z' }
    await agent.genericRecords.save({
      content: { ...legacy, approvalId: 'c', approvalExpiresAt: '2026-11-27T10:05:00Z', expiresInSeconds: 3600 },
      tags: { recordType: 'keyring/hcp-connection', kind: 'approving', key: GRANT },
    } as never)
    await agent.genericRecords.save({
      content: legacy,
      tags: { recordType: 'keyring/hcp-connection', kind: 'retiring', key: GRANT },
    } as never)
    expect(await store.listInFlight()).toEqual([])
    expect(await store.listRetiring()).toEqual([])
  })

  it('removeRetiringIfCurrent removes a retiring grant only while the connection names it', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    await store.complete(connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' }), NOW)
    await store.put(connection({ threadId: SECOND_THREAD }))
    expect(await store.removeRetiringIfCurrent(CLIENT_VID, THREAD)).toBe(false)
    await store.put(connection())
    expect(await store.removeRetiringIfCurrent(CLIENT_VID, THREAD)).toBe(true)
    expect(await store.listRetiring()).toEqual([])
  })

  // control: a revoked grant is not live, and completing the same thread again replaces nothing.
  it('control: nothing is retired over a revoked connection, nor by completing the same thread', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection({ revokedAt: '2026-11-27T10:30:00.000Z' }))
    await store.complete(connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' }), NOW)
    await store.complete(connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' }), NOW)
    expect(await store.listRetiring()).toEqual([])
    expect((await store.get(CLIENT_VID))?.threadId).toBe(SECOND_THREAD)
  })

  it('an approval older than the connection does not replace it: its own grant is the one kept as retiring', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    const newer = connection({ threadId: SECOND_THREAD, approvedAt: '2026-11-27T11:00:00.000Z' })
    await store.put(newer)
    await store.putInFlight(inFlightFor(THREAD))
    await store.complete(connection(), NOW)
    expect(await store.get(CLIENT_VID)).toEqual(newer)
    expect((await store.listRetiring()).map((r) => r.threadId)).toEqual([THREAD])
    expect(await store.listInFlight()).toEqual([])
  })
})

function inFlightFor(threadId: string): HcpApprovalInFlight {
  return {
    id: CLIENT_VID,
    name: 'My notes agent',
    threadId,
    approvalId: 'consent-1',
    approvalExpiresAt: '2026-11-27T10:05:00.000Z',
    expiresAt: GRANT_EXPIRES_AT,
    ...TERMS,
    startedAt: '2026-11-27T10:00:30.000Z',
  }
}

describe('addGrant: a second live grant for one client is kept beside the first', () => {
  const NOW = new Date('2026-11-27T11:00:00.000Z')
  const second = (change: Partial<HcpConnection> = {}) =>
    connection({ threadId: SECOND_THREAD, grantId: undefined, approvedAt: '2026-11-27T10:50:00.000Z', ...change })

  it('lists both and revokes neither', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    const written = await store.addGrant(second({ unchecked: true }), NOW)
    expect(written.key).toBe(`${CLIENT_VID}|${SECOND_THREAD}`)
    const listed = await store.list()
    expect(listed.map((c) => c.threadId).sort()).toEqual([THREAD, SECOND_THREAD].sort())
    expect(await store.listRetiring()).toEqual([])
    expect(await store.get(`${CLIENT_VID}|${SECOND_THREAD}`)).toMatchObject({ unchecked: true, id: CLIENT_VID })
  })

  it('removes the approval in flight of its thread', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    await store.putInFlight(
      hcpApprovalInFlight(view({ threadId: SECOND_THREAD }), { id: 'c', expiresAt: GRANT_EXPIRES_AT }, NOW)
    )
    const written = await store.addGrant(second(), NOW)
    expect(await store.getInFlight(SECOND_THREAD)).toBeUndefined()
    expect(written.approvalStartedAt).toBe(NOW.toISOString())
  })

  it('a record kept under its own key is updated by that key', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    const written = await store.addGrant(second(), NOW)
    const handle = written.key as string
    await store.update(handle, (c) => ({ ...c, revokedAt: NOW.toISOString() }))
    expect((await store.get(handle))?.revokedAt).toBe(NOW.toISOString())
    expect((await store.get(CLIENT_VID))?.revokedAt).toBeUndefined()
    await expect(store.update(handle, (c) => ({ ...c, key: undefined }))).rejects.toThrow()
  })

  it('an ended or revoked connection is replaced as complete does', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection({ revokedAt: '2026-11-27T10:30:00.000Z' }))
    const written = await store.addGrant(second(), NOW)
    expect(written.key).toBeUndefined()
    expect((await store.list()).map((c) => c.threadId)).toEqual([SECOND_THREAD])
  })

  it('threadApproved: a connection or a retiring grant names it; an approval in flight alone does not', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.putInFlight(
      hcpApprovalInFlight(view({ threadId: SECOND_THREAD }), { id: 'c', expiresAt: GRANT_EXPIRES_AT }, NOW)
    )
    expect(await store.threadApproved(SECOND_THREAD)).toBe(false)
    expect(await store.hasThread(SECOND_THREAD)).toBe(true)
    await store.put(connection())
    expect(await store.threadApproved(THREAD)).toBe(true)
  })
})

describe('removeEnded: a connection is removed once it has ended', () => {
  const BEFORE_END = new Date('2026-11-27T12:00:00.000Z')
  const AFTER_END = new Date('2026-11-27T15:00:00.000Z')
  const revoked = (notice?: HcpConnection['notice']) =>
    connection({ revokedAt: '2026-11-27T11:00:00.000Z', ...(notice ? { notice } : {}) })

  it('a live connection is not removed', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    expect(await store.removeEnded(CLIENT_VID, BEFORE_END)).toEqual({ ok: false, code: 'live' })
    expect(await store.removeEnded(CLIENT_VID, BEFORE_END, { discardNotice: true })).toEqual({
      ok: false,
      code: 'live',
    })
    expect(await store.get(CLIENT_VID)).toBeDefined()
  })

  it('a connected row is never removed, even in its last minute; a minute past its end it is', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    const end = Date.parse(connection().expiresAt)
    const lastMinute = new Date(end - 60 * 1000)
    expect(await store.removeEnded(CLIENT_VID, lastMinute, { discardNotice: true })).toEqual({
      ok: false,
      code: 'live',
    })
    expect(await store.get(CLIENT_VID)).toBeDefined()
    const pastEnd = new Date(end + 60 * 1000)
    expect(await store.removeEnded(CLIENT_VID, pastEnd)).toMatchObject({ ok: true })
    expect(await store.get(CLIENT_VID)).toBeUndefined()
  })

  it('a revoked row is removed once its notice settled, even before its end', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection({ revokedAt: '2026-11-27T11:00:00.000Z', notice: { state: 'nothingDisclosed' } }))
    expect(await store.removeEnded(CLIENT_VID, BEFORE_END)).toMatchObject({ ok: true })
    expect(await store.get(CLIENT_VID)).toBeUndefined()
  })

  it('a connection kept connected is not removed, whatever the clock says', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection({ persistence: 'persistent' }))
    expect(await store.removeEnded(CLIENT_VID, AFTER_END)).toEqual({ ok: false, code: 'live' })
  })

  it('an expired connection is removed, and nothing else is', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    await store.put(connection({ id: OTHER_VID, threadId: SECOND_THREAD }))
    const result = await store.removeEnded(CLIENT_VID, AFTER_END)
    expect(result).toMatchObject({ ok: true, removed: { id: CLIENT_VID } })
    expect(await store.get(CLIENT_VID)).toBeUndefined()
    expect((await store.list()).map((c) => c.id)).toEqual([OTHER_VID])
  })

  it('a revoked connection whose notice settled is removed', async () => {
    for (const notice of [
      { state: 'told', at: '2026-11-27T11:05:00.000Z' },
      { state: 'notTold', usableUntil: '2026-11-27T12:00:00.000Z' },
      { state: 'nothingDisclosed' },
      { state: 'ended' },
      { state: 'disconnected' },
    ] as const) {
      const { agent } = fakeAgent()
      const store = new HcpConnectionStore(agent)
      await store.put(revoked(notice))
      expect(await store.removeEnded(CLIENT_VID, BEFORE_END)).toMatchObject({ ok: true })
      expect(await store.get(CLIENT_VID)).toBeUndefined()
    }
  })

  it('a revoked connection whose notice is still being sent is kept, with its record, until the person confirms', async () => {
    for (const notice of [undefined, { state: 'telling' } as const]) {
      const { agent } = fakeAgent()
      const store = new HcpConnectionStore(agent)
      const record = revoked(notice)
      await store.put(record)
      expect(await store.removeEnded(CLIENT_VID, BEFORE_END)).toEqual({ ok: false, code: 'noticePending' })
      expect(await store.get(CLIENT_VID)).toEqual(record)
      expect(await store.removeEnded(CLIENT_VID, BEFORE_END, { discardNotice: true })).toMatchObject({ ok: true })
      expect(await store.get(CLIENT_VID)).toBeUndefined()
    }
  })

  it('no connection under the handle answers missing', async () => {
    const { agent } = fakeAgent()
    expect(await new HcpConnectionStore(agent).removeEnded(CLIENT_VID, AFTER_END)).toEqual({
      ok: false,
      code: 'missing',
    })
  })

  it('a connection kept under its own key is removed by that key, and the first grant stays', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection())
    const kept = await store.addGrant(
      connection({ threadId: SECOND_THREAD, grantId: undefined, approvedAt: '2026-11-27T10:50:00.000Z' }),
      new Date('2026-11-27T11:00:00.000Z')
    )
    await store.update(kept.key as string, (c) => ({
      ...c,
      revokedAt: '2026-11-27T11:30:00.000Z',
      notice: { state: 'nothingDisclosed' },
    }))
    expect(await store.removeEnded(kept.key as string, BEFORE_END)).toMatchObject({ ok: true })
    expect((await store.list()).map((c) => c.threadId)).toEqual([THREAD])
  })

  it('the client’s retiring grants and approvals in flight are left for the reconcile', async () => {
    const { agent } = fakeAgent()
    const store = new HcpConnectionStore(agent)
    await store.put(connection({ threadId: OLDER_THREAD, approvedAt: '2026-11-27T09:00:00.000Z' }))
    await store.complete(connection(), new Date('2026-11-27T10:30:00.000Z'))
    expect((await store.listRetiring()).map((r) => r.threadId)).toEqual([OLDER_THREAD])
    await store.update(CLIENT_VID, (c) => ({ ...c, revokedAt: '2026-11-27T11:00:00.000Z', notice: { state: 'ended' } }))
    expect(await store.removeEnded(CLIENT_VID, BEFORE_END)).toMatchObject({ ok: true })
    expect((await store.listRetiring()).map((r) => r.threadId)).toEqual([OLDER_THREAD])
  })
})
