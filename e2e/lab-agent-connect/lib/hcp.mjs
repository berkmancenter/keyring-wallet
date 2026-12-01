/**
 * The HCP phase (LAB_HCP=1): 7.27's demo script (lib/hcpScript.mjs) on the lab's emulator, against a VTA built with
 * hcp and the agent's Rust CLI. It replaces the base leg's lab for that run: its own stack, brought up by
 * openvti-starter's hcp:demo (docs/HCP-DEMO.md) under its own compose project and ports, with the pins of
 * lab.config.json's `hcp` block. Without LAB_HCP nothing here is used and the base leg is unchanged.
 *
 * Why quick tunnels and not `adb reverse`: hcp:demo has one mode, MODE=tunnel, and the phone needs it. Keyring resolves
 * the VTA by its did:webvh, whose host is in the DID, over https, and reaches the mediator the DID document names; a
 * Test build is a release build and refuses cleartext even to localhost (README, "Public hosts"). A reversed
 * localhost port cannot serve either. The phone is linked in the app (prep-link-lab-vta.mjs), so no enrol page and no
 * third tunnel are needed.
 *
 * Pure: settings, checks and steps as data, as plan.mjs; run.mjs runs them.
 *
 * @module e2e/lab-agent-connect/lib/hcp
 */
import { join } from "node:path";

import { expandPath } from "./config.mjs";
import { driverEnv, resultLine } from "./leg.mjs";
import { checkSteps } from "./plan.mjs";

/** The Play Store app's id. The lab never installs, clears or uninstalls it; a step naming it is refused. */
export const STORE_APP_ID = "asml.bkc.harvard.wallet";

const SHA256 = /^[0-9a-f]{64}$/;
const IMAGE_ID = /^sha256:[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;

/** What is wrong with lab.config.json's `hcp` block. */
export function hcpConfigProblems(config) {
  const h = config?.hcp;
  if (!h) return ["hcp is missing"];
  const out = [];
  if (!COMMIT.test(h.starter?.commit ?? "")) out.push("hcp.starter.commit is not a full 40-character commit");
  if (!h.starter?.source) out.push("hcp.starter.source is missing");
  for (const k of ["vta", "mediator"]) {
    if (!h[k]?.image) out.push(`hcp.${k}.image is missing`);
    if (!IMAGE_ID.test(h[k]?.imageId ?? "")) out.push(`hcp.${k}.imageId is not an image id (sha256:<64 hex>)`);
  }
  if (!SHA256.test(h.cli?.sha256 ?? "")) out.push("hcp.cli.sha256 is not a sha256 (64 lowercase hex characters)");
  if (!COMMIT.test(h.cli?.commit ?? "")) out.push("hcp.cli.commit is not a full 40-character commit");
  if (!h.cli?.binary) out.push("hcp.cli.binary is missing");
  if (!/^lab-[a-z0-9-]+$/.test(h.project ?? "")) out.push("hcp.project is not a lab compose project (lab-…)");
  for (const k of ["vta", "vtc", "mediator"]) if (!Number.isInteger(h.ports?.[k])) out.push(`hcp.ports.${k} is not a port`);
  out.push(...appIdProblems(h.appId));
  for (const k of ["agentName", "question", "seeded", "newMemory"]) if (typeof h[k] !== "string" || !h[k]) out.push(`hcp.${k} is missing`);
  return out;
}

/** Why `appId` cannot be the app the lab installs: only a side-by-side `.dev` build, never the store app. */
export function appIdProblems(appId) {
  if (!appId) return ["no app id"];
  if (appId === STORE_APP_ID) return [`${appId} is the Play Store app: the lab never installs, clears or uninstalls it`];
  if (!/\.dev$/.test(appId)) return [`${appId} is not a .dev app id: the HCP phase installs only the side-by-side Keyring Dev build`];
  return [];
}

/** Why the APK cannot be installed: its package (aapt2 `dump badging`'s first line) is not the configured `.dev` id. */
export function apkPackageProblems(badging, appId) {
  const pkg = String(badging ?? "").match(/^package: name='([^']+)'/m)?.[1];
  if (!pkg) return ["the APK's package could not be read (aapt2 dump badging)"];
  if (pkg !== appId) return [`the APK is ${pkg}, not ${appId}${pkg === STORE_APP_ID ? " (the Play Store app's id: refused)" : ""}`];
  return [];
}

/**
 * The HCP phase's settings. From the environment: LAB_HCP (1: run it), LAB_HCP_STARTER (the starter checkout; default
 * the config's, under the lab home), LAB_HCP_CLI_BIN (the CLI binary; default the config's, under the lab home),
 * LAB_APK (the Keyring Dev build), LAB_APP_ID (checked as `.dev` like the config's), DOCKER_HOST (the daemon the
 * stack runs on).
 */
export function resolveHcp(config, env, home, labHome) {
  const h = config.hcp;
  return {
    enabled: env.LAB_HCP === "1",
    starter: { ...h.starter, src: expandPath(env.LAB_HCP_STARTER || h.starter.source, home, labHome) },
    vta: { ...h.vta },
    mediator: { ...h.mediator },
    cli: { ...h.cli, bin: expandPath(env.LAB_HCP_CLI_BIN || h.cli.binary, home, labHome) },
    project: h.project,
    ports: { ...h.ports },
    appId: env.LAB_APP_ID || h.appId,
    apk: env.LAB_APK || "",
    dockerHost: env.DOCKER_HOST || "",
    agentName: h.agentName,
    question: h.question,
    seeded: h.seeded,
    newMemory: h.newMemory,
  };
}

/**
 * The pins against what was measured: `{ starterCommit, vtaImageId, mediatorImageId, cliSha256 }` (empty when absent).
 * Nothing is moved, pulled or built here: a mismatch refuses the run.
 */
export function hcpPinProblems(h, m) {
  const out = [];
  if (!m.starterCommit) out.push(`no starter checkout at ${h.starter.src} (LAB_HCP_STARTER): clone ${h.starter.repository} at ${h.starter.commit}`);
  else if (m.starterCommit !== h.starter.commit) out.push(`the starter ${h.starter.src} is at ${m.starterCommit}, not the pin ${h.starter.commit}: it is never moved here`);
  for (const [k, id] of [
    ["vta", m.vtaImageId],
    ["mediator", m.mediatorImageId],
  ]) {
    if (!id) out.push(`no image ${h[k].image} on this Docker daemon${h.dockerHost ? ` (${h.dockerHost})` : ""}`);
    else if (id !== h[k].imageId) out.push(`${h[k].image} is ${id}, not the pin's ${h[k].imageId}`);
  }
  if (!m.cliSha256) out.push(`no CLI binary at ${h.cli.bin} (LAB_HCP_CLI_BIN)`);
  else if (m.cliSha256 !== h.cli.sha256) out.push(`the CLI ${h.cli.bin} has sha256 ${m.cliSha256}, not the pin's ${h.cli.sha256}`);
  return out;
}

/** The environment of every hcp:demo command: the lab's own compose project, ports and pinned images. */
export function hcpStackEnv(h) {
  return {
    COMPOSE_PROJECT_NAME: h.project,
    VTA_PORT: String(h.ports.vta),
    VTC_PORT: String(h.ports.vtc),
    MEDIATOR_PORT: String(h.ports.mediator),
    VTA_IMAGE: h.vta.image,
    MEDIATOR_IMAGE: h.mediator.image,
    ...(h.dockerHost ? { DOCKER_HOST: h.dockerHost } : {}),
  };
}

/**
 * Recreate only the mediator so it admits the phone's socket. React Native's WebSocket sends an Origin (the target's
 * own https origin), and the mediator refuses any Origin not in `[security] cors_allow_origin` (403, "Origin not
 * permitted by CORS policy"); Keyring then logs "the grant check did not finish ... socket failed to open" and the
 * link never completes (lab run 2026-11-30). The host is the tunnel's, known only after `up`, so this follows it, as
 * openvti-starter's docs/HCP-DEMO.md ("If the phone is refused") says; the same host keeps the mediator's DID. One
 * exact origin: the starter's entrypoint check does not accept a `*.suffix` wildcard at d627347.
 */
export function mediatorOriginCmd(h, mediatorUrl) {
  let host = "";
  try {
    host = new URL(String(mediatorUrl ?? "")).host;
  } catch {
    // not a URL: the placeholder below
  }
  if (!/^[a-z0-9.-]+$/i.test(host)) host = "<the mediator's tunnel host, from .hcp-demo.env HCP_MEDIATOR_URL>";
  return {
    cmd: "docker",
    args: ["compose", "--profile", "messaging", "up", "-d", "--wait", "--wait-timeout", "120", "mediator"],
    cwd: h.starter.src,
    env: { ...hcpStackEnv(h), MEDIATOR_PUBLIC_HOST: host, MEDIATOR_CORS_ALLOW_ORIGIN: `https://${host}` },
  };
}

/**
 * The phone's own DID from the VTA's log: Keyring links with a temporary did:key, then swaps that ACL entry to its
 * long-term DID (acl/swap-key), audited as `action="acl.swap" actor=<temporary> resource=<new>`. The last such line
 * from `tempDid`; "" when there is none. ANSI colour codes are ignored.
 */
export function swappedPhoneDid(logText, tempDid) {
  if (!tempDid) return "";
  let did = "";
  for (const raw of String(logText ?? "").split("\n")) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "");
    if (!line.includes('action="acl.swap"')) continue;
    const actor = line.match(/\bactor=(\S+)/)?.[1];
    const resource = line.match(/\bresource=(did:[a-z0-9]+:\S+)/)?.[1];
    if (actor === tempDid && resource) did = resource;
  }
  return did;
}

/** `.hcp-demo.env`, KEY=value per line (a value may be quoted). */
export function parseDemoEnv(text) {
  const out = {};
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** What the run needs from `.hcp-demo.env`, or why it cannot go on. */
export function demoEnvProblems(e) {
  const out = [];
  if (!/^did:webvh:/.test(e.HCP_VTA_DID ?? "")) out.push("HCP_VTA_DID is not a did:webvh");
  if (!/^did:/.test(e.HCP_MEDIATOR_DID ?? "")) out.push("HCP_MEDIATOR_DID is missing");
  if (!/^https:\/\//.test(e.HCP_VTA_URL ?? "")) out.push("HCP_VTA_URL is not https");
  return out;
}

/** `docker inspect --format '{{.Name}} {{.Image}}'` lines: the running containers' image ids, against the pins. */
export function stackImageProblems(text, h) {
  const rows = String(text ?? "")
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((r) => r.length === 2);
  const out = [];
  for (const [svc, pin] of [
    ["vta", h.vta],
    ["mediator", h.mediator],
  ]) {
    const row = rows.find(([name]) => new RegExp(`^/?${h.project}[-_]${svc}[-_]\\d+$`).test(name));
    if (!row) out.push(`no ${svc} container in compose project ${h.project}`);
    else if (row[1] !== pin.imageId) out.push(`the ${svc} container runs ${row[1]}, not the pin's ${pin.image} (${pin.imageId})`);
  }
  return out;
}

/** Placeholders a DRY run prints where a real run uses what the stack's `up` wrote. */
export const HCP_DRY_CONTEXT = Object.freeze({
  hcp: Object.freeze({ HCP_VTA_DID: "<the VTA's did:webvh, from .hcp-demo.env>", HCP_MEDIATOR_DID: "<the mediator's DID, from .hcp-demo.env>" }),
});

/** The HCP phase's whole run: checks, its stack and the emulator, the leg, and the teardown. */
export function hcpPlan(s, h, repo) {
  const npmDemo = (...args) => ({ cmd: "npm", args: ["run", "--silent", "hcp:demo", "--", ...args], cwd: h.starter.src, env: hcpStackEnv(h) });
  const adb = (...args) => ({ cmd: "adb", args: ["-s", s.emulator.serial, ...args] });
  const e2e = join(repo, "e2e");
  const emuEnv = { EMU_STATE_DIR: s.emulator.stateDir };
  const base = Object.fromEntries(checkSteps(s).map((st) => [st.id, st]));
  const checks = [
    base.config,
    { id: "hcp-guards", title: `the emulator is the lab's own (${s.emulator.avd} on ${s.emulator.serial}), the app is ${h.appId} (never ${STORE_APP_ID}), and no step calls the Farm`, phase: "check", check: "hcpGuards" },
    { id: "hcp-tools", title: "node, npm, git, docker, cloudflared, adb and the Android emulator are on this machine", phase: "check", check: "hcpTools" },
    { id: "hcp-pins", title: `the starter at ${h.starter.commit.slice(0, 9)}, the images ${h.vta.image} and ${h.mediator.image} at their pinned ids, the CLI's sha256 the pin's`, phase: "check", check: "hcpPins" },
    { id: "hcp-apk", title: `the Keyring Dev build (LAB_APK) is ${h.appId}`, phase: "check", check: "hcpApk" },
    base.avd,
    base.lock,
  ];
  const up = [
    {
      id: "hcp-starter-packages",
      title: "the starter's packages (npm ci there, once)",
      phase: "up",
      build: () => ({ cmds: [{ cmd: "npm", args: ["ci", "--no-audit", "--no-fund"], cwd: h.starter.src }] }),
      skipWhenExists: join(h.starter.src, "node_modules"),
    },
    {
      id: "hcp-stack-up",
      title: `the HCP stack: hcp:demo up (MODE=tunnel, the context seeded) as compose project ${h.project} on VTA ${h.ports.vta}, mediator ${h.ports.mediator}`,
      phase: "up",
      build: () => ({ cmds: [{ ...npmDemo("up"), timeoutMin: 25 }, npmDemo("env")], capture: (out, ctx) => readDemoEnv(out, ctx) }),
    },
    {
      id: "hcp-mediator-origin",
      title: "open the mediator's socket to the phone: recreate only the mediator, same host and DID, with MEDIATOR_CORS_ALLOW_ORIGIN=https://<its tunnel host>",
      phase: "up",
      build: (ctx) => ({ cmds: [mediatorOriginCmd(h, ctx.hcp?.HCP_MEDIATOR_URL)] }),
    },
    {
      id: "hcp-stack-images",
      title: `the stack's containers run the pinned images (${h.vta.imageId.slice(7, 19)}, ${h.mediator.imageId.slice(7, 19)})`,
      phase: "up",
      build: () => ({
        cmds: [
          {
            cmd: "sh",
            args: ["-c", `docker inspect --format '{{.Name}} {{.Image}}' $(docker ps -q --filter label=com.docker.compose.project=${h.project})`],
            env: hcpStackEnv(h),
          },
        ],
        capture: (out) => {
          const p = stackImageProblems(out, h);
          if (p.length) throw new Error(p.join("; "));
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
            env: emuEnv,
          },
        ],
      }),
    },
    {
      id: "emulator-ready",
      title: "the emulator unlocked with its PIN and kept awake (no ports reversed: the phone reaches the stack at its https hosts)",
      phase: "up",
      build: () => ({
        cmds: [
          adb("shell", "svc", "power", "stayon", "true"),
          adb("shell", "settings", "put", "system", "screen_off_timeout", "1800000"),
          adb("shell", "input", "keyevent", "224"),
          adb("shell", "wm", "dismiss-keyguard"),
          adb("shell", "input", "text", s.emulator.pin),
          adb("shell", "input", "keyevent", "66"),
        ],
      }),
    },
  ];
  const env = (ctx) => ({ ...driverEnv(s, ctx), ANDROID_APK: h.apk, E2E_APP_ID: h.appId });
  const leg = [
    {
      id: "e2e-packages",
      title: "the e2e harness's packages (npm ci in e2e/, once)",
      phase: "leg",
      build: () => ({ cmds: [{ cmd: "npm", args: ["ci", "--no-audit", "--no-fund"], cwd: e2e }] }),
      skipWhenExists: join(e2e, "node_modules"),
    },
    {
      id: "hcp-link-phone",
      title: `install ${h.appId}, onboard and link it to the HCP VTA by its address (prep-link-lab-vta.mjs); its key granted by hcp:demo grant`,
      phase: "leg",
      effect: "hcpLinkPhone",
      cmds: [{ cmd: "node", args: [join(e2e, "prep-link-lab-vta.mjs")], cwd: e2e }, npmDemo("grant", "<the phone's temporary DID>")],
      env: (ctx) => ({ ...env(ctx), VTA_DID: ctx.hcp?.HCP_VTA_DID, GRANT_DIR: join(ctx.runDir, "grant"), E2E_KEEP_APP: "1" }),
    },
    {
      id: "hcp-phone-did",
      title: "the phone's own DID: the VTA's acl.swap audit line whose actor is the phone's granted temporary key",
      phase: "leg",
      build: () => ({
        cmds: [{ cmd: "sh", args: ["-c", "docker compose logs --no-color --no-log-prefix vta 2>&1 | grep -F 'acl.swap' || true"], cwd: h.starter.src, env: hcpStackEnv(h) }],
        capture: (out, ctx) => {
          const did = swappedPhoneDid(out, ctx.hcpPhoneTempDid);
          if (!did) throw new Error(`no acl.swap from the phone's temporary key ${ctx.hcpPhoneTempDid ?? "(none recorded)"} in the VTA's log: did the link finish?`);
          ctx.hcpPhoneDid = did;
        },
      }),
    },
    {
      // Not `manage phone`: at the starter pin its ACL listing asks for acl/list/0.3 and this VTA serves only 0.4 (422
      // unsupportedVersion), so the lab names the DID itself.
      id: "hcp-manage-phone",
      title: "make the phone the VTA's Management Client (hcp:demo manage <the phone's DID>; the VTA restarts)",
      phase: "leg",
      build: (ctx) => ({ cmds: [npmDemo("manage", ctx.hcpPhoneDid ?? "<the phone's DID, from hcp-phone-did>")] }),
    },
    {
      id: "hcp-demo",
      title: "7.27's demo script: connect, approve with the number and fingerprint, query, Answers on, a new memory, revoke and its notice, What it saw, leakcheck",
      phase: "leg",
      build: (ctx) => ({
        cmds: [
          {
            cmd: "node",
            args: [join(e2e, "run-agent-connect-hcp.mjs")],
            cwd: e2e,
            timeoutMin: 20,
            env: {
              ...env(ctx),
              E2E_KEEP_STATE: "1",
              HCP_VTA_DID: ctx.hcp?.HCP_VTA_DID,
              HCP_CLI_BIN: h.cli.bin,
              HCP_CLI_HOME: join(ctx.runDir, "hcp-cli-home"),
              FINGER: String(s.emulator.fingerprint),
              AGENT_NAME: h.agentName,
              HCP_QUESTION: h.question,
              HCP_SEEDED: h.seeded,
              HCP_NEW_MEMORY: h.newMemory,
            },
          },
        ],
        capture: (out, c) => {
          c.hcpResult = resultLine("LAB-HCP", out);
          if (!c.hcpResult?.passed) throw new Error(`the demo script did not pass: ${(c.hcpResult?.results ?? []).find((r) => r.outcome !== "passed")?.outcome ?? "no result line"}`);
        },
      }),
    },
  ];
  const down = [
    {
      id: "emulator-down",
      title: `stop the lab's emulator ${s.emulator.serial} (only the one this lab's emu.sh state names)`,
      phase: "down",
      build: () => ({ cmds: [{ cmd: "bash", args: [join(repo, "scripts", "emu.sh"), "stop"], env: emuEnv }] }),
    },
    {
      id: "hcp-stack-down",
      title: `stop the HCP stack (hcp:demo down: project ${h.project}'s containers, volumes and tunnels only)`,
      phase: "down",
      build: () => ({ cmds: [npmDemo("down")] }),
    },
  ];
  return { checks, up, leg, down };
}

/** The stack's `.hcp-demo.env`, as `hcp:demo env` printed it, into the run's context. */
export function readDemoEnv(out, ctx) {
  const e = parseDemoEnv(out);
  const p = demoEnvProblems(e);
  if (p.length) throw new Error(`.hcp-demo.env: ${p.join("; ")}`);
  ctx.hcp = e;
}
