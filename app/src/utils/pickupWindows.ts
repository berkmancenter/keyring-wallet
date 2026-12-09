/**
 * The running 1 s pickup windows (pickupBoost.ts), so a wallet import can stop them all (livePickup.ts's lifecycle,
 * `onWalletReplace`). In a module of its own so that neither of those two imports the other for it.
 *
 * These timers are the app's, not the agent's: the agent's shutdown does not stop them, and they would read the
 * wallet while its store is being replaced. Once stopped, no window opens again in this run of the app; the app is
 * started again after an import.
 */
const running = new Set<() => void>()
let stopped = false

/** A window that started ticking: its stop, until it stops. */
export const windowStarted = (stop: () => void): void => {
  running.add(stop)
}

/** A window that stopped. */
export const windowStopped = (stop: () => void): void => {
  running.delete(stop)
}

/** Whether a wallet import has stopped the windows in this run of the app: then none opens. */
export const pickupWindowsStopped = (): boolean => stopped

/** Stop every pickup window now, and open none again in this run of the app. */
export const stopEveryPickupBoost = (): void => {
  stopped = true
  for (const stop of [...running]) stop()
}

/** For tests: a run of the app in which no import has stopped the windows. */
export const forgetPickupBoostsStopped = (): void => {
  stopped = false
}
