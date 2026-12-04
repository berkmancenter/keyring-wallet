/**
 * A new memory the person declares (step 7.27 track C, part 3, "A new memory (C3)"): Keyring sends
 * `hcp/entries/create/0.1` to the person's own VTA as its Management Client, without `accessToken`.
 *
 * Decided by the brief: the category is `general_preferences` for every memory added in the demo (the screen has no
 * category picker); `language` is the app's current language tag.
 *
 * The subject is not the manager DID. The VTA names the person by the Management Client's pairwise `subject.id`,
 * which Keyring cannot compute: it ignores the `subject.id` a tokenless create carries, stores the canonical one and
 * answers it in the whole `Entry` (VTI demo contract item 9). {@link addHcpMemory} reads that answer, keeps its
 * `subject.id` (`./subject.ts`) and sends it on later creates; before any answer it sends a placeholder. The manager
 * DID is still read from the VTA session, as the key the cache is kept under and the check that the phone is signed
 * in to its VTA.
 *
 * Nothing here logs the text, the payload or the response.
 *
 * @module connected-agents/hcp/newMemory
 */
import type { VtaSession } from '../services'
import { hcpSubjectPlaceholder, type HcpCreatedEntry, type HcpSubjectCache, readCreatedEntry } from './subject'
import { HCP_ENTRIES_CREATE } from './types'
import { callHcp, type HcpVtaPort, onHcpFailure } from './vtaPort'

/** The app's language tags. */
export type HcpMemoryLanguage = 'en' | 'fr' | 'pt-BR'

export const HCP_ENTRY_SCHEMA = 'https://hcp.example/spec/entry/2.0'
export const HCP_GENERAL_CONTEXT_PROFILE = 'https://hcp.example/spec/profiles/general-context/2.0'
export const HCP_MEMORY_CATEGORY = 'general_preferences'
/** The most characters (Unicode code points, as JSON Schema's `maxLength` counts them) a memory may have. */
export const HCP_MEMORY_MAX_CHARS = 4096

export interface HcpNewMemoryInput {
  text: string
  language: HcpMemoryLanguage
  /** The `subject.id` to send: the one the VTA last answered, or a placeholder before any (the VTA sets its own). */
  subjectId: string
  now: Date
}

/** The `entries/create` payload, exactly the brief's object. `text` is trimmed. */
export function hcpCreatePayload({ text, language, subjectId, now }: HcpNewMemoryInput): Record<string, unknown> {
  return {
    schema: HCP_ENTRY_SCHEMA,
    subject: { id: subjectId },
    content: { profile: HCP_GENERAL_CONTEXT_PROFILE, value: text.trim(), language },
    classification: { categories: [HCP_MEMORY_CATEGORY] },
    assertion: { declarationType: 'person-declared' },
    record: {
      provenance: { source: 'person-input', assertedBy: { id: subjectId }, assertedAt: now.toISOString() },
    },
  }
}

/** 1 to {@link HCP_MEMORY_MAX_CHARS} characters after trimming. */
export function hcpMemoryTextValid(text: string): boolean {
  const length = [...text.trim()].length
  return length >= 1 && length <= HCP_MEMORY_MAX_CHARS
}

export type HcpAddMemoryResult =
  /**
   * Saved. `entry` is the answer's `entry` as given; `created` is what Keyring read of it as a whole `Entry` (absent
   * when the answer is not one, e.g. a `Disclosure`: the memory is still saved, but no `subject.id` is learnt).
   */
  | { ok: true; entry: unknown; created?: HcpCreatedEntry }
  | { ok: false; invalid: true }
  | { ok: false; refused: string; message: { key: 'MemoryRefused' } }
  | { ok: false; unreachable: true; message: { key: 'MemoryNotSaved' | 'MemoryNoAnswer' } }
  | { ok: false; noManager: true; message: { key: 'MemoryNoVta' } }
  /**
   * The HCP flags are off: nothing was saved. No copy, on purpose: with the flags off the new-memory screen is not
   * reachable, so a string here would only show when something is already wrong.
   */
  | { ok: false; off: true }

/** The `refused` code given when the VTA answers without `entry`. */
export const HCP_NO_ENTRY = 'noEntry'

/** What adding a memory needs: the port, the VTA session, and where the answered `subject.id` is kept. */
export interface HcpAddMemoryDeps {
  port: HcpVtaPort
  /** `vtaAgent` in the app: its state's `managerDid`, read at each save, as `../services.ts`'s `administratorSigner`. */
  session: Pick<VtaSession, 'getState'>
  /**
   * The `subject.id` the VTA answered, per manager DID (`hcpSubjectStore`). Without one nothing is learnt, and every
   * create sends a placeholder (the VTA sets the canonical id either way).
   */
  subjects?: HcpSubjectCache
}

/** What the screen gives: never the subject, which is the VTA's, nor the manager DID, which is read from the session. */
export type HcpAddMemoryInput = Omit<HcpNewMemoryInput, 'subjectId'>

/**
 * Save a memory. Invalid text sends nothing. The manager DID is read from the session at each save (so a rotated key
 * is followed); with none (the phone is not signed in to its VTA) nothing is sent and the result is `noManager`, with
 * its own `MemoryNoVta` (not the unreachable string: nothing was sent). The `subject.id` sent is the one cached for
 * that manager DID, or a placeholder before the first answer. Success is a response with `entry`; when that is a whole
 * `Entry` naming a `subject.id` other than the cached one, it is cached (a failure to cache does not undo the save). A
 * response without `entry` is `refused` with {@link HCP_NO_ENTRY}. A refusal gives `MemoryRefused`, which offers no
 * retry; unreachable gives `MemoryNotSaved`, and a VTA that took the task but did not answer gives `MemoryNoAnswer` (the
 * memory may have been saved, so the words do not say it was not).
 */
export async function addHcpMemory(deps: HcpAddMemoryDeps, input: HcpAddMemoryInput): Promise<HcpAddMemoryResult> {
  if (typeof input.text !== 'string' || !hcpMemoryTextValid(input.text)) return { ok: false, invalid: true }
  const managerDid = deps.session.getState().managerDid
  if (typeof managerDid !== 'string' || managerDid === '') {
    return { ok: false, noManager: true, message: { key: 'MemoryNoVta' } }
  }
  const cached = await deps.subjects?.get(managerDid).catch(() => undefined)
  const subjectId = cached ?? hcpSubjectPlaceholder()
  const payload = hcpCreatePayload({ text: input.text, language: input.language, subjectId, now: input.now })
  const outcome = await callHcp<unknown>(deps.port, HCP_ENTRIES_CREATE, payload)
  if (!outcome.ok) {
    return onHcpFailure<HcpAddMemoryResult>(outcome, {
      refused: (code) => ({ ok: false, refused: code, message: { key: 'MemoryRefused' } }),
      unreachable: (noAnswer) => ({
        ok: false,
        unreachable: true,
        message: { key: noAnswer ? 'MemoryNoAnswer' : 'MemoryNotSaved' },
      }),
      off: () => ({ ok: false, off: true }),
    })
  }
  const value = outcome.value
  if (typeof value === 'object' && value !== null && 'entry' in value && (value as { entry: unknown }).entry != null) {
    const entry = (value as { entry: unknown }).entry
    const created = readCreatedEntry(entry)
    if (created?.subjectId !== undefined && created.subjectId !== cached) {
      await deps.subjects?.put(managerDid, created.subjectId).catch(() => undefined)
    }
    return created ? { ok: true, entry, created } : { ok: true, entry }
  }
  return { ok: false, refused: HCP_NO_ENTRY, message: { key: 'MemoryRefused' } }
}
