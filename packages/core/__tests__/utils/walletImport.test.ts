/**
 * A failed wallet import leaves the wallet as it was (utils/walletImport.ts).
 *
 * The store here behaves as the framework's does: an import needs the store's place to be empty and empties it again
 * when it fails; a file opens only with the key it was written under.
 */
import RNFS from 'react-native-fs'

import {
  WALLET_IMPORT_COPY_FOLDER,
  importWalletBackup,
  removeWalletImportCopies,
  type WalletStorePort,
} from '../../src/utils/walletImport'

type File = { content: string; key: string }

const mockDisk = {
  /** Files by path: backups the person chose, and whatever the import writes. */
  files: new Map<string, File>(),
  folders: new Set<string>(),
}

jest.mock('react-native-fs', () => ({
  TemporaryDirectoryPath: '/app/tmp',
  DocumentDirectoryPath: '/app/Documents',
  CachesDirectoryPath: '/app/Caches',
  DownloadDirectoryPath: '/shared/Download',
  exists: jest.fn(async (path: string) => mockDisk.folders.has(path) || mockDisk.files.has(path)),
  mkdir: jest.fn(async (path: string) => void mockDisk.folders.add(path)),
  unlink: jest.fn(async (path: string) => {
    mockDisk.folders.delete(path)
    for (const file of [...mockDisk.files.keys()]) if (file.startsWith(`${path}/`)) mockDisk.files.delete(file)
  }),
}))

const COPY_FOLDER = `/app/tmp/${WALLET_IMPORT_COPY_FOLDER}`
const BACKUP = '/shared/Download/backup.db'
const copies = () => [...mockDisk.files.keys()].filter((p) => p.startsWith(COPY_FOLDER))

/** A phone with an open wallet, and the framework's store calls over it. */
function phone() {
  const wallet = { content: 'the wallet as it was' as string | undefined, open: true }
  const calls: string[] = []
  const fail = { export: false, delete: false, importOf: new Set<string>() }
  const logged: string[] = []
  const store: WalletStorePort = {
    get isStoreOpen() {
      return wallet.open
    },
    closeStore: async () => {
      calls.push('close')
      wallet.open = false
    },
    deleteStore: async () => {
      calls.push('delete')
      if (fail.delete) throw new Error('the store could not be removed')
      wallet.content = undefined
    },
    exportStore: async ({ exportToStore }) => {
      calls.push('export')
      if (fail.export) throw new Error('no space left on device')
      if (!wallet.open || wallet.content === undefined) throw new Error('No store available on agent context')
      mockDisk.files.set(exportToStore.database.config.path, { content: wallet.content, key: exportToStore.key })
    },
    importStore: async ({ importFromStore }) => {
      const path = importFromStore.database.config.path
      calls.push(path.startsWith(COPY_FOLDER) ? 'import the copy' : 'import the backup')
      // As the framework logs a failed import: the store's id and the error, never a key.
      const refuse = (message: string) => {
        logged.push(`Error importing store '${importFromStore.id}': ${message}`)
        return new Error(`Error importing store '${importFromStore.id}': ${message}`)
      }
      if (wallet.content !== undefined) throw refuse('wallet already exists')
      if (fail.importOf.has(path.startsWith(COPY_FOLDER) ? 'copy' : 'backup')) throw refuse('disk I/O error')
      const file = mockDisk.files.get(path)
      if (!file) throw refuse('database path was not found')
      if (file.key !== importFromStore.key) throw refuse('invalid key')
      wallet.content = file.content
    },
  }
  const keys: string[] = []
  const newKey = () => {
    const key = `random-key-${keys.length + 1}-${Math.random().toString(36).slice(2)}`
    keys.push(key)
    return key
  }
  const run = (password = 'the backup password', path = BACKUP) => importWalletBackup(store, { path, password }, newKey)
  return { wallet, calls, fail, logged, keys, store, run }
}

beforeEach(() => {
  mockDisk.files.clear()
  mockDisk.folders.clear()
  mockDisk.files.set(BACKUP, { content: 'the wallet in the backup', key: 'the backup password' })
})

describe('an import that works', () => {
  it('the backup is the wallet now, and nothing set aside is left', async () => {
    const p = phone()
    expect(await p.run()).toEqual({ result: 'imported' })
    expect(p.wallet.content).toBe('the wallet in the backup')
    expect(p.calls).toEqual(['export', 'close', 'delete', 'import the backup'])
    expect(copies()).toEqual([])
    expect(mockDisk.folders.has(COPY_FOLDER)).toBe(false)
  })
})

describe('an import that fails leaves the wallet as it was', () => {
  it.each([
    ['the backup password is wrong', 'not the password', BACKUP, 'invalid key'],
    ['the file is not there', 'the backup password', '/shared/Download/missing.db', 'database path was not found'],
  ])('%s: the wallet is put back, and nothing set aside is left', async (_what, password, path, why) => {
    const p = phone()
    const outcome = await p.run(password, path)
    expect(outcome).toMatchObject({ result: 'failedAndPutBack' })
    expect(String((outcome as { error: Error }).error.message)).toContain(why)
    expect(p.wallet.content).toBe('the wallet as it was')
    expect(p.calls).toEqual(['export', 'close', 'delete', 'import the backup', 'import the copy'])
    expect(copies()).toEqual([])
  })

  it('the current store is set aside before anything is closed or removed', async () => {
    const p = phone()
    await p.run('not the password')
    expect(p.calls.indexOf('export')).toBeLessThan(p.calls.indexOf('close'))
    expect(p.calls.indexOf('export')).toBeLessThan(p.calls.indexOf('delete'))
  })

  it('it cannot be set aside: nothing is closed, removed or imported, and the wallet is still open', async () => {
    const p = phone()
    p.fail.export = true
    const outcome = await p.run()
    expect(outcome).toMatchObject({ result: 'notStarted' })
    expect(p.calls).toEqual(['export'])
    expect(p.wallet).toEqual({ content: 'the wallet as it was', open: true })
    expect(copies()).toEqual([])
  })

  it('the wallet is not open: the same, with nothing asked of the store', async () => {
    const p = phone()
    p.wallet.open = false
    expect(await p.run()).toMatchObject({ result: 'notStarted' })
    expect(p.calls).toEqual([])
    expect(p.wallet.content).toBe('the wallet as it was')
  })

  it('the current store cannot be removed: nothing is imported over it, and it is still there', async () => {
    const p = phone()
    p.fail.delete = true
    expect(await p.run()).toMatchObject({ result: 'failedAndPutBack' })
    expect(p.calls).toEqual(['export', 'close', 'delete'])
    expect(p.wallet.content).toBe('the wallet as it was')
    expect(copies()).toEqual([])
  })

  it('putting it back fails too: that is its own outcome, with both errors, and nothing set aside is left', async () => {
    const p = phone()
    p.fail.importOf.add('copy')
    const outcome = await p.run('not the password')
    expect(outcome).toMatchObject({ result: 'failedAndNotPutBack' })
    const { error, putBackError } = outcome as { error: Error; putBackError: Error }
    expect(error.message).toContain('invalid key')
    expect(putBackError.message).toContain('disk I/O error')
    expect(p.wallet.content).toBeUndefined()
    expect(copies()).toEqual([])
  })
})

describe('the copy set aside', () => {
  it("is under the app's temporary files, in a folder of its own, and nowhere shared", async () => {
    const p = phone()
    const seen: string[] = []
    const exportStore = p.store.exportStore
    p.store.exportStore = async (options) => {
      seen.push(options.exportToStore.database.config.path)
      return exportStore(options)
    }
    await p.run()
    expect(seen).toHaveLength(1)
    expect(seen[0].startsWith(`${RNFS.TemporaryDirectoryPath}/${WALLET_IMPORT_COPY_FOLDER}/`)).toBe(true)
    for (const elsewhere of [RNFS.DocumentDirectoryPath, RNFS.CachesDirectoryPath, RNFS.DownloadDirectoryPath])
      expect(seen[0].startsWith(elsewhere)).toBe(false)
  })

  it('is written under a key made for this one import: not the backup password, not the same twice, never logged', async () => {
    const p = phone()
    let written: File | undefined
    const exportStore = p.store.exportStore
    p.store.exportStore = async (options) => {
      await exportStore(options)
      written = mockDisk.files.get(options.exportToStore.database.config.path)
    }
    await p.run('not the password')
    // The app is started again, which opens the wallet that was put back.
    p.wallet.open = true
    await p.run('not the password')
    expect(p.keys).toHaveLength(2)
    expect(p.keys[0]).not.toBe(p.keys[1])
    expect(written?.key).toBe(p.keys[1])
    expect(p.keys).not.toContain('not the password')
    // What a failed import logs names the store and the error, and no key.
    expect(p.logged.length).toBeGreaterThan(0)
    for (const line of p.logged) for (const key of p.keys) expect(line).not.toContain(key)
  })

  it('left by an app that was stopped mid-import: removed at the next start, and before the next import', async () => {
    mockDisk.folders.add(COPY_FOLDER)
    mockDisk.files.set(`${COPY_FOLDER}/current-1.db`, { content: 'the wallet as it was', key: 'a key nobody has' })
    await removeWalletImportCopies()
    expect(copies()).toEqual([])
    expect(mockDisk.folders.has(COPY_FOLDER)).toBe(false)
    // CONTROL: nothing else is touched, and with nothing there nothing is removed.
    expect(mockDisk.files.has(BACKUP)).toBe(true)
    ;(RNFS.unlink as jest.Mock).mockClear()
    await removeWalletImportCopies()
    expect(RNFS.unlink).not.toHaveBeenCalled()
    // An import starts by removing what an earlier one left.
    mockDisk.folders.add(COPY_FOLDER)
    mockDisk.files.set(`${COPY_FOLDER}/current-1.db`, { content: 'older', key: 'a key nobody has' })
    const p = phone()
    const seen: string[][] = []
    const exportStore = p.store.exportStore
    p.store.exportStore = async (options) => {
      seen.push(copies())
      return exportStore(options)
    }
    await p.run()
    expect(seen).toEqual([[]])
  })

  it('a failure to look for it or to remove it is not an error', async () => {
    ;(RNFS.exists as jest.Mock).mockRejectedValueOnce(new Error('no access'))
    await expect(removeWalletImportCopies()).resolves.toBeUndefined()
    mockDisk.folders.add(COPY_FOLDER)
    ;(RNFS.unlink as jest.Mock).mockRejectedValueOnce(new Error('busy'))
    await expect(removeWalletImportCopies()).resolves.toBeUndefined()
  })
})
