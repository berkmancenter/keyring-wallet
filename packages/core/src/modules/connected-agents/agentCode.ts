/**
 * A code for connecting an agent that reached Keyring outside "Connect an agent": the main scanner, a pasted link or a
 * link opened from outside (IN-1283). One rule for all three, asked before any other route is tried, and it acts on two
 * kinds only:
 *
 * - an HCP connect link, exactly (`readHcpConnectLink`), while the HCP switch is on;
 * - a link of the agent-connect flow, by its type, while agent connect is on.
 *
 * Everything else is not this rule's, and goes on as before. A sign-in link is never taken here, whoever it is from: the
 * VTA's own pairing code has that form, and which it is cannot be told before it is claimed.
 *
 * The code is kept for the AI agents tab, which makes its own checks (a VTA linked, the lane it serves) before it opens
 * Connect: they may still be loading, and the person may look at another tab meanwhile. It is kept in memory only, for
 * {@link AGENT_CODE_HELD_MS}, and taken once. Nothing is sent for it here.
 *
 * A link opened from outside never interrupts what the person is doing:
 * - While a Connect is open (naming, number, approval; `connectInProgress`), no new code is opened, whoever brought it:
 *   the caller says so, and the code is scanned again after.
 * - Of two codes before Connect opens, the newer one is kept, since it is what was just asked for; but a link from
 *   outside never takes the place of one the person scanned or pasted.
 *
 * @module connected-agents/agentCode
 */
import { Screens, Stacks, TabStacks } from '../../types/navigators'

import { isAgentConnectEnabled } from './agentConnectFlag'
import { readHcpConnectLink } from './hcp/connectLink'
import { isHcpEnabled } from './hcp/hcpFlag'

export type AgentCodeKind = 'hcp' | 'base'

/** How long a code waits for the AI agents tab: the one lifetime a code has (5 minutes). */
export const AGENT_CODE_HELD_MS = 5 * 60 * 1000

/** The agent-connect flow's type, absolute or as a path, at any version: Connect's own reader says what is wrong with one. */
const AGENT_CONNECT_TYPE = /^(https:\/\/link\.trustoverip\.org)?\/vti\/flow\/agent-connect\/\d/

function isAgentConnectLink(text: string): boolean {
  if (!/^https:\/\//i.test(text)) return false
  const hash = text.indexOf('#')
  if (hash < 0) return false
  const type = new URLSearchParams(text.slice(hash + 1)).get('_type')
  return type !== null && AGENT_CONNECT_TYPE.test(type)
}

/** Which kind of agent code `text` is, or undefined: not this rule's. */
export function agentCodeKind(text: string): AgentCodeKind | undefined {
  const trimmed = text.trim()
  if (isHcpEnabled() && readHcpConnectLink(trimmed)) return 'hcp'
  if (isAgentConnectEnabled() && isAgentConnectLink(trimmed)) return 'base'
  return undefined
}

/** Who brought the code: the person, by a scan or a paste, or a link opened from outside. */
export type AgentCodeFrom = 'person' | 'outside'

let held: { code: string; at: number; from: AgentCodeFrom } | undefined
const listeners = new Set<() => void>()

const set = (next: typeof held) => {
  held = next
  for (const listener of listeners) listener()
}

/** The code waiting, if any (`useSyncExternalStore`'s snapshot: the same object until it changes). */
export const heldAgentCode = () => held

export function subscribeAgentCode(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Takes the code waiting, once: undefined with none, or with one that waited too long. */
export function takeAgentCode(now: number = Date.now()): string | undefined {
  const taken = held
  if (!taken) return undefined
  set(undefined)
  const age = now - taken.at
  return age >= 0 && age <= AGENT_CODE_HELD_MS ? taken.code : undefined
}

let connecting = 0

/** A Connect screen is open, from here until the answer is called (`whileConnecting`). */
export function connectOpened(): () => void {
  connecting += 1
  let open = true
  return () => {
    if (open) connecting -= 1
    open = false
  }
}

/** Whether a Connect is in progress on the AI agents tab. */
export const connectInProgress = (): boolean => connecting > 0

/** What became of a code: not one, opened, or left because another is under way. */
export type AgentCodeOutcome = 'notOne' | 'opened' | 'busy'

/** The words for `busy`. */
export const AGENT_CODE_BUSY_KEY = 'ConnectedAgents.CodeWhileConnecting'

/** Anything that can navigate from the main stack. */
type Navigates = { navigate: (name: string, params?: object) => void }

/**
 * Opens `text` as an agent code, if it is one: keeps it and goes to the AI agents tab. Nothing is done when it is not
 * this rule's (`notOne`), or when another is under way (`busy`).
 */
export function openAgentCode(
  text: string,
  navigation: Navigates,
  from: AgentCodeFrom,
  now: number = Date.now()
): AgentCodeOutcome {
  if (!agentCodeKind(text)) return 'notOne'
  const waiting = held && now - held.at >= 0 && now - held.at <= AGENT_CODE_HELD_MS ? held : undefined
  if (connectInProgress() || (from === 'outside' && waiting?.from === 'person')) return 'busy'
  set({ code: text.trim(), at: now, from })
  navigation.navigate(Stacks.TabStack, { screen: TabStacks.MyAgentStack, params: { screen: Screens.AiAgents } })
  return 'opened'
}
