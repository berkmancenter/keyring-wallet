import { useEffect } from 'react'

import { dropAgentCodeAtLock, dropExpiredAgentCode } from '../modules/connected-agents/agentCode'
import { dropRemovalReasons } from '../modules/connected-agents/removals'

/**
 * An agent code that waits (`agentCode.ts`), when the wallet locks and when it is unlocked again. Locking ends a link
 * that came from outside, and any that waited too long; unlocking ends only the latter. The tabs are drawn only while it
 * is unlocked, so locking is their end; a lock that keeps them is `unlocked` turning.
 *
 * Locking also ends the reasons kept of Removes that failed unseen (`removals.ts`).
 */
export function useForgetExpiredAgentCode(unlocked: boolean): void {
  useEffect(() => {
    dropExpiredAgentCode()
    return () => {
      if (!unlocked) return dropExpiredAgentCode()
      dropAgentCodeAtLock()
      dropRemovalReasons()
    }
  }, [unlocked])
}
