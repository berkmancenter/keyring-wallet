/**
 * A failed wallet import leaves the wallet as it was (utils/walletImport.ts), also when the agent reads its store
 * while the import is under way.
 *
 * The store here follows the framework's store manager as read at the installed version (`@credo-ts/askar`,
 * `AskarStoreManager`):
 * - a read with no store open opens the store that is there, and makes a new, empty one when none is found and the
 *   agent is initialised; a shut-down agent makes none;
 * - an import is refused while a store is open and when the store's place is not empty; when it fails after that it
 *   empties the place, and leaves open whatever a read opened meanwhile;
 * - a removal closes what is open first.
 *
 * `walletImport.realStore.credo.test.ts` runs the main cases over the real store manager and real files.
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import RNFS from 'react-native-fs'

import {
  WALLET_IMPORT_COPY_FOLDER,
  WALLET_IMPORT_SHUTDOWN_WAIT_MS,
  forgetWalletWaitingToBePutBack,
  importWalletBackup,
  removeWalletImportCopies,
  retryWalletPutBack,
  walletImportUnderWay,
  walletWaitsToBePutBack,
  whenWalletImportSettles,
  type WalletImportHost,
  type WalletStorePort,
} from '../../src/utils/walletImport'

type File = { content: string; key: string; raw?: boolean }

const mockDisk = {
  /** Files by path: the wallet's own store, backups the person chose, and whatever the import writes. */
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
const WALLET = '/app/data/wallet.db'
const BACKUP = '/shared/Download/backup.db'
const AS_IT_WAS = 'the wallet as it was'
const IN_THE_BACKUP = 'the wallet in the backup'
const NEW_AND_EMPTY = 'a new, empty wallet'
const copies = () => [...mockDisk.files.keys()].filter((p) => p.startsWith(COPY_FOLDER))
const wallet = () => mockDisk.files.get(WALLET)?.content

/**
 * Every point of an import at which the agent could read its store, in the order a failed import passes them. The
 * first test below holds this list to what a run passes.
 */
const POINTS = [
  'before the agent is shut down',
  'after the agent is shut down',
  'before removal 1',
  'after removal 1',
  'while import 1 runs',
  'before removal 2',
  'after removal 2',
  'while import 2 runs',
]

type Shutdown = 'works' | 'fails' | 'never ends'

/** A phone with an open wallet, the framework's store calls over it, and an agent that may read at any point. */
function phone(shutdown: Shutdown = 'works') {
  const agent = { open: true, initialized: true }
  const calls: string[] = []
  const points: string[] = []
  /** The points at which the agent reads its store. */
  const readAt = new Set<string>()
  /** What else happens at a point: a second import, something that removes copies. */
  const doAt = new Map<string, () => Promise<unknown>>()
  const done: unknown[] = []
  /** What each read came to. */
  const reads: string[] = []
  const fail = { export: false, delete: false, copyImports: 0, randomBytes: false }
  const count = { removal: 0, import: 0 }
  const keys: { length: number; base64: string; asKey: string }[] = []

  const read = () => {
    if (agent.open) return reads.push('already open')
    if (mockDisk.files.has(WALLET)) {
      agent.open = true
      return reads.push('opened the store that is there')
    }
    if (!agent.initialized) return reads.push('found no store, and made none')
    mockDisk.files.set(WALLET, { content: NEW_AND_EMPTY, key: 'the wallet key' })
    agent.open = true
    return reads.push('made a new, empty store')
  }
  const at = async (point: string) => {
    points.push(point)
    if (readAt.has(point)) read()
    const act = doAt.get(point)
    if (act) {
      doAt.delete(point)
      done.push(await act())
    }
  }

  const store: WalletStorePort = {
    get isStoreOpen() {
      return agent.open
    },
    deleteStore: async () => {
      const n = ++count.removal
      await at(`before removal ${n}`)
      calls.push('delete')
      agent.open = false
      if (fail.delete) throw new Error('the store could not be removed')
      mockDisk.files.delete(WALLET)
      await at(`after removal ${n}`)
    },
    exportStore: async ({ exportToStore }) => {
      calls.push('export')
      if (fail.export) throw new Error('no space left on device')
      const current = mockDisk.files.get(WALLET)
      if (!agent.open || !current) throw new Error('Unable to export store. No store available on agent context')
      const path = exportToStore.database.config.path
      if (mockDisk.files.has(path)) throw new Error(`Unable to create export, wallet export at path '${path}' exists`)
      mockDisk.files.set(path, {
        content: current.content,
        key: exportToStore.key,
        raw: exportToStore.keyDerivationMethod === 'raw',
      })
    },
    importStore: async ({ importFromStore }) => {
      const n = ++count.import
      const path = importFromStore.database.config.path
      const what = path.startsWith(COPY_FOLDER) ? 'copy' : 'backup'
      calls.push(`import the ${what}`)
      if (agent.open) throw new Error('To import a store the current store needs to be closed first')
      if (mockDisk.files.has(WALLET)) throw new Error(`Unable to import store. Path '${WALLET}' already exists`)
      await at(`while import ${n} runs`)
      // From here a failure empties the store's place, whatever is in it by now.
      const refuse = (message: string) => {
        mockDisk.files.delete(WALLET)
        return new Error(`Error importing store '${importFromStore.id}': ${message}`)
      }
      if (what === 'copy' && fail.copyImports > 0) {
        fail.copyImports--
        throw refuse('disk I/O error')
      }
      const file = mockDisk.files.get(path)
      if (!file) throw refuse('database path was not found')
      if (file.key !== importFromStore.key) throw refuse('invalid key')
      if (mockDisk.files.has(WALLET)) throw refuse('database already exists')
      mockDisk.files.set(WALLET, { content: file.content, key: 'the wallet key' })
    },
  }

  const host: WalletImportHost = {
    store,
    randomBytes: (length) => {
      if (fail.randomBytes) throw new Error('no random source')
      const bytes = new Uint8Array(length).map((_, i) => (keys.length * 53 + i * 7 + 1) % 256)
      keys.push({ length, base64: Buffer.from(bytes).toString('base64'), asKey: TypedArrayEncoder.toBase58(bytes) })
      return bytes
    },
    shutdown: async () => {
      await at('before the agent is shut down')
      calls.push('shutdown')
      if (shutdown === 'fails') throw new Error('the agent did not shut down')
      if (shutdown === 'never ends') return new Promise<void>(() => undefined)
      agent.open = false
      agent.initialized = false
      await at('after the agent is shut down')
    },
  }
  const run = (password = 'the backup password', path = BACKUP) => importWalletBackup(host, { path, password })
  return { agent, calls, points, readAt, doAt, done, reads, fail, keys, store, host, run }
}

beforeEach(() => {
  forgetWalletWaitingToBePutBack()
  mockDisk.files.clear()
  mockDisk.folders.clear()
  mockDisk.files.set(WALLET, { content: AS_IT_WAS, key: 'the wallet key' })
  mockDisk.files.set(BACKUP, { content: IN_THE_BACKUP, key: 'the backup password' })
})

describe('an import that works', () => {
  it('the backup is the wallet now, and nothing set aside is left', async () => {
    const p = phone()
    expect(await p.run()).toEqual({ result: 'imported' })
    expect(wallet()).toBe(IN_THE_BACKUP)
    expect(p.calls).toEqual(['export', 'shutdown', 'delete', 'import the backup'])
    expect(copies()).toEqual([])
    expect(mockDisk.folders.has(COPY_FOLDER)).toBe(false)
    expect(walletWaitsToBePutBack()).toBe(false)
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
    expect(wallet()).toBe(AS_IT_WAS)
    expect(p.calls).toEqual(['export', 'shutdown', 'delete', 'import the backup', 'delete', 'import the copy'])
    expect(copies()).toEqual([])
    expect(walletWaitsToBePutBack()).toBe(false)
    // The list of points the cases below read at is every point such a run passes.
    expect(p.points).toEqual(POINTS)
  })

  it('the current store is set aside before the agent is shut down, and before anything is removed', async () => {
    const p = phone('fails')
    await p.run('not the password')
    expect(p.calls.slice(0, 3)).toEqual(['export', 'shutdown', 'delete'])
    // CONTROL: the store was still open when it was removed, so the removal is what closed it.
    expect(p.agent.open).toBe(false)
  })

  it('it cannot be set aside: nothing is shut down, closed, removed or imported, and the wallet is still open', async () => {
    const p = phone()
    p.fail.export = true
    const outcome = await p.run()
    expect(outcome).toMatchObject({ result: 'notStarted' })
    expect(p.calls).toEqual(['export'])
    expect(p.agent).toEqual({ open: true, initialized: true })
    expect(wallet()).toBe(AS_IT_WAS)
    expect(copies()).toEqual([])
  })

  it('the wallet is not open: the same, with nothing asked of the store', async () => {
    const p = phone()
    p.agent.open = false
    expect(await p.run()).toMatchObject({ result: 'notStarted' })
    expect(p.calls).toEqual([])
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it("the copy's key cannot be made: the same, and it is an outcome, not a throw", async () => {
    const p = phone()
    p.fail.randomBytes = true
    const outcome = await p.run()
    expect(outcome).toMatchObject({ result: 'notStarted' })
    expect((outcome as { error: Error }).error.message).toBe('no random source')
    expect(p.calls).toEqual([])
    expect(p.agent).toEqual({ open: true, initialized: true })
  })
})

describe('the agent reads its store while the import is under way', () => {
  // With the agent shut down, with a shutdown that fails, and at every point: the wallet is the backup or it is as
  // it was. Never a new, empty one, and never none.
  describe.each<[string, Shutdown]>([
    ['the agent shut down', 'works'],
    ['the agent failing to shut down', 'fails'],
  ])('with %s', (_how, shutdown) => {
    // A shutdown that fails does not reach the point after it.
    const reached = POINTS.filter((point) => shutdown === 'works' || point !== 'after the agent is shut down')

    it.each(reached)('a read %s, the backup password wrong: the wallet is as it was', async (point) => {
      const p = phone(shutdown)
      p.readAt.add(point)
      const outcome = await p.run('not the password')
      expect(outcome.result).toBe('failedAndPutBack')
      expect(wallet()).toBe(AS_IT_WAS)
      expect(copies()).toEqual([])
      // CONTROL: the read happened.
      expect(p.reads).toHaveLength(1)
    })

    it.each(reached)('a read %s, the backup password right: the backup, or the wallet as it was', async (point) => {
      const p = phone(shutdown)
      p.readAt.add(point)
      const outcome = await p.run()
      expect(['imported', 'failedAndPutBack']).toContain(outcome.result)
      expect(wallet()).toBe(outcome.result === 'imported' ? IN_THE_BACKUP : AS_IT_WAS)
      expect(copies()).toEqual([])
    })
  })

  it('with the agent shut down, reads at every point make no store, and a right password imports', async () => {
    const wrong = phone()
    for (const point of POINTS) wrong.readAt.add(point)
    expect((await wrong.run('not the password')).result).toBe('failedAndPutBack')
    expect(wallet()).toBe(AS_IT_WAS)
    expect(wrong.reads).not.toContain('made a new, empty store')
    expect(wrong.reads).toContain('found no store, and made none')

    const right = phone()
    for (const point of POINTS) right.readAt.add(point)
    expect((await right.run()).result).toBe('imported')
    expect(wallet()).toBe(IN_THE_BACKUP)
    expect(right.reads).not.toContain('made a new, empty store')
  })

  it('CONTROL: the read this is about does make a new, empty store when the agent is not shut down', async () => {
    const p = phone('fails')
    p.readAt.add('after removal 1')
    await p.run('not the password')
    expect(p.reads).toEqual(['made a new, empty store'])
    // And it is removed again before the wallet is put back.
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it('a read lands in the first try of putting the wallet back: the second try puts it back', async () => {
    const p = phone('fails')
    p.readAt.add('after removal 2')
    expect((await p.run('not the password')).result).toBe('failedAndPutBack')
    expect(p.calls.filter((c) => c === 'import the copy')).toHaveLength(2)
    expect(wallet()).toBe(AS_IT_WAS)
  })
})

describe('the wallet cannot be put back', () => {
  const notPutBack = async () => {
    const p = phone()
    p.fail.copyImports = 2
    const outcome = await p.run('not the password')
    return { p, outcome }
  }

  it('is its own outcome, with both errors, after two tries', async () => {
    const { p, outcome } = await notPutBack()
    expect(outcome).toMatchObject({ result: 'failedAndNotPutBack' })
    const { error, putBackError } = outcome as { error: Error; putBackError: Error }
    expect(error.message).toContain('invalid key')
    expect(putBackError.message).toContain('disk I/O error')
    expect(p.calls.filter((c) => c === 'import the copy')).toHaveLength(2)
    expect(wallet()).toBeUndefined()
    expect(walletWaitsToBePutBack()).toBe(true)
  })

  it('CONTROL: one failed try is not that outcome', async () => {
    const p = phone()
    p.fail.copyImports = 1
    expect((await p.run('not the password')).result).toBe('failedAndPutBack')
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it('the copy is kept, and nothing that removes copies removes it', async () => {
    await notPutBack()
    expect(copies()).toHaveLength(1)
    await removeWalletImportCopies()
    expect(copies()).toHaveLength(1)
    expect(mockDisk.files.get(copies()[0])?.content).toBe(AS_IT_WAS)
  })

  it('a "Try again" on its own is under way while it runs, and a waiter is told only when it has returned', async () => {
    const { p } = await notPutBack()
    expect(walletImportUnderWay()).toBe(false)
    // From inside the retry's own put-back (the fourth import: the backup, then two tries of putting back, then this).
    let toldWhileRunning = false
    const seen: unknown[] = []
    p.doAt.set('while import 4 runs', async () => {
      seen.push(walletImportUnderWay())
      void whenWalletImportSettles().then(() => (toldWhileRunning = true))
      await new Promise((resolve) => setImmediate(resolve))
      seen.push(toldWhileRunning)
      return 'looked'
    })
    const again = await retryWalletPutBack()
    expect(again.result).toBe('putBack')
    expect(p.done).toContain('looked')
    expect(seen).toEqual([true, false])
    // CONTROL: once it has returned, the waiter is told, and nothing is under way.
    await new Promise((resolve) => setImmediate(resolve))
    expect(toldWhileRunning).toBe(true)
    expect(walletImportUnderWay()).toBe(false)
  })

  it('trying again puts it back from that copy, and only then is the copy removed', async () => {
    const { p } = await notPutBack()
    p.fail.copyImports = 2
    expect(await retryWalletPutBack()).toMatchObject({ result: 'failedAndNotPutBack' })
    expect(copies()).toHaveLength(1)
    expect(walletWaitsToBePutBack()).toBe(true)

    const again = await retryWalletPutBack()
    expect(again.result).toBe('putBack')
    // It still says why the import failed.
    expect(((again as { error: Error }).error as Error).message).toContain('invalid key')
    expect(wallet()).toBe(AS_IT_WAS)
    expect(copies()).toEqual([])
    expect(walletWaitsToBePutBack()).toBe(false)
  })

  it('another import while it waits puts the wallet back first, and imports nothing', async () => {
    const { p } = await notPutBack()
    const before = p.calls.length
    const outcome = await p.run()
    expect(outcome.result).toBe('failedAndPutBack')
    expect(p.calls.slice(before)).toEqual(['delete', 'import the copy'])
    expect(wallet()).toBe(AS_IT_WAS)
    expect(p.keys).toHaveLength(1)
  })

  it('another import while it waits, and it still cannot be put back: the same outcome, the copy kept', async () => {
    const { p } = await notPutBack()
    p.fail.copyImports = 2
    expect((await p.run()).result).toBe('failedAndNotPutBack')
    expect(copies()).toHaveLength(1)
    expect(p.calls.filter((c) => c === 'import the backup')).toHaveLength(1)
  })

  it('a store that cannot be removed is not called put back: the copy is kept, and what is in place is untouched', async () => {
    const p = phone()
    p.fail.delete = true
    const outcome = await p.run()
    expect(outcome.result).toBe('failedAndNotPutBack')
    expect(wallet()).toBe(AS_IT_WAS)
    expect(copies()).toHaveLength(1)
  })

  it('with nothing waiting, trying again does nothing', async () => {
    const p = phone()
    expect(await retryWalletPutBack()).toEqual({ result: 'nothingWaits' })
    expect(p.calls).toEqual([])
  })
})

describe('while an import is under way, its copy is in use', () => {
  it.each(POINTS)(
    'a second import starts %s: it does nothing at all, and the first ends as it would have',
    async (point) => {
      const p = phone()
      const second = phone()
      p.doAt.set(point, () => second.run())
      const outcome = await p.run('not the password')
      expect(p.done).toEqual([{ result: 'alreadyUnderWay' }])
      expect(second.calls).toEqual([])
      expect(second.keys).toEqual([])
      expect(outcome.result).toBe('failedAndPutBack')
      expect(wallet()).toBe(AS_IT_WAS)
      expect(copies()).toEqual([])
    }
  )

  it.each(POINTS)(
    'what removes copies at the start of the app runs %s: the copy is left, and the wallet is put back',
    async (point) => {
      const p = phone()
      let there: string[] = []
      p.doAt.set(point, async () => {
        await removeWalletImportCopies()
        there = copies()
      })
      const outcome = await p.run('not the password')
      // CONTROL: the copy was there at that point, and still there after the call.
      expect(there).toHaveLength(1)
      expect(outcome.result).toBe('failedAndPutBack')
      expect(wallet()).toBe(AS_IT_WAS)
    }
  )

  it('it is under way from before the copy is made until the import has returned, whatever it came to', async () => {
    const seen: boolean[] = []
    for (const setUp of [
      (p: ReturnType<typeof phone>) => void p,
      (p: ReturnType<typeof phone>) => (p.fail.export = true),
      (p: ReturnType<typeof phone>) => (p.fail.copyImports = 2),
    ]) {
      forgetWalletWaitingToBePutBack()
      mockDisk.files.set(WALLET, { content: AS_IT_WAS, key: 'the wallet key' })
      const p = phone()
      setUp(p)
      const exportStore = p.store.exportStore
      p.store.exportStore = async (options) => {
        seen.push(walletImportUnderWay())
        return exportStore(options)
      }
      expect(walletImportUnderWay()).toBe(false)
      await p.run('not the password')
      expect(walletImportUnderWay()).toBe(false)
    }
    expect(seen).toEqual([true, true, true])
    // And after a throw from the host itself.
    forgetWalletWaitingToBePutBack()
    const broken = phone()
    Object.defineProperty(broken.host, 'store', {
      get: () => {
        throw new Error('no store to ask')
      },
    })
    await expect(broken.run()).rejects.toThrow('no store to ask')
    expect(walletImportUnderWay()).toBe(false)
  })

  it('an import begins while what removes copies is still looking for the folder: the copy is left', async () => {
    const p = phone()
    // Held once its copy is made, until the remover has finished.
    let letGo: () => void = () => undefined
    const held = new Promise<void>((resolve) => (letGo = resolve))
    p.doAt.set('before the agent is shut down', () => held)
    let importing: Promise<unknown> = Promise.resolve()
    ;(RNFS.exists as jest.Mock).mockImplementationOnce(async (path: string) => {
      // The remover has read the mark (nothing under way) and is looking for the folder: the import starts now.
      importing = p.run('not the password')
      while (copies().length === 0) await new Promise((resolve) => setImmediate(resolve))
      return mockDisk.folders.has(path)
    })
    await removeWalletImportCopies()
    // CONTROL: the import is under way and its copy was there to be removed.
    expect(walletImportUnderWay()).toBe(true)
    expect(copies()).toHaveLength(1)
    letGo()
    expect(await importing).toMatchObject({ result: 'failedAndPutBack' })
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it('a caller can wait for what is under way to return: at once when nothing is', async () => {
    await expect(whenWalletImportSettles()).resolves.toBeUndefined()
    const p = phone()
    const order: string[] = []
    p.doAt.set('before removal 1', async () => {
      // Asked while the import runs, as a screen opened meanwhile asks.
      void whenWalletImportSettles().then(() => order.push('told it has returned'))
      await new Promise((resolve) => setImmediate(resolve))
      order.push('the import is still running')
    })
    await p.run('not the password').then(() => order.push('the import returned'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(order).toEqual(['the import is still running', 'told it has returned', 'the import returned'])
    expect(walletImportUnderWay()).toBe(false)
  })

  it('two tries of putting the wallet back asked at once are one try', async () => {
    const p = phone()
    p.fail.copyImports = 2
    expect((await p.run('not the password')).result).toBe('failedAndNotPutBack')
    const before = p.calls.length
    const [one, two] = await Promise.all([retryWalletPutBack(), retryWalletPutBack()])
    expect(one).toEqual(two)
    expect(one.result).toBe('putBack')
    expect(p.calls.slice(before)).toEqual(['delete', 'import the copy'])
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it('an import asked for while the wallet is being put back does nothing at all', async () => {
    const p = phone()
    p.fail.copyImports = 2
    await p.run('not the password')
    const other = phone()
    p.doAt.set('before removal 4', () => other.run())
    expect((await retryWalletPutBack()).result).toBe('putBack')
    expect(p.done).toEqual([{ result: 'alreadyUnderWay' }])
    expect(other.calls).toEqual([])
    expect(wallet()).toBe(AS_IT_WAS)
  })
})

describe('an agent that does not shut down', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('is waited for, and then the import goes on without it', async () => {
    const p = phone('never ends')
    const running = p.run('not the password')
    // Ten seconds, said here as a number: the constant is what is being held.
    expect(WALLET_IMPORT_SHUTDOWN_WAIT_MS).toBe(10_000)
    await jest.advanceTimersByTimeAsync(9_999)
    // CONTROL: one millisecond short of the wait, nothing has been closed or removed.
    expect(p.calls).toEqual(['export', 'shutdown'])
    await jest.advanceTimersByTimeAsync(1)
    expect((await running).result).toBe('failedAndPutBack')
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it('an agent that shuts down leaves no timer behind', async () => {
    const p = phone()
    await p.run()
    expect(jest.getTimerCount()).toBe(0)
  })
})

// The app's own pickup timers are not the agent's: its shutdown does not stop them, and a shutdown that runs out of
// time stops nothing. So the import stops pickup first (host.stopPickup), before the agent is shut down.
describe('message pickup is stopped before the store is replaced', () => {
  /** A pickup that reads the store on every tick while it runs; the test ticks it at the points that matter. */
  const withPickup = (p: ReturnType<typeof phone>, stop?: () => Promise<void>) => {
    const pickup = { running: true }
    const host: WalletImportHost = {
      ...p.host,
      stopPickup:
        stop ??
        (async () => {
          p.calls.push('stop pickup')
          pickup.running = false
        }),
    }
    const tick = async () => (pickup.running ? 'pickup read the store' : 'no pickup')
    for (const point of ['before removal 1', 'while import 1 runs']) p.doAt.set(point, tick)
    return { pickup, run: (password = 'the backup password') => importWalletBackup(host, { path: BACKUP, password }) }
  }

  it('it is stopped after the copy is made and before the agent is shut down; nothing reads the store while it is replaced', async () => {
    const p = phone()
    const { run } = withPickup(p)
    expect(await run()).toEqual({ result: 'imported' })
    expect(p.calls.slice(0, 3)).toEqual(['export', 'stop pickup', 'shutdown'])
    expect(p.done).toEqual(['no pickup', 'no pickup'])
  })

  it('CONTROL: with no stop given, the same pickup reads the store while it is being replaced', async () => {
    const p = phone()
    for (const point of ['before removal 1', 'while import 1 runs'])
      p.doAt.set(point, async () => 'pickup read the store')
    expect(await p.run()).toEqual({ result: 'imported' })
    expect(p.done).toEqual(['pickup read the store', 'pickup read the store'])
  })

  it('a failed import is the same: pickup is stopped first, and nothing reads the store while it is put back', async () => {
    const p = phone()
    const { run } = withPickup(p)
    expect((await run('not the password')).result).toBe('failedAndPutBack')
    expect(p.calls.slice(0, 3)).toEqual(['export', 'stop pickup', 'shutdown'])
    expect(p.done).toEqual(['no pickup', 'no pickup'])
    expect(wallet()).toBe(AS_IT_WAS)
  })

  it('a stop that fails does not stop the import, and the shutdown is still asked', async () => {
    const p = phone()
    const { run } = withPickup(p, async () => {
      p.calls.push('stop pickup')
      throw new Error('could not stop')
    })
    expect(await run()).toEqual({ result: 'imported' })
    expect(p.calls.slice(0, 3)).toEqual(['export', 'stop pickup', 'shutdown'])
  })

  describe('with time running out', () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it('a shutdown that never ends: pickup was stopped before it, so nothing reads the store when the import goes on', async () => {
      const p = phone('never ends')
      const { run } = withPickup(p)
      const running = run('not the password')
      await jest.advanceTimersByTimeAsync(9_999)
      expect(p.calls).toEqual(['export', 'stop pickup', 'shutdown'])
      await jest.advanceTimersByTimeAsync(1)
      expect((await running).result).toBe('failedAndPutBack')
      expect(p.done).toEqual(['no pickup', 'no pickup'])
    })

    it('a stop that never ends is waited for as long as a shutdown, then the import goes on', async () => {
      const p = phone()
      const { run } = withPickup(p, () => {
        p.calls.push('stop pickup')
        return new Promise<void>(() => undefined)
      })
      const running = run()
      await jest.advanceTimersByTimeAsync(9_999)
      // CONTROL: one millisecond short of the wait, the agent has not been asked to shut down.
      expect(p.calls).toEqual(['export', 'stop pickup'])
      await jest.advanceTimersByTimeAsync(1)
      expect(await running).toEqual({ result: 'imported' })
      expect(p.calls.slice(0, 3)).toEqual(['export', 'stop pickup', 'shutdown'])
    })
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

  it('is written under 32 random bytes made for this one import, used as the key itself: not the backup password, not the same twice', async () => {
    const written: File[] = []
    for (let i = 0; i < 2; i++) {
      mockDisk.files.set(WALLET, { content: AS_IT_WAS, key: 'the wallet key' })
      const p = phone()
      // The second phone's random source gives other bytes, as a real one does.
      if (i === 1) p.host.randomBytes(1)
      const exportStore = p.store.exportStore
      p.store.exportStore = async (options) => {
        await exportStore(options)
        written.push(mockDisk.files.get(options.exportToStore.database.config.path) as File)
      }
      await p.run('not the password')
      const made = p.keys[p.keys.length - 1]
      expect(made.length === 32).toBe(true)
      expect(TypedArrayEncoder.fromBase58(written[i].key)).toHaveLength(32)
      expect(written[i].key).toBe(made.asKey)
      // Not a passphrase: no key derivation is run over it.
      expect(written[i].raw).toBe(true)
    }
    expect(written[0].key).not.toBe(written[1].key)
    expect(written.map((w) => w.key)).not.toContain('not the password')
  })

  it('its key is in no outcome of any kind and in nothing printed', async () => {
    const printed: string[] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => void printed.push(JSON.stringify(args)))
    )
    const said = (value: unknown) => JSON.stringify(value, (_k, v) => (v instanceof Error ? `${v.message}` : v))
    const holds = (outcome: unknown, key: { base64: string; asKey: string }) => {
      expect(said(outcome)).not.toContain(key.asKey)
      expect(said(outcome)).not.toContain(key.base64)
      expect(said(outcome)).not.toContain('not the password')
      expect(Object.keys(outcome as object).sort()).toEqual(
        Object.keys(outcome as object)
          .filter((k) => ['result', 'error', 'putBackError'].includes(k))
          .sort()
      )
    }
    try {
      // Imported; failed and put back; not started.
      for (const [password, expected] of [
        ['the backup password', 'imported'],
        ['not the password', 'failedAndPutBack'],
      ] as const) {
        mockDisk.files.set(WALLET, { content: AS_IT_WAS, key: 'the wallet key' })
        const p = phone()
        const outcome = await p.run(password)
        expect(outcome.result).toBe(expected)
        holds(outcome, p.keys[0])
      }
      // Not put back, three times over.
      mockDisk.files.set(WALLET, { content: AS_IT_WAS, key: 'the wallet key' })
      const p = phone()
      p.fail.copyImports = 6
      const outcomes = [await p.run('not the password'), await retryWalletPutBack(), await p.run()]
      // CONTROL: the copy on disk is under that key, so the key is the one to look for.
      expect(mockDisk.files.get(copies()[0])?.key).toBe(p.keys[0].asKey)
      for (const outcome of outcomes) {
        expect(outcome.result).toBe('failedAndNotPutBack')
        holds(outcome, p.keys[0])
      }
      expect(printed).toEqual([])
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it('left by an app that was stopped mid-import: removed at the next start, and before the next import', async () => {
    mockDisk.folders.add(COPY_FOLDER)
    mockDisk.files.set(`${COPY_FOLDER}/current-1.db`, { content: AS_IT_WAS, key: 'a key nobody has' })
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
