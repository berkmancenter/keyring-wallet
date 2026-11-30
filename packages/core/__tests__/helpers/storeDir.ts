/**
 * Removing a test's Askar store directory once its agents have shut down.
 *
 * **Why the plain `rmSync` raced.** feat's merge-queue run 46442595297 (2026-11-29, Framework tests part 1/4) failed
 * `walletMailbox.credo.test.ts` with every test green: `ENOTEMPTY, rmdir '/tmp/wallet-mailbox-…'` at the afterAll's
 * `rmSync(storeDir, { recursive: true, force: true })`, right after `agent.shutdown()`. A recursive `rmSync` lists the
 * directory, removes each entry, then removes the directory; ENOTEMPTY means an entry appeared after it was listed.
 * The likely writer is sqlite itself: each agent's Askar store is a sqlite file in that directory, and the store's
 * close finishes in native code after the JS promise `agent.shutdown()` awaits has resolved, so its `-wal`, `-shm` or
 * journal file can still be written or rewritten while the directory is being emptied. That is an inference from
 * the failure and sqlite's file handling, not a measured trace.
 *
 * **What this does.** `maxRetries` is Node's own answer to that race: on ENOTEMPTY (and EBUSY, EPERM) it lists the
 * directory again and retries, `retryDelay` ms apart, backing off linearly. If it still cannot remove it, the teardown
 * warns and does not fail the suite: a temporary directory left on a disposable runner harms nothing, while a red
 * suite whose every test passed knocks a pull request out of the merge queue.
 */
import { rmSync } from 'fs'

/** How many times `rmSync` retries, and how long it waits between them. */
export const STORE_DIR_RM_RETRIES = 5
export const STORE_DIR_RM_RETRY_DELAY_MS = 100

/**
 * Remove `dir` and everything in it, retrying while sqlite finishes closing. Never throws: a removal that fails after
 * every retry is a warning. `rm` is injectable for the helper's own test.
 */
export function removeStoreDir(dir: string, rm: typeof rmSync = rmSync): void {
  try {
    rm(dir, { recursive: true, force: true, maxRetries: STORE_DIR_RM_RETRIES, retryDelay: STORE_DIR_RM_RETRY_DELAY_MS })
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[test teardown] left ${dir} behind: ${(error as Error)?.message ?? String(error)}`)
  }
}
