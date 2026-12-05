import { useCallback, useSyncExternalStore } from 'react'
import { DeviceEventEmitter } from 'react-native'

import { WALLET_LOCKED_EVENT } from '../../utils/walletLocked'

/**
 * What this phone added to the profile from a memory, this app session (§3.19, the bridge): per memory context id,
 * the keys of the items whose "Add to my profile" came back added. The memory's screen shows such an item as "On your
 * profile" instead of offering it again.
 *
 * Kept in memory only, never written to the phone, and forgotten when the wallet locks or the app stops: it says what
 * was added here since, not what the profile holds (another phone, or a delete under "Notes about you", is not seen).
 * Only keys are kept, never a value or the words sent. Nothing here logs a key or a context id.
 *
 * @module connected-agents/addedToProfile
 */

const EMPTY: ReadonlySet<string> = new Set()

let added = new Map<string, ReadonlySet<string>>()
const listeners = new Set<() => void>()

const changed = () => {
  for (const listener of listeners) listener()
}

const forgetAll = () => {
  if (added.size === 0) return
  added = new Map()
  changed()
}

DeviceEventEmitter.addListener(WALLET_LOCKED_EVENT, forgetAll)

/** Records that the item `key` of the memory `contextId` was added to the profile. */
export function markAddedToProfile(contextId: string, key: string): void {
  const keys = added.get(contextId) ?? EMPTY
  if (keys.has(key)) return
  // A new set, so a snapshot read before stays as it was (`useSyncExternalStore`).
  added = new Map(added).set(contextId, new Set([...keys, key]))
  changed()
}

/** The keys of the memory `contextId` added this session: the same set until one is added or a lock forgets them. */
export const addedToProfileKeys = (contextId: string): ReadonlySet<string> => added.get(contextId) ?? EMPTY

export function subscribeAddedToProfile(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The keys of the memory `memoryId` added this session, read again when one is added or a lock forgets them. */
export function useAddedToProfile(memoryId: string): ReadonlySet<string> {
  const snapshot = useCallback(() => addedToProfileKeys(memoryId), [memoryId])
  return useSyncExternalStore(subscribeAddedToProfile, snapshot, snapshot)
}

/** For tests: forget everything added. */
export function resetAddedToProfile(): void {
  forgetAll() // tier-exempt(deletes stored records): empties an in-memory list of this session's added keys; nothing here is stored on the phone
}
