/**
 * @jest-environment node
 *
 * A failed wallet import leaves the wallet as it was (utils/walletImport.ts), over the framework's real store manager
 * and real store files. Only `react-native-fs` is replaced, by the same calls on node's file system.
 *
 * `walletImport.test.ts` holds every point of the import with a store double. This suite holds what that double is
 * built on: what the real store does when the agent reads it while an import is under way, with the agent shut down
 * and with an agent that fails to shut down.
 *
 * "The wallet" here is a store with one record that says which wallet it is. After each import the first agent is
 * shut down and a fresh one opens the store under the same key, as the app does at its next start.
 */
import '../helpers/realAskar'

import { AskarModule } from '@credo-ts/askar'
import { Agent, BaseLogger, LogLevel, TypedArrayEncoder } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { askarNodeJS as askar } from '@openwallet-foundation/askar-nodejs'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { inspect } from 'util'

import {
  WALLET_IMPORT_COPY_FOLDER,
  forgetWalletWaitingToBePutBack,
  importWalletBackup,
  removeWalletImportCopies,
  retryWalletPutBack,
  walletWaitsToBePutBack,
  type WalletImportHost,
  type WalletStorePort,
} from '../../src/utils/walletImport'
import { removeStoreDir } from '../helpers/storeDir'

jest.mock('react-native-fs', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a jest.mock factory can only require
  const fs = require('fs')
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a jest.mock factory can only require
  const mockTmp = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'wallet-import-tmp-'))
  return {
    TemporaryDirectoryPath: mockTmp,
    exists: async (path: string) => fs.existsSync(path),
    mkdir: async (path: string) => void fs.mkdirSync(path, { recursive: true }),
    unlink: async (path: string) => void fs.rmSync(path, { recursive: true, force: true }),
  }
})

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mocked module, for its temporary folder
const appTmp: string = require('react-native-fs').TemporaryDirectoryPath
const copyFolder = join(appTmp, WALLET_IMPORT_COPY_FOLDER)
const copiesOnDisk = () =>
  existsSync(copyFolder) ? readdirSync(copyFolder).filter((name) => name.endsWith('.db')) : []

// Real stores derive a key at every open of a copy or a backup. On the CI runner this suite's tests take about two
// and a half times what they take on a developer's machine (measured: the suite at 134 s against 56 s), which put its
// one four-import test past the default limit. No test here makes more than one import now, and the limit is raised.
jest.setTimeout(30_000)

const storeDir = mkdtempSync(join(tmpdir(), 'wallet-import-stores-'))
// The wallet's own store is opened under a raw key in every test but one, since deriving a key from a passphrase at
// each open is most of this suite's time and, with several native threads, enough to slow the suites that run
// beside it. One test opens it the way the app does (a passphrase, the store's default derivation). The backup is
// under a passphrase, as the app's export writes it; the copy is under a raw key, as the import writes it.
const WALLET_KEY = askar.storeGenerateRawKey({})
const WALLET_PASSPHRASE = 'a key as the app derives one from the PIN'
const BACKUP_PASSWORD = 'the backup password'
const AS_IT_WAS = 'the wallet as it was'
const IN_THE_BACKUP = 'the wallet in the backup'
const MARK = 'keyring-test/which-wallet'

/** Everything the framework logs, with the objects it logs alongside, as text. */
class Capture extends BaseLogger {
  public lines: string[] = []
  public constructor() {
    super(LogLevel.Test)
  }
  private keep(message: string, data?: Record<string, unknown>) {
    this.lines.push(`${message} ${data ? inspect(data, { depth: 8 }) : ''}`)
  }
  public test = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
  public trace = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
  public debug = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
  public info = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
  public warn = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
  public error = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
  public fatal = (message: string, data?: Record<string, unknown>) => this.keep(message, data)
}

const running = new Set<Agent>()
let made = 0
/** Every copy key made in this suite, and every line the framework logged, whatever the test. */
const everyKey: string[] = []
const everyLine: string[] = []

type OpenedAs = 'a raw key' | 'the app opens it'

const agentOver = (path: string, id: string, logger?: Capture, openedAs: OpenedAs = 'a raw key') =>
  new Agent({
    config: logger ? { logger } : {},
    dependencies: agentDependencies,
    modules: {
      askar: new AskarModule({
        askar,
        store:
          openedAs === 'a raw key'
            ? { id, key: WALLET_KEY, keyDerivationMethod: 'raw', database: { type: 'sqlite', config: { path } } }
            : // As `utils/agent.ts` configures it: an id and a key, the derivation left to the store's default.
              { id, key: WALLET_PASSPHRASE, database: { type: 'sqlite', config: { path } } },
      }),
    },
  })

const start = async (agent: Agent) => {
  await agent.initialize()
  running.add(agent)
  return agent
}
const stop = async (agent: Agent) => {
  running.delete(agent)
  await agent.shutdown().catch(() => undefined)
}

/** Which wallet the agent's store is: its one record's text, `empty` for a store with none. */
const whichWallet = async (agent: Agent) => {
  const records = await agent.genericRecords.findAllByQuery({ type: MARK } as never)
  return records.length === 0 ? 'empty' : String(records[0].content.wallet)
}

/** A backup file, written the way the app's export writes one. */
let backupPath: string
beforeAll(async () => {
  const source = await start(agentOver(join(storeDir, 'source.db'), 'source'))
  await source.genericRecords.save({ content: { wallet: IN_THE_BACKUP }, tags: { type: MARK } })
  backupPath = join(storeDir, 'backup', 'backup.db')
  await source.modules.askar.exportStore({
    exportToStore: { id: 'backup', key: BACKUP_PASSWORD, database: { type: 'sqlite', config: { path: backupPath } } },
  })
  await stop(source)
})

afterEach(async () => {
  forgetWalletWaitingToBePutBack()
  for (const agent of [...running]) await stop(agent)
})

afterAll(() => {
  removeStoreDir(storeDir)
  removeStoreDir(appTmp)
})

type Shutdown = 'works' | 'fails'

/** A phone with an open wallet, and an agent that reads its store at the points named. */
async function phone(shutdown: Shutdown = 'works', openedAs: OpenedAs = 'a raw key') {
  const n = ++made
  const path = join(storeDir, `wallet-${n}`, 'wallet.db')
  const logger = new Capture()
  const agent = await start(agentOver(path, `wallet-${n}`, logger, openedAs))
  await agent.genericRecords.save({ content: { wallet: AS_IT_WAS }, tags: { type: MARK } })

  const readAt = new Set<string>()
  /** What each read came to: which wallet it found, or the error's name. */
  const reads: string[] = []
  const count = { removal: 0, import: 0 }
  const read = () =>
    whichWallet(agent).then(
      (which) => void reads.push(which),
      (error: Error) => void reads.push(error.name)
    )
  const at = async (point: string) => {
    if (readAt.has(point)) await read()
  }
  const real = agent.modules.askar
  const store: WalletStorePort = {
    get isStoreOpen() {
      return real.isStoreOpen
    },
    deleteStore: async () => {
      const k = ++count.removal
      await at(`before removal ${k}`)
      await real.deleteStore()
      await at(`after removal ${k}`)
    },
    exportStore: (options) => real.exportStore(options),
    importStore: async (options) => {
      const k = ++count.import
      // Not awaited: the read and the import run together.
      const together = readAt.has(`with import ${k}`) ? read() : undefined
      try {
        await real.importStore(options)
      } finally {
        await together
      }
    },
  }
  const keys: string[] = []
  const host: WalletImportHost = {
    store,
    randomBytes: (length) => {
      const bytes = agent.kms.randomBytes({ length })
      // As the import uses it, and in the other usual spelling of the same bytes.
      keys.push(TypedArrayEncoder.toBase58(bytes))
      everyKey.push(keys[keys.length - 1], Buffer.from(bytes).toString('base64'))
      return bytes
    },
    shutdown: async () => {
      if (shutdown === 'fails') throw new Error('the agent did not shut down')
      await agent.shutdown()
    },
  }
  const run = (password = BACKUP_PASSWORD, file = backupPath) => importWalletBackup(host, { path: file, password })
  /** The app's next start: this agent is gone, and a fresh one opens the store under the same key. */
  const atTheNextStart = async () => {
    await stop(agent)
    everyLine.push(...logger.lines)
    if (!existsSync(path)) return 'no store'
    const fresh = await start(agentOver(path, `wallet-${n}`, undefined, openedAs))
    try {
      return await whichWallet(fresh)
    } finally {
      await stop(fresh)
    }
  }
  return { agent, path, logger, readAt, reads, keys, run, atTheNextStart }
}

describe('with no read in the way', () => {
  it('an import that works: the backup is the wallet at the next start, and nothing set aside is left', async () => {
    const p = await phone()
    expect(await p.run()).toEqual({ result: 'imported' })
    expect(await p.atTheNextStart()).toBe(IN_THE_BACKUP)
    expect(copiesOnDisk()).toEqual([])
  })

  it('a wrong backup password: the wallet is as it was at the next start', async () => {
    const p = await phone()
    expect((await p.run('not the password')).result).toBe('failedAndPutBack')
    expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
    expect(copiesOnDisk()).toEqual([])
  })

  it('a file that is not a backup, and a file that is not there: the same', async () => {
    const notABackup = join(storeDir, 'notes.db')
    writeFileSync(notABackup, 'these are not the bytes of a store')
    for (const file of [notABackup, join(storeDir, 'missing.db')]) {
      const p = await phone()
      expect((await p.run(BACKUP_PASSWORD, file)).result).toBe('failedAndPutBack')
      expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
    }
  })

  it('the agent is shut down by the import, so the app has to be started again', async () => {
    const p = await phone()
    await p.run('not the password')
    expect(p.agent.isInitialized).toBe(false)
    expect(p.agent.modules.askar.isStoreOpen).toBe(false)
  })
})

describe("the wallet's own store opened as the app opens it (a passphrase, the store's default derivation)", () => {
  it('an import that works: the backup is the wallet at the next start, opened under that derivation', async () => {
    const p = await phone('works', 'the app opens it')
    expect(await p.run()).toEqual({ result: 'imported' })
    expect(await p.atTheNextStart()).toBe(IN_THE_BACKUP)
    expect(copiesOnDisk()).toEqual([])
  })

  it('a wrong backup password: the wallet is put back under that derivation, and opens at the next start', async () => {
    const p = await phone('works', 'the app opens it')
    expect((await p.run('not the password')).result).toBe('failedAndPutBack')
    expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
    expect(copiesOnDisk()).toEqual([])
  })
})

describe('while an import is under way, its copy is in use', () => {
  const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  it.each([0, 5, 60])(
    'a second import starts %i ms after the first: it does nothing, and the wallet is as it was',
    async (ms) => {
      const p = await phone()
      const first = p.run('not the password')
      await later(ms)
      const second = await p.run('not the password')
      const outcome = await first
      // The second did nothing if the first was still under way; a first that had already ended let it run in full.
      expect(['alreadyUnderWay', 'notStarted', 'failedAndPutBack']).toContain(second.result)
      if (ms === 0) expect(second.result).toBe('alreadyUnderWay')
      expect(outcome.result).toBe('failedAndPutBack')
      expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
      expect(copiesOnDisk()).toEqual([])
    }
  )

  it('what removes copies at the start of the app is called again and again while an import runs: the wallet is as it was', async () => {
    const p = await phone()
    let running = true
    const calls = { made: 0 }
    const removing = (async () => {
      while (running) {
        await removeWalletImportCopies()
        calls.made += 1
        await later(3)
      }
    })()
    const outcome = await p.run('not the password')
    running = false
    await removing
    // CONTROL: it was called while the import ran.
    expect(calls.made).toBeGreaterThan(2)
    expect(outcome.result).toBe('failedAndPutBack')
    expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
  })
})

describe('what the import rests on: a read of the store by an agent with no store open', () => {
  it('a removal closes what is open first; a running agent then makes a new, empty store when it finds none', async () => {
    const p = await phone()
    expect(p.agent.modules.askar.isStoreOpen).toBe(true)
    await p.agent.modules.askar.deleteStore()
    expect(p.agent.modules.askar.isStoreOpen).toBe(false)
    expect(existsSync(p.path)).toBe(false)
    expect(await whichWallet(p.agent)).toBe('empty')
    expect(existsSync(p.path)).toBe(true)
  })

  it('a shut-down agent opens the store that is there, and makes none when it finds none', async () => {
    const p = await phone()
    await p.agent.shutdown()
    expect(p.agent.modules.askar.isStoreOpen).toBe(false)
    expect(await whichWallet(p.agent)).toBe(AS_IT_WAS)
    expect(p.agent.modules.askar.isStoreOpen).toBe(true)

    await p.agent.modules.askar.deleteStore()
    await expect(whichWallet(p.agent)).rejects.toMatchObject({ name: 'AskarStoreNotFoundError' })
    expect(existsSync(p.path)).toBe(false)
  })

  it('an import is refused while a store is open, and when the place is not empty', async () => {
    const p = await phone()
    const copy = {
      id: 'backup',
      key: BACKUP_PASSWORD,
      database: { type: 'sqlite' as const, config: { path: backupPath } },
    }
    await expect(p.agent.modules.askar.importStore({ importFromStore: copy })).rejects.toThrow(/closed first/)
    await p.agent.modules.askar.closeStore()
    await expect(p.agent.modules.askar.importStore({ importFromStore: copy })).rejects.toThrow(/already exists/)
  })
})

describe('the agent reads its store while the import is under way', () => {
  const POINTS = [
    'before removal 1',
    'after removal 1',
    'with import 1',
    'before removal 2',
    'after removal 2',
    'with import 2',
  ]

  describe.each<[string, Shutdown]>([
    ['the agent shut down', 'works'],
    ['the agent failing to shut down', 'fails'],
  ])('with %s', (_how, shutdown) => {
    it.each(POINTS)('a read %s, the backup password wrong: the wallet is as it was', async (point) => {
      const p = await phone(shutdown)
      p.readAt.add(point)
      const outcome = await p.run('not the password')
      expect(outcome.result).toBe('failedAndPutBack')
      // CONTROL: the read happened.
      expect(p.reads).toHaveLength(1)
      expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
      expect(copiesOnDisk()).toEqual([])
    })

    it.each(POINTS.slice(0, 3))('a read %s, the backup password right: the backup, or as it was', async (point) => {
      const p = await phone(shutdown)
      p.readAt.add(point)
      const outcome = await p.run()
      expect(['imported', 'failedAndPutBack']).toContain(outcome.result)
      expect(await p.atTheNextStart()).toBe(outcome.result === 'imported' ? IN_THE_BACKUP : AS_IT_WAS)
      expect(copiesOnDisk()).toEqual([])
    })
  })

  it('CONTROL: with the agent not shut down, the read after the removal does make a new, empty store', async () => {
    const p = await phone('fails')
    p.readAt.add('after removal 1')
    await p.run('not the password')
    expect(p.reads).toEqual(['empty'])
  })

  it('with the agent shut down, the same read finds no store and makes none', async () => {
    const p = await phone()
    p.readAt.add('after removal 1')
    await p.run('not the password')
    expect(p.reads).toEqual(['AskarStoreNotFoundError'])
  })

  it('reads in both tries of putting the wallet back: not put back, the copy kept; trying again puts it back', async () => {
    const p = await phone('fails')
    p.readAt.add('after removal 2')
    p.readAt.add('after removal 3')
    const outcome = await p.run('not the password')
    expect(outcome.result).toBe('failedAndNotPutBack')
    expect(walletWaitsToBePutBack()).toBe(true)
    expect(copiesOnDisk()).toHaveLength(1)

    expect((await retryWalletPutBack()).result).toBe('putBack')
    expect(copiesOnDisk()).toEqual([])
    expect(await p.atTheNextStart()).toBe(AS_IT_WAS)
  })
})

describe("the copy's key", () => {
  it('is 32 bytes from the key service, new each time, and in nothing the framework logs', async () => {
    const p = await phone()
    await p.run('not the password')
    expect(p.keys).toHaveLength(1)
    expect(TypedArrayEncoder.fromBase58(p.keys[0])).toHaveLength(32)
    // This import's lines, and those of every import the tests above made: each of their paths is looked at too.
    const lines = [...everyLine, ...p.logger.lines]
    const keys = [...new Set(everyKey)]
    // No key was made twice.
    expect(keys).toHaveLength(everyKey.length)
    // CONTROL: the framework did log on these paths, the failed import among them.
    expect(lines.some((line) => line.includes('Error importing store'))).toBe(true)
    for (const line of lines) {
      for (const key of keys) expect(line).not.toContain(key)
      expect(line).not.toContain('not the password')
      expect(line).not.toContain(BACKUP_PASSWORD)
      expect(line).not.toContain(WALLET_KEY)
      expect(line).not.toContain(WALLET_PASSPHRASE)
    }
  })
})
