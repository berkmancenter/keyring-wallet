/**
 * The mention report (backlog 3 open question B2, ruled (a) by Brendan, 2026-11-29; plan §3.6, PLAN:761, §6): how the
 * owner hears that someone else mentioned their agent in a room.
 *
 * The plugin (Section C, RM4) sends one `keyring/agent/mention-report/1.0` per author per room per hour, in place of
 * text: `{ version, member, room, count, replied }`. It is a control document in the signed envelope (`./envelope.ts`),
 * checked by `AgentControl` (`./control.ts`) like every other, and its payload is read here, by the rule of the shared
 * vector (`connected-agents/vectors/mention-report.json`, which the plugin's RM4 test reads too):
 *
 * - `member` and `room`: the names to draw, as the room shows them. Each is 1 to {@link MENTION_REPORT_NAME_MAX}
 *   characters, with no white space at either end ({@link NAME_WHITE_SPACE}: the plugin's Rust `str::trim` set, not
 *   JavaScript's `trim()`) and no character that could start a second line or reorder the line
 *   ({@link isDrawableName}). They are inert text: never resolved, never a link, never a sender.
 * - `count`: a whole number from 1 to 2^53 - 1, the mentions the report covers, answered or not.
 * - `replied`: whether the fixed reply (§3.13) was sent for them.
 * - At 1.0 any other member is refused (`extraMember`): a report carries no words of the plugin's. At a higher minor
 *   of major 1, members this reader does not know are ignored.
 *
 * Anything else is refused, with the first reason in the vector's order, and nothing is stored or drawn.
 *
 * **Drawn by Keyring, in the owner's language, never as a message from the member** ({@link mentionReportLines}): the
 * report is not a chat event, so it never enters the chat's events, its fold or the stop at 20, and it has no sender.
 * Its words are `ConnectedAgents.MentionedYouIn` (with a plural count form) and, when `replied` is true,
 * `ConnectedAgents.SentFixedReply`.
 *
 * **Kept** as keyed records, one per report (kind: the agent's record id, key: the envelope id), so a copy of one report
 * is stored once and the line survives a restart ({@link KeyedMentionReportStore}). Only the newest
 * {@link MENTION_REPORTS_KEPT} per agent are kept: the plugin promises one per author per room per hour, and nothing
 * else holds an agent that sends more to that.
 *
 * @module connected-agents/chat/mentionReport
 */
import type { Agent } from '@credo-ts/core'
import type { TFunction } from 'i18next'

import { deleteKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'

/** The members a 1.0 report has, beside `version`, in the order the vector checks them. */
const REPORT_MEMBERS = ['member', 'room', 'count', 'replied'] as const

/** The longest `member` or `room`, in characters (Unicode code points). */
export const MENTION_REPORT_NAME_MAX = 200

/** A report's payload, read: what Keyring draws. */
export interface MentionReport {
  /** The name of the member who mentioned the agent, as the room shows it. */
  member: string
  /** The name of the room the mention was in. */
  room: string
  /** How many mentions the report covers, 1 or more. */
  count: number
  /** The fixed reply was sent to the member for them. */
  replied: boolean
}

/**
 * Why a payload is not a report: the vector's reasons (`missing`, `extraMember`, `member`, `room`, `count`, `replied`),
 * and `version`, a payload whose version is not of major 1 (the envelope refuses that first, as `versionMismatch`).
 */
export type MentionReportRefusal = 'version' | 'missing' | 'extraMember' | 'member' | 'room' | 'count' | 'replied'

export type MentionReportParse = { ok: true; report: MentionReport } | { ok: false; reason: MentionReportRefusal }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The characters that count as white space at either end of a name: Unicode's White_Space property, the set Rust's
 * `char::is_whitespace` and `str::trim` use on the plugin's side (measured with rustc 1.98.1: these 25 code points and
 * no other). JavaScript's `trim()` is not used: it also strips U+FEFF and leaves U+0085, so a name could pass one side
 * and be refused by the other. Both of those are forbidden anywhere as well ({@link FORBIDDEN_IN_NAME}), so neither
 * side has to agree on whether they are white space. Inclusive ranges.
 */
export const NAME_WHITE_SPACE: readonly (readonly [number, number])[] = [
  [0x0009, 0x000d],
  [0x0020, 0x0020],
  [0x0085, 0x0085],
  [0x00a0, 0x00a0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
]

/**
 * The characters a name may not hold anywhere: the C0, DEL and C1 controls (a line break among them), U+061C, the
 * left-to-right and right-to-left marks, the line and paragraph separators, the bidirectional embeddings, overrides
 * and isolates, and U+FEFF. All but the last could draw a line Keyring did not write, or reorder the one it did.
 * U+FEFF (the zero-width no-break space) is white space to JavaScript's `trim()` and not to Rust's, so it is refused
 * wherever it stands and both sides read it the same. Written as code points, inclusive ranges, so no invisible
 * character sits in this file.
 */
const FORBIDDEN_IN_NAME: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x2028, 0x2029],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
]

const inRanges = (ranges: readonly (readonly [number, number])[], ch: string) => {
  const code = ch.codePointAt(0) as number
  return ranges.some(([from, to]) => code >= from && code <= to)
}

/**
 * A `member` or `room` Keyring may draw: see the module's rule. Its length is checked before anything else is done
 * with it: a string of more than twice {@link MENTION_REPORT_NAME_MAX} UTF-16 units has more than that many code
 * points whatever it holds, so an oversized name is refused without being read.
 */
export function isDrawableName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2 * MENTION_REPORT_NAME_MAX) return false
  const chars = [...value]
  if (chars.length > MENTION_REPORT_NAME_MAX) return false
  if (inRanges(NAME_WHITE_SPACE, chars[0]) || inRanges(NAME_WHITE_SPACE, chars[chars.length - 1])) return false
  return !chars.some((ch) => inRanges(FORBIDDEN_IN_NAME, ch))
}

/** The payload's minor, when its version is of major 1. */
function minorOf(version: unknown): number | undefined {
  if (typeof version !== 'string') return undefined
  const match = /^1\.(\d+)$/.exec(version)
  return match ? Number(match[1]) : undefined
}

/** Read a mention report's payload, refusing anything malformed (the vector's rule and order). */
export function parseMentionReport(payload: unknown): MentionReportParse {
  if (!isRecord(payload)) return { ok: false, reason: 'missing' }
  const minor = minorOf(payload.version)
  if (minor === undefined) return { ok: false, reason: 'version' }
  if (REPORT_MEMBERS.some((member) => !(member in payload))) return { ok: false, reason: 'missing' }
  if (
    minor === 0 &&
    Object.keys(payload).some((k) => k !== 'version' && !(REPORT_MEMBERS as readonly string[]).includes(k))
  )
    return { ok: false, reason: 'extraMember' }
  const { member, room, count, replied } = payload
  if (!isDrawableName(member)) return { ok: false, reason: 'member' }
  if (!isDrawableName(room)) return { ok: false, reason: 'room' }
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return { ok: false, reason: 'count' }
  if (typeof replied !== 'boolean') return { ok: false, reason: 'replied' }
  return { ok: true, report: { member, room, count, replied } }
}

/**
 * The report's lines, in the owner's language: "<member> mentioned you in <room>." (a count form when there are
 * several), then, when the fixed reply was sent, "Sent the fixed reply to <member> in <room>.". The names are drawn
 * as they are: not HTML-escaped (`escapeValue: false`, as React Native draws text, not markup) and never interpolated
 * again.
 */
export function mentionReportLines(report: MentionReport, t: TFunction): string[] {
  const names = { member: report.member, room: report.room, interpolation: { escapeValue: false } }
  const lines = [t('ConnectedAgents.MentionedYouIn', { ...names, count: report.count })]
  if (report.replied) lines.push(t('ConnectedAgents.SentFixedReply', names))
  return lines
}

/** A report as kept: the agent's record it came from, the envelope that carried it, and when this phone took it. */
export interface ReceivedMentionReport extends MentionReport {
  agentId: string
  /** The envelope's id: one report however often it arrives. */
  envelopeId: string
  /** ISO instant: when this phone took it, as a received chat message's time is. */
  at: string
}

/** Where the reports are kept: {@link KeyedMentionReportStore} in the app, {@link MemoryMentionReportStore} in tests. */
export interface MentionReportStore {
  /** Keep `report`; a second copy of one envelope replaces the first. */
  add(report: ReceivedMentionReport): Promise<void>
  /** Agent `agentId`'s reports, oldest first. */
  list(agentId: string): Promise<ReceivedMentionReport[]>
}

const RECORD_TYPE = 'keyring/agent-mention-report'

/** How many reports are kept per agent: the newest, by the time this phone took them. */
export const MENTION_REPORTS_KEPT = 100

const byTime = (a: ReceivedMentionReport, b: ReceivedMentionReport) =>
  Date.parse(a.at) - Date.parse(b.at) || (a.envelopeId < b.envelopeId ? -1 : a.envelopeId > b.envelopeId ? 1 : 0)

/** Of one agent's reports, those past the newest {@link MENTION_REPORTS_KEPT}: the ones to drop. */
const pastTheCap = (reports: ReceivedMentionReport[]) =>
  [...reports].sort(byTime).slice(0, Math.max(0, reports.length - MENTION_REPORTS_KEPT))

/**
 * The reports in the wallet's generic records (`keyedRecords`): kind the agent's record id, key the envelope id. Each
 * add drops the agent's reports past the newest {@link MENTION_REPORTS_KEPT}. Two adds at once may both drop, safely:
 * only a report past the cap is ever dropped, and a report past the cap never comes back within it (a report added
 * above it pushes it further down; one dropped above it was past the cap, so it was further down still).
 */
export class KeyedMentionReportStore implements MentionReportStore {
  public constructor(private readonly agent: Agent) {}

  public async add(report: ReceivedMentionReport): Promise<void> {
    await putKeyed(this.agent, RECORD_TYPE, report.agentId, report.envelopeId, { ...report })
    const kept = await listKeyed<ReceivedMentionReport>(this.agent, RECORD_TYPE, report.agentId)
    for (const old of pastTheCap(kept)) await deleteKeyed(this.agent, RECORD_TYPE, report.agentId, old.envelopeId)
  }

  public async list(agentId: string): Promise<ReceivedMentionReport[]> {
    return (await listKeyed<ReceivedMentionReport>(this.agent, RECORD_TYPE, agentId)).sort(byTime)
  }
}

/** The reports in memory: for tests, and a service built with no store. The same cap as the keyed store. */
export class MemoryMentionReportStore implements MentionReportStore {
  private readonly reports = new Map<string, ReceivedMentionReport>()

  public async add(report: ReceivedMentionReport): Promise<void> {
    this.reports.set(`${report.agentId} ${report.envelopeId}`, { ...report })
    for (const old of pastTheCap(await this.list(report.agentId)))
      this.reports.delete(`${old.agentId} ${old.envelopeId}`)
  }

  public async list(agentId: string): Promise<ReceivedMentionReport[]> {
    return [...this.reports.values()].filter((r) => r.agentId === agentId).sort(byTime)
  }
}
