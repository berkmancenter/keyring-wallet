#!/usr/bin/env node
/**
 * The agent connect lab leg, on demand (agent-connect-plan §7.12, §7.17, §8.2): ref-25's lab VTA and mediator from the
 * pinned prebuilt binaries, the lab's own Android emulator, and the leg's steps on them, under one lock: the machine's
 * busy file where one is configured, else the gate's run lock. No Farm calls, unless lab.config.json's `target` names a
 * Farm runner: then no local VTA or mediator is started, and the walk runs against that runner's VTA and community C
 * (lib/target.mjs). README.md beside this file says how to prepare a machine, pick the target, and what each step proves.
 *
 *   node e2e/lab-agent-connect/run.mjs [run]     the whole leg: checks, the lab up, the leg, the lab down
 *   node e2e/lab-agent-connect/run.mjs down      stop what an earlier run left up (LAB_KEEP=1)
 *   DRY=1 node e2e/lab-agent-connect/run.mjs     print every step, with its commands and environment; run none
 *
 * The settings are in lab.config.json; the environment overrides only LAB_HOME, LAB_VTA_BIN, LAB_MEDIATOR_SRC,
 * LAB_VTA_PUBLIC_URL, LAB_MEDIATOR_PUBLIC_URL, LAB_AVD, LAB_PLUGIN_SRC, LAB_APK, LAB_APP_ID, LAB_APP_COMMIT,
 * LAB_COMPANION_DIR, LAB_RUN_INITIALS, LAB_COMMUNITY, LAB_STACK_DIR, GATE_HOME, LAB_BUSY_FILE, LAB_FARM_RUN, LAB_KEEP
 * and DRY (lib/config.mjs). LAB_FARM_RUN never picks the target: a run on a farm target needs it set to that runner's
 * name, for that run, once the plan owner has said yes to it, and the `config` check refuses without it.
 *
 * LAB_HCP=1 runs the HCP phase instead (lib/hcp.mjs; README, "The HCP phase"): 7.27's demo script on the same emulator,
 * against its own stack (hcp/compose.yml, run by hcp/stack.mjs) and the agent's Rust CLI, with lab.config.json's `hcp`
 * pins. It also reads LAB_HCP_CLI_BIN and DOCKER_HOST, and LAB_HCP_ROOMS=1 adds the VTC that hosts the lab's rooms to
 * that stack (D5; README, "Rooms on the HCP stack"). Without LAB_HCP, nothing of the HCP phase runs or prints. A stop
 * (INT, TERM, HUP) stops the running command, runs the down steps, then releases the lock
 * (lib/sequence.mjs). Exit 0 when every step that ran passed; 1 when one failed or a check refused; 2 on a usage
 * error; 128 + the signal's number after a stop.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readSync, appendFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chatSteps } from "./lib/chat.mjs";
import { configProblems, resolveSettings } from "./lib/config.mjs";
import { emulatorProblems, farmProblems, publicUrlProblems } from "./lib/guards.mjs";
import { HCP_DRY_CONTEXT, apkPackageProblems, appIdProblems, hcpConfigProblems, hcpPinProblems, hcpPlan, resolveHcp } from "./lib/hcp.mjs";
import { pairSteps, walkSteps } from "./lib/leg.mjs";
import { effects } from "./lib/legRun.mjs";
import { lockProblems, releaseRunLock, takeRunLock } from "./lib/lock.mjs";
import { p1Problems, p1Steps } from "./lib/p1.mjs";
import { mediatorPinProblems, missingTools, vtaPinProblems } from "./lib/pins.mjs";
import { commandsOf, describeStep, dryContext, dryReport, planRun, toolsFor } from "./lib/plan.mjs";
import { createSequence } from "./lib/sequence.mjs";
import { farmRunProblems, isFarm, targetLine } from "./lib/target.mjs";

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
const hcpOn = process.env.LAB_HCP === "1";
const problems = [
  ...configProblems(config),
  ...(hcpOn ? hcpConfigProblems(config) : []),
  ...(process.env.LAB_HCP_ROOMS === "1" && !hcpOn ? ["LAB_HCP_ROOMS=1 is the HCP phase's rooms part: set LAB_HCP=1 too"] : []),
];
if (problems.length) {
  for (const p of problems) console.error(`[lab] config: ${p}`);
  process.exit(1);
}
const s = resolveSettings(config, process.env, homedir());
const h = hcpOn ? resolveHcp(config, process.env, homedir(), s.labHome) : null;

// The Android SDK's own tools, first on PATH for every check and step: `adb` from its platform-tools, as the emulator
// comes from its emulator/ (a Homebrew adb of another architecture may be on PATH and cannot run).
const sdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  (platform() === "linux" ? join(homedir(), "Android", "Sdk") : join(homedir(), "Library", "Android", "sdk"));
process.env.PATH = [join(sdk, "platform-tools"), process.env.PATH].filter(Boolean).join(delimiter);

/**
 * The leg's own steps: the pairing, the chat row (a known gap until LAB_CHAT=1 and Keyring's introduction sender), the
 * P1 hook (off until LAB_COMMUNITY is set), the walk and its run companion.
 */
const leg = [...pairSteps(s, repo), ...chatSteps(s), ...p1Steps(s, repo), ...walkSteps(s, repo)];

const plan = h ? hcpPlan(s, h, repo) : planRun(s, repo, leg);
const labDryContext = h ? { ...dryContext(s), ...HCP_DRY_CONTEXT } : dryContext(s);
/** What a run refuses before anything starts, for `steps` built against `ctx` (the guards check and DRY's print). */
const refusalsFor = (steps, ctx) =>
  h
    ? [
        ...(isFarm(s) ? ["the HCP phase runs on the local target only (lab.config.json target)"] : []),
        ...emulatorProblems(s.emulator, process.env),
        ...appIdProblems(h.appId),         ...lockProblems(s.lock),
        ...farmProblems(commandsOf(steps, ctx), s.farm),
      ]
    : [
        ...emulatorProblems(s.emulator, process.env),
        ...publicUrlProblems(s),
        ...lockProblems(s.lock),
        ...p1Problems(s.p1, homedir()),
        ...farmProblems(commandsOf(steps, ctx), s.farm),
      ];
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const runDir = join(s.labHome, "runs", stamp);

// ------------------------------------------------------------------------------------------------------------------
// DRY: print every step, run none. The pure refusals are evaluated (they run nothing) and printed as what a run would
// refuse. The print is written whole before the exit: an exit right after console.log can cut a piped print short.
if (s.dry) {
  if (h) {
    const ctx = { ...labDryContext, runDir, settings: s };
    const steps = command === "down" ? plan.down : [...plan.checks, ...plan.up, ...plan.leg, ...plan.down];
    console.log(`[lab] DRY: ${steps.length} steps; nothing is run. Lab home ${s.labHome}; run directory ${runDir}.`);
    steps.forEach((st, i) => console.log(describeStep(st, ctx, i + 1)));
    for (const r of refusalsFor(steps, ctx)) console.log(`[lab] DRY: a run would refuse: ${r}`);
    if (command === "run") {
      console.log("[lab] DRY: the down steps run even when an earlier step fails, and after a stop (INT, TERM, HUP); LAB_KEEP=1 skips them on a run that was not stopped.");
      if (s.keep) console.log("[lab] DRY: LAB_KEEP=1: a kept lab's emulator holds up the nightly gate until `run.mjs down`.");
    }
  } else {
    const text = `${dryReport(s, { command, plan, runDir, env: process.env, home: homedir() }).join("\n")}\n`;
    await new Promise((resolve) => process.stdout.write(text, resolve));
  }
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

/**
 * What a farm run leaves on the runner, for its operator to remove (README, "The target"): the phone's link key, as
 * the link wrote it, and the agent the pairing made. Null where the run did not get that far.
 */
function runnerWrites() {
  const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");
  let agentDid = null;
  try {
    agentDid = JSON.parse(read(join(runDir, "pair-result.json")) || "{}").agentDid ?? null;
  } catch {
    agentDid = null;
  }
  return {
    removedBy: `the runner ${s.target.runner}'s operator, after the run: the run removes neither`,
    phoneLinkKey: read(join(runDir, "grant", "temp-did.txt")).trim() || null,
    agentDid,
  };
}

const onPath = (t) => spawnSync("sh", ["-c", `command -v ${t}`], { stdio: "ignore" }).status === 0;
const sha256 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
/** A large file's sha256, read in chunks (the HCP CLI is a ~700 MB debug build). */
const sha256File = (p) => {
  const hash = createHash("sha256");
  const buf = Buffer.alloc(8 << 20);
  const fd = openSync(p, "r");
  try {
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) hash.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
};
const out1 = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
  return r.status === 0 ? r.stdout.trim() : "";
};
const emulatorBin = () => join(sdk, "emulator", "emulator");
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
  config: () => farmRunProblems(s),
  guards: () => refusalsFor([...plan.up, ...plan.leg, ...plan.down], { ...labDryContext, runDir, settings: s }),
  hcpGuards: () => refusalsFor([...plan.up, ...plan.leg, ...plan.down], { ...labDryContext, runDir, settings: s }),
  hcpTools: () => [
    ...missingTools(["node", "npm", "git", "docker", "cloudflared", "adb"], onPath).map((t) => `${t} is not on PATH`),
    ...(executable(emulatorBin()) ? [] : [`no Android emulator at ${emulatorBin()} (ANDROID_HOME)`]),
  ],
  hcpPins: () => {
    const dockerEnv = h.dockerHost ? { DOCKER_HOST: h.dockerHost } : {};
    return hcpPinProblems(h, {
      vtaImageId: out1("docker", ["image", "inspect", "--format", "{{.Id}}", h.vta.image], dockerEnv),
      mediatorImageId: out1("docker", ["image", "inspect", "--format", "{{.Id}}", h.mediator.image], dockerEnv),
      ...(h.rooms ? { vtcImageId: out1("docker", ["image", "inspect", "--format", "{{.Id}}", h.vtc.image], dockerEnv) } : {}),
      cliSha256: existsSync(h.cli.bin) ? sha256File(h.cli.bin) : "",
    });
  },
  hcpApk: () => {
    if (!h.apk) return ["LAB_APK is not set: the Keyring Dev build (.dev app id) to install on the emulator"];
    if (!existsSync(h.apk)) return [`no APK at LAB_APK=${h.apk}`];
    const tools = join(sdk, "build-tools");
    const versions = existsSync(tools) ? spawnSync("ls", [tools], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
    const aapt2 = versions.length ? join(tools, versions[versions.length - 1], "aapt2") : "aapt2";
    return apkPackageProblems(out1(aapt2, ["dump", "badging", h.apk]), h.appId);
  },
  tools: () => [
    ...missingTools(toolsFor(s), onPath).map((t) => `${t} is not on PATH`),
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

// ------------------------------------------------------------------------------------------------------------------
// Commands run as children with spawn, never spawnSync, so a stop is handled while one runs. Each command leads its
// own process group, so a stop reaches what it started too (a driver's Appium); the one exception is a step at the
// terminal (rooms-setup.sh), which stays in ours to read the terminal. `abortRunning` sends the running ones TERM, and
// KILL after KILL_AFTER_MS; a lock wait in progress ends at once.
const KILL_AFTER_MS = 30000;
const running = new Set();
const stopCtl = new AbortController();
const sleep = (ms) =>
  new Promise((r) => {
    if (stopCtl.signal.aborted) return r();
    const t = setTimeout(r, ms);
    stopCtl.signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
  });

/** Send `sig` to a child (its whole group when it leads one); a child already gone is fine. */
function signalChild({ p, group }, sig) {
  try {
    process.kill(group ? -p.pid : p.pid, sig);
  } catch {
    /* gone already */
  }
}

/** Follow a child until it exits, so a stop can reach it. `group`: it was spawned `detached`, leading its own group. */
function track(p, { group = false } = {}) {
  const entry = { p, group };
  running.add(entry);
  p.on("exit", () => running.delete(entry));
  return p;
}

function abortRunning() {
  stopCtl.abort();
  for (const entry of running) {
    signalChild(entry, "SIGTERM");
    setTimeout(() => {
      if (running.has(entry)) signalChild(entry, "SIGKILL");
    }, KILL_AFTER_MS).unref();
  }
}

/**
 * Run one command, its output to the log; resolve to `{ stdout, status }`, or reject with its exit and last lines. An
 * exit the command lists in `allowExit` is returned, not thrown (a driver's "waits" exit). `timeoutMin` (30) ends it.
 */
function runCmd(c) {
  const env = { ...process.env, ...(c.env ?? {}) };
  log(`$ ${c.cmd} ${c.args.join(" ")}`);
  return new Promise((resolve, reject) => {
    const p = track(spawn(c.cmd, c.args, { cwd: c.cwd ?? repo, env, stdio: ["ignore", "pipe", "pipe"], detached: true }), { group: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => {
      out += d;
      appendFileSync(logFile, d);
    });
    p.stderr.on("data", (d) => {
      err += d;
      appendFileSync(logFile, d);
    });
    let timedOut = false;
    const entry = { p, group: true };
    const timer = setTimeout(() => {
      timedOut = true;
      signalChild(entry, "SIGTERM");
      setTimeout(() => {
        if (p.exitCode === null && p.signalCode === null) signalChild(entry, "SIGKILL");
      }, KILL_AFTER_MS).unref();
    }, (c.timeoutMin ?? 30) * 60000);
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`${c.cmd}: ${e.message}`));
    });
    p.on("exit", (code, signal) => {
      clearTimeout(timer);
      // Its output may still be in the pipes; a server it left behind keeps none of them (lab scripts redirect theirs).
      const settle = () => {
        if (timedOut) return reject(new Error(`${c.cmd}: timed out after ${c.timeoutMin ?? 30} min`));
        if (stopCtl.signal.aborted && signal) return reject(new Error(`${c.cmd}: stopped (${signal})`));
        const status = code ?? 1;
        if (status !== 0 && !(c.allowExit ?? []).includes(status)) {
          const tail = `${out}${err}`.trim().split("\n").slice(-3).join(" | ");
          return reject(new Error(`${c.cmd} exited ${signal ?? status}: ${tail}`));
        }
        resolve({ stdout: out, status });
      };
      if (p.stdout.readableEnded && p.stderr.readableEnded) settle();
      else {
        const t = setTimeout(settle, 2000);
        p.on("close", () => (clearTimeout(t), settle()));
      }
    });
  });
}

const results = [];
const ctx = { runDir, settings: s };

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
      // `down` stops this lab's own emulator, so the machine's emulator is not a reason to wait there.
      const fx = { sleep, stopped: () => stopCtl.signal.aborted, ...(command === "down" ? { machine: () => ({}) } : {}) };
      await takeRunLock(s.lock, { pid: process.pid, run: `lab-agent-connect ${command} ${basename(runDir)}`, log }, fx);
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
      const r = await effects[st.effect](st, ctx, { log, runCmd, track, settings: s, repo });
      return r?.skipped ? done(`skipped: ${r.skipped}`) : done("ok");
    }
    const built = st.build(ctx);
    let last = { stdout: "", status: 0 };
    for (const c of built.cmds) last = await runCmd(c);
    const r = built.capture?.(last.stdout, ctx, last.status);
    return r?.skipped ? done(`skipped: ${r.skipped}`) : done("ok");
  } catch (err) {
    return done(`failed: ${String(err?.message ?? err).split("\n")[0]}`);
  }
}

const seq = createSequence({
  command,
  plan,
  keep: s.keep,
  runStep,
  release: () => releaseRunLock(s.lock, process.pid),
  abort: abortRunning,
  log,
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => seq.stop(sig));

log(`${command}: target ${targetLine(s.target)}; lab home ${s.labHome}; run directory ${runDir}`);
let exit = 1;
try {
  exit = await seq.run();
} finally {
  const record = {
    command,
    startedAt: stamp,
    ...(seq.state.stopping ? { stoppedBy: seq.state.stopping } : {}),
    target: s.target.kind === "farm" ? { ...s.target, versions: ctx.farmVersions ?? null, runnerWrites: runnerWrites() } : s.target,
    pins: config.pins,
    lab: { mediatorDid: ctx.mediatorDid ?? null, vtaDid: ctx.vtaDid ?? null, vtaBaseUrl: ctx.vtaBaseUrl ?? null },
    ...(h
      ? {
          hcp: {
            pins: config.hcp,
            appId: h.appId,
            apk: h.apk,
            vtaDid: ctx.hcp?.HCP_VTA_DID ?? null,
            mediatorDid: ctx.hcp?.HCP_MEDIATOR_DID ?? null,
            vtaUrl: ctx.hcp?.HCP_VTA_URL ?? null,
            demo: ctx.hcpResult ?? null,
          },
        }
      : {}),
    emulator: { avd: s.emulator.avd, serial: s.emulator.serial },
    steps: results,
  };
  writeFileSync(join(runDir, "run.json"), `${JSON.stringify(record, null, 2)}\n`);
  log(`record: ${join(runDir, "run.json")}`);
  process.exitCode = exit;
}
// A stop's KILL timers are unref'd and the signal listeners hold nothing open: leave now, with the run's exit.
process.exit(exit);
