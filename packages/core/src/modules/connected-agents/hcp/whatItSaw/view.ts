/**
 * "What my agent saw" (C4; backlog brief, section B part 3, "The view"): what one agent read and what happened to
 * its grant, from the audit read and the summary read, as a view model. Copy keys and parameters only, with times as
 * ISO-8601 instants and labels as label keys: formatting a time and choosing the language are the screen's job
 * ({@link hcpWhatItSawText} is for tests and for whoever moves the copy into the localization files).
 *
 * @module connected-agents/hcp/whatItSaw/view
 */
import type { HcpCopyLanguage } from '../copy'
import { onHcpFailure, type HcpCallFailure, type HcpCallOutcome } from '../vtaPort'
import type { HcpAuditEvent, HcpAuditRead } from './audit'
import { whatItSawText, type WhatItSawCopyKey } from './copy'
import {
  HCP_CATEGORY_LABELS,
  HCP_PURPOSE_LABELS,
  hcpCategoryLabel,
  hcpListForm,
  hcpPurposeLabel,
  type HcpCategoryLabel,
  type HcpPurposeLabel,
} from './labels'
import type { HcpClientSummary } from './summary'

/** One note a read disclosed, by the entry's id and the version read: what the person's own `entries/get` names. */
export interface WhatItSawNote {
  entryId: string
  version: number
}

/** The one key of a note read at a version: the same for every row and read that disclosed it. */
export const whatItSawNoteKey = (note: WhatItSawNote): string => `${note.version} ${note.entryId}`

/** How many of an opened read's notes are fetched and shown at first; "Show all" fetches and shows the rest. */
export const WHAT_IT_SAW_NOTES_FIRST = 5

/**
 * The notes shown of an opened read: the first {@link WHAT_IT_SAW_NOTES_FIRST}, or all of them once "Show all" was
 * pressed. What is shown is what is fetched: nothing past these.
 */
export const whatItSawNotesShown = (notes: readonly WhatItSawNote[], all: boolean): readonly WhatItSawNote[] =>
  all ? notes : notes.slice(0, WHAT_IT_SAW_NOTES_FIRST)

/**
 * A read's notes, when its `disclosed` names any by both `entryId` and `version`: references only, fetched by the
 * screen when the person opens the read, never with the list.
 */
type ReadNotes = { notes?: WhatItSawNote[] }

/**
 * Set only on a read row that shares its title and minute with another (a site that asked two questions in one visit),
 * so the person can tell them apart: this is the `n`th, oldest first, of the `of` that match, and `noteCount` is how
 * many notes this one read (when it read any). Never the question: it does not reach the VTA.
 */
export type ReadClash = { clash?: { n: number; of: number; noteCount?: number } }

export type WhatItSawRow =
  | ({
      key: 'WhatItSawRead'
      params: { category: HcpCategoryLabel; purpose: HcpPurposeLabel; time: string }
    } & ReadNotes &
      ReadClash)
  | ({ key: 'WhatItSawReadOther'; params: { category: HcpCategoryLabel; time: string } } & ReadNotes & ReadClash)
  | { key: GrantEventKey; params: { time: string } }

type GrantEventKey = 'WhatItSawConnected' | 'WhatItSawRevoked' | 'WhatItSawTold' | 'WhatItSawNotTold'

export type WhatItSawSummaryLine =
  | { key: 'WhatItSawSummary'; params: { n: number; categories: HcpCategoryLabel[]; last: string; until: string } }
  | { key: 'WhatItSawSummaryOne'; params: { categories: HcpCategoryLabel[]; last: string; until: string } }
  | { key: 'WhatItSawSummaryNoUntil'; params: { n: number; categories: HcpCategoryLabel[]; last: string } }
  | { key: 'WhatItSawSummaryOneNoUntil'; params: { categories: HcpCategoryLabel[]; last: string } }

export interface HcpWhatItSawView {
  /** "What "<name>" saw". */
  title: { key: 'WhatItSawTitle'; params: { name: string } }
  /** From the summary entry; absent when there is none, or it counts no retrievals. */
  summaryLine?: WhatItSawSummaryLine
  /** Newest first. */
  rows: WhatItSawRow[]
  /** "It hasn't read anything yet.": the audit read answered in full and holds no read. */
  empty?: { key: 'WhatItSawEmpty' }
  /**
   * "We can't tell yet what it has read.": the agent's grant is not known (none learnt yet, or none could be told
   * apart). Then there are no rows, no summary line and no `empty`: the summary read is not by grant, so showing it
   * beside an empty list, or "hasn't read anything" for a list that was never filtered right, would be untrue.
   */
  unknown?: { key: 'WhatItSawUnknown' }
  /** "Showing the earliest 500.": the audit read stopped at the maximum with more left. */
  more?: { key: 'WhatItSawMore' }
  /**
   * Either read failed. A refusal wins over an unreachable VTA, so the screen never offers a retry that would meet
   * the same refusal. The view still shows whatever was read.
   */
  error?: { key: 'WhatItSawUnreachable' } | { key: 'WhatItSawRefused' }
}

/**
 * The view, or `off` when either read found the HCP flags off. No copy for `off`, on purpose: with the flags off the
 * screen is not reachable, so a string here would only show when something is already wrong.
 */
export type HcpWhatItSawResult = HcpWhatItSawView | { off: true }

/**
 * The agent the view is about: the name the person gave, and the grants that are this agent's. No grant (`[]`) means
 * the agent's grant is not known, not that it has none: the view then says it cannot tell yet.
 */
export interface HcpWhatItSawAgent {
  name: string
  grantIds: readonly string[]
}

type Failure = 'refused' | 'unreachable' | 'off'

const failureOf = (failure: HcpCallFailure): Failure =>
  onHcpFailure<Failure>(failure, { refused: () => 'refused', unreachable: () => 'unreachable', off: () => 'off' })

/**
 * The row of each grant event. `revocation.notified` is logged on delivery and on abandonment alike (HCP 6.2.3), so
 * its row depends on `data.outcome` (HCP 8.2): only `delivered` is told. An abandoned notice, one with no outcome,
 * or one with an outcome this view does not know is not told, so the view never claims a delivery it cannot see.
 */
const EVENT_ROWS: Record<string, (event: HcpAuditEvent) => GrantEventKey> = {
  'grant.issued': () => 'WhatItSawConnected',
  'grant.revoked': () => 'WhatItSawRevoked',
  // TODO: WhatItSawNotTold's words are proposed (PROPOSED_COPY, WO-24); not in the plan yet.
  'revocation.notified': (event) => (event.outcome === 'delivered' ? 'WhatItSawTold' : 'WhatItSawNotTold'),
}

/** The notes a read disclosed, each once, in the log's order: only items naming both an entry and a version. */
function notesOf(event: HcpAuditEvent): WhatItSawNote[] {
  const notes = new Map<string, WhatItSawNote>()
  for (const d of event.disclosed ?? []) {
    if (d.entryId === undefined || d.version === undefined) continue
    const note = { entryId: d.entryId, version: d.version }
    if (!notes.has(whatItSawNoteKey(note))) notes.set(whatItSawNoteKey(note), note)
  }
  return [...notes.values()]
}

/**
 * The rows of one event. `context.read` gives one row per category (one `other` row if it names none), each carrying
 * the read's notes when it names any (a read over two categories gives two rows that open the same notes); the three
 * grant events one row each; every other event type none, as the brief decides: they belong to other features.
 */
function rowsOf(event: HcpAuditEvent): WhatItSawRow[] {
  const time = event.timestamp
  if (event.eventType === 'context.read') {
    const purpose = hcpPurposeLabel(event.purpose)
    const categories = event.categories.length > 0 ? event.categories : ['']
    const notes = notesOf(event)
    const withNotes = notes.length > 0 ? { notes } : {}
    return categories.map((c): WhatItSawRow => {
      const category = hcpCategoryLabel(c)
      return purpose
        ? { key: 'WhatItSawRead', params: { category, purpose, time }, ...withNotes }
        : { key: 'WhatItSawReadOther', params: { category, time }, ...withNotes }
    })
  }
  const key = Object.prototype.hasOwnProperty.call(EVENT_ROWS, event.eventType)
    ? EVENT_ROWS[event.eventType](event)
    : undefined
  return key ? [{ key, params: { time } }] : []
}

/**
 * Marks the read rows that look the same to the person: the same row kind, category, purpose and minute. Rows are newest
 * first, so the oldest of a group is read 1. A row that matches no other is left as it is.
 */
function markClashes(rows: WhatItSawRow[]): WhatItSawRow[] {
  const groups = new Map<string, number[]>()
  rows.forEach((row, i) => {
    if (row.key !== 'WhatItSawRead' && row.key !== 'WhatItSawReadOther') return
    const minute = Math.floor(Date.parse(row.params.time) / 60_000)
    const purpose = row.key === 'WhatItSawRead' ? row.params.purpose : ''
    const id = JSON.stringify([row.key, row.params.category, purpose, Number.isNaN(minute) ? row.params.time : minute])
    groups.set(id, [...(groups.get(id) ?? []), i])
  })
  const out = [...rows]
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue
    indexes.forEach((i, position) => {
      const row = rows[i] as Extract<WhatItSawRow, { key: 'WhatItSawRead' | 'WhatItSawReadOther' }>
      const noteCount = row.notes?.length ?? 0
      out[i] = {
        ...row,
        clash: { n: indexes.length - position, of: indexes.length, ...(noteCount > 0 ? { noteCount } : {}) },
      }
    })
  }
  return out
}

function summaryLineOf(entry: HcpClientSummary | undefined, now: Date): WhatItSawSummaryLine | undefined {
  if (!entry || entry.retrievals === 0) return undefined
  const categories = [...new Set(entry.categories.map(hcpCategoryLabel))]
  const last = entry.lastAt
  const n = entry.retrievals
  const until = entry.usableUntil
  if (until !== null && Date.parse(until) > now.getTime()) {
    return n === 1
      ? { key: 'WhatItSawSummaryOne', params: { categories, last, until } }
      : { key: 'WhatItSawSummary', params: { n, categories, last, until } }
  }
  return n === 1
    ? { key: 'WhatItSawSummaryOneNoUntil', params: { categories, last } }
    : { key: 'WhatItSawSummaryNoUntil', params: { n, categories, last } }
}

/**
 * The view of what one agent saw. Only events whose `grantId` is one of `agent.grantIds` give rows: the client's VID
 * filters the read, and the grant filters it again, so a second grant of the same client under another name is not
 * mixed in. `now` decides whether `usableUntil` has passed.
 */
export function hcpWhatItSawView(
  agent: HcpWhatItSawAgent,
  audit: HcpAuditRead,
  summary: HcpCallOutcome<HcpClientSummary | undefined>,
  now: Date
): HcpWhatItSawResult {
  const failures = [audit.failure, summary.ok ? undefined : summary]
    .filter((f): f is HcpCallFailure => f !== undefined)
    .map(failureOf)
  if (failures.includes('off')) return { off: true }

  if (agent.grantIds.length === 0) {
    const unknown: HcpWhatItSawView = {
      title: { key: 'WhatItSawTitle', params: { name: agent.name } },
      rows: [],
      unknown: { key: 'WhatItSawUnknown' },
    }
    if (failures.includes('refused')) unknown.error = { key: 'WhatItSawRefused' }
    else if (failures.includes('unreachable')) unknown.error = { key: 'WhatItSawUnreachable' }
    return unknown
  }

  const grants = new Set(agent.grantIds)
  const events = audit.events
    .filter((e) => e.grantId !== null && grants.has(e.grantId))
    .map((e, order) => ({ e, order, at: Date.parse(e.timestamp) }))
    // Newest first; events at the same instant keep the log's order reversed, as a newest-first list would.
    .sort((a, b) => b.at - a.at || b.order - a.order)
  const rows = markClashes(events.flatMap(({ e }) => rowsOf(e)))

  const view: HcpWhatItSawView = { title: { key: 'WhatItSawTitle', params: { name: agent.name } }, rows }
  const summaryLine = summaryLineOf(summary.ok ? summary.value : undefined, now)
  if (summaryLine) view.summaryLine = summaryLine
  const hasRead = rows.some((r) => r.key === 'WhatItSawRead' || r.key === 'WhatItSawReadOther')
  if (!hasRead && audit.failure === undefined) view.empty = { key: 'WhatItSawEmpty' }
  if (audit.cut) view.more = { key: 'WhatItSawMore' }
  if (failures.includes('refused')) view.error = { key: 'WhatItSawRefused' }
  else if (failures.includes('unreachable')) view.error = { key: 'WhatItSawUnreachable' }
  return view
}

type Line = { key: WhatItSawCopyKey; params?: Record<string, unknown> }

/**
 * One line of the view as text in `lang`: label keys become their labels (`categories` in the language's list
 * form), numbers become digits, and times stay ISO-8601 (the screen formats them).
 */
export function hcpWhatItSawText(line: Line, lang: HcpCopyLanguage): string {
  const params: Record<string, string> = {}
  for (const [name, value] of Object.entries(line.params ?? {})) {
    if (name === 'category') params[name] = HCP_CATEGORY_LABELS[value as HcpCategoryLabel][lang]
    else if (name === 'categories')
      params[name] = hcpListForm(
        (value as HcpCategoryLabel[]).map((c) => HCP_CATEGORY_LABELS[c][lang]),
        lang
      )
    else if (name === 'purpose') params[name] = HCP_PURPOSE_LABELS[value as HcpPurposeLabel][lang]
    else params[name] = String(value)
  }
  return whatItSawText(line.key, lang, params)
}
