/**
 * "Posts it was shown here" (room reads R6; docs/plans/agent-connect-plan/2026-12-07-bam.md sections 4.2 and 8.5): what
 * the owner's agent was shown of a room, as the agent reports it. Keys, authors and times only: **never a post's text**.
 *
 * The plugin (step R4, `src/connect/room_read_log.rs`) keeps one line each time the agent is given other members' posts
 * of an offered room, and sends what it logged to the chat that offered the room, batched, as
 * `keyring/agent/room-read-report/1.0`: payload `{ version, entries }`, at most {@link ROOM_READ_REPORT_MAX_ENTRIES}
 * entries, each `{ roomId, shownAt, records: [{ key, version, author }], grantId?, mentionKey? }` (`grantId` and
 * `mentionKey` are absent for the private chat's recall). Its envelope id is fixed per pairing and last line, so a
 * stop between queueing and moving its cursor sends the same batch twice, with the same id: it is kept once.
 *
 * - **Read** by {@link parseRoomReadReport}: anything malformed is refused whole, with the first reason, and nothing is
 *   kept. Only the members named above are copied out of an entry and a record: anything else the payload carries
 *   (text among it) is never kept, so the screen cannot show it.
 * - **Kept** as keyed records under `keyring/room-reads` (the type the switch's class-room answer uses), kind
 *   `read-log:<agent record id>`, key the envelope id. The newest {@link ROOM_READ_REPORTS_KEPT} reports per agent are
 *   kept.
 * - **Read back** per agent and room by {@link RoomReadLogStore.list}: one row per post shown, newest first.
 *
 * Received only with the room reads switch on (`chat/control.ts`).
 *
 * @module connected-agents/rooms/roomReadLog
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'

/** The most entries one report carries (the plugin's `MAX_ENTRIES_PER_REPORT`). */
export const ROOM_READ_REPORT_MAX_ENTRIES = 50
/** The most posts one entry may list: a room turn's window is far smaller; this only bounds what is kept. */
export const ROOM_READ_ENTRY_MAX_RECORDS = 200
/** How many reports are kept per agent: the newest, by the time this phone took them. */
export const ROOM_READ_REPORTS_KEPT = 200
/** The longest id (room, key, author, grant, mention) kept, in UTF-16 units. */
const ID_MAX = 512

/** One post the agent was shown: its key, version and author. No text. */
export interface RoomReadShownRecord {
  key: string
  version: number
  author: string
}

/** One time the agent was shown posts of a room. */
export interface RoomReadEntry {
  roomId: string
  /** ISO instant, as the plugin wrote it. */
  shownAt: string
  records: RoomReadShownRecord[]
  /** The read grant they were shown under; absent for the private chat's recall. */
  grantId?: string
  /** The mention they were shown with; absent for recall. */
  mentionKey?: string
}

export type RoomReadReportRefusal = 'version' | 'missing' | 'entries' | 'entry'

export type RoomReadReportParse = { ok: true; entries: RoomReadEntry[] } | { ok: false; reason: RoomReadReportRefusal }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= ID_MAX && value.trim() === value

function readRecord(value: unknown): RoomReadShownRecord | undefined {
  if (!isRecord(value)) return undefined
  const { key, version, author } = value
  if (!isId(key) || !isId(author)) return undefined
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) return undefined
  // Only these three are copied: nothing else a record carries is kept.
  return { key, version, author }
}

function readEntry(value: unknown): RoomReadEntry | undefined {
  if (!isRecord(value)) return undefined
  const { roomId, shownAt, records, grantId, mentionKey } = value
  if (!isId(roomId)) return undefined
  if (typeof shownAt !== 'string' || Number.isNaN(Date.parse(shownAt))) return undefined
  if (!Array.isArray(records) || records.length === 0 || records.length > ROOM_READ_ENTRY_MAX_RECORDS) return undefined
  if (grantId !== undefined && !isId(grantId)) return undefined
  if (mentionKey !== undefined && !isId(mentionKey)) return undefined
  const read = records.map(readRecord)
  if (read.some((r) => r === undefined)) return undefined
  return {
    roomId,
    shownAt,
    records: read as RoomReadShownRecord[],
    ...(grantId !== undefined ? { grantId } : {}),
    ...(mentionKey !== undefined ? { mentionKey } : {}),
  }
}

/** Read a room read report's payload, refusing anything malformed (whole, with the first reason). */
export function parseRoomReadReport(payload: unknown): RoomReadReportParse {
  if (!isRecord(payload)) return { ok: false, reason: 'missing' }
  if (typeof payload.version !== 'string' || !/^1\.\d+$/.test(payload.version)) return { ok: false, reason: 'version' }
  if (!('entries' in payload)) return { ok: false, reason: 'missing' }
  const { entries } = payload
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > ROOM_READ_REPORT_MAX_ENTRIES)
    return { ok: false, reason: 'entries' }
  const read = entries.map(readEntry)
  if (read.some((e) => e === undefined)) return { ok: false, reason: 'entry' }
  return { ok: true, entries: read as RoomReadEntry[] }
}

/** A report as kept: the agent's record it came from, the envelope that carried it, and when this phone took it. */
export interface ReceivedRoomReadReport {
  agentId: string
  envelopeId: string
  /** ISO instant: when this phone took it. */
  at: string
  entries: RoomReadEntry[]
}

/** One row of the screen: a post the agent was shown in the room, and when. */
export interface RoomReadLogRow {
  key: string
  version: number
  author: string
  shownAt: string
  /** Set when the post was shown with a mention in the room; absent for the private chat's recall. */
  mentionKey?: string
}

/** Where the reports are kept: {@link KeyedRoomReadLogStore} in the app, {@link MemoryRoomReadLogStore} in tests. */
export interface RoomReadLogStore {
  /** Keep `report`; a second copy of one envelope replaces the first. */
  add(report: ReceivedRoomReadReport): Promise<void>
  /** The posts agent `agentId` was shown in room `roomId`, newest first. */
  list(agentId: string, roomId: string): Promise<RoomReadLogRow[]>
}

const RECORD_TYPE = 'keyring/room-reads'
const kindOf = (agentId: string) => `read-log:${agentId}`

const byTime = (a: ReceivedRoomReadReport, b: ReceivedRoomReadReport) =>
  Date.parse(a.at) - Date.parse(b.at) || (a.envelopeId < b.envelopeId ? -1 : a.envelopeId > b.envelopeId ? 1 : 0)

const pastTheCap = (reports: ReceivedRoomReadReport[]) =>
  [...reports].sort(byTime).slice(0, Math.max(0, reports.length - ROOM_READ_REPORTS_KEPT))

/** The rows of `reports` for `roomId`, newest first; a post shown twice at one time is one row. */
export function roomReadLogRows(reports: readonly ReceivedRoomReadReport[], roomId: string): RoomReadLogRow[] {
  const rows = new Map<string, RoomReadLogRow>()
  for (const report of reports)
    for (const entry of report.entries) {
      if (entry.roomId !== roomId) continue
      for (const r of entry.records) {
        const row: RoomReadLogRow = {
          key: r.key,
          version: r.version,
          author: r.author,
          shownAt: entry.shownAt,
          ...(entry.mentionKey !== undefined ? { mentionKey: entry.mentionKey } : {}),
        }
        rows.set(JSON.stringify([r.key, r.version, entry.shownAt]), row)
      }
    }
  return [...rows.values()].sort(
    (a, b) => Date.parse(b.shownAt) - Date.parse(a.shownAt) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )
}

/** Copy only the kept members, so a stored report holds nothing the parser did not read. */
const kept = (report: ReceivedRoomReadReport): ReceivedRoomReadReport => ({
  agentId: report.agentId,
  envelopeId: report.envelopeId,
  at: report.at,
  entries: report.entries.map((e) => ({
    roomId: e.roomId,
    shownAt: e.shownAt,
    records: e.records.map(({ key, version, author }) => ({ key, version, author })),
    ...(e.grantId !== undefined ? { grantId: e.grantId } : {}),
    ...(e.mentionKey !== undefined ? { mentionKey: e.mentionKey } : {}),
  })),
})

/** The reports in the wallet's generic records (`keyedRecords`). */
export class KeyedRoomReadLogStore implements RoomReadLogStore {
  public constructor(private readonly agent: Agent) {}

  public async add(report: ReceivedRoomReadReport): Promise<void> {
    const kind = kindOf(report.agentId)
    await putKeyed(this.agent, RECORD_TYPE, kind, report.envelopeId, { ...kept(report) })
    const all = await listKeyed<ReceivedRoomReadReport>(this.agent, RECORD_TYPE, kind)
    for (const old of pastTheCap(all)) await deleteKeyed(this.agent, RECORD_TYPE, kind, old.envelopeId)
  }

  public async list(agentId: string, roomId: string): Promise<RoomReadLogRow[]> {
    return roomReadLogRows(await listKeyed<ReceivedRoomReadReport>(this.agent, RECORD_TYPE, kindOf(agentId)), roomId)
  }
}

/** The reports in memory: for tests. The same cap as the keyed store. */
export class MemoryRoomReadLogStore implements RoomReadLogStore {
  private readonly reports = new Map<string, ReceivedRoomReadReport>()

  public async add(report: ReceivedRoomReadReport): Promise<void> {
    this.reports.set(`${report.agentId} ${report.envelopeId}`, kept(report))
    const mine = [...this.reports.values()].filter((r) => r.agentId === report.agentId)
    for (const old of pastTheCap(mine)) this.reports.delete(`${old.agentId} ${old.envelopeId}`)
  }

  public async list(agentId: string, roomId: string): Promise<RoomReadLogRow[]> {
    return roomReadLogRows(
      [...this.reports.values()].filter((r) => r.agentId === agentId),
      roomId
    )
  }
}
