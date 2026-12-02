/**
 * A clean approval records no grant id (VTI hcp.md §5.1), so "What it saw" learns it from the audit log and keeps it on
 * the record before using it: `loadHcpWhatItSaw` over a fake VTA and the real `HcpConnectionStore` on memory records.
 * Rows appear only under the learnt grant; an unissued, ambiguous or unreadable log leaves the id off the record and
 * shows "can't tell yet" with neither rows nor the summary line; a restart (fresh deps) reads the saved id and sends
 * no learning read; and learning right after the approval never fails it.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { HCP_GRANT_ISSUED_EVENT } from '../grantId'
import { type HcpPorts, loadHcpWhatItSaw } from '../hooks'
import { learnHcpGrantAfterApproval } from '../learnConnectionGrant'
import { HcpConnectionStore } from '../store'
import { HCP_DISCLOSURES_SUMMARY, type HcpConnection } from '../types'
import { HCP_AUDIT_READ } from '../whatItSaw/audit'
import { auditEvent, readEvent, summaryAnswer } from '../whatItSaw/__tests__/fixtures/fakeVta'
import type { HcpWhatItSawView } from '../whatItSaw/view'
import { CLIENT_VID, GRANT, OTHER_THREAD, THREAD } from './fixtures/hcpApproval'

const NOW = new Date('2026-11-27T10:25:00.000Z')
const OTHER_GRANT = 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f'

const connection = (change: Partial<HcpConnection> = {}): HcpConnection => {
  const base: HcpConnection = {
    id: CLIENT_VID,
    name: 'My notes agent',
    threadId: THREAD,
    approvedAt: '2026-11-27T10:01:00.000Z',
    expiresAt: '2026-11-27T14:00:00.000Z',
    ...change,
  }
  return base
}

const issued = (at: string, grantId = GRANT, data?: Record<string, unknown>) =>
  auditEvent(HCP_GRANT_ISSUED_EVENT, at, { grantId, ...(data ? { data } : {}) })

/** A VTA over `events`: filters by `eventType` like the real read, and answers the summary read too. */
function vta(events: unknown[], options: { failAudit?: boolean } = {}) {
  const sent: { type: string; payload: Record<string, unknown> }[] = []
  const port: HcpPorts['port'] = {
    task: async (type, payload) => {
      sent.push({ type, payload })
      if (type === HCP_AUDIT_READ) {
        if (options.failAudit) throw new Error('timeout')
        const only = payload.eventType
        return { events: events.filter((e) => only === undefined || (e as { eventType: string }).eventType === only) }
      }
      if (type === HCP_DISCLOSURES_SUMMARY) return summaryAnswer()
      throw new Error(`unexpected ${type}`)
    },
  }
  const learningReads = () =>
    sent.filter((c) => c.type === HCP_AUDIT_READ && c.payload.eventType === HCP_GRANT_ISSUED_EVENT)
  return { port, sent, learningReads }
}

function setup(record: HcpConnection | undefined = connection()) {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const store = new HcpConnectionStore(agent)
  const ready = record ? store.put(record) : Promise.resolve()
  return { agent, store, ready }
}

const asView = (r: Awaited<ReturnType<typeof loadHcpWhatItSaw>>): HcpWhatItSawView => {
  if ('off' in r) throw new Error('off')
  return r
}
const clock = () => NOW

const READS = [readEvent('2026-11-27T10:05:00.000Z', ['general_preferences'])]

describe('loadHcpWhatItSaw for a record with no grant id', () => {
  it('learns the id from a grant.issued event, saves it on the record, and lists the reads under it', async () => {
    const { store, ready } = setup()
    await ready
    const v = vta([issued('2026-11-27T10:01:05.000Z', GRANT, { expiresAt: '2026-11-27T14:00:00Z' }), ...READS])
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'My notes agent'))
    expect(view.unknown).toBeUndefined()
    expect(view.rows.map((r) => r.key)).toEqual(['WhatItSawRead', 'WhatItSawConnected'])
    expect(view.summaryLine).toBeDefined()
    expect(view.empty).toBeUndefined()
    expect(await store.get(CLIENT_VID)).toMatchObject({
      grantId: GRANT,
      grantIssuedAt: '2026-11-27T10:01:05.000Z',
      grantExpiresAt: '2026-11-27T14:00:00Z',
      threadId: THREAD,
    })
  })

  it('saves the id before the view is built: a second look sends no learning read', async () => {
    const { store, ready } = setup()
    await ready
    const v = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n')
    expect(v.learningReads()).toHaveLength(1)
    const again = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(v.learningReads()).toHaveLength(1)
    expect(again.rows).toHaveLength(2)
  })

  it('restart: a record with no id and fresh deps over the same records learns again, and a record with the id does not', async () => {
    const { agent, store, ready } = setup()
    await ready
    const first = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    await loadHcpWhatItSaw({ port: first.port, store, clock }, CLIENT_VID, 'n')
    // New process: new store and port over the same stored records.
    const fresh = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    const view = asView(
      await loadHcpWhatItSaw({ port: fresh.port, store: new HcpConnectionStore(agent), clock }, CLIENT_VID, 'n')
    )
    expect(view.rows).toHaveLength(2)
    expect(fresh.learningReads()).toHaveLength(0)
  })

  it('restart before anything was learnt: fresh deps learn it then', async () => {
    const { agent, ready } = setup()
    await ready
    const none = vta([])
    const before = asView(
      await loadHcpWhatItSaw({ port: none.port, store: new HcpConnectionStore(agent), clock }, CLIENT_VID, 'n')
    )
    expect(before.unknown).toBeDefined()
    const later = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    const store = new HcpConnectionStore(agent)
    const after = asView(await loadHcpWhatItSaw({ port: later.port, store, clock }, CLIENT_VID, 'n'))
    expect(after.rows).toHaveLength(2)
    expect((await store.get(CLIENT_VID))?.grantId).toBe(GRANT)
  })

  it('not issued yet: nothing saved, no rows, no summary line, no "hasn\'t read anything yet", just "can\'t tell yet"', async () => {
    const { store, ready } = setup()
    await ready
    // The log has a read (under a grant Keyring cannot place), and the summary says 3 reads.
    const v = vta(READS)
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(view).toMatchObject({ rows: [], unknown: { key: 'WhatItSawUnknown' } })
    expect(view.summaryLine).toBeUndefined()
    expect(view.empty).toBeUndefined()
    expect((await store.get(CLIENT_VID))?.grantId).toBeUndefined()
  })

  it('ambiguous (two grant.issued in the window): nothing saved, "can\'t tell yet"', async () => {
    const { store, ready } = setup()
    await ready
    const v = vta([issued('2026-11-27T10:01:05.000Z'), issued('2026-11-27T10:02:00.000Z', OTHER_GRANT), ...READS])
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(view).toMatchObject({ rows: [], unknown: { key: 'WhatItSawUnknown' } })
    expect(view.summaryLine).toBeUndefined()
    expect(view.empty).toBeUndefined()
    expect((await store.get(CLIENT_VID))?.grantId).toBeUndefined()
  })

  it('ambiguous because another unlearnt approval of the client overlaps: nothing saved', async () => {
    const { store, ready } = setup()
    await ready
    await store.putInFlight({
      id: CLIENT_VID,
      name: 'My notes agent',
      threadId: OTHER_THREAD,
      expiresAt: '2026-11-27T14:00:00.000Z',
      approvalId: 'consent-2',
      startedAt: '2026-11-27T10:01:30.000Z',
      approvalExpiresAt: '2026-11-27T10:06:00.000Z',
    })
    const v = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(view.unknown).toBeDefined()
    expect((await store.get(CLIENT_VID))?.grantId).toBeUndefined()
  })

  it('a failed read of the log: nothing saved, "can\'t tell yet" and the unreachable notice', async () => {
    const { store, ready } = setup()
    await ready
    const v = vta([], { failAudit: true })
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(view.unknown).toBeDefined()
    expect(view.empty).toBeUndefined()
    expect(view.summaryLine).toBeUndefined()
    expect(view.error).toEqual({ key: 'WhatItSawUnreachable' })
    expect((await store.get(CLIENT_VID))?.grantId).toBeUndefined()
  })

  it('a failed save of the id is not used: "can\'t tell yet", not a list under an id that was not kept', async () => {
    const { store, ready } = setup()
    await ready
    jest.spyOn(store, 'update').mockRejectedValue(new Error('disk'))
    const v = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(view.unknown).toBeDefined()
    expect(view.rows).toEqual([])
  })

  it('a record that cannot be read: "can\'t tell yet"', async () => {
    const { store } = setup(undefined)
    const v = vta([issued('2026-11-27T10:01:05.000Z'), ...READS])
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(view.unknown).toBeDefined()
    expect(v.learningReads()).toHaveLength(0)
  })

  it('control: a record that already has its grant id learns nothing and lists under it', async () => {
    const { store, ready } = setup(connection({ grantId: GRANT }))
    await ready
    const v = vta(READS)
    const view = asView(await loadHcpWhatItSaw({ port: v.port, store, clock }, CLIENT_VID, 'n'))
    expect(v.learningReads()).toHaveLength(0)
    expect(view.rows).toHaveLength(1)
  })
})

describe('learnHcpGrantAfterApproval', () => {
  it('learns and saves the id when the grant is already issued', async () => {
    const { store, ready } = setup()
    await ready
    const v = vta([issued('2026-11-27T10:01:05.000Z')])
    await learnHcpGrantAfterApproval({ port: v.port, store }, CLIENT_VID)
    expect((await store.get(CLIENT_VID))?.grantId).toBe(GRANT)
  })

  it('not issued yet is fine: it resolves and leaves the record as it was', async () => {
    const { store, ready } = setup()
    await ready
    await expect(learnHcpGrantAfterApproval({ port: vta([]).port, store }, CLIENT_VID)).resolves.toBeUndefined()
    expect(await store.get(CLIENT_VID)).toEqual(connection())
  })

  it('an unreachable VTA, a failed save or a missing record never rejects', async () => {
    const { store, ready } = setup()
    await ready
    await expect(
      learnHcpGrantAfterApproval({ port: vta([], { failAudit: true }).port, store }, CLIENT_VID)
    ).resolves.toBeUndefined()
    jest.spyOn(store, 'update').mockRejectedValue(new Error('disk'))
    await expect(
      learnHcpGrantAfterApproval({ port: vta([issued('2026-11-27T10:01:05.000Z')]).port, store }, CLIENT_VID)
    ).resolves.toBeUndefined()
    await expect(learnHcpGrantAfterApproval({ port: vta([]).port, store }, 'did:example:none')).resolves.toBeUndefined()
  })
})
