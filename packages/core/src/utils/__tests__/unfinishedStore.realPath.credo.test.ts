/**
 * @jest-environment node
 *
 * The folder `setUnfinishedStoreAside` moves is derived here (utils/unfinishedStore.ts), because the store library keeps
 * its own path helper private. A wrong derivation would move nothing, and the PIN check would answer "opened" over a
 * store that still cannot be opened. So the derivation is held against the store library's own answer: an agent made
 * as the PIN check makes its one-off agent, its store manager's resolved path, and the file system the helper reads.
 */
import '../../../__tests__/helpers/realAskar'

import { AskarModule, AskarModuleConfig, AskarStoreManager } from '@credo-ts/askar'
import { Agent, FileSystem, InjectionSymbols } from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { askarNodeJS as askar } from '@openwallet-foundation/askar-nodejs'

import { storeFolder } from '../unfinishedStore'

jest.mock('react-native-fs', () => ({ moveFile: jest.fn(async () => undefined) }))

/** The store library's own resolved path for a store, by its private helper (`getAskarStoreConfig`). */
const askarsPath = (manager: AskarStoreManager, store: { id: string; key: string }): string | undefined =>
  (manager as unknown as { getAskarStoreConfig(s: object): { path?: string } }).getAskarStoreConfig(store).path

describe("the folder set aside is the store library's own", () => {
  it("for an agent made as the PIN check makes it: the helper's folder holds the store's file", () => {
    const store = { id: 'walletId', key: 'the key the PIN makes' }
    const agent = new Agent({
      config: {},
      modules: { askar: new AskarModule({ askar, store }) },
      dependencies: agentDependencies,
    })
    const manager = agent.dependencyManager.resolve(AskarStoreManager)
    const { dataPath } = agent.dependencyManager.resolve<FileSystem>(InjectionSymbols.FileSystem)
    expect(askarsPath(manager, store)).toBe(`${storeFolder(dataPath, store.id)}/sqlite.db`)
  })

  it.each([
    ['Android', '/data/user/0/asml.bkc.harvard.wallet/files'],
    ['iOS', '/var/mobile/Containers/Data/Application/0F1E2D3C-4B5A-6978-8796-A5B4C3D2E1F0/Documents'],
  ])(
    '%s: with the React Native file system\'s data path (Documents + "/.afj", no base path set by the app)',
    (_platform, documents) => {
      const dataPath = `${documents}/.afj`
      const store = { id: 'walletId', key: 'k' }
      const manager = new AskarStoreManager({ dataPath } as FileSystem, new AskarModuleConfig({ askar, store }))
      expect(askarsPath(manager, store)).toBe(`${storeFolder(dataPath, store.id)}/sqlite.db`)
    }
  )

  it('CONTROL: a store configured with a path of its own is not where the helper looks (the app configures none)', () => {
    const store = {
      id: 'walletId',
      key: 'k',
      database: { type: 'sqlite' as const, config: { path: '/elsewhere/w.db' } },
    }
    const manager = new AskarStoreManager({ dataPath: '/d' } as FileSystem, new AskarModuleConfig({ askar, store }))
    expect(askarsPath(manager, store)).not.toBe(`${storeFolder('/d', store.id)}/sqlite.db`)
  })
})
