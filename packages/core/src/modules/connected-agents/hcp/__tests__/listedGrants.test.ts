/**
 * Rows for the live grants the phone has no record of, read from the VTA's grant list (`../listedGrants.ts`): one
 * unchecked, listed record per active grant whose client has no record here; every page read before anything is
 * written; nothing written on a failure or a cut list; nothing ever removed. Each case has a control.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { putKeyed } from '../../../trust-tasks/module/keyedRecords'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { hcpText } from '../copy'
import { setHcpEnabled } from '../hcpFlag'
import {
  adoptListedHcpGrants,
  HCP_LISTED_MAX_PAGES,
  HCP_LISTED_PAGE_LIMIT,
  HCP_LISTED_NO_END,
  HCP_LISTED_THREAD_PREFIX,
  hcpConnectionFromListedGrant,
  type HcpListedDeps,
} from '../listedGrants'
import type {
  HcpGrantList,
  HcpGrantListOptions,
  HcpGrantSummary,
  HcpManagementResult,
} from '../memories/managementPort'
import { reconcileHcpApprovals } from '../reconcile'
import { revokeHcpGrant } from '../revoke'
import { hcpStatusKept } from '../status'
import { HCP_CONNECTION_RECORD_TYPE, HCP_RETIRING_KIND, HcpConnectionStore } from '../store'
import { HCP_GRANTS_REVOKE, type HcpConnection } from '../types'
import type { HcpVtaPort } from '../vtaPort'
import { CLIENT_VID, GRANT, OTHER_VID, THREAD } from './fixtures/hcpApproval'

const VTA = 'did:webvh:QmVta:vta.example'
const OTHER_VTA = 'did:webvh:QmOther:other.example'
const NOW = Date.parse('2026-12-04T10:00:00.000Z')
const ISSUED = '2026-12-04T09:00:00.000Z'
const ENDS = '2026-12-04T13:00:00.000Z'
const GRANT_2 = 'urn:uuid:5a1d2c3b-4e5f-4a60-8b7c-9d0e1f2a3b4c'
const GRANT_3 = 'urn:uuid:6b2e3d4c-5f60-4b71-9c8d-0e1f2a3b4c5d'

const grant = (change: Partial<HcpGrantSummary> = {}): HcpGrantSummary => ({
  grantId: GRANT,
  status: 'active',
  issuedAt: ISSUED,
  expiresAt: ENDS,
  clientId: CLIENT_VID,
  clientName: 'Notes agent',
  ...change,
})

const page = (grants: HcpGrantSummary[], nextCursor?: string): HcpManagementResult<HcpGrantList> => ({
  ok: true,
  value: { grants, ...(nextCursor ? { nextCursor } : {}) },
})

/** A grant list that answers `pages` in turn (the last one again once they run out), recording what it was asked. */
function fakeManagement(...pages: HcpManagementResult<HcpGrantList>[]) {
  const asked: HcpGrantListOptions[] = []
  const listGrants = jest.fn(async (options: HcpGrantListOptions = {}) => {
    asked.push(options)
    return pages[Math.min(asked.length - 1, pages.length - 1)]
  })
  return { listGrants, asked }
}

/** The agent each test's store was built over, for writing a record the way the store itself would. */
const agents = new WeakMap<HcpConnectionStore, Agent>()
const agentOf = (store: HcpConnectionStore) => agents.get(store) as Agent

function setup() {
  const genericRecords = memoryGenericRecords()
  const agent = { genericRecords } as unknown as Agent
  const store = new HcpConnectionStore(agent, VTA)
  agents.set(store, agent)
  /** Everything stored, as JSON: equal before and after means nothing was written, changed or removed. */
  const snapshot = () => JSON.stringify(genericRecords.records)
  return { agent, genericRecords, store, snapshot }
}

const deps = (
  store: HcpConnectionStore,
  management: HcpListedDeps['management'],
  change: Partial<HcpListedDeps> = {}
): HcpListedDeps => ({ management, store, clock: () => new Date(NOW), vtaDid: VTA, ...change })

/** A connection this phone already holds for a client. */
const held = (change: Partial<HcpConnection> = {}): HcpConnection => ({
  id: CLIENT_VID,
  name: 'My notes agent',
  grantId: 'urn:uuid:00000000-0000-4000-8000-0000000000aa',
  threadId: THREAD,
  approvedAt: ISSUED,
  expiresAt: ENDS,
  vtaDid: VTA,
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

describe('adoptListedHcpGrants', () => {
  // (a)
  it('keeps one unchecked, listed row for an active grant whose client has no record, with the grant’s own times', async () => {
    const { store } = setup()
    const management = fakeManagement(page([grant({ requestThreadId: THREAD })]))
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 1 })
    expect(await store.list()).toEqual([
      {
        id: CLIENT_VID,
        vtaDid: VTA,
        unchecked: true,
        listed: true,
        name: 'Notes agent',
        grantId: GRANT,
        grantIssuedAt: ISSUED,
        grantExpiresAt: ENDS,
        threadId: THREAD,
        approvalStartedAt: ISSUED,
        approvedAt: ISSUED,
        expiresAt: ENDS,
      },
    ])
    // Asked for the active grants, the task's largest page, from the first page.
    expect(management.asked).toEqual([{ status: 'active', limit: HCP_LISTED_PAGE_LIMIT }])
  })

  // (a) control
  it('control: a client that already has a connection here gets nothing more, and the record is unchanged', async () => {
    const { store, snapshot } = setup()
    await store.put(held())
    const before = snapshot()
    expect(await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))).toEqual({ ok: true, added: 0 })
    expect(snapshot()).toBe(before)
  })

  // (b)
  it.each([
    [
      'only an approval in flight',
      (s: HcpConnectionStore) =>
        s.putInFlight({
          id: CLIENT_VID,
          name: 'n',
          threadId: THREAD,
          approvalId: 'approval-1',
          approvalExpiresAt: ENDS,
          expiresAt: ENDS,
          startedAt: ISSUED,
        }),
    ],
    [
      'only a retiring grant (left when a newer connection replaced it)',
      // Written as the store writes one (`retire`), with no connection beside it.
      (s: HcpConnectionStore) =>
        putKeyed(agentOf(s), HCP_CONNECTION_RECORD_TYPE, HCP_RETIRING_KIND, THREAD, {
          id: CLIENT_VID,
          name: 'n',
          threadId: THREAD,
          expiresAt: ENDS,
          approvedAt: ISSUED,
          retiredAt: ISSUED,
        }),
    ],
    ['only a record made through another VTA', (s: HcpConnectionStore) => s.put(held({ vtaDid: OTHER_VTA }))],
    [
      'only a second grant’s connection, under its own key',
      (s: HcpConnectionStore) => s.put(held({ key: `${CLIENT_VID}|${THREAD}` })),
    ],
  ])('a client with %s gets no listed row', async (_case, arrange) => {
    const { store, snapshot } = setup()
    await arrange(store)
    const before = snapshot()
    expect(await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))).toEqual({ ok: true, added: 0 })
    expect(snapshot()).toBe(before)
  })

  // (b) control
  it('control: a record of ANOTHER client does not stop this client’s row', async () => {
    const { store } = setup()
    await store.put(held({ id: OTHER_VID }))
    expect(await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))).toEqual({ ok: true, added: 1 })
    expect((await store.get(CLIENT_VID))?.listed).toBe(true)
  })

  // (c)
  it('skips revoked and expired rows the VTA sent although only active ones were asked for', async () => {
    const { store, snapshot } = setup()
    const before = snapshot()
    const management = fakeManagement(
      page([grant({ status: 'revoked' }), grant({ grantId: GRANT_2, status: 'expired' })])
    )
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 0 })
    expect(snapshot()).toBe(before)
  })

  // (c) control
  it('control: the same row marked active is kept', async () => {
    const { store } = setup()
    const management = fakeManagement(page([grant({ status: 'active' })]))
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 1 })
  })

  // (d)
  it.each(['unsupported', 'error', 'unreachable', 'notAvailable', 'off'] as const)(
    'a "%s" answer writes nothing and says why',
    async (kind) => {
      const { store, snapshot } = setup()
      await store.put(held({ id: OTHER_VID }))
      const before = snapshot()
      const failure = (
        kind === 'error' ? { ok: false, kind, code: 'unexpectedAnswer' } : { ok: false, kind }
      ) as HcpManagementResult<HcpGrantList>
      const outcome = await adoptListedHcpGrants(deps(store, fakeManagement(failure)))
      expect(outcome).toEqual({ ok: false, kind })
      expect(snapshot()).toBe(before)
    }
  )

  // (d) control
  it('control: the same store and a good answer do write', async () => {
    const { store, snapshot } = setup()
    await store.put(held({ id: OTHER_VID }))
    const before = snapshot()
    expect(await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))).toEqual({ ok: true, added: 1 })
    expect(snapshot()).not.toBe(before)
  })

  // (e)
  it('reads every page before writing: page 2 failing writes nothing from page 1', async () => {
    const { store, snapshot } = setup()
    const before = snapshot()
    const management = fakeManagement(page([grant()], 'c1'), { ok: false, kind: 'unreachable' })
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: false, kind: 'unreachable' })
    expect(snapshot()).toBe(before)
  })

  it('a cursor that comes back again stops the read at once and writes nothing', async () => {
    const { store, snapshot } = setup()
    const before = snapshot()
    const management = fakeManagement(
      page([grant()], 'c1'),
      page([grant({ grantId: GRANT_2, clientId: OTHER_VID })], 'c1')
    )
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: false, kind: 'cut' })
    expect(management.listGrants).toHaveBeenCalledTimes(2)
    expect(snapshot()).toBe(before)
  })

  it(`a list still going after ${HCP_LISTED_MAX_PAGES} pages is cut: ${HCP_LISTED_MAX_PAGES} asks, nothing written`, async () => {
    const { store, snapshot } = setup()
    const before = snapshot()
    const pages = Array.from({ length: 8 }, (_, i) => page([grant({ grantId: `urn:uuid:p${i}` })], `c${i + 1}`))
    const management = fakeManagement(...pages)
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: false, kind: 'cut' })
    expect(management.listGrants).toHaveBeenCalledTimes(HCP_LISTED_MAX_PAGES)
    expect(snapshot()).toBe(before)
  })

  // (e) control
  it('control: two good pages keep the grants of both, each page asked with the cursor the last one gave', async () => {
    const { store } = setup()
    const management = fakeManagement(page([grant()], 'c1'), page([grant({ grantId: GRANT_2, clientId: OTHER_VID })]))
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 2 })
    expect(management.asked[1]).toEqual({ status: 'active', limit: HCP_LISTED_PAGE_LIMIT, cursor: 'c1' })
    expect((await store.list()).map((c) => c.id).sort()).toEqual([CLIENT_VID, OTHER_VID].sort())
  })

  // (f)
  it('a grant listed with no thread gets a made-up one: no scanned thread is taken as approved, the revoke sends the grant id, and the reconcile sends nothing', async () => {
    const { store } = setup()
    await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))
    const record = await store.get(CLIENT_VID)
    expect(record?.threadId).toBe(`${HCP_LISTED_THREAD_PREFIX}${GRANT}`)
    expect(await store.hasThread(THREAD)).toBe(false)
    expect(await store.threadApproved(THREAD)).toBe(false)
    const sent: { type: string; payload: Record<string, unknown> }[] = []
    const port: HcpVtaPort = {
      task: async (type, payload) => {
        sent.push({ type, payload })
        return {}
      },
    }
    const clock = () => new Date(NOW)
    expect(await reconcileHcpApprovals({ store, source: { list: () => [] }, port, clock, vtaDid: VTA })).toEqual([])
    expect(sent).toEqual([])
    const revoked = await revokeHcpGrant({ port, store, clock, vtaDid: VTA }, CLIENT_VID)
    expect(revoked.ok).toBe(true)
    // The grant id is known, so no audit read is needed to learn it: the one call is the revoke.
    expect(sent).toEqual([{ type: HCP_GRANTS_REVOKE, payload: { grantId: GRANT } }])
  })

  // (f) control
  it('control: with the thread the VTA lists, a scan of that very link is known as approved', async () => {
    const { store } = setup()
    await adoptListedHcpGrants(deps(store, fakeManagement(page([grant({ requestThreadId: THREAD })]))))
    expect(await store.threadApproved(THREAD)).toBe(true)
  })

  // (g)
  it('two grants of one new client give two rows: the older is the connection, the newer is kept beside it', async () => {
    const { store } = setup()
    const later = grant({ grantId: GRANT_2, issuedAt: '2026-12-04T09:30:00.000Z' })
    await adoptListedHcpGrants(deps(store, fakeManagement(page([later, grant()]))))
    const rows = await store.list()
    expect(rows).toHaveLength(2)
    expect((await store.get(CLIENT_VID))?.grantId).toBe(GRANT)
    expect((await store.get(`${CLIENT_VID}|${HCP_LISTED_THREAD_PREFIX}${GRANT_2}`))?.grantId).toBe(GRANT_2)
  })

  // (g) control
  it('control: asking twice adds nothing the second time', async () => {
    const { store, snapshot } = setup()
    const management = fakeManagement(
      page([grant(), grant({ grantId: GRANT_2, issuedAt: '2026-12-04T09:30:00.000Z' })])
    )
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 2 })
    const before = snapshot()
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 0 })
    expect(snapshot()).toBe(before)
  })

  // (h)
  it.each([
    ['no expiry at all', { expiresAt: undefined }],
    ['an expiry already past', { expiresAt: '2026-12-04T09:59:59.000Z' }],
    ['an expiry that cannot be read', { expiresAt: 'soon' }],
    ['no issue time', { issuedAt: undefined }],
    ['an issue time that cannot be read', { issuedAt: 'today' }],
    ['no client', { clientId: undefined }],
    ['a client with "|" in it', { clientId: `${CLIENT_VID}|x` }],
    ['a grant id with "|" in it', { grantId: `${GRANT}|x` }],
  ] as [string, Partial<HcpGrantSummary>][])(
    'skips a row with %s, and keeps the good row beside it',
    async (_c, bad) => {
      const { store } = setup()
      const rows = [grant({ ...bad, grantId: bad.grantId ?? GRANT_3 }), grant({ clientId: OTHER_VID })]
      expect(await adoptListedHcpGrants(deps(store, fakeManagement(page(rows))))).toEqual({ ok: true, added: 1 })
      expect((await store.list()).map((c) => c.id)).toEqual([OTHER_VID])
    }
  )

  // (h) control
  it('control: an expiry one second ahead is still kept', async () => {
    const { store } = setup()
    const management = fakeManagement(page([grant({ expiresAt: '2026-12-04T10:00:01.000Z' })]))
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 1 })
  })

  it('never removes anything: no delete reaches the records', async () => {
    const { store, genericRecords } = setup()
    await store.put(held({ id: OTHER_VID }))
    await adoptListedHcpGrants(
      deps(store, fakeManagement(page([grant(), grant({ clientId: OTHER_VID, grantId: GRANT_2 })])))
    )
    expect(genericRecords.deleteById).not.toHaveBeenCalled()
    expect(genericRecords.delete).not.toHaveBeenCalled()
  })

  it('with the HCP flags off it asks nothing', async () => {
    setHcpEnabled(false)
    const { store } = setup()
    const management = fakeManagement(page([grant()]))
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 0 })
    expect(management.listGrants).not.toHaveBeenCalled()
  })
})

describe('hcpConnectionFromListedGrant: the name', () => {
  const options = { vtaDid: VTA, now: new Date(NOW), unnamed: 'Unnamed agent' }

  it('keeps the name the agent gave itself, trimmed', () => {
    expect(hcpConnectionFromListedGrant(grant({ clientName: '  Notes  ' }), options)?.name).toBe('Notes')
  })

  it('a grant with no name, or a blank one, gets the fixed name in the app’s language', async () => {
    expect(hcpConnectionFromListedGrant(grant({ clientName: undefined }), options)?.name).toBe('Unnamed agent')
    expect(hcpConnectionFromListedGrant(grant({ clientName: '   ' }), options)?.name).toBe('Unnamed agent')
    const { store } = setup()
    const management = fakeManagement(page([grant({ clientName: undefined })]))
    await adoptListedHcpGrants(deps(store, management, { language: () => 'fr-FR' }))
    expect((await store.get(CLIENT_VID))?.name).toBe(hcpText('UnnamedAgent', 'fr'))
  })
})

describe('a listed grant with no end (kept connected)', () => {
  it('is kept as a kept-connected row: persistent, the far end date, no grant end, read as "Connected"', async () => {
    const { store } = setup()
    const management = fakeManagement(page([grant({ expiresAt: null })]))
    expect(await adoptListedHcpGrants(deps(store, management))).toEqual({ ok: true, added: 1 })
    const row = await store.get(CLIENT_VID)
    expect(row).toMatchObject({
      persistence: 'persistent',
      expiresAt: HCP_LISTED_NO_END,
      listed: true,
      unchecked: true,
    })
    expect(row?.grantExpiresAt).toBeUndefined()
    expect(hcpStatusKept(row as HcpConnection, new Date(NOW)).key).toBe('StatusConnected')
  })

  it('control: a timed grant is not marked kept connected and reads with its end time', async () => {
    const { store } = setup()
    await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))
    const row = await store.get(CLIENT_VID)
    expect(row?.persistence).toBeUndefined()
    expect(row?.grantExpiresAt).toBe(ENDS)
    expect(hcpStatusKept(row as HcpConnection, new Date(NOW))).toEqual({
      key: 'StatusConnectedUntil',
      params: { time: ENDS },
    })
  })

  it('control: a timed grant past its end still reads expired', () => {
    const past = {
      ...(hcpConnectionFromListedGrant(grant(), { vtaDid: VTA, now: new Date(NOW), unnamed: 'u' }) as HcpConnection),
    }
    expect(hcpStatusKept(past, new Date(Date.parse(ENDS) + 1000)).key).toBe('StatusExpired')
  })
})

describe('removeEnded and a kept-connected row', () => {
  /** Long after any end a timed grant could have: only `persistence` keeps a row live then. */
  const LATER = new Date('2030-01-01T00:00:00.000Z')

  it.each([
    ['the phone’s clock alone', undefined],
    ['the VTA listing it active', 'active' as const],
  ])('never removes a kept-connected row, asked with %s', async (_case, vtaStatus) => {
    const { store, snapshot } = setup()
    await adoptListedHcpGrants(deps(store, fakeManagement(page([grant({ expiresAt: null })]))))
    // As "Keep it connected" leaves a row too: an old end date, long past.
    await store.put(held({ id: OTHER_VID, persistence: 'persistent', expiresAt: ISSUED }))
    const before = snapshot()
    for (const handle of [CLIENT_VID, OTHER_VID]) {
      expect(await store.removeEnded(handle, LATER, vtaStatus ? { vtaStatus } : {})).toEqual({
        ok: false,
        code: 'live',
      })
    }
    expect(snapshot()).toBe(before)
  })

  it('control: a timed row past its end is removed', async () => {
    const { store } = setup()
    await adoptListedHcpGrants(deps(store, fakeManagement(page([grant()]))))
    expect((await store.removeEnded(CLIENT_VID, LATER)).ok).toBe(true)
    expect(await store.get(CLIENT_VID)).toBeUndefined()
  })
})

describe('addGrant beside a kept-connected row', () => {
  /** A Requests approval for the same client, on another thread. */
  const fresh = (): HcpConnection => ({
    ...held(),
    threadId: 'urn:uuid:00000000-0000-4000-8000-0000000000c1',
    approvedAt: '2026-12-04T09:50:00.000Z',
    unchecked: true,
  })

  it('keeps the new grant beside a kept-connected one whose old end date has passed, and retires nothing', async () => {
    const { store } = setup()
    await store.put(held({ persistence: 'persistent', expiresAt: '2026-12-04T09:30:00.000Z' }))
    await store.addGrant(fresh(), new Date(NOW))
    expect((await store.list()).map((c) => c.threadId).sort()).toEqual([THREAD, fresh().threadId].sort())
    expect(await store.listRetiring()).toEqual([])
  })

  it('control: beside a timed one past its end, the new grant replaces it as the connection', async () => {
    const { store } = setup()
    await store.put(held({ expiresAt: '2026-12-04T09:30:00.000Z' }))
    await store.addGrant(fresh(), new Date(NOW))
    expect((await store.list()).map((c) => c.threadId)).toEqual([fresh().threadId])
  })
})

describe('HcpConnectionStore.addListedGrants', () => {
  const listed = (change: Partial<HcpConnection> = {}): HcpConnection => ({
    ...(hcpConnectionFromListedGrant(grant(), {
      vtaDid: VTA,
      now: new Date(NOW),
      unnamed: 'Unnamed agent',
    }) as HcpConnection),
    ...change,
  })

  // (i)
  it('an approval written for the client while it waited for the lock wins: nothing is written', async () => {
    const { store, snapshot } = setup()
    // Not awaited: the approval in flight takes the client's lock first, and the listed write waits behind it.
    const approving = store.putInFlight({
      id: CLIENT_VID,
      name: 'n',
      threadId: THREAD,
      approvalId: 'approval-1',
      approvalExpiresAt: ENDS,
      expiresAt: ENDS,
      startedAt: ISSUED,
    })
    const adding = store.addListedGrants(CLIENT_VID, [listed()])
    await approving
    const before = snapshot()
    expect(await adding).toBe(0)
    expect(snapshot()).toBe(before)
    expect(await store.get(CLIENT_VID)).toBeUndefined()
  })

  // (i) control
  it('control: with no other record the same call writes the row', async () => {
    const { store } = setup()
    expect(await store.addListedGrants(CLIENT_VID, [listed()])).toBe(1)
    expect((await store.get(CLIENT_VID))?.listed).toBe(true)
  })

  it('refuses records of another client than the one named', async () => {
    const { store, snapshot } = setup()
    const before = snapshot()
    expect(await store.addListedGrants(OTHER_VID, [listed()])).toBe(0)
    expect(snapshot()).toBe(before)
  })
})
