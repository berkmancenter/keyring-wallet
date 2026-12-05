/**
 * The AI agents tab's side of a code that came from outside "Connect an agent" (`agentCode.ts`): once the tab is shown
 * and its checks are in, it opens Connect with the code, or says why it cannot. Until then the code waits.
 *
 * - No VTA linked: the code waits. The tab draws its own page for that (`AgentNoVta`, with "Open My VTA").
 * - Something else open on the tab (details, a new memory, a sheet): the code waits for it to close.
 * - An HCP code while the VTA is being asked whether it serves the lane: the code waits. The tab being shown again asks
 *   again after a failed ask, in the same pass as this hook's, so the lane drawn can still be the last answer's.
 * - An HCP code where the VTA's kept answer says it does not serve the lane: the VTA is asked once more, live, and the
 *   code waits for that answer. The kept answer may be from before the VTA was upgraded.
 * - An HCP code where the VTA does not serve the lane, or could not be asked: says which. It is never opened there, where
 *   it would wait for a request that does not come and then say the code expired. A fresh ask that fails leaves "does
 *   not serve it".
 * - Anything else: the path the code takes from the tab's own scanner (`openConnectFor`), whose screens make their own
 *   checks (expired, no identity, no community). Nothing is sent before the person continues there.
 *
 * @module screens/agents/useAgentCodeArrival
 */
import type { StackNavigationProp } from '@react-navigation/stack'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { administeredVtaDid } from '../../modules/connected-agents/ConnectedAgentsRoot'
import {
  agentCodeKind,
  agentCodeOnHold,
  heldAgentCode,
  subscribeAgentCode,
  takeAgentCode,
} from '../../modules/connected-agents/agentCode'
import { hcpServedKnown, recheckHcpServed, subscribeHcpServed } from '../../modules/connected-agents/hcp/hcpServed'
import type { HcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import type { MyAgentStackParams } from '../../types/navigators'
import { useAppAgent } from '../../utils/agent'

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
  const { agent } = useAppAgent()
  // The code the VTA was last asked again for: once per code.
  const askedAgainFor = useRef<object | undefined>(undefined)
  // Of the VTA it was said about, and gone with it.
  const [refused, setRefused] = useState<{ why: AgentCodeRefusal; vtaDid: string }>()
  useEffect(() => {
    if (!held || !shown || onHold || !restored || !vtaDid || lane === 'checking') return
    const hcpCode = agentCodeKind(held.code) === 'hcp'
    // Read now, not as drawn: the ask that starts with this pass is already under way.
    const known = hcpServedKnown()
    const asking = known.vtaDid === vtaDid && known.served === 'checking'
    if (hcpCode && lane !== 'hcp' && asking) return
    const notServed = known.vtaDid === vtaDid && known.served === 'notServed'
    if (hcpCode && lane !== 'hcp' && notServed && agent && askedAgainFor.current !== held) {
      askedAgainFor.current = held
      void recheckHcpServed(vtaDid, () => vtaAgent.servedTypesNow(agent))
      return
    }
    const code = takeAgentCode()
    if (!code) return
    if (hcpCode && lane !== 'hcp') {
      const why = notServed ? 'notServed' : 'notChecked'
      setRefused({ why, vtaDid })
      return
    }
    setRefused(undefined)
    openConnectFor(navigation, code)
  }, [held, onHold, shown, restored, lane, vtaDid, served, agent, navigation])
  // Gone for good with its VTA: not said again when the phone moves back to it.
  useEffect(() => setRefused((was) => (was && was.vtaDid !== vtaDid ? undefined : was)), [vtaDid])
  const dismiss = useCallback(() => setRefused(undefined), [])
  return { refusal: refused && refused.vtaDid === vtaDid ? refused.why : undefined, dismiss }
}
