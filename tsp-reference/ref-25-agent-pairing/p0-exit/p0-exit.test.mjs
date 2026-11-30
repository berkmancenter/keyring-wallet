// The P0 lab run, offline: the guard, the rows against an in-memory lab, and the command line with no lab at all.
//
// The in-memory lab (fake-lab.mjs) does everything the plan asks of a VTA and says nothing about any real one. The
// rows are tested the way a row is trusted: that lab passes every judged row, and each way a lab could misbehave fails
// the row meant to catch it, and no other VTA row by accident.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeLab } from "./fake-lab.mjs";
import { addressableDid, callableUrl, deniedHost, homes, hostOfDid, inside, labDir, labEnv, noForeignMediator, outDir, Refusal, tunnelHosts } from "./guard.mjs";
import { code, enrolmentRefused, FAIL, isRefusal, MAILBOX_REFUSALS, MEASURED, NOT_COUNTED, NOT_COVERED, NOT_RUN, PASS, READ_PURPOSE, refusedWith, ROWS, runRows, same, signInRefused, signInWord, summarize } from "./rows.mjs";
import { cleanedAll, cleanUp, PLAYED_BY, rowsMarkdown } from "./run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const RUN = join(here, "run.mjs");
const statusOf = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.status]));
const run = async (faults, extra) => {
  const lab = fakeLab(faults);
  const rows = await runRows(lab.ctx(extra));
  return { lab, rows, status: statusOf(rows), row: (id) => rows.find((r) => r.id === id) };
};
const ALL = ROWS.map((row) => row.id);
const RECORDED = ROWS.filter((row) => row.measured).map((row) => row.id);
const JUDGED = ALL.filter((id) => !RECORDED.includes(id));
/** The judged rows that need only the VTA. */
const VTA_ROWS = JUDGED.filter((id) => id !== "chat" && id !== "mediator-refusals");

// ───────────────────────────────────────────────────────────────── the guard

/** A home folder with a live stack directory in it, the lab inside that, a lab elsewhere and links to each. */
function folders() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "p0-exit-")));
  const home = join(root, "home");
  mkdirSync(join(home, "vti-stack", "agent-connect-lab", "stack"), { recursive: true });
  mkdirSync(join(home, "vti-stack", "other"), { recursive: true });
  mkdirSync(join(root, "lab"), { recursive: true });
  writeFileSync(join(root, "a-file"), "");
  symlinkSync(join(home, "vti-stack"), join(root, "link-to-live"));
  symlinkSync(join(home, "vti-stack", "agent-connect-lab"), join(root, "link-to-lab"));
  symlinkSync(join(home, "vti-stack", "other"), join(root, "link-into-live"));
  return { root, home };
}

test("the lab directory: required, absolute, a directory, and never the live stack's", () => {
  const { root, home } = folders();
  const dir = (LAB_STACK_DIR, more = {}) => labDir({ LAB_STACK_DIR, ...more }, { homes: [home] });
  assert.throws(() => labDir({}, { homes: [home] }), (e) => e instanceof Refusal && /LAB_STACK_DIR is not set/.test(e.message));
  assert.throws(() => dir(""), Refusal);
  assert.throws(() => dir("lab"), /absolute/);
  assert.throws(() => dir(join(root, "nowhere")), /names no directory/);
  assert.throws(() => dir(join(root, "a-file")), /names no directory/);
  assert.throws(() => dir(join(home, "vti-stack")), /live shared stack's directory/);
  assert.throws(() => dir(`${join(home, "vti-stack")}/`), /live shared stack's directory/);
  // A link to the live stack does not pass.
  assert.throws(() => dir(join(root, "link-to-live")), /live shared stack's directory/);
  // Nor does a folder that holds it.
  assert.throws(() => dir(home), /contains the live shared stack's directory/);
  assert.throws(() => dir(root), /contains the live shared stack's directory/);
  // Inside the live directory, only ref-25's own lab folder is a lab: not a sibling, not a folder inside the lab, not a link to either.
  assert.throws(() => dir(join(home, "vti-stack", "other")), /inside the live shared stack's directory/);
  assert.throws(() => dir(join(home, "vti-stack", "agent-connect-lab", "stack")), /inside the live shared stack's directory/);
  assert.throws(() => dir(join(root, "link-into-live")), /inside the live shared stack's directory/);
  // The live stack's override is refused whatever it is set to, and whatever the directory.
  for (const value of ["1", "true", " 1", "0"]) assert.throws(() => dir(join(root, "lab"), { LAB_ALLOW_LIVE_DOMAINS: value }), /LAB_ALLOW_LIVE_DOMAINS/, value);
  // ref-25's own lab, a directory elsewhere, and a link to the lab.
  assert.equal(dir(join(home, "vti-stack", "agent-connect-lab")), join(home, "vti-stack", "agent-connect-lab"));
  assert.equal(dir(join(root, "lab")), join(root, "lab"));
  assert.equal(dir(join(root, "link-to-lab")), join(home, "vti-stack", "agent-connect-lab"));
});

test("the live directory spelled in another letter case is the live directory", (t) => {
  // As a volume that ignores letter case behaves: the path resolves to the spelling it was given, and it is one folder.
  const files = { "/h": 1, "/h/vti-stack": 2, "/h/vti-stack/agent-connect-lab": 3, "/elsewhere": 4 };
  const fold = (path) => path.toLowerCase().replace(/\/$/, "") || "/";
  const realpath = (path) => {
    if (!(fold(path) in files) && fold(path) !== "/") throw new Error("ENOENT");
    return path;
  };
  const stat = (path) => {
    if (fold(path) === "/") return { dev: 1, ino: 0, isDirectory: () => true };
    if (!(fold(path) in files)) throw new Error("ENOENT");
    return { dev: 1, ino: files[fold(path)], isDirectory: () => true };
  };
  const dir = (LAB_STACK_DIR) => labDir({ LAB_STACK_DIR }, { homes: ["/h"], realpath, stat });
  assert.throws(() => dir("/h/vti-stack"), /live shared stack's directory/);
  assert.throws(() => dir("/h/VTI-STACK"), /live shared stack's directory/);
  assert.throws(() => dir("/H/Vti-Stack"), /live shared stack's directory/);
  assert.throws(() => dir("/H"), /contains the live shared stack's directory/);
  assert.equal(dir("/h/VTI-STACK/Agent-Connect-Lab"), "/h/VTI-STACK/Agent-Connect-Lab");
  assert.equal(dir("/Elsewhere"), "/Elsewhere");
  // And for real, where the test's own volume ignores letter case (the default on a Mac).
  const { root, home } = folders();
  if (!existsSync(join(root, "HOME"))) return t.diagnostic("this volume tells letter cases apart: the real half is not run here");
  const real = (LAB_STACK_DIR) => labDir({ LAB_STACK_DIR }, { homes: [home] });
  assert.throws(() => real(join(home, "VTI-STACK")), /live shared stack's directory/);
  assert.throws(() => real(join(root, "HOME")), /contains the live shared stack's directory/);
  assert.throws(() => real(join(home, "vti-stack", "OTHER")), /inside the live shared stack's directory/);
});

test("the live directory is looked for under HOME and under the account's own home folder", () => {
  const { root, home } = folders();
  const elsewhere = join(root, "another-home");
  mkdirSync(join(elsewhere, "vti-stack"), { recursive: true });
  // With two home folders, the live directory under either is refused.
  for (const live of [home, elsewhere]) assert.throws(() => labDir({ LAB_STACK_DIR: join(live, "vti-stack") }, { homes: [home, elsewhere] }), /live shared stack's directory/);
  // The default is both: changing HOME adds a folder to look under, and never hides the account's own.
  const before = process.env.HOME;
  process.env.HOME = elsewhere;
  try {
    assert.ok(homes().includes(elsewhere));
    assert.ok(homes().includes(userInfo().homedir));
    assert.equal(homedir(), elsewhere);
  } finally {
    process.env.HOME = before;
  }
});

test("a mediator of the caller's naming is refused, and never passed on to a lab script", () => {
  assert.doesNotThrow(() => noForeignMediator({}));
  assert.doesNotThrow(() => noForeignMediator({ MEDIATOR_DID: "" }));
  assert.throws(() => noForeignMediator({ MEDIATOR_DID: "did:peer:2.x" }), /MEDIATOR_DID is set/);
  assert.throws(() => noForeignMediator({ MEDIATOR_MODE: "mailbox" }), /MEDIATOR_MODE is set/);
  assert.throws(() => noForeignMediator({ MEDIATOR_DID: "did:peer:2.x", MEDIATOR_MODE: "mailbox" }), /MEDIATOR_DID and MEDIATOR_MODE are set/);
  const child = labEnv({ PATH: "/bin", MEDIATOR_DID: "did:peer:2.x", MEDIATOR_MODE: "mailbox", MEDIATOR_SRC: "/src", LAB_DIR: "/another" }, "/lab");
  assert.deepEqual(child, { PATH: "/bin", MEDIATOR_SRC: "/src", LAB_DIR: "/lab" });
  // Every process the run starts gets that environment: none is started with the caller's own.
  const source = readFileSync(RUN, "utf8");
  const started = [...source.matchAll(/\b(execFileSync|spawnSync)\(([^\n]+)/g)].map((m) => m[2]);
  assert.equal(started.length, 3);
  for (const line of started) assert.match(line, /env: (lab\.)?childEnv\b/, line);
  assert.doesNotMatch(source, /env: (process\.env|env)\b/);
});

test("a URL the run would call: loopback, or a listed tunnel name; never the live stack, the Farm or a bare address", () => {
  for (const url of ["http://127.0.0.1:8161", "http://localhost:8161/x", "ws://127.0.0.1:7061/ws", "http://[::1]:8161"]) {
    assert.ok(callableUrl(url, "it"));
  }
  const denied = [
    "https://keyring-vti-vta.ngrok.app",
    "https://KEYRING-VTI-mediator.ngrok.app",
    "https://keyring-vti-vta.ngrok.app.",
    "https://eu.keyring-vti-vta.ngrok.app",
    "https://keyring-signin-portal.ngrok.app",
    "https://vtc-keyring-lab-community.ic3.dev",
    "https://mediator.ic3.dev/mediator/v1",
    "https://mediator.ic3.dev./mediator/v1",
    "wss://mediator.ic3.dev/ws",
    "https://ic3.dev",
    "https://webvh.firstperson.dev",
    "https://webvh.firstperson.dev.",
  ];
  for (const url of denied) {
    assert.throws(() => callableUrl(url, "it"), Refusal, url);
    // Listing a denied host does not allow it, in the spelling it is called by or without its trailing dot.
    const host = new URL(url).hostname.toLowerCase();
    for (const listed of [host, host.replace(/\.$/, ""), `${host.replace(/\.$/, "")}.`]) assert.throws(() => callableUrl(url, "it", { tunnels: tunnelHosts({ LAB_TUNNEL_HOSTS: listed }) }), /local lab only/, `${url} listed as ${listed}`);
  }
  assert.throws(() => callableUrl("https://quiet-river.trycloudflare.com", "it"), /not loopback/);
  assert.equal(callableUrl("https://quiet-river.trycloudflare.com", "it", { tunnels: ["quiet-river.trycloudflare.com"] }), "quiet-river.trycloudflare.com");
  assert.equal(callableUrl("https://quiet-river.trycloudflare.com./x", "it", { tunnels: tunnelHosts({ LAB_TUNNEL_HOSTS: "Quiet-River.trycloudflare.com." }) }), "quiet-river.trycloudflare.com");
  // The exact host, not one that ends with it or contains it.
  assert.throws(() => callableUrl("https://x.quiet-river.trycloudflare.com", "it", { tunnels: ["quiet-river.trycloudflare.com"] }), /not loopback/);
  assert.throws(() => callableUrl("https://notic3.dev.example", "it"), /not loopback/);
  // A bare address that is not loopback is refused even when listed: a tunnel is a name.
  for (const address of ["10.0.0.5", "192.168.1.20", "127.0.0.2", "0.0.0.0", "[fe80::1]"]) {
    assert.throws(() => callableUrl(`http://${address}:8161`, "it", { tunnels: [address, address.replace(/[[\]]/g, "")] }), /which is not loopback/, address);
  }
  assert.throws(() => callableUrl("http://localhost.:8161", "it"), /not loopback/);
  assert.throws(() => callableUrl("file:///etc/passwd", "it"), /not an http or WebSocket URL/);
  assert.throws(() => callableUrl("no url", "it"), /is not a URL/);
  assert.throws(() => callableUrl(undefined, "it"), /is not a URL/);
  assert.deepEqual(tunnelHosts({ LAB_TUNNEL_HOSTS: " A.example ,b.example.,," }), ["a.example", "b.example"]);
  assert.deepEqual(tunnelHosts({}), []);
  assert.equal(deniedHost("localhost"), undefined);
});

test("a DID the run would address: a DID, whose host is not a denied one", () => {
  assert.equal(hostOfDid("did:webvh:QmScid:localhost%3A8161"), "localhost");
  assert.equal(hostOfDid("did:webvh:QmScid:quiet-river.trycloudflare.com"), "quiet-river.trycloudflare.com");
  assert.equal(hostOfDid("did:web:example.org:path"), "example.org");
  assert.equal(hostOfDid("did:key:z6Mk"), undefined);
  assert.equal(hostOfDid("did:peer:2.Vz6Mk"), undefined);
  assert.ok(addressableDid("did:webvh:QmScid:localhost%3A8161", "it"));
  assert.equal(addressableDid("did:key:z6Mk", "it"), undefined);
  assert.throws(() => addressableDid("did:webvh:QmScid:vtc-keyring-lab-community.ic3.dev", "it"), /VTA Farm/);
  assert.throws(() => addressableDid("did:webvh:QmScid:mediator.ic3.dev.", "it"), /VTA Farm/);
  assert.throws(() => addressableDid("did:webvh:QmScid:MEDIATOR.IC3.DEV%3A443", "it"), /VTA Farm/);
  assert.throws(() => addressableDid("did:webvh:QmScid:webvh.firstperson.dev.", "it"), /Farm's/);
  assert.throws(() => addressableDid("did:webvh:QmScid:keyring-vti-vta.ngrok.app", "it"), /live shared stack/);
  assert.throws(() => addressableDid("did:web:keyring-vti-vta.ngrok.app", "it"), Refusal);
  // A status file with no DID does not get past the guard.
  for (const missing of [undefined, null, "", "localhost", 7]) assert.throws(() => addressableDid(missing, "the lab VTA's DID"), /is not a DID/, String(missing));
});

test("where the run's files go: inside the lab, or anywhere but the live stack's directory", () => {
  const { root, home } = folders();
  const lab = join(home, "vti-stack", "agent-connect-lab");
  const to = (given, labDirectory = lab) => outDir(given, labDirectory, { homes: [home] });
  assert.equal(to(join(lab, "p0-exit", "run-1")), join(lab, "p0-exit", "run-1"));
  assert.equal(to(join(root, "results", "new")), join(root, "results", "new"));
  assert.throws(() => to(join(home, "vti-stack")), /--out .* live shared stack's directory/);
  assert.throws(() => to(join(home, "vti-stack", "p0", "new")), /live shared stack's directory/);
  assert.throws(() => to(join(root, "link-to-live", "new")), /live shared stack's directory/);
  // A lab elsewhere does not make the live directory writable.
  assert.throws(() => to(join(home, "vti-stack", "other"), join(root, "lab")), /live shared stack's directory/);
  assert.equal(to(join(root, "lab", "out"), join(root, "lab")), join(root, "lab", "out"));
});

test("inside: a path under a directory, and not the directory itself or a sibling", () => {
  assert.equal(inside("/lab", "/lab/vta/admin-seed.hex"), true);
  assert.equal(inside("/lab", "/lab"), false);
  assert.equal(inside("/lab", "/lab-other/vta/admin-seed.hex"), false);
  assert.equal(inside("/lab", "/elsewhere/admin-seed.hex"), false);
});

// ───────────────────────────────────────────────────────────────── what a refusal is

test("a refusal is a Trust Task error with a code on a 4xx status; a failure, or no answer, is an error", () => {
  const refusal = { ok: false, status: 422, code: "vta/memory/get:contextForbidden" };
  assert.equal(isRefusal(refusal), true);
  assert.equal(isRefusal({ ok: false, status: 403, code: "permissionDenied" }), true);
  for (const not of [
    { ok: true, status: 200 },
    { ok: false, status: 500, code: "vta/memory/get:contextForbidden" },
    { ok: false, status: 500 },
    { ok: false, status: 422 },
    { ok: false, status: 422, code: "" },
    { ok: false, status: 422, code: "taskFailed" },
    { ok: false, status: 400, code: "malformedRequest" },
    { ok: false, status: 400, code: "unsupportedType" },
    { ok: false, code: "permissionDenied" },
    { ok: false, error: "fetch failed" },
    undefined,
  ]) {
    assert.equal(isRefusal(not), false, JSON.stringify(not));
  }
  assert.equal(refusedWith(refusal, "contextForbidden"), true);
  assert.equal(refusedWith(refusal, "purposeNotGranted", "contextForbidden"), true);
  assert.equal(refusedWith(refusal, "purposeNotGranted"), false);
  assert.equal(refusedWith({ ok: false, status: 422, code: "vta/memory/get:notContextForbidden" }, "ContextForbidden"), false);
  assert.equal(refusedWith({ ok: false, status: 500, code: "vta/memory/get:contextForbidden" }, "contextForbidden"), false);
  // A new enrolment: refused outright, or the task failing because the key has none pending. No other failed task.
  assert.equal(enrolmentRefused({ ok: false, status: 403, code: "permissionDenied" }), true);
  assert.equal(enrolmentRefused({ ok: false, status: 422, code: "taskFailed", message: "task failed: not found: device/register:noPendingEnrolment — DID did:key:z" }), true);
  assert.equal(enrolmentRefused({ ok: false, status: 422, code: "taskFailed", message: "task failed: storage unavailable" }), false);
  assert.equal(enrolmentRefused({ ok: false, status: 500, code: "taskFailed", message: "device/register:noPendingEnrolment" }), false);
  assert.equal(enrolmentRefused({ ok: true, status: 200 }), false);
  // The words the evidence carries tell the three apart.
  assert.equal(code({ ok: true }), "ok");
  assert.equal(code(refusal), "vta/memory/get:contextForbidden");
  assert.equal(code({ ok: false, status: 500 }), "error: http 500");
  assert.equal(code({ ok: false, status: 422, code: "taskFailed", message: "x" }), "error: http 422 taskFailed");
  assert.equal(code({ ok: false, status: 422, code: "taskFailed", message: "device/register:noPendingEnrolment" }), "taskFailed (device/register:noPendingEnrolment)");
  assert.equal(code({ ok: false, error: "fetch failed" }), "no answer: fetch failed");
  assert.equal(code(undefined), "no answer");
  // A sign-in that got no answer is not a refused sign-in, and its word says so.
  assert.equal(signInRefused({ ok: false, status: 403, code: "permissionDenied", error: "auth/authenticate refused" }), true);
  assert.equal(signInRefused({ ok: false, error: "fetch failed" }), false);
  assert.equal(signInRefused({ ok: true }), false);
  assert.equal(signInWord({ ok: false, status: 403, code: "permissionDenied" }), "refused: permissionDenied");
  assert.equal(signInWord({ ok: false, error: "fetch failed" }), "no answer: fetch failed");
  assert.equal(signInWord({ ok: true }), "ok");
});

// ───────────────────────────────────────────────────────────────── the rows

test("a lab that does all the plan asks passes every judged row, and the run is a PASS", async () => {
  const { rows, status, row, lab } = await run();
  assert.deepEqual(Object.keys(status), ALL);
  assert.equal(ALL.length, 12);
  assert.deepEqual(RECORDED, ["revoke-open-session", "expiry-sign-in"]);
  for (const id of JUDGED) assert.equal(status[id], PASS, `${id}: ${JSON.stringify(row(id))}`);
  for (const id of RECORDED) assert.equal(status[id], MEASURED, id);
  assert.deepEqual(summarize(rows), { summary: { rows: 12, pass: 10, fail: 0, notRun: 0, notCounted: 0, measured: 2 }, exit: PASS });
  // The evidence a companion would cite.
  assert.equal(row("revoke").evidence.revokingTheStaleKey, "acl/revoke:subjectNotPresent");
  assert.deepEqual(row("revoke").evidence.theAgentsNextReads, { memoryGet: "vta/memory/get:purposeNotGranted", memoryListWithValues: "vta/memory/list:purposeNotGranted" });
  assert.equal(row("revoke").evidence.aNewEnrolment, "taskFailed (device/register:noPendingEnrolment)");
  assert.equal(row("revoke").evidence.signInAgain, "refused: permissionDenied");
  assert.deepEqual(row("revoke").evidence.memoryBeforeRevoke, { put: "ok", get: "ok", listWithValues: "ok" });
  assert.equal(row("memory-outside").evidence.put, "vta/memory/put:contextForbidden");
  assert.equal(row("memory-inside").evidence.getNamingNoPurpose, "vta/memory/get:purposeNotGranted");
  assert.equal(row("grant-4h").evidence.lifetimeSecondsByTheVtasStamp, 4 * 3600);
  assert.equal(row("keep-connected").evidence.expiresAtAfter, null);
  assert.equal(row("mediator-refusals").evidence.mediatorConfiguration, "mailbox");
  assert.deepEqual(row("revoke-open-session").evidence.answeredOk, []);
  assert.deepEqual(row("expiry").evidence.memoryAfterExpiry, { get: "permissionDenied", put: "permissionDenied" });
  assert.equal(row("expiry-sign-in").evidence.signInAfterExpiry, "refused: permissionDenied");
  // The expiry row waited the entry out before it looked.
  assert.ok(Date.parse(row("expiry").evidence.checkedAt) > Date.parse(row("expiry").evidence.expiresAtSent));
  // Every read the agent makes names the purpose, except the two that test a read without one.
  const reads = lab.calls.filter((c) => c.by !== "did:key:zAdmin" && (c.path === "vta/memory/get/0.2" || (c.path === "vta/memory/list/0.3" && c.payload.includeValues !== false)));
  assert.equal(reads.filter((c) => c.payload.purpose !== READ_PURPOSE).length, 2);
  // Nothing is made before it is written down for the cleanup: every granted subject and every memory is recorded.
  const recorded = (kind) => lab.created.filter((c) => c.kind === kind).map((c) => c.value);
  for (const call of lab.calls.filter((c) => c.path === "acl/grant/0.3")) assert.ok(recorded("subject").includes(call.payload.entry.subject));
  for (const call of lab.calls.filter((c) => c.path === "acl/swap-key/0.1")) assert.ok(recorded("subject").includes(call.payload.newSubject));
  for (const call of lab.calls.filter((c) => c.path === "vta/contexts/create/1.0")) assert.ok(recorded("context").includes(call.payload.id));
  assert.equal(recorded("mediatorAccount").length, 2);
  assert.equal(recorded("device").length, 1);
});

test("the entry the owner grants is the one Keyring grants: one memory, no key use, two purposes, 4 hours", async () => {
  const { lab } = await run();
  const [first] = lab.calls.filter((c) => c.path === "acl/grant/0.3");
  const { entry } = first.payload;
  assert.equal(entry.role, "application");
  assert.equal(entry.act.contexts.length, 1);
  assert.deepEqual(entry.keys, { scope: "none" });
  assert.deepEqual(entry.capabilities.grants.map((g) => g.capability), ["memory-read", "memory-write"]);
  assert.deepEqual(entry.purposes, { scope: "listed", purposes: ["personalisation", "taskExecution"] });
  assert.equal(Date.parse(entry.expiresAt) - Date.parse("2026-11-30T12:00:00Z"), 4 * 3600e3);
});

test("an entry is compared as data: the order of its members does not matter, the order of a list does", () => {
  assert.equal(same({ scope: "listed", purposes: ["a", "b"] }, { purposes: ["a", "b"], scope: "listed" }), true);
  assert.equal(same({ a: { x: 1, y: [{ p: 1, q: 2 }] } }, { a: { y: [{ q: 2, p: 1 }], x: 1 } }), true);
  assert.equal(same({ purposes: ["a", "b"] }, { purposes: ["b", "a"] }), false);
  assert.equal(same({ a: 1 }, { a: 1, b: undefined }), true);
  assert.equal(same({ a: 1 }, { a: 2 }), false);
});

test("a recorded row is never judged: what it records, and its failing to finish, never turn the run", async () => {
  const served = await run({ openSessionWritesServedAfterRevoke: true });
  assert.equal(served.status["revoke-open-session"], MEASURED);
  assert.deepEqual(served.row("revoke-open-session").evidence.answeredOk, ["memoryPut", "memoryDelete", "memoryListWithoutValues"]);
  assert.equal(served.row("revoke-open-session").evidence.theWriteIsInTheMemory, true);
  assert.equal(typeof served.row("revoke-open-session").evidence.thatSessionEndsAt, "string");
  assert.match(served.row("revoke-open-session").why, /under measurement.*does not count/);
  // The judged revoke row asks for the reads, the sign-in and the enrolment, and those are refused here.
  assert.equal(served.status.revoke, PASS);
  assert.equal(summarize(served.rows).exit, PASS);

  for (const faults of [{ expiryNotEnforcedAtSignIn: true }, { signInAfterExpiryGetsNoAnswer: true }]) {
    const signIn = await run(faults);
    assert.equal(signIn.status["expiry-sign-in"], MEASURED);
    assert.equal(signIn.row("expiry-sign-in").evidence.signInAfterExpiry, faults.expiryNotEnforcedAtSignIn ? "ok" : "no answer: fetch failed");
    assert.match(signIn.row("expiry-sign-in").why, /step 7\.28's words are about the agent's next memory call/);
    // Step 7.28 asks for the memory call, and that is refused here: the row and the run pass.
    assert.equal(signIn.status.expiry, PASS);
    assert.equal(summarize(signIn.rows).exit, PASS);
  }

  // A recorded row that cannot finish is NOT RUN. It does not fail the run, and the run is then not a PASS either.
  const thrown = await run({ throws: ["vta/memory/delete/0.3"] });
  assert.equal(thrown.status.revoke, PASS);
  assert.equal(thrown.status["revoke-open-session"], NOT_RUN);
  assert.match(thrown.row("revoke-open-session").evidence.error, /connection was reset/);
  assert.equal(summarize(thrown.rows).summary.fail, 0);
  assert.equal(summarize(thrown.rows).exit, "INCOMPLETE");
  // The control: a judged row that cannot finish is a FAIL.
  const judged = await run({ throws: ["acl/update/0.3"] });
  assert.equal(judged.status.extend, FAIL);
  assert.equal(summarize(judged.rows).exit, FAIL);
});

/**
 * Each way the lab could misbehave: the rows that must fail for it, and the rows that cannot then be judged
 * (`<row>:NOT RUN`). Every other VTA row must still pass.
 */
const FAULTS = [
  [{ outsideAllowed: ["put"] }, ["memory-outside"]],
  [{ outsideAllowed: ["get"] }, ["memory-outside"]],
  [{ outsideAllowed: ["list"] }, ["memory-outside"]],
  // Refused, with another code than the one for a memory outside the set.
  [{ outsideRefusedForAnotherReason: true }, ["memory-outside"]],
  [{ readsNotPurposeBound: true }, ["memory-inside"]],
  [{ readsServeNoPurpose: true }, ["memory-inside"]],
  [{ readsServeAnyNamedPurpose: true }, ["memory-inside"]],
  [{ revokeDoesNotRemove: true }, ["revoke"]],
  [{ revokeOfAStaleKeyAnswersOk: true }, ["revoke"]],
  [{ revokeOfAStaleKeyFails: true }, ["revoke"]],
  [{ revokeLeavesTheDevice: true }, ["revoke"]],
  // Dead in every way but one: still listed.
  [{ revokeLeavesTheEntryListed: true }, ["revoke"]],
  [{ openSessionReadsServedAfterRevoke: true }, ["revoke"]],
  [{ openSessionGetServedAfterRevoke: true }, ["revoke"]],
  [{ openSessionListServedAfterRevoke: true }, ["revoke"]],
  [{ enrolmentAcceptedAfterRevoke: true }, ["revoke"]],
  [{ enrolmentFailsForAnotherReason: true }, ["revoke"]],
  [{ signInAfterRevokeAccepted: true }, ["revoke"]],
  [{ signInWithASwappedOutKeyAccepted: true }, ["revoke"]],
  // Errors where the plan asks for refusals: a 500 on each call, and a sign-in that gets no answer.
  [{ errorsAfterRevoke: true }, ["revoke"]],
  [{ signInAfterRevokeGetsNoAnswer: true }, ["revoke"]],
  // A list that does not answer is not an empty list.
  [{ listsFailAfterRevoke: true }, ["revoke", "revoke-open-session:NOT RUN"]],
  [{ swapDropsTheExpiry: true }, ["connect", "grant-4h"]],
  [{ swapKeepsTheOldEntry: true }, ["connect", "revoke"]],
  // The device names a key that holds no entry, so the entry cannot be read back by it: the 4-hour row has nothing to judge.
  // The revoke then names that old key, removes nothing, and leaves no revoked session to record.
  [{ deviceListNamesAnOldKey: true }, ["connect", "revoke", "grant-4h:NOT RUN", "revoke-open-session:NOT RUN"]],
  // The device names another key that holds the very same entry: only "the device names the agent's key" can tell.
  [{ deviceListNamesATwin: true }, ["connect", "revoke"]],
  // An expiry the VTA moved an hour on: the entry is not the one sent, and the short-lived agent is still live when looked at.
  [{ grantRewritesExpiry: true }, ["connect", "grant-4h", "expiry"]],
  // Half a minute on: inside the two minutes the lifetime allows, so only the string itself can tell.
  [{ grantShiftsExpiryMs: 30000 }, ["connect", "grant-4h", "expiry"]],
  // The string is the one sent, and by the VTA's own stamp the entry lives 5 hours.
  [{ createdAtIsAnHourEarly: true }, ["grant-4h"]],
  [{ grantDropsAPurpose: true }, ["connect"]],
  // `acl/show` and `acl/list` disagreeing is caught wherever the two are compared.
  [{ showDiffersFromList: true }, ["connect", "extend", "keep-connected"]],
  [{ deviceKindIsNotAnAgent: true }, ["connect"]],
  [{ extendIgnored: true }, ["extend"]],
  [{ extendRenamesTheEntry: true }, ["extend"]],
  [{ nullDoesNotClear: true }, ["keep-connected"]],
  [{ clearRefused: true }, ["keep-connected"]],
  [{ clearRenamesTheEntry: true }, ["keep-connected"]],
  [{ openSessionServedAfterExpiry: true }, ["expiry"]],
  [{ openSessionReadServedAfterExpiry: true }, ["expiry"]],
  [{ openSessionWriteServedAfterExpiry: true }, ["expiry"]],
  [{ errorsAfterExpiry: true }, ["expiry"]],
];
for (const [faults, failing] of FAULTS) {
  test(`a lab where ${JSON.stringify(faults)} fails ${failing.filter((id) => !id.includes(":")).join(" and ")}, and only that`, async () => {
    const { rows, status, row } = await run(faults);
    for (const id of [...VTA_ROWS, ...RECORDED]) {
      const want = failing.includes(id) ? FAIL : failing.includes(`${id}:NOT RUN`) ? NOT_RUN : RECORDED.includes(id) ? MEASURED : PASS;
      assert.equal(status[id], want, `${id}: ${JSON.stringify(row(id))}`);
    }
    assert.equal(summarize(rows).exit, FAIL);
  });
}

test("an error where a refusal is asked for is told apart in the evidence, and with its control", async () => {
  // The control: a lab that leaves the device behind fails revoke. The same lab, with the lists failing after the
  // revoke so the device cannot be seen, fails it too: a list that did not answer is not read as an empty one.
  assert.equal((await run({ revokeLeavesTheDevice: true })).status.revoke, FAIL);
  const hidden = await run({ revokeLeavesTheDevice: true, listsFailAfterRevoke: true });
  assert.equal(hidden.status.revoke, FAIL);
  assert.match(hidden.row("revoke").evidence.error, /(acl|device)\/list\/0\.[34] gave no list: error: http 500/);
  // The control: a lab that serves the reads and accepts the sign-in after a revoke fails revoke. With a 500 on each
  // of those calls, and no answer to the sign-in, it fails too, and the evidence says error, never a refusal's code.
  assert.equal((await run({ openSessionReadsServedAfterRevoke: true, signInAfterRevokeAccepted: true })).status.revoke, FAIL);
  const errors = await run({ errorsAfterRevoke: true, signInAfterRevokeGetsNoAnswer: true });
  assert.equal(errors.status.revoke, FAIL);
  assert.deepEqual(errors.row("revoke").evidence.theAgentsNextReads, { memoryGet: "error: http 500", memoryListWithValues: "error: http 500" });
  assert.equal(errors.row("revoke").evidence.aNewEnrolment, "error: http 500");
  assert.equal(errors.row("revoke").evidence.signInAgain, "no answer: fetch failed");
  assert.equal(errors.row("revoke").evidence.signInWithTheStaleKey, "no answer: fetch failed");
  // The same for expiry: a 500 after the wait is not the refusal the plan asks for.
  const afterExpiry = await run({ errorsAfterExpiry: true });
  assert.equal(afterExpiry.status.expiry, FAIL);
  assert.deepEqual(afterExpiry.row("expiry").evidence.memoryAfterExpiry, { get: "error: http 500", put: "error: http 500" });
  assert.match(afterExpiry.row("expiry").why, /^§7\.28: a temporary agent past its expiry is refused at its next memory call$/);
});

test("a refused or ignored clear names the plan's fallback", async () => {
  for (const faults of [{ nullDoesNotClear: true }, { clearRefused: true }]) {
    const { row } = await run(faults);
    assert.match(row("keep-connected").why, /fallback \(§7\.28\).*not offered/);
  }
});

test("rows that need a connected agent are NOT RUN when connect leaves none, never passed", async () => {
  const { status, rows } = await run({ registerRefused: true });
  assert.equal(status.connect, FAIL);
  for (const id of ["memory-inside", "memory-outside", "extend", "keep-connected", "revoke", "revoke-open-session"]) assert.equal(status[id], NOT_RUN, id);
  assert.equal(summarize(rows).exit, FAIL);
});

test("a memory write that fails is a failed row, not an error that stops the run", async () => {
  const { status, row } = await run({ putFails: true });
  assert.equal(status["memory-inside"], FAIL);
  assert.equal(row("memory-inside").evidence.put, "error: http 500");
  assert.equal(status["memory-outside"], FAIL);
  assert.equal(Object.keys(status).length, ALL.length);
});

test("the administrator refused at the lab VTA fails every judged VTA row, and nothing is recorded", async () => {
  const { status, rows } = await run({ adminCannotSignIn: true });
  for (const id of VTA_ROWS) assert.equal(status[id], FAIL, id);
  for (const id of [...RECORDED, "chat", "mediator-refusals"]) assert.equal(status[id], NOT_RUN, id);
  assert.equal(summarize(rows).exit, FAIL);
});

for (const faults of [{ chatDropsDelivery: true }, { chatWrongSender: true }, { chatLosesTheThread: true }, { chatGarblesText: true }, { selfGrantRefused: true }, { selfGrantUnconfirmed: true }, { chatCannotAttach: true }]) {
  test(`a mediator where ${JSON.stringify(faults)} fails the chat row`, async () => {
    const { status } = await run(faults);
    assert.equal(status.chat, FAIL);
    for (const id of VTA_ROWS) assert.equal(status[id], PASS, id);
  });
}

test("the mediator's refusals: counted on 'mailbox' only, and the configuration found is in the evidence", async () => {
  for (const mode of ["open", "deny"]) {
    const { rows, row } = await run({ mediatorMode: mode });
    assert.equal(row("mediator-refusals").status, NOT_COUNTED);
    assert.equal(row("mediator-refusals").evidence.mediatorConfiguration, mode);
    assert.match(row("mediator-refusals").why, new RegExp(`'${mode}' configuration.*'mailbox'`));
    // Every other row passed, and the run is still not a P0 exit.
    assert.deepEqual(summarize(rows), { summary: { rows: 12, pass: 9, fail: 0, notRun: 0, notCounted: 1, measured: 2 }, exit: "INCOMPLETE" });
  }
});

test("the mediator's refusals fail when a case differs from the recording, and when the recording itself is wrong", async () => {
  const differs = await run({ mediatorCaseDiffers: "never-seen/session" });
  assert.equal(differs.status["mediator-refusals"], FAIL);
  assert.deepEqual(differs.row("mediator-refusals").evidence.differing, ["never-seen/session"]);
  // A recording re-made to agree with a mediator that delivers to an unknown key: nothing "differs", and it still fails.
  const agrees = await run({ recordingAgreesWithADifference: "never-seen/session" });
  assert.deepEqual(agrees.row("mediator-refusals").evidence.differing, []);
  assert.equal(agrees.status["mediator-refusals"], FAIL);
  assert.equal(agrees.row("mediator-refusals").evidence.refusals["never-seen/session"].holds, false);
  assert.equal((await run({ mediatorCasesError: true })).status["mediator-refusals"], FAIL);
  // A case the row does not name, differing from its recording: the comparison alone fails it.
  const other = await run({ mediatorCaseDiffers: "second-socket" });
  assert.deepEqual(other.row("mediator-refusals").evidence.differing, ["second-socket"]);
  assert.ok(Object.values(other.row("mediator-refusals").evidence.refusals).every((r) => r.holds));
  assert.equal(other.status["mediator-refusals"], FAIL);
});

test("the refusals the row names are the ones the rung's mailbox recording holds", () => {
  const recorded = JSON.parse(readFileSync(join(here, "..", "fixtures", "recorded-mailbox.json"), "utf8")).cases;
  for (const refusal of MAILBOX_REFUSALS) assert.equal(refusal.holds(recorded[refusal.id]), true, refusal.id);
  // And the no-session one does not hold on the open configuration's recording, which is why the row asks for mailbox.
  const open = JSON.parse(readFileSync(join(here, "..", "fixtures", "recorded-open.json"), "utf8")).cases;
  assert.equal(MAILBOX_REFUSALS.find((r) => r.id === "live/none").holds(open["live/none"]), false);
});

test("with no mediator the two mediator rows are NOT RUN and the run is INCOMPLETE, never a PASS", async () => {
  const { status, rows } = await run({ noMediator: true });
  assert.equal(status.chat, NOT_RUN);
  assert.equal(status["mediator-refusals"], NOT_RUN);
  for (const id of VTA_ROWS) assert.equal(status[id], PASS, id);
  assert.equal(summarize(rows).exit, "INCOMPLETE");
});

test("--only runs the rows named, and a part of the run is INCOMPLETE even when it all passed", async () => {
  const { status, rows } = await run({}, { only: ["connect", "revoke"] });
  assert.deepEqual(status, { connect: PASS, revoke: PASS });
  assert.equal(summarize(rows).exit, "INCOMPLETE");
});

// ───────────────────────────────────────────────────────────────── cleanup

test("cleanup removes what the list names, looks again, and never reads a list that did not answer as empty", async () => {
  const made = async (faults) => {
    const lab = fakeLab(faults);
    const A = lab.vta.signIn(lab.admin);
    const manifest = { tool: "p0-exit", contexts: ["keyring-memory-a", "keyring-memory-gone"], subjects: ["did:key:zOne", "did:key:zGone"], devices: [], mediatorAccounts: ["did:key:zChat"] };
    lab.vta.call(A, "vta/contexts/create/1.0", { id: "keyring-memory-a", name: "a" });
    lab.vta.call(A, "acl/grant/0.3", { entry: { subject: "did:key:zOne", role: "application", act: { scope: "contexts", contexts: ["keyring-memory-a"] }, purposes: { scope: "listed", purposes: ["taskExecution"] } } });
    const registered = lab.vta.call(lab.vta.signIn({ did: "did:key:zOne" }), "device/register/0.2", { consumerKind: { kind: "service", serviceKind: "aiAgent" } });
    manifest.devices.push(registered.payload.binding.deviceId);
    return { lab, manifest };
  };
  const clean = await made();
  const done = await cleanUp(clean.lab.vta, clean.lab.admin, clean.manifest);
  assert.deepEqual(done, { entriesRemoved: 1, entriesAlreadyGone: 1, contextsRemoved: 1, contextsAlreadyGone: 1, left: [], mediatorAccountsLeft: 1 });
  assert.equal(cleanedAll(done), true);
  assert.equal(clean.lab.entries.size, 0);
  assert.equal(clean.lab.contexts.size, 0);
  // A list that does not answer: an error, never "everything already gone".
  const unlisted = await made({ listsFail: true });
  await assert.rejects(() => cleanUp(unlisted.lab.vta, unlisted.lab.admin, unlisted.manifest), /acl\/list\/0\.4 gave no list: error: http 500/);
  assert.equal(unlisted.lab.entries.size, 1);
  // What could not be removed, and a device that stayed, are named in `left`, and the cleanup is then not complete.
  const stuck = await made({ contextDeleteRefused: true, revokeLeavesTheDevice: true });
  const left = await cleanUp(stuck.lab.vta, stuck.lab.admin, stuck.manifest);
  assert.deepEqual(left.left, [{ context: "keyring-memory-a", why: "vta/contexts/delete:notEmpty" }, { device: stuck.manifest.devices[0], why: "still listed" }]);
  assert.equal(cleanedAll(left), false);
  assert.equal(cleanedAll({ error: "x" }), false);
  assert.equal(cleanedAll(undefined), false);
});

// ───────────────────────────────────────────────────────────────── what the run writes and says

test("rows.md states who played whom, carries every row with its evidence, and lists what is not covered", async () => {
  const { rows } = await run({ mediatorMode: "open" });
  const { summary, exit } = summarize(rows);
  const text = rowsMarkdown({ runId: "r1", ranAt: "2026-11-30T12:00:00.000Z", exit, summary, rows, lab: { vta: { source: { version: "0.0.0", commit: "aaaaaaaaaaaa" } }, mediator: { mode: "open", source: { version: "0.53.0", commit: "f6ed8159abbbb" } } } });
  assert.ok(text.includes(PLAYED_BY));
  assert.match(PLAYED_BY, /administrator key/);
  assert.match(PLAYED_BY, /does not prove the phone's code path/);
  assert.match(text, /INCOMPLETE/);
  assert.match(text, /\*\*NOT COUNTED\*\*: the mediator is in the 'open' configuration/);
  for (const row of ROWS) assert.ok(text.includes(row.title.replace(/\|/g, "\\|")), row.id);
  for (const line of NOT_COVERED) assert.ok(text.includes(line));
  assert.match(NOT_COVERED.join(" "), /pairing number and the biometric/);
  assert.match(text, /9 passed, 0 failed, 0 not run, 1 not counted, 2 recorded and not judged, of 12 rows/);
  assert.match(text, /\*\*MEASURED\*\*: the plan lists/);
});

test("the sources read only the lab's own variables, and nothing of the app", () => {
  const allowed = new Set(["LAB_STACK_DIR", "LAB_ALLOW_LIVE_DOMAINS", "LAB_TUNNEL_HOSTS"]);
  for (const name of ["run.mjs", "rows.mjs", "guard.mjs"]) {
    const source = readFileSync(join(here, name), "utf8");
    for (const [, variable] of source.matchAll(/\benv\.([A-Za-z_0-9]+)/g)) assert.ok(allowed.has(variable), `${name} reads ${variable}`);
    // No import reaches into the app or the framework packages: this run changes and switches nothing in the product.
    for (const [, from] of source.matchAll(/(?:from|import\()\s*"([^"]+)"/g)) assert.ok(!/(^|\/)(app|packages|e2e)\//.test(from), `${name} imports ${from}`);
  }
});

// ───────────────────────────────────────────────────────────────── the command line, with no lab

/** Run the script with a HOME of its own. */
function cli(args, env, { preload } = {}) {
  return spawnSync(process.execPath, [...(preload ? ["--import", preload] : []), RUN, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
}

test("the command line refuses with exit 2 and contacts nothing: no directory, the live stack's, a foreign mediator, a misuse", () => {
  const { root, home } = folders();
  const lab = join(root, "lab");
  const refused = (result, pattern) => {
    assert.equal(result.status, 2, `${result.stdout}${result.stderr}`);
    assert.match(result.stderr, pattern);
    assert.doesNotMatch(result.stdout, /DRY RUN|^run /m);
  };
  refused(cli([], { HOME: home }), /refusing: LAB_STACK_DIR is not set/);
  refused(cli(["--dry-run"], { HOME: home }), /refusing: LAB_STACK_DIR is not set/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: join(home, "vti-stack") }), /live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: join(root, "link-to-live") }), /live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: join(home, "vti-stack", "other") }), /inside the live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: lab, LAB_ALLOW_LIVE_DOMAINS: "true" }), /LAB_ALLOW_LIVE_DOMAINS/);
  // A mediator of the caller's naming: the rung's own cases would go there.
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: lab, MEDIATOR_DID: "did:peer:2.Vz6MkElsewhere" }), /MEDIATOR_DID is set/);
  refused(cli([], { HOME: home, LAB_STACK_DIR: lab, MEDIATOR_MODE: "mailbox" }), /MEDIATOR_MODE is set/);
  refused(cli(["--dry-run", "--fast"], { HOME: home, LAB_STACK_DIR: lab }), /unknown argument: --fast/);
  refused(cli(["--dry-run", "--only", "connect,nothing"], { HOME: home, LAB_STACK_DIR: lab }), /--only names no such row: nothing/);
  refused(cli(["--dry-run", "--expiry-seconds", "1"], { HOME: home, LAB_STACK_DIR: lab }), /--expiry-seconds/);
  // A flag that takes a value, given none, is a misuse: never read as absent.
  for (const args of [["--cleanup"], ["--only"], ["--out"], ["--expiry-seconds"], ["--only", "--dry-run"], ["--dry-run", "--cleanup"], ["--cleanup", "--keep"]]) {
    refused(cli(args, { HOME: home, LAB_STACK_DIR: lab }), /needs a value/);
  }
  // A cleanup file this tool did not write is refused before the lab is asked anything.
  const foreign = join(root, "foreign.json");
  writeFileSync(foreign, JSON.stringify({ subjects: ["did:key:z"], contexts: ["keyring-memory-x"], vta: { vtaDid: "did:webvh:Qm:localhost%3A8161" } }));
  refused(cli(["--cleanup", foreign], { HOME: home, LAB_STACK_DIR: lab }), /is not a cleanup file this tool wrote\. Nothing was removed/);
  writeFileSync(foreign, "not json");
  refused(cli(["--cleanup", foreign], { HOME: home, LAB_STACK_DIR: lab }), /cannot be read as JSON/);
});

test("a dry run prints every row's plan, contacts nothing and writes nothing", () => {
  const { root, home } = folders();
  const lab = join(root, "lab");
  mkdirSync(join(lab, "vta"));
  writeFileSync(join(lab, "vta", "status.json"), JSON.stringify({ running: true, baseUrl: "http://127.0.0.1:8161", vtaDid: "did:webvh:QmScid:localhost%3A8161" }));
  // Anything that would leave the process throws: a request, a socket, a child process.
  const preload = join(root, "no-contact.mjs");
  writeFileSync(
    preload,
    [
      'import { syncBuiltinESMExports } from "node:module";',
      'import child from "node:child_process";',
      'import net from "node:net";',
      'const no = (what) => () => { throw new Error(`a dry run must not ${what}`); };',
      'globalThis.fetch = no("fetch");',
      'for (const name of ["exec", "execFile", "execFileSync", "execSync", "fork", "spawn", "spawnSync"]) child[name] = no(`start a process (${name})`);',
      'net.Socket.prototype.connect = no("open a socket");',
      "syncBuiltinESMExports();",
    ].join("\n"),
  );
  const before = JSON.stringify(readdirSync(lab, { recursive: true }).sort());
  const result = cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: lab }, { preload });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /DRY RUN/);
  assert.match(result.stdout, /Would call the lab VTA at http:\/\/127\.0\.0\.1:8161/);
  for (const row of ROWS) assert.ok(result.stdout.includes(`${row.id}  (`), row.id);
  assert.match(result.stdout, /Nothing was contacted and nothing was written\./);
  assert.ok(result.stdout.includes(PLAYED_BY));
  assert.equal(JSON.stringify(readdirSync(lab, { recursive: true }).sort()), before);
  // The same preload makes a real run fail, so the preload does stop a contact (the control for the line above).
  const real = cli([], { HOME: home, LAB_STACK_DIR: lab }, { preload });
  assert.notEqual(real.status, 0);
  assert.match(real.stderr, /no lab VTA is running|must not start a process/);
});

test("a dry run refuses a lab whose VTA is at a denied host, off loopback, or has no DID", () => {
  const { root, home } = folders();
  const lab = join(root, "lab");
  mkdirSync(join(lab, "vta"));
  const withStatus = (status, env = {}) => {
    writeFileSync(join(lab, "vta", "status.json"), JSON.stringify(status));
    return cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: lab, ...env });
  };
  const farm = withStatus({ baseUrl: "http://127.0.0.1:8161", vtaDid: "did:webvh:QmScid:vtc-keyring-lab-community.ic3.dev" });
  assert.equal(farm.status, 2);
  assert.match(farm.stderr, /VTA Farm/);
  const live = withStatus({ baseUrl: "https://keyring-vti-vta.ngrok.app", vtaDid: "did:webvh:QmScid:localhost%3A8161" }, { LAB_TUNNEL_HOSTS: "keyring-vti-vta.ngrok.app" });
  assert.equal(live.status, 2);
  assert.match(live.stderr, /live shared stack's domain space/);
  const elsewhere = withStatus({ baseUrl: "https://vta.example.org", vtaDid: "did:webvh:QmScid:localhost%3A8161" });
  assert.equal(elsewhere.status, 2);
  assert.match(elsewhere.stderr, /not loopback/);
  const noDid = withStatus({ baseUrl: "http://127.0.0.1:8161" });
  assert.equal(noDid.status, 2);
  assert.match(noDid.stderr, /the lab VTA's DID is not a DID/);
});

test("a real run in a directory with no lab refuses before it calls anything", () => {
  const { root, home } = folders();
  const result = cli([], { HOME: home, LAB_STACK_DIR: join(root, "lab") });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /no lab VTA is running in/);
  assert.deepEqual(readdirSync(join(root, "lab")), []);
});
