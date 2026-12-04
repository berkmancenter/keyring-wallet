/**
 * What the agent's Rust CLI (`vta-agent-memory hcp connect --vta-did <did> --no-qr`) shows, read as the HCP phase reads
 * it (lib/hcpScript.mjs), and the leak check on everything it wrote. Pure: text in, values out.
 *
 * The CLI's contract (its live runs, 2026-11-30):
 * - stderr: `  link  https://link.trustoverip.org/t#…`, `  match number  NNNN` (from fork.10: `Type this number on your
 *   phone:`, then the number alone on a later line), `  agent  did:key:…`, then
 *   `Approved. Grant <id> until <time>.` once the person approves; log lines may be interleaved, coloured;
 * - stdin: one question per line; stdout: one JSON object per line, `{"question", "result"}` per answer, and
 *   `{"grantId", "stopped": "revoked"}` when the grant is revoked, after which it acknowledges the notice and exits 0;
 * - $HOME/.config/vta-agent-memory/hcp-events.jsonl: one event per line (`connected`, `link-shown`, `held`,
 *   `consent-granted`, `granted`, `asked`, `revoked`).
 *
 * @module e2e/lab-agent-connect/lib/hcpCli
 */

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

/** `text` without terminal colours. */
export const plain = (text) => String(text ?? "").replace(ANSI, "");

/** What the CLI's stderr has shown so far: the link, the match number, the agent's DID, and the approval. */
export function readHcpStderr(text) {
  const t = plain(text);
  const link = t.match(/^\s*link\s+(https:\/\/\S+)\s*$/m)?.[1] ?? null;
  // Two wordings: "  match number  NNNN" (to fork.7), and from fork.10 "Type this number on your phone:" with the number
  // alone on a later line, after a blank one (seen with VTA 0.95.0 on 2026-12-04).
  const matchNumber =
    t.match(/^\s*match number\s+(\d{4,8})\s*$/m)?.[1] ??
    t.match(/^Type this number on your phone:\s*\n(?:[ \t]*\n)*[ \t]*(\d{4,8})[ \t]*$/m)?.[1] ??
    null;
  const agentDid = t.match(/^\s*agent\s+(did:\S+)\s*$/m)?.[1] ?? null;
  const a = t.match(/^Approved\. Grant (\S+) until (\S+?)\.?\s*$/m);
  const mediator = t.match(/^Connected through the mediator (did:\S+?)\.?\s*$/m)?.[1] ?? null;
  return { link, matchNumber, agentDid, mediator, approved: a ? { grantId: a[1], until: a[2] } : null };
}

/** The CLI's stdout, one JSON object per line: its answers, in order, and the stop, if any. Other lines are kept. */
export function readHcpStdout(text) {
  const answers = [];
  const other = [];
  let stopped = null;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      other.push(line);
      continue;
    }
    if (o && typeof o.stopped === "string") stopped = o;
    else if (o && "question" in o) answers.push(o);
    else other.push(line);
  }
  return { answers, stopped, other };
}

/** The entries' texts of one answer (`{"question", "result": {"entries": [{"text"}]}}`). */
export const answerTexts = (answer) => (answer?.result?.entries ?? []).map((e) => e?.text).filter((x) => typeof x === "string");

/** The events file, one JSON object per line; a line that does not parse is skipped. */
export function readHcpEvents(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a partly written last line */
    }
  }
  return out;
}

/** The token shapes the agent side must never write (the live runs' leakcheck.py). */
export const LEAK_SHAPES = Object.freeze({
  "accessToken key": /accessToken"/g,
  JWT: /eyJ[A-Za-z0-9_-]{10,}\./g,
  "hcp-ref-": /hcp-ref-/g,
  "directiveId key": /directiveId/g,
});

/**
 * The leak check: every file the agent side produced, searched for the token shapes and for the person side's ids it
 * must not hold. `files` is `{ name: text }`; `personIds` the ids only the person's side knows (entry ids, directive
 * ids); `allowed` ids the agent holds by design (its own grant id, and the id of the revoke notice it was sent). Resolves to `{ clean, hits }`, `hits`
 * naming per file what was found.
 */
export function leakCheck(files, { personIds = [], allowed = [] } = {}) {
  const ids = [...new Set(personIds.filter((x) => x && !allowed.includes(x)))];
  const hits = {};
  for (const [name, text] of Object.entries(files)) {
    const t = String(text ?? "");
    const found = {};
    for (const [k, rx] of Object.entries(LEAK_SHAPES)) {
      const n = (t.match(rx) ?? []).length;
      if (n) found[k] = n;
    }
    const idHits = ids.filter((id) => t.includes(id));
    if (idHits.length) found.personIds = idHits;
    if (Object.keys(found).length) hits[name] = found;
  }
  return { clean: Object.keys(hits).length === 0, hits, checked: Object.keys(files), personIds: ids.length };
}
