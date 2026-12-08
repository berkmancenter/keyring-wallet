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
 * Two ways to start a visit:
 * - one scan (`hcp connect --await-vta`, fork.11 or later): the CLI shows one code on stderr (its `link` line and its
 *   QR). The phone answers with the VTA it is linked to; on yes the CLI asks that VTA and writes `link-shown` with the number
 *   (no link: the phone already has it), on no it exits 3, with no answer by the code's expiry it exits 4;
 * - the paste fallback (`hcp connect --vta-did <typed address>`), as before.
 *
 * Phases: idle → starting → asking (one scan: the code shown, the phone not answered yet) → waiting (number shown) →
 * approved (reading, then answered) → ended (revoked) or failed (no grant: said no, no answer, expired, refused, or
 * the CLI stopped).
 *
 * @module e2e/lab-agent-connect/hcp-site/session
 */
import { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { answerTexts, plain, readHcpEvents, readHcpStdout } from "../lib/hcpCli.mjs";
import { parseTerminalQr } from "./qr.mjs";

/** The fixed questions the site asks once it has a grant (made-up demo questions). */
export const DEFAULT_QUESTIONS = Object.freeze([
  "Where do I like to sit on a plane?",
  "What do I prefer when I travel?",
]);

/** `hcp connect --await-vta`'s exit statuses: the phone said no; no answer came before the code expired. */
export const EXIT_DECLINED = 3;
export const EXIT_NO_ANSWER = 4;

/**
 * Why a visit ended without a grant, from the CLI's own words and, on one scan (`mode`), its exit status: 3 and 4 mean
 * said-no and no-answer only for `--await-vta`.
 */
export function failureFrom(stderrText, exitCode, mode = "paste") {
  if (mode === "one-scan" && exitCode === EXIT_DECLINED)
    return { code: "declined", words: "You said no on your phone. This site was not told your VTA's address." };
  if (mode === "one-scan" && exitCode === EXIT_NO_ANSWER)
    return {
      code: "no-answer",
      words: "Your phone did not answer before the code expired (10 minutes). Start over for a new code.",
    };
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
 * A visit. `plugin` is the CLI's path, `home` a folder of its own (never a real person's). Either `vtaDid`, the VTA
 * the person typed (the paste fallback), or `mediatorDid` and `label` for one scan: the mediator the CLI's one-time
 * address uses, and the site name the phone shows. `expiresIn`, when given, is how long the site asks to read, in
 * seconds (the CLI's `--expires-in`, 60 to 86400; the VTA's default without it): the phone's Approve says it ("For: 2
 * hours"). `purposeText` is the words the phone shows for its purpose (`--purpose-description`), and `fromSite` adds
 * the site marker (`--from-site`); a school sets both (school.mjs). `spawn`, `readFile`, `writeFile` and `pollMs` are
 * for tests.
 *
 * When the CLI exits, the visit keeps what it said in its home (run 1207-2117 lost a second school's stderr):
 * `hcp-connect.stderr` (the whole text: the code, its QR and the CLI's words, nothing secret) and
 * `hcp-connect.exit.json` (`{ code, signal, startedAt, exitedAt, granted, failure, argv, envNames }`: the command and the
 * NAMES of its environment variables, never their values). The leg reads them (visitStopped, plan.mjs).
 */
export function createSession({
  plugin,
  vtaDid,
  mediatorDid,
  label,
  home,
  expiresIn,
  purposeText,
  fromSite = false,
  questions = DEFAULT_QUESTIONS,
  spawn = nodeSpawn,
  readFile = readFileSync,
  writeFile = writeFileSync,
  pollMs = 500,
  now = () => new Date(),
}) {
  if (!plugin || !home || (!vtaDid && !(mediatorDid && label)))
    throw new Error("createSession needs plugin, home, and vtaDid or mediatorDid and label");
  if (expiresIn !== undefined && !(Number.isInteger(expiresIn) && expiresIn >= 60 && expiresIn <= 86400))
    throw new Error(`expiresIn is whole seconds from 60 to 86400 (the CLI's --expires-in), not ${expiresIn}`);
  const configDir = path.join(home, ".config", "vta-agent-memory");
  const eventsFile = path.join(configDir, "hcp-events.jsonl");
  const state = {
    mode: vtaDid ? "paste" : "one-scan",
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
  let command = null;

  /** The CLI's own record of this visit, beside its config (see createSession). Never throws: a write that fails is lost. */
  const keepExit = (code, signal) => {
    try {
      writeFile(path.join(home, "hcp-connect.stderr"), stderr);
      const exit = {
        code: code ?? null,
        signal: signal ?? null,
        startedAt: state.startedAt,
        exitedAt: now().toISOString(),
        granted: Boolean(state.grant),
        failure: state.failure,
        ...command,
      };
      writeFile(path.join(home, "hcp-connect.exit.json"), `${JSON.stringify(exit, null, 2)}\n`);
    } catch {
      /* the visit goes on without its record */
    }
  };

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
    // One scan: the code is on stderr (its link line and its QR) before any event; the phone has not answered yet.
    if (state.mode === "one-scan" && state.phase === "starting") {
      const code = plain(stderr).match(/^\s*link\s+(\S+)/m);
      if (code) {
        state.link = code[1];
        state.phase = "asking";
      }
    }
    const shown = events.filter((e) => e.kind === "link-shown").pop();
    if (shown?.detail && (state.phase === "starting" || state.phase === "asking")) {
      // On one scan the event has no link (the phone already has it): the code shown stays.
      state.link = shown.detail.link ?? state.link;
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
      // The CLI never needs the site's model key (model-fill.mjs).
      delete env.ANTHROPIC_API_KEY;
      const args = (
        vtaDid
          ? ["hcp", "connect", "--vta-did", vtaDid]
          : ["hcp", "connect", "--await-vta", "--label", label, "--mediator-did", mediatorDid]
      )
        .concat(expiresIn === undefined ? [] : ["--expires-in", String(expiresIn)])
        .concat(purposeText ? ["--purpose-description", purposeText] : [])
        .concat(fromSite ? ["--from-site"] : []);
      command = { argv: [plugin, ...args], envNames: Object.keys(env).sort() };
      child = spawn(plugin, args, { env, stdio: ["pipe", "pipe", "pipe"] });
      // Decoded as UTF-8 across reads: a QR block (█ ▀ ▄) is 3 bytes, and a read that ends inside one, added to a
      // string on its own, turns both halves into U+FFFD, so the drawing never parses and the page waits forever.
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("exit", (code, signal) => {
        update();
        clearInterval(timer);
        if (state.phase !== "ended" && !state.grant) {
          state.phase = "failed";
          state.failure = failureFrom(stderr, code, state.mode);
        } else if (state.phase === "approved" && !state.ended) {
          state.phase = "ended";
          state.ended = { reason: "stopped", at: now().toISOString() };
        }
        keepExit(code, signal);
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
