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

// Each guarded object's raw target, so code that keys on an object's identity (one revoke per store) can see through
// the wrapper: a step's proxies are new for every step, and the raw object is what stays the same.
const rawTargets = new WeakMap<object, object>()
// Each guarded object's abandoned test, for `isAbandoned`.
const abandonedTests = new WeakMap<object, () => boolean>()

/** The object a guarded port wraps, however many guards deep; any other value as it is. */
export function rawOf<T>(port: T): T {
  let current: unknown = port
  while (typeof current === 'object' && current !== null) {
    const inner = rawTargets.get(current)
    if (!inner) break
    current = inner
  }
  return current as T
}

/** Whether a guarded port (or a port wrapped in several guards) belongs to a step or run that was abandoned. */
export function isAbandoned(port: unknown): boolean {
  let current: unknown = port
  while (typeof current === 'object' && current !== null) {
    if (abandonedTests.get(current)?.()) return true
    current = rawTargets.get(current)
  }
  return false
}

// A proxy may not answer a member that is neither configurable nor writable (or a getter-less accessor) with anything
// but its real value, so such a member is handed back as it is, unguarded.
function mustBeRaw(object: object, key: string | symbol): boolean {
  const desc = Reflect.getOwnPropertyDescriptor(object, key)
  if (!desc || desc.configurable) return false
  return 'value' in desc ? !desc.writable : desc.get === undefined
}

/** A guard that is live until `abandoned()` answers true. */
export function guardFor(abandoned: () => boolean): Guard {
  const proxies = new WeakMap<object, object>()
  const wrap = <T>(target: T): T => {
    if (typeof target !== 'object' || target === null || !wrappable(target)) return target
    const known = proxies.get(target)
    if (known) return known as T
    // One wrapper per member, so a member read twice is the same function twice.
    const members = new Map<string | symbol, { fn: unknown; wrapper: (...args: unknown[]) => unknown }>()
    const proxy = new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key, object)
        if (mustBeRaw(object, key)) return value
        if (typeof value === 'function') {
          const cached = members.get(key)
          if (cached && cached.fn === value) return cached.wrapper
          const wrapper = (...args: unknown[]) => {
            if (abandoned()) throw new ReconcileAbandoned()
            const result = value.apply(object, args)
            if (!isThenable(result)) return result
            return Promise.resolve(result).then((answer) => {
              if (abandoned()) throw new ReconcileAbandoned()
              return answer
            })
          }
          members.set(key, { fn: value, wrapper })
          return wrapper
        }
        return typeof value === 'object' && value !== null ? wrap(value) : value
      },
    })
    proxies.set(target, proxy)
    rawTargets.set(proxy, target)
    abandonedTests.set(proxy, abandoned)
    return proxy as T
  }
  const guard = (<T>(port: T): T => wrap(port)) as Guard
  guard.live = () => !abandoned()
  return guard
}

/** The guard that guards nothing: for the paths that are not a reconcile step. */
export const unguarded: Guard = Object.assign(<T>(port: T): T => port, { live: () => true })
