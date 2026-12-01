import RNFS from 'react-native-fs'

/**
 * Importing a wallet backup so that a failed import leaves the wallet as it was.
 *
 * The framework's import needs the place of the current store to be empty, and empties it again when it fails. So the
 * current store is first copied aside. If the import then fails (a wrong backup password, a file that is not a
 * backup, no access to it), the current store is put back from that copy.
 *
 * **The copy.** One file in a folder of its own under the app's temporary files (`RNFS.TemporaryDirectoryPath`:
 * `NSTemporaryDirectory()` on iOS, the app's cache directory on Android). Both are private to the app and are left
 * out of a device backup by the platform; nothing is written to Documents, Downloads or any shared place. It is
 * encrypted under a key made for this one import, which is held in memory only: it is not stored and not logged, so a
 * copy that outlives the app is unreadable. The folder is removed when the import ends, whatever it came to, and at
 * the next start of the app if the app did not live to do that ({@link removeWalletImportCopies}).
 *
 * **Not covered:** the app being stopped between removing the current store and the end of the import or of putting
 * it back. There is then no store; the copy cannot be read.
 */

/** The folder the copy is kept in, under the app's temporary files. */
export const WALLET_IMPORT_COPY_FOLDER = 'wallet-import-copy'

const copyFolder = () => `${RNFS.TemporaryDirectoryPath}/${WALLET_IMPORT_COPY_FOLDER}`

/** Remove any copy an import set aside. A failure to look or to remove is not an error. */
export async function removeWalletImportCopies(): Promise<void> {
  const folder = copyFolder()
  if (await RNFS.exists(folder).catch(() => false)) await RNFS.unlink(folder).catch(() => undefined)
}

type StoreFile = { id: string; key: string; database: { type: 'sqlite'; config: { path: string } } }

/** The framework's store calls an import uses (`agent.modules.askar`). */
export interface WalletStorePort {
  readonly isStoreOpen: boolean
  closeStore(): Promise<void>
  deleteStore(): Promise<void>
  exportStore(options: { exportToStore: StoreFile }): Promise<void>
  importStore(options: { importFromStore: StoreFile }): Promise<void>
}

export type WalletImportOutcome =
  /** The backup is the wallet now. */
  | { result: 'imported' }
  /** The current store could not be set aside, so nothing was touched: the wallet is open, as it was. */
  | { result: 'notStarted'; error: unknown }
  /** The import failed and the wallet is as it was. Its store is closed: the app has to be started again. */
  | { result: 'failedAndPutBack'; error: unknown }
  /** The import failed, and so did putting the wallet back: there is no wallet store on this phone now. */
  | { result: 'failedAndNotPutBack'; error: unknown; putBackError: unknown }

/**
 * Import `backup` in place of the open wallet store, putting the current store back if the import fails.
 * `newKey` makes the key the copy is encrypted under; it is asked once, and the key is kept nowhere.
 */
export async function importWalletBackup(
  store: WalletStorePort,
  backup: { path: string; password: string },
  newKey: () => string,
  now: () => number = Date.now
): Promise<WalletImportOutcome> {
  const stamp = now()
  const copy: StoreFile = {
    id: `current-${stamp}`,
    key: newKey(),
    database: { type: 'sqlite', config: { path: `${copyFolder()}/current-${stamp}.db` } },
  }
  try {
    await removeWalletImportCopies()
    // Nothing is closed or removed before the copy exists.
    try {
      if (!store.isStoreOpen) throw new Error('The wallet is not open')
      await RNFS.mkdir(copyFolder())
      await store.exportStore({ exportToStore: copy })
    } catch (error) {
      return { result: 'notStarted', error }
    }
    await store.closeStore()
    try {
      await store.deleteStore()
    } catch (error) {
      // The current store is still in its place: nothing was imported, and nothing has to be put back.
      return { result: 'failedAndPutBack', error }
    }
    try {
      await store.importStore({
        importFromStore: {
          id: `import-${stamp}`,
          key: backup.password,
          database: { type: 'sqlite', config: { path: backup.path } },
        },
      })
      return { result: 'imported' }
    } catch (error) {
      try {
        await store.importStore({ importFromStore: copy })
        return { result: 'failedAndPutBack', error }
      } catch (putBackError) {
        return { result: 'failedAndNotPutBack', error, putBackError }
      }
    }
  } finally {
    await removeWalletImportCopies()
  }
}
