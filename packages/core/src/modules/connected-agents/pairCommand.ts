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

/** The plugin's repository: Keyring's fork, the one its releases are made from. Never upstream's newest release. */
export const PLUGIN_REPO = 'albertoleon7794/vta-agent-memory'

/**
 * The plugin release that pairs with this build, pinned exactly: its releases are pre-releases, which GitHub's "latest"
 * never names, so an install that does not name the tag gets upstream's plugin or none. Bump it with each plugin release
 * this build is tested with (the demo baseline's tag names it).
 */
export const PLUGIN_TAG = 'v0.8.4-fork.17'

/**
 * Where `install.sh` puts the plugin: `~/.cargo/bin`. A computer without Rust has no such folder on its PATH, so a bare
 * `vta-agent-memory` would be "command not found" there; the full path runs in any terminal (measured 12-08 with a
 * fresh HOME and no Rust: the bare name was not found, the full path ran). `CARGO_HOME`, when set, moves it.
 */
export const PLUGIN_BIN = '~/.cargo/bin/vta-agent-memory'

/**
 * One line that downloads the prebuilt plugin for this computer (macOS or Linux, Apple silicon, Intel or ARM; the
 * script picks it), checks it against the release's SHA256SUMS and installs it, from {@link PLUGIN_REPO} at
 * {@link PLUGIN_TAG}: the script of that tag, and that release named, with the fork's repository on the line.
 */
export const INSTALL_COMMAND = `curl -fsSL https://raw.githubusercontent.com/${PLUGIN_REPO}/${PLUGIN_TAG}/scripts/install.sh | VTA_AGENT_MEMORY_REPO=${PLUGIN_REPO} bash -s -- --version ${PLUGIN_TAG}`

/**
 * The plugin's marketplace at the same tag, so Claude Code's copy of the plugin (its skill, hook and channel) is the
 * release's, not the repository's default branch. Measured 12-08: added this way, the marketplace is that exact commit.
 */
export const MARKETPLACE_ADD_COMMAND = `claude plugin marketplace add 'https://github.com/${PLUGIN_REPO}.git#${PLUGIN_TAG}'`

/** The plugin into Claude Code for the one folder it is run in (project scope), so only that session runs the agent. */
export const PLUGIN_INSTALL_COMMAND = 'claude plugin install vta-agent-memory@vta-agent-memory --scope project'

/**
 * Removes a marketplace of the same name added before (from a clone, or at another tag): Claude Code refuses a second
 * add from another source ("its source doesn't match …", measured 12-08), and after this the add and the install run.
 */
export const MARKETPLACE_REMOVE_COMMAND = 'claude plugin marketplace remove vta-agent-memory'

/** A DID that can go into a shell command as it is: `did:`, then no space, quote or shell character. */
const SHELL_SAFE_DID = /^did:[A-Za-z0-9._%:+-]+$/

/**
 * `vta-agent-memory pair --vta-did <vta> --granter-did <granter>`, or undefined when either is unknown or is not a plain
 * DID: Share is then not offered, rather than sharing a command with a gap or with something a shell would read
 * differently.
 */
export function pairCommand(vtaDid: string | undefined, granterDid: string | undefined): string | undefined {
  if (!vtaDid || !granterDid || !SHELL_SAFE_DID.test(vtaDid) || !SHELL_SAFE_DID.test(granterDid)) return undefined
  return `${PLUGIN_BIN} pair --vta-did ${vtaDid} --granter-did ${granterDid}`
}

/**
 * How the agent is started once it is paired: Claude Code with the plugin's chat channel, in the folder where the plugin
 * was added to Claude Code (the getting-started page's steps 2 and 4), never the plugin's own folder, where the agent
 * cannot start. As the plugin's README gives it (v0.8.4-fork.12); the page shows the same line.
 */
export const START_COMMAND = 'claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory'

/**
 * The room session, run once to log in and then closed: from then on the plugin's `serve` (started with the session
 * from {@link START_COMMAND}) answers each room mention in the background, as one headless turn that signs in with the
 * room session folder's own login (or with the owner's own credential after `--share-login`), so no second terminal is
 * kept open (the plugin's README at v0.8.4-fork.15, "Room mentions are answered in the background"). Run by its full
 * path ({@link PLUGIN_BIN}); the getting-started page's step 6 does the same.
 */
export const ROOM_SESSION_COMMAND = `${PLUGIN_BIN} room-session`

/**
 * What Share sends: four numbered steps, install the plugin, pair, start the agent, then the room session, each command
 * alone on its own line so that copying the line copies only the command. The install step comes first because the
 * rest assumes the plugin is there (Alberto, 12-08). The step lines are in the phone's language; the commands never are.
 */
export function pairShareText(command: string, t: TFunction): string {
  return [
    t('ConnectedAgents.PairShareStepInstall'),
    INSTALL_COMMAND,
    MARKETPLACE_ADD_COMMAND,
    PLUGIN_INSTALL_COMMAND,
    t('ConnectedAgents.PairShareInstallAgain'),
    MARKETPLACE_REMOVE_COMMAND,
    '',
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
