/**
 * Whether a wallet was made on this phone, as the agent setup hooks read and write it (hooks/useWalletMadeHere.ts):
 * known only once the saved settings are read, written once, and only when a whole start has resolved.
 */
import { act, renderHook } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import { join } from 'path'
import React from 'react'

import { DispatchAction } from '../../src/contexts/reducers/store'
import { StoreContext, defaultState } from '../../src/contexts/store'
import { WALLET_MADE_KNOWN_WITHIN_MS, thenWalletMadeHere, useWalletMadeHere } from '../../src/hooks/useWalletMadeHere'
import type { State } from '../../src/types/state'

type Phone = { loaded: boolean; made: boolean }

function mounted(first: Phone) {
  const dispatch = jest.fn()
  // What the phone's saved settings say now: the provider is given it at each render.
  let phone = first
  const wrapper = ({ children }: { children: React.ReactNode }) => {
    const state: State = {
      ...defaultState,
      stateLoaded: phone.loaded,
      onboarding: { ...defaultState.onboarding, didCompleteOnboarding: phone.made },
    }
    return <StoreContext.Provider value={[state, dispatch]}>{children}</StoreContext.Provider>
  }
  const view = renderHook(() => useWalletMadeHere(), { wrapper })
  const now = (next: Phone) => {
    phone = next
    view.rerender({})
  }
  return { view, dispatch, now }
}

const WRITE = { type: DispatchAction.DID_COMPLETE_ONBOARDING }

describe('whether a wallet was made on this phone', () => {
  it('is not known before the saved settings are read, whatever the defaults say; then it is what was saved', () => {
    const { view, now } = mounted({ loaded: false, made: false })
    expect(view.result.current.made()).toBeUndefined()
    now({ loaded: false, made: true })
    expect(view.result.current.made()).toBeUndefined()
    now({ loaded: true, made: false })
    expect(view.result.current.made()).toBe(false)
    now({ loaded: true, made: true })
    expect(view.result.current.made()).toBe(true)
  })

  it('a saved value that is not exactly true is "none was made"', () => {
    const { view, now } = mounted({ loaded: true, made: undefined as unknown as boolean })
    expect(view.result.current.made()).toBe(false)
    now({ loaded: true, made: 'yes' as unknown as boolean })
    expect(view.result.current.made()).toBe(false)
  })

  it('is written once: a second start in the same run writes nothing more', () => {
    const { view, dispatch } = mounted({ loaded: true, made: false })
    act(() => view.result.current.startedOverIt())
    expect(dispatch.mock.calls).toEqual([[WRITE]])
    // Known at once, before the store has rendered again.
    expect(view.result.current.made()).toBe(true)
    act(() => view.result.current.startedOverIt())
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('is not written again on a phone that has it', () => {
    const { view, dispatch } = mounted({ loaded: true, made: true })
    act(() => view.result.current.startedOverIt())
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('is not written before the saved settings are read: the write would save the defaults over them', () => {
    const { view, dispatch, now } = mounted({ loaded: false, made: false })
    act(() => view.result.current.startedOverIt())
    expect(dispatch).not.toHaveBeenCalled()
    expect(view.result.current.made()).toBeUndefined()
    // CONTROL: once they are read, it is.
    now({ loaded: true, made: false })
    act(() => view.result.current.startedOverIt())
    expect(dispatch.mock.calls).toEqual([[WRITE]])
  })

  it('keeps its identity when the saved settings change, so a start function built on it is not rebuilt', () => {
    const { view, now } = mounted({ loaded: false, made: false })
    const first = view.result.current
    now({ loaded: true, made: false })
    now({ loaded: true, made: true })
    expect(view.result.current).toBe(first)
    expect(view.result.current.made).toBe(first.made)
    expect(view.result.current.whenKnown).toBe(first.whenKnown)
    expect(view.result.current.startedOverIt).toBe(first.startedOverIt)
  })
})

// A start asks, and is held until the saved settings are read.
describe('a start that asks before the saved settings are read', () => {
  const settled = async <T,>(asked: Promise<T>): Promise<{ answer: T } | 'waiting'> => {
    const none = Symbol('none')
    const first = await Promise.race([asked, new Promise<typeof none>((resolve) => setImmediate(() => resolve(none)))])
    return first === none ? 'waiting' : { answer: first as T }
  }

  it('known already: answered at once, with what was saved', async () => {
    expect(await mounted({ loaded: true, made: true }).view.result.current.whenKnown()).toBe(true)
    expect(await mounted({ loaded: true, made: false }).view.result.current.whenKnown()).toBe(false)
  })

  it.each([true, false])('waits, and is answered when the settings are read (a wallet made: %s)', async (made) => {
    const { view, now } = mounted({ loaded: false, made: !made })
    const asked = view.result.current.whenKnown()
    const again = view.result.current.whenKnown()
    expect(await settled(asked)).toBe('waiting')
    // A render that still does not know answers nobody.
    now({ loaded: false, made })
    expect(await settled(asked)).toBe('waiting')
    now({ loaded: true, made })
    expect(await settled(asked)).toEqual({ answer: made })
    expect(await settled(again)).toEqual({ answer: made })
  })

  it('the settings never come: undefined once the wait is over, and not before', async () => {
    jest.useFakeTimers()
    try {
      const { view } = mounted({ loaded: false, made: false })
      let answer: boolean | undefined | 'none' = 'none'
      void view.result.current.whenKnown().then((made) => (answer = made))
      await act(async () => jest.advanceTimersByTime(WALLET_MADE_KNOWN_WITHIN_MS - 1))
      expect(answer).toBe('none')
      await act(async () => jest.advanceTimersByTime(1))
      expect(answer).toBeUndefined()
    } finally {
      jest.useRealTimers()
    }
  })

  it('a start that gave up is not answered later, and the next one that asks is', async () => {
    const { view, now } = mounted({ loaded: false, made: false })
    const first = view.result.current.whenKnown(5)
    expect(await first).toBeUndefined()
    const retry = view.result.current.whenKnown()
    now({ loaded: true, made: true })
    expect(await retry).toBe(true)
    expect(await first).toBeUndefined()
  })

  it('the wait is ten seconds', () => {
    expect(WALLET_MADE_KNOWN_WITHIN_MS).toBe(10_000)
  })
})

describe('a start, and then the setting', () => {
  const here = () => ({ made: jest.fn(() => false), whenKnown: jest.fn(async () => false), startedOverIt: jest.fn() })

  it('the setting is written after the start has resolved, with what the start was given', async () => {
    const h = here()
    const order: string[] = []
    h.startedOverIt.mockImplementation(() => order.push('written'))
    const start = jest.fn(async (secret: string) => {
      await Promise.resolve()
      order.push(`started with ${secret}`)
    })
    await thenWalletMadeHere(h, start)('the key')
    expect(order).toEqual(['started with the key', 'written'])
    expect(h.startedOverIt).toHaveBeenCalledTimes(1)
  })

  it('a start that fails writes nothing, and its error is the one thrown', async () => {
    const h = here()
    const failure = new Error('a later step failed')
    await expect(
      thenWalletMadeHere(h, async () => {
        throw failure
      })()
    ).rejects.toBe(failure)
    expect(h.startedOverIt).not.toHaveBeenCalled()
  })

  it('a start still on its way has written nothing', async () => {
    const h = here()
    let finish: () => void = () => undefined
    const running = thenWalletMadeHere(h, () => new Promise<void>((resolve) => (finish = resolve)))()
    await new Promise((resolve) => setImmediate(resolve))
    expect(h.startedOverIt).not.toHaveBeenCalled()
    finish()
    await running
    expect(h.startedOverIt).toHaveBeenCalledTimes(1)
  })
})

// The two setup hooks: every agent start goes through the one function that refuses a missing store, and the setting
// is written by the wrapper around the whole start and by nothing else. Read from the source: the hooks build a real
// agent, which no test here starts.
describe.each([
  ['core', join(__dirname, '../../src/hooks/useBifoldAgentSetup.ts')],
  ['the app', join(__dirname, '../../../../app/src/hooks/useBCAgentSetup.ts')],
])("%s's agent setup hook", (_name, file) => {
  const source = readFileSync(file, 'utf8')
  // Comments say what the code does in the same words; only the code is read.
  const code = source
    .split('\n')
    .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
    .join('\n')

  it('starts no agent with initialize() itself', () => {
    expect(code).not.toMatch(/\.initialize\(/)
  })

  it('starts each agent, the restarted one and the new one, over its store, waiting to know whether a wallet was made', () => {
    expect(code.match(/startAgentOverItsStore\(/g)).toHaveLength(2)
    expect(code).toContain('await startAgentOverItsStore(agent, await walletMadeHere.whenKnown())')
    expect(code).toContain('await startAgentOverItsStore(newAgent, await walletMadeHere.whenKnown())')
    // Asked with the default wait, and by nothing that does not wait.
    expect(code).not.toContain('walletMadeHere.made()')
  })

  it('a restart that finds the store missing throws it, and does not go on to a new agent', () => {
    const restart = code.slice(code.indexOf('const restartExistingAgent'), code.indexOf('const createNewAgent'))
    expect(restart).toContain('if (isWalletStoreMissing(error)) throw error')
    expect(restart.indexOf('if (isWalletStoreMissing(error)) throw error')).toBeLessThan(restart.indexOf('return'))
  })

  it('writes the setting only through the wrapper around its whole start', () => {
    expect(code).not.toContain('startedOverIt')
    expect(code).not.toContain('DID_COMPLETE_ONBOARDING')
    expect(code.match(/thenWalletMadeHere\(walletMadeHere, initializeAgentOnce\)/g)).toHaveLength(1)
    // And what the hook hands out is that wrapped start.
    expect(code).toMatch(
      /const initializeAgent = useMemo\(\s*\(\) =>[^)]*thenWalletMadeHere\(walletMadeHere, initializeAgentOnce\)/
    )
    expect(code).toContain('return { agent, initializeAgent, shutdownAndClearAgentIfExists }')
  })
})
