/**
 * The AI agents tab's side of a code that came from outside "Connect an agent" (`agentCode.ts`): once the tab is shown
 * and its checks are in, it opens Connect with the code, or says why it cannot. Until then the code waits.
 *
 * - No VTA linked: the code waits. The tab draws its own page for that (`AgentNoVta`, with "Open My VTA").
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
  heldAgentCode,
  subscribeAgentCode,
  takeAgentCode,
} from '../../modules/connected-agents/agentCode'
import { hcpServedKnown } from '../../modules/connected-agents/hcp/hcpServed'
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
  const restored = useSyncExternalStore(vtaAgent.subscribe, linkRestored)
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
  const [refusal, setRefusal] = useState<AgentCodeRefusal>()
  useEffect(() => {
    if (!held || !shown || !restored || !vtaDid || lane === 'checking') return
    const code = takeAgentCode()
    if (!code) return
    const refuse = (): AgentCodeRefusal | undefined => {
      if (agentCodeKind(code) !== 'hcp' || lane === 'hcp') return undefined
      const known = hcpServedKnown()
      return known.vtaDid === vtaDid && known.served === 'notServed' ? 'notServed' : 'notChecked'
    }
    const why = refuse()
    setRefusal(why)
    if (!why) openConnectFor(navigation, code)
  }, [held, shown, restored, lane, vtaDid, navigation])
  const dismiss = useCallback(() => setRefusal(undefined), [])
  return { refusal, dismiss }
}
