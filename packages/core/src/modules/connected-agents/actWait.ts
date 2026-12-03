/**
 * How long a sheet waits on its act (Extend, Keep it connected), and one run per act at a time (Alberto, 283.14:
 * "Yes, ~25 s limit"). On his phone a Keep it connected sat behind the VTA session's reconnect for about a minute, and
 * the sheet with it, with no way out but to restart Keyring (report G6FD-X4NA).
 *
 * - {@link withinSheetWait}: the act raced against {@link ACT_SHEET_WAIT_MS}. Past it the sheet closes with a line
 *   that says the act is still being done, and the act runs on: what it writes first (Keep it connected's intent) and
 *   the reconcile's repairs (`settleKeepConnected`) finish one that a stop cuts short. When it ends, the screen is
 *   told, and reads the agent again.
 * - {@link oneRun}: one run per act and agent. Asked again while one runs (a second tap once the sheet has closed),
 *   it joins that run rather than starting another.
 *
 * @module connected-agents/actWait
 */

/** How long a sheet waits on its act before it closes and lets the act run on. */
export const ACT_SHEET_WAIT_MS = 25_000

const running = new Map<string, Promise<unknown>>()

/** The run for `key` going now, or a new one from `start`: a second ask while one runs joins it. */
export function oneRun<T>(key: string, start: () => Promise<T>): Promise<T> {
  const held = running.get(key) as Promise<T> | undefined
  if (held) return held
  const run = start().finally(() => {
    if (running.get(key) === run) running.delete(key)
  })
  running.set(key, run)
  return run
}

/** Whether a run for `key` is going now. */
export const isRunning = (key: string): boolean => running.has(key)

/** The act done within the wait, with what it answered; or not yet, with the run that goes on. */
export type WithinSheetWait<T> = { done: true; value: T } | { done: false; later: Promise<T> }

/** `run` raced against `ms`: what it answered, if it answered in time; otherwise the run itself, still going. */
export function withinSheetWait<T>(run: Promise<T>, ms: number = ACT_SHEET_WAIT_MS): Promise<WithinSheetWait<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<WithinSheetWait<T>>((resolve) => {
    timer = setTimeout(() => resolve({ done: false, later: run }), ms)
  })
  const answered = run.then((value): WithinSheetWait<T> => ({ done: true, value }))
  return Promise.race([answered, late]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** Forgets every run. For tests only. */
export function actWaitForTests(): void {
  running.clear()
}
