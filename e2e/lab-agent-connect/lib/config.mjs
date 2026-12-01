/**
 * The lab leg's settings: lab.config.json (the pins and the fixed settings) with the few environment overrides a run
 * may set. Pure: the file's text, the environment and the home directory are arguments.
 *
 * @module e2e/lab-agent-connect/lib/config
 */
import { isAbsolute, join } from "node:path";

import { allowedFarmHosts, resolveTarget, targetProblems } from "./target.mjs";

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
  pin("plugin", ["url", "commit", "source", "binary"]);
  if (!Number.isInteger(config?.appium?.port) || !Number.isInteger(config?.appium?.systemPort))
    out.push("appium.port and appium.systemPort are port numbers");
  if (config?.pins?.mediator?.mode &&!["open", "mailbox", "deny"].includes(config.pins.mediator.mode))
    out.push("pins.mediator.mode is not one of open, mailbox, deny (lab/mediator.sh's modes)");
  for (const k of ["vta", "mediator", "redis"])
    if (!Number.isInteger(config?.ports?.[k])) out.push(`ports.${k} is not a port number`);
  const e = config?.emulator ?? {};
  if (typeof e.avd !== "string" || !/^[A-Za-z0-9._-]+$/.test(e.avd)) out.push("emulator.avd is not an AVD name");
  if (!Number.isInteger(e.port) || e.port % 2 !== 0) out.push("emulator.port is not an even console port");
  if (!Array.isArray(e.gateAvds) || !Array.isArray(e.gatePorts)) out.push("emulator.gateAvds and gatePorts are lists");
  const lock = config?.lock ?? {};
  if (typeof lock.home !== "string" || !lock.home) out.push("lock.home is missing");
  // The stale branch renames and then recursively removes the lock directory: it must be one name under the gate home,
  // never empty (the gate home itself), a path, or `.` and `..`.
  if (typeof lock.dir !== "string" || !lock.dir || lock.dir.includes("/") || lock.dir === "." || lock.dir === "..")
    out.push("lock.dir is not one directory name (no slash, not empty, not . or ..)");
  if (lock.busyFile != null && (typeof lock.busyFile !== "string" || !lock.busyFile))
    out.push("lock.busyFile is a path or null");
  if (!Array.isArray(config?.farm?.hosts) || !Array.isArray(config?.farm?.commands)) out.push("farm.hosts and farm.commands are lists");
  if (config?.farm?.runners != null && (typeof config.farm.runners !== "object" || Array.isArray(config.farm.runners)))
    out.push("farm.runners is an object of named runners");
  return [...out, ...targetProblems(config)];
}

/**
 * The settings of one run, from the config and the environment. The target (local, or a named Farm runner) comes from
 * the config only (target.mjs). Only these come from the environment:
 * - LAB_HOME: where the lab keeps its binaries, state and keys (default: the config's labHome);
 * - LAB_VTA_BIN, LAB_MEDIATOR_SRC: the pinned prebuilt VTA binary, and the built mediator checkout;
 * - LAB_VTA_PUBLIC_URL, LAB_MEDIATOR_PUBLIC_URL: the https hosts a phone's release build reaches them at;
 * - LAB_AVD: another AVD of the lab's own (never a gate's: guards.mjs);
 * - LAB_PLUGIN_SRC: the plugin checkout (default: the config's, under the lab home; cloned there at the pin if absent);
 * - LAB_APK, LAB_APP_ID, LAB_APP_COMMIT: the Test build to install, its bundle id when not the default, and its commit;
 * - LAB_COMPANION_DIR, LAB_RUN_INITIALS: where the run companion is written (default: docs/plans/agent-connect-plan/
 *   in this checkout) and whose initials name it (default: from git's user.name);
 * - LAB_COMMUNITY, LAB_STACK_DIR: the P1 hook (p1.mjs), off until LAB_COMMUNITY names the local lab community by its
 *   VTC DID; LAB_STACK_DIR is that community's stack directory;
 * - GATE_HOME: where the gate's run lock lives (the gate's own variable);
 * - LAB_BUSY_FILE: the machine's busy file, claimed instead of the gate's run lock (lock.mjs; default: the config's
 *   lock.busyFile, which is null: no machine path is in the config);
 * - LAB_FARM_RUN: on a farm target, the runner's name, set for one run once the plan owner has said yes to it; it can
 *   only refuse (target.mjs, farmRunProblems), never pick the target;
 * - LAB_GRANTER_DID: the agent's granter to declare at pair (`--granter-did`, plan D51), when the lab cannot read the
 *   phone's administrator DID itself (a farm target); a declared lab deviation (chat.mjs);
 * - LAB_CHAT=1, LAB_CHAT_WAIT_MIN: the chat step starts the plugin's serve and waits that long (default 5 min) for
 *   Keyring's introduction (chat.mjs); off, it is skipped as a known gap;
 * - LAB_KEEP=1: leave the lab running at the end;
 * - DRY=1: print every step, run none.
 */
export function resolveSettings(config, env, home) {
  const labHome = expandPath(env.LAB_HOME || config.labHome, home);
  const v = config.pins.vta;
  const m = config.pins.mediator;
  const mediatorSrc = expandPath(env.LAB_MEDIATOR_SRC || m.source, home, labHome);
  const pl = config.pins.plugin;
  const pluginSrc = expandPath(env.LAB_PLUGIN_SRC || pl.source, home, labHome);
  const target = resolveTarget(config);
  return {
    dry: env.DRY === "1",
    target,
    farmRun: env.LAB_FARM_RUN || "",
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
    plugin: { ...pl, src: pluginSrc, bin: join(pluginSrc, pl.binary) },
    app: { apk: env.LAB_APK || "", appId: env.LAB_APP_ID || "", commit: env.LAB_APP_COMMIT || "" },
    appium: { ...config.appium },
    pairing: { ...config.pairing, granterDid: env.LAB_GRANTER_DID || "" },
    chat: { on: env.LAB_CHAT === "1", waitMin: Math.min(Math.max(Number(env.LAB_CHAT_WAIT_MIN) || 5, 1), 30) },
    emulator: {
      ...config.emulator,
      avd: env.LAB_AVD || config.emulator.avd,
      serial: `emulator-${config.emulator.port}`,
      stateDir: join(labHome, "state", "emu"),
    },
    lock: {
      dir: join(expandPath(env.GATE_HOME || config.lock.home, home), config.lock.dir),
      busyFile: env.LAB_BUSY_FILE || config.lock.busyFile ? expandPath(env.LAB_BUSY_FILE || config.lock.busyFile, home) : "",
      waitMinutes: config.lock.waitMinutes ?? 120,
    },
    // On a farm target, the one runner's own hosts are allowed (guards.mjs); every other Farm host, tool and variable
    // stays refused.
    farm: { ...config.farm, allowHosts: allowedFarmHosts(target, config.farm.hosts) },
    companion: { dir: env.LAB_COMPANION_DIR ? expandPath(env.LAB_COMPANION_DIR, home) : "", initials: env.LAB_RUN_INITIALS || "" },
    p1: { community: env.LAB_COMMUNITY || "", stackDir: env.LAB_STACK_DIR ? expandPath(env.LAB_STACK_DIR, home) : "" },
  };
}
