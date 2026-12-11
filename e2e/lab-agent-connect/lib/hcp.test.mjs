// The HCP phase's pure parts: its config and guards, its plan, the CLI's output, the leak check, and the demo script's
// steps and assertions with a fake driver and CLI. Run: node --test e2e/lab-agent-connect/lib/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { IOS_TODO, createIosHcpDriver } from "../drivers/hcpIos.mjs";
import { resolveSettings } from "./config.mjs";
import {
  HCP_P1_ROWS,
  HCP_P1_SKIP,
  STORE_APP_ID,
  VTC_CONTEXT,
  apkPackageProblems,
  appIdProblems,
  demoEnvProblems,
  handoffEntry,
  hcpConfigProblems,
  hcpPinProblems,
  hcpPlan,
  hcpStackEnv,
  SEED_CONTEXT,
  contextSourcesSetPayload,
  hcpSeedEntry,
  manageScript,
  mediatorDidFromToml,
  parseDemoEnv,
  pickPhoneAdmin,
  renderHcpEnv,
  tunnelHostFromLog,
  vtaDidFromLog,
  readDemoEnv,
  resolveHcp,
  setupDidFromKey,
  stackImageProblems,
  vtcConfigProblems,
} from "./hcp.mjs";
import { answerTexts, leakCheck, plain, readHcpEvents, readHcpStderr, readHcpStdout } from "./hcpCli.mjs";
import { HCP_DRIVER_METHODS, HCP_STEPS, TELLING, TOLD, driverProblems, noticeSequence, runHcpScript } from "./hcpScript.mjs";
import { commandsOf, describeStep, stepCommands } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(join(here, "..", "lab.config.json"), "utf8"));
const HOME = "/home/lab";
const s = resolveSettings(config, {}, HOME);
const h = resolveHcp(config, { LAB_HCP: "1", LAB_APK: "/apk/keyring-dev.apk", DOCKER_HOST: "unix:///run/user/1/docker.sock" }, HOME, s.labHome);
const repo = "/repo";
const ctx = { runDir: "/run", hcp: { HCP_VTA_DID: "did:webvh:Qm1:vta.example.trycloudflare.com" } };

test("the committed hcp block is complete, and the base pins are not touched by it", () => {
  assert.deepEqual(hcpConfigProblems(config), []);
  assert.equal(config.pins.vta.version, "0.87.2");
  assert.equal(config.pins.hcp, undefined);
});

test("a broken hcp block is refused, naming each problem", () => {
  const bad = structuredClone(config);
  bad.hcp.vta.build.commit = "3a1abb27";
  bad.hcp.vta.build.features = ["setup", "rest"];
  bad.hcp.vta.imageId = "5665a81207fa";
  bad.hcp.cli.sha256 = "";
  bad.hcp.project = "dev-hcp-repin2";
  bad.hcp.appId = STORE_APP_ID;
  const p = hcpConfigProblems(bad).join("\n");
  for (const want of ["hcp.vta.build.commit", "hcp.vta.build.features", "hcp.vta.imageId", "hcp.cli.sha256", "hcp.project", "Play Store app"]) assert.match(p, new RegExp(want.replace(".", "\\.")));
  assert.deepEqual(hcpConfigProblems({}), ["hcp is missing"]);
});

test("only a .dev app id is installed: the store app is refused by id and by APK package", () => {
  assert.match(appIdProblems(STORE_APP_ID)[0], /Play Store app/);
  assert.match(appIdProblems("asml.bkc.harvard.wallet.pushtest")[0], /not a \.dev app id/);
  assert.deepEqual(appIdProblems("asml.bkc.harvard.wallet.dev"), []);
  assert.match(appIdProblems("")[0], /no app id/);
  const badging = (pkg) => `package: name='${pkg}' versionCode='4' versionName='0.1.0'\napplication-label:'Keyring Dev'`;
  assert.deepEqual(apkPackageProblems(badging("asml.bkc.harvard.wallet.dev"), "asml.bkc.harvard.wallet.dev"), []);
  assert.match(apkPackageProblems(badging(STORE_APP_ID), "asml.bkc.harvard.wallet.dev")[0], /Play Store app's id: refused/);
  assert.match(apkPackageProblems("", "asml.bkc.harvard.wallet.dev")[0], /could not be read/);
});

test("resolveHcp: off unless LAB_HCP=1; paths under the lab home unless overridden", () => {
  assert.equal(resolveHcp(config, {}, HOME, s.labHome).enabled, false);
  assert.equal(h.enabled, true);
  assert.equal(h.state, join(s.labHome, "hcp-stack"));
  assert.equal(h.cli.bin, join(s.labHome, "hcp-cli", "vta-agent-memory"));
  const o = resolveHcp(config, { LAB_HCP: "1", LAB_HCP_CLI_BIN: "/b", LAB_APP_ID: "x.dev" }, HOME, s.labHome);
  assert.deepEqual([o.cli.bin, o.appId], ["/b", "x.dev"]);
});

test("the stack runs as its own compose project on the lab's ports and pinned images", () => {
  assert.deepEqual(hcpStackEnv(h), {
    COMPOSE_PROJECT_NAME: "lab-hcp",
    VTA_PORT: "8172",
    MEDIATOR_PORT: "7072",
    VTA_IMAGE: "vta:0faeda7d",
    MEDIATOR_IMAGE: "mediator:0.58.0-2142e562",
    LAB_HCP_STATE: join(s.labHome, "hcp-stack"),
    DOCKER_HOST: "unix:///run/user/1/docker.sock",
  });
});

test("the stack's setup: tunnel hosts, the mediator's and VTA's DIDs, the seed, hcp.env", () => {
  assert.equal(tunnelHostFromLog("INF Requesting new quick Tunnel on api.trycloudflare.com...\n|  https://ab-cd-ef.trycloudflare.com  |"), "ab-cd-ef.trycloudflare.com");
  assert.equal(tunnelHostFromLog("api.trycloudflare.com only"), "");
  assert.equal(mediatorDidFromToml('[server]\nmediator_did = "did://did:webvh:QmA:med.trycloudflare.com"\n'), "did:webvh:QmA:med.trycloudflare.com");
  assert.equal(mediatorDidFromToml("nothing"), "");
  assert.equal(vtaDidFromLog('{"state":{"id":"did:webvh:Qm1:a"}}\n{"state":{"id":"did:webvh:Qm2:a"}}\n'), "did:webvh:Qm2:a");
  assert.throws(() => vtaDidFromLog("not json"), /names no DID/);
  const e = hcpSeedEntry("Prefers a window seat");
  assert.equal(e.content.value, "Prefers a window seat");
  assert.equal(e.assertion.declarationType, "person-declared");
  assert.deepEqual(e.classification.categories, ["general_preferences"]);
  const env = renderHcpEnv({ HCP_VTA_DID: "did:webvh:Qm:v.trycloudflare.com", HCP_VTA_URL: "https://v.trycloudflare.com" });
  assert.equal(parseDemoEnv(env).HCP_VTA_DID, "did:webvh:Qm:v.trycloudflare.com");
  assert.throws(() => renderHcpEnv({ X: 'a"b' }), /quote/);
});

test("manage: the phone is the one unrestricted admin besides the lab's, and only a plain DID is written", () => {
  const lab = "did:key:z6MkLab";
  const admin = (subject, scope = "all") => ({ subject, role: "admin", act: { scope } });
  assert.deepEqual(pickPhoneAdmin([admin(lab), admin("did:peer:2.Vphone"), { subject: "did:key:z6MkApp", role: "application", act: { scope: "all" } }, admin("did:key:z6MkCtx", "contexts")], lab), { did: "did:peer:2.Vphone" });
  assert.match(pickPhoneAdmin([admin(lab)], lab).error, /has not linked/);
  assert.match(pickPhoneAdmin([admin(lab), admin("did:a:1"), admin("did:a:2")], lab).error, /2 unrestricted admins/);
  assert.match(manageScript("did:peer:2.Vz6Mk.SeyJ="), /management_client = "did:peer:2\.Vz6Mk\.SeyJ="/);
  for (const bad of ["phone", "did:key:a|b", 'did:key:"x', "did:key:a b"]) assert.throws(() => manageScript(bad), /not a DID/);
});

test("the HCP plan: its steps in order, every stack.mjs call on the lab's project, the app always the .dev id", () => {
  const plan = hcpPlan(s, h, repo);
  assert.deepEqual(
    [...plan.checks, ...plan.up, ...plan.leg, ...plan.down].map((st) => st.id),
    ["config", "hcp-guards", "hcp-tools", "hcp-pins", "hcp-apk", "avd", "lock", "emulator-up", "emulator-ready", "hcp-client-packages", "hcp-stack-up", "hcp-stack-images", "e2e-packages", "hcp-link-phone", "hcp-manage-phone", "hcp-demo", "hcp-p1-rows", "emulator-down", "hcp-stack-down"],
  );
  const cmds = commandsOf([...plan.up, ...plan.leg, ...plan.down], ctx);
  const text = JSON.stringify(cmds);
  assert.doesNotMatch(text, /dev-hcp-repin2|8162|8262|7058/);
  assert.doesNotMatch(text, /"reverse"/);
  const stackCmds = cmds.filter((c) => String(c.args[0]).endsWith(join("hcp", "stack.mjs")));
  assert.deepEqual(stackCmds.map((c) => c.args[1]), ["up", "env", "grant", "manage", "down"]);
  for (const c of stackCmds) {
    assert.equal(c.env.COMPOSE_PROJECT_NAME, "lab-hcp");
    assert.equal(c.env.LAB_HCP_STATE, h.state);
  }
  assert.doesNotMatch(text, /starter|hcp:demo/);
  for (const c of cmds.filter((c) => c.env?.E2E_APP_ID !== undefined)) assert.equal(c.env.E2E_APP_ID, "asml.bkc.harvard.wallet.dev");
  const demo = stepCommands(plan.leg.find((st) => st.id === "hcp-demo"), ctx)[0];
  assert.equal(demo.env.HCP_VTA_DID, ctx.hcp.HCP_VTA_DID);
  assert.equal(demo.env.E2E_KEEP_STATE, "1");
  assert.equal(demo.env.ANDROID_UDID, "emulator-5590");
  const link = stepCommands(plan.leg.find((st) => st.id === "hcp-link-phone"), ctx);
  assert.equal(link[0].env.VTA_DID, ctx.hcp.HCP_VTA_DID);
  assert.deepEqual(link[1].args.slice(-2), ["grant", "<the phone's temporary DID>"]);
});

test("the demo step fails on a result line that did not pass, and reads one that did", () => {
  const demo = hcpPlan(s, h, repo).leg.find((st) => st.id === "hcp-demo").build(ctx);
  const c = {};
  assert.throws(() => demo.capture('LAB-HCP {"passed":false,"results":[{"id":"connect","outcome":"passed"},{"id":"approve","outcome":"failed: no prompt"}]}\n', c), /failed: no prompt/);
  assert.throws(() => demo.capture("nothing\n", c), /no result line/);
  demo.capture('LAB-HCP {"passed":true,"results":[]}\n', c);
  assert.equal(c.hcpResult.passed, true);
});

test("hcp.env is read into the context, and refused without the VTA's DID", () => {
  const text = `# comment\nHCP_VTA_DID=did:webvh:Qm:vta.trycloudflare.com\nHCP_MEDIATOR_DID=did:webvh:Qm:med.trycloudflare.com\nHCP_VTA_URL=https://vta.trycloudflare.com\nHCP_CLIENT_OPERATOR_NAME='Keyring Lab Operator (Berkman Klein)'\n`;
  const e = parseDemoEnv(text);
  assert.equal(e.HCP_CLIENT_OPERATOR_NAME, "Keyring Lab Operator (Berkman Klein)");
  assert.deepEqual(demoEnvProblems(e), []);
  const c = {};
  readDemoEnv(text, c);
  assert.equal(c.hcp.HCP_VTA_DID, "did:webvh:Qm:vta.trycloudflare.com");
  assert.throws(() => readDemoEnv("HCP_VTA_URL=http://x\n", {}), /HCP_VTA_DID is not a did:webvh.*HCP_VTA_URL is not https/);
});

test("the running containers must be the pinned images", () => {
  const ok = `/lab-hcp-vta-1 ${h.vta.imageId}\n/lab-hcp-mediator-1 ${h.mediator.imageId}\n/lab-hcp-redis-1 sha256:${"a".repeat(64)}\n`;
  assert.deepEqual(stackImageProblems(ok, h), []);
  const wrong = `/lab-hcp-vta-1 sha256:${"b".repeat(64)}\n/dev-hcp-repin2-mediator-1 ${h.mediator.imageId}\n`;
  const p = stackImageProblems(wrong, h).join("\n");
  assert.match(p, /the vta container runs sha256:b+, not the pin's vta:0faeda7d/);
  assert.match(p, /no mediator container in compose project lab-hcp/);
});

test("the pins are checked against what was measured, and nothing is moved", () => {
  const good = { vtaImageId: h.vta.imageId, mediatorImageId: h.mediator.imageId, cliSha256: h.cli.sha256 };
  assert.deepEqual(hcpPinProblems(h, good), []);
  const p = hcpPinProblems(h, { vtaImageId: "", mediatorImageId: "sha256:00", cliSha256: "" }).join("\n");
  assert.match(p, /no image vta:0faeda7d/);
  assert.match(p, /mediator:0\.58\.0-2142e562 is sha256:00/);
  assert.match(p, /no CLI binary/);
});

// The CLI's real output (the live run of 2026-11-30, trimmed; colours kept).
const STDERR = [
  "note: sessions are stored as plaintext at mode 0600 in /h/.config/vta-agent-memory/sessions.json (selected by VTI_SECURE_STORE=file).",
  "HCP identity did:key:z6MkAgent (new)",
  "\u001b[2m2026-12-01T00:54:35Z\u001b[0m \u001b[33m WARN\u001b[0m affinidi_tdk_common: environment not found",
  "Connected through the mediator did:webvh:QmMed:med.trycloudflare.com.",
  "Scan this with your phone (AI agents, Connect):",
  "  link          https://link.trustoverip.org/t#_from=did:key:z6MkAgent&_id=b1c4&_type=/vti/flow/hcp-connect/0.1",
  "  match number  1583",
  "  agent         did:key:z6MkAgent",
  "Waiting for your approval on the phone…",
  "Approved. Grant urn:uuid:3d0b until 2026-12-01T04:54:41Z.",
].join("\n");
const ANSWER = { question: "Where do I like to sit on a plane?", result: { entries: [{ categories: ["general_preferences"], text: "Prefers a window seat" }], isError: false, purpose: "https://registry.trustoverip.org/dtg/purpose/task-execution/1" } };

test("the CLI's stderr: the link, the match number, the agent, the approval", () => {
  assert.equal(plain("\u001b[33mWARN\u001b[0m"), "WARN");
  const r = readHcpStderr(STDERR);
  assert.equal(r.link, "https://link.trustoverip.org/t#_from=did:key:z6MkAgent&_id=b1c4&_type=/vti/flow/hcp-connect/0.1");
  assert.equal(r.matchNumber, "1583");
  assert.equal(r.agentDid, "did:key:z6MkAgent");
  assert.equal(r.mediator, "did:webvh:QmMed:med.trycloudflare.com");
  assert.deepEqual(r.approved, { grantId: "urn:uuid:3d0b", until: "2026-12-01T04:54:41Z" });
  assert.equal(readHcpStderr(STDERR.split("Approved")[0]).approved, null);
});

// fork.10's wording (VTA 0.95.0, 2026-12-04, trimmed; placeholder values): the number alone on a later line.
const STDERR_FORK10 = [
  "HCP identity did:key:z6MkAgent (new)",
  "Connected through the mediator did:peer:2.Med.",
  "Scan this with your phone (AI agents, Connect):",
  "  link          https://link.trustoverip.org/t#_from=did:key:z6MkAgent&_id=b1c4&_type=/vti/flow/hcp-connect/0.1",
  "  agent         did:key:z6MkAgent",
  "Type this number on your phone:",
  "",
  "    0827",
  "",
  "Waiting for your approval on the phone…",
].join("\n");

test("the CLI's stderr: fork.10's number, alone on a later line, is read; the older wording still is", () => {
  const r = readHcpStderr(STDERR_FORK10);
  assert.equal(r.matchNumber, "0827");
  assert.equal(r.link, "https://link.trustoverip.org/t#_from=did:key:z6MkAgent&_id=b1c4&_type=/vti/flow/hcp-connect/0.1");
  assert.equal(r.agentDid, "did:key:z6MkAgent");
  // Control: the older "match number" wording.
  assert.equal(readHcpStderr(STDERR).matchNumber, "1583");
  // Not yet printed: no number, rather than a wrong one.
  assert.equal(readHcpStderr(STDERR_FORK10.split("    0827")[0]).matchNumber, null);
  // A number elsewhere is not taken for it.
  assert.equal(readHcpStderr("Waiting since 2026\n  1234\n").matchNumber, null);
});

test("the CLI's stdout: answers in order, the stop, and other lines kept apart", () => {
  const r = readHcpStdout(`${JSON.stringify(ANSWER)}\nnot json\n{"grantId":"urn:uuid:3d0b","stopped":"revoked"}\n`);
  assert.equal(r.answers.length, 1);
  assert.deepEqual(answerTexts(r.answers[0]), ["Prefers a window seat"]);
  assert.deepEqual(r.stopped, { grantId: "urn:uuid:3d0b", stopped: "revoked" });
  assert.deepEqual(r.other, ["not json"]);
  assert.deepEqual(readHcpEvents('{"seq":1,"kind":"connected"}\n{"seq":2,"ki'), [{ seq: 1, kind: "connected" }]);
});

test("the leak check: token shapes and person-side ids are hits; the agent's own grant id is not", () => {
  const files = { "hcp-cli.stdout": JSON.stringify(ANSWER) + '\n{"grantId":"urn:uuid:3d0b","stopped":"revoked"}', "hcp-cli.stderr": STDERR };
  assert.deepEqual(leakCheck(files, { personIds: ["urn:uuid:3d0b", "urn:uuid:notice-1"], allowed: ["urn:uuid:3d0b"] }).clean, true);
  const leaked = leakCheck(
    { a: 'x {"accessToken":"eyJhbGciOiJFZERTQSJ9.e30.sig"} hcp-ref-1 directiveId', b: "notice urn:uuid:notice-1" },
    { personIds: ["urn:uuid:notice-1"] },
  );
  assert.equal(leaked.clean, false);
  assert.deepEqual(leaked.hits.a, { "accessToken key": 1, JWT: 1, "hcp-ref-": 1, "directiveId key": 1 });
  assert.deepEqual(leaked.hits.b, { personIds: ["urn:uuid:notice-1"] });
});

test("the notice line must show Telling…, then was told at", () => {
  assert.match('Revoked. Telling "Lab HCP agent"…', TELLING);
  assert.match('Revoked. "Lab HCP agent" was told at 7:01 PM.', TOLD);
  const t = 'Revoked. Telling "A"…';
  const told = 'Revoked. "A" was told at 7:01 PM.';
  assert.deepEqual(noticeSequence([t, t, told, told]), { seen: [t, told], telling: true, told: true, inOrder: true });
  assert.equal(noticeSequence([told]).inOrder, false);
  assert.equal(noticeSequence([t]).told, false);
});

/** A fake phone and agent that play the demo through; `bend` changes one behaviour. */
function fakes(bend = {}) {
  const calls = [];
  const cli = { stderr: "", stdout: "", events: [], answersOn: null, exit: null };
  const view = () => ({ stderr: readHcpStderr(cli.stderr), stdout: readHcpStdout(cli.stdout), events: cli.events, answersOn: cli.answersOn, exit: cli.exit });
  // The VTA holds the directive once Keyring has set it; the agent sees it with its next query (A7).
  let directiveSet = false;
  let notices = ['Revoked. Telling "Lab HCP agent"…', 'Revoked. Telling "Lab HCP agent"…', 'Revoked. "Lab HCP agent" was told at 7:01 PM.'];
  if (bend.noTelling) notices = ['Revoked. "Lab HCP agent" was told at 7:01 PM.'];
  const stillTelling = 'Revoked. Telling "Lab HCP agent"…';
  if (bend.noTold) notices = [stillTelling];
  const driver = {};
  for (const m of HCP_DRIVER_METHODS) driver[m] = async (...a) => (calls.push([m, ...a]), undefined);
  Object.assign(driver, {
    typeNumber: async (n) => (calls.push(["typeNumber", n]), { asked: !bend.noNumber }),
    readApprove: async () => ({ shown: true, text: "Approve" }),
    approve: async () => {
      calls.push(["approve"]);
      cli.stderr += "\nApproved. Grant urn:uuid:g1 until 2026-12-01T04:54:41Z.\n";
      cli.events.push({ kind: "granted", detail: { grantId: "urn:uuid:g1" } });
      return { touches: bend.noTouch ? 0 : 1 };
    },
    waitConnected: async () => ({ connected: true }),
    answersOn: async () => {
      if (bend.answersRefused) return { value: "Off", outcome: "\u26a0 Your VTA didn't accept this change." };
      if (bend.answersOff) return { value: "Off", outcome: null };
      directiveSet = !bend.noDirective;
      return { value: "On", outcome: null };
    },
    addMemory: async () => ({ saved: true, outcome: null }),
    revoke: async () => {
      cli.stdout += '{"grantId":"urn:uuid:g1","stopped":"revoked"}\n';
      cli.events.push({ kind: "revoked", detail: { grantId: "urn:uuid:g1", noticeId: "urn:uuid:n1" } });
      cli.exit = 0;
      return { outcome: null };
    },
    noticeLine: async (...a) => (calls.push(["noticeLine", ...a]), notices.shift() ?? (bend.noTold ? stillTelling : 'Revoked. "Lab HCP agent" was told at 7:01 PM.')),
    whatItSaw: async () => ({ summary: "1 read of general preferences, at 7:00 PM.", rows: ["Read your general preferences to do a task, 7:00 PM"], empty: false, error: null }),
    shot: async (l) => `/shots/${l}.png`,
  });
  const handle = {
    start: async () => {
      calls.push(["cli.start"]);
      cli.stderr = STDERR.split("Approved")[0];
    },
    until: async (t, ms, what) => {
      if (t(view())) return view();
      throw new Error(ms ? `the CLI showed no ${what}` : "not yet");
    },
    ask: async (q) => {
      calls.push(["cli.ask", q]);
      if (directiveSet)
        cli.answersOn = bend.otherGrant
          ? { denied: false, seen: true, permit: { grantId: "urn:uuid:other", until: "2026-12-01T04:54:41Z" } }
          : { denied: false, seen: true, permit: { grantId: "urn:uuid:g1", until: "2026-12-01T04:54:41Z" } };
      cli.stdout += `${JSON.stringify({ ...ANSWER, question: q, ...(bend.wrongAnswer ? { result: { entries: [], isError: false } } : {}) })}\n`;
    },
    files: async () => ({
      "hcp-cli.stdout": cli.stdout + (bend.leak ? 'eyJhbGciOiJFZERTQSJ9.e30.x' : ""),
      "hcp-cli.stderr": cli.stderr,
      // The CLI logs the revoke notice it acknowledged, notice id and all (as the live CLI does).
      "hcp-events.jsonl": cli.events.map((e) => JSON.stringify(e)).join("\n"),
      "hcp-answers.json": cli.answersOn ? JSON.stringify(cli.answersOn) : "",
    }),
  };
  const settings = { agentName: "Lab HCP agent", question: "Where do I like to sit on a plane?", seeded: "Prefers a window seat", newMemory: "Allergic to peanuts" };
  let now = 0;
  return { io: { driver, cli: handle, settings, wait: async (ms) => void (now += ms), clock: () => now }, calls };
}

test("the demo script passes end to end with a phone and agent that do their part", async () => {
  const { io, calls } = fakes();
  const r = await runHcpScript(io);
  assert.equal(r.passed, true, JSON.stringify(r.results));
  assert.deepEqual(r.results.map((x) => x.id), HCP_STEPS.map((x) => x.id));
  assert.deepEqual(r.results.map((x) => x.id), ["connect", "approve", "query", "answers-on", "new-memory", "revoke", "what-it-saw", "leakcheck"]);
  assert.ok(calls.some((c) => c[0] === "typeNumber" && c[1] === "1583"), "the number typed is the CLI's");
  assert.equal(r.state.grantId, "urn:uuid:g1");
  assert.deepEqual(r.results.find((x) => x.id === "revoke").evidence.notice, ['Revoked. Telling "Lab HCP agent"…', 'Revoked. "Lab HCP agent" was told at 7:01 PM.']);
});

for (const [bend, step, why] of [
  [{ noNumber: true }, "connect", /did not ask for the match number/],
  [{ noTouch: true }, "approve", /no biometric prompt/],
  [{ wrongAnswer: true }, "query", /does not hold the seeded "Prefers a window seat"/],
  [{ noTelling: true }, "revoke", /never showed "Telling…"/],
  [{ leak: true }, "leakcheck", /wrote what it must not/],
]) {
  test(`the demo script fails at ${step} when ${Object.keys(bend)[0]}, and runs nothing after it`, async () => {
    const r = await runHcpScript(fakes(bend).io);
    assert.equal(r.passed, false);
    const i = r.results.findIndex((x) => x.id === step);
    assert.match(r.results[i].outcome, why);
    assert.ok(r.results.slice(0, i).every((x) => x.outcome === "passed"));
    assert.ok(r.results.slice(i + 1).every((x) => x.outcome === "not run"));
  });
}

test("Answers on must be On and reach the agent with its next query: a refusal, Off or no directive fails", async () => {
  const { io, calls } = fakes();
  const r = await runHcpScript(io);
  const on = r.results.find((x) => x.id === "answers-on");
  assert.equal(on.outcome, "passed");
  assert.deepEqual(on.evidence.agentSaw, { seen: true, denied: false, permitGrantId: "urn:uuid:g1" });
  assert.equal(calls.filter((c) => c[0] === "cli.ask").length, 2, "the step asks once more for the directive to arrive");
  for (const [bend, why] of [
    [{ answersRefused: true }, /^failed: the Answers row shows "Off", not On \("\u26a0 Your VTA didn't accept this change\."\)/],
    [{ answersOff: true }, /^failed: the Answers row shows "Off", not On$/],
    [{ noDirective: true }, /^failed: the CLI kept no hcp-answers\.json/],
    [{ otherGrant: true }, /^failed: the CLI's permit is for urn:uuid:other, not this run's grant/],
  ]) {
    const x = await runHcpScript(fakes(bend).io);
    assert.equal(x.passed, false, Object.keys(bend)[0]);
    assert.match(x.results.find((y) => y.id === "answers-on").outcome, why);
  }
});

test("revoke watches the details for \"Telling…\", then the agent's own row on the list, which polls the notice", async () => {
  const { io, calls } = fakes();
  const r = await runHcpScript(io);
  assert.equal(r.passed, true, JSON.stringify(r.results));
  const names = calls.map((c) => c[0]);
  const back = names.indexOf("toList");
  assert.ok(back > names.indexOf("revoke"), "the driver goes back to the list after the revoke");
  assert.ok(calls.slice(0, back).filter((c) => c[0] === "noticeLine").every((c) => c[1] === undefined), "the details' line is read unscoped");
  assert.ok(calls.slice(back).filter((c) => c[0] === "noticeLine").every((c) => c[1] === "Lab HCP agent"), "the list's line is read on this run's row");
  assert.ok(names.lastIndexOf("openAgent") > back, "what-it-saw opens this run's agent again");
});

test("a list line that never says \"was told\" within 3 minutes is a known gap: recorded, and the script runs on", async () => {
  const r = await runHcpScript(fakes({ noTold: true }).io);
  assert.equal(r.passed, true, JSON.stringify(r.results));
  assert.match(r.results.find((x) => x.id === "revoke").outcome, /^known gap: the list's notice line did not go from "Telling…" to "was told at"/);
  assert.equal(r.state.noticeId, "urn:uuid:n1", "the notice id is kept for the leakcheck");
  assert.ok(["what-it-saw", "leakcheck"].every((id) => r.results.find((x) => x.id === id).outcome === "passed"));
});

test("a driver without the whole interface is refused before anything runs", async () => {
  assert.deepEqual(driverProblems({ prepare() {} }).length, HCP_DRIVER_METHODS.length - 1);
  await assert.rejects(runHcpScript({ driver: {}, cli: {} }), /the driver has no prepare\(\)/);
});

test("the iOS driver is a stub with the whole interface: the first step stops with what to write", async () => {
  const d = createIosHcpDriver({ udid: "SIM-1" });
  assert.deepEqual(driverProblems(d), []);
  assert.deepEqual(Object.keys(IOS_TODO).sort(), [...HCP_DRIVER_METHODS].sort());
  assert.equal(await d.shot("x"), null);
  const r = await runHcpScript({ ...fakes().io, driver: d });
  assert.match(r.results[0].outcome, /the iOS HCP driver is a stub: prepare\(\) is not written yet/);
});

test("run.mjs: without LAB_HCP no HCP step prints; with it the HCP plan does", () => {
  const run = join(here, "..", "run.mjs");
  const base = spawnSync(process.execPath, [run], { env: { ...process.env, DRY: "1", LAB_HCP: "" }, encoding: "utf8" });
  assert.equal(base.status, 0, base.stderr);
  assert.doesNotMatch(base.stdout, /\] hcp-|stack\.mjs|LAB_HCP|run-agent-connect-hcp/);
  assert.match(base.stdout, /\] vta-up: /);
  const withHcp = spawnSync(process.execPath, [run], { env: { ...process.env, DRY: "1", LAB_HCP: "1", LAB_APK: "/x.apk" }, encoding: "utf8" });
  assert.equal(withHcp.status, 0, withHcp.stderr);
  assert.match(withHcp.stdout, /hcp-demo: 7\.27's demo script/);
  assert.doesNotMatch(withHcp.stdout, /\bref25|vta-up|mediator-up/);
});

// D5: the rooms part of the HCP stack (LAB_HCP_ROOMS=1), the VTC that hosts the lab's rooms.
const hr = resolveHcp(config, { LAB_HCP: "1", LAB_HCP_ROOMS: "1", LAB_APK: "/apk/keyring-dev.apk" }, HOME, s.labHome);
const VTC_DID = "did:webvh:Qm3:vtc.example.trycloudflare.com";

test("rooms: the VTC pin is the VTA's own VTI commit, by image id, its Dockerfile the one in hcp/ byte for byte", () => {
  assert.deepEqual(vtcConfigProblems(config.hcp), []);
  assert.equal(config.hcp.vtc.build.commit, config.hcp.vta.build.commit);
  assert.match(config.hcp.vtc.image, new RegExp(`^vtc:${config.hcp.vta.build.commit.slice(0, 8)}$`));
  const sha = createHash("sha256").update(readFileSync(join(here, "..", "hcp", "vtc.Dockerfile"))).digest("hex");
  assert.equal(sha, config.hcp.vtc.build.dockerfileSha256);
  const bad = structuredClone(config.hcp);
  bad.vtc.build.commit = "1cb1ab7f0a000000000000000000000000000000";
  bad.vtc.imageId = "ba68511c8663";
  bad.ports.vtc = bad.ports.vta;
  const p = vtcConfigProblems(bad).join("\n");
  for (const want of [/one VTI commit/, /hcp\.vtc\.imageId/, /hcp\.ports\.vtc is the VTA's/]) assert.match(p, want);
  delete bad.vtc;
  assert.match(vtcConfigProblems(bad).join(), /hcp\.vtc\.image is missing/);
});

test("rooms: off unless LAB_HCP_ROOMS=1; on, the stack's env names the VTC's image and port, and its pin is checked", () => {
  assert.equal(h.rooms, false);
  assert.equal(hcpStackEnv(h).VTC_IMAGE, undefined);
  assert.equal(hcpStackEnv(h).LAB_HCP_ROOMS, undefined);
  assert.equal(hr.rooms, true);
  const env = hcpStackEnv(hr);
  assert.equal(env.LAB_HCP_ROOMS, "1");
  assert.equal(env.VTC_IMAGE, "vtc:0faeda7d");
  assert.equal(env.VTC_PORT, "8272");
  const m = { vtaImageId: hr.vta.imageId, mediatorImageId: hr.mediator.imageId, cliSha256: hr.cli.sha256 };
  assert.match(hcpPinProblems(hr, m).join(), /no image vtc:0faeda7d/);
  assert.match(hcpPinProblems(hr, { ...m, vtcImageId: hr.mediator.imageId }).join(), /vtc:0faeda7d is sha256:58f5.*not the pin's/);
  assert.deepEqual(hcpPinProblems(hr, { ...m, vtcImageId: hr.vtc.imageId }), []);
  assert.deepEqual(hcpPinProblems(h, m), []);
});

test("rooms: the VTC's setup key gets a one-hour hand-off on its own context only", () => {
  const did = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
  assert.equal(setupDidFromKey(`{"did":"${did}","privateKeyMultibase":"z..."}`), did);
  assert.equal(setupDidFromKey(""), "");
  const e = handoffEntry(did, VTC_CONTEXT, new Date("2026-12-01T10:00:00.500Z"));
  assert.deepEqual(e.act, { scope: "contexts", contexts: ["vtc"] });
  assert.equal(e.role, "admin");
  assert.equal(e.expiresAt, "2026-12-01T11:00:00Z");
  assert.equal(e.ext["org.openvtc.handoff"], true);
  assert.throws(() => handoffEntry("did:webvh:Qm:x", VTC_CONTEXT, new Date()), /not a did:key/);
});

test("rooms: hcp.env must name the VTC, and the running vtc container must be the pin", () => {
  const env = { HCP_VTA_DID: "did:webvh:Qm1:vta.example.trycloudflare.com", HCP_MEDIATOR_DID: "did:webvh:Qm2:m.example", HCP_VTA_URL: "https://vta.example" };
  assert.deepEqual(demoEnvProblems(env), []);
  assert.match(demoEnvProblems(env, { rooms: true }).join(), /HCP_VTC_DID is not a did:webvh.*HCP_VTC_URL is not https/);
  assert.deepEqual(demoEnvProblems({ ...env, HCP_VTC_DID: VTC_DID, HCP_VTC_URL: "https://vtc.example" }, { rooms: true }), []);
  const c = {};
  assert.throws(() => readDemoEnv(renderHcpEnv(env), c, { rooms: true }), /HCP_VTC_DID/);
  readDemoEnv(renderHcpEnv({ ...env, HCP_VTC_DID: VTC_DID, HCP_VTC_URL: "https://vtc.example" }), c, { rooms: true });
  assert.equal(c.hcp.HCP_VTC_DID, VTC_DID);
  const rows = [`/lab-hcp-vta-1 ${hr.vta.imageId}`, `/lab-hcp-mediator-1 ${hr.mediator.imageId}`];
  assert.deepEqual(stackImageProblems(rows.join("\n"), h), []);
  assert.match(stackImageProblems(rows.join("\n"), hr).join(), /no vtc container/);
  assert.match(stackImageProblems([...rows, `/lab-hcp-vtc-1 ${hr.vta.imageId}`].join("\n"), hr).join(), /the vtc container runs/);
  assert.deepEqual(stackImageProblems([...rows, `/lab-hcp-vtc-1 ${hr.vtc.imageId}`].join("\n"), hr), []);
});

test("rooms: the plan names the VTC, and the P1 HCP rows are listed as waiting, never run", () => {
  const plan = hcpPlan(s, hr, repo);
  const all = [...plan.checks, ...plan.up, ...plan.leg, ...plan.down];
  assert.match(all.find((st) => st.id === "hcp-pins").title, /and vtc:0faeda7d/);
  assert.match(all.find((st) => st.id === "hcp-stack-up").title, /the VTC that hosts the rooms.*VTC 8272/);
  const up = stepCommands(all.find((st) => st.id === "hcp-stack-up"), ctx);
  assert.equal(up[0].env.LAB_HCP_ROOMS, "1");
  const rows = all.find((st) => st.id === "hcp-p1-rows");
  assert.equal(rows.skip(ctx), HCP_P1_SKIP);
  assert.equal(stepCommands(rows, ctx).length, 0);
  for (const r of HCP_P1_ROWS) assert.match(describeStep(rows, ctx, 1), new RegExp(r.row));
  assert.match(HCP_P1_SKIP, /hcp-answers-on \(a room on this stack for the plugin.s room hook \(B8\); A7.s delivery to the agent is the HCP phase.s answers-on step\)/);
  assert.doesNotMatch(all.find((st) => st.id === "hcp-pins").title.replace(/vtc:0faeda7d/, ""), /vtc/);
  assert.doesNotMatch(hcpPlan(s, h, repo).up.find((st) => st.id === "hcp-stack-up").title, /VTC/);
});

test("run.mjs: LAB_HCP_ROOMS=1 prints the VTC in the HCP plan, and is refused without LAB_HCP=1", () => {
  const run = join(here, "..", "run.mjs");
  const on = spawnSync(process.execPath, [run], { env: { ...process.env, DRY: "1", LAB_HCP: "1", LAB_HCP_ROOMS: "1", LAB_APK: "/x.apk" }, encoding: "utf8" });
  assert.equal(on.status, 0, on.stderr);
  assert.match(on.stdout, /hcp-stack-up: .*the VTC that hosts the rooms/);
  assert.match(on.stdout, /hcp-p1-rows: [^\n]*\n\s+skipped: the P1 HCP rows wait on VTI V1/);
  const alone = spawnSync(process.execPath, [run], { env: { ...process.env, DRY: "1", LAB_HCP: "", LAB_HCP_ROOMS: "1" }, encoding: "utf8" });
  assert.notEqual(alone.status, 0);
  assert.match(alone.stdout + alone.stderr, /LAB_HCP_ROOMS=1 is the HCP phase's rooms part: set LAB_HCP=1 too/);
});

test("compose: the VTC is behind the rooms profile, on its own network namespace, its port on loopback", () => {
  const yml = readFileSync(join(here, "..", "hcp", "compose.yml"), "utf8");
  const vtc = yml.slice(yml.indexOf("\n  vtc:\n"), yml.indexOf("\nvolumes:"));
  assert.match(vtc, /profiles: \["rooms"\]/);
  assert.doesNotMatch(vtc, /network_mode/);
  assert.match(vtc, /"127\.0\.0\.1:\$\{VTC_PORT:-8272\}:\$\{VTC_PORT:-8272\}"/);
  assert.match(vtc, /vtc-entrypoint\.sh/);
  assert.match(yml, /\n  vtc-data:/);
});

test("the seed sets the HCP context source first: context general, an empty prefix map, with the one-prefix map as the fallback", () => {
  assert.equal(SEED_CONTEXT, "general");
  assert.deepEqual(contextSourcesSetPayload(), { sources: [{ contextId: "general", prefixes: [], defaultCategory: "general_preferences" }] });
  assert.deepEqual(contextSourcesSetPayload({ mapped: true }).sources[0].prefixes, [{ prefix: "preference/", category: "general_preferences" }]);
  // the category is the one the seed's entry is classified in
  assert.deepEqual(hcpSeedEntry("x").classification.categories, [contextSourcesSetPayload().sources[0].defaultCategory]);
});

test("the compose file sets the dev-only hardened-seed flag on the VTA, with its warning", () => {
  const compose = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "hcp", "compose.yml"), "utf8");
  assert.match(compose, /DEV ONLY\. From VTA 0\.100/);
  assert.match(compose, /VTA_HARDENED_ALLOW_INSECURE_SEED_BACKEND: "1"/);
});
