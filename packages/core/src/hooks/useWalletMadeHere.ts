/**
 * Whether a wallet was made on this phone, for the agent setup hooks (`utils/walletStoreAtStart.ts`).
 *
 * The answer is the saved setting `onboarding.didCompleteOnboarding`, and it is known only once the saved settings
 * have been read: before that `made()` answers undefined. A start asks `whenKnown()`, which waits for the settings
 * to be read and then answers what they say. It gives up after {@link WALLET_MADE_KNOWN_WITHIN_MS} and answers
 * undefined, which the start refuses by name (`WalletStartTooEarlyError`); the start screen's Retry then asks, and
 * waits, again. So a start that comes before the settings is held until they are there, and is not an end.
 *
 * No start comes that early in the app as it is: the onboarding stack mounts only the start screen until the
 * settings are read, the start screen starts nothing until someone is authenticated, and only the stack's PIN and
 * biometry steps authenticate (`navigators/__tests__/OnboardingStackBeforeSettings.test.tsx`).
 *
 * `startedOverIt()` writes the setting once. It writes nothing before the saved settings have been read: the write
 * saves the whole onboarding state, which would then be the defaults.
 *
 * A setup hook does not call `startedOverIt()` itself. It wraps its whole start in {@link thenWalletMadeHere}, which
 * calls it when the start has resolved, the agent handed to the app, and at no other point: a start that fails, or
 * stops at any step, writes nothing.
 *
 * Both are read through a ref and keep their identity, so a hook's start function is not rebuilt when the setting is
 * written: a rebuilt start function remounts the start screen, which starts the agent again.
 *
 * @module hooks/useWalletMadeHere
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'

import { DispatchAction } from '../contexts/reducers/store'
import { useStore } from '../contexts/store'

/** How long a start waits for the saved settings to be read before it is refused. They are read in well under a second. */
export const WALLET_MADE_KNOWN_WITHIN_MS = 10_000

export type WalletMadeHere = {
  /** True, false, or undefined while the saved settings have not been read. */
  made: () => boolean | undefined
  /** The same, waited for: resolves when the saved settings are read, or with undefined once `withinMs` has passed. */
  whenKnown: (withinMs?: number) => Promise<boolean | undefined>
  /** A start got all the way through: from now on this phone's wallet store must be there. */
  startedOverIt: () => void
}

/** `start`, and once it has resolved, the setting written. A start that rejects writes nothing. */
export function thenWalletMadeHere<A extends unknown[]>(
  here: WalletMadeHere,
  start: (...args: A) => Promise<void>
): (...args: A) => Promise<void> {
  return async (...args: A) => {
    await start(...args)
    here.startedOverIt()
  }
}

export function useWalletMadeHere(): WalletMadeHere {
  const [store, dispatch] = useStore()
  const known = useRef<boolean | undefined>(undefined)
  known.current = store.stateLoaded ? store.onboarding.didCompleteOnboarding === true : undefined
  const made = useCallback(() => known.current, [])
  // The starts waiting to know. Told after any render that finds the settings read.
  const waiting = useRef<Array<(made: boolean) => void>>([])
  useEffect(() => {
    const now = known.current
    if (now === undefined) return
    for (const tell of waiting.current.splice(0)) tell(now)
  })
  const whenKnown = useCallback((withinMs: number = WALLET_MADE_KNOWN_WITHIN_MS) => {
    if (known.current !== undefined) return Promise.resolve<boolean | undefined>(known.current)
    return new Promise<boolean | undefined>((resolve) => {
      const tell = (answer: boolean) => {
        clearTimeout(givenUp)
        resolve(answer)
      }
      const givenUp = setTimeout(() => {
        waiting.current = waiting.current.filter((other) => other !== tell)
        resolve(undefined)
      }, withinMs)
      waiting.current.push(tell)
    })
  }, [])
  const startedOverIt = useCallback(() => {
    if (known.current !== false) return
    known.current = true
    dispatch({ type: DispatchAction.DID_COMPLETE_ONBOARDING })
  }, [dispatch])
  return useMemo(() => ({ made, whenKnown, startedOverIt }), [made, whenKnown, startedOverIt])
}
