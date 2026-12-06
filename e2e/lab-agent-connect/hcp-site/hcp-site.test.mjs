// node --test e2e/lab-agent-connect/hcp-site/hcp-site.test.mjs
// The HCP test site with a fake CLI (testing/fake-cli.mjs) in a temporary home folder: no network, no real state.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { esc, OPERATOR, renderPage, SITE_NAME } from "./page.mjs";
import { parseTerminalQr, qrSvg } from "./qr.mjs";
import { createSite, isVtaAddress } from "./server.mjs";
import { createSession, DEFAULT_QUESTIONS, EXIT_DECLINED, EXIT_NO_ANSWER, failureFrom } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fake = path.join(here, "testing", "fake-cli.mjs");

/** A visit on the fake CLI, in a temporary home; `env` sets the fake's mode. */
function fakeVisit(t, env = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hcp-site-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const run = (_cmd, args, opts) => spawn(process.execPath, [fake, ...args], { ...opts, env: { ...opts.env, ...env } });
  const s = createSession({ plugin: "vta-agent-memory", vtaDid: "did:example:lab-vta", home, spawn: run, pollMs: 20 });
  t.after(() => s.stop());
  return s;
}

/** A one-scan visit on the fake CLI (`--await-vta`); `seen` collects the arguments it was started with. */
function oneScanVisit(t, env = {}, seen = []) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hcp-site-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const run = (_cmd, args, opts) => {
    seen.push(args);
    return spawn(process.execPath, [fake, ...args], { ...opts, env: { ...opts.env, ...env } });
  };
  const s = createSession({
    plugin: "vta-agent-memory",
    mediatorDid: "did:example:test-mediator",
    label: SITE_NAME,
    home,
    spawn: run,
    pollMs: 20,
  });
  t.after(() => s.stop());
  return s;
}

/** Wait until `test(snapshot)` holds, or fail after `ms`. */
async function until(session, ok, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const s = session.snapshot();
    if (ok(s)) return s;
    if (Date.now() > end)
      throw new Error(`timed out; last state ${JSON.stringify({ ...s, qr: s.qr ? "rows" : null })}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

test("qr: the CLI's drawing becomes squares, two rows per line, the border light", () => {
  // Square, as a QR code is: 20 wide and 10 lines (two rows of squares per line).
  const art = [
    "████████████████████",
    "█ ▀▀ ▄▄ ████████████",
    "█ ██ █▄ ████████████",
    ...Array(7).fill("████████████████████"),
  ].join("\n");
  const rows = parseTerminalQr(`log line\n\n${art}\n\n  link  x\n`);
  assert.equal(rows.length, 20);
  assert.equal(rows[0].length, 20);
  assert.ok(
    rows[0].every((d) => !d),
    "the top border is light",
  );
  assert.deepEqual(rows[2].slice(1, 4), [true, false, false], "space dark, upper half light on top");
  assert.deepEqual(rows[3].slice(1, 4), [true, true, true], "space dark, upper half dark below");
  assert.match(qrSvg(rows, 2), /^<svg [^>]*width="40" height="40"/);
});

test("qr: no drawing, or a short or ragged one, is null", () => {
  assert.equal(parseTerminalQr("Waiting for your approval…"), null);
  assert.equal(parseTerminalQr(Array(5).fill("████").join("\n")), null);
  assert.equal(parseTerminalQr([...Array(9).fill("████"), "█████"].join("\n")), null);
});

test("qr: a drawing read before all of it arrived is null, so the site reads again; the whole one is square", () => {
  // A long code's drawing comes in more than one read: its top part alone has whole, equal lines, but is not square.
  const line = "█".repeat(40);
  const whole = Array(20).fill(line);
  assert.equal(parseTerminalQr(`${whole.slice(0, 13).join("\n")}\n`), null, "the top 13 of 20 lines");
  const rows = parseTerminalQr(`${whole.join("\n")}\n  link  x\n`);
  assert.equal(rows.length, 40);
  assert.equal(rows[0].length, 40);
  // An odd number of squares: the last line's lower half is the quiet zone, one row more than the width.
  assert.ok(parseTerminalQr(Array(11).fill("█".repeat(21)).join("\n")), "21 wide, 11 lines");
  // As measured on a real one-scan code: 97 wide, 48 lines, so 96 rows (the last half-row cut). Taken.
  const real = parseTerminalQr(Array(48).fill("█".repeat(97)).join("\n"));
  assert.equal(real?.length, 96);
  assert.equal(real?.[0].length, 97);
  // Its top 32 lines, the part that was drawn squashed (485 by 320 at scale 5): refused.
  assert.equal(parseTerminalQr(Array(32).fill("█".repeat(97)).join("\n")), null);
});

test("page: every state says test site, not OAuth, with the fictional operator; text is escaped", () => {
  const base = { answers: [], refused: [] };
  for (const phase of ["idle", "starting", "waiting", "approved", "ended", "failed"]) {
    const html = renderPage({
      ...base,
      phase,
      link: "https://x.invalid/<b>",
      matchNumber: "1234",
      failure: { words: "<i>no</i>" },
    });
    assert.match(html, /Test site, not OAuth\./);
    assert.ok(html.includes(esc(OPERATOR)));
    assert.ok(
      !html.includes("x.invalid/<b>") && !html.includes("<i>no</i>"),
      `${phase}: what the CLI printed is escaped`,
    );
  }
  assert.equal(esc(`a<"&'>`), "a&lt;&quot;&amp;&#39;&gt;");
});

test("failureFrom: the CLI's own refusal, else why it stopped", () => {
  assert.equal(failureFrom("Not approved (permissionDenied): permission denied", 1).code, "permissionDenied");
  assert.equal(failureFrom("", 3).code, "stopped");
});

test("visit: link and number shown, approved, both questions read, then revoked; a later question is not asked", async (t) => {
  const s = fakeVisit(t, { FAKE_HCP_APPROVE_MS: "150", FAKE_HCP_REVOKE_AFTER: String(DEFAULT_QUESTIONS.length) });
  s.start();
  const waiting = await until(s, (x) => x.phase === "waiting" && x.qr);
  assert.equal(waiting.matchNumber, "1234");
  assert.match(waiting.link, /^https:\/\/link\.example\.invalid\//);
  assert.equal(waiting.qr.length, 48);
  assert.equal(waiting.qr[0].length, 48, "square");
  const ended = await until(s, (x) => x.phase === "ended");
  assert.equal(ended.grant.id, "urn:uuid:00000000-0000-4000-8000-0000000000aa");
  assert.deepEqual(
    ended.answers.map((a) => a.question),
    [...DEFAULT_QUESTIONS],
  );
  assert.deepEqual(ended.answers[0].texts, ["Prefers a window seat"]);
  assert.equal(ended.ended.reason, "revoked");
  assert.ok(s.askAfterEnd("Where do I like to sit?"));
  assert.equal(s.snapshot().refused.length, 1);
  assert.match(renderPage(s.snapshot()), /Access ended/);
});

test("visit: Read again asks the questions once more while the grant lasts, and not while a read is under way", async (t) => {
  const s = fakeVisit(t, { FAKE_HCP_APPROVE_MS: "50" });
  s.start();
  const first = await until(
    s,
    (x) => x.phase === "approved" && x.answers.length === DEFAULT_QUESTIONS.length && !x.asking,
  );
  assert.equal(first.reads, 1);
  assert.match(renderPage(first), /Read once, last at /);
  assert.ok(s.readAgain());
  assert.equal(s.readAgain(), false, "a second press while reading does nothing");
  const again = await until(s, (x) => x.answers.length === 2 * DEFAULT_QUESTIONS.length && !x.asking);
  assert.equal(again.phase, "approved");
  assert.equal(again.reads, 2);
  const html = renderPage(again);
  assert.match(html, /Read again/);
  assert.match(html, /Read 2 times, last at \d\d:\d\d UTC\./);
  for (const q of DEFAULT_QUESTIONS) {
    assert.equal(html.split(esc(q)).length - 1, 1, `each question shows once, not once per read: ${q}`);
  }
  assert.doesNotMatch(html, /Add a memory/, "the hint says only what the button does");
});

test("visit: a code that is never approved ends as failed, in plain words", async (t) => {
  const s = fakeVisit(t, { FAKE_HCP_MODE: "expire", FAKE_HCP_EXPIRE_MS: "100" });
  s.start();
  const failed = await until(s, (x) => x.phase === "failed");
  assert.equal(failed.failure.code, "permissionDenied");
  assert.equal(failed.grant, null);
  assert.match(renderPage(failed), /Not connected/);
});

test("isVtaAddress: a did:webvh with a host is taken; anything else is not", () => {
  for (const ok of ["did:webvh:QmAbc123:vta.example.invalid", "did:webvh:QmAbc:host.example.invalid:people:me"])
    assert.ok(isVtaAddress(ok), ok);
  for (const bad of [
    "",
    "did:webvh:QmAbc",
    "did:key:z6MkTest",
    "https://vta.example.invalid",
    "did:webvh:QmAbc:host.example.invalid extra",
    "did:webvh:QmAbc:host\n.example.invalid",
    `did:webvh:Qm:${"a".repeat(600)}`,
  ])
    assert.ok(!isVtaAddress(bad), JSON.stringify(bad));
});

test("visit: the CLI is started with the address the visit was given, and nothing else", async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "hcp-site-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const seen = [];
  const run = (_cmd, args, opts) => {
    seen.push(args);
    return spawn(process.execPath, [fake, ...args], opts);
  };
  const typed = "did:webvh:QmTyped:vta.example.invalid";
  const s = createSession({ plugin: "vta-agent-memory", vtaDid: typed, home, spawn: run, pollMs: 20 });
  t.after(() => s.stop());
  s.start();
  await until(s, (x) => x.phase === "waiting");
  assert.deepEqual(seen, [["hcp", "connect", "--vta-did", typed]]);
});

test("site: routes without a socket; the typed address makes one visit, a bad one makes none", async () => {
  const made = [];
  const site = createSite({
    makeSession: (vtaDid) => {
      const v = {
        vtaDid,
        started: false,
        stopped: false,
        start() {
          this.started = true;
        },
        stop() {
          this.stopped = true;
        },
        snapshot: () => ({
          phase: "waiting",
          answers: [],
          refused: [],
          matchNumber: "1234",
          link: "https://link.example.invalid/t",
        }),
        askAfterEnd: () => false,
      };
      made.push(v);
      return v;
    },
  });
  const call = async (method, url, body = "") => {
    const req = Object.assign(Readable.from(body ? [body] : []), { method, url });
    const res = {
      status: 0,
      headers: {},
      text: "",
      writeHead(st, h) {
        this.status = st;
        this.headers = h ?? {};
      },
      end(b) {
        this.text = String(b ?? "");
      },
    };
    await site(req, res);
    return res;
  };
  const first = await call("GET", "/");
  assert.match(first.text, /name="vta"/, "the first page asks for the VTA's address");
  assert.match(first.text, /Copy it from your VTA host's page/);
  assert.equal((await call("POST", "/start", "vta=")).status, 303);
  assert.equal(made.length, 0, "no address, no visit: the site has no default");
  assert.equal((await call("POST", "/start", "vta=did%3Akey%3Az6MkTest")).status, 303);
  assert.equal(made.length, 0, "a key is not a VTA's address");
  assert.match((await call("GET", "/")).text, /That isn&#39;t a VTA&#39;s address/);
  const typed = "did:webvh:QmTyped:vta.example.invalid";
  assert.equal((await call("POST", "/start", `vta=${encodeURIComponent(` ${typed} `)}`)).status, 303);
  assert.equal(made.length, 1);
  assert.equal(made[0].vtaDid, typed, "the visit gets exactly what was typed, trimmed");
  assert.ok(made[0].started);
  assert.equal(
    (await call("POST", "/start", `vta=${encodeURIComponent("did:webvh:QmOther:x.example.invalid")}`)).status,
    303,
  );
  assert.equal(made.length, 1, "a visit under way is not replaced");
  assert.match((await call("GET", "/")).text, /1234/);
  assert.equal((await call("POST", "/reset")).status, 303);
  assert.ok(made[0].stopped);
  const after = await call("GET", "/");
  assert.ok(!after.text.includes(typed), "after Start over nothing of the last address is shown");
  assert.doesNotMatch(after.text, /That isn/);
  assert.equal((await call("GET", "/nope")).status, 404);
});

test("failureFrom: one scan's said-no and no-answer exits, in plain words; only on one scan", () => {
  assert.equal(failureFrom("", EXIT_DECLINED, "one-scan").code, "declined");
  assert.match(failureFrom("", EXIT_DECLINED, "one-scan").words, /You said no on your phone/);
  assert.equal(failureFrom("", EXIT_NO_ANSWER, "one-scan").code, "no-answer");
  assert.match(failureFrom("", EXIT_NO_ANSWER, "one-scan").words, /did not answer before the code expired/);
  // The paste way's CLI gives 3 and 4 no such meaning: it stopped.
  assert.equal(failureFrom("", EXIT_DECLINED).code, "stopped");
  assert.equal(failureFrom("", EXIT_NO_ANSWER, "paste").code, "stopped");
});

test("one scan: the CLI waits for the phone; its code is shown, then the number, then the grant", async (t) => {
  const seen = [];
  const s = oneScanVisit(t, { FAKE_VTA_ANSWER_MS: "150", FAKE_HCP_APPROVE_MS: "150" }, seen);
  s.start();
  const asking = await until(s, (x) => x.phase === "asking");
  assert.deepEqual(seen, [
    ["hcp", "connect", "--await-vta", "--label", SITE_NAME, "--mediator-did", "did:example:test-mediator"],
  ]);
  assert.equal(asking.mode, "one-scan");
  assert.match(asking.link, /_type=\/vti\/flow\/vta-ask\/0\.1/, "the code shown is the one-scan code");
  assert.ok(asking.qr, "its QR is drawn");
  assert.equal(asking.matchNumber, null, "no number before the phone answers");
  const waiting = await until(s, (x) => x.phase === "waiting");
  assert.equal(waiting.matchNumber, "1234");
  assert.equal(waiting.link, asking.link, "the event has no link: the code shown stays");
  await until(s, (x) => x.phase === "approved");
});

test("one scan: a read that ends inside a block character still draws the code (UTF-8 across reads)", async (t) => {
  // The drawing's top half, then one byte of the next block character alone, then its other two bytes and the rest.
  const s = oneScanVisit(t, { FAKE_QR_SPLIT_MS: "40", FAKE_QR_SPLIT_BYTE_MS: "40", FAKE_VTA_ANSWER_MS: "400" });
  s.start();
  const asking = await until(s, (x) => x.phase === "asking" && x.qr);
  assert.ok(asking.qr, "its QR is drawn");
  assert.match(asking.link, /_type=\/vti\/flow\/vta-ask\/0\.1/);
});

test("CONTROL: the same split, each read added to a string on its own, breaks the character for good", () => {
  const bytes = Buffer.from("█\n", "utf8");
  assert.equal(bytes.length, 4, "a block character is 3 bytes");
  let text = "";
  for (const read of [bytes.subarray(0, 1), bytes.subarray(1)]) text += read;
  assert.ok(text.includes("\ufffd"), "each half became U+FFFD");
  assert.equal(parseTerminalQr(Array(11).fill(text.trim().repeat(21)).join("\n")), null);
});

test("one scan: the phone says no, or does not answer, and the visit ends in those words", async (t) => {
  const no = oneScanVisit(t, { FAKE_VTA_ANSWER: "no" });
  no.start();
  const said = await until(no, (x) => x.phase === "failed");
  assert.equal(said.failure.code, "declined");
  assert.equal(said.matchNumber, null);
  const none = oneScanVisit(t, { FAKE_VTA_ANSWER: "none" });
  none.start();
  const silent = await until(none, (x) => x.phase === "failed");
  assert.equal(silent.failure.code, "no-answer");
});

test("page: one scan offered first, the paste box behind it; its code, then its number; AI agents, not My Agent", () => {
  const idle = renderPage({ phase: "idle", answers: [], refused: [], oneScan: true });
  assert.match(idle, /name="how" value="one-scan"/);
  assert.match(idle, /<summary>Paste your VTA's address instead<\/summary>[\s\S]*name="vta"/);
  const pasteOnly = renderPage({ phase: "idle", answers: [], refused: [], oneScan: false });
  assert.doesNotMatch(pasteOnly, /one-scan/);
  assert.match(pasteOnly, /name="vta"/);
  const rows = [
    [true, false],
    [false, true],
  ];
  const asking = renderPage({
    phase: "asking",
    mode: "one-scan",
    link: "https://x.example.invalid/t",
    qr: rows,
    answers: [],
    refused: [],
  });
  assert.match(asking, /AI agents → Memory access → Connect an agent/);
  assert.match(asking, /<svg/);
  assert.match(asking, /connect this site to your VTA/);
  assert.match(asking, /gives this site your VTA's address \(the one your phone is linked to\), and nothing else/);
  assert.match(asking, /http-equiv="refresh"/, "the page follows the phone's answer");
  const number = renderPage({
    phase: "waiting",
    mode: "one-scan",
    matchNumber: "1234",
    qr: rows,
    answers: [],
    refused: [],
  });
  assert.match(number, /1234/);
  assert.doesNotMatch(number, /<svg/, "after yes, no second code to scan");
  for (const page of [idle, pasteOnly, asking, number]) assert.doesNotMatch(page, /My Agent/);
});

test("site: Connect starts one scan only when it is set up; the paste box still works", async () => {
  const made = [];
  const fakeVisitFor = (vtaDid) => ({
    vtaDid,
    started: false,
    start() {
      this.started = true;
    },
    stop() {},
    snapshot: () => ({ phase: "asking", mode: "one-scan", answers: [], refused: [] }),
    askAfterEnd: () => false,
  });
  const call =
    (site) =>
    async (method, url, body = "") => {
      const req = Object.assign(Readable.from(body ? [body] : []), { method, url });
      const res = {
        status: 0,
        text: "",
        writeHead(st) {
          this.status = st;
        },
        end(b) {
          this.text = String(b ?? "");
        },
      };
      await site(req, res);
      return res;
    };
  const off = call(createSite({ makeSession: (v) => (made.push(fakeVisitFor(v)), made.at(-1)) }));
  assert.equal((await off("POST", "/start", "how=one-scan")).status, 303);
  assert.equal(made.length, 0, "not set up: no visit");
  assert.match((await off("GET", "/")).text, /One scan is not set up/);
  const on = call(createSite({ oneScan: true, makeSession: (v) => (made.push(fakeVisitFor(v)), made.at(-1)) }));
  assert.match((await on("GET", "/")).text, /value="one-scan"/);
  assert.equal((await on("POST", "/start", "how=one-scan")).status, 303);
  assert.equal(made.length, 1);
  assert.equal(made[0].vtaDid, undefined, "one scan: no address, the phone names it");
  assert.ok(made[0].started);
});

test("one scan: a drawing that arrives in two parts is shown only whole, and square", async (t) => {
  // As on a real run: the long code's drawing reached the site in two reads, and the top part alone was drawn (squashed).
  const s = oneScanVisit(t, { FAKE_QR_SPLIT_MS: "400", FAKE_VTA_ANSWER_MS: "5000" });
  s.start();
  await new Promise((r) => setTimeout(r, 150));
  const early = s.snapshot();
  assert.equal(early.qr, null, "only the top half has arrived: no picture yet");
  const asking = await until(s, (x) => x.phase === "asking" && x.qr);
  assert.equal(asking.qr.length, 48, "all 24 lines, two rows each");
  assert.equal(asking.qr[0].length, 48, "as wide as it is tall");
  assert.match(renderPage(asking), /<svg [^>]*width="240" height="240"/);
});

test("site: a name of its own (HCP_SITE_NAME) is on its page and in /state.json; without one, SITE_NAME", async () => {
  const visit = { start() {}, stop() {}, snapshot: () => ({ phase: "asking", mode: "one-scan", answers: [], refused: [] }) };
  const get = async (site, url) => {
    const res = { status: 0, text: "", writeHead(st) { this.status = st; }, end(b) { this.text = String(b ?? ""); } };
    await site(Object.assign(Readable.from([]), { method: "GET", url }), res);
    return res.text;
  };
  const named = createSite({ oneScan: true, name: "Test School A", makeSession: () => visit });
  assert.match(await get(named, "/"), /<h1>Test School A<\/h1>/);
  assert.match(await get(named, "/"), /<title>Test School A \(test site\)<\/title>/);
  assert.equal(JSON.parse(await get(named, "/state.json")).site, "Test School A");
  // CONTROL: no name given, the site is SITE_NAME, as before.
  const plain = createSite({ makeSession: () => visit });
  assert.match(await get(plain, "/"), new RegExp(`<h1>${SITE_NAME}</h1>`));
  assert.equal(JSON.parse(await get(plain, "/state.json")).site, SITE_NAME);
  assert.match(renderPage({ phase: "idle", answers: [], refused: [] }, "Test School B"), /<h1>Test School B<\/h1>/);
});

test("a site's own time (HCP_SITE_EXPIRES_IN): the CLI is asked for --expires-in; none given, the flag is left out", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "hcp-site-test-"));
  try {
    const seen = [];
    const capture = (_cmd, args) => {
      seen.push(args);
      return { stdin: { write() {} }, stdout: { setEncoding() {}, on() {} }, stderr: { setEncoding() {}, on() {} }, on() {}, kill() {} };
    };
    const base = { plugin: "vta-agent-memory", mediatorDid: "did:example:m", label: "Test School B", home, spawn: capture, pollMs: 60000 };
    const timed = createSession({ ...base, expiresIn: 3600 });
    timed.start();
    timed.stop();
    assert.deepEqual(seen[0].slice(-2), ["--expires-in", "3600"]);
    assert.ok(seen[0].includes("--await-vta"));
    // CONTROL: no time of its own, no flag: the VTA's default.
    const plain = createSession(base);
    plain.start();
    plain.stop();
    assert.ok(!seen[1].includes("--expires-in"));
    // The CLI's own bounds, refused before anything runs.
    assert.throws(() => createSession({ ...base, expiresIn: 30 }), /60 to 86400/);
    assert.throws(() => createSession({ ...base, expiresIn: 1.5 }), /60 to 86400/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
