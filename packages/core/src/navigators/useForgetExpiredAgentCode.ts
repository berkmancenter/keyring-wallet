import { useEffect } from 'react'

import { dropExpiredAgentCode } from '../modules/connected-agents/agentCode'

/**
 * Forgets an agent code that waited too long (`agentCode.ts`) when the wallet locks and when it is unlocked again: the
 * tabs are drawn only while it is unlocked, so locking is their end, and a lock that keeps them is `unlocked` turning.
 */
export function useForgetExpiredAgentCode(unlocked: boolean): void {
  useEffect(() => {
    dropExpiredAgentCode()
    return () => dropExpiredAgentCode()
  }, [unlocked])
}
