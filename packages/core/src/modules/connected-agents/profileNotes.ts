/**
 * The person's notes on their profile, read as "Your profile" reads them (the HCP management port's `list()`, which
 * answers every entry not withdrawn), and which items of a memory are already on the profile (§3.19, the bridge).
 *
 * - {@link useProfileNotes}: the notes, read once when mounted and again on `read()`. It needs the HCP ports, so it runs
 *   only where `ConnectedAgentsRoot` mounts them (HCP on, which the HCP lane being `'hcp'` implies).
 * - {@link keysOnProfile}: a memory's items that read "On your profile": the ones this phone added this session
 *   (`addedToProfile.ts`), and, once a read of the notes has landed, every fact whose words are a note's words
 *   ({@link noteWords}: trimmed, each run of spaces or line breaks one space, the case kept). So an item added before
 *   a wallet lock is still marked after it, and one whose note was deleted on "Your profile" is offered again on the
 *   next read, unless this phone added it this session (the session's record stays until the lock).
 *
 * Nothing here logs a note, an entry id or a key.
 *
 * @module connected-agents/profileNotes
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { useHcpPorts } from './hcp/hooks'
import { type MemoryItemView, profileFact } from './memoryItems'
import type { ProfileNote } from './screens/YourProfileView'

/** Words as compared with a note: trimmed, each run of white space one space; the case is kept. */
export const noteWords = (text: string): string => text.trim().replace(/\s+/g, ' ')

/**
 * The keys of `items` that read "On your profile": every key in `added` (this session's), and, when `notes` were read,
 * each fact about the person ({@link profileFact}) whose words (`profileText`, the words "Add to my profile" starts
 * with, else its text) are, as {@link noteWords}, a note's. Without notes (no read has landed yet) it is `added` as it
 * is.
 */
export function keysOnProfile(
  items: readonly MemoryItemView[] | undefined,
  notes: readonly ProfileNote[] | undefined,
  added: ReadonlySet<string>
): ReadonlySet<string> {
  if (!items || !notes) return added
  const words = new Set(notes.map((n) => noteWords(n.text ?? '')).filter((w) => w !== ''))
  const matched = items
    .filter((item) => profileFact(item) && words.has(noteWords(item.profileText ?? item.text)))
    .map((item) => item.key)
  if (matched.every((key) => added.has(key))) return added
  return new Set([...added, ...matched])
}

/**
 * The notes on the profile, through the management port. `notes` is undefined until a read succeeds; `failed` once the
 * last read did not (no port, a refusal, an unreachable VTA, or a throw). A read again keeps what is drawn meanwhile,
 * and only the last read asked sets anything. Inside the HCP ports only (`useHcpPorts` throws outside them).
 */
export function useProfileNotes(): { notes?: ProfileNote[]; failed: boolean; read: () => Promise<void> } {
  const { management } = useHcpPorts()
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const asked = useRef(0)
  const [notes, setNotes] = useState<ProfileNote[]>()
  const [failed, setFailed] = useState(false)
  const read = useCallback(async () => {
    const mine = ++asked.current
    const result = management ? await management.list().catch(() => undefined) : undefined
    if (!live.current || mine !== asked.current) return
    if (result?.ok) {
      setNotes(result.value.map((e) => ({ id: e.id, text: e.text })))
      setFailed(false)
    } else setFailed(true)
  }, [management])
  useEffect(() => {
    void read()
  }, [read])
  return { notes, failed, read }
}
