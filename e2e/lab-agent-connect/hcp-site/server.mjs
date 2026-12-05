#!/usr/bin/env node
/**
 * The HCP test site (W9 of docs/plans/agent-connect-plan/2026-12-03-bam-2.md): a small web site with made-up data
 * that asks a person's VTA for an HCP grant through the agent's CLI, shows the QR code and the 4-digit number, shows
 * what it read once the person approves in Keyring, and shows that access ended after Revoke. Lab only.
 *
 *   HCP_SITE_PLUGIN=<vta-agent-memory built with hcp> HCP_SITE_HOME=<an empty folder of its own> \
 *   [HCP_SITE_MEDIATOR_DID=<the mediator for one scan>] [HCP_SITE_PORT=8787] node server.mjs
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
import { mkdtempSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPage, SITE_NAME } from "./page.mjs";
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
 * The site as a request handler, for the server and for tests. `makeSession(vtaDid)` builds one visit: with an
 * address, the paste fallback; with none, one scan, offered only when `oneScan` is true.
 */
export function createSite({ makeSession, oneScan = false }) {
  let session = null;
  let error = null;
  const snapshot = () => (session ? session.snapshot() : { phase: "idle", answers: [], refused: [], error, oneScan });
  const redirect = (res) => {
    res.writeHead(303, { Location: "/" });
    res.end();
  };
  return async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(renderPage(snapshot()));
    }
    if (req.method === "GET" && url.pathname === "/state.json") {
      const s = snapshot();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ ...s, qr: s.qr ? `${s.qr.length} rows` : null }));
    }
    if (req.method === "POST" && url.pathname === "/start") {
      if (session && !["failed", "ended"].includes(session.snapshot().phase)) return redirect(res);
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
    if (req.method === "POST" && url.pathname === "/reset") {
      session?.stop();
      session = null;
      error = null;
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
  const handler = createSite({
    oneScan: Boolean(mediatorDid),
    makeSession: (vtaDid) =>
      createSession({
        plugin,
        home: mkdtempSync(path.join(homeBase, "visit-")),
        ...(vtaDid ? { vtaDid } : { mediatorDid, label: SITE_NAME }),
      }),
  });
  httpServer(handler).listen(port, "127.0.0.1", () =>
    console.log(`hcp-site: http://127.0.0.1:${port}/ (lab only, made-up data)`),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
