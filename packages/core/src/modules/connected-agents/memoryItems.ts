/**
 * A memory's items, read only (docs/plans/agent-connect-plan.md §3.19 "Showing memories", step 7.31 part 2), and the
 * rule for "Add to my profile" (§3.19, the bridge until the VTA serves one store).
 *
 * - {@link listMemoryItems}: every page of `vta/memory/list/0.3` with values, deleted items (tombstones), `archive/` and
 *   `credential/` keys left out, newest first.
 * - {@link itemWords}: what a row shows of a value: a value in the plugin's record shape by its `name` and the first
 *   line of its {@link profileText}, any other value by its text.
 * - {@link profileText}: what "Add to my profile" starts with: a record's `body` without the agent's own guidance (its
 *   "Why:" and "How to apply:" lines), never its `description` (the agent's recall cue).
 * - {@link addToProfileOffered}: "Add to my profile" is offered on an item only in a memory bound to one of this phone's
 *   agents, only on a fact about the person ({@link profileFact}: a `user/` key, or a value that is not a record), never
 *   on an `archive/`, `credential/`, `feedback/`, `project/` or `reference/` key, and only where the VTA serves HCP.
 * - "Add a memory", Edit and Delete (step 7.31 part 3): {@link newNoteKey}, {@link saveMemoryItem} and
 *   {@link deleteMemoryItem}, and which item gets which action ({@link editOffered}, {@link deleteOffered}).
 *
 * Nothing here logs a key, a value or a context id.
 *
 * @module connected-agents/memoryItems
 */

import { MEMORY_LIST_TASK, type MemoryPort, randomContextSuffix } from './memories'
import type { AgentConnection } from './types'

/**
 * Keys never listed and never added to the profile (§3.19): `archive/` holds the plugin's history copies, and
 * `credential/` the presented credentials of §3.15, which are the agent's and never disclosed to a site.
 */
export const HIDDEN_KEY_PREFIXES: readonly string[] = ['archive/', 'credential/']

/** Items asked for per page: values make a page heavier than a count's 500. */
export const MEMORY_ITEMS_PAGE = 200

/** The most pages read for one memory: past it (20,000 items) the listing is a failure, never a list cut short. */
export const MEMORY_ITEMS_MAX_PAGES = 100

/** One item as the memory's screen shows it: the key (never shown), its words, and its last write. */
export type MemoryItemView = {
  key: string
  /** The record's `name`, for a value in the plugin's record shape; absent for any other value. */
  title?: string
  /** The first line of the record's {@link profileText} (its name when that is empty), or the value's text. */
  text: string
  /** Present only on a value in the plugin's record shape. */
  record?: true
  /** A record's {@link profileText}, what "Add to my profile" starts with; any other value starts with its `text`. */
  profileText?: string
  /** The write that produced this version, as the VTA gives it (ISO 8601). */
  updatedAt?: string
  /** The item's version as listed: what an edit sends as `expectedVersion`, so a change made since saves nothing. */
  version?: number
}

export type MemoryItemsResult = { ok: true; items: MemoryItemView[] } | { ok: false }

/** Whether a key is listed and may be added to the profile: not under `archive/` or `credential/`. */
export const isOpenKey = (key: string): boolean => !HIDDEN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

type PluginRecord = { name: string; description: string; body?: unknown }

/**
 * The value as the plugin's record (`vta-agent-memory`, `src/record.rs`'s `MemoryRecord`: a JSON object with a
 * `name`, a one-line `description` and a `body`), or undefined for any other value, JSON or not.
 */
function pluginRecord(value: string): PluginRecord | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return undefined
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    typeof (parsed as { name?: unknown }).name === 'string' &&
    typeof (parsed as { description?: unknown }).description === 'string'
  )
    return parsed as PluginRecord
  return undefined
}

/**
 * A line of the agent's own guidance in a record's body: one that starts, after any markdown marks (`**`, `*`, `-`,
 * `#`), with "Why:" or "How to apply:", in any case. The plugin's skill (`skills/agent-memory/SKILL.md`) asks for both
 * in a `feedback` or `project` body; they say how the agent should act, not a fact about the person.
 */
const GUIDANCE_LINE = /^[\s*#-]*(?:why|how to apply)\s*\**\s*:/i

/**
 * What "Add to my profile" starts with (§3.19, the bridge). For a value in the plugin's record shape: its `body` up to
 * the first guidance line ({@link GUIDANCE_LINE}), every line from it on left out, trimmed; its `name` when that leaves
 * nothing. Never its `description`: that is the agent's recall cue ("would I want this loaded right now?"), not the
 * fact. Any other value: its text, trimmed.
 */
export function profileText(value: string): string {
  const record = pluginRecord(value)
  if (!record) return value.trim()
  const lines = text(record.body).split(/\r?\n/)
  const guidance = lines.findIndex((line) => GUIDANCE_LINE.test(line))
  const fact = (guidance === -1 ? lines : lines.slice(0, guidance)).join('\n').trim()
  return fact === '' ? text(record.name) : fact
}

/**
 * A value as it was written, for showing what a reader read ("What it read", `hcp/whatItSaw/notes.ts`): a plugin
 * record (`vta-agent-memory`'s `MemoryRecord`) by its name, then its description (its body when the description is
 * empty), any other value by its text. Unlike {@link itemWords}, nothing is left out: it shows what was read.
 */
export function recordWords(value: string): { title?: string; text: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    parsed = undefined
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    typeof (parsed as { name?: unknown }).name === 'string' &&
    typeof (parsed as { description?: unknown }).description === 'string'
  ) {
    const record = parsed as { name: string; description: string; body?: unknown }
    const name = text(record.name)
    const words = text(record.description) || text(record.body)
    if (words === '') return { text: name }
    return name === '' ? { text: words } : { title: name, text: words }
  }
  return { text: value.trim() }
}

/**
 * What a row shows of a value. A value in the plugin's record shape is shown by its name, then the first line of its
 * {@link profileText} (the name alone when the body holds no fact), and carries `record` and `profileText`. Any other
 * value, JSON or not, is shown as its text.
 */
export function itemWords(value: string): Pick<MemoryItemView, 'title' | 'text' | 'record' | 'profileText'> {
  const record = pluginRecord(value)
  if (!record) return { text: value.trim() }
  const name = text(record.name)
  const fact = profileText(value)
  const words = fact === name ? '' : fact.split('\n')[0].trim()
  if (words === '') return { text: name, record: true, profileText: fact }
  return name === ''
    ? { text: words, record: true, profileText: fact }
    : { title: name, text: words, record: true, profileText: fact }
}

const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const at = (iso: string | undefined) => (iso === undefined ? NaN : Date.parse(iso))

/** Newest first; an item with no readable date last; then by key, so the order does not move. */
function newestFirst(a: MemoryItemView, b: MemoryItemView): number {
  const ta = at(a.updatedAt)
  const tb = at(b.updatedAt)
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return tb - ta
  if (Number.isNaN(ta) !== Number.isNaN(tb)) return Number.isNaN(ta) ? 1 : -1
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

/**
 * Every live item of one memory, newest first: `vta/memory/list/0.3` with `includeValues: true`, every page. Deleted
 * items (`deleted: true`), `archive/` and `credential/` keys and items with no value are left out. A failed page, an
 * answer that is not a listing, a cursor given twice or more than {@link MEMORY_ITEMS_MAX_PAGES} pages is `ok: false`:
 * the screen never shows part of a memory as the whole of it.
 */
export async function listMemoryItems(port: Pick<MemoryPort, 'task'>, contextId: string): Promise<MemoryItemsResult> {
  const items: MemoryItemView[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  try {
    for (let page = 0; page < MEMORY_ITEMS_MAX_PAGES; page++) {
      const answer = (await port.task(MEMORY_LIST_TASK, {
        contextId,
        includeValues: true,
        limit: MEMORY_ITEMS_PAGE,
        ...(cursor ? { cursor } : {}),
      })) as { items?: unknown; nextCursor?: unknown }
      if (!answer || !Array.isArray(answer.items)) return { ok: false }
      for (const item of answer.items as {
        key?: unknown
        value?: unknown
        deleted?: unknown
        updatedAt?: unknown
        version?: unknown
      }[]) {
        if (!item || item.deleted === true || typeof item.key !== 'string' || !isOpenKey(item.key)) continue
        if (typeof item.value !== 'string') continue
        const words = itemWords(item.value)
        items.push({
          key: item.key,
          ...words,
          ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
          ...(isVersion(item.version) ? { version: item.version } : {}),
        })
      }
      if (typeof answer.nextCursor !== 'string' || answer.nextCursor === '')
        return { ok: true, items: items.sort(newestFirst) }
      if (seen.has(answer.nextCursor)) return { ok: false }
      seen.add(answer.nextCursor)
      cursor = answer.nextCursor
    }
  } catch {
    return { ok: false }
  }
  return { ok: false }
}

/** States in which a record's memories are not an agent's: not connected yet, or no longer. */
const NOT_BOUND: ReadonlySet<AgentConnection['state']> = new Set(['pairing', 'notFinished', 'revoked'])

/**
 * Whether the memory is bound to at least one of this phone's agents: a record of this VTA (when one is named), not
 * pairing, not finished or revoked, whose `memoryContexts` holds the memory's exact id.
 */
export function boundToAnAgent(records: readonly AgentConnection[], memoryId: string, vtaDid?: string): boolean {
  return records.some(
    (r) =>
      !NOT_BOUND.has(r.state) &&
      (vtaDid === undefined || r.vtaDid === vtaDid) &&
      Array.isArray(r.memoryContexts) &&
      r.memoryContexts.includes(memoryId)
  )
}

/**
 * Keys never offered for the profile: the plugin's `<type>/<slug>` keys (`src/record.rs`'s `MemoryKey`) for guidance
 * on how to work (`feedback/`), ongoing work (`project/`) and pointers elsewhere (`reference/`). They are the agent's
 * working notes, not facts about the person. Matched in any case, as the plugin reads a type.
 */
export const NOT_PROFILE_KEY_PREFIXES: readonly string[] = ['feedback/', 'project/', 'reference/']

/** The plugin's key for a fact about the person: who they are, their standing preferences. */
export const PROFILE_KEY_PREFIX = 'user/'

/**
 * Whether an item is a fact about the person, the only kind "Add to my profile" is offered on: an open key
 * ({@link isOpenKey}), not under {@link NOT_PROFILE_KEY_PREFIXES}, and either under {@link PROFILE_KEY_PREFIX} or a
 * value that is not a plugin record (plain words someone saved). A record under any other key is not offered.
 */
export function profileFact(item: Pick<MemoryItemView, 'key' | 'record'>): boolean {
  if (!isOpenKey(item.key)) return false
  const lower = item.key.toLowerCase()
  if (NOT_PROFILE_KEY_PREFIXES.some((prefix) => lower.startsWith(prefix))) return false
  return item.key.startsWith(PROFILE_KEY_PREFIX) || item.record !== true
}

/**
 * "Add to my profile" on one item (§3.19): only in a memory bound to one of this phone's agents, only on a fact about
 * the person ({@link profileFact}), and only where the VTA serves HCP (`useHcpLane()` is `'hcp'`, the gate "Add a
 * note" is drawn under).
 */
export function addToProfileOffered(
  item: Pick<MemoryItemView, 'key' | 'record'>,
  where: { memoryBound: boolean; hcpServed: boolean }
): boolean {
  return where.memoryBound && where.hcpServed && profileFact(item)
}

/**
 * The key "Add a memory" writes (§3.19, "Keys Keyring writes"): `user/note-` and 10 random lowercase base32 characters
 * from §3.15's generator ({@link randomContextSuffix}), never derived from the text, since key names are stored in
 * plaintext.
 */
export const NOTE_KEY_PREFIX = 'user/note-'

/** A key of the shape "Add a memory" writes, and nothing else: {@link NOTE_KEY_PREFIX} and 10 base32 characters. */
export const NOTE_KEY = /^user\/note-[a-z2-7]{10}$/

/** A fresh key for "Add a memory" ({@link NOTE_KEY_PREFIX}), from the phone's secure generator. */
export function newNoteKey(randomBytes: (length: number) => Uint8Array): string {
  return `${NOTE_KEY_PREFIX}${randomContextSuffix(randomBytes)}`
}

/**
 * Whether an item has the shape of one the person added here: a {@link NOTE_KEY} key and a value that is plain text,
 * not a plugin record. It decides which actions an item gets, and nothing else: it is not who wrote the item (anyone
 * allowed to write the memory can write such a key), so nothing is labelled from it ("Saved by you" waits on the VTA
 * returning writers, §10 item 28).
 */
export function personNote(item: Pick<MemoryItemView, 'key' | 'record'>): boolean {
  return NOTE_KEY.test(item.key) && item.record !== true
}

/** "Edit" is offered on a {@link personNote} whose version was listed, so the edit can send it. */
export function editOffered(item: Pick<MemoryItemView, 'key' | 'record' | 'version'>): boolean {
  return personNote(item) && isVersion(item.version)
}

/** "Delete" is offered on every listed item, and never on an `archive/` or `credential/` key (which are not listed). */
export function deleteOffered(item: Pick<MemoryItemView, 'key'>): boolean {
  return isOpenKey(item.key)
}

/** The most a memory's value may hold: 64 KiB of UTF-8 (§3.19, "at most 64 KiB"). */
export const MEMORY_VALUE_MAX_BYTES = 64 * 1024

/** The UTF-8 length of `text`, a lone surrogate counted as the 3 bytes of the replacement character it is sent as. */
export function utf8Bytes(text: string): number {
  let bytes = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
  }
  return bytes
}

/** Whether the trimmed text is over {@link MEMORY_VALUE_MAX_BYTES}: Save is off and nothing is sent. */
export const memoryTextTooLong = (text: string): boolean => utf8Bytes(text.trim()) > MEMORY_VALUE_MAX_BYTES

/** The two calls "Add a memory", Edit and Delete make (`VtaClient.memoryPut` and `memoryDelete`, held to 0.3). */
export interface MemoryWritePort {
  put(item: { contextId: string; key: string; value: string; expectedVersion?: number }): Promise<{ version: number }>
  delete(item: { contextId: string; key: string }): Promise<{ existed: boolean }>
}

/**
 * What a write failed on: `tooLong` (over the limit, or the VTA's `valueTooLarge`), `conflict` (the VTA's
 * `versionConflict`: the item is not at the version sent, so nothing was saved), `noAnswer` (the VTA took the task and
 * gave no answer in time, so it may have been done), `unreachable` (the VTA was not reached), `refused` (any other
 * refusal), or `invalid` (nothing was sent).
 */
export type MemoryWriteFailure = 'tooLong' | 'conflict' | 'noAnswer' | 'unreachable' | 'refused' | 'invalid'

export type MemoryItemSaveResult = { ok: true; version: number } | { ok: false; reason: MemoryWriteFailure }
export type MemoryItemDeleteResult = { ok: true } | { ok: false; reason: Exclude<MemoryWriteFailure, 'tooLong'> }

/** What a thrown write was: a VTA refusal by its code, the VTA's silence, or anything else as unreachable. */
function failureOf(error: unknown): Exclude<MemoryWriteFailure, 'invalid'> {
  if (typeof error === 'object' && error !== null) {
    const { name, code } = error as { name?: unknown; code?: unknown }
    if (name === 'VtiRefusal') {
      if (typeof code === 'string' && code.endsWith(':valueTooLarge')) return 'tooLong'
      if (typeof code === 'string' && code.endsWith(':versionConflict')) return 'conflict'
      return 'refused'
    }
    if (name === 'VtaNoAnswer' || code === 'vta:noAnswer') return 'noAnswer'
  }
  return 'unreachable'
}

/**
 * "Add a memory" and Edit (§3.19, step 7.31 part 3): `vta/memory/put/0.3` of the trimmed text under `key`, with
 * `expectedVersion`: 0 for a new item (it applies only where no live item is, so a retry under the same key never makes
 * a second copy), the version read for an edit (a change made since saves nothing). Only a {@link NOTE_KEY} key is
 * written, so no other item, an `archive/` or `credential/` one among them, is ever changed here; that, empty text and
 * text over {@link MEMORY_VALUE_MAX_BYTES} send nothing. Never throws.
 */
export async function saveMemoryItem(
  port: Pick<MemoryWritePort, 'put'>,
  item: { contextId: string; key: string; text: string; expectedVersion: number }
): Promise<MemoryItemSaveResult> {
  const value = typeof item.text === 'string' ? item.text.trim() : ''
  if (!NOTE_KEY.test(item.key) || !isVersion(item.expectedVersion) || value === '')
    return { ok: false, reason: 'invalid' }
  if (memoryTextTooLong(value)) return { ok: false, reason: 'tooLong' }
  try {
    const { version } = await port.put({
      contextId: item.contextId,
      key: item.key,
      value,
      expectedVersion: item.expectedVersion,
    })
    return { ok: true, version }
  } catch (error) {
    return { ok: false, reason: failureOf(error) }
  }
}

/**
 * Delete (§3.19, step 7.31 part 3): `vta/memory/delete/0.3` of one listed item (the VTA keeps a tombstone). An
 * `archive/` or `credential/` key sends nothing. Never throws.
 */
export async function deleteMemoryItem(
  port: Pick<MemoryWritePort, 'delete'>,
  item: { contextId: string; key: string }
): Promise<MemoryItemDeleteResult> {
  if (typeof item.key !== 'string' || item.key === '' || !deleteOffered(item)) return { ok: false, reason: 'invalid' }
  try {
    await port.delete({ contextId: item.contextId, key: item.key })
    return { ok: true }
  } catch (error) {
    const reason = failureOf(error)
    return { ok: false, reason: reason === 'tooLong' ? 'refused' : reason }
  }
}
