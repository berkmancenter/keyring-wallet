#!/usr/bin/env node
/**
 * The HCP test site (W9 of docs/plans/agent-connect-plan/2026-12-03-bam-2.md): a small web site with made-up data
 * that asks a person's VTA for an HCP grant through the agent's CLI, shows the QR code and the 4-digit number, shows
 * what it read once the person approves in Keyring, and shows that access ended after Revoke. Lab only.
 *
 *   HCP_SITE_PLUGIN=<vta-agent-memory built with hcp> HCP_SITE_VTA_DID=<the lab VTA's DID> \
 *   HCP_SITE_HOME=<an empty folder of its own> [HCP_SITE_PORT=8787] node server.mjs
 *
 * It listens on 127.0.0.1 only: reach it from another Mac with `ssh -L 8787:127.0.0.1:8787 <the lab Mac>`. The
 * VTA's DID and every address stay in that environment, never in this repository. One visit at a time: one CLI process
 * connects as the HCP identity (`vta-agent-memory hcp --help`). Each visit gets a fresh home folder under
 * HCP_SITE_HOME, so no state carries over.
 *
 * @module e2e/lab-agent-connect/hcp-site/server
 */
import { createServer as httpServer } from "node:http";
import { mkdtempSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPage } from "./page.mjs";
import { createSession, DEFAULT_QUESTIONS } from "./session.mjs";

/** The site as a request handler, for the server and for tests. `makeSession` builds one visit. */
export function createSite({ makeSession }) {
  let session = null;
  const idle = { phase: "idle", answers: [], refused: [] };
  const snapshot = () => (session ? session.snapshot() : idle);
  const redirect = (res) => {
    res.writeHead(303, { Location: "/" });
    res.end();
  };
  return (req, res) => {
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
      if (!session || ["failed", "ended"].includes(session.snapshot().phase)) {
        session?.stop();
        session = makeSession();
        session.start();
      }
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
  const vtaDid = need("HCP_SITE_VTA_DID");
  const homeBase = need("HCP_SITE_HOME");
  const port = Number(process.env.HCP_SITE_PORT || 8787);
  const handler = createSite({
    makeSession: () => createSession({ plugin, vtaDid, home: mkdtempSync(path.join(homeBase, "visit-")) }),
  });
  httpServer(handler).listen(port, "127.0.0.1", () =>
    console.log(`hcp-site: http://127.0.0.1:${port}/ (lab only, made-up data)`),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
