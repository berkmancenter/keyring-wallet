/**
 * The list and details hooks for one agent, one row (plan §11 Q11; 2026-12-01-bam-3.md section 4.2, test T26):
 * `useAiAgentsList` draws a linked pair once with the switch on and twice with it off, and says when a read failed;
 * `useLinkedAgent` gives both halves and their one status, which says `revoked` only when both ended.
 *
 * `useAgentConnections` and `useHcpConnections` are replaced by fakes: what is tested is what these hooks make of them.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'

import type { HcpConnection } from '../../hcp/types'
import type { AgentConnection } from '../../types'

import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import { useAiAgentsList, useLinkedAgent } from '../hooks'
import { setLinkedAgentsEnabled } from '../linkedFlag'
import { revokeLinkedAgent } from '../revoke'
import { hcpConnection, lab, linkedPair } from './fixtures/fakes'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

/** What the faked hooks answer; each test sets it. */
const mockState: {
  records: AgentConnection[]
  listFails: boolean
  base: { agents: { id: string }[]; loading: boolean; read: boolean; refresh: jest.Mock }
  hcp: { connections: HcpConnection[]; loading: boolean; refresh: jest.Mock }
  services: Record<string, unknown>
} = {
  records: [],
  listFails: false,
  base: { agents: [], loading: false, read: true, refresh: jest.fn() },
  hcp: { connections: [], loading: false, refresh: jest.fn() },
  services: {},
}

jest.mock('../../ConnectedAgentsProvider', () => ({
  ...jest.requireActual('../../ConnectedAgentsProvider'),
  useAgentConnections: () => mockState.base,
  useConnectedAgentsServices: () => mockState.services,
}))
jest.mock('../../hcp/hooks', () => ({ useHcpConnections: () => mockState.hcp }))

/** Both sides as stored: the agent-connect records drawn in their order, and the HCP connections. */
function given(records: AgentConnection[], connections: HcpConnection[], store: object = {}) {
  mockState.records = records
  mockState.listFails = false
  mockState.base = {
    agents: records.map((r) => ({ id: r.id })),
    loading: false,
    read: true,
    refresh: jest.fn(async () => undefined),
  }
  mockState.hcp = { connections, loading: false, refresh: jest.fn(async () => undefined) }
  mockState.services = {
    clock: () => FIXTURE_NOW,
    listConnections: jest.fn(async () => {
      if (mockState.listFails) throw new Error('the store could not be read')
      return mockState.records
    }),
    revokeDeps: { store },
  }
}

const kinds = (rows: { kind: string }[]) => rows.map((r) => r.kind)

afterEach(() => setLinkedAgentsEnabled(false))

describe('useAiAgentsList', () => {
  it('a linked pair is one row with the switch on', async () => {
    setLinkedAgentsEnabled(true)
    const { record, connection } = linkedPair()
    const other = agentRecord({ id: 'did:key:z6MkOtherAgent' })
    given([record, other], [connection])
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(kinds(result.current.rows)).toEqual(['linked', 'base']))
    const row = result.current.rows[0]
    expect(row.kind === 'linked' && row.record.id === record.id && row.connection.id === connection.id).toBe(true)
  })

  it('control: with the switch off the same pair is two rows', async () => {
    const { record, connection } = linkedPair()
    given([record], [connection])
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(kinds(result.current.rows)).toEqual(['base', 'hcp']))
  })

  it('records that do not name each other are two rows, even with the switch on', async () => {
    setLinkedAgentsEnabled(true)
    given([agentRecord()], [hcpConnection()])
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(kinds(result.current.rows)).toEqual(['base', 'hcp']))
  })

  it('draws only the agents useAgentConnections draws, in its order', async () => {
    const a = agentRecord({ id: 'did:key:z6MkA' })
    const b = agentRecord({ id: 'did:key:z6MkB' })
    const pairing = agentRecord({ id: 'did:key:z6MkPairing', state: 'pairing' })
    given([a, b, pairing], [])
    mockState.base.agents = [{ id: b.id }, { id: a.id }]
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() =>
      expect(result.current.rows.map((r) => (r.kind === 'hcp' ? r.connection.id : r.record.id))).toEqual([b.id, a.id])
    )
  })

  it('both reads worked: read is ok for both', async () => {
    given([agentRecord()], [])
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.read).toEqual({ base: 'ok', hcp: 'ok' })
  })

  it('no agent-connect read has worked and none is running: base is failed', async () => {
    given([], [])
    mockState.base.read = false
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.read).toEqual({ base: 'failed', hcp: 'ok' })
  })

  it('the records behind the agents could not be read: base is failed', async () => {
    given([agentRecord()], [])
    mockState.listFails = true
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.read.base).toBe('failed')
    expect(result.current.rows).toEqual([])
  })

  it('while a read runs it is loading, and not called failed', async () => {
    given([], [])
    mockState.base.read = false
    mockState.base.loading = true
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(mockState.services.listConnections).toHaveBeenCalled())
    expect(result.current.loading).toBe(true)
    expect(result.current.read.base).toBe('ok')
  })

  it('an HCP read reports no failure, so hcp reads ok', async () => {
    given([], [])
    mockState.hcp.loading = false
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.read.hcp).toBe('ok')
  })

  it('refresh reads both sides again, and the records behind them', async () => {
    given([agentRecord()], [])
    const { result } = renderHook(() => useAiAgentsList())
    await waitFor(() => expect(result.current.loading).toBe(false))
    const reads = (mockState.services.listConnections as jest.Mock).mock.calls.length
    await act(() => result.current.refresh())
    expect(mockState.base.refresh).toHaveBeenCalled()
    expect(mockState.hcp.refresh).toHaveBeenCalled()
    expect((mockState.services.listConnections as jest.Mock).mock.calls.length).toBeGreaterThan(reads)
  })
})

describe('useLinkedAgent', () => {
  beforeEach(() => setLinkedAgentsEnabled(true))

  it('a linked pair: both halves, and connected while neither has ended', async () => {
    const { record, connection } = linkedPair()
    given([record], [connection])
    const { result } = renderHook(() => useLinkedAgent(record.id))
    await waitFor(() => expect(result.current.status).toEqual({ state: 'connected' }))
    expect(result.current.record?.id).toBe(record.id)
    expect(result.current.connection?.id).toBe(connection.id)
  })

  it('one half ended: revoking, not revoked', async () => {
    const { record, connection } = linkedPair()
    given([{ ...record, state: 'revoked' }], [connection])
    const { result } = renderHook(() => useLinkedAgent(record.id))
    await waitFor(() => expect(result.current.status).toEqual({ state: 'revoking', grant: 'pending', entry: 'ended' }))
  })

  it('control: both halves ended: revoked', async () => {
    const { record, connection } = linkedPair()
    given([{ ...record, state: 'revoked' }], [{ ...connection, revokedAt: new Date(FIXTURE_NOW).toISOString() }])
    const { result } = renderHook(() => useLinkedAgent(record.id))
    await waitFor(() => expect(result.current.status).toEqual({ state: 'revoked' }))
  })

  it('takes in the last Revoke answer for a half that has not ended', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'refused'
    await revokeLinkedAgent(l.deps, record.id)
    const stored = l.stored(record.id)
    given([stored.record], [stored.connection], l.deps.base.store)
    const { result } = renderHook(() => useLinkedAgent(record.id))
    await waitFor(() => expect(result.current.status).toEqual({ state: 'revoking', grant: 'refused', entry: 'ended' }))
  })

  it('control: after a restart (no answer kept for this store) the same records read pending for the grant', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'refused'
    await revokeLinkedAgent(l.deps, record.id)
    const stored = l.stored(record.id)
    given([stored.record], [stored.connection], {})
    const { result } = renderHook(() => useLinkedAgent(record.id))
    await waitFor(() => expect(result.current.status).toEqual({ state: 'revoking', grant: 'pending', entry: 'ended' }))
  })

  it('a record that is not linked comes alone, with no status', async () => {
    const record = agentRecord()
    given([record], [hcpConnection()])
    const { result } = renderHook(() => useLinkedAgent(record.id))
    await waitFor(() => expect(result.current.record?.id).toBe(record.id))
    expect(result.current.connection).toBeUndefined()
    expect(result.current.status).toBeUndefined()
  })

  it('an unknown id: nothing', async () => {
    given([agentRecord()], [])
    const { result } = renderHook(() => useLinkedAgent('did:key:z6MkNobody'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.record).toBeUndefined()
    expect(result.current.status).toBeUndefined()
  })
})
