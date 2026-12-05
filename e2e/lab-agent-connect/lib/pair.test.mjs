// The lab leg's pure parts, part 2: reading the plugin's terminal, the number rule, the fingerprint, the lab owner's
// grant for the phone, and the pairing steps. Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { configProblems, resolveSettings } from "./config.mjs";
import { attendedOnly, authWindowIn, isEmulatorSerial, pinCommands, touchCommands } from "./fingerprint.mjs";
import { adminEntry, grantProblems } from "./grant.mjs";
import { driverEnv, pairSteps, phoneInputProblems, pluginPinProblems, resultLine } from "./leg.mjs";
import { linkFrom, nextAfterLink, readPairOutput, refusalOf } from "./pairOutput.mjs";
import { DRY_CONTEXT, commandsOf, describeStep } from "./plan.mjs";
import { farmProblems } from "./guards.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const config = () => JSON.parse(readFileSync(join(here, "..", "lab.config.json"), "utf8"));
const settings = (env = {}) => resolveSettings(config(), env, "/home/t");
const ctx = { ...DRY_CONTEXT, runDir: "/lab/runs/1", vtaDid: "did:webvh:QmV:vta.lab.example" };

const TEMP = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
const LINK = `https://link.trustoverip.org/t#_from=${encodeURIComponent(TEMP)}&_id=Q1x2&_exp=1796000000&_type=/vti/flow/agent-connect/0.1`;
/** What the plugin's default `pair` prints (src/main.rs at f00e427; the same as before b787eb2db), the QR drawn as block characters. */
const PRINTED_OLD = [
  "Scan this with Keyring on your phone, or open the link there:",
  "",
  "█▀▀▀▀▀█ ▄▀ ▄ █▀▀▀▀▀█",
  "█ ███ █ ▀█▄▀ █ ███ █",
  "",
  `  ${LINK}`,
  "",
  "  vta         did:webvh:QmV:vta.lab.example",
  `  temp DID    ${TEMP}`,
  "",
  "Waiting for your approval on the phone. The link works for 300 s.",
].join("\n");
/** What the pinned `pair --d63` prints (src/main.rs and src/connect/pair_protocol/terminal.rs at f00e427) once the phone has scanned. */
const PRINTED = [
  "Scan this with Keyring on your phone, or open the link there:",
  "",
  "█▀▀▀▀▀█ ▄▀ ▄ █▀▀▀▀▀█",
  "█ ███ █ ▀█▄▀ █ ███ █",
  "",
  `  ${LINK}`,
  "",
  `  temp DID    ${TEMP}`,
  "",
  "Waiting for your phone. The code works for 300 s.",
  "A phone scanned this code. If that wasn't you, press Ctrl-C.",
  "Type this number on your phone: 004 217",
  "",
  "Waiting for your approval on the phone.",
].join("\n");

// ---- the terminal -----------------------------------------------------------------------------------------------------

test("the pinned pair --d63 output: the link, the temporary DID and the six-digit number as printed, '004 217'", () => {
  const o = readPairOutput(PRINTED);
  assert.equal(o.link, LINK);
  assert.equal(o.flow, "agent-connect");
  assert.equal(o.vtaDid, null, "the pinned pair prints no vta line");
  assert.equal(o.tempDid, TEMP);
  assert.equal(o.number, "004217", "two groups of three, read as six digits with the leading zeros");
  assert.equal(o.numberProblem, null);
  assert.equal(o.approved, false);
  assert.equal(o.refusal, null);
  assert.equal(linkFrom(o.link), TEMP);
  assert.deepEqual(nextAfterLink("number", o), { action: "typeNumber", number: "004217" });
});

test("the plugin's default pair output (and before b787eb2db): the link, the VTA, the temporary DID, and no number (the P0 fallback)", () => {
  const o = readPairOutput(PRINTED_OLD);
  assert.equal(o.link, LINK);
  assert.equal(o.vtaDid, "did:webvh:QmV:vta.lab.example");
  assert.equal(o.tempDid, TEMP);
  assert.equal(o.number, null);
  assert.equal(o.refusal, null);
});

test("Approved is read with the agent's lasting DID", () => {
  const o = readPairOutput(`${PRINTED_OLD}\n\nApproved. This agent now signs in as did:key:z6MkAgentLasting\n(the temporary DID above no longer authenticates).\n`);
  assert.equal(o.approved, true);
  assert.equal(o.agentDid, "did:key:z6MkAgentLasting");
});

test("a number the terminal shows is read with two, four or six digits; any other count is refused, never guessed", () => {
  assert.equal(readPairOutput(`${PRINTED_OLD}\nType this number on your phone: 004 217\n`).number, "004217");
  assert.equal(readPairOutput(`${PRINTED_OLD}\nnumber 123-456\n`).number, "123456");
  assert.equal(readPairOutput(`${PRINTED_OLD}\nnumber 0042171\n`).number, null);
  assert.match(readPairOutput(`${PRINTED_OLD}\nnumber 12345\n`).numberProblem, /5 digits/);
  assert.equal(readPairOutput(`${PRINTED_OLD}\n  number      42\n`).number, "42");
  assert.equal(readPairOutput(`${PRINTED_OLD}\nNumber: 4271\n`).number, "4271");
  assert.equal(readPairOutput(`${PRINTED_OLD}\nmatch number  07\n`).number, "07");
  const odd = readPairOutput(`${PRINTED_OLD}\nnumber 123\n`);
  assert.equal(odd.number, null);
  assert.match(odd.numberProblem, /3 digits/);
  assert.equal(readPairOutput("The link works for 300 s.").number, null, "a duration is not the number");
});

test("the plugin's own refusals are read in its words", () => {
  assert.equal(refusalOf("Error: this machine is set up for the VTA did:a, not did:b. A pairing ...").why, "the plugin is set up for another VTA");
  assert.equal(refusalOf("Error: a pairing is already under way for did:key:x at did:a.").why, "a pairing is already under way (the plugin's own state; never --force here)");
  assert.equal(refusalOf("Error: the two VTA DIDs you typed differ, so nothing was started.").why, "the VTA DID typed again differs");
  const second = refusalOf("Error: this machine already has a finished pairing with did:webvh:QmV:vta (the agent Lab agent (paired 2026-12-05), did:key:z6MkOld). Pairing again would give it a new key. Nothing was changed. Run `vta-agent-memory pair --force` to replace it, or `vta-agent-memory pair --name <other name>` to add a second agent.");
  assert.match(second.why, /already has a working pairing.*never --force/);
  assert.equal(refusalOf("Error: something else").why, "the plugin stopped");
  assert.equal(refusalOf(PRINTED_OLD), null);
});

// ---- the number rule: typed when asked, from the terminal only -------------------------------------------------------

test("the phone asks for the number: it is typed from the terminal", () => {
  assert.deepEqual(nextAfterLink("number", readPairOutput(`${PRINTED_OLD}\nnumber 42`)), { action: "typeNumber", number: "42" });
});

test("the phone asks for a number the terminal never showed: stop, nothing typed", () => {
  const n = nextAfterLink("number", readPairOutput(PRINTED_OLD));
  assert.equal(n.action, "stop");
  assert.match(n.why, /terminal shows none/);
  assert.equal(nextAfterLink("number", readPairOutput(`${PRINTED_OLD}\nnumber 123`)).action, "stop");
});

test("the phone goes to Approve with no number on the fallback link: recorded as the P0 fallback", () => {
  const n = nextAfterLink("approve", readPairOutput(PRINTED_OLD));
  assert.equal(n.action, "approve");
  assert.equal(n.numberAsked, false);
  assert.match(n.note, /P0 fallback/);
  assert.equal(nextAfterLink("failure", readPairOutput(PRINTED_OLD)).action, "stop");
  assert.equal(nextAfterLink("other", readPairOutput(PRINTED_OLD)).action, "stop");
});

// ---- the fingerprint ----------------------------------------------------------------------------------------------------

test("the biometric window is found in dumpsys as the gate finds it, and absent otherwise", () => {
  assert.match(authWindowIn("  Window #7 Window{1a2b u0 BiometricPrompt}:\n"), /BiometricPrompt/);
  assert.match(authWindowIn("Window{9f u0 com.android.systemui/AuthContainerView}"), /AuthContainer/);
  assert.equal(authWindowIn("Window{3 u0 asml.bkc.harvard.wallet/MainActivity}"), "");
});

test("a touch is the enrolled finger touched then lifted, on the lab's emulator only", () => {
  assert.deepEqual(touchCommands("emulator-5590", 1), [
    ["-s", "emulator-5590", "emu", "finger", "touch", "1"],
    ["-s", "emulator-5590", "emu", "finger", "remove", "1"],
  ]);
  assert.equal(isEmulatorSerial("emulator-5590"), true);
  assert.equal(attendedOnly("emulator-5590"), null);
  assert.match(attendedOnly("R5CT31ABCDE"), /attended run/);
  assert.match(attendedOnly(""), /attended run/);
});

test("a PIN answer taps the prompt's Use PIN spot, types the device PIN and presses Enter", () => {
  assert.deepEqual(pinCommands("emulator-5590", "1234", [146, 2242]), [
    ["-s", "emulator-5590", "shell", "input", "tap", "146", "2242"],
    ["-s", "emulator-5590", "shell", "input", "text", "1234"],
    ["-s", "emulator-5590", "shell", "input", "keyevent", "66"],
  ]);
});

// ---- the lab owner's grant for the phone ---------------------------------------------------------------------------

test("the phone's link grant is ref-25's K23-0 administrator entry, for a did:key, at the lab VTA's loopback URL only", () => {
  assert.deepEqual(adminEntry("did:key:z6Mkabc"), {
    subject: "did:key:z6Mkabc",
    role: "admin",
    label: "Keyring (lab leg)",
    act: { scope: "all" },
    keys: { scope: "all" },
    capabilities: { scope: "ceiling" },
    purposes: { scope: "any" },
  });
  assert.deepEqual(grantProblems("did:key:z6Mkabc", { baseUrl: "http://127.0.0.1:8171" }), []);
  assert.match(grantProblems("did:webvh:x", { baseUrl: "http://127.0.0.1:8171" })[0], /not a did:key/);
  assert.match(grantProblems("did:key:z6Mkabc", { baseUrl: "https://vta-keyring-al.ic3.dev" })[0], /loopback URL only/);
});

// ---- the pairing steps -----------------------------------------------------------------------------------------------------

test("the plugin pin is the commit scripts/openvtc/PINS.json pins for Keyring's fork", () => {
  assert.deepEqual(configProblems(config()), []);
  const pins = JSON.parse(readFileSync(join(repoRoot, "scripts", "openvtc", "PINS.json"), "utf8"));
  const fork = pins.repos["vta-agent-memory-agent-connect"];
  const pl = config().pins.plugin;
  assert.ok(pl.commit.startsWith(fork.sha), `${pl.commit} vs ${fork.sha}`);
  assert.equal(pl.url, fork.url);
  assert.equal(pl.branch, fork.branch);
});

test("the plugin checkout is cloned when absent, used at the pin, and refused (never moved) elsewhere", () => {
  const pl = settings().plugin;
  assert.deepEqual(pluginPinProblems(pl, { exists: false }), []);
  assert.deepEqual(pluginPinProblems(pl, { exists: true, commit: pl.commit }), []);
  assert.match(pluginPinProblems(pl, { exists: true, commit: "f".repeat(40) })[0], /never moved/);
  assert.deepEqual(pluginPinProblems(pl, { exists: true, commit: pl.commit, changes: "\n" }), []);
  assert.match(pluginPinProblems(pl, { exists: true, commit: pl.commit, changes: " M src/main.rs\n?? x\n" })[0], /local changes \(2, first: M src\/main\.rs\)/);
});

test("the phone's inputs: a Test build that exists, and both https hosts", () => {
  const s = settings({});
  const p = phoneInputProblems(s, () => true);
  assert.equal(p.length, 3);
  assert.match(p[0], /LAB_APK is not set/);
  const ok = settings({ LAB_APK: "/b/app.apk", LAB_VTA_PUBLIC_URL: "https://v.example", LAB_MEDIATOR_PUBLIC_URL: "https://m.example" });
  assert.deepEqual(phoneInputProblems(ok, () => true), []);
  assert.match(phoneInputProblems(ok, () => false)[0], /no Test build at/);
});

test("the drivers run on the lab's emulator, Appium ports and run directory", () => {
  const e = driverEnv(settings({ LAB_APK: "/b/app.apk", LAB_APP_ID: "asml.bkc.harvard.wallet.test" }), ctx);
  assert.equal(e.ANDROID_UDID, "emulator-5590");
  assert.equal(e.ANDROID_SERIAL, "emulator-5590");
  assert.equal(e.ANDROID_AVD, "AgentConnect_Lab_API_33");
  assert.equal(e.APPIUM_PORT, "4790");
  assert.equal(e.ANDROID_SYSTEM_PORT, "8290");
  assert.equal(e.E2E_RUN_DIR, "/lab/runs/1");
  assert.equal(e.ANDROID_APK, "/b/app.apk");
  assert.equal(e.E2E_APP_ID, "asml.bkc.harvard.wallet.test");
});

test("the pairing steps, in order, and the pair step keeps the linked install", () => {
  const steps = pairSteps(settings(), "/repo");
  assert.deepEqual(steps.map((x) => x.id), ["phone-inputs", "e2e-packages", "plugin-checkout", "plugin-build", "link-phone", "pair"]);
  const [pair] = steps.find((x) => x.id === "pair").build(ctx).cmds;
  assert.deepEqual(pair.args, ["/repo/e2e/run-agent-connect-pair.mjs"]);
  assert.equal(pair.env.E2E_KEEP_STATE, "1");
  assert.equal(pair.env.VTA_DID, ctx.vtaDid);
  assert.equal(pair.env.PAIR_BIN, "/home/t/.keyring-fleet/lab-agent-connect/plugin-src/target/debug/vta-agent-memory");
  assert.equal(pair.env.PAIR_HOME, "/lab/runs/1/plugin-home");
  assert.deepEqual(pair.allowExit, [3]);
  const link = commandsOf([steps.find((x) => x.id === "link-phone")], ctx)[0];
  assert.equal(link.env.GRANT_DIR, "/lab/runs/1/grant");
  assert.equal(link.env.E2E_KEEP_APP, "1");
  const build = steps.find((x) => x.id === "plugin-build").build(ctx).cmds[0];
  assert.deepEqual(build.args, ["build", "--locked", "--bin", "vta-agent-memory"]);
});

test("the pair step's result: paired is ok, exit 3 is skipped with its reason, and the line is kept", () => {
  const b = pairSteps(settings(), "/repo").find((x) => x.id === "pair").build(ctx);
  const c = {};
  assert.equal(b.capture('noise\nLAB-PAIR {"outcome":"paired","numberAsked":false}\n', c, 0), undefined);
  assert.equal(c.pair.outcome, "paired");
  const w = b.capture('LAB-PAIR {"outcome":"waits","why":"waits on the local lab community: no persona"}', c, 3);
  assert.deepEqual(w, { skipped: "waits on the local lab community: no persona" });
  assert.equal(resultLine("LAB-PAIR", "nothing"), null);
});

test("the hard line: nothing in the leg fills in or skips the number or the biometric", () => {
  const s = settings({ LAB_APK: "/b/app.apk", LAB_VTA_PUBLIC_URL: "https://v.example", LAB_MEDIATOR_PUBLIC_URL: "https://m.example" });
  const cmds = commandsOf(pairSteps(s, "/repo"), ctx);
  for (const c of cmds) {
    for (const k of Object.keys(c.env ?? {}))
      assert.doesNotMatch(k, /NUMBER|MATCH|BIOMETRIC|SKIP|PREFILL|UV_|BYPASS/i, `${c.id}: ${k}`);
    for (const a of c.args) assert.doesNotMatch(a, /--(number|match|skip|no-biometric|yes)\b/i, `${c.id}: ${a}`);
  }
  // The driver runs the plugin's own `pair` with the one flag its help asks for when no config exists, and no other.
  const driver = readFileSync(join(repoRoot, "e2e", "run-agent-connect-pair.mjs"), "utf8");
  assert.match(driver, /spawn\(PAIR_BIN, \["pair", "--vta-did", VTA_DID\]/);
  assert.doesNotMatch(driver, /--force|--lifetime/);
  // The number is typed only from what the terminal printed (nextAfterLink), and only into the number field.
  assert.match(driver, /typeInto\(d, "ConnectNumberField", next\.number\)/);
});

test("the pairing steps name no Farm host, tool or variable, and a DRY print shows the effect's commands", () => {
  const s = settings({ LAB_APK: "/b/app.apk", LAB_VTA_PUBLIC_URL: "https://v.example", LAB_MEDIATOR_PUBLIC_URL: "https://m.example" });
  const steps = pairSteps(s, "/repo");
  assert.deepEqual(farmProblems(commandsOf(steps, ctx), s.farm), []);
  const text = describeStep(steps.find((x) => x.id === "plugin-checkout"), ctx, 1);
  assert.match(text, /effect: pluginCheckout, which may run:/);
  assert.match(text, /git clone --no-checkout https:\/\/github.com\/albertoleon7794\/vta-agent-memory.git/);
});
