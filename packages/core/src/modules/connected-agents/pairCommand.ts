/**
 * The pairing command a person runs on their computer, filled in for this phone: a stopgap until D63 (sign-in style
 * pairing with a number check) lets the phone start the pairing itself. Agreed by Alberto on 2026-12-02, from the
 * partner side's suggestion. TODO(D63): remove this module, `PairCommandRow`, and the `PairCommandShareLine` key when
 * D63 lands. The row is drawn in two places (eb, 283.x): the top of the scanner (`ConnectScanView`), and step 1 of the
 * first-time AI agents tab (`AgentListView`); the `SetupStepCommand` key goes with it.
 *
 * The plugin needs `--granter-did` for now: no VTA answer names the agent entry's granter yet (AC-36), and without it
 * the agent refuses Keyring's chat introduction. The granter is the key this phone manages the VTA with, the DID My
 * devices marks "This phone".
 *
 * @module connected-agents/pairCommand
 */
import type { TFunction } from 'i18next'
import { useSyncExternalStore } from 'react'

import { vtaAgent } from '../trust-tasks/module/vtaAgent'

/**
 * The getting-started page: installing the plugin (its steps 1 to 3) comes before the command can run at all; without
 * it the terminal answers "command not found". The page is on `main` (put there ahead of agent connect so the link
 * never misses in a shipped build), where a tester reaches it with no sign-in.
 */
export const GETTING_STARTED_URL =
  'https://github.com/berkmancenter/keyring-wallet/blob/main/docs/AGENT_CONNECT_GETTING_STARTED.md'

/** A DID that can go into a shell command as it is: `did:`, then no space, quote or shell character. */
const SHELL_SAFE_DID = /^did:[A-Za-z0-9._%:+-]+$/

/**
 * `vta-agent-memory pair --vta-did <vta> --granter-did <granter>`, or undefined when either is unknown or is not a plain
 * DID: Share is then not offered, rather than sharing a command with a gap or with something a shell would read
 * differently.
 */
export function pairCommand(vtaDid: string | undefined, granterDid: string | undefined): string | undefined {
  if (!vtaDid || !granterDid || !SHELL_SAFE_DID.test(vtaDid) || !SHELL_SAFE_DID.test(granterDid)) return undefined
  return `vta-agent-memory pair --vta-did ${vtaDid} --granter-did ${granterDid}`
}

/**
 * How the agent is started once it is paired: Claude Code with the plugin's chat channel, in the folder where the plugin
 * was added to Claude Code (the getting-started page's steps 2 and 4), never the plugin's own folder, where the agent
 * cannot start. As the plugin's README gives it (v0.8.4-fork.12); the page shows the same line.
 */
export const START_COMMAND = 'claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory'

/**
 * Rooms from v0.8.4-fork.14: the agent's own process answers room mentions in the background, with no second terminal
 * (plugin #128, plan D70). The room-only session is then optional: run by hand, it answers in a terminal of its own,
 * and with `--share-login` it signs the room session in with the owner's own Claude credential
 * (`CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token`), a choice the background answers keep. As the plugin's README
 * gives it; the getting-started page's step 6 shows the same line.
 */
export const ROOM_SESSION_COMMAND = 'vta-agent-memory room-session --share-login'

/**
 * What Share sends: three numbered steps, pair, start the agent, then the room session, each command alone on its own
 * line so that copying the line copies only the command. The step lines are in the phone's language; the commands never
 * are.
 */
export function pairShareText(command: string, t: TFunction): string {
  return [
    t('ConnectedAgents.PairShareStep1'),
    command,
    '',
    t('ConnectedAgents.PairShareStep2'),
    START_COMMAND,
    '',
    t('ConnectedAgents.PairShareStep3'),
    ROOM_SESSION_COMMAND,
  ].join('\n')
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
