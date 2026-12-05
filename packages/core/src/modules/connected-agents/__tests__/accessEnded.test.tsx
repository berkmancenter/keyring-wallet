/**
 * Access ended outside the list (12-05): the app-start reconcile finds, on a full listing, no entry for an agent the
 * phone shows as connected (here, its entry went with a Revoke of another agent paired from the same computer). It
 * marks the record (`entryGoneAt`), and the row says "Access ended" with Connect again and Remove instead of
 * "Connected". The reconcile (revoke.ts), the status (status.ts) and the views are the real ones; the store keeps
 * records as JSON in a map, and the VTA is a fake listing.
 */
import { render, within } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import type { VtaAclEntry } from '../../trust-tasks/module/VtaClient'
import { reconcileAgents, type RevokeConnectionStore, type RevokeVta } from '../revoke'
import AgentDetailsView from '../screens/AgentDetailsView'
import AgentListView, { type AgentRowData } from '../screens/AgentListView'
import { statusOf } from '../status'
import { agentRecord, FIXTURE_NOW } from '../testing/fixtures'
import type { AgentConnection } from '../types'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const RECORD = agentRecord()
const LATER = FIXTURE_NOW + 60 * 1000

/** Records kept as JSON, as the app's store keeps them: a member taken off is gone, not `undefined`. */
function memoryStore(records: AgentConnection[]): RevokeConnectionStore<AgentConnection> {
  const disk = new Map(records.map((r): [string, string] => [r.id, JSON.stringify(r)]))
  const parse = (raw: string): AgentConnection => JSON.parse(raw)
  const read = (key: string) => {
    const raw = disk.get(key)
    return raw === undefined ? undefined : parse(raw)
  }
  const all = () => [...disk.values()].map(parse)
  return {
    list: async () => all(),
    get: async (key) => read(key),
    put: async (record) => {
      disk.set(record.id, JSON.stringify(record))
    },
    update: async (key, change) => {
      const current = read(key)
      if (!current) return undefined
      const next = change(current)
      if (next === current) return current
      disk.set(key, JSON.stringify(next))
      return read(key)
    },
    findByKey: async (did) => all().find((r) => r.id === did || r.agentDid === did),
    remove: async (key) => {
      disk.delete(key)
    },
  }
}

/** The owner's VTA as the reconcile asks it: entries by subject, each with its device. */
function fakeVta() {
  const listed = new Map<string, string>([[RECORD.agentDid, RECORD.deviceId]])
  const mode = { complete: true, fails: false }
  const revokeSubject = jest.fn(async (): Promise<VtaAclEntry | undefined> => undefined)
  const vta: RevokeVta = {
    findAgentEntries: async (query) => {
      if (mode.fails) throw new Error('the VTA did not answer')
      const matches = [...listed]
        .filter(([subject, deviceId]) => subject === query.subject || deviceId === query.deviceId)
        .map(([subject, deviceId]) => ({ entry: { subject, role: 'application' }, deviceId }))
      return { complete: mode.complete, matches }
    },
    revokeSubject,
  }
  return { vta, listed, mode, revokeSubject }
}

function setup(record: AgentConnection = RECORD) {
  const store = memoryStore([record])
  const lab = fakeVta()
  let now = LATER
  const deps = { store, vta: lab.vta, now: () => now }
  return { ...lab, store, deps, at: (ms: number) => (now = ms) }
}

/** The row as the screens build it from the record (`agentRow`), at the fixtures' clock. */
function rowOf(record: AgentConnection): AgentRowData {
  const status = statusOf(record, FIXTURE_NOW)
  if (status === undefined) throw new Error('no row for a pairing')
  return {
    id: record.id,
    name: record.name,
    status,
    until: '14:30',
    temporary: record.grantType === 'temporary',
    keyChanged: record.keyChanged,
  }
}

function showRow(record: AgentConnection) {
  const handlers = { onOpen: jest.fn(), onConnect: jest.fn(), onExtend: jest.fn(), onConnectAgain: jest.fn() }
  const tree = show(<AgentListView agents={[rowOf(record)]} onRemove={jest.fn()} onRevoke={jest.fn()} {...handlers} />)
  const row = tree.getByTestId(id('AgentRow'))
  return {
    chip: within(row).getByTestId(id('AgentStatusChip')).props.accessibilityLabel,
    offers: ['AgentRowExtend', 'AgentRowRevoke', 'AgentRowConnectAgain', 'AgentRowRemove'].filter(
      (key) => within(row).queryByTestId(id(key)) !== null
    ),
  }
}

function showDetails(record: AgentConnection) {
  return show(
    <AgentDetailsView
      agent={{ ...rowOf(record), ownerName: 'Ada', memories: [], pending: [] }}
      warnAbove={1000}
      onChangeMemories={jest.fn()}
      onRestore={jest.fn()}
      onRetryPending={jest.fn()}
      onExtend={jest.fn()}
      onRemove={jest.fn()}
      onConnectAgain={jest.fn()}
      onRevoke={jest.fn()}
    />
  )
}

const stored = async (s: ReturnType<typeof setup>): Promise<AgentConnection> => {
  const record = await s.store.get(RECORD.id)
  if (!record) throw new Error('the record is gone')
  return record
}

describe('access that ended outside the list (12-05)', () => {
  it('a full listing with no entry marks the record, and its row says "Access ended" with Connect again and Remove', async () => {
    const s = setup()
    s.listed.clear()
    expect(await reconcileAgents(s.deps)).toEqual([{ id: RECORD.id, kind: 'gone' }])
    const after = await stored(s)
    expect(after).toMatchObject({ state: 'active', entryGoneAt: new Date(LATER).toISOString() })
    expect(statusOf(after, FIXTURE_NOW)).toBe('accessEnded')
    expect(showRow(after)).toEqual({
      chip: 'ConnectedAgents.StatusAccessEnded',
      offers: ['AgentRowConnectAgain', 'AgentRowRemove'],
    })
    // The details say why, and offer nothing that would ask the VTA about an entry it no longer lists.
    const details = showDetails(after)
    expect(details.getByTestId(id('AgentDetailsAccessEnded')).props.children).toBe('ConnectedAgents.AccessEndedBody')
    expect(details.queryByTestId(id('AgentDetailsChangeMemories'))).toBeNull()
    // Nothing was revoked: the mark is this phone's record alone.
    expect(s.revokeSubject).not.toHaveBeenCalled()
  })

  it('CONTROL: a partial listing, or one that fails, writes nothing, and the row stays Connected', async () => {
    for (const how of ['partial', 'fails'] as const) {
      const s = setup()
      s.listed.clear()
      if (how === 'partial') s.mode.complete = false
      else s.mode.fails = true
      expect([how, await reconcileAgents(s.deps)]).toEqual([how, [{ id: RECORD.id, kind: 'unknown' }]])
      const after = await stored(s)
      expect(after).toEqual(RECORD)
      expect(showRow(after)).toEqual({
        chip: 'ConnectedAgents.ConnectedUntil',
        offers: ['AgentRowExtend', 'AgentRowRevoke'],
      })
      expect(showDetails(after).queryByTestId(id('AgentDetailsAccessEnded'))).toBeNull()
    }
  })

  it('a marked record whose entry a later reconcile lists again is Connected again, with no mark left', async () => {
    const s = setup()
    s.listed.clear()
    await reconcileAgents(s.deps)
    expect(statusOf(await stored(s), FIXTURE_NOW)).toBe('accessEnded')
    // A partial listing in between changes nothing: the mark stays until a full one shows the entry.
    s.listed.set(RECORD.agentDid, RECORD.deviceId)
    s.mode.complete = false
    expect(await reconcileAgents(s.deps)).toEqual([{ id: RECORD.id, kind: 'unknown' }])
    expect((await stored(s)).entryGoneAt).toBe(new Date(LATER).toISOString())
    s.mode.complete = true
    expect(await reconcileAgents(s.deps)).toEqual([{ id: RECORD.id, kind: 'unchanged' }])
    const after = await stored(s)
    expect(after).not.toHaveProperty('entryGoneAt')
    expect(statusOf(after, FIXTURE_NOW)).toBe('connectedUntil')
    expect(showRow(after).chip).toBe('ConnectedAgents.ConnectedUntil')
  })

  it('a reconcile that still finds no entry keeps the time it first saw that', async () => {
    const s = setup()
    s.listed.clear()
    await reconcileAgents(s.deps)
    s.at(LATER + 60 * 1000)
    expect(await reconcileAgents(s.deps)).toEqual([{ id: RECORD.id, kind: 'gone' }])
    expect(await stored(s)).toMatchObject({
      entryGoneAt: new Date(LATER).toISOString(),
      lastReconciledAt: new Date(LATER + 60 * 1000).toISOString(),
    })
  })
})
