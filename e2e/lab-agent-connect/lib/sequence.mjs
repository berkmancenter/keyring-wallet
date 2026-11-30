/**
 * The order a run takes its steps in, and what a stop does to it: run.mjs's loop, with the steps, the lock's release and
 * the stopping of a running command injected, so the tests drive it with no lab.
 *
 * - `run`: the checks (the lock last); then, only when every check passed, the lab, the leg, and the teardown (the
 *   down steps), which runs even after a failure, and is skipped only by LAB_KEEP=1 on a run that was not stopped.
 * - `down`: the lock, then the teardown.
 * - A stop (`stop(signal)`, from INT, TERM or HUP): the running command is stopped (`abort`), no further check, up or
 *   leg step starts, and the run goes straight to the teardown when anything was started, LAB_KEEP=1 or not; then the
 *   lock is released and the exit is 128 + the signal's number (130, 143, 129). A stop during the teardown, or a second
 *   stop, lets the teardown finish.
 * - The lock is released last, after the teardown, whatever happened (a throw included), and only when it was taken.
 *
 * @module e2e/lab-agent-connect/lib/sequence
 */

const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

/** What a run with LAB_KEEP=1 says at its end: a kept lab holds up the nightly gate until `down`. */
export const KEEP_NOTE =
  "LAB_KEEP=1: the lab and its emulator are left up, and the lock is released. A running emulator keeps the nightly " +
  "gate from starting (gate.sh mac_busy; scripts/emu.sh start refuses) until `node e2e/lab-agent-connect/run.mjs down`";

const failed = (o) => String(o).startsWith("failed");

/**
 * A run of `plan` (`{ checks, up, leg, down }`). `runStep(step)` resolves to the step's outcome (`ok`, `skipped: …`,
 * `failed: …`); `release()` releases the lock and says whether it held it; `abort()` stops the command running now.
 */
export function createSequence({ command, plan, keep, runStep, release, abort = () => {}, log = () => {} }) {
  const state = { phase: "idle", started: false, lockHeld: false, stopping: null, exit: 0, released: false };

  async function step(st) {
    const outcome = await runStep(st);
    if (st.check === "lock" && outcome === "ok") state.lockHeld = true;
    if (failed(outcome)) state.exit = state.exit || 1;
    return outcome;
  }

  /** Run `steps` in order until one fails or a stop comes; whether all passed. */
  async function until(phase, steps) {
    state.phase = phase;
    for (const st of steps) {
      if (state.stopping) return false;
      if (phase !== "check") state.started = true;
      if (failed(await step(st))) return false;
    }
    return !state.stopping;
  }

  async function teardown() {
    state.phase = "down";
    for (const st of plan.down) await step(st);
  }

  async function run() {
    try {
      if (command === "down") {
        await until("check", plan.checks.filter((c) => c.check === "lock"));
        if (state.lockHeld && !state.stopping) await teardown();
      } else {
        // Nothing starts before every check passed, so a refusal leaves nothing to stop.
        const ok = (await until("check", plan.checks)) && (await until("up", plan.up)) && (await until("leg", plan.leg));
        if (!ok && !state.stopping) state.exit = 1;
        if (state.started && (!keep || state.stopping)) await teardown();
      }
    } finally {
      state.phase = "done";
      if (state.lockHeld && release()) {
        state.released = true;
        log("run lock released");
      }
      if (keep && state.started && !state.stopping && command === "run") log(KEEP_NOTE);
      if (state.stopping) state.exit = 128 + SIGNALS[state.stopping];
    }
    return state.exit;
  }

  /** A stop: what it did, `teardown` (the run winds down to its teardown), `finishing` (already there) or `again`. */
  function stop(signal) {
    if (state.stopping) {
      log(`${signal} again: the teardown is finishing first`);
      return "again";
    }
    state.stopping = signal in SIGNALS ? signal : "SIGTERM";
    if (state.phase === "down" || state.phase === "done") {
      log(`${signal} during the teardown: it finishes, then the lock is released`);
      return "finishing";
    }
    log(`${signal}: stopping the running command; then the teardown${state.started ? "" : " (nothing was started)"}, then the lock is released`);
    abort();
    return "teardown";
  }

  return { run, stop, state };
}
