/**
 * The Management Client as the screens draw it: asked when the HCP lane is shown (`ensureManagementClient` with
 * `firstSet: false`, which never sends a `set` by itself), read again on request. Naming this phone is the person's own
 * tap on "Make this phone answer for you" (`nameThisPhone`); add, remove, make main and cancel removal are `change`.
 * One ask per VTA is shared by every screen.
 *
 * @module connected-agents/hcp/useManagementClient
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { useHcpPorts } from './hooks'
import {
  type McAction,
  type McChange,
  type McEnsure,
  type McSetResult,
  ensureManagementClient,
  setManagementClient,
} from './managementClient'

/** The asks in flight (one per VTA, shared by every screen). */
const inFlight = new Map<string, Promise<McEnsure>>()

/** For tests: forget what is in flight. */
export function resetManagementClientRun(): void {
  inFlight.clear()
}

export type McView = { phase: 'checking' } | { phase: 'done'; result: McEnsure }
type Failure = Exclude<McSetResult, { ok: true }>

export function useManagementClient(enabled = true): {
  view: McView
  failure: Failure | undefined
  /** A `set` is on its way: the card offers no second tap. */
  busy: boolean
  refresh: () => Promise<void>
  /** "Make this phone answer for you": one `set`, then asked again. */
  nameThisPhone: () => Promise<McSetResult | undefined>
  /** One change to the list (`add`, `remove`, `primary`, `cancelRemoval`); the list shown is the answer's. */
  change: (
    action: Exclude<McAction, 'set'>,
    did: string,
    options?: Pick<McChange, 'compromised'>
  ) => Promise<McSetResult | undefined>
} {
  const { port, session, vtaDid } = useHcpPorts()
  const [view, setView] = useState<McView>({ phase: 'checking' })
  // Why the person's own tap was refused, kept until the next try.
  const [failure, setFailure] = useState<Failure | undefined>()
  const [busy, setBusy] = useState(false)
  // A ref as well: two taps in one frame must send one `set`.
  const sending = useRef(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const key = vtaDid ?? ''
  const ask = useCallback(async (): Promise<void> => {
    const running = inFlight.get(key)
    const run = running ?? ensureManagementClient({ port, session }, { firstSet: false })
    if (!running) {
      inFlight.set(key, run)
      void run.then(
        () => inFlight.delete(key),
        () => inFlight.delete(key)
      )
    }
    const result = await run.catch((): McEnsure => ({ kind: 'notServed' }))
    if (live.current) setView({ phase: 'done', result })
  }, [key, port, session])
  useEffect(() => {
    if (enabled) void ask()
  }, [enabled, ask])
  const send = useCallback(
    async (action: McAction, options: Partial<Omit<McChange, 'action'>> = {}) => {
      if (sending.current) return undefined
      sending.current = true
      setBusy(true)
      const result = await setManagementClient({ port, session }, action, options).catch(() => undefined)
      if (live.current) {
        setFailure(result && !result.ok ? result : undefined)
      }
      // The list is read again after every try, so what is drawn is the VTA's, not a guess.
      inFlight.delete(key)
      await ask()
      sending.current = false
      if (live.current) setBusy(false)
      return result
    },
    [port, session, ask, key]
  )
  const nameThisPhone = useCallback(() => send('set'), [send])
  const change = useCallback(
    (action: Exclude<McAction, 'set'>, did: string, options: Pick<McChange, 'compromised'> = {}) =>
      send(action, { did, ...options }),
    [send]
  )
  return { view, failure, busy, refresh: ask, nameThisPhone, change }
}
