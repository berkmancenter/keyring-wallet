import React, { useEffect } from 'react'

import { connectOpened } from '../modules/connected-agents/agentCode'

/**
 * A Connect screen that says it is open for as long as it is, so a code that arrives meanwhile does not take its place
 * (`agentCode.ts`). Around the screen, not in it: the screens are left as they are.
 */
export function whileConnecting<P extends object>(Screen: React.ComponentType<P>): React.FC<P> {
  const Connecting: React.FC<P> = (props) => {
    useEffect(() => connectOpened(), [])
    return <Screen {...props} />
  }
  Connecting.displayName = `WhileConnecting(${Screen.displayName ?? Screen.name ?? 'Screen'})`
  return Connecting
}
