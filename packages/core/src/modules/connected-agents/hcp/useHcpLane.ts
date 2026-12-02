/**
 * Which list the AI agents tab draws (Alberto, 2026-12-02: HCP only where the VTA serves it): `hcpServed.ts` asked
 * about the VTA this phone administers, again whenever that VTA changes.
 *
 * - `'base'`: HCP off, no VTA administered, or the VTA does not serve the lane (or could not tell in time).
 * - `'hcp'`: the VTA serves the lane.
 * - `'checking'`: the answer for this VTA is not in yet (or the wallet agent has not started, so it cannot be asked):
 *   the tab shows a neutral loading state rather than a list it might replace.
 *
 * @module connected-agents/hcp/useHcpLane
 */
import { useEffect, useSyncExternalStore } from 'react'

import { useAppAgent } from '../../../utils/agent'
import { vtaAgent } from '../../trust-tasks/module/vtaAgent'
import { administeredVtaDid } from '../ConnectedAgentsRoot'

import { isHcpEnabled } from './hcpFlag'
import { checkHcpServed, hcpServedKnown, subscribeHcpServed } from './hcpServed'

export type HcpLane = 'checking' | 'hcp' | 'base'

const administeredVta = () => administeredVtaDid(vtaAgent.getState())

export function useHcpLane(): HcpLane {
  const { agent } = useAppAgent()
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
  const known = useSyncExternalStore(subscribeHcpServed, hcpServedKnown)
  const on = isHcpEnabled()
  useEffect(() => {
    if (!on || !agent || !vtaDid) return
    void checkHcpServed(vtaDid, () => vtaAgent.servedTypes(agent))
  }, [on, agent, vtaDid])
  if (!on || !vtaDid) return 'base'
  if (!agent || known.vtaDid !== vtaDid || known.served === 'checking') return 'checking'
  return known.served === 'served' ? 'hcp' : 'base'
}
