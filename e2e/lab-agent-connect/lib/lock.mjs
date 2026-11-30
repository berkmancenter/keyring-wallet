/**
 * One heavy run at a time: the lab leg takes the e2e gate's own run lock (e2e/gate/gate.sh, `run_lock`), so a lab run
 * and a gate never run at once on one machine, whichever started first.
 *
 * The protocol is the gate's, so each reads the other's lock correctly: the lock is a directory holding the owner's pid
 * in `pid`; it is taken by `mkdir`, which only one taker wins; a lock whose pid is gone is stale and is taken over by an
 * atomic rename, so two waiters cannot both remove it; a lock with no pid yet is live for its first minute.
 *
 * `lockState` is the pure decision; `takeLock` and `releaseLock` do it, through injected effects so tests need no
 * filesystem.
 *
 * @module e2e/lab-agent-connect/lib/lock
 */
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
