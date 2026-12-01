/**
 * Starting the agent over the wallet's store: a wallet store that is missing after setup is reported, not recreated.
 *
 * The framework's `agent.initialize()` opens the wallet's store and, when it finds none, makes a new, empty one
 * without a word. That is right the first time, when the wallet is being made. Afterwards it would turn a lost store
 * into an empty wallet that opens with the right PIN. So once this phone knows a wallet was made on it, the store is
 * opened first, by a call that never makes one: a store that is not there is an error with its own name
 * ({@link WalletStoreMissingError}), and nothing is created. A store opened that way is the one `initialize()` then
 * uses (`__tests__/walletStoreAtStart.realStore.credo.test.ts` holds both on the real store).
 *
 * "A wallet was made on this phone" is the saved setting `onboarding.didCompleteOnboarding`
 * (`hooks/useWalletMadeHere.ts`). The setup hooks write it when a start has got all the way through, the agent
 * handed to the app: never before, and never on a path a failed or half-finished start reaches, since from then on a
 * missing store is refused. Until the saved settings have been read, whether a wallet was made is not known: the
 * hooks wait for them, and if they do not come nothing is started ({@link WalletStartTooEarlyError}). An unknown is
 * never read as "none was made".
 *
 * A phone that lost its store before that setting was ever written cannot be told from a new one, and gets a new
 * wallet as before.
 *
 * @module utils/walletStoreAtStart
 */
import { AskarStoreManager, AskarStoreNotFoundError } from '@credo-ts/askar'
import type { Agent } from '@credo-ts/core'

/** The wallet's store is not on this phone, and a wallet was made here before: nothing was created in its place. */
export class WalletStoreMissingError extends Error {
  public constructor(cause: unknown) {
    super((cause as Error)?.message ?? 'The wallet store is missing')
    this.name = 'WalletStoreMissingError'
  }
}

/** The saved settings have not been read, so whether a wallet was made on this phone is not known: nothing is started. */
export class WalletStartTooEarlyError extends Error {
  public constructor() {
    super('The saved settings have not been read yet')
    this.name = 'WalletStartTooEarlyError'
  }
}

/** Whether `error`, or a cause under it, is a wallet store missing after setup. */
export function isWalletStoreMissing(error: unknown): boolean {
  const seen = new Set<unknown>()
  for (let at = error; at instanceof Error && !seen.has(at); at = (at as Error & { cause?: unknown }).cause) {
    if (at.name === 'WalletStoreMissingError') return true
    seen.add(at)
  }
  return false
}

/**
 * Initialize `agent`. With `walletMade`, its store is opened first and must be there. Rejects with
 * {@link WalletStoreMissingError} when it is not (nothing is made); with the store's own error for a key it refuses
 * or a store it cannot read, as `initialize()` would; and with `initialize()`'s error, the store closed again.
 * With `walletMade` undefined (not known yet) it rejects with {@link WalletStartTooEarlyError} and touches nothing.
 */
export async function startAgentOverItsStore(agent: Agent, walletMade: boolean | undefined): Promise<void> {
  if (walletMade === undefined) throw new WalletStartTooEarlyError()
  if (!walletMade) {
    await agent.initialize()
    return
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any agent's context; the manager is the store's own
  const context = agent.context as any
  const stores = agent.dependencyManager.resolve(AskarStoreManager)
  const openedHere = !stores.isStoreOpen(context)
  if (openedHere) {
    try {
      await stores.openStore(context)
    } catch (error) {
      if (error instanceof AskarStoreNotFoundError) throw new WalletStoreMissingError(error)
      throw error
    }
  }
  try {
    await agent.initialize()
  } catch (error) {
    // Not left open behind a start that failed: the next try opens it again.
    if (openedHere && stores.isStoreOpen(context)) await stores.closeStore(context).catch(() => undefined)
    throw error
  }
}
