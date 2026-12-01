/**
 * @jest-environment node
 *
 * What the framework's real store does when an agent starts, with real store files: the ground a start of the app
 * stands on when it must not make a new wallet in place of one that is missing.
 *
 * - `agent.initialize()` on a store that is not there makes a new, empty one.
 * - Opening the store first (`agent.modules.askar.openStore()`) never makes one: a missing store is an error with its
 *   own name, a wrong key another. A store opened that way is the one `initialize()` then uses.
 */
import './helpers/realAskar'

import { AskarModule } from '@credo-ts/askar'
import { Agent } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { askarNodeJS as askar } from '@openwallet-foundation/askar-nodejs'
import { existsSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import {
  WalletStartTooEarlyError,
  WalletStoreMissingError,
  isWalletStoreMissing,
  startAgentOverItsStore,
} from '../src/utils/walletStoreAtStart'
import { removeStoreDir } from './helpers/storeDir'

jest.setTimeout(30_000)

const storeDir = mkdtempSync(join(tmpdir(), 'wallet-store-at-start-'))
const MARK = 'keyring-test/which-wallet'
const running = new Set<Agent>()
let made = 0

/** An agent over a store file, configured as the app configures its own: an id and a key, the derivation left to the default. */
const agentOver = (path: string, key = 'the key the PIN gives') =>
  new Agent({
    config: {},
    dependencies: agentDependencies,
    modules: {
      askar: new AskarModule({ askar, store: { id: 'wallet', key, database: { type: 'sqlite', config: { path } } } }),
    },
  })

const newPath = () => join(storeDir, `wallet-${++made}`, 'wallet.db')
const marks = async (agent: Agent) =>
  (await agent.genericRecords.findAllByQuery({ type: MARK } as never)).map((r) => String(r.content.wallet))

/** A wallet that was made on this phone: its store, with one record that says so. The agent is shut down. */
async function aWalletMadeBefore(path: string) {
  const first = agentOver(path)
  await first.initialize()
  await first.genericRecords.save({ content: { wallet: 'made before' }, tags: { type: MARK } })
  await first.shutdown()
}

afterEach(async () => {
  for (const agent of [...running]) await agent.shutdown().catch(() => undefined)
  running.clear()
})
afterAll(() => removeStoreDir(storeDir))

describe('the start of an agent, on the real store', () => {
  it('CONTROL: `initialize()` on a store that is not there makes a new, empty one, and says nothing', async () => {
    const path = newPath()
    const agent = agentOver(path)
    running.add(agent)
    expect(existsSync(path)).toBe(false)
    await agent.initialize()
    expect(existsSync(path)).toBe(true)
    expect(await marks(agent)).toEqual([])
  })

  it('opening the store first, when it is not there: an error named for it, and nothing is made', async () => {
    const path = newPath()
    const agent = agentOver(path)
    running.add(agent)
    await expect(agent.modules.askar.openStore()).rejects.toMatchObject({ name: 'AskarStoreNotFoundError' })
    expect(existsSync(path)).toBe(false)
    expect(agent.isInitialized).toBe(false)
    expect(agent.modules.askar.isStoreOpen).toBe(false)
    // Asked again, the same: it is not a first answer only.
    await expect(agent.modules.askar.openStore()).rejects.toMatchObject({ name: 'AskarStoreNotFoundError' })
    expect(existsSync(path)).toBe(false)
  })

  it('opening the store first, when it is there: it opens, and `initialize()` then uses that store and makes no other', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    await agent.modules.askar.openStore()
    expect(agent.modules.askar.isStoreOpen).toBe(true)
    expect(agent.isInitialized).toBe(false)
    await agent.initialize()
    expect(agent.isInitialized).toBe(true)
    expect(await marks(agent)).toEqual(['made before'])
    // What is written after the start goes to that same store: a fresh agent finds both.
    await agent.genericRecords.save({ content: { wallet: 'written after the start' }, tags: { type: MARK } })
    await agent.shutdown()
    running.delete(agent)
    const next = agentOver(path)
    running.add(next)
    await next.initialize()
    expect((await marks(next)).sort()).toEqual(['made before', 'written after the start'])
  })

  it('opening the store first with another key: an error with another name, and the store is as it was', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const wrong = agentOver(path, 'not the key')
    running.add(wrong)
    await expect(wrong.modules.askar.openStore()).rejects.toMatchObject({ name: 'AskarStoreInvalidKeyError' })
    expect(wrong.modules.askar.isStoreOpen).toBe(false)
    const right = agentOver(path)
    running.add(right)
    await right.initialize()
    expect(await marks(right)).toEqual(['made before'])
  })
})

describe('starting the agent over its store (utils/walletStoreAtStart.ts)', () => {
  it('a wallet was made here and its store is gone: reported by name, nothing is made, and the agent is not started', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    removeStoreDir(join(path, '..'))
    expect(existsSync(path)).toBe(false)
    const agent = agentOver(path)
    running.add(agent)
    await expect(startAgentOverItsStore(agent, true)).rejects.toBeInstanceOf(WalletStoreMissingError)
    expect(existsSync(path)).toBe(false)
    expect(agent.isInitialized).toBe(false)
    // Tried again, the same: it does not give in at a second start.
    await expect(startAgentOverItsStore(agent, true)).rejects.toMatchObject({ name: 'WalletStoreMissingError' })
    expect(existsSync(path)).toBe(false)
  })

  it('CONTROL: the same phone with no wallet known to have been made: a new, empty wallet, as at first setup', async () => {
    const path = newPath()
    const agent = agentOver(path)
    running.add(agent)
    await startAgentOverItsStore(agent, false)
    expect(existsSync(path)).toBe(true)
    expect(await marks(agent)).toEqual([])
  })

  it('a wallet was made here and its store is there: the agent starts over it', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    await startAgentOverItsStore(agent, true)
    expect(agent.isInitialized).toBe(true)
    expect(await marks(agent)).toEqual(['made before'])
  })

  it('the key is refused: the store\'s own error, not "missing", and the store is closed and as it was', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const wrong = agentOver(path, 'not the key')
    running.add(wrong)
    const failure = await startAgentOverItsStore(wrong, true).then(
      () => undefined,
      (error: Error) => error
    )
    expect(failure?.name).toBe('AskarStoreInvalidKeyError')
    expect(failure).not.toBeInstanceOf(WalletStoreMissingError)
    expect(wrong.modules.askar.isStoreOpen).toBe(false)
    const right = agentOver(path)
    running.add(right)
    await startAgentOverItsStore(right, true)
    expect(await marks(right)).toEqual(['made before'])
  })

  it('an agent whose store is already open is started as it is', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    await agent.modules.askar.openStore()
    await startAgentOverItsStore(agent, true)
    expect(await marks(agent)).toEqual(['made before'])
  })

  it('whether a wallet was made is not known yet: nothing is started and nothing is made, store there or not', async () => {
    const gone = newPath()
    const agent = agentOver(gone)
    running.add(agent)
    await expect(startAgentOverItsStore(agent, undefined)).rejects.toBeInstanceOf(WalletStartTooEarlyError)
    expect(existsSync(gone)).toBe(false)
    expect(agent.isInitialized).toBe(false)

    const there = newPath()
    await aWalletMadeBefore(there)
    const over = agentOver(there)
    running.add(over)
    await expect(startAgentOverItsStore(over, undefined)).rejects.toBeInstanceOf(WalletStartTooEarlyError)
    expect(over.isInitialized).toBe(false)
    expect(over.modules.askar.isStoreOpen).toBe(false)
    // CONTROL: known, the same agent starts over its store.
    await startAgentOverItsStore(over, true)
    expect(await marks(over)).toEqual(['made before'])
  })

  it('the missing store is recognised by its name, also as the cause of another error, and nothing else is', async () => {
    const path = newPath()
    const agent = agentOver(path)
    running.add(agent)
    await aWalletMadeBefore(path)
    removeStoreDir(join(path, '..'))
    const missing = await startAgentOverItsStore(agent, true).then(
      () => undefined,
      (error: Error) => error
    )
    expect(isWalletStoreMissing(missing)).toBe(true)
    const wrapped = new Error('the start failed') as Error & { cause?: unknown }
    wrapped.cause = missing
    expect(isWalletStoreMissing(wrapped)).toBe(true)
    // A chain that loops is read once.
    const loop = new Error('a') as Error & { cause?: unknown }
    loop.cause = loop
    expect(isWalletStoreMissing(loop)).toBe(false)
    for (const other of [new WalletStartTooEarlyError(), new Error('WalletStoreMissingError'), undefined, 'text'])
      expect(isWalletStoreMissing(other)).toBe(false)
  })

  it('the start fails after the store was opened: the store is closed again, and the next start opens it', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    jest.spyOn(agent, 'initialize').mockRejectedValueOnce(new Error('a module did not start'))
    await expect(startAgentOverItsStore(agent, true)).rejects.toThrow('a module did not start')
    expect(agent.modules.askar.isStoreOpen).toBe(false)
    await startAgentOverItsStore(agent, true)
    expect(await marks(agent)).toEqual(['made before'])
  })

  it('CONTROL: a store that was open before the start is left open by a start that fails', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    await agent.modules.askar.openStore()
    jest.spyOn(agent, 'initialize').mockRejectedValueOnce(new Error('a module did not start'))
    await expect(startAgentOverItsStore(agent, true)).rejects.toThrow('a module did not start')
    expect(agent.modules.askar.isStoreOpen).toBe(true)
  })

  // A lock shuts the agent down and an unlock starts the same agent again: the setup hooks' restart.
  it('the same agent, shut down and started again: it opens its store again, as often as it is locked', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    for (let unlock = 0; unlock < 3; unlock++) {
      await startAgentOverItsStore(agent, true)
      expect(agent.isInitialized).toBe(true)
      expect(await marks(agent)).toEqual(['made before'])
      await agent.shutdown()
      expect(agent.isInitialized).toBe(false)
      expect(agent.modules.askar.isStoreOpen).toBe(false)
    }
  })

  it('the same agent, shut down, and its store gone before the next start: reported, and nothing is made', async () => {
    const path = newPath()
    await aWalletMadeBefore(path)
    const agent = agentOver(path)
    running.add(agent)
    await startAgentOverItsStore(agent, true)
    await agent.shutdown()
    removeStoreDir(join(path, '..'))
    await expect(startAgentOverItsStore(agent, true)).rejects.toBeInstanceOf(WalletStoreMissingError)
    expect(existsSync(path)).toBe(false)
    expect(agent.isInitialized).toBe(false)
    // CONTROL: what the framework's own start does for the same agent in the same place: a new, empty store.
    await agent.initialize()
    expect(existsSync(path)).toBe(true)
    expect(await marks(agent)).toEqual([])
  })
})
