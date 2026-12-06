/**
 * The HCP test site's one page, drawn from a visit's snapshot (session.mjs). Made-up data and a fictional operator:
 * every page says "Test site, not OAuth". Nothing here names a real person, DID or host; what the CLI prints (the
 * link) is shown at run time only, escaped.
 *
 * Pure: a snapshot in, HTML out.
 *
 * @module e2e/lab-agent-connect/hcp-site/page
 */
import { qrSvg } from "./qr.mjs";

export const SITE_NAME = "Example Travel Helper";
export const OPERATOR = "Example Test Operator (fictional)";

/** `s` safe inside HTML text or a quoted attribute. */
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

const when = (iso) => (iso ? new Date(iso).toUTCString().replace(" GMT", " UTC") : "unknown");

/** HH:MM UTC, for "last at". */
const clock = (iso) => (iso ? `${new Date(iso).toISOString().slice(11, 16)} UTC` : "unknown");

function body(s) {
  switch (s.phase) {
    case "idle": {
      const paste = `<form method="post" action="/start">
<label for="vta"><b>Your VTA's address</b></label><br>
<input id="vta" name="vta" type="text" required autocomplete="off" spellcheck="false" placeholder="did:webvh:…" style="width:100%;font-family:monospace">
<p class="note">It starts with did:webvh:. Copy it from your VTA host's page (on the Farm, your agent's page). The site uses it for this visit only and keeps nothing.</p>
<button type="submit">Connect</button></form>`;
      const intro = `<p>This test site asks your VTA for permission to read your <b>general preferences</b>. You approve on your phone in Keyring.</p>`;
      const error = s.error ? `<p class="error">${esc(s.error)}</p>` : "";
      if (!s.oneScan) return `${intro}\n${error}\n${paste}`;
      return `${intro}
<form method="post" action="/start"><input type="hidden" name="how" value="one-scan">
<button type="submit">Connect</button></form>
<p class="note">One code to scan: your phone connects this site to your VTA, then you approve with a number.</p>
${error}
<details><summary>Paste your VTA's address instead</summary>
${paste}
</details>`;
    }
    case "starting":
      return `<p>${s.mode === "one-scan" ? "Making your code…" : "Asking your VTA…"} the code appears here in a few seconds.</p>`;
    case "asking":
      return `<h2>Scan with Keyring</h2>
<p>In Keyring: <b>AI agents → Memory access → Connect an agent</b>, then scan this code (or paste the link below).</p>
${s.qr ? `<div class="qr">${qrSvg(s.qr, 5)}</div>` : `<p>(The code's picture is not ready yet.)</p>`}
<p>Keyring asks whether to connect this site to your VTA. <b>Yes</b> gives this site your VTA's address (the one your phone is linked to), and nothing else; then you name the agent and type a number. <b>No</b> tells the site no.</p>
<details><summary>Link (to paste instead of scanning)</summary><textarea readonly rows="4">${esc(s.link)}</textarea></details>
<p>Waiting for your phone…</p>`;
    case "waiting":
      if (s.mode === "one-scan")
        return `<h2>Type this number on your phone</h2>
<p>Your phone named your VTA. On your phone, name the agent, then type this number:</p>
<p class="number">${esc(s.matchNumber ?? "····")}</p>
<p>Waiting for approval on your phone…</p>`;
      return `<h2>Scan with Keyring</h2>
<p>In Keyring: <b>AI agents → Memory access → Connect an agent</b>, then scan this code (or paste the link below).</p>
${s.qr ? `<div class="qr">${qrSvg(s.qr, 5)}</div>` : `<p>(The code's picture is not ready yet.)</p>`}
<p>Then type this number on your phone:</p>
<p class="number">${esc(s.matchNumber ?? "····")}</p>
<details><summary>Link (to paste instead of scanning)</summary><textarea readonly rows="4">${esc(s.link)}</textarea></details>
<p class="note">For now the phone says "ran the command in your own terminal". The site wording is coming (W3).</p>
<p>Waiting for approval on your phone…</p>`;
    case "approved": {
      // Each question once, with its latest answer: "Read again" replaces the answers rather than adding to them.
      const latest = new Map();
      for (const a of s.answers) latest.set(a.question, a);
      const rows = [...latest.values()]
        .map(
          (a) =>
            `<li><b>${esc(a.question)}</b><br>${a.texts.length ? a.texts.map(esc).join("<br>") : "<i>Nothing found.</i>"}${a.useUntil ? `<br><small>May be used until ${esc(when(a.useUntil))}</small>` : ""}</li>`,
        )
        .join("");
      return `<h2>Access granted</h2>
<p>Granted until ${esc(when(s.grant?.until))}.</p>
<h3>What this site read</h3>
${s.reads ? `<p class="note">Read ${s.reads === 1 ? "once" : `${s.reads} times`}, last at ${esc(clock(s.lastReadAt))}.</p>` : ""}
<ul>${rows || "<li><i>Reading…</i></li>"}</ul>
<p class="note">Read again asks the same questions once more and shows the new answers in place of these.</p>
<form method="post" action="/read-again"><button type="submit">Read again</button></form>
<p class="note">To end access: in Keyring, open this site's row under AI agents → Memory access and tap Revoke.</p>`;
    }
    case "ended": {
      const refused = s.refused.map((r) => `<li><b>${esc(r.question)}</b>: not asked. ${esc(r.why)}</li>`).join("");
      return `<h2>Access ended</h2>
<p>${s.ended?.reason === "revoked" ? "You revoked this site's access" : "The site's connection stopped"} at ${esc(when(s.ended?.at))}. The agent's tool has stopped, so the site has no access left and does not ask your VTA again.</p>
<p class="note">What the site already read is not taken back by revoking (HCP 21.1).</p>
<form method="post" action="/ask-again"><button type="submit">Try asking again</button></form>
${refused ? `<ul>${refused}</ul>` : ""}
<form method="post" action="/reset"><button type="submit">Start over</button></form>`;
    }
    case "failed":
      return `<h2>Not connected</h2><p>${esc(s.failure?.words)}</p>
<form method="post" action="/reset"><button type="submit">Start over</button></form>`;
    default:
      return `<p>Unknown state.</p>`;
  }
}

/**
 * The whole page. While something is pending it reloads itself every 2 s. `name` is the site's name (HCP_SITE_NAME, a
 * made-up one such as a test school's; SITE_NAME when none is given).
 */
export function renderPage(s, name = SITE_NAME) {
  const pending =
    s.phase === "starting" ||
    s.phase === "asking" ||
    s.phase === "waiting" ||
    (s.phase === "approved" && s.answers.length === 0) ||
    Boolean(s.asking);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${pending || s.phase === "approved" ? '<meta http-equiv="refresh" content="2">' : ""}
<title>${esc(name)} (test site)</title>
<style>
body{font-family:system-ui,sans-serif;max-width:40rem;margin:1rem auto;padding:0 1rem;color:#111;background:#fff}
.banner{background:#fff3cd;border:1px solid #e0c36a;padding:.5rem .75rem;border-radius:6px}
.number{font-size:3rem;letter-spacing:.4rem;font-weight:700;margin:.25rem 0}
.qr svg{max-width:100%;height:auto;border:8px solid #fff}
.note{color:#555;font-size:.9rem} textarea{width:100%;font-family:monospace;font-size:.8rem}
button{font-size:1rem;padding:.5rem 1rem;margin:.5rem 0}
.error{color:#a40000;font-weight:600}
</style></head>
<body>
<p class="banner"><b>Test site, not OAuth.</b> Made-up data only. Operator: ${esc(OPERATOR)}.</p>
<h1>${esc(name)}</h1>
${body(s)}
</body></html>`;
}
