// The P0 lab run, offline: the guard, the rows against an in-memory lab, and the command line with no lab at all.
//
// The in-memory lab (fake-lab.mjs) does everything the plan asks of a VTA and says nothing about any real one. The
// rows are tested the way a row is trusted: that lab passes every judged row, and each way a lab could misbehave fails
// the row meant to catch it, and no other VTA row by accident.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ERROR_TYPE, fakeLab } from "./fake-lab.mjs";
import { ERROR_TYPE_PREFIX as VTA_ERROR_TYPE_PREFIX, readAnswer } from "../vta.mjs";
import { addressableDid, callableUrl, CHILD_ENV, deniedHost, homes, hostOfDid, inside, labDir, labEnv, noForeignMediator, outDir, Refusal, tunnelHosts } from "./guard.mjs";
import { code, enrolmentRefused, ERROR_TYPE_PREFIX, FAIL, isRefusal, NOT_ABOUT_ACCESS_STATUSES, refusedAccess, MAILBOX_REFUSALS, MEASURED, NOT_COUNTED, NOT_COVERED, NOT_RUN, PASS, READ_PURPOSE, refusedWith, ROWS, runRows, same, signInRefused, signInWord, summarize } from "./rows.mjs";
import { cleanedAll, cleanUp, configuredMediatorDid, main, mediatorCasesOf, PLAYED_BY, readLab, rowsMarkdown } from "./run.mjs";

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

/** The folders the tests make in the OS temp directory: each is removed, and found gone, once the file's tests end. */
const made = [];
function tempDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(made.filter((dir) => existsSync(dir)), [], "a temp folder was left behind");
});

// ───────────────────────────────────────────────────────────────── the guard

/** A home folder with a live stack directory in it, the lab inside that, a lab elsewhere and links to each. */
function folders() {
  const root = tempDir("p0-exit-");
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
  const dir = (P0_LAB_DIR, more = {}) => labDir({ P0_LAB_DIR, ...more }, { homes: [home] });
  assert.throws(() => labDir({}, { homes: [home] }), (e) => e instanceof Refusal && /P0_LAB_DIR is not set/.test(e.message));
  // The phone walk's LAB_STACK_DIR names another directory: it is never taken for this one, and the refusal says so.
  assert.throws(() => labDir({ LAB_STACK_DIR: join(root, "lab") }, { homes: [home] }), (e) => e instanceof Refusal && /P0_LAB_DIR is not set.*LAB_STACK_DIR is set, and is not read here/.test(e.message));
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
  const dir = (P0_LAB_DIR) => labDir({ P0_LAB_DIR }, { homes: ["/h"], realpath, stat });
  assert.throws(() => dir("/h/vti-stack"), /live shared stack's directory/);
  assert.throws(() => dir("/h/VTI-STACK"), /live shared stack's directory/);
  assert.throws(() => dir("/H/Vti-Stack"), /live shared stack's directory/);
  assert.throws(() => dir("/H"), /contains the live shared stack's directory/);
  assert.equal(dir("/h/VTI-STACK/Agent-Connect-Lab"), "/h/VTI-STACK/Agent-Connect-Lab");
  assert.equal(dir("/Elsewhere"), "/Elsewhere");
  // And for real, where the test's own volume ignores letter case (the default on a Mac).
  const { root, home } = folders();
  if (!existsSync(join(root, "HOME"))) return t.diagnostic("this volume tells letter cases apart: the real half is not run here");
  const real = (P0_LAB_DIR) => labDir({ P0_LAB_DIR }, { homes: [home] });
  assert.throws(() => real(join(home, "VTI-STACK")), /live shared stack's directory/);
  assert.throws(() => real(join(root, "HOME")), /contains the live shared stack's directory/);
  assert.throws(() => real(join(home, "vti-stack", "OTHER")), /inside the live shared stack's directory/);
});

test("the live directory is looked for under HOME and under the account's own home folder", () => {
  const { root, home } = folders();
  const elsewhere = join(root, "another-home");
  mkdirSync(join(elsewhere, "vti-stack"), { recursive: true });
  // With two home folders, the live directory under either is refused.
  for (const live of [home, elsewhere]) assert.throws(() => labDir({ P0_LAB_DIR: join(live, "vti-stack") }, { homes: [home, elsewhere] }), /live shared stack's directory/);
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
  // The child environment is built from a list, never copied: a proxy, NODE_OPTIONS or a foreign mediator never reaches it.
  const caller = { PATH: "/bin", HOME: "/h", TMPDIR: "/t", LAB_VTA_PORT: "8171", LAB_MEDIATOR_PORT: "7071", LAB_REDIS_PORT: "6393", MEDIATOR_SRC: "/src", LAB_DIR: "/another" };
  const extra = { MEDIATOR_DID: "did:peer:2.x", MEDIATOR_MODE: "mailbox", http_proxy: "http://proxy:3128", HTTPS_PROXY: "http://proxy:3128", ALL_PROXY: "socks5://proxy", NO_PROXY: "", NODE_OPTIONS: "--require /x.js", LAB_MEDIATOR_PUBLIC_URL: "https://x" };
  assert.deepEqual(labEnv({ ...caller, ...extra }, "/lab"), { ...caller, LAB_DIR: "/lab" });
  assert.deepEqual(Object.keys(labEnv({ ...caller, ...extra }, "/lab")).sort(), [...CHILD_ENV, "LAB_DIR"].sort());
  assert.deepEqual(labEnv({ PATH: "/bin" }, "/lab"), { PATH: "/bin", LAB_DIR: "/lab" });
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

test("a refusal is a Trust Task error document with a code on a 4xx status; a failure, or no answer, is an error", () => {
  const T = { type: ERROR_TYPE };
  const refusal = { ok: false, status: 422, ...T, code: "vta/memory/get:contextForbidden" };
  assert.equal(isRefusal(refusal), true);
  assert.equal(isRefusal({ ok: false, status: 403, ...T, code: "permissionDenied" }), true);
  // The fake lab's type is the one the rung's client reads, and so is this module's prefix.
  assert.ok(ERROR_TYPE.startsWith(ERROR_TYPE_PREFIX));
  assert.equal(ERROR_TYPE_PREFIX, VTA_ERROR_TYPE_PREFIX);
  for (const not of [
    { ok: true, status: 200 },
    { ok: false, status: 500, ...T, code: "vta/memory/get:contextForbidden" },
    { ok: false, status: 500, ...T },
    { ok: false, status: 422, ...T },
    { ok: false, status: 422, ...T, code: "" },
    { ok: false, status: 422, ...T, code: "taskFailed" },
    { ok: false, status: 400, ...T, code: "malformedRequest" },
    { ok: false, status: 400, ...T, code: "unsupportedType" },
    { ok: false, ...T, code: "permissionDenied" },
    // Any JSON with a code is not a Trust Task error: a gateway's 404, or a document of another type.
    { ok: false, status: 404, code: "NOT_FOUND" },
    { ok: false, status: 403, code: "permissionDenied" },
    { ok: false, status: 403, type: "https://trusttasks.org/spec/auth/whoami/0.1#response", code: "permissionDenied" },
    { ok: false, error: "fetch failed" },
    undefined,
  ]) {
    assert.equal(isRefusal(not), false, JSON.stringify(not));
  }
  // What the rung's client reads from a gateway's JSON is not a refusal; from an error document it is.
  assert.equal(isRefusal(readAnswer({ status: 404, body: { code: "NOT_FOUND" } })), false);
  assert.equal(isRefusal(readAnswer({ status: 403, body: { type: ERROR_TYPE, payload: { code: "permissionDenied" } } })), true);
  assert.equal(refusedWith(refusal, "contextForbidden"), true);
  assert.equal(refusedWith(refusal, "purposeNotGranted", "contextForbidden"), true);
  assert.equal(refusedWith(refusal, "purposeNotGranted"), false);
  assert.equal(refusedWith({ ok: false, status: 422, ...T, code: "vta/memory/get:notContextForbidden" }, "ContextForbidden"), false);
  assert.equal(refusedWith({ ok: false, status: 500, ...T, code: "vta/memory/get:contextForbidden" }, "contextForbidden"), false);
  assert.equal(refusedWith({ ok: false, status: 422, code: "vta/memory/get:contextForbidden" }, "contextForbidden"), false);
  // A refusal of access: never a 401, 404, 408 or 429, a rate limit, a timeout, "not found" or an ended session.
  assert.equal(refusedAccess({ ok: false, status: 403, ...T, code: "permissionDenied" }), true);
  assert.equal(refusedAccess({ ok: false, status: 422, ...T, code: "vta/memory/get:purposeNotGranted" }), true);
  for (const [status, c] of [[429, "rateLimited"], [401, "sessionExpired"], [404, "notFound"], [408, "timeout"], [403, "rateLimited"], [422, "vta/memory/get:notFound"], [403, "sessionExpired"], [401, "permissionDenied"]]) {
    assert.equal(refusedAccess({ ok: false, status, ...T, code: c }), false, `${status} ${c}`);
  }
  assert.deepEqual(NOT_ABOUT_ACCESS_STATUSES, [401, 404, 408, 429]);
  // A new enrolment: refused outright, or the task failing because the key has none pending. No other failed task.
  assert.equal(enrolmentRefused({ ok: false, status: 403, ...T, code: "permissionDenied" }), true);
  assert.equal(enrolmentRefused({ ok: false, status: 422, ...T, code: "taskFailed", message: "task failed: not found: device/register:noPendingEnrolment — DID did:key:z" }), true);
  assert.equal(enrolmentRefused({ ok: false, status: 422, code: "taskFailed", message: "task failed: not found: device/register:noPendingEnrolment — DID did:key:z" }), false);
  assert.equal(enrolmentRefused({ ok: false, status: 422, ...T, code: "taskFailed", message: "task failed: storage unavailable" }), false);
  assert.equal(enrolmentRefused({ ok: false, status: 500, ...T, code: "taskFailed", message: "device/register:noPendingEnrolment" }), false);
  assert.equal(enrolmentRefused({ ok: true, status: 200 }), false);
  // The words the evidence carries tell the three apart.
  assert.equal(code({ ok: true }), "ok");
  assert.equal(code(refusal), "vta/memory/get:contextForbidden");
  assert.equal(code({ ok: false, status: 500 }), "error: http 500");
  assert.equal(code({ ok: false, status: 404, code: "NOT_FOUND" }), "error: http 404 NOT_FOUND");
  assert.equal(code({ ok: false, status: 422, ...T, code: "taskFailed", message: "x" }), "error: http 422 taskFailed");
  assert.equal(code({ ok: false, status: 422, ...T, code: "taskFailed", message: "device/register:noPendingEnrolment" }), "taskFailed (device/register:noPendingEnrolment)");
  assert.equal(code({ ok: false, error: "fetch failed" }), "no answer: fetch failed");
  assert.equal(code(undefined), "no answer");
  // A sign-in refused: the code the rung recorded for one, or a refusal of access. Not silence, a rate limit or a timeout.
  assert.equal(signInRefused({ ok: false, status: 403, ...T, code: "permissionDenied", error: "auth/authenticate refused" }), true);
  assert.equal(signInRefused({ ok: false, status: 401, ...T, code: "permissionDenied" }), true);
  assert.equal(signInRefused({ ok: false, status: 403, ...T, code: "unauthorized" }), true);
  for (const not of [{ ok: false, status: 429, ...T, code: "rateLimited" }, { ok: false, status: 429, ...T, code: "permissionDenied" }, { ok: false, status: 408, ...T, code: "permissionDenied" }, { ok: false, status: 401, ...T, code: "unauthorized" }, { ok: false, status: 403, code: "permissionDenied" }, { ok: false, error: "fetch failed" }, { ok: true }]) {
    assert.equal(signInRefused(not), false, JSON.stringify(not));
  }
  assert.equal(signInWord({ ok: false, status: 403, ...T, code: "permissionDenied" }), "refused: permissionDenied");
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
  // A 4xx with a code that is not about access, or not a Trust Task error at all, where the plan asks for a refusal.
  [{ readsAfterRevokeAnswer: { status: 429, code: "rateLimited" } }, ["revoke"]],
  [{ readsAfterRevokeAnswer: { status: 404, code: "notFound" } }, ["revoke"]],
  [{ readsAfterRevokeAnswer: { status: 404, code: "NOT_FOUND", typed: false } }, ["revoke"]],
  [{ readsAfterRevokeAnswer: { status: 422, code: "vta/memory/get:purposeNotGranted", typed: false } }, ["revoke"]],
  [{ signInsAfterRevokeAnswer: { status: 429, code: "rateLimited" } }, ["revoke"]],
  [{ staleRevokeAnswers: { status: 429, code: "rateLimited" } }, ["revoke"]],
  [{ signInsAfterRevokeAnswer: { status: 403, code: "permissionDenied", typed: false } }, ["revoke"]],
  [{ memoryAfterExpiryAnswers: { status: 429, code: "rateLimited" } }, ["expiry"]],
  [{ memoryAfterExpiryAnswers: { status: 401, code: "sessionExpired" } }, ["expiry"]],
  [{ memoryAfterExpiryAnswers: { status: 404, code: "notFound" } }, ["expiry"]],
  // Refused before the revoke, or before the expiry, too: the refusal after is then not the revoke's or the expiry's.
  [{ readsRefusedAfterTheSecondSwap: true }, ["revoke"]],
  [{ shortLivedRefusedFromTheStart: true }, ["expiry"]],
  // `acl/show` has no expiry after the clear, and the list still shows one.
  [{ listKeepsTheClearedExpiry: true }, ["keep-connected"]],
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

test("revoke and expiry accept only the refusals they name, each with its control", async () => {
  // The controls: the codes the rung recorded for the reads after a revoke, and for a refused sign-in, pass.
  for (const answer of [{ status: 422, code: "vta/memory/get:purposeNotGranted" }, { status: 403, code: "permissionDenied" }]) {
    assert.equal((await run({ readsAfterRevokeAnswer: answer })).status.revoke, PASS, JSON.stringify(answer));
  }
  // A refusal with another code, even a 403, is not one the rung recorded for those reads.
  assert.equal((await run({ readsAfterRevokeAnswer: { status: 403, code: "vta/memory/get:contextForbidden" } })).status.revoke, FAIL);
  for (const answer of [{ status: 401, code: "permissionDenied" }, { status: 403, code: "unauthorized" }]) {
    assert.equal((await run({ signInsAfterRevokeAnswer: answer })).status.revoke, PASS, JSON.stringify(answer));
  }
  const limited = await run({ signInsAfterRevokeAnswer: { status: 429, code: "rateLimited" } });
  assert.equal(limited.status.revoke, FAIL);
  assert.equal(summarize(limited.rows).exit, FAIL);
  assert.equal(limited.row("revoke").evidence.signInAgain, "refused: rateLimited");
  // The evidence names what each condition accepts.
  const { row } = await run();
  assert.deepEqual(Object.keys(row("revoke").evidence.refusalsAccepted), ["revokingTheStaleKey", "theAgentsNextReads", "aNewEnrolment", "signIns"]);
  assert.equal(row("revoke").evidence.refusalsAccepted.theAgentsNextReads, "purposeNotGranted or permissionDenied");
  assert.match(row("expiry").evidence.refusalsAccepted, /not 401, 404, 408, 429, a rate limit/);
  // Expiry: a refusal of access passes (control), and the session ending before the check does not count.
  assert.equal((await run({ memoryAfterExpiryAnswers: { status: 422, code: "vta/memory/get:purposeNotGranted" } })).status.expiry, PASS);
  const ended = await run({ sessionSeconds: 20 });
  assert.equal(ended.status.expiry, NOT_COUNTED);
  assert.match(ended.row("expiry").why, /session the agent opened ended .* before the check/);
  assert.ok(Date.parse(ended.row("expiry").evidence.thatSessionEndsAt) <= Date.parse(ended.row("expiry").evidence.checkedAt));
  assert.equal(summarize(ended.rows).exit, "INCOMPLETE");
  // A session that outlives the wait is judged (the control), and one that ended but was still served fails.
  assert.equal((await run({ sessionSeconds: 60 })).status.expiry, PASS);
  assert.equal((await run({ sessionSeconds: 20, openSessionServedAfterExpiry: true })).status.expiry, FAIL);
});

test("the run's word counts a row as judged by its own flag, never by its status", () => {
  const rows = ROWS.map((meta) => ({ id: meta.id, status: meta.measured ? MEASURED : PASS }));
  assert.equal(summarize(rows).exit, PASS);
  // A judged row that says MEASURED has not passed.
  assert.equal(summarize(rows.map((r) => (r.id === "revoke" ? { ...r, status: MEASURED } : r))).exit, "INCOMPLETE");
  // A recorded row that could not run leaves the run INCOMPLETE.
  assert.equal(summarize(rows.map((r) => (r.id === "expiry-sign-in" ? { ...r, status: NOT_RUN } : r))).exit, "INCOMPLETE");
  assert.equal(summarize(rows.map((r) => (r.id === "revoke" ? { ...r, status: FAIL } : r))).exit, FAIL);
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

test("the chat row closes every socket it opened, also when the second one cannot attach", async () => {
  const failed = await run({ chatSecondCannotAttach: true });
  assert.equal(failed.status.chat, FAIL);
  assert.equal(failed.lab.openSockets.size, 0);
  // The control: a chat that works closes both.
  const control = await run();
  assert.equal(control.status.chat, PASS);
  assert.equal(control.lab.openSockets.size, 0);
});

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
  const allowed = new Set(["P0_LAB_DIR", "LAB_STACK_DIR", "LAB_ALLOW_LIVE_DOMAINS", "LAB_TUNNEL_HOSTS"]);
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
  refused(cli([], { HOME: home }), /refusing: P0_LAB_DIR is not set/);
  refused(cli(["--dry-run"], { HOME: home }), /refusing: P0_LAB_DIR is not set/);
  refused(cli(["--dry-run"], { HOME: home, P0_LAB_DIR: join(home, "vti-stack") }), /live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, P0_LAB_DIR: join(root, "link-to-live") }), /live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, P0_LAB_DIR: join(home, "vti-stack", "other") }), /inside the live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, P0_LAB_DIR: lab, LAB_ALLOW_LIVE_DOMAINS: "true" }), /LAB_ALLOW_LIVE_DOMAINS/);
  // A mediator of the caller's naming: the rung's own cases would go there.
  refused(cli(["--dry-run"], { HOME: home, P0_LAB_DIR: lab, MEDIATOR_DID: "did:peer:2.Vz6MkElsewhere" }), /MEDIATOR_DID is set/);
  refused(cli([], { HOME: home, P0_LAB_DIR: lab, MEDIATOR_MODE: "mailbox" }), /MEDIATOR_MODE is set/);
  refused(cli(["--dry-run", "--fast"], { HOME: home, P0_LAB_DIR: lab }), /unknown argument: --fast/);
  refused(cli(["--dry-run", "--only", "connect,nothing"], { HOME: home, P0_LAB_DIR: lab }), /--only names no such row: nothing/);
  refused(cli(["--dry-run", "--expiry-seconds", "1"], { HOME: home, P0_LAB_DIR: lab }), /--expiry-seconds/);
  // A flag that takes a value, given none, is a misuse: never read as absent.
  for (const args of [["--cleanup"], ["--only"], ["--out"], ["--expiry-seconds"], ["--only", "--dry-run"], ["--dry-run", "--cleanup"], ["--cleanup", "--keep"]]) {
    refused(cli(args, { HOME: home, P0_LAB_DIR: lab }), /needs a value/);
  }
  // A cleanup file this tool did not write is refused before the lab is asked anything.
  const foreign = join(root, "foreign.json");
  writeFileSync(foreign, JSON.stringify({ subjects: ["did:key:z"], contexts: ["keyring-memory-x"], vta: { vtaDid: "did:webvh:Qm:localhost%3A8161" } }));
  refused(cli(["--cleanup", foreign], { HOME: home, P0_LAB_DIR: lab }), /is not a cleanup file this tool wrote\. Nothing was removed/);
  writeFileSync(foreign, "not json");
  refused(cli(["--cleanup", foreign], { HOME: home, P0_LAB_DIR: lab }), /cannot be read as JSON/);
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
  const result = cli(["--dry-run"], { HOME: home, P0_LAB_DIR: lab }, { preload });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /DRY RUN/);
  assert.match(result.stdout, /Would call the lab VTA at http:\/\/127\.0\.0\.1:8161/);
  for (const row of ROWS) assert.ok(result.stdout.includes(`${row.id}  (`), row.id);
  assert.match(result.stdout, /Nothing was contacted and nothing was written\./);
  assert.ok(result.stdout.includes(PLAYED_BY));
  assert.equal(JSON.stringify(readdirSync(lab, { recursive: true }).sort()), before);
  // The same preload makes a real run fail, so the preload does stop a contact (the control for the line above).
  const real = cli([], { HOME: home, P0_LAB_DIR: lab }, { preload });
  assert.notEqual(real.status, 0);
  assert.match(real.stderr, /no lab VTA is running|must not start a process/);
});

test("a dry run refuses a lab whose VTA is at a denied host, off loopback, or has no DID", () => {
  const { root, home } = folders();
  const lab = join(root, "lab");
  mkdirSync(join(lab, "vta"));
  const withStatus = (status, env = {}) => {
    writeFileSync(join(lab, "vta", "status.json"), JSON.stringify(status));
    return cli(["--dry-run"], { HOME: home, P0_LAB_DIR: lab, ...env });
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
  const result = cli([], { HOME: home, P0_LAB_DIR: join(root, "lab") });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /no lab VTA is running in/);
  assert.deepEqual(readdirSync(join(root, "lab")), []);
});

// ───────────────────────────────────────────────────────────────── the run itself, with its process starts, clock and exit injected

const MEDIATOR = "did:peer:2.Vz6MkTheLabsOwn";
const VTA_DID = "did:webvh:QmScid:localhost%3A8161";

/** A lab directory with the VTA's seed, and a mediator configuration and record naming `MEDIATOR` (null: none). */
function labFolder({ record = MEDIATOR, configured = MEDIATOR } = {}) {
  const { root, home } = folders();
  const dir = join(root, "lab");
  mkdirSync(join(dir, "vta"), { recursive: true });
  mkdirSync(join(dir, "mediator", "conf"), { recursive: true });
  writeFileSync(join(dir, "vta", "admin-seed.hex"), "00".repeat(32));
  if (configured !== null) writeFileSync(join(dir, "mediator", "conf", "mediator.toml"), `log_level = "info"\nmediator_did = "\${MEDIATOR_DID:did://${configured}}"\n[server]\n`);
  if (record !== null) writeFileSync(join(dir, "mediator", "did"), `${record}\n`);
  return { root, home, dir };
}

/** `execFileSync` for the two status scripts: each call is kept, and the answers are the ones given. */
function statusScripts({ vta, mediator }) {
  const calls = [];
  const exec = (file, args, options) => {
    calls.push({ file, args, options });
    const answer = file.endsWith("vta.sh") ? vta : mediator;
    if (answer == null) throw Object.assign(new Error("exit 1"), { stdout: '{"running": false}', stderr: "nothing on 127.0.0.1:7061 answers as a mediator" });
    return JSON.stringify(answer);
  };
  return { exec, calls };
}
const vtaStatus = (dir, more = {}) => ({ running: true, baseUrl: "http://127.0.0.1:8161", vtaDid: VTA_DID, adminSeedFile: join(dir, "vta", "admin-seed.hex"), source: { version: "0.87.2", commit: "abcdef0123" }, ...more });
const mediatorStatus = (more = {}) => ({ running: true, mode: "mailbox", mediatorDid: MEDIATOR, restEndpoint: "http://127.0.0.1:7061/mediator/v1", ...more });

test("the mediator's DID in the lab's own configuration: did:// and a ${VAR:default} taken off", () => {
  assert.equal(configuredMediatorDid(`mediator_did = "did://${MEDIATOR}"`), MEDIATOR);
  assert.equal(configuredMediatorDid(`x = 1\n  mediator_did = "\${MEDIATOR_DID:did://${MEDIATOR}}"\n`), MEDIATOR);
  assert.equal(configuredMediatorDid(`mediator_did = "${MEDIATOR}"`), MEDIATOR);
  assert.equal(configuredMediatorDid('mediator_did = ""'), undefined);
  assert.equal(configuredMediatorDid("# mediator_did = \"did://x\""), undefined);
  assert.equal(configuredMediatorDid(undefined), undefined);
});

test("readLab: each status script gets the built environment, never the caller's", () => {
  const { dir } = labFolder();
  const { exec, calls } = statusScripts({ vta: vtaStatus(dir), mediator: mediatorStatus() });
  const env = { P0_LAB_DIR: dir, PATH: "/bin", HOME: "/h", MEDIATOR_SRC: "/src", MEDIATOR_DID: "did:peer:2.Elsewhere", http_proxy: "http://proxy:3128", NODE_OPTIONS: "--require /x.js" };
  const lab = readLab(dir, env, { exec });
  assert.equal(calls.length, 2);
  for (const call of calls) assert.deepEqual(call.options.env, { PATH: "/bin", HOME: "/h", MEDIATOR_SRC: "/src", LAB_DIR: dir }, call.file);
  assert.deepEqual(lab.childEnv, { PATH: "/bin", HOME: "/h", MEDIATOR_SRC: "/src", LAB_DIR: dir });
  assert.equal(lab.mediator.mediatorDid, MEDIATOR);
  assert.equal(lab.mediatorNote, undefined);
});

test("readLab: the VTA's address, its DID and the administrator's seed are checked before anything is called", () => {
  const { dir, root } = labFolder();
  const read = (vta, env = {}) => readLab(dir, { P0_LAB_DIR: dir, ...env }, statusScripts({ vta, mediator: mediatorStatus() }));
  // The control: a lab on loopback with its seed inside it is read.
  assert.equal(read(vtaStatus(dir)).vta.vtaDid, VTA_DID);
  assert.throws(() => read(vtaStatus(dir, { baseUrl: "https://keyring-vti-vta.ngrok.app" }), { LAB_TUNNEL_HOSTS: "keyring-vti-vta.ngrok.app" }), /live shared stack's domain space/);
  assert.throws(() => read(vtaStatus(dir, { baseUrl: "https://vta.example.org" })), /not loopback/);
  assert.throws(() => read(vtaStatus(dir, { vtaDid: "did:webvh:QmScid:vtc-keyring-lab-community.ic3.dev" })), /VTA Farm/);
  assert.throws(() => read(vtaStatus(dir, { vtaDid: undefined })), /the lab VTA's DID is not a DID/);
  // The seed: missing, outside the lab, or a link inside the lab to a file outside it.
  assert.throws(() => read(vtaStatus(dir, { adminSeedFile: join(dir, "vta", "none.hex") })), /seed that is not there/);
  writeFileSync(join(root, "outside.hex"), "00".repeat(32));
  assert.throws(() => read(vtaStatus(dir, { adminSeedFile: join(root, "outside.hex") })), /seed outside the lab directory/);
  symlinkSync(join(root, "outside.hex"), join(dir, "vta", "link.hex"));
  assert.throws(() => read(vtaStatus(dir, { adminSeedFile: join(dir, "vta", "link.hex") })), /seed outside the lab directory/);
  assert.throws(() => readLab(dir, { P0_LAB_DIR: dir }, statusScripts({})), /no lab VTA is running in/);
});

test("readLab: the mediator must be the one in this lab's own configuration, and a missing record stops its rows", () => {
  const read = (folder, mediator = mediatorStatus()) => readLab(folder.dir, { P0_LAB_DIR: folder.dir }, statusScripts({ vta: vtaStatus(folder.dir), mediator }));
  // The control: the record, the configuration and what answers all agree.
  assert.equal(read(labFolder()).mediator.mediatorDid, MEDIATOR);
  // What answers has another DID: refused.
  assert.throws(() => read(labFolder(), mediatorStatus({ mediatorDid: "did:peer:2.Vz6MkAnotherStack" })), /not the one this lab started: its DID differs from the one in .*conf\/mediator\.toml/);
  // A record that is not the configuration's identity (written from another stack's mediator, say): refused.
  assert.throws(() => read(labFolder({ record: "did:peer:2.Vz6MkAnotherStack" })), /record of the lab mediator's DID .* is not the identity in the lab's own configuration/);
  assert.throws(() => read(labFolder({ record: "did:peer:2.Vz6MkAnotherStack", configured: "did:peer:2.Vz6MkAnotherStack" })), /DID differs from the one in/);
  // No record: the mediator is not used, and the note says why.
  const unrecorded = read(labFolder({ record: null }));
  assert.equal(unrecorded.mediator, undefined);
  assert.match(unrecorded.mediatorNote, /holds no record of its mediator's DID/);
  // No identity in the configuration: the same.
  const unconfigured = read(labFolder({ configured: null }));
  assert.equal(unconfigured.mediator, undefined);
  assert.match(unconfigured.mediatorNote, /names no mediator_did/);
  // No mediator at all: what the script said is in the note.
  const none = read(labFolder(), null);
  assert.equal(none.mediator, undefined);
  assert.match(none.mediatorNote, /no lab mediator answered .*: nothing on 127\.0\.0\.1:7061 answers as a mediator/);
});

test("the note on the mediator is the two mediator rows' reason, not just a line on the terminal", async () => {
  const { row } = await run({ noMediator: true }, { mediatorNote: "the lab directory holds no record of its mediator's DID (x)" });
  assert.equal(row("chat").why, "the lab directory holds no record of its mediator's DID (x)");
  assert.equal(row("mediator-refusals").why, "the lab directory holds no record of its mediator's DID (x)");
  // The control: with no note the reason is the plain one.
  assert.equal((await run({ noMediator: true })).row("chat").why, "no lab mediator is running");
});

test("the mediator cases: run with the lab's environment, and only a report of this run is read", () => {
  const rung = tempDir("p0-exit-rung-");
  mkdirSync(join(rung, "out"));
  mkdirSync(join(rung, "fixtures"));
  writeFileSync(join(rung, "fixtures", "recorded-mailbox.json"), JSON.stringify({ cases: { "live/none": { a: 1 } } }));
  const clock = Date.parse("2026-11-30T12:00:00Z");
  const env = { PATH: "/bin", LAB_DIR: "/lab" };
  const spawned = [];
  const spawn = (writes) => (cmd, args, options) => {
    spawned.push(options.env);
    if (writes) writeFileSync(join(rung, "out", "report-mailbox.json"), JSON.stringify({ ranAt: writes, cases: { "live/none": { a: 1 } }, source: { version: "0.53.0" } }));
    return { status: 0, stdout: "", stderr: "" };
  };
  const cases = (writes, at = clock) => mediatorCasesOf({ mode: "mailbox", env, rung, spawn: spawn(writes), now: () => at });
  assert.match(cases(undefined).error, /wrote no report/);
  // This run's report is read (the control); a report an earlier run left is not.
  const fresh = cases(new Date(clock + 1000).toISOString());
  assert.deepEqual(fresh.cases, { "live/none": { a: 1 } });
  assert.deepEqual(fresh.recorded, { "live/none": { a: 1 } });
  assert.match(cases(undefined, clock + 60e3).error, /left no new report/);
  assert.match(cases(new Date(clock - 1000).toISOString()).error, /left no new report/);
  for (const given of spawned) assert.deepEqual(given, env);
});

test("outDir compares folders as files: the live directory in another letter case is the live directory", () => {
  const files = { "/h": 1, "/h/vti-stack": 2, "/h/vti-stack/p0": 3, "/elsewhere": 4 };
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
  const to = (given) => outDir(given, "/lab", { homes: ["/h"], realpath, stat });
  assert.throws(() => to("/h/vti-stack/p0/new"), /live shared stack's directory/);
  assert.throws(() => to("/H/VTI-STACK/p0/new"), /live shared stack's directory/);
  assert.throws(() => to("/h/Vti-Stack"), /live shared stack's directory/);
  assert.equal(to("/Elsewhere/new"), "/Elsewhere/new");
});

/** The run against the in-memory lab: its client, the status scripts, the clock and the exit are the test's. */
function realRun(faults = {}, { mediator, record, configured, vta, io = {} } = {}) {
  const folder = labFolder({ record, configured });
  const lab = fakeLab(faults);
  const ctx = lab.ctx();
  const scripts = statusScripts({ vta: vta ?? vtaStatus(folder.dir), mediator });
  const exits = [];
  const logs = [];
  const go = (args = [], env = {}) =>
    main(args, { P0_LAB_DIR: folder.dir, ...env }, {
      exec: scripts.exec,
      homeDirs: [folder.home],
      client: async () => ({
        identityFromSeed: () => lab.admin,
        mintIdentity: ctx.mint,
        call: lab.vta.call,
        signIn: ({ identity }) => lab.vta.signIn(identity),
        trySignIn: ({ identity }) => lab.vta.trySignIn(identity),
        ed25519: { sign: () => new Uint8Array(64) },
      }),
      now: ctx.now,
      sleep: lab.advance,
      exit: (status) => exits.push(status),
      log: (line) => logs.push(line),
      // Never the real one: a test that reaches the mediator says so with its own.
      mediatorClient: async () => {
        throw new Error("this test has no mediator client");
      },
      spawn: () => {
        throw new Error("this test starts no process");
      },
      ...io,
    });
  const runDir = () => {
    const runs = join(folder.dir, "p0-exit");
    const [only] = readdirSync(runs);
    return join(runs, only);
  };
  return { ...folder, lab, scripts, exits, logs, go, runDir };
}

test("main: a run with no mediator writes its files, carries the note into the rows, and exits 3", async () => {
  const r = realRun({}, { mediator: mediatorStatus(), record: null });
  assert.equal(await r.go(), 3);
  assert.deepEqual(r.exits, [3]);
  const result = JSON.parse(readFileSync(join(r.runDir(), "result.json"), "utf8"));
  assert.equal(result.exit, "INCOMPLETE");
  assert.equal(result.exitStatus, 3);
  assert.equal(result.cleanupLeftSomething, false);
  assert.match(result.lab.mediatorNote, /holds no record of its mediator's DID/);
  for (const id of ["chat", "mediator-refusals"]) assert.match(result.rows.find((row) => row.id === id).why, /holds no record of its mediator's DID/, id);
  const md = readFileSync(join(r.runDir(), "rows.md"), "utf8");
  assert.match(md, /mediator not used: the lab directory holds no record/);
  assert.doesNotMatch(md.split("\n")[0], /cleanup left something/);
  assert.deepEqual(JSON.parse(readFileSync(join(r.runDir(), "cleanup.json"), "utf8")).cleaned.left, []);
  // Every judged VTA row passed against the in-memory lab.
  for (const id of VTA_ROWS) assert.equal(result.rows.find((row) => row.id === id).status, PASS, id);
});

test("main: leftovers after the rows exit 4, and the headline says so", async () => {
  const left = realRun({ contextDeleteRefused: true });
  assert.equal(await left.go(), 4);
  assert.deepEqual(left.exits, [4]);
  const result = JSON.parse(readFileSync(join(left.runDir(), "result.json"), "utf8"));
  assert.equal(result.exit, "INCOMPLETE");
  assert.equal(result.exitStatus, 4);
  assert.equal(result.cleanupLeftSomething, true);
  assert.match(readFileSync(join(left.runDir(), "rows.md"), "utf8").split("\n")[0], /INCOMPLETE, and the cleanup left something on the lab/);
  assert.ok(left.logs.some((line) => /^\nINCOMPLETE \(and the cleanup left something on the lab\)/.test(line)));
  // A PASS with leftovers says it in its headline too.
  const { rows } = await run();
  assert.match(rowsMarkdown({ runId: "r", ranAt: "t", exit: PASS, cleanupLeftSomething: true, summary: summarize(rows).summary, rows, lab: { vta: {} } }).split("\n")[0], /: PASS, and the cleanup left something on the lab or could not run \(exit status 4/);
  // --keep: nothing removed, and the exit is the rows' word.
  const kept = realRun({ contextDeleteRefused: true });
  assert.equal(await kept.go(["--keep"]), 3);
  // A FAIL stays 1, whatever the cleanup left.
  assert.equal(await realRun({ contextDeleteRefused: true, extendIgnored: true }).go(), 1);
});

test("main: the result files are written before the cleanup, and a cleanup that throws is caught", async () => {
  let resultBeforeCleanup;
  const throwing = realRun({}, {
    io: {
      clean: async () => {
        resultBeforeCleanup = existsSync(join(throwing.runDir(), "result.json")) && existsSync(join(throwing.runDir(), "rows.md"));
        throw new Error("the lab went away");
      },
    },
  });
  assert.equal(await throwing.go(), 4);
  assert.equal(resultBeforeCleanup, true);
  assert.deepEqual(JSON.parse(readFileSync(join(throwing.runDir(), "cleanup.json"), "utf8")).cleaned, { error: "the lab went away" });
  assert.deepEqual(JSON.parse(readFileSync(join(throwing.runDir(), "result.json"), "utf8")).cleanup, { error: "the lab went away" });
  // The control: a cleanup that removes everything.
  const fine = realRun({}, { io: { clean: async () => ({ left: [] }) } });
  assert.equal(await fine.go(), 3);
});

test("main: --out is checked before the lab is asked anything, and used when it is allowed", async () => {
  const r = realRun();
  await assert.rejects(r.go(["--out", join(r.home, "vti-stack", "p0")]), (e) => e instanceof Refusal && /--out .* live shared stack's directory/.test(e.message));
  assert.equal(r.scripts.calls.length, 0);
  assert.equal(existsSync(join(r.home, "vti-stack", "p0")), false);
  // The control.
  const out = join(r.root, "results");
  assert.equal(await r.go(["--out", out]), 3);
  assert.ok(existsSync(join(out, "result.json")));
});

test("main: --cleanup acts only on a file this tool wrote for this lab's VTA, and never on the administrator", async () => {
  const r = realRun();
  const file = join(r.root, "cleanup.json");
  const write = (more) => writeFileSync(file, JSON.stringify({ tool: "p0-exit", vta: { vtaDid: VTA_DID }, labDir: r.dir, subjects: ["did:key:zOne"], contexts: [], devices: [], ...more }));
  const before = r.lab.calls.length;
  write({ vta: { vtaDid: "did:webvh:QmOther:localhost%3A9999" } });
  await assert.rejects(r.go(["--cleanup", file]), /is for the VTA did:webvh:QmOther/);
  write({ labDir: join(r.root, "another-lab") });
  await assert.rejects(r.go(["--cleanup", file]), /was written for the lab in .*another-lab/);
  assert.equal(r.scripts.calls.length, 2, "only the first refusal reached the status scripts");
  write({ labDir: undefined });
  await assert.rejects(r.go(["--cleanup", file]), /was written for the lab in undefined/);
  write({ subjects: ["did:key:zOne", r.lab.admin.did] });
  await assert.rejects(r.go(["--cleanup", file]), /names the lab VTA's administrator/);
  // Nothing was removed by any of those.
  assert.equal(r.lab.calls.slice(before).filter((c) => c.path === "acl/revoke/0.3").length, 0);
  // The control: this lab's own file is acted on.
  write();
  assert.equal(await r.go(["--cleanup", file]), 0);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).cleaned.left, []);
});

test("main: the mediator's endpoints are checked before the chat row", async () => {
  const at = (restEndpoint) =>
    realRun({}, {
      mediator: mediatorStatus(),
      io: { mediatorClient: async () => ({ mediatorOf: async () => ({ restEndpoint, wsEndpoint: "ws://127.0.0.1:7061/ws" }) }), spawn: () => ({ status: 2, stderr: "stub" }), rung: tempDir("p0-exit-rung-") },
    });
  await assert.rejects(at("https://mediator.ic3.dev/mediator/v1").go(), /the lab mediator's restEndpoint is at mediator\.ic3\.dev: ic3\.dev is the VTA Farm/);
  await assert.rejects(at("https://mediator.example.org/mediator/v1").go(), /restEndpoint is at mediator\.example\.org, which is not loopback/);
  // The control: on loopback the run goes on (here the stub mediator cannot chat, so the run fails, and is not refused).
  assert.equal(await at("http://127.0.0.1:7061/mediator/v1").go(), 1);
});

test("main: a stray word is a misuse, and a dry run checks --out and --cleanup and prints where it would write", async () => {
  const r = realRun();
  await assert.rejects(r.go(["cleanup.json"]), /unexpected argument: cleanup\.json/);
  await assert.rejects(r.go(["--dry-run", "connect"]), /unexpected argument: connect/);
  // A valued flag's value is not stray.
  assert.equal(await r.go(["--dry-run", "--only", "connect"]), 0);
  await assert.rejects(r.go(["--dry-run", "--out", join(r.home, "vti-stack", "x")]), /--out .* live shared stack's directory/);
  r.logs.length = 0;
  assert.equal(await r.go(["--dry-run", "--out", join(r.root, "elsewhere")]), 0);
  assert.ok(r.logs.some((line) => line.includes(`under ${join(r.root, "elsewhere")},`)), r.logs.join("\n"));
  const file = join(r.root, "cleanup.json");
  writeFileSync(file, JSON.stringify({ tool: "p0-exit", vta: { vtaDid: VTA_DID }, labDir: join(r.root, "another-lab"), subjects: [], contexts: [] }));
  await assert.rejects(r.go(["--dry-run", "--cleanup", file]), /was written for the lab in/);
  writeFileSync(file, "not json");
  await assert.rejects(r.go(["--dry-run", "--cleanup", file]), /cannot be read as JSON/);
  writeFileSync(file, JSON.stringify({ tool: "p0-exit", vta: { vtaDid: VTA_DID }, labDir: r.dir, subjects: ["did:key:zOne"], contexts: [] }));
  r.logs.length = 0;
  assert.equal(await r.go(["--dry-run", "--cleanup", file]), 0);
  assert.ok(r.logs.some((line) => /Would remove what .* lists: 1 entries and 0 memories/.test(line)));
  // The status file names another VTA than the cleanup file: refused in the dry run too.
  writeFileSync(join(r.dir, "vta", "status.json"), JSON.stringify(vtaStatus(r.dir, { vtaDid: "did:webvh:QmOther:localhost%3A9999" })));
  await assert.rejects(r.go(["--dry-run", "--cleanup", file]), /is for the VTA/);
  // A dry run starts nothing.
  assert.equal(r.scripts.calls.length, 0);
  assert.deepEqual(r.exits, []);
});

// ───────────────────────────────────────────────────────────────── lab/mediator.sh, with stubs on PATH

/** A mediator that is `sleep`, a curl that answers `STUB_DID`, and a Redis that says PONG: nothing listens on any port. */
function mediatorScript() {
  const root = tempDir("p0-exit-sh-");
  const bin = join(root, "bin");
  const src = join(root, "src");
  const lab = join(root, "lab");
  mkdirSync(bin);
  mkdirSync(join(src, "target", "debug"), { recursive: true });
  mkdirSync(join(lab, "mediator", "conf"), { recursive: true });
  const script = (path, text) => writeFileSync(path, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  script(join(bin, "curl"), 'echo "$*" >> "$STUB_LOG"\ncase "$*" in *healthchecker*) exit 0 ;; *.well-known/did*) [ -n "$STUB_DID" ] || exit 22; printf \'{"data": "%s"}\' "$STUB_DID" ;; *) exit 7 ;; esac');
  script(join(bin, "redis-cli"), 'case "$*" in *ping*) echo PONG ;; esac');
  script(join(bin, "redis-server"), "exit 0");
  script(join(src, "target", "debug", "mediator"), "exec sleep 30");
  script(join(src, "target", "debug", "mediator-setup"), "echo 'setup must not run' >&2; exit 1");
  const port = 17061;
  writeFileSync(join(lab, "mediator", "recipe.toml"), `public_url = "http://127.0.0.1:${port}"\n`);
  writeFileSync(join(lab, "mediator", "conf", "mediator.toml"), `mediator_did = "did://${MEDIATOR}"\n[security]\nglobal_acl_default = "ALLOW_ALL"\n`);
  const log = join(root, "curl.log");
  const sh = (args, did) =>
    spawnSync(join(here, "..", "lab", "mediator.sh"), args, {
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, LAB_DIR: lab, MEDIATOR_SRC: src, LAB_MEDIATOR_PORT: String(port), LAB_REDIS_PORT: "16391", STUB_DID: did ?? "", STUB_LOG: log, http_proxy: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9" },
    });
  return { root, lab, log, sh };
}

const python311 = spawnSync("python3", ["-c", "import tomllib"]).status === 0;

test("lab/mediator.sh status holds what answers on the port to the lab's configuration and its record", (t) => {
  const m = mediatorScript();
  // A running mediator, as `up` leaves one: its pid, its mode and its configuration report. Here it is `sleep`.
  const dir = join(m.lab, "mediator");
  const sleeper = spawn("sleep", ["30"], { stdio: "ignore" });
  t.after(() => sleeper.kill());
  writeFileSync(join(dir, "mediator.pid"), `${sleeper.pid}\n`);
  writeFileSync(join(dir, "mode"), "open");
  writeFileSync(join(dir, "config-open.json"), "{}");
  // The control: the configuration's DID answers, with no record and with a record that agrees.
  const status = (did) => m.sh(["status"], did);
  assert.equal(status(MEDIATOR).status, 0, status(MEDIATOR).stderr);
  assert.equal(JSON.parse(status(MEDIATOR).stdout).mediatorDid, MEDIATOR);
  writeFileSync(join(dir, "did"), `${MEDIATOR}\n`);
  assert.equal(status(MEDIATOR).status, 0);
  // Another DID, or none: exit 1, not running.
  for (const did of ["did:peer:2.Vz6MkAnotherStack", ""]) {
    const other = status(did);
    assert.equal(other.status, 1, did);
    assert.deepEqual(JSON.parse(other.stdout), { running: false });
  }
  assert.match(status("did:peer:2.Vz6MkAnotherStack").stderr, /not this lab's mediator: its DID is not the one in .*conf\/mediator\.toml/);
  // A record that differs from what answers.
  writeFileSync(join(dir, "did"), "did:peer:2.Vz6MkAnotherStack\n");
  assert.equal(status(MEDIATOR).status, 1);
  assert.match(status(MEDIATOR).stderr, /not the one recorded/);
  // A configuration that names another identity.
  writeFileSync(join(dir, "did"), `${MEDIATOR}\n`);
  writeFileSync(join(dir, "conf", "mediator.toml"), 'mediator_did = "did://did:peer:2.Vz6MkSomethingElse"\n');
  assert.equal(status(MEDIATOR).status, 1);
  // Every curl to loopback ignores the proxy variables.
  const curls = readFileSync(m.log, "utf8").trim().split("\n");
  assert.ok(curls.length >= 8);
  for (const line of curls) assert.match(line, /^--noproxy \* /, line);
});

test("lab/mediator.sh up records the configuration's DID only when what answers has it", { skip: !python311 && "python3 3.11 or later (tomllib) is not here" }, (t) => {
  const m = mediatorScript();
  t.after(() => m.sh(["down"]));
  const record = join(m.lab, "mediator", "did");
  // Something else answers on the port: up stops its own and writes no record.
  const other = m.sh(["up", "open"], "did:peer:2.Vz6MkAnotherStack");
  assert.equal(other.status, 1, other.stderr);
  assert.match(other.stderr, /not the mediator this lab started/);
  assert.equal(existsSync(record), false);
  // The control: this lab's mediator answers, the record is the configuration's identity, and status reports it.
  const up = m.sh(["up", "open"], MEDIATOR);
  assert.equal(up.status, 0, up.stderr);
  assert.equal(readFileSync(record, "utf8").trim(), MEDIATOR);
  assert.equal(JSON.parse(up.stdout).mediatorDid, MEDIATOR);
  for (const line of readFileSync(m.log, "utf8").trim().split("\n")) assert.match(line, /^--noproxy \* /, line);
});
