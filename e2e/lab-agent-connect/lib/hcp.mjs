/**
 * The HCP phase (LAB_HCP=1): 7.27's demo script (lib/hcpScript.mjs) on the lab's emulator, against a VTA built with
 * hcp and the agent's Rust CLI. It replaces the base leg's lab for that run: its own stack (hcp/compose.yml, run by
 * hcp/stack.mjs) under its own compose project and ports, with the pins of lab.config.json's `hcp` block. Without
 * LAB_HCP nothing here is used and the base leg is unchanged.
 *
 * Why quick tunnels and not `adb reverse`: Keyring resolves the VTA by its did:webvh, whose host is in the DID, over
 * https, and reaches the mediator the DID document names; a Test build is a release build and refuses cleartext even
 * to localhost (README, "Public hosts"). A reversed localhost port cannot serve either. The phone is linked in the app
 * (prep-link-lab-vta.mjs), so no enrol page and no third tunnel are needed.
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
  if (!COMMIT.test(h.vta?.build?.commit ?? "")) out.push("hcp.vta.build.commit is not a full 40-character commit (how the VTA image was built)");
  if (!(h.vta?.build?.features ?? []).includes("hcp")) out.push("hcp.vta.build.features does not include hcp");
  if (!h.state) out.push("hcp.state is missing");
  for (const k of ["vta", "mediator"]) {
    if (!h[k]?.image) out.push(`hcp.${k}.image is missing`);
    if (!IMAGE_ID.test(h[k]?.imageId ?? "")) out.push(`hcp.${k}.imageId is not an image id (sha256:<64 hex>)`);
  }
  if (!SHA256.test(h.cli?.sha256 ?? "")) out.push("hcp.cli.sha256 is not a sha256 (64 lowercase hex characters)");
  if (!COMMIT.test(h.cli?.commit ?? "")) out.push("hcp.cli.commit is not a full 40-character commit");
  if (!h.cli?.binary) out.push("hcp.cli.binary is missing");
  if (!/^lab-[a-z0-9-]+$/.test(h.project ?? "")) out.push("hcp.project is not a lab compose project (lab-…)");
  for (const k of ["vta", "mediator"]) if (!Number.isInteger(h.ports?.[k])) out.push(`hcp.ports.${k} is not a port`);
  out.push(...vtcConfigProblems(h));
  out.push(...appIdProblems(h.appId));
  for (const k of ["agentName", "question", "seeded", "newMemory"]) if (typeof h[k] !== "string" || !h[k]) out.push(`hcp.${k} is missing`);
  return out;
}

/**
 * What is wrong with the `hcp.vtc` pin and port (D5, the rooms part): the VTC built from the VTA's own VTI commit, so
 * the room host and the VTA that mints the room presentations speak the same `rooms/*` versions.
 */
export function vtcConfigProblems(h) {
  const out = [];
  if (!h.vtc?.image) out.push("hcp.vtc.image is missing");
  if (!IMAGE_ID.test(h.vtc?.imageId ?? "")) out.push("hcp.vtc.imageId is not an image id (sha256:<64 hex>)");
  if (!COMMIT.test(h.vtc?.build?.commit ?? "")) out.push("hcp.vtc.build.commit is not a full 40-character commit");
  else if (h.vtc.build.commit !== h.vta?.build?.commit) out.push("hcp.vtc.build.commit is not hcp.vta.build.commit: the room host and the VTA come from one VTI commit");
  if (!SHA256.test(h.vtc?.build?.dockerfileSha256 ?? "")) out.push("hcp.vtc.build.dockerfileSha256 is not a sha256");
  if (!Number.isInteger(h.ports?.vtc)) out.push("hcp.ports.vtc is not a port");
  else if ([h.ports.vta, h.ports.mediator].includes(h.ports.vtc)) out.push("hcp.ports.vtc is the VTA's or the mediator's port");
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
 * The HCP phase's settings. From the environment: LAB_HCP (1: run it), LAB_HCP_CLI_BIN (the CLI binary; default the config's, under the lab home),
 * LAB_APK (the Keyring Dev build), LAB_APP_ID (checked as `.dev` like the config's), DOCKER_HOST (the daemon the
 * stack runs on), LAB_HCP_ROOMS (1: the stack also runs the VTC that hosts the lab's rooms, D5).
 */
export function resolveHcp(config, env, home, labHome) {
  const h = config.hcp;
  return {
    enabled: env.LAB_HCP === "1",
    rooms: env.LAB_HCP_ROOMS === "1",
    state: expandPath(h.state, home, labHome),
    vta: { ...h.vta },
    mediator: { ...h.mediator },
    vtc: { ...h.vtc },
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
 * The pins against what was measured: `{ vtaImageId, mediatorImageId, vtcImageId, cliSha256 }` (empty when absent;
 * the VTC's only with rooms on). Nothing is moved, pulled or built here: a mismatch refuses the run.
 */
export function hcpPinProblems(h, m) {
  const out = [];
  for (const [k, id] of [
    ["vta", m.vtaImageId],
    ["mediator", m.mediatorImageId],
    ...(h.rooms ? [["vtc", m.vtcImageId]] : []),
  ]) {
    if (!id) out.push(`no image ${h[k].image} on this Docker daemon${h.dockerHost ? ` (${h.dockerHost})` : ""}`);
    else if (id !== h[k].imageId) out.push(`${h[k].image} is ${id}, not the pin's ${h[k].imageId}`);
  }
  if (!m.cliSha256) out.push(`no CLI binary at ${h.cli.bin} (LAB_HCP_CLI_BIN)`);
  else if (m.cliSha256 !== h.cli.sha256) out.push(`the CLI ${h.cli.bin} has sha256 ${m.cliSha256}, not the pin's ${h.cli.sha256}`);
  return out;
}

/** The environment of every hcp/stack.mjs command: the lab's own compose project, ports, pinned images and state. */
export function hcpStackEnv(h) {
  return {
    COMPOSE_PROJECT_NAME: h.project,
    VTA_PORT: String(h.ports.vta),
    MEDIATOR_PORT: String(h.ports.mediator),
    VTA_IMAGE: h.vta.image,
    MEDIATOR_IMAGE: h.mediator.image,
    ...(h.rooms ? { LAB_HCP_ROOMS: "1", VTC_PORT: String(h.ports.vtc), VTC_IMAGE: h.vtc.image } : {}),
    LAB_HCP_STATE: h.state,
    ...(h.dockerHost ? { DOCKER_HOST: h.dockerHost } : {}),
  };
}

/** hcp.env (stack.mjs env), KEY=value per line (a value may be quoted). */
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

/** What the run needs from `hcp.env`, or why it cannot go on; with rooms on, the VTC too. */
export function demoEnvProblems(e, { rooms = false } = {}) {
  const out = [];
  if (!/^did:webvh:/.test(e.HCP_VTA_DID ?? "")) out.push("HCP_VTA_DID is not a did:webvh");
  if (!/^did:/.test(e.HCP_MEDIATOR_DID ?? "")) out.push("HCP_MEDIATOR_DID is missing");
  if (!/^https:\/\//.test(e.HCP_VTA_URL ?? "")) out.push("HCP_VTA_URL is not https");
  if (rooms && !/^did:webvh:/.test(e.HCP_VTC_DID ?? "")) out.push("HCP_VTC_DID is not a did:webvh (LAB_HCP_ROOMS=1: the stack's VTC)");
  if (rooms && !/^https:\/\//.test(e.HCP_VTC_URL ?? "")) out.push("HCP_VTC_URL is not https");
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
    ...(h.rooms ? [["vtc", h.vtc]] : []),
  ]) {
    const row = rows.find(([name]) => new RegExp(`^/?${h.project}[-_]${svc}[-_]\\d+$`).test(name));
    if (!row) out.push(`no ${svc} container in compose project ${h.project}`);
    else if (row[1] !== pin.imageId) out.push(`the ${svc} container runs ${row[1]}, not the pin's ${pin.image} (${pin.imageId})`);
  }
  return out;
}

/** The VTA context the VTC is set up in (its keys and its hand-off grant), as openvti-starter's `vtc` default. */
export const VTC_CONTEXT = "vtc";

/**
 * The one-time hand-off the VTC's setup did:key needs at the VTA (`vtc setup --from` phase 2): admin on the VTC's
 * context only, for one hour, marked as a hand-off (openvti-starter's grantHandoff, acl/grant/0.3).
 */
export function handoffEntry(subject, context, now, ttlMs = 3_600_000) {
  if (!/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(String(subject ?? ""))) throw new Error(`the VTC's setup key is not a did:key: ${String(subject).slice(0, 80)}`);
  return {
    subject,
    role: "admin",
    act: { scope: "contexts", contexts: [context] },
    keys: { scope: "all" },
    capabilities: { scope: "ceiling" },
    purposes: { scope: "any" },
    label: `${context} setup (lab rooms)`,
    expiresAt: new Date(now.getTime() + ttlMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    ext: { "org.openvtc.handoff": true },
  };
}

/** The setup did:key in the file `vtc setup --setup-key-out` wrote, or "" before it exists. */
export const setupDidFromKey = (text) => String(text ?? "").match(/did:key:z[1-9A-HJ-NP-Za-km-z]+/)?.[0] ?? "";

/**
 * The HCP rows of the P1 exit (7.17, 7.29) and what each waits on. None runs on this stack yet: each needs a VTI V1
 * task VTI main does not serve (A7 it does: see hcp-answers-on), or the lab's room setup (README, "Rooms on the HCP stack"). Recorded, never faked.
 */
export const HCP_P1_ROWS = Object.freeze([
  { row: "hcp-room-add", what: "an agent added to an open room on the HCP path (no onward sharing, D59)", waits: "the lab's open room and second member on this stack (the room setup), and C11" },
  { row: "hcp-what-it-saw", what: "\"What my agent saw\" shown", waits: "VTI V1 H1 (hcp/grants/read-own); disclosures/summary alone is P0's" },
  { row: "hcp-answers-on", what: "the \"Answers on\" directive applied by the plugin in code", waits: "a room on this stack for the plugin's room hook (B8); A7's delivery to the agent is the HCP phase's answers-on step" },
  { row: "hcp-delete-memory", what: "Delete memory withdrawing entries", waits: "VTI V1 H1 (hcp/entries/get, withdraw, revise)" },
  { row: "hcp-http-parity", what: "the same operation over HTTP parity returning the same result", waits: "VTI V1 H0/A10 (the HTTP binding)" },
]);

/** Why the P1 HCP rows are not run, as one line. */
export const HCP_P1_SKIP = `the P1 HCP rows wait on VTI V1 and the room setup: ${HCP_P1_ROWS.map((r) => `${r.row} (${r.waits})`).join("; ")}`;

/** Shown on the consent checklist as the agent's operator ([hcp.client_operator]). */
export const HCP_OPERATOR = Object.freeze({ id: "urn:keyring:lab-agent-connect:hcp:agent-operator", name: "Keyring Lab Operator (Berkman Klein)" });

/** A quick tunnel's host in cloudflared's log (`https://<name>.trycloudflare.com`; never its `api.` host); "" when none yet. */
export function tunnelHostFromLog(text) {
  for (const m of String(text ?? "").matchAll(/\b([a-z0-9][a-z0-9-]*)\.trycloudflare\.com\b/g)) if (m[1] !== "api") return m[0];
  return "";
}

/** The mediator's DID in its mediator.toml (`mediator_did = "did://did:webvh:..."`); "" when none. */
export function mediatorDidFromToml(text) {
  return /^\s*mediator_did\s*=\s*"(?:did:\/\/)?(did:(?:webvh|peer):[A-Za-z0-9._%=:-]+)"/m.exec(String(text ?? ""))?.[1] ?? "";
}

/** A did:webvh log's (`/.well-known/did.jsonl`) current DID: its last entry's `state.id`. */
export function vtaDidFromLog(text) {
  const lines = String(text ?? "").trim().split("\n");
  let did;
  try {
    did = JSON.parse(lines[lines.length - 1])?.state?.id;
  } catch {
    // below
  }
  if (typeof did !== "string" || !did.startsWith("did:")) throw new Error("the did.jsonl log names no DID (state.id)");
  return did;
}

/** `hcp/entries/create/0.1`'s payload for one person-declared memory, as the Management Client writes it (no grant). */
export function hcpSeedEntry(text, categories = ["general_preferences"]) {
  return {
    schema: "https://hcp.example/spec/entry/2.0",
    // The VTA answers the person's own pairwise subject.id and ignores this placeholder.
    subject: { id: `urn:uuid:${crypto.randomUUID()}` },
    content: { profile: "https://hcp.example/spec/profiles/general-context/2.0", value: text, language: "en" },
    classification: { categories },
    assertion: { declarationType: "person-declared" },
    record: { provenance: { source: "management-client" } },
  };
}

/** The VTA context the seed's entry lives in: the person's HCP context (Keyring's design note, "general"). */
export const SEED_CONTEXT = "general";
export const SEED_CATEGORY = "general_preferences";

/**
 * `hcp/context-sources/set/0.1`'s payload (VTA 0.98 and later): which VTA context is the person's HCP context. With no
 * context source set, every entry write is refused as a bare `permissionDenied` (NoContextSource). `prefixes: []`
 * (every key in the default category) is the setting; `mapped: true` is the fallback, the same through one
 * `preference/` prefix, for a VTA that refuses an empty prefix map.
 */
export function contextSourcesSetPayload({ mapped = false } = {}) {
  return { sources: [{ contextId: SEED_CONTEXT, prefixes: mapped ? [{ prefix: "preference/", category: SEED_CATEGORY }] : [], defaultCategory: SEED_CATEGORY }] };
}

const PLAIN_DID = /^did:[a-z0-9]+:[A-Za-z0-9._:%=-]+$/;

/** The shell script that makes `did` the VTA config's [hcp] management_client (run in the VTA's container). */
export function manageScript(did, config = "/var/lib/vta/config.toml") {
  if (!PLAIN_DID.test(did ?? "")) throw new Error(`not a DID this can write: ${did}`);
  return [
    "set -eu",
    `C=${config}`,
    `grep -q '^\\[hcp\\]$' "$C" || { echo "no [hcp] section in $C" >&2; exit 3; }`,
    `if grep -q '^management_client = ' "$C"; then sed -i 's|^management_client = .*$|management_client = "${did}"|' "$C";`,
    `else awk '{ print } /^\\[hcp\\]$/ { print "management_client = \\"${did}\\"" }' "$C" > "$C.new" && cat "$C.new" > "$C" && rm -f "$C.new"; fi`,
    `grep '^management_client = ' "$C"`,
  ].join("\n");
}

/**
 * The phone's DID from `acl/list/0.4` entries: the one unrestricted admin (role admin, act all) besides the lab admin.
 * Keyring linked with a temporary key and swapped that entry to its own DID, so exactly one is expected.
 */
export function pickPhoneAdmin(entries, labAdmin) {
  const others = (entries ?? []).filter((e) => e?.role === "admin" && e?.act?.scope === "all" && e.subject !== labAdmin);
  if (others.length === 1) return { did: others[0].subject };
  if (!others.length) return { error: "no unrestricted admin besides the lab admin: the phone has not linked" };
  return { error: `${others.length} unrestricted admins besides the lab admin (${others.map((e) => e.subject).join(", ")}): name the phone's DID` };
}

/** hcp.env, KEY=value per line, as parseDemoEnv reads it. */
export function renderHcpEnv(e) {
  for (const [k, v] of Object.entries(e)) if (/[\n"']/.test(String(v))) throw new Error(`${k} holds a quote or a newline`);
  return `# The lab's HCP stack (hcp/stack.mjs up). A quick-tunnel stack has new hosts and DIDs every run.\n${Object.entries(e)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")}\n`;
}

/** Placeholders a DRY run prints where a real run uses what the stack's `up` wrote. */
export const HCP_DRY_CONTEXT = Object.freeze({
  hcp: Object.freeze({ HCP_VTA_DID: "<the VTA's did:webvh, from hcp.env>", HCP_MEDIATOR_DID: "<the mediator's DID, from hcp.env>" }),
});

/** The HCP phase's whole run: checks, its stack and the emulator, the leg, and the teardown. */
export function hcpPlan(s, h, repo) {
  const stack = (...args) => ({ cmd: "node", args: [join(repo, "e2e", "lab-agent-connect", "hcp", "stack.mjs"), ...args], env: hcpStackEnv(h) });
  const r25 = join(repo, "tsp-reference", "ref-25-agent-pairing");
  const adb = (...args) => ({ cmd: "adb", args: ["-s", s.emulator.serial, ...args] });
  const e2e = join(repo, "e2e");
  const emuEnv = { EMU_STATE_DIR: s.emulator.stateDir };
  const base = Object.fromEntries(checkSteps(s).map((st) => [st.id, st]));
  const checks = [
    base.config,
    { id: "hcp-guards", title: `the emulator is the lab's own (${s.emulator.avd} on ${s.emulator.serial}), the app is ${h.appId} (never ${STORE_APP_ID}), and no step calls the Farm`, phase: "check", check: "hcpGuards" },
    { id: "hcp-tools", title: "node, npm, git, docker, cloudflared, adb and the Android emulator are on this machine", phase: "check", check: "hcpTools" },
    { id: "hcp-pins", title: `the images ${h.vta.image}, ${h.mediator.image}${h.rooms ? ` and ${h.vtc.image}` : ""} at their pinned ids, the CLI's sha256 the pin's`, phase: "check", check: "hcpPins" },
    { id: "hcp-apk", title: `the Keyring Dev build (LAB_APK) is ${h.appId}`, phase: "check", check: "hcpApk" },
    base.avd,
    base.lock,
  ];
  const up = [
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
      title: "the emulator unlocked with its PIN (checked) and kept awake (no ports reversed: the phone reaches the stack at its https hosts)",
      phase: "up",
      build: () => ({
        cmds: [
          adb("shell", "svc", "power", "stayon", "true"),
          adb("shell", "settings", "put", "system", "screen_off_timeout", "1800000"),
          {
            // Paced and checked: sent back to back right after boot, the PIN reached the lock screen before its bouncer
            // and the keyguard stayed up, and Appium's settings app then never started (lab run r5, r6).
            cmd: "sh",
            args: [
              "-c",
              'for i in 1 2 3 4 5; do adb -s "$1" shell input keyevent 224; sleep 1; adb -s "$1" shell wm dismiss-keyguard; sleep 2; ' +
                'adb -s "$1" shell input text "$2"; sleep 1; adb -s "$1" shell input keyevent 66; sleep 3; ' +
                'adb -s "$1" shell dumpsys window | grep -q "isKeyguardShowing=true" || exit 0; done; echo "the keyguard is still up" >&2; exit 1',
              "unlock",
              s.emulator.serial,
              s.emulator.pin,
            ],
          },
        ],
      }),
    },
    {
      id: "hcp-client-packages",
      title: "ref-25's packages, whose client the stack's admin signs in with (npm ci there, once)",
      phase: "up",
      build: () => ({ cmds: [{ cmd: "npm", args: ["ci", "--no-audit", "--no-fund"], cwd: r25 }] }),
      skipWhenExists: join(r25, "node_modules"),
    },
    {
      id: "hcp-stack-up",
      title: `the HCP stack (hcp/stack.mjs up): quick tunnels, the mediator admitting its tunnel's origin, the VTA with [hcp] (Management Client: the lab admin), the context seeded${h.rooms ? ", the VTC that hosts the rooms (its context and setup hand-off at the VTA)" : ""}; compose project ${h.project}, VTA ${h.ports.vta}, mediator ${h.ports.mediator}${h.rooms ? `, VTC ${h.ports.vtc}` : ""}`,
      phase: "up",
      build: () => ({ cmds: [{ ...stack("up"), timeoutMin: h.rooms ? 25 : 15 }, stack("env")], capture: (out, ctx) => readDemoEnv(out, ctx, { rooms: h.rooms }) }),
    },
    {
      id: "hcp-stack-images",
      title: `the stack's containers run the pinned images (${[h.vta, h.mediator, ...(h.rooms ? [h.vtc] : [])].map((p) => p.imageId.slice(7, 19)).join(", ")})`,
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
      title: `install ${h.appId}, onboard and link it to the HCP VTA by its address (prep-link-lab-vta.mjs); its key granted by stack.mjs grant (acl/grant)`,
      phase: "leg",
      effect: "hcpLinkPhone",
      cmds: [{ cmd: "node", args: [join(e2e, "prep-link-lab-vta.mjs")], cwd: e2e }, stack("grant", "<the phone's temporary DID>")],
      env: (ctx) => ({ ...env(ctx), VTA_DID: ctx.hcp?.HCP_VTA_DID, GRANT_DIR: join(ctx.runDir, "grant"), E2E_KEEP_APP: "1" }),
    },
    {
      id: "hcp-manage-phone",
      title: "make the phone the VTA's Management Client (stack.mjs manage phone: the one admin besides the lab's, from acl/list 0.4; the VTA restarts)",
      phase: "leg",
      build: () => ({ cmds: [{ ...stack("manage", "phone"), timeoutMin: 5 }] }),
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
              ...(s.emulator.promptAnswer?.mode === "pin"
                ? { DEVICE_PIN: s.emulator.pin, USE_PIN_AT: s.emulator.promptAnswer.usePinAt.join(",") }
                : {}),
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
    {
      id: "hcp-p1-rows",
      title: "the P1 HCP rows (7.17, 7.29): an agent added to a room, What my agent saw, Answers on, Delete memory, HTTP parity",
      phase: "leg",
      skip: () => HCP_P1_SKIP,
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
      title: `stop the HCP stack (stack.mjs down: project ${h.project}'s containers, volumes and tunnels only)`,
      phase: "down",
      build: () => ({ cmds: [stack("down")] }),
    },
  ];
  return { checks, up, leg, down };
}

/** The stack's `hcp.env`, as `stack.mjs env` printed it, into the run's context. */
export function readDemoEnv(out, ctx, { rooms = false } = {}) {
  const e = parseDemoEnv(out);
  const p = demoEnvProblems(e, { rooms });
  if (p.length) throw new Error(`hcp.env: ${p.join("; ")}`);
  ctx.hcp = e;
}
