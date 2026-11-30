// The P0 lab run, offline: the guard, the rows against an in-memory lab, and the command line with no lab at all.
//
// The rows are tested the way a row is trusted: a lab that behaves as measured passes every row, and each way the
// lab could misbehave fails the row meant to catch it, and no other VTA row by accident.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeLab } from "./fake-lab.mjs";
import { addressableDid, callableUrl, hostOfDid, inside, labDir, Refusal, tunnelHosts } from "./guard.mjs";
import { FAIL, MAILBOX_REFUSALS, MEASURED, NOT_COUNTED, NOT_COVERED, NOT_RUN, PASS, READ_PURPOSE, ROWS, runRows, same, summarize } from "./rows.mjs";
import { PLAYED_BY, rowsMarkdown } from "./run.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const RUN = join(here, "run.mjs");
const statusOf = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.status]));
const run = async (faults, extra) => {
  const lab = fakeLab(faults);
  const rows = await runRows(lab.ctx(extra));
  return { lab, rows, status: statusOf(rows), row: (id) => rows.find((r) => r.id === id) };
};
const ALL = ROWS.map((row) => row.id);
/** The judged rows that need only the VTA. `revoke-open-session` is recorded and never judged. */
const VTA_ROWS = ALL.filter((id) => id !== "chat" && id !== "mediator-refusals" && id !== "revoke-open-session");
const JUDGED = ALL.filter((id) => id !== "revoke-open-session");

// ───────────────────────────────────────────────────────────────── the guard

/** A home folder with a live stack directory in it, a lab inside that, a lab elsewhere and a link to the live one. */
function homes() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "p0-exit-")));
  const home = join(root, "home");
  mkdirSync(join(home, "vti-stack", "agent-connect-lab"), { recursive: true });
  mkdirSync(join(root, "lab"), { recursive: true });
  symlinkSync(join(home, "vti-stack"), join(root, "link-to-live"));
  symlinkSync(join(home, "vti-stack", "agent-connect-lab"), join(root, "link-to-lab"));
  return { root, home };
}

test("the lab directory: required, absolute, existing, and never the live stack's", () => {
  const { root, home } = homes();
  const dir = (LAB_STACK_DIR, more = {}) => labDir({ LAB_STACK_DIR, ...more }, { home });
  assert.throws(() => labDir({}, { home }), (e) => e instanceof Refusal && /LAB_STACK_DIR is not set/.test(e.message));
  assert.throws(() => dir(""), Refusal);
  assert.throws(() => dir("lab"), /absolute/);
  assert.throws(() => dir(join(root, "nowhere")), /names no directory/);
  assert.throws(() => dir(join(home, "vti-stack")), /live shared stack's directory/);
  assert.throws(() => dir(`${join(home, "vti-stack")}/`), /live shared stack's directory/);
  // A link to the live stack does not pass.
  assert.throws(() => dir(join(root, "link-to-live")), /live shared stack's directory/);
  // Nor does a folder that holds it.
  assert.throws(() => dir(home), /contains the live shared stack's directory/);
  assert.throws(() => dir(root), /contains the live shared stack's directory/);
  // The live stack's override is refused whatever the directory.
  assert.throws(() => dir(join(root, "lab"), { LAB_ALLOW_LIVE_DOMAINS: "1" }), /LAB_ALLOW_LIVE_DOMAINS/);
  // ref-25's own lab, inside ~/vti-stack, is a lab; so is a directory elsewhere, and a link to a lab.
  assert.equal(dir(join(home, "vti-stack", "agent-connect-lab")), join(home, "vti-stack", "agent-connect-lab"));
  assert.equal(dir(join(root, "lab")), join(root, "lab"));
  assert.equal(dir(join(root, "link-to-lab")), join(home, "vti-stack", "agent-connect-lab"));
});

test("a URL the run would call: loopback, or a listed tunnel host; never the live stack or the Farm", () => {
  for (const url of ["http://127.0.0.1:8161", "http://localhost:8161/x", "ws://127.0.0.1:7061/ws", "http://[::1]:8161"]) {
    assert.ok(callableUrl(url, "it"));
  }
  const denied = [
    "https://keyring-vti-vta.ngrok.app",
    "https://KEYRING-VTI-mediator.ngrok.app",
    "https://keyring-signin-portal.ngrok.app",
    "https://vtc-keyring-lab-community.ic3.dev",
    "https://mediator.ic3.dev/mediator/v1",
    "wss://mediator.ic3.dev/ws",
    "https://ic3.dev",
    "https://webvh.firstperson.dev",
  ];
  for (const url of denied) {
    assert.throws(() => callableUrl(url, "it"), Refusal, url);
    // Listing a denied host does not allow it.
    assert.throws(() => callableUrl(url, "it", { tunnels: [new URL(url).hostname.toLowerCase()] }), /local lab only/, url);
  }
  assert.throws(() => callableUrl("https://quiet-river.trycloudflare.com", "it"), /not loopback/);
  assert.equal(callableUrl("https://quiet-river.trycloudflare.com", "it", { tunnels: ["quiet-river.trycloudflare.com"] }), "quiet-river.trycloudflare.com");
  // The exact host, not one that ends with it or contains it.
  assert.throws(() => callableUrl("https://x.quiet-river.trycloudflare.com", "it", { tunnels: ["quiet-river.trycloudflare.com"] }), /not loopback/);
  assert.throws(() => callableUrl("https://notic3.dev.example", "it"), /not loopback/);
  assert.throws(() => callableUrl("no url", "it"), /is not a URL/);
  assert.deepEqual(tunnelHosts({ LAB_TUNNEL_HOSTS: " A.example ,b.example,," }), ["a.example", "b.example"]);
  assert.deepEqual(tunnelHosts({}), []);
});

test("a DID the run would address: its host must not be a denied one", () => {
  assert.equal(hostOfDid("did:webvh:QmScid:localhost%3A8161"), "localhost");
  assert.equal(hostOfDid("did:webvh:QmScid:quiet-river.trycloudflare.com"), "quiet-river.trycloudflare.com");
  assert.equal(hostOfDid("did:web:example.org:path"), "example.org");
  assert.equal(hostOfDid("did:key:z6Mk"), undefined);
  assert.equal(hostOfDid("did:peer:2.Vz6Mk"), undefined);
  assert.ok(addressableDid("did:webvh:QmScid:localhost%3A8161", "it"));
  assert.equal(addressableDid("did:key:z6Mk", "it"), undefined);
  assert.throws(() => addressableDid("did:webvh:QmScid:vtc-keyring-lab-community.ic3.dev", "it"), /VTA Farm/);
  assert.throws(() => addressableDid("did:webvh:QmScid:keyring-vti-vta.ngrok.app", "it"), /live shared stack/);
  assert.throws(() => addressableDid("did:web:keyring-vti-vta.ngrok.app", "it"), Refusal);
});

test("inside: a path under a directory, and not the directory itself or a sibling", () => {
  assert.equal(inside("/lab", "/lab/vta/admin-seed.hex"), true);
  assert.equal(inside("/lab", "/lab"), false);
  assert.equal(inside("/lab", "/lab-other/vta/admin-seed.hex"), false);
  assert.equal(inside("/lab", "/elsewhere/admin-seed.hex"), false);
});

// ───────────────────────────────────────────────────────────────── the rows

test("a lab that does all the plan asks passes every judged row, and the run is a PASS", async () => {
  const { rows, status, row, lab } = await run();
  assert.deepEqual(Object.keys(status), ALL);
  for (const id of JUDGED) assert.equal(status[id], PASS, `${id}: ${JSON.stringify(row(id))}`);
  assert.equal(status["revoke-open-session"], MEASURED);
  assert.deepEqual(summarize(rows), { summary: { rows: 11, pass: 10, fail: 0, notRun: 0, notCounted: 0, measured: 1 }, exit: PASS });
  // The evidence a companion would cite.
  assert.equal(row("revoke").evidence.revokingTheStaleKey, "acl/revoke:subjectNotPresent");
  assert.equal(row("revoke").evidence.theAgentsNextCalls.memoryGet, "vta/memory/get:purposeNotGranted");
  assert.deepEqual(row("revoke").evidence.memoryBeforeRevoke, { put: "ok", get: "ok" });
  assert.equal(row("memory-outside").evidence.put, "vta/memory/put:contextForbidden");
  assert.equal(row("memory-inside").evidence.getNamingNoPurpose, "vta/memory/get:purposeNotGranted");
  assert.equal(row("grant-4h").evidence.lifetimeSecondsByTheVtasStamp, 4 * 3600);
  assert.equal(row("keep-connected").evidence.expiresAtAfter, null);
  assert.equal(row("mediator-refusals").evidence.mediatorConfiguration, "mailbox");
  assert.deepEqual(row("revoke-open-session").evidence.answeredOk, []);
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
});

test("an entry is compared as data: the order of its members does not matter, the order of a list does", () => {
  assert.equal(same({ scope: "listed", purposes: ["a", "b"] }, { purposes: ["a", "b"], scope: "listed" }), true);
  assert.equal(same({ a: { x: 1, y: [{ p: 1, q: 2 }] } }, { a: { y: [{ q: 2, p: 1 }], x: 1 } }), true);
  assert.equal(same({ purposes: ["a", "b"] }, { purposes: ["b", "a"] }), false);
  assert.equal(same({ a: 1 }, { a: 1, b: undefined }), true);
  assert.equal(same({ a: 1 }, { a: 2 }), false);
});

test("a recorded row is never judged: what it records changes neither its status nor the run's word", async () => {
  const { rows, status, row } = await run({ openSessionWritesServedAfterRevoke: true });
  assert.equal(status["revoke-open-session"], MEASURED);
  assert.deepEqual(row("revoke-open-session").evidence.answeredOk, ["memoryPut", "memoryDelete", "memoryListWithoutValues"]);
  assert.equal(row("revoke-open-session").evidence.theWriteIsInTheMemory, true);
  assert.equal(typeof row("revoke-open-session").evidence.thatSessionEndsAt, "string");
  assert.match(row("revoke-open-session").why, /under measurement.*does not count/);
  // The judged revoke row asks for the reads, the sign-in and the enrolment, and those are refused here.
  assert.equal(status.revoke, PASS);
  assert.equal(summarize(rows).exit, PASS);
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

/**
 * Each way the lab could misbehave: the rows that must fail for it, and the rows that cannot then be judged (NOT RUN).
 * Every other VTA row must still pass.
 */
const FAULTS = [
  [{ outsideAllowed: ["put"] }, ["memory-outside"]],
  [{ outsideAllowed: ["get"] }, ["memory-outside"]],
  [{ outsideAllowed: ["list"] }, ["memory-outside"]],
  [{ revokeDoesNotRemove: true }, ["revoke"]],
  [{ revokeOfAStaleKeyAnswersOk: true }, ["revoke"]],
  [{ revokeLeavesTheDevice: true }, ["revoke"]],
  // Dead in every way but one: still listed.
  [{ revokeLeavesTheEntryListed: true }, ["revoke"]],
  [{ signInAfterRevokeAccepted: true }, ["revoke"]],
  [{ signInWithASwappedOutKeyAccepted: true }, ["revoke"]],
  [{ openSessionReadsServedAfterRevoke: true }, ["revoke"]],
  [{ readsNotPurposeBound: true }, ["memory-inside"]],
  [{ swapDropsTheExpiry: true }, ["connect", "grant-4h"]],
  [{ swapKeepsTheOldEntry: true }, ["connect", "revoke"]],
  // The device names a key that holds no entry, so the entry cannot be read back by it: the 4-hour row has nothing to judge.
  [{ deviceListNamesAnOldKey: true }, ["connect", "revoke", "grant-4h:NOT RUN"], ["revoke-open-session"]],
  // An expiry the VTA moved an hour on: the entry is not the one sent, and the short-lived agent outlives its wait.
  [{ grantRewritesExpiry: true }, ["connect", "grant-4h", "expiry"]],
  [{ grantDropsAPurpose: true }, ["connect"]],
  // The device names another key that holds the very same entry: only "the device names the agent's key" can tell.
  [{ deviceListNamesATwin: true }, ["connect", "revoke"]],
  // Half a minute on: inside the two minutes the lifetime allows, so only the string itself can tell.
  [{ grantShiftsExpiryMs: 30000 }, ["connect", "grant-4h", "expiry"]],
  // The string is the one sent, and by the VTA's own stamp the entry lives 5 hours.
  [{ createdAtIsAnHourEarly: true }, ["grant-4h"]],
  // `acl/show` and `acl/list` disagreeing is caught wherever the two are compared.
  [{ showDiffersFromList: true }, ["connect", "extend", "keep-connected"]],
  [{ deviceKindIsNotAnAgent: true }, ["connect"]],
  [{ extendIgnored: true }, ["extend"]],
  [{ extendRenamesTheEntry: true }, ["extend"]],
  [{ nullDoesNotClear: true }, ["keep-connected"]],
  [{ clearRefused: true }, ["keep-connected"]],
  [{ clearRenamesTheEntry: true }, ["keep-connected"]],
  [{ openSessionServedAfterExpiry: true }, ["expiry"]],
  [{ expiryNotEnforcedAtSignIn: true }, ["expiry"]],
];
for (const [faults, failing, unjudged = []] of FAULTS) {
  test(`a lab where ${JSON.stringify(faults)} fails ${failing.join(" and ")}, and only that`, async () => {
    const { rows, status, row } = await run(faults);
    for (const id of VTA_ROWS) assert.equal(status[id], failing.includes(id) ? FAIL : failing.includes(`${id}:NOT RUN`) ? NOT_RUN : PASS, `${id}: ${JSON.stringify(row(id))}`);
    for (const id of unjudged) assert.equal(status[id], NOT_RUN, id);
    assert.equal(summarize(rows).exit, FAIL);
  });
}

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
  const { status } = await run({ putFails: true });
  assert.equal(status["memory-inside"], FAIL);
  assert.equal(status["memory-outside"], FAIL);
  assert.equal(Object.keys(status).length, ALL.length);
});

test("the administrator refused at the lab VTA fails every VTA row", async () => {
  const { status, rows } = await run({ adminCannotSignIn: true });
  for (const id of VTA_ROWS) assert.equal(status[id], FAIL, id);
  assert.equal(status.chat, NOT_RUN);
  assert.equal(summarize(rows).exit, FAIL);
});

for (const faults of [{ chatDropsDelivery: true }, { chatWrongSender: true }, { chatLosesTheThread: true }, { chatGarblesText: true }, { selfGrantRefused: true }, { selfGrantUnconfirmed: true }, { chatCannotAttach: true }]) {
  test(`a mediator where ${JSON.stringify(faults)} fails the chat row`, async () => {
    assert.ok(Object.keys(faults).length === 1);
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
    assert.deepEqual(summarize(rows), { summary: { rows: 11, pass: 9, fail: 0, notRun: 0, notCounted: 1, measured: 1 }, exit: "INCOMPLETE" });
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
  // And none of them holds on the open configuration's recording for the no-session sender, which is why the row asks for mailbox.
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

// ───────────────────────────────────────────────────────────────── what the run writes and says

test("rows.md states who played whom, carries every row with its evidence, and lists what is not covered", async () => {
  const { rows } = await run({ mediatorMode: "open" });
  const { summary, exit } = summarize(rows);
  const text = rowsMarkdown({ runId: "r1", ranAt: "2026-11-30T12:00:00.000Z", exit, summary, rows, lab: { vta: { source: { version: "0.87.2", commit: "bf35b6787aaaa" } }, mediator: { mode: "open", source: { version: "0.53.0", commit: "f6ed8159abbbb" } } } });
  assert.ok(text.includes(PLAYED_BY));
  assert.match(PLAYED_BY, /administrator key/);
  assert.match(PLAYED_BY, /does not prove the phone's code path/);
  assert.match(text, /INCOMPLETE/);
  assert.match(text, /\*\*NOT COUNTED\*\*: the mediator is in the 'open' configuration/);
  for (const row of ROWS) assert.ok(text.includes(row.title.replace(/\|/g, "\\|")), row.id);
  for (const line of NOT_COVERED) assert.ok(text.includes(line));
  assert.match(NOT_COVERED.join(" "), /pairing number and the biometric/);
  assert.match(text, /9 passed, 0 failed, 0 not run, 1 not counted, 1 recorded and not judged, of 11 rows/);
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

/** Run the script with a HOME of its own, so the guard's ~/vti-stack is a folder of the test's. */
function cli(args, env, { preload } = {}) {
  return spawnSync(process.execPath, [...(preload ? ["--import", preload] : []), RUN, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
}

test("the command line refuses with exit 2 and contacts nothing: no directory, the live stack's, a bad argument", () => {
  const { root, home } = homes();
  const refused = (result, pattern) => {
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, pattern);
  };
  refused(cli([], { HOME: home }), /refusing: LAB_STACK_DIR is not set/);
  refused(cli(["--dry-run"], { HOME: home }), /refusing: LAB_STACK_DIR is not set/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: join(home, "vti-stack") }), /live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: join(root, "link-to-live") }), /live shared stack's directory/);
  refused(cli(["--dry-run"], { HOME: home, LAB_STACK_DIR: join(root, "lab"), LAB_ALLOW_LIVE_DOMAINS: "1" }), /LAB_ALLOW_LIVE_DOMAINS/);
  refused(cli(["--dry-run", "--fast"], { HOME: home, LAB_STACK_DIR: join(root, "lab") }), /unknown argument: --fast/);
  refused(cli(["--dry-run", "--only", "connect,nothing"], { HOME: home, LAB_STACK_DIR: join(root, "lab") }), /--only names no such row: nothing/);
  refused(cli(["--dry-run", "--expiry-seconds", "1"], { HOME: home, LAB_STACK_DIR: join(root, "lab") }), /--expiry-seconds/);
});

test("a dry run prints every row's plan, contacts nothing and writes nothing", () => {
  const { root, home } = homes();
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

test("a dry run refuses a lab whose VTA is at a denied host, or off loopback", () => {
  const { root, home } = homes();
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
});

test("a real run in a directory with no lab refuses before it calls anything", () => {
  const { root, home } = homes();
  const result = cli([], { HOME: home, LAB_STACK_DIR: join(root, "lab") });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /no lab VTA is running in/);
  assert.deepEqual(readdirSync(join(root, "lab")), []);
});
