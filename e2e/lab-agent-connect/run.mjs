#!/usr/bin/env node
/**
 * The agent connect lab leg, on demand (agent-connect-plan §7.12, §7.17, §8.2): ref-25's lab VTA and mediator from the
 * pinned prebuilt binaries, the lab's own Android emulator, and the leg's steps on them, under the gate's run lock.
 * No Farm calls. README.md beside this file says how to prepare a machine and what each step proves.
 *
 *   node e2e/lab-agent-connect/run.mjs [run]     the whole leg: checks, the lab up, the leg, the lab down
 *   node e2e/lab-agent-connect/run.mjs down      stop what an earlier run left up (LAB_KEEP=1)
 *   DRY=1 node e2e/lab-agent-connect/run.mjs     print every step, with its commands and environment; run none
 *
 * The settings are in lab.config.json; the environment overrides only LAB_HOME, LAB_VTA_BIN, LAB_MEDIATOR_SRC,
 * LAB_VTA_PUBLIC_URL, LAB_MEDIATOR_PUBLIC_URL, LAB_AVD, LAB_PLUGIN_SRC, LAB_APK, LAB_APP_ID, LAB_APP_COMMIT,
 * LAB_COMPANION_DIR, LAB_RUN_INITIALS, LAB_COMMUNITY, LAB_STACK_DIR, GATE_HOME, LAB_KEEP and DRY (lib/config.mjs).
 * Exit 0 when every step that ran passed; 1 when one failed or a check refused; 2 on a usage error.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { configProblems, resolveSettings } from "./lib/config.mjs";
import { emulatorProblems, farmProblems, publicUrlProblems } from "./lib/guards.mjs";
import { pairSteps, walkSteps } from "./lib/leg.mjs";
import { effects } from "./lib/legRun.mjs";
import { releaseLock, takeLock } from "./lib/lock.mjs";
import { p1Problems, p1Steps } from "./lib/p1.mjs";
import { mediatorPinProblems, missingTools, vtaPinProblems } from "./lib/pins.mjs";
import { DRY_CONTEXT, commandsOf, describeStep, planRun } from "./lib/plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");

const USAGE = readFileSync(fileURLToPath(import.meta.url), "utf8").match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, "");
const args = process.argv.slice(2);
if (args.some((a) => a === "--help" || a === "-h")) {
  process.stdout.write(USAGE);
  process.exit(0);
}
const command = args[0] ?? "run";
if (!["run", "down"].includes(command) || args.length > 1) {
  process.stderr.write(`usage: node e2e/lab-agent-connect/run.mjs [run|down]   (DRY=1 to print the steps)\n`);
  process.exit(2);
}

const config = JSON.parse(readFileSync(join(here, "lab.config.json"), "utf8"));
const problems = configProblems(config);
if (problems.length) {
  for (const p of problems) console.error(`[lab] config: ${p}`);
  process.exit(1);
}
const s = resolveSettings(config, process.env, homedir());

/** The leg's own steps: the pairing, the P1 hook (off until LAB_COMMUNITY is set), the walk and its run companion. */
const leg = [...pairSteps(s, repo), ...p1Steps(s, repo), ...walkSteps(s, repo)];

const plan = planRun(s, repo, leg);
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const runDir = join(s.labHome, "runs", stamp);

// ------------------------------------------------------------------------------------------------------------------
// DRY: print every step, run none. The pure refusals are evaluated (they run nothing) and printed as what a run would
// refuse.
if (s.dry) {
  const ctx = { ...DRY_CONTEXT, runDir, settings: s };
  const steps = command === "down" ? plan.down : [...plan.checks, ...plan.up, ...plan.leg, ...plan.down];
  console.log(`[lab] DRY: ${steps.length} steps; nothing is run. Lab home ${s.labHome}; run directory ${runDir}.`);
  steps.forEach((st, i) => console.log(describeStep(st, ctx, i + 1)));
  const refusals = [
    ...emulatorProblems(s.emulator, process.env),
    ...publicUrlProblems(s),
    ...p1Problems(s.p1, homedir()),
    ...farmProblems(commandsOf(steps, ctx), s.farm),
  ];
  for (const r of refusals) console.log(`[lab] DRY: a run would refuse: ${r}`);
  if (!s.keep && command === "run") console.log("[lab] DRY: the down steps run even when an earlier step fails (LAB_KEEP=1 skips them).");
  process.exit(0);
}

// ------------------------------------------------------------------------------------------------------------------
mkdirSync(runDir, { recursive: true });
const logFile = join(runDir, "lab.log");
const log = (line) => {
  const l = `[lab] ${new Date().toISOString().slice(11, 19)}Z ${line}`;
  console.log(l);
  appendFileSync(logFile, `${l}\n`);
};

const onPath = (t) => spawnSync("sh", ["-c", `command -v ${t}`], { stdio: "ignore" }).status === 0;
const sha256 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const emulatorBin = () => {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (platform() === "linux" ? join(homedir(), "Android", "Sdk") : join(homedir(), "Library", "Android", "sdk"));
  return join(sdk, "emulator", "emulator");
};
const executable = (p) => {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The in-process checks the `check` steps name. Each returns its problems. */
const checks = {
  config: () => [],
  guards: () => [
    ...emulatorProblems(s.emulator, process.env),
    ...publicUrlProblems(s),
    ...p1Problems(s.p1, homedir()),
    ...farmProblems(commandsOf([...plan.up, ...plan.leg, ...plan.down], { ...DRY_CONTEXT, runDir, settings: s }), s.farm),
  ],
  tools: () => [
    ...missingTools(["node", "python3", "redis-server", "redis-cli", "curl", "git", "adb", "npm"], onPath).map((t) => `${t} is not on PATH`),
    ...(executable(emulatorBin()) ? [] : [`no Android emulator at ${emulatorBin()} (ANDROID_HOME)`]),
  ],
  "pin-vta": () =>
    vtaPinProblems(s.vta, {
      path: s.vta.bin,
      exists: existsSync(s.vta.bin),
      executable: existsSync(s.vta.bin) && executable(s.vta.bin),
      sha256: existsSync(s.vta.bin) ? sha256(s.vta.bin) : "",
    }),
  "pin-mediator": () => {
    const m = s.mediator;
    const head = spawnSync("git", ["-C", m.src, "rev-parse", "HEAD"], { encoding: "utf8" });
    return mediatorPinProblems(m, {
      src: m.src,
      exists: existsSync(m.src),
      commit: head.status === 0 ? head.stdout.trim() : "",
      binExists: existsSync(m.bin),
      sha256: existsSync(m.bin) ? sha256(m.bin) : "",
      setupExists: existsSync(m.setupBin),
    });
  },
  avd: () => {
    const r = spawnSync(emulatorBin(), ["-list-avds"], { encoding: "utf8" });
    const avds = (r.stdout ?? "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    return avds.includes(s.emulator.avd) ? [] : [`no AVD named ${s.emulator.avd} (this machine has: ${avds.join(", ") || "none"}); make it once (README, "The emulator")`];
  },
};

let lockHeld = false;
const results = [];
const ctx = { runDir, settings: s };

/**
 * Run one command, its output to the log; resolve to `{ stdout, status }`, or throw with its exit and last lines. An
 * exit the command lists in `allowExit` is returned, not thrown (a driver's "waits" exit).
 */
function runCmd(c) {
  const env = { ...process.env, ...(c.env ?? {}) };
  log(`$ ${c.cmd} ${c.args.join(" ")}`);
  const r = spawnSync(c.cmd, c.args, { cwd: c.cwd ?? repo, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: (c.timeoutMin ?? 30) * 60000 });
  if (r.stdout) appendFileSync(logFile, r.stdout);
  if (r.stderr) appendFileSync(logFile, r.stderr);
  if (r.error) throw new Error(`${c.cmd}: ${r.error.message}`);
  if (r.status !== 0 && !(c.allowExit ?? []).includes(r.status)) {
    const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-3).join(" | ");
    throw new Error(`${c.cmd} exited ${r.status}: ${tail}`);
  }
  return { stdout: r.stdout ?? "", status: r.status };
}

/** Run one step; record `ok`, `skipped: <why>` or `failed: <why>`. */
async function runStep(st) {
  const t0 = Date.now();
  const done = (outcome, extra = {}) => {
    results.push({ id: st.id, phase: st.phase, title: st.title, outcome, seconds: Math.round((Date.now() - t0) / 1000), ...extra });
    log(`${st.id}: ${outcome}`);
    return outcome;
  };
  try {
    if (st.check === "lock") {
      await takeLock({ dir: s.lock.dir, pid: process.pid, waitMinutes: s.lock.waitMinutes, log });
      lockHeld = true;
      return done("ok");
    }
    if (st.check) {
      const p = checks[st.check]();
      return p.length ? done(`failed: ${p.join("; ")}`) : done("ok");
    }
    const why = st.skip?.(ctx);
    if (why) return done(`skipped: ${why}`);
    if (st.skipWhenExists && existsSync(st.skipWhenExists)) return done(`skipped: ${st.skipWhenExists} exists`);
    const farm = farmProblems(commandsOf([st], ctx), s.farm);
    if (farm.length) return done(`failed: ${farm.join("; ")}`);
    if (st.effect) {
      const r = await effects[st.effect](st, ctx, { log, runCmd, settings: s, repo });
      return r?.skipped ? done(`skipped: ${r.skipped}`) : done("ok");
    }
    const built = st.build(ctx);
    let last = { stdout: "", status: 0 };
    for (const c of built.cmds) last = runCmd(c);
    const r = built.capture?.(last.stdout, ctx, last.status);
    return r?.skipped ? done(`skipped: ${r.skipped}`) : done("ok");
  } catch (err) {
    return done(`failed: ${String(err?.message ?? err).split("\n")[0]}`);
  }
}

const failed = (o) => o.startsWith("failed");
let exit = 0;
try {
  log(`${command}: lab home ${s.labHome}; run directory ${runDir}`);
  if (command === "down") {
    await runStep(plan.checks.find((c) => c.check === "lock"));
    if (lockHeld) for (const st of plan.down) await runStep(st);
  } else {
    let ok = true;
    for (const st of plan.checks) if (ok && failed(await runStep(st))) ok = false;
    // Nothing was started before every check passed, so a refusal leaves nothing to stop.
    const started = ok;
    for (const st of plan.up) if (ok && failed(await runStep(st))) ok = false;
    for (const st of plan.leg) if (ok && failed(await runStep(st))) ok = false;
    if (!ok) exit = 1;
    if (started && !s.keep) for (const st of plan.down) await runStep(st);
    else if (started) log("LAB_KEEP=1: the lab and the emulator are left up; `run.mjs down` stops them");
  }
} finally {
  if (lockHeld && releaseLock({ dir: s.lock.dir, pid: process.pid })) log("run lock released");
  if (results.some((r) => failed(r.outcome))) exit = 1;
  const record = {
    command,
    startedAt: stamp,
    pins: config.pins,
    lab: { mediatorDid: ctx.mediatorDid ?? null, vtaDid: ctx.vtaDid ?? null, vtaBaseUrl: ctx.vtaBaseUrl ?? null },
    emulator: { avd: s.emulator.avd, serial: s.emulator.serial },
    steps: results,
  };
  writeFileSync(join(runDir, "run.json"), `${JSON.stringify(record, null, 2)}\n`);
  log(`record: ${join(runDir, "run.json")}`);
  process.exitCode = exit;
}
