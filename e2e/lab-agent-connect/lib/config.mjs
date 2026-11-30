/**
 * The lab leg's settings: lab.config.json (the pins and the fixed settings) with the few environment overrides a run
 * may set. Pure: the file's text, the environment and the home directory are arguments.
 *
 * @module e2e/lab-agent-connect/lib/config
 */
import { isAbsolute, join } from "node:path";

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;

/** `~/x` under `home`; a relative path under `base`; an absolute path as it is. */
export function expandPath(p, home, base) {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  if (isAbsolute(p) || !base) return p;
  return join(base, p);
}

/** Every reason `config` (parsed lab.config.json) cannot be used; empty when it can. */
export function configProblems(config) {
  const out = [];
  const pin = (name, needs) => {
    const p = config?.pins?.[name];
    if (!p) return out.push(`pins.${name} is missing`);
    for (const k of needs) if (typeof p[k] !== "string" || !p[k]) out.push(`pins.${name}.${k} is missing`);
    if (p.commit && !COMMIT.test(p.commit)) out.push(`pins.${name}.commit is not a full 40-character commit`);
    if ("sha256" in p && p.sha256 !== null && !SHA256.test(p.sha256))
      out.push(`pins.${name}.sha256 is not a sha256 (64 lowercase hex characters)`);
  };
  pin("vta", ["version", "commit", "binary", "sha256"]);
  pin("mediator", ["version", "commit", "source", "binary", "setupBinary", "sha256", "mode"]);
  if (config?.pins?.mediator?.mode && !["open", "mailbox", "deny"].includes(config.pins.mediator.mode))
    out.push("pins.mediator.mode is not one of open, mailbox, deny (lab/mediator.sh's modes)");
  for (const k of ["vta", "mediator", "redis"])
    if (!Number.isInteger(config?.ports?.[k])) out.push(`ports.${k} is not a port number`);
  const e = config?.emulator ?? {};
  if (typeof e.avd !== "string" || !/^[A-Za-z0-9._-]+$/.test(e.avd)) out.push("emulator.avd is not an AVD name");
  if (!Number.isInteger(e.port) || e.port % 2 !== 0) out.push("emulator.port is not an even console port");
  if (!Array.isArray(e.gateAvds) || !Array.isArray(e.gatePorts)) out.push("emulator.gateAvds and gatePorts are lists");
  if (typeof config?.lock?.home !== "string" || typeof config?.lock?.dir !== "string") out.push("lock.home and lock.dir are missing");
  if (!Array.isArray(config?.farm?.hosts) || !Array.isArray(config?.farm?.commands)) out.push("farm.hosts and farm.commands are lists");
  return out;
}

/**
 * The settings of one run, from the config and the environment. Only these come from the environment:
 * - LAB_HOME: where the lab keeps its binaries, state and keys (default: the config's labHome);
 * - LAB_VTA_BIN, LAB_MEDIATOR_SRC: the pinned prebuilt VTA binary, and the built mediator checkout;
 * - LAB_VTA_PUBLIC_URL, LAB_MEDIATOR_PUBLIC_URL: the https hosts a phone's release build reaches them at;
 * - LAB_AVD: another AVD of the lab's own (never a gate's: guards.mjs);
 * - GATE_HOME: where the gate's run lock lives (the gate's own variable);
 * - LAB_KEEP=1: leave the lab running at the end;
 * - DRY=1: print every step, run none.
 */
export function resolveSettings(config, env, home) {
  const labHome = expandPath(env.LAB_HOME || config.labHome, home);
  const v = config.pins.vta;
  const m = config.pins.mediator;
  const mediatorSrc = expandPath(env.LAB_MEDIATOR_SRC || m.source, home, labHome);
  return {
    dry: env.DRY === "1",
    keep: env.LAB_KEEP === "1",
    labHome,
    stateDir: join(labHome, "state"),
    vta: {
      ...v,
      bin: expandPath(env.LAB_VTA_BIN || v.binary, home, labHome),
      port: config.ports.vta,
      publicUrl: env.LAB_VTA_PUBLIC_URL || "",
    },
    mediator: {
      ...m,
      src: mediatorSrc,
      bin: join(mediatorSrc, m.binary),
      setupBin: join(mediatorSrc, m.setupBinary),
      port: config.ports.mediator,
      redisPort: config.ports.redis,
      publicUrl: env.LAB_MEDIATOR_PUBLIC_URL || "",
    },
    emulator: {
      ...config.emulator,
      avd: env.LAB_AVD || config.emulator.avd,
      serial: `emulator-${config.emulator.port}`,
      stateDir: join(labHome, "state", "emu"),
    },
    lock: {
      dir: join(expandPath(env.GATE_HOME || config.lock.home, home), config.lock.dir),
      waitMinutes: config.lock.waitMinutes ?? 120,
    },
    farm: config.farm,
  };
}
