/**
 * The Management Client as the screens draw it: asked once when the HCP lane is shown (`ensureManagementClient`, which
 * names this phone where the VTA names none), read again on request. The first `set` is tried once per VTA per run: a
 * refusal is shown with its reason, and the person's "Make this phone answer for you" tries again, never a loop.
 *
 * @module connected-agents/hcp/useManagementClient
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { type McEnsure, ensureManagementClient, setManagementClient, type McSetResult } from './managementClient'
import { useHcpPorts } from './hooks'

/** The VTAs whose first set was tried in this run, and the asks in flight (one per VTA, shared by every screen). */
const tried = new Set<string>()
const inFlight = new Map<string, Promise<McEnsure>>()

/** For tests: forget what this run tried. */
export function resetManagementClientRun(): void {
  tried.clear()
  inFlight.clear()
}

export type McView = { phase: 'checking' } | { phase: 'done'; result: McEnsure }

export function useManagementClient(enabled = true): {
  view: McView
  failure: Exclude<McSetResult, { ok: true }> | undefined
  refresh: () => Promise<void>
  /** "Make this phone answer for you": one `set`, then asked again. */
  nameThisPhone: () => Promise<McSetResult | undefined>
} {
  const { port, session, vtaDid } = useHcpPorts()
  const [view, setView] = useState<McView>({ phase: 'checking' })
  // Why the person's own "Make this phone answer for you" was refused, kept until the next try.
  const [failure, setFailure] = useState<Exclude<McSetResult, { ok: true }> | undefined>()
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
    const run =
      running ??
      (async () => {
        const firstSet = !tried.has(key)
        tried.add(key)
        return ensureManagementClient({ port, session }, { firstSet })
      })()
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
  const nameThisPhone = useCallback(async () => {
    const result = await setManagementClient({ port, session }, 'set').catch(() => undefined)
    if (live.current) setFailure(result && !result.ok ? result : undefined)
    await ask()
    return result
  }, [port, session, ask])
  return { view, failure, refresh: ask, nameThisPhone }
}
