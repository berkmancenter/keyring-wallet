// p1-exit.test.mjs: the P1 run's rows, its room file, its command line and its run, offline, against the in-memory
// lab (fake-lab.mjs). The in-memory lab models what the plan asks of a VTA and a room host, and says nothing about
// any real one. Every folder a test makes is removed when the test ends.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { labDir, Refusal } from "../p0-exit/guard.mjs";
import { ERROR_TYPE } from "../p0-exit/fake-lab.mjs";
import { fakeLab } from "./fake-lab.mjs";
import { actRequest, CLOCK_SLACK_MS, code, FAIL, HCP_PENDING, handleOf, NOT_RUN, OTHERS_REPLY, PASS, ROWS, runRows, summarize } from "./rows.mjs";
import { main, readRoomFile } from "./run.mjs";

const P1_ROWS = ROWS.filter((row) => !row.hcp).map((row) => row.id);
const HCP_ROWS = ROWS.filter((row) => row.hcp).map((row) => row.id);
const RUNG = fileURLToPath(new URL("..", import.meta.url));

/** A folder for one test, removed when it ends. */
function tempDir(t, prefix = "p1-exit-") {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function rowsOf(faults = {}, extra = {}) {
  const lab = fakeLab(faults);
  const rows = await runRows(lab.ctx(extra));
  const row = (id) => rows.find((r) => r.id === id);
  return { lab, rows, row, ...summarize(rows) };
}
const failing = (rows) => rows.filter((row) => row.status === FAIL).map((row) => row.id);

// ───────────────────────────────────────────────────────────────── the rows

test("code: a refusal's message goes beside its code, so a taskFailed says why", () => {
  const T = { type: ERROR_TYPE };
  assert.equal(code({ ok: true, message: "ignored" }), "ok");
  assert.equal(code({ ok: false, status: 422, ...T, code: "taskFailed", message: "this VTA holds no AuthorityCredential issued by room `did:webvh:r` to a persona you may act as" }), "error: http 422 taskFailed (this VTA holds no AuthorityCredential issued by room `did:webvh:r` to a persona you may act as)");
  assert.equal(code({ ok: false, status: 403, ...T, code: "rooms/keys/act:issuerNotPrincipal", message: "  `did:key:z` is not a member\n of room `r`  " }), "rooms/keys/act:issuerNotPrincipal (`did:key:z` is not a member of room `r`)");
  assert.equal(code({ ok: false, status: 500 }), "error: http 500");
  assert.equal(code({ ok: false, error: "fetch failed", message: "fetch failed" }), "no answer: fetch failed");
  assert.equal(code({ ok: false, status: 422, ...T, code: "taskFailed", message: "m".repeat(400) }).length, "error: http 422 taskFailed (".length + 240 + 1);
});

test("a lab that does all the plan asks passes every P1 row, and the HCP rows are NOT RUN, pending V1", async () => {
  const r = await rowsOf();
  for (const id of P1_ROWS) assert.equal(r.row(id).status, PASS, `${id}: ${JSON.stringify(r.row(id).evidence)}`);
  for (const id of HCP_ROWS) {
    assert.equal(r.row(id).status, NOT_RUN);
    assert.equal(r.row(id).why, HCP_PENDING);
  }
  assert.equal(r.exit, PASS);
  assert.equal(r.hcpExit, "NOT RUN");
  // The persona's context reaches the agent with a new session (the in-memory VTA, like VTI's, keeps a session's
  // contexts from its sign-in), so the add row signs it in again.
  assert.equal(r.row("add").evidence.theAgentSignsInAgain, true);
  // The agent is never a member, and it wrote as itself.
  assert.equal(r.row("member-list").evidence.theAgentIsAMember, false);
  assert.equal(r.row("mention-member").evidence.replyIsTheFixedReply, true);
  // The leaves minted before the revoke worked right after it, and were refused past their expiry.
  const tail = r.row("tail").evidence;
  assert.deepEqual(tail.workedRightAfterRevoke, { read: true, write: true });
  assert.ok(tail.probes > 20, `4 hours at 10 minutes: ${tail.probes} probes`);
  assert.ok(Date.parse(tail.finalProbe.at) > Date.parse(tail.leafValidUntil));
  assert.deepEqual(tail.refusedBeforeItsExpiry, { read: false, write: false });
});

/** Each way a lab could misbehave, and exactly the rows that must fail on it. */
const FAULTS = [
  [{ updateAddsRoomOpen: true }, ["add"]],
  [{ updateRenamesTheEntry: true }, ["add"]],
  [{ actServedToDelegate: true }, ["add"]],
  // A refusal by another code, or one that is not about this at all, is not the add row's refusal.
  [{ actRefusal: { status: 403, code: "rooms/keys/act:notFound" } }, ["add"]],
  [{ actRefusal: { status: 429, code: "rateLimited" } }, ["add"]],
  [{ tier: "attributed" }, ["add"]],
  [{ updateIgnoresCapabilities: true }, ["add", "member-list"]],
  [{ updateIgnoresAct: true }, ["add", "read", "write", "member-list", "revoke"]],
  [{ updateIgnoresKeys: true }, ["add", "read", "write", "member-list", "revoke"]],
  [{ leafLifetimeMs: 5 * 3600e3 }, ["read", "tail"]],
  [{ leafStatesNoExpiry: true }, ["read", "tail"]],
  [{ readLeafWrites: true }, ["write"]],
  [{ hostRecordsTheOwnerForTheAgent: true }, ["write", "mention-owner", "mention-member", "member-list"]],
  [{ hostRecordsTheMemberAsTheOwner: true }, ["mention-member"]],
  [{ hostRecordsTheOwnerAsTheMember: true }, ["read", "mention-owner"]],
  [{ agentMemoryReadsRefused: true }, ["revoke"]],
  [{ hostLosesInReplyTo: true }, ["mention-owner", "mention-member"]],
  [{ hostGarblesBodies: true }, ["read", "write", "mention-owner", "mention-member"]],
  [{ agentListedAsMember: true }, ["member-list"]],
  [{ memberListOmitsTheOwner: true }, ["member-list"]],
  // A list that does not answer is an error, never an empty list.
  [{ memberListFails: true }, ["member-list"]],
  [{ memberListOffersTheOwnerOnly: true }, ["member-list"]],
  [{ hostListFails: true }, ["read", "mention-owner", "mention-member", "member-list"]],
  [{ actGivesNoDocument: true }, ["read", "write", "member-list"]],
  [{ presentAfterRevoke: true }, ["revoke"]],
  // http 401 is the ended session only when the agent cannot act at all: a present that still works, or a memory read
  // that still works, with the other answering 401, fails.
  [{ presentAfterRevoke: true, readsAfterRevokeAnswer: { status: 401, typed: false } }, ["revoke"]],
  [{ presentAfterRevokeAnswers: { status: 401, typed: false }, revokeLeavesTheEntryListed: true }, ["revoke"]],
  [{ presentAfterRevokeAnswers: { status: 401, typed: false }, signInAfterRevokeAccepted: true }, ["revoke"]],
  // A rate limit, a 404 or a 5xx is not the refusal of a revoked agent.
  [{ presentAfterRevokeAnswers: { status: 429, code: "rateLimited" } }, ["revoke"]],
  [{ presentAfterRevokeAnswers: { status: 404, code: "notFound" } }, ["revoke"]],
  [{ presentAfterRevokeAnswers: { status: 403, code: "permissionDenied", typed: false } }, ["revoke"]],
  [{ readsAfterRevokeAnswer: { status: 404, code: "notFound" } }, ["revoke"]],
  [{ errorsAfterRevoke: true }, ["revoke"]],
  [{ revokeLeavesTheDevice: true }, ["revoke"]],
  [{ revokeLeavesTheEntryListed: true }, ["revoke"]],
  [{ signInAfterRevokeAccepted: true }, ["revoke"]],
  [{ signInAfterRevokeGetsNoAnswer: true }, ["revoke"]],
  [{ leafNeverExpires: true }, ["tail"]],
  [{ hostErrorsAfterExpiry: true }, ["tail"]],
  [{ registerRefused: true }, ["connect"]],
  [{ deviceKindIsNotAnAgent: true }, ["connect"]],
];

for (const [faults, rows] of FAULTS) {
  test(`a lab with ${JSON.stringify(faults)} fails ${rows.join(", ")} and no other row`, async () => {
    const r = await rowsOf(faults);
    assert.deepEqual(failing(r.rows).sort(), [...rows].sort(), JSON.stringify(r.rows.filter((row) => row.status !== PASS).map((row) => [row.id, row.status, row.evidence])));
    assert.equal(r.exit, FAIL);
    // A P1 fault never turns an HCP row to anything but NOT RUN.
    for (const id of HCP_ROWS) assert.equal(r.row(id).status, NOT_RUN);
  });
}

test("VTA 0.100: add is refused as issuerNotPrincipal, and a revoke ends the session (http 401), and both pass", async () => {
  const r = await rowsOf({ actRefusal: { status: 403, code: "rooms/keys/act:issuerNotPrincipal" }, presentAfterRevokeAnswers: { status: 401, typed: false }, readsAfterRevokeAnswer: { status: 401, typed: false } });
  for (const id of ["add", "revoke"]) assert.equal(r.row(id).status, PASS, `${id}: ${JSON.stringify(r.row(id).evidence)}`);
  assert.match(r.row("add").evidence.roomsKeysActByTheAgent, /^rooms\/keys\/act:issuerNotPrincipal/);
  assert.equal(r.row("revoke").evidence.theAgentsNextPresent, "error: http 401");
  assert.equal(r.row("revoke").evidence.theAgentsNextMemoryRead, "error: http 401");
});

test("the tail: a leaf the host stops serving before its expiry passes, and the evidence says it stopped early", async () => {
  const r = await rowsOf({ hostRefusesHeldLeavesAfterRevoke: true });
  assert.equal(r.row("tail").status, PASS);
  assert.deepEqual(r.row("tail").evidence.workedRightAfterRevoke, { read: false, write: false });
  assert.deepEqual(r.row("tail").evidence.refusedBeforeItsExpiry, { read: true, write: true });
});

test("the tail: without --tail it is NOT RUN, and the run is INCOMPLETE, not PASS", async () => {
  const r = await rowsOf({}, { tail: { enabled: false } });
  assert.equal(r.row("tail").status, NOT_RUN);
  assert.match(r.row("tail").why, /--tail/);
  assert.equal(r.exit, "INCOMPLETE");
  for (const id of P1_ROWS.filter((id) => id !== "tail")) assert.equal(r.row(id).status, PASS);
});

test("the tail: it probes at the interval asked, and stops once past the expiry and the grace", async () => {
  const r = await rowsOf({}, { tail: { enabled: true, intervalMs: 3600e3, graceMs: CLOCK_SLACK_MS } });
  const tail = r.row("tail").evidence;
  assert.equal(tail.probes, 6);
  assert.ok(Date.parse(tail.finalProbe.at) >= Date.parse(tail.leafValidUntil) + CLOCK_SLACK_MS);
  assert.equal(r.row("tail").status, PASS);
});

test("a row that throws fails; the administrator or the member not signing in fails every P1 row and runs no HCP row", async () => {
  const thrown = await rowsOf({ throws: ["device/list/0.3"] });
  assert.ok(failing(thrown.rows).includes("connect"));
  const noAdmin = await rowsOf({ adminCannotSignIn: true });
  for (const id of P1_ROWS.filter((id) => id !== "tail")) assert.equal(noAdmin.row(id).status, FAIL);
  assert.equal(noAdmin.row("tail").status, NOT_RUN);
  for (const id of HCP_ROWS) assert.equal(noAdmin.row(id).status, NOT_RUN);
  const lab = fakeLab();
  lab.entries.delete(lab.member.did);
  const rows = await runRows(lab.ctx());
  assert.match(rows[0].why, /the second member could not sign in/);
});

test("--only runs the rows named, and the result is INCOMPLETE", async () => {
  const r = await rowsOf({}, { only: ["connect", "add"] });
  assert.deepEqual(r.rows.map((row) => row.id), ["connect", "add"]);
  assert.equal(r.exit, "INCOMPLETE");
});

test("summarize: the HCP rows never change the P1 word, and FAIL beats INCOMPLETE beats PASS", () => {
  const all = (status, hcp = NOT_RUN) => ROWS.map((row) => ({ id: row.id, status: row.hcp ? hcp : status }));
  assert.equal(summarize(all(PASS)).exit, PASS);
  assert.equal(summarize(all(PASS)).hcpExit, "NOT RUN");
  assert.equal(summarize(all(PASS, FAIL)).exit, PASS);
  assert.equal(summarize(all(PASS, FAIL)).hcpExit, FAIL);
  assert.equal(summarize(all(PASS, PASS)).hcpExit, PASS);
  const oneNotRun = all(PASS).map((row) => (row.id === "tail" ? { ...row, status: NOT_RUN } : row));
  assert.equal(summarize(oneNotRun).exit, "INCOMPLETE");
  const failed = oneNotRun.map((row) => (row.id === "add" ? { ...row, status: FAIL } : row));
  assert.equal(summarize(failed).exit, FAIL);
  assert.equal(summarize([]).exit, "INCOMPLETE");
  assert.equal(summarize(all("MEASURED")).exit, "INCOMPLETE");
});

test("the handle and the fixed reply: §3.6's form, and the shared vector's English", () => {
  const vector = JSON.parse(readFileSync(new URL("../../../packages/core/src/modules/connected-agents/vectors/others-reply.json", import.meta.url), "utf8"));
  assert.equal(OTHERS_REPLY, vector.en);
  assert.match(handleOf("P1 exit agent!", "did:key:zA"), /^p1-exit-agent-[a-z2-7]{4}$/);
  assert.equal(handleOf("x", "did:key:zA"), handleOf("x", "did:key:zA"));
  assert.notEqual(handleOf("x", "did:key:zA"), handleOf("x", "did:key:zB"));
});

// ───────────────────────────────────────────────────────────────── the lab directory and the room file

test("the lab directory is P1_LAB_DIR, and P0_LAB_DIR is not read for it", (t) => {
  const root = tempDir(t);
  const home = join(root, "home");
  mkdirSync(join(home, "vti-stack"), { recursive: true });
  const lab = join(root, "lab");
  mkdirSync(lab);
  assert.throws(() => labDir({ P0_LAB_DIR: lab }, { homes: [home], variable: "P1_LAB_DIR" }), (e) => e instanceof Refusal && /P1_LAB_DIR is not set/.test(e.message));
  assert.throws(() => labDir({ P1_LAB_DIR: join(home, "vti-stack") }, { homes: [home], variable: "P1_LAB_DIR" }), /P1_LAB_DIR resolves to .*live shared stack's directory/);
  assert.equal(labDir({ P1_LAB_DIR: lab }, { homes: [home], variable: "P1_LAB_DIR" }), lab);
  // The P0 run's default is unchanged.
  assert.throws(() => labDir({}, { homes: [home] }), /P0_LAB_DIR is not set/);
});

/** A lab folder: a home with a live directory, the lab, the two seeds and a room file. */
function labFolder(t, room = {}) {
  const root = tempDir(t);
  const home = join(root, "home");
  const dir = join(root, "lab");
  mkdirSync(join(home, "vti-stack"), { recursive: true });
  mkdirSync(join(dir, "vta"), { recursive: true });
  writeFileSync(join(dir, "vta", "admin.seed"), "aa".repeat(32));
  writeFileSync(join(dir, "member.seed"), "bb".repeat(32));
  const lab = fakeLab();
  const roomFile = join(dir, "p1-room.json");
  const content = { ...lab.room, hostUrl: "http://127.0.0.1:8300", memberSeedFile: join(dir, "member.seed"), ...room };
  writeFileSync(roomFile, JSON.stringify(content));
  return { root, home, dir, roomFile, lab };
}

test("the room file: checked before anything is contacted", (t) => {
  const { dir, roomFile, root } = labFolder(t);
  assert.equal(readRoomFile(roomFile, dir).tier, "open");
  const write = (room) => {
    writeFileSync(roomFile, typeof room === "string" ? room : JSON.stringify({ ...JSON.parse(readFileSync(join(dir, "p1-room.json.base"), "utf8")), ...room }));
    return () => readRoomFile(roomFile, dir, { tunnels: ["rooms.lab.test"] });
  };
  writeFileSync(join(dir, "p1-room.json.base"), readFileSync(roomFile));
  assert.throws(write("not json"), /cannot be read as JSON/);
  assert.throws(write({ hostDid: "" }), /gives no hostDid/);
  assert.throws(write({ tier: "attributed" }), /open rooms only/);
  assert.throws(write({ memberPersonaDid: JSON.parse(readFileSync(join(dir, "p1-room.json.base"), "utf8")).ownerPersonaDid }), /one persona for the owner and the second member/);
  assert.throws(write({ tier: "private" }), /open rooms only/);
  assert.throws(write({ hostUrl: "https://rooms.example.org" }), /not loopback/);
  assert.throws(write({ hostUrl: "https://10.0.0.5" }), /not loopback/);
  assert.throws(write({ hostUrl: "https://mediator.ic3.dev." }), /VTA Farm/);
  assert.throws(write({ hostDid: "did:webvh:zX:rooms.keyring-vti-eu.example" }), /live shared stack/);
  assert.throws(write({ roomId: "did:webvh:zX:firstperson.dev" }), /Farm/);
  writeFileSync(join(root, "outside.seed"), "cc");
  assert.throws(write({ memberSeedFile: join(root, "outside.seed") }), /outside the lab directory/);
  assert.throws(write({ memberSeedFile: join(dir, "nowhere.seed") }), /not there/);
  // A listed tunnel host is callable (the control).
  assert.equal(write({ hostUrl: "https://rooms.lab.test" })().hostUrl, "https://rooms.lab.test");
});

// ───────────────────────────────────────────────────────────────── the run

/** The run against the in-memory lab: its client, the status scripts, the host, the clock and the exit are the test's. */
function realRun(t, faults = {}) {
  const folder = labFolder(t);
  const lab = fakeLab(faults);
  const ctx = lab.ctx();
  const exits = [];
  const logs = [];
  const execs = [];
  const exec = (script, args, options) => {
    execs.push({ script, env: options.env });
    if (script.endsWith("vta.sh")) return JSON.stringify({ baseUrl: "http://127.0.0.1:8100", vtaDid: "did:key:zVta", adminSeedFile: join(folder.dir, "vta", "admin.seed"), source: { version: "0.87.2", commit: "abcdef123456" } });
    throw Object.assign(new Error("no mediator"), { stderr: "not running" });
  };
  const go = (args = [], env = {}, io = {}) =>
    main(args, { P1_LAB_DIR: folder.dir, ...env }, {
      exec,
      homeDirs: [folder.home],
      client: async () => ({
        identityFromSeed: (seed) => (seed[0] === 0xaa ? lab.admin : lab.member),
        mintIdentity: ctx.mint,
        call: lab.vta.call,
        signIn: ({ identity }) => lab.vta.signIn(identity),
        trySignIn: ({ identity }) => lab.vta.trySignIn(identity),
      }),
      host: () => lab.host,
      now: ctx.now,
      sleep: lab.advance,
      exit: (status) => exits.push(status),
      log: (line) => logs.push(line),
      ...io,
    });
  const runDir = () => {
    const runs = join(folder.dir, "p1-exit");
    const [only] = readdirSync(runs);
    return join(runs, only);
  };
  return { ...folder, lab, exits, logs, execs, go, runDir };
}

test("main: a full run with --tail writes its three files, cleans up and exits 0; the HCP rows read NOT RUN", async (t) => {
  const r = realRun(t);
  assert.equal(await r.go(["--tail"]), 0);
  assert.deepEqual(r.exits, [0]);
  const result = JSON.parse(readFileSync(join(r.runDir(), "result.json"), "utf8"));
  assert.equal(result.exit, PASS);
  assert.equal(result.hcpExit, "NOT RUN");
  assert.equal(result.cleanupLeftSomething, false);
  assert.equal(result.lab.room.tier, "open");
  const md = readFileSync(join(r.runDir(), "rows.md"), "utf8");
  assert.match(md, /^# P1 lab run, protocol half .*: PASS/);
  assert.match(md, /HCP rows: NOT RUN \(pending VTI V1/);
  assert.doesNotMatch(md, /allProbes/);
  const cleanup = JSON.parse(readFileSync(join(r.runDir(), "cleanup.json"), "utf8"));
  assert.equal(cleanup.tool, "p1-exit");
  assert.equal(cleanup.subjects.length, 1);
  assert.deepEqual(cleanup.cleaned.left, []);
  // Nothing the run made is left on the VTA; the lab's own second member is untouched.
  assert.ok(!r.lab.entries.has(cleanup.subjects[0]));
  assert.ok(r.lab.entries.has(r.lab.member.did));
  // Every status script got the built environment, not the caller's.
  for (const { env } of r.execs) assert.deepEqual(Object.keys(env).sort(), ["LAB_DIR"]);
});

test("main: without --tail the run is INCOMPLETE (exit 3); a failed row exits 1", async (t) => {
  const r = realRun(t);
  assert.equal(await r.go([], { http_proxy: "http://proxy.example:3128" }), 3);
  for (const { env } of r.execs) assert.ok(!("http_proxy" in env));
  const failed = realRun(t, { agentListedAsMember: true });
  assert.equal(await failed.go(["--tail"]), 1);
});

test("main: a cleanup that leaves something exits 4, and the files say so", async (t) => {
  const r = realRun(t, { contextDeleteRefused: true });
  assert.equal(await r.go(["--tail"]), 4);
  const result = JSON.parse(readFileSync(join(r.runDir(), "result.json"), "utf8"));
  assert.equal(result.exit, PASS);
  assert.equal(result.cleanupLeftSomething, true);
  assert.equal(result.exitStatus, 4);
  assert.match(readFileSync(join(r.runDir(), "rows.md"), "utf8"), /cleanup left something/);
});

test("main: a dry run checks the room file and the lab, contacts nothing and writes nothing", async (t) => {
  const r = realRun(t);
  const before = readdirSync(r.dir).sort();
  const refuse = async () => {
    throw new Error("a dry run loads no client");
  };
  assert.equal(await r.go(["--dry-run", "--tail"], {}, { client: refuse, exec: () => assert.fail("a dry run starts no script") }), 0);
  assert.deepEqual(readdirSync(r.dir).sort(), before);
  assert.ok(r.logs.some((line) => /Would use the open room/.test(line)));
  assert.ok(r.logs.some((line) => /probe every 10 minutes/.test(line)));
  assert.ok(r.logs.some((line) => /^tail /.test(line)));
  // A bad room file is refused in a dry run as in a real one.
  writeFileSync(r.roomFile, JSON.stringify({ ...JSON.parse(readFileSync(r.roomFile, "utf8")), tier: "attributed" }));
  await assert.rejects(r.go(["--dry-run"], {}, { client: refuse }), /open rooms only/);
});

test("main: misuse is refused before anything is looked at", async (t) => {
  const r = realRun(t);
  for (const [args, pattern] of [
    [["--only"], /--only needs a value/],
    [["--cleanup", "--dry-run"], /--cleanup needs a value/],
    [["cleanup.json"], /unexpected argument/],
    [["--only", "nope"], /no such row/],
    [["--tail-interval-minutes", "0"], /from 1 to 60/],
    [["--tail-interval-minutes", "61"], /from 1 to 60/],
    [["--frobnicate"], /unknown argument/],
  ]) {
    await assert.rejects(r.go(args), (e) => e instanceof Refusal && pattern.test(e.message), args.join(" "));
  }
  assert.deepEqual(r.execs, []);
  await assert.rejects(r.go(["--dry-run"], { LAB_ALLOW_LIVE_DOMAINS: "1" }), /LAB_ALLOW_LIVE_DOMAINS/);
});

test("main: --cleanup takes only a file this tool wrote for this lab, and never one naming the administrator or the member", async (t) => {
  const r = realRun(t);
  const file = join(r.dir, "cleanup.json");
  const write = (manifest) => writeFileSync(file, JSON.stringify({ tool: "p1-exit", labDir: r.dir, vta: { vtaDid: "did:key:zVta" }, contexts: [], subjects: [], ...manifest }));
  write({ tool: "p0-exit" });
  await assert.rejects(r.go(["--cleanup", file]), /not a cleanup file this tool wrote/);
  write({ labDir: r.root });
  await assert.rejects(r.go(["--cleanup", file]), /written for the lab in/);
  write({ vta: { vtaDid: "did:key:zOther" } });
  await assert.rejects(r.go(["--cleanup", file]), /is for the VTA did:key:zOther/);
  write({ subjects: [r.lab.member.did], member: r.lab.member.did });
  await assert.rejects(r.go(["--cleanup", file]), /names the administrator or the room's second member/);
  write({ subjects: [r.lab.admin.did] });
  await assert.rejects(r.go(["--cleanup", file]), /names the administrator/);
  write({ subjects: ["did:key:zGone"] });
  assert.equal(await r.go(["--cleanup", file]), 0);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).cleaned.entriesAlreadyGone, 1);
});

test("the command line with no lab: refused with exit 2, and a dry run under a preload that throws on any connection", (t) => {
  const home = tempDir(t);
  const run = (args, env = {}) => spawnSync(process.execPath, ["p1-exit/run.mjs", ...args], { cwd: RUNG, env: { PATH: process.env.PATH, HOME: home, ...env }, encoding: "utf8" });
  const unset = run(["--dry-run"]);
  assert.equal(unset.status, 2);
  assert.match(unset.stderr, /P1_LAB_DIR is not set/);
  const { dir } = labFolder(t);
  const preload = join(home, "no-network.mjs");
  writeFileSync(preload, `import net from "node:net"; import cp from "node:child_process"; const no = () => { throw new Error("contacted"); }; net.connect = no; net.createConnection = no; globalThis.fetch = no; cp.spawn = no; cp.execFile = no; cp.execFileSync = no;`);
  const dry = spawnSync(process.execPath, ["--import", preload, "p1-exit/run.mjs", "--dry-run"], { cwd: RUNG, env: { PATH: process.env.PATH, HOME: home, P1_LAB_DIR: dir }, encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Nothing was contacted and nothing was written/);
});

test("rooms/keys/act/0.12 is asked with an unsigned document to the host, issued as the persona (VTI's shape, not { request })", () => {
  const room = { roomId: "did:webvh:Qm:room.example", hostDid: "did:webvh:Qh:host.example" };
  const sent = actRequest(room, "did:key:z6MkOwner", "rooms/records/put/0.5", { roomId: room.roomId, key: "k", cleartext: { body: "b" } }, Date.UTC(2026, 11, 1, 10, 0, 0, 123));
  assert.deepEqual(Object.keys(sent), ["document"]);
  const { document } = sent;
  assert.match(document.id, /^[0-9a-f-]{36}$/);
  assert.equal(document.type, "https://trusttasks.org/spec/rooms/records/put/0.5");
  assert.equal(document.recipient, room.hostDid);
  assert.equal(document.issuer, "did:key:z6MkOwner");
  assert.equal(document.issuedAt, "2026-12-01T10:00:00Z");
  assert.deepEqual(document.payload, { roomId: room.roomId, key: "k", cleartext: { body: "b" } });
  assert.equal("proof" in document, false);
  assert.equal("presentation" in document.payload, false);
});
