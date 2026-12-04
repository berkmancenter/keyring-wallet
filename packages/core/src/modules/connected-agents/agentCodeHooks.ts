/**
 * What the AI agents tab's screens say of themselves to a code that arrives meanwhile (`agentCode.ts`).
 *
 * @module connected-agents/agentCodeHooks
 */
import { useEffect } from 'react'

import { connectOpened, holdAgentCode } from './agentCode'

/** A Connect screen, for as long as its connect runs: not one that is done, failed, expired or refused. */
export function useConnectRunning(running: boolean): void {
  useEffect(() => (running ? connectOpened() : undefined), [running])
}

/** Something open that a code must not take the place of, for as long as it is. */
export function useHoldsAgentCode(open: boolean): void {
  useEffect(() => (open ? holdAgentCode() : undefined), [open])
}
