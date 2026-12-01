import { InjectionSymbols } from '@credo-ts/core'
import RNFS from 'react-native-fs'

import { isUnfinishedStore, setUnfinishedStoreAside, storeFolder, UNFINISHED_STORE_ERROR } from '../unfinishedStore'

jest.mock('react-native-fs', () => ({ moveFile: jest.fn(async () => undefined) }))

describe('isUnfinishedStore', () => {
  it("reads the database's words in the error, or in what caused it, however deep", () => {
    expect(UNFINISHED_STORE_ERROR).toBe('no such table: config')
    expect(isUnfinishedStore(new Error('error returned from database: (code: 1) no such table: config'))).toBe(true)
    // An error with a cause, as the store library makes them (built by hand: this TypeScript target's Error takes none).
    const withCause = (message: string, cause: unknown) => Object.assign(new Error(message), { cause })
    const wrapped = withCause(
      'Error opening store walletId: Error fetching store configuration',
      withCause('wrapped', new Error('error returned from database: (code: 1) no such table: config'))
    )
    expect(isUnfinishedStore(wrapped)).toBe(true)
  })

  it('CONTROL: a missing store, a wrong key, another database error, or nothing at all is not it', () => {
    expect(isUnfinishedStore(new Error("Store 'walletId' not found"))).toBe(false)
    expect(isUnfinishedStore(new Error("Incorrect key for store 'walletId'"))).toBe(false)
    expect(isUnfinishedStore(new Error('no such table: items'))).toBe(false)
    expect(isUnfinishedStore(new Error('Error fetching store configuration'))).toBe(false)
    expect(isUnfinishedStore(undefined)).toBe(false)
    expect(isUnfinishedStore('no such table: config')).toBe(false)
  })
})

describe('setUnfinishedStoreAside', () => {
  it("moves the store's whole folder beside itself, by the store library's own path, and answers where", async () => {
    const resolve = jest.fn(() => ({ dataPath: '/data/user/0/app/files/.afj/data' }))
    const agent = { dependencyManager: { resolve } } as never
    const to = await setUnfinishedStoreAside(agent, 'walletId', () => 1700000000000)
    expect(resolve).toHaveBeenCalledWith(InjectionSymbols.FileSystem)
    expect(storeFolder('/d', 'w')).toBe('/d/wallet/w')
    expect(RNFS.moveFile).toHaveBeenCalledWith(
      '/data/user/0/app/files/.afj/data/wallet/walletId',
      '/data/user/0/app/files/.afj/data/wallet/walletId.unfinished-1700000000000'
    )
    expect(to).toBe('/data/user/0/app/files/.afj/data/wallet/walletId.unfinished-1700000000000')
  })
})
