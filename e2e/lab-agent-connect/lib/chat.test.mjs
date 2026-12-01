// The lab leg's chat row (plan D51): the granter the pairing declares, and the step that starts the plugin's serve.
// Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  GRANTER_DEVIATION,
  INTRODUCTION_SENDER,
  chatOutcome,
  chatSkip,
  chatSteps,
  granterArgs,
  granterFromTerminal,
  granterSource,
  introductionPath,
  mcpHello,
  pluginEnv,
  readPhoneAdmin,
  readServe,
} from "./chat.mjs";
import { pairingLine } from "./companion.mjs";
import { resolveSettings } from "./config.mjs";
import { granterEnv, pairSteps } from "./leg.mjs";
import { effects } from "./legRun.mjs";
import { DRY_CONTEXT, commandsOf, describeStep } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const config = () => JSON.parse(readFileSync(join(here, "..", "lab.config.json"), "utf8"));
const settings = (env = {}) => resolveSettings(config(), env, "/home/t");
const ctx = { ...DRY_CONTEXT, runDir: "/lab/runs/1", vtaDid: "did:webvh:QmV:vta.lab.example", vtaBaseUrl: "http://127.0.0.1:8100", adminSeedFile: "/lab/state/admin.seed" };

const PHONE = "did:peer:2.Ez6LSphone.Vz6Mkphone";
const LAB_ADMIN = "did:key:z6MkLabAdmin";
const admin = (subject, extra = {}) => ({ subject, role: "admin", act: { scope: "all" }, ...extra });

// ---- the granter ------------------------------------------------------------------------------------------------------

test("the granter flag: none without a DID, --granter-did with one, and a value that is not a DID refused", () => {
  assert.deepEqual(granterArgs(""), []);
  assert.deepEqual(granterArgs(null), []);
  assert.deepEqual(granterArgs(PHONE), ["--granter-did", PHONE]);
  assert.throws(() => granterArgs("phone admin"), /not a DID/);
  assert.throws(() => granterArgs("did:peer:2 x"), /not a DID/);
});

test("the granter pair printed it recorded is read from the terminal, and nothing else is taken for it", () => {
  const out = ["Approved.", "  agent       did:key:z6MkAgent", `  granter     ${PHONE} (declared by hand)`, "", "This agent is registered"].join("\n");
  assert.equal(granterFromTerminal(out), PHONE);
  assert.equal(granterFromTerminal("Approved.\n  agent  did:key:z6MkAgent\n"), null);
  assert.equal(granterFromTerminal(`the granter ${PHONE} (declared by hand) was`), null, "only pair's own line");
});

test("where the granter comes from: given wins, the lab VTA's acl/list needs both its seed and URL, else none", () => {
  assert.equal(granterSource({ given: PHONE, adminSeedFile: "/s", baseUrl: "http://x" }), "given");
  assert.equal(granterSource({ adminSeedFile: "/s", baseUrl: "http://x" }), "acl-list");
  assert.equal(granterSource({ adminSeedFile: "/s" }), "none");
  assert.equal(granterSource({}), "none");
});

test("the phone's administrator DID is read from every acl/list/0.4 page as the lab administrator", async () => {
  const calls = [];
  const pages = [
    { ok: true, payload: { entries: [admin(LAB_ADMIN), { subject: "did:key:z6MkAgent", role: "application" }], nextCursor: "c2" } },
    { ok: true, payload: { entries: [admin(PHONE)] } },
  ];
  const deps = {
    identity: { did: LAB_ADMIN },
    signIn: async (o) => ({ signedIn: o.vtaDid }),
    call: async (session, task, payload) => {
      calls.push({ session, task, payload });
      return pages.shift();
    },
  };
  assert.deepEqual(await readPhoneAdmin({ baseUrl: "http://127.0.0.1:8100", vtaDid: "did:webvh:v" }, deps), { did: PHONE });
  assert.deepEqual(
    calls.map((c) => [c.task, c.payload]),
    [
      ["acl/list/0.4", {}],
      ["acl/list/0.4", { cursor: "c2" }],
    ],
  );
  assert.equal(calls[0].session.signedIn, "did:webvh:v");
});

test("no phone administrator, two of them, or a refused acl/list: an error, never a guess", async () => {
  const deps = (answer) => ({ identity: { did: LAB_ADMIN }, signIn: async () => ({}), call: async () => answer });
  const none = await readPhoneAdmin({}, deps({ ok: true, payload: { entries: [admin(LAB_ADMIN)] } }));
  assert.match(none.error, /phone has not linked/);
  const two = await readPhoneAdmin({}, deps({ ok: true, payload: { entries: [admin(PHONE), admin("did:peer:2.Other")] } }));
  assert.match(two.error, /2 unrestricted admins/);
  const refused = await readPhoneAdmin({}, deps({ ok: false, status: 422, code: "e.p.version" }));
  assert.equal(refused.error, "acl/list/0.4 refused: 422 e.p.version");
});

test("the pair step tells the driver where the granter is: LAB_GRANTER_DID, else the local lab VTA's administrator", () => {
  const local = settings();
  assert.deepEqual(granterEnv(local, ctx), { ADMIN_SEED_FILE: "/lab/state/admin.seed", VTA_BASE_URL: "http://127.0.0.1:8100" });
  assert.deepEqual(granterEnv(settings({ LAB_GRANTER_DID: PHONE }), ctx), { GRANTER_DID: PHONE });
  assert.deepEqual(granterEnv({ ...local, target: { kind: "farm" } }, ctx), {}, "a farm target has no seed here");
  assert.deepEqual(granterEnv({ ...local, target: { kind: "farm" }, pairing: { granterDid: PHONE } }, ctx), { GRANTER_DID: PHONE });
  const [pair] = commandsOf(pairSteps(local, "/repo").filter((x) => x.id === "pair"), ctx);
  assert.equal(pair.env.ADMIN_SEED_FILE, "/lab/state/admin.seed");
  assert.equal(pair.env.VTA_BASE_URL, "http://127.0.0.1:8100");
  assert.equal(pair.env.GRANTER_DID, undefined);
});

test("the driver passes the declared granter to pair, checks pair recorded it, and records the deviation", () => {
  const driver = readFileSync(join(repoRoot, "e2e", "run-agent-connect-pair.mjs"), "utf8");
  assert.match(driver, /spawn\(PAIR_BIN, \["pair", "--vta-did", VTA_DID\]\.concat\(granterArgs\(granterDid\)\)/);
  assert.match(driver, /granterFromTerminal\(terminal\)/);
  assert.match(driver, /GRANTER_DEVIATION/);
  assert.match(GRANTER_DEVIATION, /declared lab deviation/);
  assert.match(GRANTER_DEVIATION, /not announced to testers/);
});

test("the run companion names a declared granter as a lab deviation, and says nothing of one when none was declared", () => {
  const pair = { outcome: "paired", agentDid: "did:key:z6MkAgent", numberAsked: false, fingerprintTouches: 1 };
  assert.doesNotMatch(pairingLine(pair), /granter/);
  assert.match(pairingLine({ ...pair, granterDid: PHONE }), new RegExp(`the granter \`${PHONE}\` declared by hand .*declared lab deviation, D51`));
});

// ---- the chat step ----------------------------------------------------------------------------------------------------

test("the plugin's environment is its own home, for pair and serve alike", () => {
  const env = pluginEnv("/lab/runs/1/plugin-home", { PATH: "/bin", HOME: "/home/t" });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.HOME, "/lab/runs/1/plugin-home");
  assert.equal(env.XDG_CONFIG_HOME, "/lab/runs/1/plugin-home/.config");
  assert.equal(env.VTA_AGENT_MEMORY_CONFIG, "/lab/runs/1/plugin-home/config.json");
  assert.equal(introductionPath("/h"), "/h/connect-introduction.json");
});

test("serve is spoken to as an MCP client does, and its answer and channel events are read from stdout", () => {
  const [init, done] = mcpHello().trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(init.method, "initialize");
  assert.equal(init.id, 1);
  assert.equal(done.method, "notifications/initialized");
  assert.deepEqual(readServe(""), { initialized: false, channel: [] });
  const out = [
    "not json",
    '{"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"vta-agent-memory"}}}',
    '{"jsonrpc":"2.0","method":"notifications/claude/channel","params":{"content":"hi"}}',
    "{broken",
  ].join("\n");
  assert.deepEqual(readServe(out), { initialized: true, channel: [{ content: "hi" }] });
  assert.equal(readServe('{"jsonrpc":"2.0","id":1,"error":{"code":-1}}').initialized, false, "an error is no answer");
});

test("the chat step is a known gap until LAB_CHAT=1, and needs a paired agent with a declared granter", () => {
  const off = settings();
  assert.equal(off.chat.on, false);
  assert.match(chatSkip(off, ctx), new RegExp(`^known gap: .*${INTRODUCTION_SENDER}, not merged.*LAB_CHAT=1`));
  const on = settings({ LAB_CHAT: "1" });
  assert.equal(chatSkip(on, ctx), null, "a DRY context has no pairing yet: the step is shown as it would run");
  assert.equal(chatSkip(on, { ...ctx, pair: { outcome: "waits" } }), "no agent paired in this run (pair: waits)");
  assert.match(chatSkip(on, { ...ctx, pair: { outcome: "paired", granterWhy: "no GRANTER_DID" } }), /^known gap: no granter was declared at pair \(no GRANTER_DID\)/);
  assert.equal(chatSkip(on, { ...ctx, pair: { outcome: "paired", granterDid: PHONE } }), null);
});

test("the chat wait is LAB_CHAT_WAIT_MIN minutes, 5 by default, between 1 and 30", () => {
  assert.equal(settings().chat.waitMin, 5);
  assert.equal(settings({ LAB_CHAT_WAIT_MIN: "12" }).chat.waitMin, 12);
  assert.equal(settings({ LAB_CHAT_WAIT_MIN: "900" }).chat.waitMin, 30);
  assert.equal(settings({ LAB_CHAT_WAIT_MIN: "0.1" }).chat.waitMin, 1);
  assert.equal(settings({ LAB_CHAT_WAIT_MIN: "x" }).chat.waitMin, 5);
});

test("the chat step's end: serve must answer; an introduction passes; none in the wait is a known gap, not a failure", () => {
  assert.deepEqual(chatOutcome({ initialized: false, introduced: false, granter: PHONE, waitMin: 5 }), { failed: "the plugin's serve did not answer MCP initialize" });
  assert.match(chatOutcome({ initialized: true, introduced: true, granter: PHONE, waitMin: 5 }).ok, new RegExp(`from the declared granter ${PHONE}`));
  const gap = chatOutcome({ initialized: true, introduced: false, granter: PHONE, waitMin: 5 });
  assert.match(gap.skipped, /^known gap: serve ran 5 min and took no introduction/);
  assert.match(gap.skipped, /#1298, not merged/);
});

test("the chat step is an effect run.mjs has, after the pairing, and a DRY print says what it would run", () => {
  const [st] = chatSteps(settings({ LAB_CHAT: "1" }));
  assert.equal(st.id, "chat");
  assert.equal(st.phase, "leg");
  assert.equal(typeof effects[st.effect], "function");
  const text = describeStep(st, ctx, 7);
  assert.match(text, /effect: chatServe/);
  assert.match(text, /vta-agent-memory serve with VTA_AGENT_MEMORY_CONFIG=\/lab\/runs\/1\/plugin-home\/config\.json/);
  assert.match(describeStep(chatSteps(settings())[0], ctx, 7), /skipped: known gap/);
  const run = readFileSync(join(here, "..", "run.mjs"), "utf8");
  assert.match(run, /\[\.\.\.pairSteps\(s, repo\), \.\.\.chatSteps\(s\), \.\.\.p1Steps/);
});

test("the chat effect runs serve in the pairing's home, answers MCP, passes on the introduction, and stops serve", async () => {
  const { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "lab-chat-"));
  try {
    // A stand-in for the plugin: answers initialize, then takes an introduction (writes the file the plugin writes).
    const bin = join(dir, "fake-plugin.mjs");
    writeFileSync(
      bin,
      [
        "#!/usr/bin/env node",
        'import { writeFileSync } from "node:fs";',
        'import { join } from "node:path";',
        'if (process.argv[2] !== "serve" || !process.env.VTA_AGENT_MEMORY_CONFIG.startsWith(process.env.HOME)) process.exit(9);',
        'process.stdin.on("data", (c) => { for (const l of String(c).split("\\n")) { if (!l.trim()) continue; const m = JSON.parse(l);',
        '  if (m.method === "initialize") { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {} }) + "\\n");',
        '    setTimeout(() => writeFileSync(join(process.env.HOME, "connect-introduction.json"), "{}"), 300); } } });',
        "setInterval(() => {}, 1000);",
      ].join("\n"),
    );
    chmodSync(bin, 0o755);
    mkdirSync(join(dir, "plugin-home"));
    const spawned = [];
    const c = { runDir: dir, pair: { outcome: "paired", granterDid: PHONE } };
    const logs = [];
    const r = await effects.chatServe({}, c, {
      log: (l) => logs.push(l),
      track: (p) => (spawned.push(p), p),
      settings: { plugin: { bin }, chat: { on: true, waitMin: 1 } },
    });
    assert.equal(r, undefined, JSON.stringify(c.chat));
    assert.match(c.chat.ok, new RegExp(`introduction from the declared granter ${PHONE}`));
    assert.equal(spawned.length, 1);
    await new Promise((res) => (spawned[0].exitCode !== null || spawned[0].signalCode ? res() : spawned[0].on("exit", res)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
