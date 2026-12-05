/**
 * The notes behind a read on "What it read" (C4): when the person opens a read, and only then, the text of each note
 * it disclosed. Keyring, as the person's own Management Client, sends `hcp/entries/get` by `entryId` and the `version`
 * that was read, through the memories management port (`../memories/managementPort.ts`, which chooses the task version
 * from the VTA's discovery answer).
 *
 * What each note shows ({@link readHcpNote}):
 * - The version read: its text, drawn as the memories list draws an item (`itemWords`). A get of a given version
 *   answers that version and does not say which one is current, so "Changed since it was read" shows only where the
 *   answer is another version than the one read: the fallback below, or a VTA that ignored `version`.
 * - That version refused (a VTA that does not take `version`, or a version the entry does not have, which reads as
 *   `notAvailable`): the current version, read again without `version`, with "Changed since it was read" when it is
 *   not the version read.
 * - An entry the person withdrew (`status` `deleted`, which the Management Client's get answers in any status): "A note
 *   you've since deleted".
 * - Not one of the person's own notes: nothing at all. The current read refused with `permissionDenied`
 *   (`notAvailable`) is one answer for an entry that does not exist, is not the person's, or was erased: the VTA says
 *   no more (HCP 5.5), so none of them is shown as anything. An answer about another entry, or one with no plain text,
 *   shows nothing either.
 * - No answer (unreachable, the flags off, the task not listed) or an answer that cannot be read: "Couldn't load this
 *   note", with "Try again".
 *
 * Nothing here logs an id, a version, a text or an answer.
 *
 * @module connected-agents/hcp/whatItSaw/notes
 */
import { recordWords as itemWords } from '../../memoryItems'
import type { HcpManagementFailure, HcpManagementPort, HcpMemoryEntry } from '../memories/managementPort'
import { whatItSawNoteKey, type WhatItSawNote } from './view'

/** What one note shows. `hidden` shows nothing. */
export type HcpNote =
  | { kind: 'text'; title?: string; text: string; changed: boolean }
  | { kind: 'deleted' }
  | { kind: 'hidden' }
  | { kind: 'failed' }

/** A note asked for: being fetched, or what it shows. */
export type HcpNoteState = HcpNote | { kind: 'loading' }

/** The one call the notes need. */
export type HcpNotesPort = Pick<HcpManagementPort, 'get'>

const DELETED: HcpNote = { kind: 'deleted' }
const HIDDEN: HcpNote = { kind: 'hidden' }
const FAILED: HcpNote = { kind: 'failed' }
const LOADING: HcpNoteState = { kind: 'loading' }

/** No answer at all: the same get later may answer, so the note offers "Try again" and is never read past this. */
const noAnswer = (failure: HcpManagementFailure): boolean =>
  failure.kind === 'unreachable' || failure.kind === 'off' || failure.kind === 'unsupported'

/** What an answer about `note` shows. */
function noteOf(note: WhatItSawNote, entry: HcpMemoryEntry): HcpNote {
  // An answer about another entry is not this note: nothing of it is shown.
  if (entry.id !== note.entryId) return HIDDEN
  if (entry.status === 'deleted') return DELETED
  // A value that is not plain text is not drawn: nothing shown, never markup or a structure.
  if (entry.text === undefined) return HIDDEN
  return { kind: 'text', ...itemWords(entry.text), changed: entry.version !== note.version }
}

/** One note: the version read, else the current one, as the module comment says. Never throws. */
export async function readHcpNote(port: HcpNotesPort, note: WhatItSawNote): Promise<HcpNote> {
  try {
    const exact = await port.get(note.entryId, note.version)
    if (exact.ok) return noteOf(note, exact.value)
    if (noAnswer(exact)) return FAILED
    // The version refused or unknown: the current version decides.
    const current = await port.get(note.entryId)
    if (current.ok) return noteOf(note, current.value)
    return current.kind === 'notAvailable' ? HIDDEN : FAILED
  } catch {
    return FAILED
  }
}

/** The notes of the opened reads, as the screen draws them, and the two asks it makes. */
export interface HcpWhatItSawNotes {
  /** Each note asked for, by `whatItSawNoteKey`. */
  states: ReadonlyMap<string, HcpNoteState>
  /** Fetch each of these not asked for yet. */
  load: (notes: readonly WhatItSawNote[]) => void
  /** Fetch a note again, if it failed. */
  retry: (note: WhatItSawNote) => void
}

/** The notes fetched while one screen is open: each note is fetched once, kept in memory, and dropped with it. */
export interface HcpNotesCache {
  /** The states, replaced (never changed in place) on every change. */
  snapshot(): ReadonlyMap<string, HcpNoteState>
  subscribe(listener: () => void): () => void
  /** Fetch each note not asked for yet; one fetched, or being fetched, is not asked again. */
  load(notes: readonly WhatItSawNote[]): void
  /** Fetch a note again, only when it failed. */
  retry(note: WhatItSawNote): void
}

export function createHcpNotesCache(port: HcpNotesPort): HcpNotesCache {
  let states: ReadonlyMap<string, HcpNoteState> = new Map()
  const listeners = new Set<() => void>()
  const set = (key: string, state: HcpNoteState) => {
    const next = new Map(states)
    next.set(key, state)
    states = next
    for (const listener of [...listeners]) listener()
  }
  const fetch = (note: WhatItSawNote) => {
    const key = whatItSawNoteKey(note)
    set(key, LOADING)
    void readHcpNote(port, note).then((read) => set(key, read))
  }
  return {
    snapshot: () => states,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    load(notes) {
      for (const note of notes) if (!states.has(whatItSawNoteKey(note))) fetch(note)
    },
    retry(note) {
      if (states.get(whatItSawNoteKey(note))?.kind === 'failed') fetch(note)
    },
  }
}
