/**
 * The AI agents this phone lists on its own screen, as My devices needs them (`devicesOfTheOwner`): by the device each
 * registered and by its keys. My devices leaves those rows to the AI agents screen, where each is managed.
 *
 * Nothing is listed, so My devices hides nothing, when agent connect is switched off (there is then no AI agents
 * screen to find them on) or when the records cannot be read: a row is hidden only on a successful read that names it.
 *
 * @module connected-agents/listedAgents
 */
import type { Agent } from '@credo-ts/core'

import type { ListedAiAgents } from '../trust-tasks/module/vtaDevices'
import { isAgentConnectEnabled } from './agentConnectFlag'
import { AgentConnectionStore } from './store'

const NONE: ListedAiAgents = { deviceIds: new Set(), dids: new Set() }

export async function listedAiAgents(agent: Agent): Promise<ListedAiAgents> {
  if (!isAgentConnectEnabled()) return NONE
  try {
    const records = await new AgentConnectionStore(agent).list()
    const deviceIds = new Set<string>()
    const dids = new Set<string>()
    for (const record of records) {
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
