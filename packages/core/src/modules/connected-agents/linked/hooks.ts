/**
 * The hooks for one agent, one row (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md section 4.2):
 * the AI agents list with a linked pair as one row, and one agent's two halves for its details.
 *
 * Both read the agent-connect side through `useAgentConnections()` and the HCP side through `useHcpConnections()`, so
 * they need the HCP ports (`HcpPortsProvider`) as `useHcpConnections()` does: they are for the list with HCP on. With
 * HCP off the list stays as it is and these are not called.
 *
 * No screen uses them yet.
 *
 * @module connected-agents/linked/hooks
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'

import type { HcpConnection } from '../hcp/types'
import type { AgentConnection } from '../types'

import { KEEP_LOADED, useAgentConnections, useConnectedAgentsServices, useLoaded } from '../ConnectedAgentsProvider'
import { useHcpConnections } from '../hcp/hooks'
import { isLinkedAgentsEnabled } from './linkedFlag'
import { lastLinkedTry, subscribeLinkedTries } from './revoke'
import { aiAgentRows, linkedStatus, type AiAgentRow, type LinkedStatus } from './rows'

/** Whether each side's read has worked. */
export type AiAgentsRead = { base: 'ok' | 'failed'; hcp: 'ok' | 'failed' }

export interface AiAgentsList {
  rows: AiAgentRow[]
  /** A read of either side is running. */
  loading: boolean
  read: AiAgentsRead
  /** Read both sides again. */
  refresh: () => Promise<void>
}

const NO_RECORDS: { records: AgentConnection[]; read: boolean } = { records: [], read: false }

/**
 * The AI agents list: `aiAgentRows` over both sides, with the linked switch as it is now. An HCP connection a binding
 * joins to an agent is that agent's row, for everyone; with the switch on a linked pair is one row too, in its
 * agent-connect record's place.
 *
 * The agent-connect rows are the agents `useAgentConnections()` draws, in its order. Its views carry no link fields, so
 * the records behind them are read from the store again each time its list changes.
 *
 * `read`:
 * - `base` is `failed` when no read of the agent-connect records has worked and none is running: as
 *   `useAgentConnections()` reports it (`read` false once it stops loading), or when this hook's own read of the
 *   records fails the same way. A failed read after one that worked keeps the rows already shown, as
 *   `useAgentConnections()` does, and is not reported.
 * - `hcp` is always `ok`: `useHcpConnections()` reports no failure. A failed read there keeps the last list (empty at
 *   first) and a failed reconcile is dropped, so there is nothing to pass on.
 */
export function useAiAgentsList(): AiAgentsList {
  const services = useConnectedAgentsServices()
  const base = useAgentConnections({ namesFor: 'list' })
  const hcp = useHcpConnections()
  const loadRecords = useCallback(async () => {
    try {
      return { records: await services.listConnections(), read: true }
    } catch {
      return KEEP_LOADED
    }
  }, [services])
  const stored = useLoaded(loadRecords, NO_RECORDS)
  const refreshRecords = stored.refresh
  // The views changed (a read landed): read the records behind them again.
  useEffect(() => {
    void refreshRecords()
  }, [base.agents, refreshRecords])

  const linkedOn = isLinkedAgentsEnabled()
  const rows = useMemo(() => {
    const byId = new Map(stored.value.records.map((r) => [r.id, r] as const))
    const records = base.agents.map((view) => byId.get(view.id)).filter((r): r is AgentConnection => r !== undefined)
    return aiAgentRows(records, hcp.connections, linkedOn, services.clock())
  }, [base.agents, stored.value.records, hcp.connections, linkedOn, services])

  const baseFailed = (!base.loading && !base.read) || (!stored.loading && !stored.value.read)
  const refreshBase = base.refresh
  const refreshHcp = hcp.refresh
  const refresh = useCallback(async () => {
    await Promise.all([refreshBase(), refreshHcp()])
    await refreshRecords()
  }, [refreshBase, refreshHcp, refreshRecords])
  return {
    rows,
    loading: base.loading || hcp.loading || stored.loading,
    read: { base: baseFailed ? 'failed' : 'ok', hcp: 'ok' },
    refresh,
  }
}

export interface LinkedAgent {
  /** The agent-connect record; undefined until it is read, or when there is none. */
  record?: AgentConnection
  /** The HCP connection, only when the two are a linked pair (and the switch is on). */
  connection?: HcpConnection
  /** Both halves' one status, only for a linked pair (with `connection`). */
  status?: LinkedStatus
  loading: boolean
  refresh: () => Promise<void>
}

/**
 * One agent, by its agent-connect record's id, for its details. For a linked pair: both records and their one status
 * (`linkedStatus`), which takes in the last combined Revoke's answer for each half that has not ended. A record that is
 * not linked comes alone, with no status: its own details draw it. After a restart that answer is gone, and each half
 * reads from its record: ended, or `pending`.
 */
export function useLinkedAgent(agentId: string): LinkedAgent {
  const services = useConnectedAgentsServices()
  const { rows, loading, refresh } = useAiAgentsList()
  const store = services.revokeDeps.store
  const lastTry = useSyncExternalStore(subscribeLinkedTries, () => lastLinkedTry(store, agentId))
  const row = rows.find((r) => r.kind !== 'hcp' && r.record.id === agentId)
  if (!row || row.kind === 'hcp') return { loading, refresh }
  if (row.kind === 'base') return { record: row.record, loading, refresh }
  return {
    record: row.record,
    connection: row.connection,
    status: linkedStatus(row.record, row.connection, new Date(services.clock()), lastTry),
    loading,
    refresh,
  }
}
