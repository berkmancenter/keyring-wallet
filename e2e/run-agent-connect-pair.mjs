/**
 * Agent connect's pairing, as a person does it, on the lab leg's emulator (e2e/lab-agent-connect; plan §3.2, §7.12):
 * the real app through "Connect an agent", and the plugin's own `pair` command from Keyring's fork at the pinned
 * commit, run as a terminal would run it. The driver reads the terminal, pastes the link it prints into the phone, types
 * the number the terminal shows when the phone asks for one, approves, and touches the emulator's fingerprint at the
 * system's prompt, as the e2e gate does.
 *
 * Nothing in the product is changed or skipped: no variable, flag, switch or plugin option fills in or skips the number
 * or the biometric. Only the developer switch that shows agent connect at all is turned on, as the walk does. A
 * physical phone is refused: its biometric is a person's, so it stays an attended run.
 *
 * Needs: the lab up (e2e/lab-agent-connect/run.mjs), a Keyring Dev build (.dev app id; agent connect is in every build, off by default; the run turns its Developer switch on) installed and linked
 * to the lab VTA (prep-link-lab-vta.mjs, E2E_KEEP_APP=1), so this session keeps the install (E2E_KEEP_STATE=1).
 *
 * The agent's granter (plan D51), a declared lab deviation: the plugin accepts Keyring's introduction only from the
 * granter of its entry, which on the P0 fallback it learns only from `pair --granter-did`. The driver declares the linked
 * phone's administrator DID there: GRANTER_DID when given, else read from the lab VTA's `acl/list` as its administrator
 * (ADMIN_SEED_FILE, VTA_BASE_URL; lab-agent-connect/lib/chat.mjs) once the phone is at the scanner. With neither, or when
 * the read fails, `pair` runs without it and the result says why; the chat step then records a known gap.
 *
 * Environment: VTA_DID (the lab VTA), PAIR_BIN (the plugin's built binary), PAIR_HOME (a home of its own for the
 * plugin: its config and session store), ANDROID_UDID (the lab's emulator), FINGER (the enrolled finger, default 1),
 * AGENT_NAME (default "Lab agent"), GRANTER_DID or ADMIN_SEED_FILE and VTA_BASE_URL (the granter, above), DEVICE_PIN
 * with USE_PIN_AT ("x,y": the system prompt's Use PIN button, lib/fingerprint.mjs pinCommands) to answer the prompt
 * with the device PIN first and touch the fingerprint only if it stays up (lab.config.json emulator.promptAnswer), and
 * the harness's usual ones (APPIUM_PORT, E2E_RUN_DIR, E2E_APP_ID). PAIR_FORCE=1 runs `pair --force`, as after a reset
 * when the home still holds a finished pairing (the classroom leg's pair-force-ok): it replaces that pairing.
 *
 * Output: `LAB-PAIR <json>` on its last line and pair-result.json in the run directory, with the terminal's text in
 * pair-terminal.txt. Exit 0 paired; 3 when the pairing waits on the local lab community (the phone holds no persona,
 * and a phone gets one only by joining a community: companion 2026-11-28-al-2, finding 8); 1 on any other end.
 *
 * Usage: VTA_DID=… PAIR_BIN=… PAIR_HOME=… ANDROID_UDID=emulator-5590 E2E_KEEP_STATE=1 node run-agent-connect-pair.mjs
 */
import "./lib/cli-guard.js";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { GRANTER_DEVIATION, granterArgs, granterFromTerminal, granterSource, pluginEnv, readPhoneAdmin } from "./lab-agent-connect/lib/chat.mjs";
import { attendedOnly, authWindowIn, pinCommands, touchCommands } from "./lab-agent-connect/lib/fingerprint.mjs";
import { linkFrom, nextAfterLink, readPairOutput } from "./lab-agent-connect/lib/pairOutput.mjs";
import { printFailure, printSuccess } from "./lib/banner.js";
import { androidCaps } from "./lib/config.js";
import { byTestId, createSession, ensureAppium, existsTestId, screenshot, sleep, stopAppium, tapTestId, waitForTestId } from "./lib/driver.js";
import { unlockIfLocked } from "./lib/flows.js";
import { runPath } from "./lib/runDir.js";
import { typeExact } from "./lib/typeExact.js";

const VTA_DID = process.env.VTA_DID;
const PAIR_BIN = process.env.PAIR_BIN;
const PAIR_HOME = process.env.PAIR_HOME;
const SERIAL = process.env.ANDROID_UDID || "";
const FINGER = process.env.FINGER || "1";
const AGENT_NAME = process.env.AGENT_NAME || "Lab agent";
const DEVICE_PIN = process.env.DEVICE_PIN || "";
const USE_PIN_AT = process.env.USE_PIN_AT ? process.env.USE_PIN_AT.split(",").map(Number) : null;
const FORCE = process.env.PAIR_FORCE === "1";
const GRANTER = { given: process.env.GRANTER_DID || "", adminSeedFile: process.env.ADMIN_SEED_FILE || "", baseUrl: process.env.VTA_BASE_URL || "" };

const result = { outcome: "failed", numberAsked: null, numberTyped: null, flow: null, granterDid: null, granterSource: null, force: FORCE, notes: [] };
let terminal = "";
let pairProc;

const adb = (...args) => execFileSync("adb", ["-s", SERIAL, ...args], { encoding: "utf8", timeout: 30000 });

/** Type `text` into the field with testID `key` once it exists, and prove the field holds exactly that. */
async function typeInto(d, key, text) {
  await waitForTestId(d, key, 30000);
  return typeExact(byTestId(d, key), text);
}

/** The screen the phone is on after "Connect an agent": the form, or the view that says what is missing first. */
async function connectScreen(d) {
  for (const until = Date.now() + 120000; Date.now() < until; await sleep(1000)) {
    if (await existsTestId(d, "ConnectAgentName", 500)) return "form";
    if (await existsTestId(d, "AgentNoPersona", 500)) return "noPersona";
    if (await existsTestId(d, "AgentNoVta", 500)) return "noVta";
    if (await existsTestId(d, "AgentPersonasUnread", 500)) return "personasUnread";
    // On a VTA serving HCP, "Connect an agent" opens one scanner first and the code decides the path (AiAgentsScreen's
    // HcpLaneList, openConnectFor): a pairing link then opens "Connect an agent" with the link, whose form asks the name.
    if (await existsTestId(d, "ConnectScan", 500)) return "scan";
  }
  return "checking";
}

/** What the phone shows after the link: the number, Approve, an end, or nothing yet. */
async function afterLinkScreen(d) {
  for (const until = Date.now() + 90000; Date.now() < until; await sleep(1000)) {
    if (await existsTestId(d, "ConnectNumber", 500)) return "number";
    if (await existsTestId(d, "ConnectApprove", 500)) return "approve";
    if (await existsTestId(d, "ConnectFailure", 500)) return "failure";
  }
  return "other";
}

/**
 * The granter to declare (D51): given, or the phone's administrator DID read from the lab VTA's `acl/list`. Never
 * throws: without one, `pair` runs without `--granter-did` and the result says why (`granterWhy`).
 */
async function findGranter() {
  result.granterSource = granterSource(GRANTER);
  try {
    if (result.granterSource === "given") {
      granterArgs(GRANTER.given); // refuses a value that is not a DID
      return GRANTER.given;
    }
    if (result.granterSource === "acl-list") {
      const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
      const r = await readPhoneAdmin({ repo, baseUrl: GRANTER.baseUrl, vtaDid: VTA_DID, adminSeedFile: GRANTER.adminSeedFile });
      if (r.did) return r.did;
      result.granterWhy = r.error;
      return null;
    }
    result.granterWhy = "no GRANTER_DID, and no lab VTA administrator to read the phone's DID with (a farm target)";
  } catch (err) {
    result.granterWhy = `no granter (${result.granterSource}): ${String(err?.message ?? err).split("\n")[0]}`;
  }
  return null;
}

/**
 * Start the plugin's `pair`, as typed at a terminal; it asks for the VTA's DID again, and is answered as a person would.
 * The flags beyond `--vta-did` are the declared granter (D51), when there is one, and `--force` with PAIR_FORCE=1.
 */
function startPair(granterDid) {
  mkdirSync(PAIR_HOME, { recursive: true });
  const env = pluginEnv(PAIR_HOME);
  const p = spawn(PAIR_BIN, ["pair", ...(FORCE ? ["--force"] : []), "--vta-did", VTA_DID].concat(granterArgs(granterDid)), { env, stdio: ["pipe", "pipe", "pipe"] });
  let answered = false;
  const take = (chunk) => {
    terminal += chunk.toString();
    if (!answered && /Type your VTA's DID again to confirm/.test(terminal)) {
      answered = true;
      p.stdin.write(`${VTA_DID}\n`);
    }
  };
  p.stdout.on("data", take);
  p.stderr.on("data", take);
  // "close", not "exit": the last lines (the granter `pair` recorded) are read only once its output has ended.
  p.exited = new Promise((r) => p.on("close", (code) => r(code)));
  return p;
}

/** Wait until the terminal shows what `want` reads from it, or the plugin stops. */
async function untilTerminal(want, ms, what) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(500)) {
    const out = readPairOutput(terminal);
    if (out.refusal) throw new Error(`the plugin refused: ${out.refusal.why} (${out.refusal.line})`);
    if (want(out)) return out;
    if (pairProc.exitCode !== null) throw new Error(`the plugin exited ${pairProc.exitCode} before ${what}`);
  }
  throw new Error(`the terminal showed no ${what} in ${Math.round(ms / 1000)} s`);
}

/** Approve, and touch the fingerprint at each system prompt, as the gate does; resolve to how many touches. */
async function approveWithFingerprint(d) {
  await tapTestId(d, "ConnectApproveButton", 30000);
  let touched = 0;
  for (const until = Date.now() + 60000; Date.now() < until; await sleep(1000)) {
    const win = authWindowIn(adb("shell", "dumpsys", "window", "windows"));
    if (win) {
      await sleep(2500);
      if (DEVICE_PIN && USE_PIN_AT) {
        // The device PIN first (its gatekeeper token always matches the owner-confirm key); the finger only if it stays.
        for (const c of pinCommands(SERIAL, DEVICE_PIN, USE_PIN_AT)) {
          execFileSync("adb", c, { timeout: 30000 });
          await sleep(1500);
        }
        await sleep(2000);
        if (!authWindowIn(adb("shell", "dumpsys", "window", "windows"))) {
          touched++;
          continue;
        }
      }
      const [touch, lift] = touchCommands(SERIAL, FINGER);
      execFileSync("adb", touch, { timeout: 30000 });
      await sleep(1000);
      execFileSync("adb", lift, { timeout: 30000 });
      touched++;
      await sleep(2000);
      continue;
    }
    if (touched && !(await existsTestId(d, "ConnectApprove", 500))) break;
  }
  return touched;
}

let d;
try {
  for (const [k, v] of Object.entries({ VTA_DID, PAIR_BIN, PAIR_HOME, ANDROID_UDID: SERIAL })) if (!v) throw new Error(`driver: ${k} is required`);
  const attended = attendedOnly(SERIAL);
  if (attended) throw new Error(`driver: ${attended}`);
  if (process.env.E2E_KEEP_STATE !== "1") throw new Error("driver: E2E_KEEP_STATE=1 is required: the install is the linked one from the link step");

  await ensureAppium();
  // The install is the linked one (E2E_KEEP_STATE=1): attach to it, with no `app` capability, so no APK path is needed
  // or checked (lib/config.js's default is a debug build's path, absent on a gate Mac: the classroom leg's run 6).
  const caps = { ...androidCaps(), "appium:fullReset": false, "appium:noReset": true, "appium:enforceAppInstall": false };
  delete caps["appium:app"];
  d = await createSession("android", caps);
  await waitForTestId(d, "EnterPIN", 120000).catch(() => undefined);
  await unlockIfLocked(d);
  // Agent connect is on in every build (2026-12-02): no Developer switch to turn on.
  await waitForTestId(d, "Contacts", 300000);

  // 1. The owner starts in Keyring: "Connect an agent", a name, then Continue to the scanner (§3.2 step 1).
  await tapTestId(d, "MyAgent", 30000);
  await waitForTestId(d, "AgentList", 60000);
  await tapTestId(d, "AgentListConnect", 30000);
  const screen = await connectScreen(d);
  await screenshot(d, `pair-connect-${screen}`);
  if (screen === "noPersona") {
    result.outcome = "waits";
    result.why = "waits on the local lab community: the phone holds no persona, and a phone gets one only by joining a community (companion 2026-11-28-al-2, finding 8)";
    throw Object.assign(new Error(result.why), { waits: true });
  }
  if (screen !== "form" && screen !== "scan") throw new Error(`"Connect an agent" shows ${screen}, not the form or the scanner`);
  result.order = screen === "scan" ? "scanner, then name (HCP lane)" : "name, then scanner";
  if (screen === "form") {
    await typeInto(d, "ConnectAgentName", AGENT_NAME);
    await tapTestId(d, "ConnectAgentContinue", 30000);
    await waitForTestId(d, "ConnectScan", 60000);
  }

  // 2. The owner runs the command in their terminal; it prints the link (and, on the deviceEnrol path, the number).
  const granterDid = await findGranter();
  if (granterDid) {
    result.granterDid = granterDid;
    result.notes.push(`${GRANTER_DEVIATION}: ${granterDid} (${result.granterSource})`);
    console.log(`[pair] declaring the granter ${granterDid} (${result.granterSource}): ${GRANTER_DEVIATION}`);
  } else {
    result.notes.push(`no granter declared (${result.granterWhy}): the plugin will refuse Keyring's introduction (D51)`);
  }
  pairProc = startPair(granterDid);
  const printed = await untilTerminal((o) => o.link && o.vtaDid, 60000, "link");
  if (printed.vtaDid !== VTA_DID) throw new Error(`the terminal pairs with ${printed.vtaDid}, not the lab VTA ${VTA_DID}`);
  result.flow = printed.flow;
  result.tempDid = printed.tempDid;
  if (printed.flow === "agent-connect" && linkFrom(printed.link) !== printed.tempDid)
    throw new Error(`the link's _from ${linkFrom(printed.link)} is not the temporary DID the terminal shows ${printed.tempDid}`);

  // 3. The phone takes the link as text ("Paste the link instead"): the emulator has no camera on the terminal.
  await tapTestId(d, "ConnectScanPaste", 30000);
  await typeInto(d, "ConnectScanLink", printed.link);
  await tapTestId(d, "ConnectScanLinkContinue", 30000);
  // HCP lane: the link came first, so the name is asked now; Continue then uses the given link (no second scanner).
  if (screen === "scan") {
    await typeInto(d, "ConnectAgentName", AGENT_NAME);
    await tapTestId(d, "ConnectAgentContinue", 30000);
  }

  // 4. The number: typed from the terminal when the phone asks for it, and never otherwise.
  const after = await afterLinkScreen(d);
  await screenshot(d, `pair-after-link-${after}`);
  const next = nextAfterLink(after, readPairOutput(terminal));
  if (next.action === "stop") throw new Error(next.why);
  if (next.action === "typeNumber") {
    result.numberAsked = true;
    await typeInto(d, "ConnectNumberField", next.number);
    result.numberTyped = next.number;
    await tapTestId(d, "ConnectNumberContinue", 30000);
    await waitForTestId(d, "ConnectApprove", 90000);
  } else {
    result.numberAsked = false;
    result.notes.push(next.note);
  }

  // 5. Approve, with the emulator's fingerprint at the system's prompt.
  await screenshot(d, "pair-approve");
  result.fingerprintTouches = await approveWithFingerprint(d);
  if (result.fingerprintTouches === 0) throw new Error("Approve raised no biometric prompt to answer");

  // 6. The phone confirms; the terminal says Approved once its key is granted and swapped.
  for (const until = Date.now() + 240000; Date.now() < until; await sleep(1000)) {
    if (await existsTestId(d, "ConnectConnected", 500)) break;
    if (await existsTestId(d, "ConnectFailure", 500)) throw new Error("the phone ended the pairing after Approve");
  }
  await screenshot(d, "pair-connected");
  if (!(await existsTestId(d, "ConnectConnected", 2000))) throw new Error("the phone did not reach Connected in 4 minutes");
  const done = await untilTerminal((o) => o.approved, 300000, '"Approved"');
  result.agentDid = done.agentDid;
  result.pluginExit = await pairProc.exited;
  if (result.pluginExit !== 0) throw new Error(`the plugin exited ${result.pluginExit} after Approved`);
  if (granterDid) {
    const recorded = granterFromTerminal(terminal);
    if (recorded !== granterDid) throw new Error(`the plugin recorded the granter ${recorded ?? "(none)"}, not the declared ${granterDid}`);
  }
  result.outcome = "paired";
  printSuccess("agent-connect-pair");
} catch (err) {
  result.error = String(err?.message ?? err).split("\n")[0];
  if (d) await screenshot(d, "pair-end").catch(() => undefined);
  if (!err?.waits) {
    console.error(err);
    printFailure("agent-connect-pair", err);
  }
} finally {
  if (pairProc && pairProc.exitCode === null) pairProc.kill("SIGTERM");
  writeFileSync(runPath("pair-terminal.txt"), terminal);
  writeFileSync(runPath("pair-result.json"), `${JSON.stringify(result, null, 2)}\n`);
  if (d) await d.deleteSession().catch(() => undefined);
  stopAppium();
  console.log(`LAB-PAIR ${JSON.stringify(result)}`);
  process.exitCode = result.outcome === "paired" ? 0 : result.outcome === "waits" ? 3 : 1;
}
