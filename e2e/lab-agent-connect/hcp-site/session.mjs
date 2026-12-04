/**
 * One visit to the HCP test site: the agent's CLI (`vta-agent-memory hcp connect`) run as a child process in its own
 * home folder, read as it goes. Made-up data only; the site is a test client, not OAuth.
 *
 * What it reads (the CLI's contract, lib/hcpCli.mjs, re-read on fork.10 with VTA 0.95.0 on 2026-12-04):
 * - $HOME/.config/vta-agent-memory/hcp-events.jsonl: `link-shown` (link, matchNumber, threadId), `held`, `granted`,
 *   `asked`, `revoked`;
 * - stderr: the QR drawing (qr.mjs), `Approved. Grant <id> until <time>.`, and `Not approved (<code>)` when it ends
 *   without a grant;
 * - stdout: one JSON line per answer, and `{"stopped": "revoked"}` when the person revokes, after which it exits.
 * Questions go in on stdin, one per line, asked only after the grant, one at a time.
 *
 * Phases: idle → starting → waiting (link and number shown) → approved (reading, then answered) → ended (revoked)
 * or failed (no grant: expired, refused, or the CLI stopped).
 *
 * @module e2e/lab-agent-connect/hcp-site/session
 */
import { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { answerTexts, plain, readHcpEvents, readHcpStdout } from "../lib/hcpCli.mjs";
import { parseTerminalQr } from "./qr.mjs";

/** The fixed questions the site asks once it has a grant (made-up demo questions). */
export const DEFAULT_QUESTIONS = Object.freeze([
  "Where do I like to sit on a plane?",
  "What do I prefer when I travel?",
]);

/** Why a visit ended without a grant, from the CLI's own words. */
export function failureFrom(stderrText, exitCode) {
  const t = plain(stderrText);
  const m = t.match(/Not approved \(([A-Za-z]+)\)/);
  if (m) return { code: m[1], words: "The phone did not approve this request (it may have expired)." };
  if (/expired/i.test(t)) return { code: "expired", words: "The code expired before it was approved." };
  return {
    code: "stopped",
    words: `The agent's tool stopped (exit ${exitCode ?? "unknown"}) before access was granted.`,
  };
}

/**
 * A visit. `plugin` is the CLI's path, `vtaDid` the VTA to ask, `home` a folder of its own (never a real person's).
 * `spawn`, `readFile` and `pollMs` are for tests.
 */
export function createSession({
  plugin,
  vtaDid,
  home,
  questions = DEFAULT_QUESTIONS,
  spawn = nodeSpawn,
  readFile = readFileSync,
  pollMs = 500,
  now = () => new Date(),
}) {
  if (!plugin || !vtaDid || !home) throw new Error("createSession needs plugin, vtaDid and home");
  const configDir = path.join(home, ".config", "vta-agent-memory");
  const eventsFile = path.join(configDir, "hcp-events.jsonl");
  const state = {
    phase: "idle",
    link: null,
    matchNumber: null,
    qr: null,
    grant: null,
    answers: [],
    reads: 0,
    lastReadAt: null,
    asking: null,
    ended: null,
    failure: null,
    refused: [],
    startedAt: null,
  };
  let child = null;
  let stderr = "";
  let stdout = "";
  let timer = null;
  let queue = [];

  const askNext = () => {
    if (state.phase !== "approved" || state.asking || queue.length === 0 || !child) return;
    state.asking = queue.shift();
    child.stdin.write(`${state.asking}\n`);
  };

  const update = () => {
    let events = [];
    try {
      events = readHcpEvents(readFile(eventsFile, "utf8"));
    } catch {
      /* not written yet */
    }
    const shown = events.filter((e) => e.kind === "link-shown").pop();
    if (shown?.detail && state.phase === "starting") {
      state.link = shown.detail.link ?? null;
      state.matchNumber = shown.detail.matchNumber ?? null;
      state.phase = "waiting";
    }
    if (!state.qr) state.qr = parseTerminalQr(stderr);
    const granted = events.filter((e) => e.kind === "granted").pop();
    if (granted?.detail && !state.grant) {
      state.grant = { id: granted.detail.grantId ?? null, until: granted.detail.expiresAt ?? null };
      if (state.phase === "waiting" || state.phase === "starting") state.phase = "approved";
    }
    const out = readHcpStdout(stdout);
    if (out.answers.length > state.answers.length) {
      for (const a of out.answers.slice(state.answers.length)) {
        const entries = a?.result?.entries ?? [];
        state.answers.push({
          question: a.question,
          texts: answerTexts(a),
          useUntil: entries.map((e) => e?.useUntil).filter(Boolean)[0] ?? null,
          isError: Boolean(a?.result?.isError),
        });
      }
      state.asking = null;
      // A read is the fixed questions asked once; it is done when the last one is answered.
      if (queue.length === 0) {
        state.reads += 1;
        state.lastReadAt = now().toISOString();
      }
    }
    const revoked = events.some((e) => e.kind === "revoked") || out.stopped?.stopped === "revoked";
    if (revoked && state.phase !== "ended") {
      state.phase = "ended";
      state.ended = { reason: "revoked", at: now().toISOString() };
      state.asking = null;
      queue = [];
    }
    askNext();
  };

  return {
    /** Start the CLI. Resolves once it is running; the page follows the phases from there. */
    start() {
      if (child) throw new Error("this visit has already started");
      mkdirSync(configDir, { recursive: true });
      state.phase = "starting";
      state.startedAt = now().toISOString();
      queue = [...questions];
      const env = {
        ...process.env,
        HOME: home,
        XDG_CONFIG_HOME: path.join(home, ".config"),
        VTI_SECURE_STORE: "file",
        VTA_AGENT_MEMORY_CONFIG: path.join(configDir, "config.json"),
      };
      child = spawn(plugin, ["hcp", "connect", "--vta-did", vtaDid], { env, stdio: ["pipe", "pipe", "pipe"] });
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("exit", (code) => {
        update();
        clearInterval(timer);
        if (state.phase !== "ended" && !state.grant) {
          state.phase = "failed";
          state.failure = failureFrom(stderr, code);
        } else if (state.phase === "approved" && !state.ended) {
          state.phase = "ended";
          state.ended = { reason: "stopped", at: now().toISOString() };
        }
        child = null;
      });
      timer = setInterval(update, pollMs);
      timer.unref?.();
    },
    /** Ask the fixed questions again while the grant lasts (after the person adds a memory). False when it cannot. */
    readAgain() {
      if (state.phase !== "approved" || !child || state.asking || queue.length) return false;
      queue = [...questions];
      askNext();
      return true;
    },
    /**
     * A question after the visit ended. The CLI has stopped and the site holds no grant, so the site does not ask the VTA
     * at all: it records the question as not asked. (Whether the VTA refuses a read with a revoked grant is not tested
     * here.)
     */
    askAfterEnd(question) {
      if (state.phase !== "ended") return false;
      state.refused.push({
        question,
        at: now().toISOString(),
        why: "The site has no access left after Revoke, so it did not ask your VTA.",
      });
      return true;
    },
    /** What the page shows. A copy; the QR as rows of squares. */
    snapshot() {
      update();
      return JSON.parse(JSON.stringify(state));
    },
    /** Stop the CLI (closing the site, or a new visit). */
    stop() {
      clearInterval(timer);
      if (child) child.kill("SIGTERM");
    },
  };
}
