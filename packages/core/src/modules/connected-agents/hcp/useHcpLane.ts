/**
 * Which list the AI agents tab draws (Alberto, 2026-12-02: HCP only where the VTA serves it): `hcpServed.ts` asked
 * about the VTA this phone administers, again whenever that VTA changes.
 *
 * - `'base'`: HCP off, no VTA administered, or the VTA does not serve the lane (or gave no list in time).
 * - `'hcp'`: the VTA serves the lane.
 * - `'checking'`: the phone's VTA link is not restored yet (so whether there is a VTA is not known), the wallet agent
 *   has not started, or the answer for this VTA is not in: the tab shows a neutral loading state rather than a list it
 *   might replace.
 *
 * `focused`: the tab is shown. Each time it is shown again, a VTA that gave no list is asked again (`hcpServed.ts`
 * bounds how often); a definite answer is not asked again on a visit. A pull to refresh asks a "notServed" VTA again,
 * live (`useHcpPullRecheck`).
 *
 * @module connected-agents/hcp/useHcpLane
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { useAppAgent } from '../../../utils/agent'
import { vtaAgent } from '../../trust-tasks/module/vtaAgent'
import { administeredVtaDid } from '../ConnectedAgentsRoot'

import { isHcpEnabled } from './hcpFlag'
import {
  checkHcpServed,
  HCP_DISCOVERY_TIMEOUT_MS,
  hcpServedKnown,
  recheckHcpServed,
  subscribeHcpServed,
} from './hcpServed'

export type HcpLane = 'checking' | 'hcp' | 'base'

const administeredVta = () => administeredVtaDid(vtaAgent.getState())
const linkRestored = () => vtaAgent.getState().linkRestored === true

export function useHcpLane(focused = true): HcpLane {
  const { agent } = useAppAgent()
  const restored = useSyncExternalStore(vtaAgent.subscribe, linkRestored)
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
  const known = useSyncExternalStore(subscribeHcpServed, hcpServedKnown)
  const on = isHcpEnabled()
  useEffect(() => {
    if (!on || !focused || !agent || !vtaDid) return
    void checkHcpServed(vtaDid, () => vtaAgent.servedTypes(agent))
  }, [on, focused, agent, vtaDid])
  if (!on) return 'base'
  // Before the link is restored "no VTA" is not known yet: the base list drawn now could be replaced by the HCP list.
  if (!restored) return 'checking'
  if (!vtaDid) return 'base'
  if (!agent || known.vtaDid !== vtaDid || known.served === 'checking') return 'checking'
  return known.served === 'served' ? 'hcp' : 'base'
}

/**
 * For a pull to refresh on the AI agents tab. Where the answer kept for this phone's VTA is "notServed", the VTA is asked
 * once more, live (`vtaAgent.servedTypesNow`), past the task list the phone kept. A VTA upgraded since then shows its
 * Memory access side after a pull, with no code scanned. What is shown stays while it is asked, so the list never goes
 * blank. A visit asks nothing more. It fails closed: no list, an error or a timeout leaves "notServed"
 * (`recheckHcpServed`).
 */
export function useHcpPullRecheck(): () => void {
  const { agent } = useAppAgent()
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
  const on = isHcpEnabled()
  return useCallback(() => {
    if (!on || !agent || !vtaDid) return
    void recheckHcpServed(vtaDid, () => vtaAgent.servedTypesNow(agent), HCP_DISCOVERY_TIMEOUT_MS, { keepShown: true })
  }, [on, agent, vtaDid])
}
