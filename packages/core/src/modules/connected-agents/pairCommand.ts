/**
 * The pairing command a person runs on their computer, filled in for this phone: a stopgap until D63 (sign-in style
 * pairing with a number check) lets the phone start the pairing itself. Agreed by Alberto on 2026-12-02, from the
 * partner side's suggestion. TODO(D63): remove this module, `PairCommandLine`, and the `PairCommandLabel` key when D63
 * lands.
 *
 * The plugin needs `--granter-did` for now: no VTA answer names the agent entry's granter yet (AC-36), and without it
 * the agent refuses Keyring's chat introduction. The granter is the key this phone manages the VTA with, the DID My
 * devices marks "This phone".
 *
 * @module connected-agents/pairCommand
 */
import { useSyncExternalStore } from 'react'

import { vtaAgent } from '../trust-tasks/module/vtaAgent'

/** A DID that can go into a shell command as it is: `did:`, then no space, quote or shell character. */
const SHELL_SAFE_DID = /^did:[A-Za-z0-9._%:+-]+$/

/**
 * `vta-agent-memory pair --vta-did <vta> --granter-did <granter>`, or undefined when either is unknown or is not a plain
 * DID: the line is then not shown, rather than shown with a gap or with something a shell would read differently.
 */
export function pairCommand(vtaDid: string | undefined, granterDid: string | undefined): string | undefined {
  if (!vtaDid || !granterDid || !SHELL_SAFE_DID.test(vtaDid) || !SHELL_SAFE_DID.test(granterDid)) return undefined
  return `vta-agent-memory pair --vta-did ${vtaDid} --granter-did ${granterDid}`
}

const linkedVta = () => {
  const { link } = vtaAgent.getState()
  return link.kind === 'linked' ? link.vtaDid : undefined
}
const managerDid = () => vtaAgent.getState().managerDid

/** The command for the VTA this phone administers, with this phone's own key as the granter; undefined until both are known. */
export function usePairCommand(): string | undefined {
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, linkedVta)
  const granterDid = useSyncExternalStore(vtaAgent.subscribe, managerDid)
  return pairCommand(vtaDid, granterDid)
}
