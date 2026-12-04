/**
 * Polls one revoked HCP connection's notice (`useHcpNoticePoll`) while a screen that shows its notice line is open: the
 * "AI agents" list (one per revoked connection) and the HCP agent's details. Calls `onChange` when the notice it reads
 * changes ("Telling…" to "was told at <time>"), so the screen reads its records again. Draws nothing. With an
 * agent's details open over the list (a stack keeps the list mounted), both mount one for the same connection; they
 * share one poll (`useHcpNotice`), so the VTA sees one schedule, and each screen still hears of the change.
 *
 * Mount it only for a connection that is already revoked, keyed by its id: `useHcpNotice` schedules its polls only
 * when the record is revoked as it mounts.
 */
import React, { useEffect, useRef } from 'react'

import { useHcpNoticePoll } from '../../modules/connected-agents/hcp/hooks'

const HcpNoticePoll: React.FC<{ id: string; onChange: () => void }> = ({ id, onChange }) => {
  const notice = useHcpNoticePoll(id)?.notice
  // Telling becomes "revoked, waiting for the agent" with the same state: the flag is news too.
  const state =
    notice === undefined
      ? undefined
      : `${notice.state}${notice.state === 'telling' && notice.vtaRevoked ? ':vtaRevoked' : ''}`
  const seen = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (state === undefined) return
    // The first read is what the screen already shows; only a change after it is news.
    if (seen.current !== undefined && seen.current !== state) onChange()
    seen.current = state
  }, [state, onChange])
  return null
}

export default HcpNoticePoll
