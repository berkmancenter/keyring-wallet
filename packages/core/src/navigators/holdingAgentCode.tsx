import React from 'react'

import { useHoldsAgentCode } from '../modules/connected-agents/agentCodeHooks'

/**
 * A screen of the AI agents tab that a link opened from outside must not close (`agentCode.ts`): the code waits for as
 * long as it is open. Around the screen, not in it: the screens are left as they are.
 */
export function holdingAgentCode<P extends object>(Screen: React.ComponentType<P>): React.FC<P> {
  const Holding: React.FC<P> = (props) => {
    useHoldsAgentCode(true)
    return <Screen {...props} />
  }
  Holding.displayName = `HoldingAgentCode(${Screen.displayName ?? Screen.name ?? 'Screen'})`
  return Holding
}
