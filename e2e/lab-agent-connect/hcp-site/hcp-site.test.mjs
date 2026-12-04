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
import { esc, OPERATOR, renderPage } from "./page.mjs";
import { parseTerminalQr, qrSvg } from "./qr.mjs";
import { createSite, isVtaAddress } from "./server.mjs";
import { createSession, DEFAULT_QUESTIONS, failureFrom } from "./session.mjs";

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
  const art = ["██████████", "█ ▀▀ ▄▄ ██", "█ ██ █▄ ██", ...Array(7).fill("██████████")].join("\n");
  const rows = parseTerminalQr(`log line\n\n${art}\n\n  link  x\n`);
  assert.equal(rows.length, 20);
  assert.equal(rows[0].length, 10);
  assert.ok(
    rows[0].every((d) => !d),
    "the top border is light",
  );
  assert.deepEqual(rows[2].slice(1, 4), [true, false, false], "space dark, upper half light on top");
  assert.deepEqual(rows[3].slice(1, 4), [true, true, true], "space dark, upper half dark below");
  assert.match(qrSvg(rows, 2), /^<svg [^>]*width="20" height="40"/);
});

test("qr: no drawing, or a short or ragged one, is null", () => {
  assert.equal(parseTerminalQr("Waiting for your approval…"), null);
  assert.equal(parseTerminalQr(Array(5).fill("████").join("\n")), null);
  assert.equal(parseTerminalQr([...Array(9).fill("████"), "█████"].join("\n")), null);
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
  assert.equal(waiting.qr.length, 24);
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
