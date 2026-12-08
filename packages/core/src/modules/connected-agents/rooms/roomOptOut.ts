/**
 * A member's opt-out of agents' context in a room (step R6 of the room reads proposal,
 * docs/plans/agent-connect-plan/2026-12-07-bam.md sections 4.2 and 5.4): "Keep my messages out of agents' context in
 * this room".
 *
 * **The record** (defined here; the plugin reads it, `vectors/room-agent-context-opt-out-1.0.json`): a room record of
 * kind `agentContextOptOut` written by the member, with `cleartext` `{ kind: "agentContextOptOut", agentContext:
 * "exclude" }` to opt out or `"include"` to opt back in (plus `writtenAt` where the profile lists it), and a visible
 * sentence as its text. A new record at each change, only where the room's profile lists `kind`,
 * `agentContextOptOut` and `agentContext`. The member is its host `createdBy`.
 *
 * **Reading** ({@link optedOutOf}): per author the newest record (host `createdAt` as an instant, then `version`, then
 * `key`); opted out unless that record says exactly `include`. Keyring sends the result in each room offer's `optedOut`;
 * the plugin applies the same reading to records it sees after its baseline.
 *
 * Nothing here runs unless the room reads switch is on (`roomReadsFlag.ts`).
 *
 * @module connected-agents/rooms/roomOptOut
 */

/** The opt-out record's kind. */
export const OPT_OUT_KIND = 'agentContextOptOut'
/** The member that says in or out, on the opt-out record and, as `exclude`, on a single post. */
export const AGENT_CONTEXT_MEMBER = 'agentContext'

/** A host answer as the reader takes it: the latest version of one key. */
export type OptOutRecord = {
  key: string
  version: number
  createdBy?: unknown
  createdAt?: unknown
  cleartext?: unknown
}

/** The members an opt-out record carries for a choice (the writer adds `writtenAt` where the profile lists it). */
export const optOutMembers = (exclude: boolean) => ({
  kind: OPT_OUT_KIND,
  [AGENT_CONTEXT_MEMBER]: exclude ? 'exclude' : 'include',
})

/** Whether a room's profile listing takes the opt-out record. */
export const listsOptOut = (listed: readonly string[]): boolean =>
  ['kind', OPT_OUT_KIND, AGENT_CONTEXT_MEMBER].every((m) => listed.includes(m))

const instant = (value: unknown): number => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isNaN(ms) ? -Infinity : ms
}

const newer = (a: OptOutRecord, b: OptOutRecord): boolean => {
  const ta = instant(a.createdAt)
  const tb = instant(b.createdAt)
  if (ta !== tb) return ta > tb
  if (a.version !== b.version) return a.version > b.version
  return a.key > b.key
}

/** The DIDs of the members opted out, sorted, from a room's records (see the module's reading rule). */
export function optedOutOf(records: readonly OptOutRecord[]): string[] {
  const newest = new Map<string, OptOutRecord>()
  for (const r of records) {
    const body = r.cleartext
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue
    if ((body as Record<string, unknown>).kind !== OPT_OUT_KIND) continue
    if (typeof r.createdBy !== 'string' || r.createdBy === '') continue
    const kept = newest.get(r.createdBy)
    if (!kept || newer(r, kept)) newest.set(r.createdBy, r)
  }
  return [...newest]
    .filter(([, r]) => (r.cleartext as Record<string, unknown>)[AGENT_CONTEXT_MEMBER] !== 'include')
    .map(([did]) => did)
    .sort()
}
