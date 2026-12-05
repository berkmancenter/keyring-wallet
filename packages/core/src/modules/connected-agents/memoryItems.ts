/**
 * A memory's items, read only (docs/plans/agent-connect-plan.md §3.19 "Showing memories", step 7.31 part 2), and the
 * rule for "Add to my profile" (§3.19, the bridge until the VTA serves one store).
 *
 * - {@link listMemoryItems}: every page of `vta/memory/list/0.3` with values, deleted items (tombstones), `archive/` and
 *   `credential/` keys left out, newest first.
 * - {@link itemWords}: what a row shows of a value: a value in the plugin's record shape by its `name` and
 *   `description`, any other value by its text.
 * - {@link addToProfileOffered}: "Add to my profile" is offered on an item only in a memory bound to one of this phone's
 *   agents, never on an `archive/` or `credential/` key, and only where the VTA serves HCP.
 *
 * Nothing here logs a key, a value or a context id.
 *
 * @module connected-agents/memoryItems
 */

import { MEMORY_LIST_TASK, type MemoryPort } from './memories'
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
  /** The record's `description` (else its `body`), or the value's text. */
  text: string
  /** The write that produced this version, as the VTA gives it (ISO 8601). */
  updatedAt?: string
}

export type MemoryItemsResult = { ok: true; items: MemoryItemView[] } | { ok: false }

/** Whether a key is listed and may be added to the profile: not under `archive/` or `credential/`. */
export const isOpenKey = (key: string): boolean => !HIDDEN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/**
 * What a row shows of a value. The plugin (`vta-agent-memory`, `src/record.rs`'s `MemoryRecord`) stores a JSON object
 * with a `name`, a one-line `description` and a `body`: shown by its name, then its description (its body when the
 * description is empty). Any other value, JSON or not, is shown as its text.
 */
export function itemWords(value: string): { title?: string; text: string } {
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
      for (const item of answer.items as { key?: unknown; value?: unknown; deleted?: unknown; updatedAt?: unknown }[]) {
        if (!item || item.deleted === true || typeof item.key !== 'string' || !isOpenKey(item.key)) continue
        if (typeof item.value !== 'string') continue
        const words = itemWords(item.value)
        items.push({
          key: item.key,
          ...words,
          ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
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
 * "Add to my profile" on one item (§3.19): only in a memory bound to one of this phone's agents, never on an
 * `archive/` or `credential/` key, and only where the VTA serves HCP (`useHcpLane()` is `'hcp'`, the gate "Add a note"
 * is drawn under).
 */
export function addToProfileOffered(facts: { key: string; memoryBound: boolean; hcpServed: boolean }): boolean {
  return facts.memoryBound && facts.hcpServed && isOpenKey(facts.key)
}
