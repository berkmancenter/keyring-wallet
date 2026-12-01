/**
 * The leg's own steps, run on the lab once it is up (plan.mjs's `leg` phase), as data: the pairing (part 2), then the
 * walk and its run companion (part 3).
 *
 * A step that needs more than commands in order names an `effect` that run.mjs takes from legRun.mjs (the link step
 * grants the phone's key while its driver waits). Everything here is pure, so a DRY run prints it and the tests read
 * it: the inputs the leg needs, the drivers' environment, and how a driver's result line is read.
 *
 * @module e2e/lab-agent-connect/lib/leg
 */
import { join } from "node:path";

import { phoneReachProblems } from "./guards.mjs";

/** Why the phone's steps cannot run: no Test build to install, or no https host for the phone to reach the lab at. */
export function phoneInputProblems(s, exists) {
  const out = [];
  if (!s.app.apk) out.push("LAB_APK is not set: the Test build (KEYRING_AGENT_CONNECT_BUILD=1) to install on the emulator");
  else if (!exists(s.app.apk)) out.push(`no Test build at LAB_APK=${s.app.apk}`);
  return [...out, ...phoneReachProblems(s)];
}

/**
 * Why the plugin checkout cannot be used: at another commit than the pin, or with local changes (`changes`: what
 * `git status --porcelain` printed). A missing checkout is cloned instead.
 */
export function pluginPinProblems(pin, { exists, commit, changes = "" }) {
  if (!exists) return [];
  const out = [];
  if (commit !== pin.commit) out.push(`the plugin checkout ${pin.src} is at ${commit || "no commit"}, not the pin ${pin.commit}: it is never moved here`);
  const changed = String(changes).split("\n").filter((l) => l.trim());
  if (changed.length)
    out.push(`the plugin checkout ${pin.src} has local changes (${changed.length}, first: ${changed[0].trim()}): it is never cleaned here`);
  return out;
}

/** The environment every e2e driver gets on the lab: the lab's own emulator, Appium ports and run directory. */
export function driverEnv(s, ctx) {
  return {
    PLATFORM: "android",
    ANDROID_UDID: s.emulator.serial,
    ANDROID_SERIAL: s.emulator.serial,
    ANDROID_AVD: s.emulator.avd,
    ...(s.app.apk ? { ANDROID_APK: s.app.apk } : {}),
    ...(s.app.appId ? { E2E_APP_ID: s.app.appId } : {}),
    APPIUM_PORT: String(s.appium.port),
    ANDROID_SYSTEM_PORT: String(s.appium.systemPort),
    E2E_RUN_DIR: ctx.runDir,
    E2E_RELEASE: "1",
    OWNER_PIN: s.emulator.pin,
  };
}

/** The last `<tag> <json>` line a driver printed, parsed, or null. */
export function resultLine(tag, out) {
  const lines = String(out ?? "").split("\n").filter((l) => l.startsWith(`${tag} `));
  if (!lines.length) return null;
  return JSON.parse(lines[lines.length - 1].slice(tag.length + 1));
}

/**
 * Where the pair driver finds the agent's granter, to declare at `pair --granter-did` (plan D51; chat.mjs): LAB_GRANTER_DID
 * when set; else, on the local target, the lab VTA's administrator seed and loopback URL, to read the phone's
 * administrator DID from `acl/list`. A farm target has no seed here, so it declares one only when LAB_GRANTER_DID is set.
 */
export function granterEnv(s, ctx) {
  if (s.pairing?.granterDid) return { GRANTER_DID: s.pairing.granterDid };
  if (s.target?.kind === "farm" || !ctx.adminSeedFile || !ctx.vtaBaseUrl) return {};
  return { ADMIN_SEED_FILE: ctx.adminSeedFile, VTA_BASE_URL: ctx.vtaBaseUrl };
}

/** The pairing's steps. */
export function pairSteps(s, repo) {
  const e2e = join(repo, "e2e");
  return [
    {
      id: "phone-inputs",
      title:
        s.target?.kind === "farm"
          ? `the phone's inputs: a Test build to install (LAB_APK); the phone reaches the runner ${s.target.runner} at its own https hosts`
          : "the phone's inputs: a Test build to install (LAB_APK), and the lab at two https hosts",
      phase: "leg",
      effect: "phoneInputs",
    },
    {
      id: "e2e-packages",
      title: "the e2e harness's packages (npm ci in e2e/, once)",
      phase: "leg",
      build: () => ({ cmds: [{ cmd: "npm", args: ["ci", "--no-audit", "--no-fund"], cwd: e2e }] }),
      skipWhenExists: join(e2e, "node_modules"),
    },
    {
      id: "plugin-checkout",
      title: `the plugin from Keyring's fork at the pin: ${s.plugin.repository} at ${s.plugin.commit.slice(0, 9)} in ${s.plugin.src} (cloned when absent, never moved)`,
      phase: "leg",
      effect: "pluginCheckout",
      cmds: [
        { cmd: "git", args: ["clone", "--no-checkout", s.plugin.url, s.plugin.src] },
        { cmd: "git", args: ["-C", s.plugin.src, "checkout", "--detach", s.plugin.commit] },
      ],
    },
    {
      id: "plugin-build",
      title: "the plugin's binary, built at the pin (cargo is a no-op when it is current)",
      phase: "leg",
      build: () => ({ cmds: [{ cmd: "cargo", args: ["build", "--locked", "--bin", "vta-agent-memory"], cwd: s.plugin.src, timeoutMin: 60 }] }),
    },
    {
      id: "link-phone",
      title:
        s.target?.kind === "farm"
          ? `install, onboard and link the phone to the runner ${s.target.runner}'s VTA by its address (prep-link-lab-vta.mjs); the grant for its key by the runner's operator, by hand, under the plan owner's approval`
          : "install, onboard and link the phone to the lab VTA by its address (prep-link-lab-vta.mjs); the lab owner's grant for its key by ref-25's administrator",
      phase: "leg",
      effect: "linkPhone",
      cmds: [{ cmd: "node", args: [join(e2e, "prep-link-lab-vta.mjs")], cwd: e2e }],
      env: (ctx) => ({ ...driverEnv(s, ctx), VTA_DID: ctx.vtaDid, GRANT_DIR: join(ctx.runDir, "grant"), E2E_KEEP_APP: "1" }),
    },
    {
      id: "pair",
      title: `pair through "Connect an agent": the plugin's pair CLI at the pin, the link pasted, the number typed when asked, Approve with fingerprint ${s.emulator.fingerprint}`,
      phase: "leg",
      build: (ctx) => ({
        cmds: [
          {
            cmd: "node",
            args: [join(e2e, "run-agent-connect-pair.mjs")],
            cwd: e2e,
            env: {
              ...driverEnv(s, ctx),
              E2E_KEEP_STATE: "1",
              VTA_DID: ctx.vtaDid,
              PAIR_BIN: s.plugin.bin,
              PAIR_HOME: join(ctx.runDir, "plugin-home"),
              FINGER: String(s.emulator.fingerprint),
              AGENT_NAME: s.pairing.agentName,
              ...granterEnv(s, ctx),
            },
            allowExit: [3],
            timeoutMin: 20,
          },
        ],
        capture: (out, c, status) => {
          c.pair = resultLine("LAB-PAIR", out) ?? { outcome: "failed", error: "no LAB-PAIR line" };
          if (status === 3) return { skipped: c.pair.why ?? "waits on the local lab community" };
          return undefined;
        },
      }),
    },
  ];
}

/**
 * The walk's lab switches (run-agent-connect-walk.js, WALK_LAB=1), from what the pairing found: an agent to walk to
 * when it paired; no persona when it waited on the community; the community's states walked only once the P1 hook
 * (part 4) has set the community up in this run.
 */
export function walkEnv(s, ctx) {
  return {
    ...driverEnv(s, ctx),
    E2E_KEEP_STATE: "1",
    WALK_LAB: "1",
    WALK_PAIRED: ctx.pair?.outcome === "paired" ? "1" : "0",
    WALK_PERSONA: ctx.pair?.outcome === "waits" ? "0" : "1",
    WALK_COMMUNITY: ctx.community ? "1" : "0",
    ...(s.app.commit ? { APP_COMMIT: s.app.commit } : {}),
  };
}

/**
 * Where the run companion goes: LAB_COMPANION_DIR, else the run directory, so a run writes nothing into the checkout
 * unless asked (LAB_COMPANION_DIR=docs/plans/agent-connect-plan writes it beside the plan).
 */
export const companionDir = (s, runDir) => s.companion?.dir || runDir;

/** The walk after pairing, and the dated run companion written from it. */
export function walkSteps(s, repo) {
  const e2e = join(repo, "e2e");
  return [
    {
      id: "walk",
      title: "the walk (run-agent-connect-walk.js, WALK_LAB=1) over every state that needs no community; the others wait on it",
      phase: "leg",
      build: (ctx) => ({
        // Exit 1 is a row not reached, which the companion records; a walk that stopped is read from its JSON there.
        cmds: [{ cmd: "node", args: [join(e2e, "run-agent-connect-walk.js")], cwd: e2e, env: walkEnv(s, ctx), allowExit: [1], timeoutMin: 90 }],
      }),
    },
    {
      id: "companion",
      title: `the dated run companion in ${companionDir(s, "the run directory")}, from the walk's rows, with the review-index row to add to the plan's section 12`,
      phase: "leg",
      effect: "companion",
      describe: () => [
        "reads <run directory>/agent-connect-walk-android.json and pair-result.json; copies the screenshots beside the companion",
        `names it <date>-<initials>[-n].md (initials: LAB_RUN_INITIALS, else git's user.name); prints the section 12 row to add`,
      ],
    },
  ];
}
