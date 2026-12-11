#!/usr/bin/env node
/**
 * The HCP test site (W9 of docs/plans/agent-connect-plan/2026-12-03-bam-2.md): a small web site with made-up data
 * that asks a person's VTA for an HCP grant through the agent's CLI, shows the QR code and the 4-digit number, shows
 * what it read once the person approves in Keyring, and shows that access ended after Revoke. Lab only.
 *
 *   HCP_SITE_PLUGIN=<vta-agent-memory built with hcp> HCP_SITE_HOME=<an empty folder of its own> \
 *   [HCP_SITE_MEDIATOR_DID=<the mediator for one scan>] [HCP_SITE_PORT=8787] [HCP_SITE_NAME=<a made-up name>] node server.mjs
 *
 * HCP_SITE_NAME names the site on its page and in its one-scan code (the name the phone offers for the agent): two sites
 * side by side (e2e/gate/legs/classroom.sh's two test schools) are told apart by it. Without it, SITE_NAME.
 * HCP_SITE_EXPIRES_IN (seconds, 60 to 86400) is how long the site asks to read (`hcp connect --expires-in`); without
 * it, the VTA's default. Each of the two schools asks for its own time.
 * SCHOOL_* (school.mjs) make the site a made-up school's enrollment form, the demo video's: "Fill with Keyring", the
 * form filled from the profile with each field's source, and Submit (POST /submit). SCHOOL_NAME and SCHOOL_EXPIRES are
 * HCP_SITE_NAME and HCP_SITE_EXPIRES_IN by their school names; the HCP_SITE_ ones win where both are set.
 * With ANTHROPIC_API_KEY set, a Claude model (SCHOOL_FILL_MODEL, default claude-haiku-5-5) reads the notes into a
 * school's form, the rules as the fallback (model-fill.mjs); without it, the rules alone. /state.json says which: `ai`
 * (a model is set up), `filling` (it is reading the notes now), `by` for the form and for each field.
 * "Ask to read again" (POST /ask-again-phone), after access ended, asks the VTA of the last visit again, with no scan:
 * the request goes straight to the person's phone.
 *
 * The site knows no VTA of its own. With HCP_SITE_MEDIATOR_DID set (and a CLI of fork.11 or later), Connect is one
 * scan: the page shows one code, and the person's phone gives the site the address of the VTA it is linked to (`hcp connect --await-vta`).
 * The paste box stays as a fallback: the person types their VTA's address, and that visit uses it, and only it.
 * Nothing keeps an address after the visit: a test site should not have a person's VTA built in. It
 * listens on 127.0.0.1 only: reach it from another Mac with `ssh -L 8787:127.0.0.1:8787 <the lab Mac>`.
 * One visit at a time: one CLI process connects as the HCP identity (`vta-agent-memory hcp --help`). Each visit gets a
 * fresh home folder under HCP_SITE_HOME, so no state carries over.
 *
 * @module e2e/lab-agent-connect/hcp-site/server
 */
import { createServer as httpServer } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPage, SITE_NAME } from "./page.mjs";
import { DEFAULT_TIMEOUT_MS, extractFields, modelCaller } from "./model-fill.mjs";
import { formOf, notesKey, readTexts, SCHOOL_QUESTIONS, siteSettings, submitForm } from "./school.mjs";
import { createSession, DEFAULT_QUESTIONS } from "./session.mjs";

/**
 * True when `s` has the shape of a VTA's address: `did:webvh:<scid>:<host>` with an optional `:<path>`, as Keyring's
 * own address step asks for. Only the shape: whether a VTA answers there is the CLI's to find out.
 */
export const isVtaAddress = (s) =>
  typeof s === "string" && s.length <= 512 && /^did:webvh:[A-Za-z0-9]+(:[A-Za-z0-9._%-]+)+$/.test(s);

/** The body of a POST, read to its end (at most 4 KB), as text. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = "";
    req.on("data", (d) => {
      text += d;
      if (text.length > 4096) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(text));
    req.on("error", reject);
  });
}

/**
 * The VTA address the newest visit under `base` (HCP_SITE_HOME) connected to, from its CLI's `connected` event, or
 * null. For "Ask to read again".
 */
export function lastVtaIn(base) {
  if (!base) return null;
  let best = null;
  let dirs = [];
  try {
    dirs = readdirSync(base);
  } catch {
    return null;
  }
  for (const d of dirs) {
    const f = path.join(base, d, ".config", "vta-agent-memory", "hcp-events.jsonl");
    let st;
    try {
      st = statSync(f);
    } catch {
      continue;
    }
    if (!best || st.mtimeMs > best.t) best = { f, t: st.mtimeMs };
  }
  if (!best) return null;
  for (const line of readFileSync(best.f, "utf8").split("\n").reverse()) {
    try {
      const e = JSON.parse(line);
      if (e.kind === "connected" && isVtaAddress(e.detail?.vta)) return e.detail.vta;
    } catch {
      /* not a whole line */
    }
  }
  return null;
}

/**
 * The site as a request handler, for the server and for tests. `makeSession(vtaDid)` builds one visit: with an
 * address, the paste fallback; with none, one scan, offered only when `oneScan` is true. `name` is the site's name, on
 * its page and in /state.json (`site`). A school's form is filled by `callModel` (model-fill.mjs `modelCaller`; null:
 * the rules), once per set of notes read, never on a page render. `lastVta()` is the address "Ask to read again" asks.
 */
export function createSite({
  makeSession,
  oneScan = false,
  name = SITE_NAME,
  school = null,
  callModel = null,
  fillTimeoutMs = DEFAULT_TIMEOUT_MS,
  lastVta = () => null,
  log = (line) => console.error(line),
}) {
  let session = null;
  let error = null;
  // The school form's Submit, for this visit only: a new visit or Start over clears it.
  let submitted = null;
  // The form as filled for one set of notes (`key`), and the key being filled now.
  let extracted = null;
  let pendingKey = null;
  // This visit was "Ask to read again": the request went to the phone with no scan.
  let askedAgain = false;
  const forget = () => {
    submitted = null;
    extracted = null;
    pendingKey = null;
    askedAgain = false;
  };
  /** Fill the form from the notes read now, once per distinct set of notes; the newest notes win. */
  const extract = (s) => {
    if (!(s.answers ?? []).length) return;
    const notes = readTexts(s);
    const key = notesKey(notes);
    if (extracted?.key === key || pendingKey === key) return;
    pendingKey = key;
    extractFields(notes, school.fields, { callModel, timeoutMs: fillTimeoutMs }).then((r) => {
      if (pendingKey !== key) return;
      if (r.error) log(`hcp-site: the model could not fill the form (${r.error}); the rules filled it`);
      extracted = { key, ...r };
      pendingKey = null;
    });
  };
  const snapshot = () => {
    const s = session ? session.snapshot() : { phase: "idle", answers: [], refused: [], error, oneScan };
    if (!school) return s;
    extract(s);
    const current = extracted && extracted.key === notesKey(readTexts(s)) ? extracted : null;
    const filling = Boolean(callModel) && (s.answers ?? []).length > 0 && !current;
    return { ...s, fields: formOf(s, school, current), by: current?.by ?? null, ai: Boolean(callModel), filling, askedAgain, submitted };
  };
  const redirect = (res) => {
    res.writeHead(303, { Location: "/" });
    res.end();
  };
  return async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(renderPage(snapshot(), name, school));
    }
    if (req.method === "GET" && url.pathname === "/state.json") {
      const s = snapshot();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ ...s, site: name, qr: s.qr ? `${s.qr.length} rows` : null }));
    }
    if (req.method === "POST" && url.pathname === "/submit" && school) {
      let form = new URLSearchParams();
      try {
        form = new URLSearchParams(await readBody(req));
      } catch {
        form = new URLSearchParams();
      }
      const s = session ? session.snapshot() : { phase: "idle" };
      const current = extracted && extracted.key === notesKey(readTexts(s)) ? extracted : null;
      submitted = submitForm(s, school, Object.fromEntries(form), undefined, current);
      return redirect(res);
    }
    if (req.method === "POST" && url.pathname === "/start") {
      if (session && !["failed", "ended"].includes(session.snapshot().phase)) return redirect(res);
      forget();
      let form = new URLSearchParams();
      try {
        form = new URLSearchParams(await readBody(req));
      } catch {
        form = new URLSearchParams();
      }
      if (form.get("how") === "one-scan") {
        session?.stop();
        session = null;
        if (!oneScan) {
          error = "One scan is not set up on this site. Paste your VTA's address instead.";
          return redirect(res);
        }
        error = null;
        session = makeSession(undefined);
        session.start();
        return redirect(res);
      }
      const vta = (form.get("vta") ?? "").trim();
      if (!isVtaAddress(vta)) {
        session?.stop();
        session = null;
        error = "That isn't a VTA's address. It starts with did:webvh: and is one line, with no spaces.";
        return redirect(res);
      }
      error = null;
      session?.stop();
      session = makeSession(vta);
      session.start();
      return redirect(res);
    }
    if (req.method === "POST" && url.pathname === "/read-again") {
      session?.readAgain();
      return redirect(res);
    }
    if (req.method === "POST" && url.pathname === "/ask-again") {
      session?.askAfterEnd(DEFAULT_QUESTIONS[0]);
      return redirect(res);
    }
    if (req.method === "POST" && url.pathname === "/ask-again-phone") {
      // Ask the last visit's VTA again, with no scan: the request goes straight to the person's phone. Only once the
      // visit before it is over.
      if (session && !["failed", "ended"].includes(session.snapshot().phase)) return redirect(res);
      const vta = lastVta();
      if (!isVtaAddress(vta)) {
        error = "No earlier visit to ask again. Use Fill with Keyring.";
        session?.stop();
        session = null;
        return redirect(res);
      }
      session?.stop();
      forget();
      error = null;
      askedAgain = true;
      session = makeSession(vta);
      session.start();
      return redirect(res);
    }
    if (req.method === "POST" && url.pathname === "/reset") {
      session?.stop();
      session = null;
      error = null;
      forget();
      return redirect(res);
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  };
}

/** Read the environment, refuse what is missing, and serve on 127.0.0.1. */
function main() {
  const need = (k) => process.env[k] || (console.error(`hcp-site: set ${k}`), process.exit(2));
  const plugin = need("HCP_SITE_PLUGIN");
  const homeBase = need("HCP_SITE_HOME");
  const port = Number(process.env.HCP_SITE_PORT || 8787);
  const mediatorDid = process.env.HCP_SITE_MEDIATOR_DID || undefined;
  let settings;
  try {
    settings = siteSettings(process.env, SITE_NAME);
  } catch (err) {
    console.error(`hcp-site: ${err.message}`);
    process.exit(2);
  }
  const { name, expiresIn, purposeText, fromSite, school } = settings;
  const callModel = school ? modelCaller() : null;
  const handler = createSite({
    oneScan: Boolean(mediatorDid),
    name,
    school,
    callModel,
    lastVta: () => lastVtaIn(homeBase),
    makeSession: (vtaDid) =>
      createSession({
        plugin,
        home: mkdtempSync(path.join(homeBase, "visit-")),
        expiresIn,
        purposeText,
        fromSite,
        ...(school ? { questions: SCHOOL_QUESTIONS } : {}),
        ...(vtaDid ? { vtaDid } : { mediatorDid, label: name }),
      }),
  });
  httpServer(handler).listen(port, "127.0.0.1", () => {
    console.log(`hcp-site: ${name} at http://127.0.0.1:${port}/ (lab only, made-up data)`);
    if (school)
      console.log(`hcp-site: form filled by ${callModel ? `a Claude model (${callModel.model}), the rules as fallback` : "the rules (no ANTHROPIC_API_KEY)"}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
