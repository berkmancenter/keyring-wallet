/**
 * The AI agents this phone lists on its own screen, as My devices needs them (`devicesOfTheOwner`): by the device each
 * registered and by its keys. My devices leaves those rows to the AI agents screen, where each is managed.
 *
 * A record counts only while its row on the AI agents screen offers Revoke or Remove, by that row's own rule
 * (`statusOf`, then `rowActions`): a device is left to that screen only when the owner can end the agent's access
 * there. A record still in `pairing` has no row. A "Revoked" row and a "Revoke not confirmed" row have no button. In
 * each of those the device stays on My devices, with its Remove: a revoked record never hides a device.
 *
 * Nothing is listed, so My devices hides nothing:
 * - when agent connect is switched off: there is then no AI agents screen to find them on;
 * - when the HCP switch is on: the AI agents screen then draws that list in place of these records
 *   (`AiAgentsScreen`), so no record here has a row on it, and every agent's device shows under My devices;
 * - when the records cannot be read: a row is hidden only on a successful read that names it.
 *
 * @module connected-agents/listedAgents
 */
import type { Agent } from '@credo-ts/core'

import type { ListedAiAgents } from '../trust-tasks/module/vtaDevices'
import { isAgentConnectEnabled } from './agentConnectFlag'
import { isHcpEnabled } from './hcp/hcpFlag'
import { isHcpServedNow } from './hcp/hcpServed'
import { rowActions } from './screens/AgentListView'
import { statusOf } from './status'
import { AgentConnectionStore } from './store'
import type { AgentConnection } from './types'

const NONE: ListedAiAgents = { deviceIds: new Set(), dids: new Set() }

/**
 * Whether the record's row offers Revoke or Remove at `now`. The row is built as the screens build it (`agentRow`):
 * what `rowActions` reads is the status, whether the grant is temporary, and whether the key changed. What the last
 * reconcile learned of the agent is not asked: "Not connected right now" offers what "Connected" offers.
 */
export function rowOffersItsEnd(record: AgentConnection, now: number): boolean {
  const status = statusOf(record, now)
  if (status === undefined) return false
  const actions = rowActions({
    id: record.id,
    name: record.name,
    status,
    temporary: record.grantType === 'temporary',
    keyChanged: record.keyChanged,
  })
  return actions.includes('revoke') || actions.includes('remove')
}

export async function listedAiAgents(agent: Agent, now: number = Date.now()): Promise<ListedAiAgents> {
  if (!isAgentConnectEnabled()) return NONE
  // The screen that would draw these rows draws the other list instead (the VTA serves the HCP lane): nothing here
  // has a row to be managed on. On a VTA without the lane the base list is drawn, and these are its rows.
  if (isHcpEnabled() && isHcpServedNow()) return NONE
  try {
    const records = await new AgentConnectionStore(agent).list()
    const deviceIds = new Set<string>()
    const dids = new Set<string>()
    for (const record of records) {
      if (!rowOffersItsEnd(record, now)) continue
      if (record.deviceId) deviceIds.add(record.deviceId)
      // Both keys: `id` is the agent's first key, `agentDid` the one it uses now (they differ after a rotation).
      if (record.id) dids.add(record.id)
      if (record.agentDid) dids.add(record.agentDid)
    }
    return { deviceIds, dids }
  } catch {
    return NONE
  }
}
