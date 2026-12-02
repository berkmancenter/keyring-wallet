/**
 * A guard for the ports one reconcile step is given, so a step the reconcile has stopped waiting for cannot act later.
 *
 * A hung VTA call cannot be cancelled, only abandoned. Left alone, its late answer would resume the step's code, which
 * may then write a record or send a message long after the run ended and a newer one began. Every port a step is given
 * goes through `guarded`: once the step is abandoned, a call into any of them throws, and a call already under way
 * rejects when it answers, so the abandoned step stops at its next port call and nothing it was waiting for is acted on.
 *
 * Nothing is rolled back: an abandoned step has simply not finished, exactly as one that threw has not. It never
 * revokes, removes or marks anything on the strength of having timed out.
 *
 * @module connected-agents/reconcileGuard
 */

/** Thrown into a step's code by a port call made, or answered, after the step was abandoned. */
export class ReconcileAbandoned extends Error {
  public constructor() {
    super('the reconcile step was abandoned')
    this.name = 'ReconcileAbandoned'
  }
}

/** Wraps a port in the guard of one step; `live()` is false once the step or its whole run is abandoned. */
export interface Guard {
  <T>(port: T): T
  live(): boolean
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' && value !== null && typeof (value as PromiseLike<unknown>).then === 'function'

// Plain data a port hands back or holds is left as it is; only objects that carry behaviour are wrapped.
const wrappable = (value: object): boolean =>
  !Array.isArray(value) && !ArrayBuffer.isView(value) && !(value instanceof Date) && !isThenable(value)

/** A guard that is live until `abandoned()` answers true. */
export function guardFor(abandoned: () => boolean): Guard {
  const proxies = new WeakMap<object, object>()
  const wrap = <T>(target: T): T => {
    if (typeof target !== 'object' || target === null || !wrappable(target)) return target
    const known = proxies.get(target)
    if (known) return known as T
    const proxy = new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key, object)
        if (typeof value === 'function') {
          return (...args: unknown[]) => {
            if (abandoned()) throw new ReconcileAbandoned()
            const result = value.apply(object, args)
            if (!isThenable(result)) return result
            return Promise.resolve(result).then((answer) => {
              if (abandoned()) throw new ReconcileAbandoned()
              return answer
            })
          }
        }
        return typeof value === 'object' && value !== null ? wrap(value) : value
      },
    })
    proxies.set(target, proxy)
    return proxy as T
  }
  const guard = (<T>(port: T): T => wrap(port)) as Guard
  guard.live = () => !abandoned()
  return guard
}

/** The guard that guards nothing: for the paths that are not a reconcile step. */
export const unguarded: Guard = Object.assign(<T>(port: T): T => port, { live: () => true })
