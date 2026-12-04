import { useEffect } from 'react'

import { dropAgentCodeAtLock, dropExpiredAgentCode } from '../modules/connected-agents/agentCode'

/**
 * An agent code that waits (`agentCode.ts`), when the wallet locks and when it is unlocked again. Locking ends a link
 * that came from outside, and any that waited too long; unlocking ends only the latter. The tabs are drawn only while it
 * is unlocked, so locking is their end; a lock that keeps them is `unlocked` turning.
 */
export function useForgetExpiredAgentCode(unlocked: boolean): void {
  useEffect(() => {
    dropExpiredAgentCode()
    return () => (unlocked ? dropAgentCodeAtLock() : dropExpiredAgentCode())
  }, [unlocked])
}
