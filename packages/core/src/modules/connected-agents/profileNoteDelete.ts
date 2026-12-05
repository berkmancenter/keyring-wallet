/**
 * Deleting notes on "Your profile" (12-05): one note, or every note listed, by the management port's `withdraw`
 * (`hcp/entries/withdraw` as the person's Management Client, no token). A withdraw is a soft delete: the entry stays on
 * the VTA as `deleted`, every reader stops reading it, and a repeated withdraw succeeds, so a retry is always safe.
 *
 * **Recorded first.** A withdraw cannot be undone from here, so each one follows the rule of
 * `hcp/memories/management.ts`: an intent record is written before anything is sent, then the withdraw is sent, then
 * the record is completed with what the VTA answered. When the intent cannot be written, nothing is sent and the note
 * counts as not deleted. The records are kept in memory for the session ({@link MemoryNoteDeleteIntents}): no
 * persistent store fits the HCP ports yet, and the list the VTA answers is what the screen draws, so a record lost on
 * restart leaves nothing shown that is not true.
 *
 * **Only an ok is a delete.** A note is reported deleted only when `withdraw` answered `ok`; any failure (refused, not
 * listed, not reached, a throw) leaves it not deleted. Many notes go one at a time, in order, never at once.
 *
 * Nothing here logs an entry id, a text or a response.
 *
 * @module connected-agents/profileNoteDelete
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import type { HcpManagementPort } from './hcp/memories/managementPort'

/** One delete's record: written before the withdraw is sent, completed with its answer. */
export interface NoteDeleteIntent {
  entryId: string
  /** ISO instant the intent was written. */
  at: string
  /** `sending` until the VTA answered; then `deleted` (withdraw answered ok) or `failed` (anything else). */
  state: 'sending' | 'deleted' | 'failed'
}

/** Where the intents are kept, keyed by entry id. */
export interface NoteDeleteIntentStore {
  put(entryId: string, at: string): Promise<void>
  complete(entryId: string, deleted: boolean): Promise<void>
  get(entryId: string): NoteDeleteIntent | undefined
}

/** The intents in memory, for the session. */
export class MemoryNoteDeleteIntents implements NoteDeleteIntentStore {
  private readonly records = new Map<string, NoteDeleteIntent>()

  public async put(entryId: string, at: string): Promise<void> {
    this.records.set(entryId, { entryId, at, state: 'sending' })
  }

  public async complete(entryId: string, deleted: boolean): Promise<void> {
    const record = this.records.get(entryId)
    if (record) this.records.set(entryId, { ...record, state: deleted ? 'deleted' : 'failed' })
  }

  public get(entryId: string): NoteDeleteIntent | undefined {
    return this.records.get(entryId)
  }
}

/** The one store the screen uses. */
export const noteDeleteIntents: NoteDeleteIntentStore = new MemoryNoteDeleteIntents()

export interface NoteDeleteDeps {
  withdraw: HcpManagementPort['withdraw']
  intents: NoteDeleteIntentStore
  clock?: () => Date
}

/** Withdraws one note: the intent first, then the withdraw, then the record. True only when the withdraw answered ok. */
export async function withdrawNote(deps: NoteDeleteDeps, entryId: string): Promise<boolean> {
  try {
    await deps.intents.put(entryId, (deps.clock?.() ?? new Date()).toISOString())
  } catch {
    // Not recorded: nothing is sent.
    return false
  }
  const answer = await deps.withdraw(entryId).catch(() => undefined)
  const deleted = answer?.ok === true
  try {
    await deps.intents.complete(entryId, deleted)
  } catch {
    // The VTA's answer stands either way; the list read after it is what the screen draws.
  }
  return deleted
}

/** Withdraws each note in turn, in the order given. */
export async function withdrawNotes(
  deps: NoteDeleteDeps,
  entryIds: readonly string[]
): Promise<{ deleted: string[]; failed: string[] }> {
  const deleted: string[] = []
  const failed: string[] = []
  for (const entryId of entryIds) {
    if (await withdrawNote(deps, entryId)) deleted.push(entryId)
    else failed.push(entryId)
  }
  return { deleted, failed }
}

/** "Delete all" that left some: how many it was asked for, and the ones still to delete. */
export interface DeleteAllPartly {
  count: number
  remaining: string[]
}

/**
 * The deletes for Your profile's notes. `onDeleted` drops the deleted notes from what is drawn and reads the list
 * again; it is called after every run, with the ids the VTA confirmed (possibly none).
 *
 * - `deleteOne(id)`: one note. A failure is kept in `failedOne` (the note's own line) until that note is tried again.
 * - `deleteAll(ids)`: each in turn. With any not deleted, `partly` holds the count and the rest; `retryRest()` sends
 *   only those, and keeps the first count.
 * - `running` while any of them runs: every Delete is off meanwhile.
 */
export function useProfileNoteDelete(
  management: Pick<HcpManagementPort, 'withdraw'> | undefined,
  onDeleted: (ids: string[]) => Promise<void>,
  intents: NoteDeleteIntentStore = noteDeleteIntents
): {
  running: boolean
  failedOne: ReadonlySet<string>
  partly?: DeleteAllPartly
  deleteOne: (id: string) => Promise<void>
  deleteAll: (ids: readonly string[]) => Promise<void>
  retryRest: () => Promise<void>
} {
  const [running, setRunning] = useState(false)
  const [failedOne, setFailedOne] = useState<ReadonlySet<string>>(new Set())
  const [partly, setPartly] = useState<DeleteAllPartly | undefined>()
  // One run at a time: the ref holds before the re-render that turns the links off.
  const busy = useRef(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  const run = useCallback(
    async (ids: readonly string[]): Promise<{ deleted: string[]; failed: string[] } | undefined> => {
      if (busy.current) return undefined
      busy.current = true
      setRunning(true)
      try {
        const outcome = management
          ? await withdrawNotes({ withdraw: (id) => management.withdraw(id), intents }, ids)
          : { deleted: [], failed: [...ids] }
        await onDeleted(outcome.deleted).catch(() => undefined)
        return outcome
      } finally {
        busy.current = false
        if (live.current) setRunning(false)
      }
    },
    [management, intents, onDeleted]
  )

  const deleteOne = useCallback(
    async (id: string) => {
      if (busy.current) return
      setFailedOne((now) => {
        const next = new Set(now)
        next.delete(id)
        return next
      })
      const outcome = await run([id])
      if (!outcome || !live.current) return
      if (outcome.failed.length > 0) setFailedOne((now) => new Set(now).add(id))
      // Deleted on its own: no longer one "Delete all" left.
      else
        setPartly((now) => {
          const remaining = now?.remaining.filter((r) => r !== id)
          return now && remaining && remaining.length > 0 ? { ...now, remaining } : undefined
        })
    },
    [run]
  )

  const settle = useCallback((count: number, failed: string[]) => {
    if (!live.current) return
    setPartly(failed.length > 0 ? { count, remaining: failed } : undefined)
  }, [])

  const deleteAll = useCallback(
    async (ids: readonly string[]) => {
      if (busy.current) return
      setPartly(undefined)
      setFailedOne(new Set())
      const outcome = await run(ids)
      if (outcome) settle(ids.length, outcome.failed)
    },
    [run, settle]
  )

  const retryRest = useCallback(async () => {
    if (!partly) return
    const outcome = await run(partly.remaining)
    if (outcome) settle(partly.count, outcome.failed)
  }, [partly, run, settle])

  return { running, failedOne, partly, deleteOne, deleteAll, retryRest }
}
