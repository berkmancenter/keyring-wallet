import { TypedArrayEncoder } from '@credo-ts/core'
import RNFS from 'react-native-fs'

/**
 * Importing a wallet backup so that a failed import leaves the wallet as it was.
 *
 * The framework's import needs the place of the current store to be empty, and empties it again when it fails. So the
 * current store is first copied aside. If the import then fails (a wrong backup password, a file that is not a
 * backup, no access to it), the current store is put back from that copy.
 *
 * **Nothing else may use the store meanwhile.** While an agent runs, anything that reads the wallet opens the store
 * again, and makes a new empty one when it finds none. So once the copy exists the agent is shut down: a shut-down
 * agent can still open a store that is there, and can no longer make one. The app's own timers may still ask it for
 * something, so before the import, and before each try of putting the wallet back, the store's place is cleared,
 * which closes whatever is open first.
 *
 * **The copy.** One file in a folder of its own under the app's temporary files (`RNFS.TemporaryDirectoryPath`:
 * `NSTemporaryDirectory()` on iOS, the app's cache directory on Android). Both are private to the app; nothing is
 * written to Documents, Downloads or any shared place. It is encrypted under a key made here for this one import:
 * 32 random bytes, used as the store's key as they are (a passphrase would be put through a key derivation, which
 * adds nothing to a random key and costs time on each write and read of the copy). The key is held in memory only:
 * it is not stored and not logged, so a copy that outlives the app is unreadable. The copy is removed when the
 * import ends with the wallet in place (imported, or put back), and at the next start of the app if the app did not
 * live to do that ({@link removeWalletImportCopies}).
 *
 * **It is never removed while an import is under way, nor while the wallet is not put back.** From before the copy
 * is made until the import has returned, and after that for as long as a wallet waits to be put back, it may be the
 * only copy of the wallet: nothing that removes copies touches it, and a second import does not start. While a
 * wallet waits, the copy and its key are kept for as long as the app runs, and {@link retryWalletPutBack} tries
 * again.
 *
 * **Not covered:** the app being stopped between removing the current store and the end of the import or of putting
 * it back. There is then no store, and the copy cannot be read.
 */

/** The folder the copy is kept in, under the app's temporary files. */
export const WALLET_IMPORT_COPY_FOLDER = 'wallet-import-copy'

/** How long the agent is given to shut down before the import goes on without waiting for it. */
export const WALLET_IMPORT_SHUTDOWN_WAIT_MS = 10_000

const copyFolder = () => `${RNFS.TemporaryDirectoryPath}/${WALLET_IMPORT_COPY_FOLDER}`

type StoreFile = {
  id: string
  key: string
  /** `raw`: the key is used as it is. Absent: it is a passphrase, put through the store's key derivation. */
  keyDerivationMethod?: 'raw'
  database: { type: 'sqlite'; config: { path: string } }
}

/** The framework's store calls an import uses (`agent.modules.askar`). */
export interface WalletStorePort {
  readonly isStoreOpen: boolean
  deleteStore(): Promise<void>
  exportStore(options: { exportToStore: StoreFile }): Promise<void>
  importStore(options: { importFromStore: StoreFile }): Promise<void>
}

/** What an import needs of the running app. */
export interface WalletImportHost {
  store: WalletStorePort
  /** Random bytes from the agent's key service: the copy's key is made from them, here and nowhere else. */
  randomBytes(length: number): Uint8Array
  /** Shut the agent down, so that nothing reads the wallet while its store is being replaced. */
  shutdown(): Promise<void>
  /**
   * Stop every message pickup the app runs, before the shutdown is asked. The app's own pickup timers are not the
   * agent's, so its shutdown does not stop them, and a shutdown that runs out of time stops nothing at all.
   */
  stopPickup?(): Promise<void>
}

export type WalletImportOutcome =
  /** The backup is the wallet now. */
  | { result: 'imported' }
  /** Another import is under way in this run of the app: this one did nothing at all. */
  | { result: 'alreadyUnderWay' }
  /** The current store could not be set aside, so nothing was touched: the wallet is open, as it was. */
  | { result: 'notStarted'; error: unknown }
  /** The import failed and the wallet is as it was. Its store is closed: the app has to be started again. */
  | { result: 'failedAndPutBack'; error: unknown }
  /**
   * The import failed, and the wallet could not be put back. The copy and its key are kept while the app runs:
   * {@link retryWalletPutBack} tries again. Closing the app now loses the wallet.
   */
  | { result: 'failedAndNotPutBack'; error: unknown; putBackError: unknown }

/** A wallet that an import in this run of the app has not been able to put back: its copy, and the import's error. */
let notPutBack: { store: WalletStorePort; copy: StoreFile; error: unknown } | undefined

/** Whether an import in this run of the app left the wallet not put back (its copy is being kept). */
export const walletWaitsToBePutBack = (): boolean => notPutBack !== undefined

/**
 * An import, or a try of putting the wallet back, is under way in this run of the app: set before the copy is made
 * and until the step has returned. While it is set the copy is in use.
 */
let underWay = false

/** Whether an import or a try of putting the wallet back is under way. */
export const walletImportUnderWay = (): boolean => underWay

/** Called once each, when what is under way has returned. */
let settled: (() => void)[] = []

/**
 * Resolves when the import or the try under way has returned; at once when none is. For a screen opened while one
 * runs, which did not start it and gets no outcome of its own.
 */
export function whenWalletImportSettles(): Promise<void> {
  if (!underWay) return Promise.resolve()
  return new Promise((resolve) => settled.push(resolve))
}

/** No longer under way: tell whoever waits. */
function nowSettled(): void {
  underWay = false
  const waiting = settled
  settled = []
  for (const tell of waiting) tell()
}

/**
 * Remove the folder the copies are kept in. A failure to look or to remove is not an error. `still` is asked again
 * once the folder has been looked for, since that takes a moment: nothing is removed when it then answers no.
 */
async function removeCopies(still: () => boolean = () => true): Promise<void> {
  const folder = copyFolder()
  if (!(await RNFS.exists(folder).catch(() => false))) return
  if (!still()) return
  await RNFS.unlink(folder).catch(() => undefined)
}

/**
 * Remove any copy an import set aside, for a caller outside an import (the start of the app). Not while an import
 * is under way, and not while a wallet waits to be put back: the copy is then in use, and may be the only copy of
 * the wallet.
 */
export async function removeWalletImportCopies(): Promise<void> {
  // Asked once the folder has been looked for, just before the removal: an import may have begun meanwhile.
  await removeCopies(() => !underWay && !notPutBack)
}

/**
 * Clear the store's place: the framework's removal closes whatever is open first. A failure is not an error here:
 * the import that follows is refused when the place is not empty, and says so.
 */
async function clearPlace(store: WalletStorePort): Promise<void> {
  await store.deleteStore().catch(() => undefined)
}

/** Put the wallet back from its copy: twice, each time on a cleared place. The last error when both fail. */
async function putBack(store: WalletStorePort, copy: StoreFile): Promise<{ ok: true } | { ok: false; error: unknown }> {
  let last: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    await clearPlace(store)
    try {
      await store.importStore({ importFromStore: copy })
      return { ok: true }
    } catch (error) {
      last = error
    }
  }
  return { ok: false, error: last }
}

/**
 * Try again to put back a wallet an import in this run of the app could not put back. `putBack` when it is in place
 * again (its store closed: the app has to be started again); nothing to do when none is waiting.
 */
export async function retryWalletPutBack(): Promise<WalletPutBackOutcome> {
  if (!notPutBack) return { result: 'nothingWaits' }
  // One try at a time: a second ask while one runs is answered by the one that runs.
  if (!retrying) retrying = putBackWaiting().finally(() => (retrying = undefined))
  return retrying
}

export type WalletPutBackOutcome =
  | { result: 'putBack'; error: unknown }
  | { result: 'failedAndNotPutBack'; error: unknown; putBackError: unknown }
  | { result: 'nothingWaits' }

let retrying: Promise<WalletPutBackOutcome> | undefined

async function putBackWaiting(): Promise<WalletPutBackOutcome> {
  const waiting = notPutBack
  if (!waiting) return { result: 'nothingWaits' }
  const wasUnderWay = underWay
  underWay = true
  try {
    const back = await putBack(waiting.store, waiting.copy)
    if (!back.ok) return { result: 'failedAndNotPutBack', error: waiting.error, putBackError: back.error }
    notPutBack = undefined
    await removeCopies()
    return { result: 'putBack', error: waiting.error }
  } finally {
    if (!wasUnderWay) nowSettled()
  }
}

/**
 * Import `backup` in place of the open wallet store, putting the current store back if the import fails. With a
 * wallet still waiting to be put back from an earlier try, that is done first, and nothing is imported. With another
 * import under way, nothing is done at all.
 */
export async function importWalletBackup(
  host: WalletImportHost,
  backup: { path: string; password: string },
  now: () => number = Date.now
): Promise<WalletImportOutcome> {
  if (underWay) return { result: 'alreadyUnderWay' }
  // Set before anything is read or written, and until this has returned: the copy is not removed meanwhile.
  underWay = true
  try {
    return await importUnderWay(host, backup, now)
  } finally {
    nowSettled()
  }
}

async function importUnderWay(
  host: WalletImportHost,
  backup: { path: string; password: string },
  now: () => number
): Promise<WalletImportOutcome> {
  if (notPutBack) {
    const again = await retryWalletPutBack()
    if (again.result === 'failedAndNotPutBack') return again
    return { result: 'failedAndPutBack', error: again.result === 'putBack' ? again.error : undefined }
  }
  const { store } = host
  const stamp = now()
  let copy: StoreFile
  // Nothing is closed or removed before the copy exists.
  try {
    await removeCopies()
    if (!store.isStoreOpen) throw new Error('The wallet is not open')
    copy = {
      id: `current-${stamp}`,
      // For this import only: made here, kept in memory, written nowhere. 32 random bytes, used as the key itself.
      key: TypedArrayEncoder.toBase58(host.randomBytes(32)),
      keyDerivationMethod: 'raw',
      database: { type: 'sqlite', config: { path: `${copyFolder()}/current-${stamp}.db` } },
    }
    await RNFS.mkdir(copyFolder())
    await store.exportStore({ exportToStore: copy })
  } catch (error) {
    await removeCopies()
    return { result: 'notStarted', error }
  }
  // From here the wallet's store is being replaced: nothing else may read it. Pickup is stopped first, and waited for
  // for up to WALLET_IMPORT_SHUTDOWN_WAIT_MS of its own, then the agent's shutdown for up to as long again: up to twice
  // that in all. A shutdown that does not finish in time still leaves no pickup reading or writing the store below.
  let pickupWaited: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.resolve()
      .then(() => host.stopPickup?.())
      .catch(() => undefined),
    new Promise<void>((resolve) => {
      pickupWaited = setTimeout(resolve, WALLET_IMPORT_SHUTDOWN_WAIT_MS)
    }),
  ])
  clearTimeout(pickupWaited)
  // The import goes on if the agent does not shut down in time, or fails to; every step below clears the place first.
  let waited: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.resolve()
      .then(() => host.shutdown())
      .catch(() => undefined),
    new Promise<void>((resolve) => {
      waited = setTimeout(resolve, WALLET_IMPORT_SHUTDOWN_WAIT_MS)
    }),
  ])
  clearTimeout(waited)
  let failure: unknown
  try {
    await clearPlace(store)
    await store.importStore({
      importFromStore: {
        id: `import-${stamp}`,
        key: backup.password,
        database: { type: 'sqlite', config: { path: backup.path } },
      },
    })
    await removeCopies()
    return { result: 'imported' }
  } catch (error) {
    failure = error
  }
  const back = await putBack(store, copy)
  if (back.ok) {
    await removeCopies()
    return { result: 'failedAndPutBack', error: failure }
  }
  // The copy is the only copy of the wallet now: it is kept, with its key, for as long as the app runs.
  notPutBack = { store, copy, error: failure }
  return { result: 'failedAndNotPutBack', error: failure, putBackError: back.error }
}

/** For tests: forget a wallet waiting to be put back, as a new run of the app does. */
export const forgetWalletWaitingToBePutBack = (): void => {
  notPutBack = undefined
  retrying = undefined
  nowSettled()
}
