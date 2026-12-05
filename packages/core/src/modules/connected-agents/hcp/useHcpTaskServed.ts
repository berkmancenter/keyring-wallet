/**
 * Whether the VTA this phone administers lists one Trust Task type, asked the way `hcpServed.ts` asks about the lane:
 * the agent's own task list (`vtaAgent.servedTypes`, Trust Task discovery) for the VTA `useHcpLane` names.
 *
 * Fails closed: `false` while the list is being read, with no VTA or no wallet agent, when the list cannot be read
 * (nothing listed, an error), and when the answer in hand is for another VTA or another task. Only a list that names
 * `task` answers `true`. Asked again when the VTA, the agent or the task changes.
 *
 * @module connected-agents/hcp/useHcpTaskServed
 */
import { useEffect, useState, useSyncExternalStore } from 'react'

import { useAppAgent } from '../../../utils/agent'
import { vtaAgent } from '../../trust-tasks/module/vtaAgent'
import { administeredVtaDid } from '../ConnectedAgentsRoot'

const administeredVta = () => administeredVtaDid(vtaAgent.getState())

type Answer = { vtaDid: string; task: string; served: boolean }

export function useHcpTaskServed(task: string): boolean {
  const { agent } = useAppAgent()
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
  const [answer, setAnswer] = useState<Answer | undefined>()
  useEffect(() => {
    if (!agent || !vtaDid) return
    let live = true
    const keep = (served: boolean) => live && setAnswer({ vtaDid, task, served })
    vtaAgent.servedTypes(agent).then(
      (types) => keep(!!types && types.includes(task)),
      () => keep(false)
    )
    return () => {
      live = false
    }
  }, [agent, vtaDid, task])
  return !!agent && !!answer && answer.vtaDid === vtaDid && answer.task === task && answer.served
}
