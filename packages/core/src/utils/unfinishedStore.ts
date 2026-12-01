/**
 * A wallet store whose first making was cut short.
 *
 * The store is made on its first open, when the agent starts for the first time. If the app is stopped in that
 * moment, the store's database file can be left without its tables, and every open of it fails with "no such table:
 * config". That is neither a missing store (which the PIN check takes as "not made yet") nor a store that refuses
 * the key (a wrong PIN). With nothing to fall back on, the person could not get past the PIN screen short of a
 * reinstall. The PIN check (contexts/auth.tsx) uses these two helpers to set such a store aside and make it again,
 * only while the wallet's setup has not finished: until then nothing has been written to it.
 *
 * @module utils/unfinishedStore
 */
import { Agent, FileSystem, InjectionSymbols } from '@credo-ts/core'
import RNFS from 'react-native-fs'

/** The database's own words for a store file with no tables, as the store library passes them on. */
export const UNFINISHED_STORE_ERROR = 'no such table: config'

/** Whether opening the store failed because its file has no tables: the error, or any error it was caused by, says so. */
export function isUnfinishedStore(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; current && depth < 6; depth++) {
    const message = (current as { message?: unknown }).message
    if (typeof message === 'string' && message.includes(UNFINISHED_STORE_ERROR)) return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

/**
 * The folder a store of this id lives in, as the store library derives it when its configuration names no path:
 * `<data path>/wallet/<id>/sqlite.db` (`@credo-ts/askar`, `uriFromStoreConfig`).
 */
export function storeFolder(dataPath: string, storeId: string): string {
  return `${dataPath}/wallet/${storeId}`
}

/**
 * Move the store's whole folder aside (the database and any file beside it), so the next start makes the store
 * again. Moved, never removed: what was there can still be looked at. Answers where it went.
 */
export async function setUnfinishedStoreAside(
  agent: Agent,
  storeId: string,
  now: () => number = Date.now
): Promise<string> {
  const { dataPath } = agent.dependencyManager.resolve<FileSystem>(InjectionSymbols.FileSystem)
  const from = storeFolder(dataPath, storeId)
  const to = `${from}.unfinished-${now()}`
  await RNFS.moveFile(from, to)
  return to
}
