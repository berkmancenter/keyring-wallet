/**
 * The AI agents tab's side of a code that came from outside "Connect an agent" (`agentCode.ts`): once the tab is shown
 * and its checks are in, it opens Connect with the code, or says why it cannot. Until then the code waits.
 *
 * - No VTA linked: the code waits. The tab draws its own page for that (`AgentNoVta`, with "Open My VTA").
 * - Something else open on the tab (details, a new memory, a sheet): the code waits for it to close.
 * - An HCP code while the VTA is being asked whether it serves the lane: the code waits. The tab being shown again asks
 *   again after a failed ask, in the same pass as this hook's, so the lane drawn can still be the last answer's.
 * - An HCP code where the VTA does not serve the lane, or could not be asked: says which. It is never opened there, where
 *   it would wait for a request that does not come and then say the code expired.
 * - Anything else: the path the code takes from the tab's own scanner (`openConnectFor`), whose screens make their own
 *   checks (expired, no identity, no community). Nothing is sent before the person continues there.
 *
 * @module screens/agents/useAgentCodeArrival
 */
import type { StackNavigationProp } from '@react-navigation/stack'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { administeredVtaDid } from '../../modules/connected-agents/ConnectedAgentsRoot'
import {
  agentCodeKind,
  agentCodeOnHold,
  heldAgentCode,
  subscribeAgentCode,
  takeAgentCode,
} from '../../modules/connected-agents/agentCode'
import { hcpServedKnown, subscribeHcpServed } from '../../modules/connected-agents/hcp/hcpServed'
import type { HcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import type { MyAgentStackParams } from '../../types/navigators'

import { openConnectFor } from './connectRoute'

/** Why a code was not opened. */
export type AgentCodeRefusal = 'notServed' | 'notChecked'

const administeredVta = () => administeredVtaDid(vtaAgent.getState())
const linkRestored = () => vtaAgent.getState().linkRestored === true

export function useAgentCodeArrival(
  navigation: Pick<StackNavigationProp<MyAgentStackParams>, 'navigate'>,
  lane: HcpLane,
  shown: boolean
): { refusal?: AgentCodeRefusal; dismiss: () => void } {
  const held = useSyncExternalStore(subscribeAgentCode, heldAgentCode)
  const onHold = useSyncExternalStore(subscribeAgentCode, agentCodeOnHold)
  const restored = useSyncExternalStore(vtaAgent.subscribe, linkRestored)
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
  const served = useSyncExternalStore(subscribeHcpServed, hcpServedKnown)
  // Of the VTA it was said about, and gone with it.
  const [refused, setRefused] = useState<{ why: AgentCodeRefusal; vtaDid: string }>()
  useEffect(() => {
    if (!held || !shown || onHold || !restored || !vtaDid || lane === 'checking') return
    const hcpCode = agentCodeKind(held.code) === 'hcp'
    // Read now, not as drawn: the ask that starts with this pass is already under way.
    const known = hcpServedKnown()
    const asking = known.vtaDid === vtaDid && known.served === 'checking'
    if (hcpCode && lane !== 'hcp' && asking) return
    const code = takeAgentCode()
    if (!code) return
    if (hcpCode && lane !== 'hcp') {
      const why = known.vtaDid === vtaDid && known.served === 'notServed' ? 'notServed' : 'notChecked'
      setRefused({ why, vtaDid })
      return
    }
    setRefused(undefined)
    openConnectFor(navigation, code)
  }, [held, onHold, shown, restored, lane, vtaDid, served, navigation])
  // Gone for good with its VTA: not said again when the phone moves back to it.
  useEffect(() => setRefused((was) => (was && was.vtaDid !== vtaDid ? undefined : was)), [vtaDid])
  const dismiss = useCallback(() => setRefused(undefined), [])
  return { refusal: refused && refused.vtaDid === vtaDid ? refused.why : undefined, dismiss }
}
