/**
 * The agent's suggestion of a note about the person (plugin #110, `suggest_note`; plan §3.19, the bridge): how an agent
 * asks the person to add something to their profile, without writing anything itself.
 *
 * The plugin sends one `keyring/agent/suggest-note/1.0` per suggestion, as a plain send to the owner's chat DID (as the
 * heartbeat is: it does not ring the phone): `{ version, text, memoryKey? }`. It is a control document in the signed
 * envelope (`./envelope.ts`), checked by `AgentControl` (`./control.ts`) like every other, so only the connected agent's
 * own key, on its own chat DID, is ever read here. Its payload is read by {@link parseSuggestNote}:
 *
 * - `version`: of major 1, any minor (the envelope refuses another major first, as `versionMismatch`).
 * - `text`: a string, trimmed, not empty. Longer than {@link SUGGEST_NOTE_TEXT_MAX} characters (Unicode code points),
 *   the note's own limit (`HCP_MEMORY_MAX_CHARS`), it is cut to it, never refused: the person sees it and may change
 *   the words before adding. The plugin's own limit (2000) is within it.
 * - `memoryKey`: the item in the agent's memory the suggestion came from. Ignored for now; nothing reads it.
 * - Any other member is ignored, at any minor: a suggestion is only ever shown, and only on the person's tap added.
 *
 * Anything else is refused, and nothing is stored or drawn.
 *
 * **Drawn by Keyring, in the agent's chat** (`AgentChatView`): a card with the text, who will be able to read it, and
 * "Add" / "Don't add". Nothing is written before "Add"; "Add" is "Add a note"'s own save (`useHcpActions().newMemory`,
 * `hcp/entries/create`, `general_preferences`), as the bridge's sheet does (`AddToProfileSheet`). Nothing is sent back
 * to the agent either way. It is not a chat event: it never enters the chat's events, its fold or the stop at 20.
 *
 * **Kept** as keyed records, one per suggestion (kind: the agent's record id, key: the envelope id), so a copy of one
 * suggestion is one card, and what the person did with it survives a restart ({@link KeyedSuggestedNoteStore}). A copy
 * arriving again never undoes that. Only the newest {@link SUGGESTED_NOTES_KEPT} per agent are kept.
 *
 * @module connected-agents/chat/suggestNote
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, getKeyed, listKeyed, putKeyed, withKeyLock } from '../../trust-tasks/module/keyedRecords'
import { HCP_MEMORY_MAX_CHARS } from '../hcp/newMemory'

/** The longest text kept, in characters (Unicode code points): the note's own limit. */
export const SUGGEST_NOTE_TEXT_MAX = HCP_MEMORY_MAX_CHARS

/** A suggestion's payload, read: what Keyring draws. */
export interface SuggestedNote {
  /** The words the agent suggests, trimmed and within {@link SUGGEST_NOTE_TEXT_MAX}. */
  text: string
}

/**
 * Why a payload is not a suggestion: `version`, a payload whose version is not of major 1 (the envelope refuses that
 * first, as `versionMismatch`); `missing`, no `text`; `text`, a text that is not a string or is empty once trimmed.
 */
export type SuggestNoteRefusal = 'version' | 'missing' | 'text'

export type SuggestNoteParse = { ok: true; note: SuggestedNote } | { ok: false; reason: SuggestNoteRefusal }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * `text` within {@link SUGGEST_NOTE_TEXT_MAX} code points. Only the first twice that many UTF-16 units are read: they
 * hold at least that many code points, and a pair split at the end is past the cut.
 */
function capped(text: string): string {
  if (text.length <= SUGGEST_NOTE_TEXT_MAX) return text
  return [...text.slice(0, 2 * SUGGEST_NOTE_TEXT_MAX)].slice(0, SUGGEST_NOTE_TEXT_MAX).join('').trimEnd()
}

/** Read a suggestion's payload, refusing anything malformed. */
export function parseSuggestNote(payload: unknown): SuggestNoteParse {
  if (!isRecord(payload)) return { ok: false, reason: 'missing' }
  if (typeof payload.version !== 'string' || !/^1\.\d+$/.test(payload.version)) return { ok: false, reason: 'version' }
  if (!('text' in payload)) return { ok: false, reason: 'missing' }
  if (typeof payload.text !== 'string') return { ok: false, reason: 'text' }
  const text = payload.text.trim()
  if (text.length === 0) return { ok: false, reason: 'text' }
  return { ok: true, note: { text: capped(text) } }
}

/** What the person did with a suggestion: added it to their profile, or chose not to. */
export type SuggestionSettled = 'added' | 'dismissed'

/** A suggestion as kept: the agent's record it came from, the envelope that carried it, and when this phone took it. */
export interface ReceivedSuggestedNote extends SuggestedNote {
  agentId: string
  /** The envelope's id: one card however often it arrives. */
  envelopeId: string
  /** ISO instant: when this phone took it, as a received chat message's time is. */
  at: string
  /** Absent until the person adds it or chooses not to. */
  settled?: SuggestionSettled
}

/** Where the suggestions are kept: {@link KeyedSuggestedNoteStore} in the app, {@link MemorySuggestedNoteStore} in tests. */
export interface SuggestedNoteStore {
  /** Keep `note`, unless one envelope's copy is already kept: a copy never replaces it, nor what was done with it. */
  add(note: ReceivedSuggestedNote): Promise<void>
  /** Agent `agentId`'s suggestions, oldest first. */
  list(agentId: string): Promise<ReceivedSuggestedNote[]>
  /** Record what the person did with one. A suggestion no longer kept is left so. */
  settle(agentId: string, envelopeId: string, settled: SuggestionSettled): Promise<void>
}

const RECORD_TYPE = 'keyring/agent-suggested-note'

/** How many suggestions are kept per agent: the newest, by the time this phone took them. */
export const SUGGESTED_NOTES_KEPT = 100

const byTime = (a: ReceivedSuggestedNote, b: ReceivedSuggestedNote) =>
  Date.parse(a.at) - Date.parse(b.at) || (a.envelopeId < b.envelopeId ? -1 : a.envelopeId > b.envelopeId ? 1 : 0)

/** Of one agent's suggestions, those past the newest {@link SUGGESTED_NOTES_KEPT}: the ones to drop. */
const pastTheCap = (notes: ReceivedSuggestedNote[]) =>
  [...notes].sort(byTime).slice(0, Math.max(0, notes.length - SUGGESTED_NOTES_KEPT))

/**
 * The suggestions in the wallet's generic records (`keyedRecords`): kind the agent's record id, key the envelope id.
 * An add and a settle of one suggestion take its own lock, so a copy arriving during a settle cannot undo it.
 */
export class KeyedSuggestedNoteStore implements SuggestedNoteStore {
  public constructor(private readonly agent: Agent) {}

  private lock<T>(agentId: string, envelopeId: string, work: () => Promise<T>): Promise<T> {
    return withKeyLock(`${RECORD_TYPE}|settle|${agentId}|${envelopeId}`, work)
  }

  public async add(note: ReceivedSuggestedNote): Promise<void> {
    await this.lock(note.agentId, note.envelopeId, async () => {
      if (await getKeyed(this.agent, RECORD_TYPE, note.agentId, note.envelopeId)) return
      await putKeyed(this.agent, RECORD_TYPE, note.agentId, note.envelopeId, { ...note })
    })
    const kept = await listKeyed<ReceivedSuggestedNote>(this.agent, RECORD_TYPE, note.agentId)
    for (const old of pastTheCap(kept)) await deleteKeyed(this.agent, RECORD_TYPE, note.agentId, old.envelopeId) // tier-exempt(deletes stored records): drops only this agent's oldest suggested-note cards past the cap of 100; a record type this release first writes
  }

  public async list(agentId: string): Promise<ReceivedSuggestedNote[]> {
    return (await listKeyed<ReceivedSuggestedNote>(this.agent, RECORD_TYPE, agentId)).sort(byTime)
  }

  public async settle(agentId: string, envelopeId: string, settled: SuggestionSettled): Promise<void> {
    await this.lock(agentId, envelopeId, async () => {
      const kept = await getKeyed<ReceivedSuggestedNote>(this.agent, RECORD_TYPE, agentId, envelopeId)
      if (!kept) return
      await putKeyed(this.agent, RECORD_TYPE, agentId, envelopeId, { ...kept, settled })
    })
  }
}

/** The suggestions in memory: for tests, and a service built with no store. The same rules as the keyed store. */
export class MemorySuggestedNoteStore implements SuggestedNoteStore {
  private readonly notes = new Map<string, ReceivedSuggestedNote>()

  public async add(note: ReceivedSuggestedNote): Promise<void> {
    const key = `${note.agentId} ${note.envelopeId}`
    if (this.notes.has(key)) return
    this.notes.set(key, { ...note })
    for (const old of pastTheCap(await this.list(note.agentId))) this.notes.delete(`${old.agentId} ${old.envelopeId}`)
  }

  public async list(agentId: string): Promise<ReceivedSuggestedNote[]> {
    return [...this.notes.values()].filter((n) => n.agentId === agentId).sort(byTime)
  }

  public async settle(agentId: string, envelopeId: string, settled: SuggestionSettled): Promise<void> {
    const key = `${agentId} ${envelopeId}`
    const kept = this.notes.get(key)
    if (kept) this.notes.set(key, { ...kept, settled })
  }
}
