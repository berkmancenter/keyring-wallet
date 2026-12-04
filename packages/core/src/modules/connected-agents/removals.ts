/**
 * The removals of ended agents that are running, by record id (IN-1281). One state for the whole app, and not a
 * screen's: a Remove started on the list goes on when its details are opened, when they are left, and when the tab is
 * left and rebuilt, so every screen that draws the agent says "Removing…" and none of them can send it again.
 *
 * - {@link startRemoval}: one run per record (`oneRun`); asked again while it runs, it does nothing.
 * - The record is busy for as long as its run, and no longer: not until some list is read again.
 * - One that was removed is kept in `gone` until a list read without it says so ({@link settleGone}), so a list that
 *   still holds the old read does not draw it. The action answers `ok` only once the record is gone.
 * - Whoever is listening when it ends is told, with the line to draw if it was not removed ({@link onRemovalEnded}). A
 *   line no screen took is kept, for the next one that draws that agent.
 * - All of it is of one wallet agent and one VTA ({@link removalsOf}): with another, nothing is busy, and a run of the
 *   one before ends unheard. Not of the services, which are rebuilt each time the tab is left.
 *
 * @module connected-agents/removals
 */
import { useSyncExternalStore } from 'react'

import { type AgentActionCode, lineOfAction } from './actionLine'
import { isRunning, oneRun } from './actWait'
import type { AgentActionLine } from './components/AgentActionNotice'

/** What is being removed, and what was removed and may still be in a list read before. */
export interface Removals {
  busy: ReadonlySet<string>
  gone: ReadonlySet<string>
}

const NONE: Removals = { busy: new Set(), gone: new Set() }
let state: Removals = NONE
const watchers = new Set<() => void>()
const set = (next: Removals) => {
  state = next
  for (const watcher of watchers) watcher()
}
const subscribe = (watcher: () => void) => {
  watchers.add(watcher)
  return () => {
    watchers.delete(watcher)
  }
}
const withId = (ids: ReadonlySet<string>, id: string) => new Set([...ids, id])
const without = (ids: ReadonlySet<string>, id: string) => new Set([...ids].filter((other) => other !== id))

/** Answers whether it drew the end: one nobody drew is kept, if it has a line. */
type Ended = (id: string, line: AgentActionLine | undefined) => boolean
const ended = new Set<Ended>()
/** The lines no screen drew, by record id. */
const untold = new Map<string, AgentActionLine>()

/**
 * Told when a removal ends: `line` is why it was not removed, undefined when it was. A line that no screen drew is told
 * at once, to the first that does.
 */
export function onRemovalEnded(listener: Ended): () => void {
  ended.add(listener)
  for (const [id, line] of [...untold]) if (listener(id, line)) untold.delete(id)
  return () => {
    ended.delete(listener)
  }
}

let epoch = 0
// How often the wallet has locked: a run that began before the latest lock keeps no reason.
let locks = 0
// A number in place of the wallet agent: the agent itself is never kept alive by this, also after the wallet locks.
const agentNumbers = new WeakMap<object, number>()
let agentsSeen = 0
const numberOf = (agent: object): number => {
  const known = agentNumbers.get(agent)
  if (known !== undefined) return known
  agentsSeen += 1
  agentNumbers.set(agent, agentsSeen)
  return agentsSeen
}
let scope: { agent: number; vtaDid: string } | undefined

/** Whose removals these are. With another wallet agent or VTA than before, all of them are dropped. */
export function removalsOf(agent: object, vtaDid: string): void {
  const number = numberOf(agent)
  if (scope?.agent === number && scope.vtaDid === vtaDid) return
  scope = { agent: number, vtaDid }
  epoch += 1
  untold.clear()
  set(NONE)
}

/** Removes the agent `id` by `remove`, unless that is running already. Never rejects: a throw is told as a line. */
export function startRemoval(
  id: string,
  name: string | undefined,
  remove: () => Promise<{ ok: true } | { ok: false; code: AgentActionCode }>
): void {
  const mine = epoch
  const locksThen = locks
  const key = `remove|${mine}|${id}`
  if (isRunning(key)) return
  untold.delete(id)
  set({ busy: withId(state.busy, id), gone: without(state.gone, id) })
  // Sent at once. It may throw before it gives a promise: inside an async call, so that is told as any other throw.
  const sent = async () => remove()
  void oneRun(key, () => lineOfAction('remove', sent(), name)).then((line) => {
    // Of another wallet agent or VTA than the one now: nothing here is about it.
    if (mine !== epoch) return
    set({ busy: without(state.busy, id), gone: line ? state.gone : withId(state.gone, id) })
    const drawn = [...ended].map((listener) => listener(id, line)).some(Boolean)
    if (line && !drawn && locksThen === locks) untold.set(id, line)
  })
}

/** Stops hiding the removed agents that a list read since no longer holds. In memory only. `listed` is that list's ids. */
export function settleGone(listed: ReadonlySet<string>): void {
  const kept = [...state.gone].filter((id) => listed.has(id))
  if (kept.length !== state.gone.size) set({ busy: state.busy, gone: new Set(kept) })
}

/** The agent `id` was connected again: why an earlier Remove of it failed is no longer said. */
export function dropRemovalReason(id: string): void {
  untold.delete(id)
}

/**
 * The wallet locks: no reason is kept across it, also of a Remove that fails while it is locked or after (unlocking
 * starts the same wallet agent again). What runs goes on, and still cannot be sent twice.
 */
export function dropRemovalReasons(): void {
  locks += 1
  untold.clear()
}

/** {@link Removals}, as they change. */
export const useRemovals = (): Removals => useSyncExternalStore(subscribe, () => state)

/** Forgets everything. For tests only. */
export function removalsForTests(): void {
  set(NONE)
  ended.clear()
  untold.clear()
  scope = undefined
}
