/**
 * Mentions and the agent mark (plan §3.6, step 7.14; backlog 3, fb-P1d).
 *
 * - **A mention is `@` and the agent's whole handle**, matched case-insensitively at word boundaries, never by the
 *   agent's name alone (§3.6). The composer only inserts `"@handle "`; `useRoomSend` finds the mentioned agents in the
 *   body itself, so `onSend`'s signature does not change.
 * - **`mentions` on the wire** is the DIDs of the mentioned agents, sealed into a record's body only where the room's
 *   profile lists `mentions` ({@link mentionsMember}); `requirePermitted` refuses it anywhere else
 *   (`GOVERNED_BODY_MEMBERS`). **Decided here (the brief's):** it lists only the owner's own agents in this room whose
 *   handle is in the text: Keyring knows another party's agent's DID only from a verified delegation, which no room
 *   carries yet.
 * - **The mark:** a post whose author is one of the owner's agents is drawn as an agent's ({@link markOwnAgents}).
 *   The author is `createdBy` where present, else `author`; the agents are every record but `pairing` and
 *   `notFinished` (a revoked agent's posts are still an agent's).
 *
 * @module connected-agents/rooms/mentions
 */
import { useCallback } from 'react'

import type { Identity, RecordFeatures } from '../../rooms/types'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { useLoaded, useOptionalConnectedAgentsServices } from '../ConnectedAgentsProvider'
import type { AgentConnection } from '../types'

/** The text that mentions an agent: `@` and its whole handle. */
export function mentionText(handle: string): string {
  return `@${handle}`
}

/**
 * Insert a mention at `cursor` (clamped to the text): `"@handle "`. An `@` word being typed just before the cursor (the
 * one that opened the suggestions, `@` or `@no`) is replaced by it; otherwise a space goes before it when the character
 * before is not one. No space goes after it when the text after already starts with one. Answers the new text and the
 * cursor after the mention and its space.
 */
export function insertMention(text: string, cursor: number, handle: string): { text: string; cursor: number } {
  const at = Math.max(0, Math.min(cursor, text.length))
  const typed = /(^|\s)@[^\s@]*$/.exec(text.slice(0, at))
  const start = typed ? at - typed[0].length + typed[1].length : at
  const before = text.slice(0, start)
  const after = text.slice(at)
  const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : ''
  const trail = /^\s/.test(after) ? '' : ' '
  const inserted = `${lead}${mentionText(handle)}${trail}`
  const cursorAfter = start + inserted.length + (trail ? 0 : 1)
  return { text: before + inserted + after, cursor: cursorAfter }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The DIDs of the agents `text` mentions: `@` and the whole handle, case-insensitively, at word boundaries (the
 * character before `@` and the one after the handle are neither a letter, a mark, a digit, `_`, `-` nor `@`). Each
 * once, in the agents' order.
 */
export function mentionedAgents(
  text: string,
  agents: readonly Pick<AgentConnection, 'agentDid' | 'handle'>[]
): string[] {
  const found: string[] = []
  for (const agent of agents) {
    if (!agent.handle || found.includes(agent.agentDid)) continue
    const pattern = new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}_@-])@${escape(agent.handle)}(?![\\p{L}\\p{M}\\p{N}_@-])`, 'iu')
    if (pattern.test(text)) found.push(agent.agentDid)
  }
  return found
}

/** The body member for these DIDs: present only when there are some and the room's profile lists `mentions`. */
export function mentionsMember(dids: readonly string[], features: RecordFeatures): { mentions?: string[] } {
  if (dids.length === 0 || !features.canSeal || !features.listed.includes('mentions')) return {}
  return { mentions: [...dids] }
}

/** The DIDs whose posts are drawn as the owner's agents': every record's current key but `pairing` and `notFinished`. */
export function ownAgentDids(records: readonly AgentConnection[]): ReadonlySet<string> {
  return new Set(records.filter((r) => r.state !== 'pairing' && r.state !== 'notFinished').map((r) => r.agentDid))
}

/**
 * The items with `byAgent` set where their author (`createdBy` where present, else `author`) is one of `dids`. An item
 * already marked, or not by one of them, is kept as it is; with nothing to mark, the same array is answered.
 */
export function markOwnAgents<T extends { byAgent: boolean; author?: Identity; createdBy?: Identity }>(
  items: T[],
  dids: ReadonlySet<string>
): T[] {
  if (dids.size === 0) return items
  let changed = false
  const out = items.map((item) => {
    const by = (item.createdBy ?? item.author)?.did
    if (item.byAgent || !by || !dids.has(by)) return item
    changed = true
    return { ...item, byAgent: true }
  })
  return changed ? out : items
}

const NO_DIDS: ReadonlySet<string> = new Set()

/** The owner's agents' DIDs, for the mark. Empty with `isAgentRoomsEnabled()` false or outside a provider. */
export function useOwnAgentDids(): ReadonlySet<string> {
  const services = useOptionalConnectedAgentsServices()
  const on = isAgentRoomsEnabled()
  const load = useCallback(async () => {
    if (!on || !services) return NO_DIDS
    try {
      const dids = ownAgentDids(await services.listConnections())
      // The same empty set while there are none, so a consumer's effect does not rerun for nothing.
      return dids.size > 0 ? dids : NO_DIDS
    } catch {
      return NO_DIDS
    }
  }, [services, on])
  return useLoaded(load, NO_DIDS).value
}
