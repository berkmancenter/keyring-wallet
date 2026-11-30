/**
 * The lab leg's steps, as data: what each runs, with which arguments and environment, in which order. Pure: the
 * settings, the repository root and the run's context (values earlier steps found, such as the mediator's DID) are
 * arguments, so a DRY run prints exactly what a real run would do, and the tests read the plan without running it.
 *
 * A step is `{ id, title, phase, build(ctx) }`; `build` returns `{ cmds, capture? }`:
 * - `cmds`: `{ cmd, args, env?, cwd? }` each, run in order, a non-zero exit failing the step;
 * - `capture(stdout, ctx)`: what the step's last command printed, read into the context for later steps.
 * A `check` step names a check run.mjs does in-process (a pin, a tool on PATH) instead of commands.
 *
 * Phases: `check` (refusals before anything starts), `up` (the lab and the emulator), `leg` (what runs on it; parts 2
 * to 4 add theirs), `down` (always run, in reverse, unless LAB_KEEP=1).
 *
 * @module e2e/lab-agent-connect/lib/plan
 */
import { join } from "node:path";

import { lockName } from "./lock.mjs";

/** Placeholders a DRY run prints where a real run uses what an earlier step found. */
export const DRY_CONTEXT = Object.freeze({
  mediatorDid: "<the mediator did:peer, from lab/mediator.sh status>",
  vtaDid: "<the VTA did:webvh, from lab/vta.sh status>",
  vtaBaseUrl: "<the VTA base URL, from lab/vta.sh status>",
  adminSeedFile: "<the VTA administrator seed file, from lab/vta.sh status>",
});

/** The first JSON object in `text` (lab/*.sh print their status as JSON after any other line). */
export function firstJson(text) {
  const i = String(text).indexOf("{");
  if (i < 0) throw new Error(`no JSON in: ${String(text).slice(0, 200)}`);
  return JSON.parse(String(text).slice(i));
}

/** Where ref-25's lab scripts are, from the repository root. */
export const ref25 = (repo) => join(repo, "tsp-reference", "ref-25-agent-pairing");

/** The environment every ref-25 lab script gets: the lab's own directory and ports, never ref-25's defaults. */
export function labEnv(s) {
  return {
    LAB_DIR: join(s.stateDir, "ref25"),
    LAB_VTA_PORT: String(s.vta.port),
    LAB_MEDIATOR_PORT: String(s.mediator.port),
    LAB_REDIS_PORT: String(s.mediator.redisPort),
    MEDIATOR_SRC: s.mediator.src,
  };
}

/** The steps that refuse before anything starts. Each names its check; run.mjs does it. */
export function checkSteps(s) {
  return [
    { id: "config", title: "lab.config.json is complete, and its pins are full commits and sha256s", phase: "check", check: "config" },
    { id: "guards", title: `the emulator is the lab's own (${s.emulator.avd} on ${s.emulator.serial}), and no step calls the Farm`, phase: "check", check: "guards" },
    { id: "tools", title: "node, python3, redis-server, redis-cli, curl, git, adb and the Android emulator are on this machine", phase: "check", check: "tools" },
    { id: "pin-vta", title: `the VTA binary ${s.vta.bin} is vta ${s.vta.version} at ${s.vta.commit.slice(0, 9)}: its sha256 is the pin's`, phase: "check", check: "pin-vta" },
    { id: "pin-mediator", title: `the mediator checkout ${s.mediator.src} is at ${s.mediator.commit.slice(0, 9)} (v${s.mediator.version}), built, and its binary's sha256 is the pin's`, phase: "check", check: "pin-mediator" },
    { id: "avd", title: `the AVD ${s.emulator.avd} exists (made once by hand: README, "The emulator")`, phase: "check", check: "avd" },
    { id: "lock", title: `take ${lockName(s.lock)}: one heavy run at a time`, phase: "check", check: "lock" },
  ];
}

/** The lab and the emulator, in order. */
export function upSteps(s, repo) {
  const r = ref25(repo);
  const env = labEnv(s);
  const emu = { EMU_STATE_DIR: s.emulator.stateDir };
  const adb = (...args) => ({ cmd: "adb", args: ["-s", s.emulator.serial, ...args] });
  return [
    {
      id: "ref25-packages",
      title: "ref-25's packages, which its lab scripts load (npm ci there, once)",
      phase: "up",
      build: () => ({ cmds: [{ cmd: "npm", args: ["ci", "--no-audit", "--no-fund"], cwd: r }] }),
      skipWhenExists: join(r, "node_modules"),
    },
    {
      id: "mediator-up",
      title: `ref-25's lab mediator, ${s.mediator.mode} mode, on 127.0.0.1:${s.mediator.port}${s.mediator.publicUrl ? ` and at ${s.mediator.publicUrl}` : ""}`,
      phase: "up",
      build: () => ({
        cmds: [
          {
            cmd: "sh",
            args: [join(r, "lab", "mediator.sh"), "up", s.mediator.mode],
            env: { ...env, ...(s.mediator.publicUrl ? { LAB_MEDIATOR_PUBLIC_URL: s.mediator.publicUrl } : {}) },
          },
        ],
        capture: (out, ctx) => {
          const st = firstJson(out);
          if (st.source?.commit !== s.mediator.commit)
            throw new Error(`the mediator that started is at ${st.source?.commit}, not the pin ${s.mediator.commit}`);
          if (st.binarySha256 !== s.mediator.sha256)
            throw new Error(`the mediator that started has sha256 ${st.binarySha256}, not the pin's ${s.mediator.sha256}`);
          ctx.mediatorDid = st.mediatorDid;
          ctx.mediator = st;
        },
      }),
    },
    {
      id: "vta-up",
      title: `ref-25's lab VTA, vta ${s.vta.version}, on 127.0.0.1:${s.vta.port}${s.vta.publicUrl ? ` and at ${s.vta.publicUrl}` : ""}, advertising the lab mediator`,
      phase: "up",
      build: (ctx) => ({
        cmds: [
          {
            cmd: "sh",
            args: [join(r, "lab", "vta.sh"), "up", s.vta.bin, s.vta.commit],
            env: {
              ...env,
              LAB_VTA_MEDIATOR_DID: ctx.mediatorDid,
              ...(s.vta.publicUrl ? { LAB_VTA_PUBLIC_URL: s.vta.publicUrl } : {}),
            },
          },
        ],
        capture: (out, c) => {
          const st = firstJson(out);
          if (st.binarySha256 !== s.vta.sha256)
            throw new Error(`the VTA that started has sha256 ${st.binarySha256}, not the pin's ${s.vta.sha256}`);
          if (st.source?.version && st.source.version !== s.vta.version)
            throw new Error(`the VTA that started says it is ${st.source.version}, not the pin's ${s.vta.version}`);
          c.vtaDid = st.vtaDid;
          c.vtaBaseUrl = st.baseUrl;
          c.adminSeedFile = st.adminSeedFile;
          c.vta = st;
        },
      }),
    },
    {
      id: "emulator-up",
      title: `the lab's own emulator: ${s.emulator.avd} as ${s.emulator.serial} (scripts/emu.sh, which refuses when any emulator is already running)`,
      phase: "up",
      build: () => ({
        cmds: [
          {
            cmd: "bash",
            args: [join(repo, "scripts", "emu.sh"), "start", s.emulator.avd, "--port", String(s.emulator.port), "--memory", String(s.emulator.memoryMb)],
            env: emu,
          },
        ],
      }),
    },
    {
      id: "emulator-ready",
      title: "the emulator unlocked with its PIN and kept awake; the lab's ports reversed to it (loopback mode)",
      phase: "up",
      build: () => ({
        cmds: [
          adb("shell", "svc", "power", "stayon", "true"),
          adb("shell", "settings", "put", "system", "screen_off_timeout", "1800000"),
          adb("shell", "input", "keyevent", "224"),
          adb("shell", "wm", "dismiss-keyguard"),
          adb("shell", "input", "text", s.emulator.pin),
          adb("shell", "input", "keyevent", "66"),
          adb("reverse", `tcp:${s.vta.port}`, `tcp:${s.vta.port}`),
          adb("reverse", `tcp:${s.mediator.port}`, `tcp:${s.mediator.port}`),
        ],
      }),
    },
  ];
}

/** Everything `upSteps` started, stopped in reverse. Each is run even when one before it failed. */
export function downSteps(s, repo) {
  const r = ref25(repo);
  const env = labEnv(s);
  return [
    {
      id: "emulator-down",
      title: `stop the lab's emulator ${s.emulator.serial} (only the one this lab's emu.sh state names)`,
      phase: "down",
      build: () => ({ cmds: [{ cmd: "bash", args: [join(repo, "scripts", "emu.sh"), "stop"], env: { EMU_STATE_DIR: s.emulator.stateDir } }] }),
    },
    {
      id: "vta-down",
      title: "stop the lab VTA",
      phase: "down",
      build: () => ({ cmds: [{ cmd: "sh", args: [join(r, "lab", "vta.sh"), "down"], env }] }),
    },
    {
      id: "mediator-down",
      title: "stop the lab mediator and its Redis",
      phase: "down",
      build: () => ({ cmds: [{ cmd: "sh", args: [join(r, "lab", "mediator.sh"), "down"], env }] }),
    },
  ];
}

/** The whole run: checks, the lab, the leg's own steps (`leg`, from later parts), and the teardown. */
export function planRun(s, repo, leg = []) {
  return { checks: checkSteps(s), up: upSteps(s, repo), leg, down: downSteps(s, repo) };
}

/**
 * A step's commands against `ctx`: a `build` step's, or the commands an `effect` step declares it may run, each with
 * the step's own environment (`env(ctx)`) under the command's.
 */
export function stepCommands(st, ctx) {
  if (st.build) return st.build(ctx).cmds;
  const env = st.env ? st.env(ctx) : undefined;
  return (st.cmds ?? []).map((c) => (env ? { ...c, env: { ...env, ...(c.env ?? {}) } } : c));
}

/** Every command of `steps`, built against `ctx`, flattened with its step's id: for the Farm guard and the DRY print. */
export function commandsOf(steps, ctx) {
  return steps.flatMap((st) => stepCommands(st, ctx).map((c) => ({ id: st.id, ...c })));
}

const quote = (a) => (/^[A-Za-z0-9_./:=@%+,-]+$/.test(a) ? a : `'${String(a).replace(/'/g, `'\\''`)}'`);

/** How a DRY run prints one step: its title, then each command as a shell line with its environment. */
export function describeStep(st, ctx, n) {
  const lines = [`${String(n).padStart(2, " ")}. [${st.phase}] ${st.id}: ${st.title}`];
  if (st.check) lines.push(`      check: ${st.check}`);
  if (st.effect) lines.push(`      effect: ${st.effect}${st.cmds?.length ? ", which may run:" : ""}`);
  if (st.skipWhenExists) lines.push(`      (skipped when ${st.skipWhenExists} exists)`);
  const skipped = st.skip?.(ctx);
  if (skipped) lines.push(`      skipped: ${skipped}`);
  if (st.describe) for (const l of st.describe(ctx)) lines.push(`      ${l}`);
  if (st.build || st.cmds)
    for (const c of stepCommands(st, ctx)) {
      const env = Object.entries(c.env ?? {}).map(([k, v]) => `${k}=${quote(v)}`);
      const cwd = c.cwd ? `(cd ${quote(c.cwd)} && ` : "";
      lines.push(`      $ ${cwd}${[...env, c.cmd, ...c.args].map((x, i) => (i < env.length ? x : quote(x))).join(" ")}${cwd ? ")" : ""}`);
    }
  return lines.join("\n");
}
