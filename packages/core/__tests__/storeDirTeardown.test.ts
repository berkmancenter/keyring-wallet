/**
 * @jest-environment node
 *
 * `removeStoreDir` (helpers/storeDir.ts): the credo suites' teardown of their Askar store directory. A plain recursive
 * `rmSync` failed walletMailbox.credo.test.ts with ENOTEMPTY after every test passed (merge-queue run 46442595297); the
 * helper retries as Node does for that race, and a removal that still fails warns rather than failing the suite.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import { STORE_DIR_RM_RETRIES, STORE_DIR_RM_RETRY_DELAY_MS, removeStoreDir } from './helpers/storeDir'

const enotempty = (dir: string) =>
  Object.assign(new Error(`ENOTEMPTY: directory not empty, rmdir '${dir}'`), { code: 'ENOTEMPTY' })

describe('removeStoreDir', () => {
  it('removes a store directory and everything in it, sqlite side files included', () => {
    const dir = mkdtempSync(join(tmpdir(), 'store-dir-'))
    writeFileSync(join(dir, 'agent.db'), 'x')
    writeFileSync(join(dir, 'agent.db-wal'), 'x')
    writeFileSync(join(dir, 'agent.db-shm'), 'x')
    mkdirSync(join(dir, 'nested'))
    writeFileSync(join(dir, 'nested', 'other.db'), 'x')
    removeStoreDir(dir)
    expect(existsSync(dir)).toBe(false)
  })

  it("asks rmSync to retry, Node's own handling of ENOTEMPTY, EBUSY and EPERM", () => {
    const rm = jest.fn()
    removeStoreDir('/tmp/store-dir-x', rm as never)
    expect(rm).toHaveBeenCalledWith('/tmp/store-dir-x', {
      recursive: true,
      force: true,
      maxRetries: STORE_DIR_RM_RETRIES,
      retryDelay: STORE_DIR_RM_RETRY_DELAY_MS,
    })
    expect(STORE_DIR_RM_RETRIES).toBeGreaterThan(0)
  })

  it('a removal that still fails after its retries warns, and does not fail the suite', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const rm = jest.fn(() => {
      throw enotempty('/tmp/store-dir-y')
    })
    expect(() => removeStoreDir('/tmp/store-dir-y', rm as never)).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('left /tmp/store-dir-y behind: ENOTEMPTY'))
    warn.mockRestore()
  })

  it('CONTROL: the same failure from a plain call throws, which is what failed the suite', () => {
    const rm = (dir: string) => {
      throw enotempty(dir)
    }
    expect(() => rm('/tmp/store-dir-z')).toThrow('ENOTEMPTY')
    // and a real rmSync of a missing directory with force is quiet, so the helper never warns for nothing
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    removeStoreDir(join(tmpdir(), 'store-dir-never-made-' + process.pid), rmSync)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
