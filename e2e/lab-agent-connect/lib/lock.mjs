/**
 * One heavy run at a time. Which lock depends on the machine:
 *
 * - With no busy file configured (`lock.busyFile`, LAB_BUSY_FILE): the e2e gate's own run lock (e2e/gate/gate.sh,
 *   `run_lock`), so a lab run and a gate never run at once on one machine, whichever started first. The protocol is
 *   the gate's, so each reads the other's lock correctly: the lock is a directory holding the owner's pid in `pid`; it
 *   is taken by `mkdir`, which only one taker wins; a lock whose pid is gone is stale and is taken over by an atomic
 *   rename, so two waiters cannot both remove it; a lock with no pid yet is live for its first minute.
 * - With a busy file configured (a shared Mac): that file, the lock the machine's other heavy users honour. It is
 *   claimed by a no-clobber create (`openSync(path, "wx")`, the shell's `set -C`), holds one line naming the run and
 *   its pid, and is removed only by the run whose line it is: never taken over, even when its pid is gone. Before
 *   claiming it the run also waits while the gate's `mac_busy` holds (a build, an emulator or a booted simulator:
 *   `machineBusyReasons`) or a live `run.lock.d` exists.
 *
 * `lockState`, `machineBusyReasons` and `busyOwnerPid` are the pure decisions; `takeRunLock` and `releaseRunLock` do
 * them, through injected effects so tests need no filesystem.
 *
 * @module e2e/lab-agent-connect/lib/lock
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

/** `live` or `stale`, by the gate's rule: a pid that is running is live; no pid is live for 60 s after the mkdir. */
export function lockState({ pid, pidAlive, ageSeconds }) {
  if (pid) return pidAlive ? "live" : "stale";
  return ageSeconds < 60 ? "live" : "stale";
}

const defaultEffects = {
  mkdir: (d) => fs.mkdirSync(d),
  mkdirParents: (d) => fs.mkdirSync(d, { recursive: true }),
  readPid: (d) => {
    try {
      return fs.readFileSync(`${d}/pid`, "utf8").trim();
    } catch {
      return "";
    }
  },
  writePid: (d, pid) => fs.writeFileSync(`${d}/pid`, `${pid}\n`),
  ageSeconds: (d) => {
    try {
      return (Date.now() - fs.statSync(d).mtimeMs) / 1000;
    } catch {
      return 0;
    }
  },
  alive: (pid) => {
    try {
      process.kill(Number(pid), 0);
      return true;
    } catch (e) {
      return e.code === "EPERM";
    }
  },
  rename: (a, b) => fs.renameSync(a, b),
  remove: (d) => fs.rmSync(d, { recursive: true, force: true }),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  /** Whether a stop (a signal) asked the run to end: a wait ends then, with nothing taken. */
  stopped: () => false,
  exists: (p) => fs.existsSync(p),
  /** Create `file` holding `text` only when it does not exist (no clobber): throws EEXIST otherwise. */
  createExclusive: (file, text) => {
    const fd = fs.openSync(file, "wx");
    try {
      fs.writeSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
  },
  readText: (file) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return "";
    }
  },
  unlink: (file) => fs.unlinkSync(file),
  /** What the gate's `mac_busy` reads: the running executables, the command lines, and the booted simulators. */
  machine: () => {
    const out = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" }).stdout ?? "";
    return {
      comms: out("ps", ["-A", "-o", "comm="]),
      args: out("ps", ["-A", "-o", "args="]),
      simctl: out("xcrun", ["simctl", "list", "devices", "booted"]),
    };
  },
};

/**
 * Take the lock at `dir` for `pid`, waiting up to `waitMinutes` for a live owner. Resolves to what happened
 * (`{ taken: true, tookOver? }`) or throws, naming the owner, when the wait ends.
 */
export async function takeLock({ dir, pid, waitMinutes, log = () => {} }, fx = {}) {
  const e = { ...defaultEffects, ...fx };
  const parent = dir.replace(/\/[^/]+\/?$/, "");
  if (parent && parent !== dir) e.mkdirParents(parent);
  const until = e.now() + waitMinutes * 60000;
  let tookOver;
  for (;;) {
    if (e.stopped()) throw new Error("stopped while waiting for the run lock: not started");
    try {
      e.mkdir(dir);
      e.writePid(dir, pid);
      return { taken: true, ...(tookOver ? { tookOver } : {}) };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
    const owner = e.readPid(dir);
    const state = lockState({ pid: owner, pidAlive: owner ? e.alive(owner) : false, ageSeconds: e.ageSeconds(dir) });
    if (state === "stale") {
      const aside = `${dir}.stale.${pid}.${e.now()}`;
      try {
        e.rename(dir, aside);
        e.remove(aside);
        tookOver = owner || "?";
        log(`stale run lock (pid ${owner || "?"}) taken over`);
      } catch {
        await e.sleep(5000);
      }
      continue;
    }
    if (e.now() >= until)
      throw new Error(
        `another heavy run holds ${dir} (pid ${owner || "?"}) after ${waitMinutes} min of waiting: not started`,
      );
    log(`another heavy run holds the lock (pid ${owner || "?"}); waiting`);
    await e.sleep(60000);
  }
}

/** Release the lock at `dir` only when `pid` holds it: never another run's. */
export function releaseLock({ dir, pid }, fx = {}) {
  const e = { ...defaultEffects, ...fx };
  if (e.readPid(dir) !== String(pid)) return false;
  e.remove(dir);
  return true;
}

/**
 * The gate's `mac_busy` rule (e2e/gate/gate.sh), pure: why the machine is "not now". A running executable named
 * xcodebuild, cargo, rustc, docker-buildx, qemu-system or emulator; a Gradle build (its wrapper client); a booted
 * simulator. `comms` and `args` are `ps -A -o comm=` and `ps -A -o args=`; `simctl` is `xcrun simctl list devices booted`.
 */
export function machineBusyReasons({ comms = "", args = "", simctl = "" } = {}) {
  const out = [];
  const names = String(comms)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /(xcodebuild|cargo|rustc|docker-buildx|qemu-system|emulator)$/.test(l))
    .map((l) => l.split("/").pop());
  if (names.length) out.push(`running: ${[...new Set(names)].join(", ")}`);
  if (/GradleWrapperMain/.test(args)) out.push("a Gradle build is running");
  if (/\(Booted\)/.test(simctl)) out.push("a simulator is booted");
  return out;
}

/** The one line a busy file holds: what run it is, its pid, and when it started. */
export const busyLine = ({ run, pid, at }) => `${run} pid=${pid} started=${at}\n`;

/** The pid a busy file's line names, or "". */
export const busyOwnerPid = (text) => String(text).match(/\bpid=(\d+)\b/)?.[1] ?? "";

/** Whether the gate's run lock directory `dir` is held by a live run (by the gate's own rule). */
function gateLockLive(dir, e) {
  if (!e.exists(dir)) return false;
  const owner = e.readPid(dir);
  return lockState({ pid: owner, pidAlive: owner ? e.alive(owner) : false, ageSeconds: e.ageSeconds(dir) }) === "live";
}

/**
 * Claim the busy file `file` for `pid`, waiting up to `waitMinutes` while the gate's run lock `gateDir` is live, the
 * machine is busy by the gate's rule, or the file is held. Resolves to `{ taken: true }` or throws, naming what kept
 * the machine busy. A held file is never removed here, even when its pid is gone: that is said, and left to a person.
 */
export async function claimBusyFile({ file, gateDir, pid, run, waitMinutes, log = () => {} }, fx = {}) {
  const e = { ...defaultEffects, ...fx };
  const parent = file.replace(/\/[^/]+$/, "");
  if (parent && parent !== file) e.mkdirParents(parent);
  const until = e.now() + waitMinutes * 60000;
  for (;;) {
    if (e.stopped()) throw new Error("stopped while waiting for the busy file: not started");
    const reasons = [];
    if (gateDir && gateLockLive(gateDir, e)) reasons.push(`the gate's run lock ${gateDir} is held (pid ${e.readPid(gateDir) || "?"})`);
    reasons.push(...machineBusyReasons(e.machine()));
    if (!reasons.length) {
      try {
        e.createExclusive(file, busyLine({ run, pid, at: new Date(e.now()).toISOString() }));
        return { taken: true };
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        const line = e.readText(file).trim();
        const owner = busyOwnerPid(line);
        const gone = owner && !e.alive(owner) ? ` (pid ${owner} is gone: remove the file by hand once that run is known to be over)` : "";
        reasons.push(`${file} is held: ${line || "(empty)"}${gone}`);
      }
    }
    if (e.now() >= until) throw new Error(`the machine stayed busy for ${waitMinutes} min (${reasons.join("; ")}): not started`);
    log(`the machine is busy (${reasons.join("; ")}); waiting`);
    await e.sleep(60000);
  }
}

/** Remove the busy file `file` only when its line names `pid`: never another run's. */
export function releaseBusyFile({ file, pid }, fx = {}) {
  const e = { ...defaultEffects, ...fx };
  if (busyOwnerPid(e.readText(file)) !== String(pid)) return false;
  e.unlink(file);
  return true;
}

/** Take this run's lock (`settings.lock`): the busy file when one is configured, else the gate's run lock. */
export function takeRunLock(lock, { pid, run, log }, fx = {}) {
  if (lock.busyFile)
    return claimBusyFile({ file: lock.busyFile, gateDir: lock.dir, pid, run, waitMinutes: lock.waitMinutes, log }, fx);
  return takeLock({ dir: lock.dir, pid, waitMinutes: lock.waitMinutes, log }, fx);
}

/** Release what `takeRunLock` took, only when `pid` holds it. */
export function releaseRunLock(lock, pid, fx = {}) {
  return lock.busyFile ? releaseBusyFile({ file: lock.busyFile, pid }, fx) : releaseLock({ dir: lock.dir, pid }, fx);
}

/** What the lock step's title and the README call the lock in use. */
export const lockName = (lock) =>
  lock.busyFile ? `the machine's busy file ${lock.busyFile} (after the gate's mac_busy and run lock)` : `the gate's run lock ${lock.dir}`;

/** Why the lock settings cannot be used: a busy file that is not an absolute path. */
export function lockProblems(lock) {
  if (lock.busyFile && !lock.busyFile.startsWith("/"))
    return [`the busy file ${lock.busyFile} (lock.busyFile, LAB_BUSY_FILE) is not an absolute path`];
  return [];
}
