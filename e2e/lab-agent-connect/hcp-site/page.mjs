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
 * made-up one such as a test school's; SITE_NAME when none is given). With `school` (school.mjs `siteSettings`), the
 * page is that made-up school's enrollment form (schoolPage).
 */
export function renderPage(s, name = SITE_NAME, school = null) {
  if (school) return schoolPage(s, school);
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

// ---------------------------------------------------------------- the school form (the demo video's site)

const hhmm = (iso) => (iso ? `${new Date(iso).toISOString().slice(11, 16)} UTC` : "unknown");

/**
 * The enrollment form: each field, its value and the note it came from; Submit only once it is filled. A field the
 * profile did not fill asks to be typed, and the browser holds Submit until every field has a value (POST /submit
 * refuses an empty one as well).
 */
function schoolForm(s, filled) {
  const fields = s.fields ?? [];
  const rows = fields
    .map(
      (f) => `<label class="field${f.value ? " filled" : ""}"><span>${esc(f.label)}</span>
<input type="text" name="${esc(f.name)}" value="${esc(f.value)}" ${filled ? "required" : "disabled"} placeholder="${filled ? "Not in your profile — type it" : "-"}">
${f.value ? `<small class="from">From your Keyring profile: “${esc(f.source)}”</small>` : ""}</label>`,
    )
    .join("\n");
  return `<form class="app" method="post" action="/submit">
${rows}
${filled ? `<button class="primary" type="submit">Submit application</button>` : ""}
</form>`;
}

function steps(active) {
  const names = ["Scan with Keyring", "Approve on your phone", "Your form fills in", "Submit"];
  return `<ol class="steps">${names.map((n, i) => `<li class="${i < active ? "done" : i === active ? "now" : ""}">${esc(n)}</li>`).join("")}</ol>`;
}

/** "Ask to read again": no scan, the request went straight to the person's phone. */
function askedAgainCard(s) {
  return `${steps(1)}
<section class="card">
<h2>Request sent to your phone</h2>
<p>We asked to read your profile again. Open <b>Keyring</b>: the request is waiting for you.</p>
<p>If it asks for a number, type:</p><p class="number">${esc(s.matchNumber ?? "····")}</p>
<p class="muted">Waiting for your approval…</p>
</section>`;
}

function schoolBody(s, school) {
  const name = school.name;
  if (s.askedAgain && ["starting", "asking", "waiting"].includes(s.phase)) return askedAgainCard(s);
  switch (s.phase) {
    case "idle": {
      const error = s.error ? `<p class="error">${esc(s.error)}</p>` : "";
      return `${steps(0)}
<section class="card">
<h2>Enroll with Keyring</h2>
<p>No typing, no account. Scan once with Keyring and we fill in this form from your own profile, only after you approve.</p>
${schoolForm({ fields: (s.fields ?? []).map((f) => ({ ...f, value: "" })) }, false)}
<form method="post" action="/start"><input type="hidden" name="how" value="one-scan">
<button class="primary big" type="submit">Fill with Keyring</button></form>
${error}
<p class="privacy">You decide. We can read only what you approve, for a limited time, and you can take it back whenever you like.</p>
</section>`;
    }
    case "starting":
      return `${steps(0)}<section class="card"><h2>Preparing your code…</h2><p class="muted">One moment.</p></section>`;
    case "asking":
      return `${steps(0)}
<section class="card split">
<div class="qr">${s.qr ? qrSvg(s.qr, 5) : `<p class="muted">Code coming…</p>`}</div>
<div><h2>Scan with Keyring</h2>
<p>Open <b>Keyring</b> and scan this code.</p>
<p>Your phone asks if <b>${esc(name)}</b> may send you a request. Tap <b>Yes</b>. We get only the address to send it to.</p>
<details class="muted"><summary>Can't scan?</summary><p>Copy this link into Keyring instead:</p><textarea readonly rows="4">${esc(s.link)}</textarea></details>
<form method="post" action="/reset"><button type="submit" class="link">Make a new code</button></form>
</div></section>`;
    case "waiting":
      return `${steps(1)}
<section class="card">
<h2>Approve on your phone</h2>
<p>Keyring shows our request: <b>${esc(name)}</b> wants to read your profile for enrollment.</p>
<p>If it asks for a number, type:</p><p class="number">${esc(s.matchNumber ?? "····")}</p>
<p class="muted">Waiting for your approval…</p>
</section>`;
    case "approved": {
      // "Filling in your form…" until the first answers, and, with a model, while it reads them.
      const reading = (s.answers ?? []).length === 0 || Boolean(s.filling);
      const sent = s.submitted;
      const texts = [...new Set((s.answers ?? []).flatMap((a) => a.texts ?? []))];
      return `${steps(sent?.accepted ? 4 : reading ? 2 : 3)}
<section class="card">
<p class="badge ok">Access granted until ${esc(hhmm(s.grant?.until))}</p>
<h2>${sent?.accepted ? "Application received" : reading ? "Filling in your form…" : "Check your details"}</h2>
${
  sent?.accepted
    ? `<div class="done"><b>Application received.</b> Thank you. The Admissions Office will be in touch. <span class="muted">(Test site: nothing was sent anywhere.)</span></div>`
    : `${schoolForm(s, !reading)}${sent && !sent.accepted ? `<p class="error">${esc(sent.why)}</p>` : ""}`
}
${s.ai ? `<p class="muted ai">This school uses an AI model to read the notes you share into this form; check each answer before you submit.</p>` : ""}
<details class="receipt"><summary>What we read from your profile${s.reads ? ` (${s.reads} ${s.reads === 1 ? "read" : "reads"}, last at ${esc(hhmm(s.lastReadAt))})` : ""}</summary>
<ul>${texts.map((t) => `<li>${esc(t)}</li>`).join("") || "<li class=muted>Nothing yet.</li>"}</ul>
<p class="muted">We read only while your approval lasts. You can see the same list in Keyring, and end our access there at any time.</p>
<form method="post" action="/read-again"><button type="submit" class="link">Read my profile again</button></form>
</details>
</section>`;
    }
    case "ended": {
      const refused = (s.refused ?? []).map((r) => `<li><b>${esc(r.question)}</b>: not asked. ${esc(r.why)}</li>`).join("");
      return `<section class="card">
<p class="badge stop">Access ended ${esc(hhmm(s.ended?.at))}</p>
<h2>${s.ended?.reason === "revoked" ? `You ended ${esc(name)}'s access` : "Our connection to your profile stopped"}</h2>
<p><b>${esc(name)} can no longer read your profile.</b> To read it again we would have to ask you, and you would have to approve.</p>
<p class="muted">What you already submitted stays with our Admissions Office, like any form you hand in.</p>
<form method="post" action="/ask-again-phone"><button type="submit" class="primary">Ask to read again</button></form>
<p class="muted">Test site: sends a new request straight to the student's phone. No scan needed, because we know where to send it from last time.</p>
${refused ? `<ul>${refused}</ul>` : ""}
<form method="post" action="/reset"><button type="submit" class="link">Start a new application</button></form>
</section>`;
    }
    case "failed":
      return `<section class="card"><h2>Not connected</h2><p>${esc(s.failure?.words)}</p>
<form method="post" action="/reset"><button type="submit" class="primary">Try again</button></form></section>`;
    default:
      return `<p>Unknown state.</p>`;
  }
}

/**
 * A made-up school's enrollment page (the demo video's site): "Fill with Keyring", the one-scan code, the number, the
 * form filled from the profile with each field's source, and Submit. It says it is a test site with made-up data.
 */
export function schoolPage(s, school) {
  const pending =
    ["starting", "asking", "waiting"].includes(s.phase) || (s.phase === "approved" && (!(s.answers ?? []).length || Boolean(s.filling))) || Boolean(s.asking);
  const program = String(school.program);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${pending ? '<meta http-equiv="refresh" content="2">' : ""}
<title>${esc(school.name)} · Enroll (test site)</title>
<style>
:root{--c:${school.color};--a:${school.accent};--ink:#1c1f24;--muted:#5d6470;--line:#e3e6ea;--bg:#f7f6f2}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,sans-serif;color:var(--ink);background:var(--bg)}
.demo{background:#fff3cd;color:#5c4400;font-size:.85rem;text-align:center;padding:.4rem 1rem}
header{background:var(--c);color:#fff}
.bar{max-width:62rem;margin:0 auto;padding:.9rem 16px;display:flex;align-items:center;gap:.9rem;flex-wrap:wrap}
.crest{width:2.8rem;height:2.8rem;border-radius:50%;background:var(--a);color:var(--c);display:grid;place-items:center;font:700 1.05rem Georgia,serif;border:3px solid #fff}
.name{font:700 1.25rem Georgia,serif}
.town{font-size:.8rem;opacity:.85}
.hero{background:var(--c);color:#fff;border-top:4px solid var(--a)}
.hero .in{max-width:62rem;margin:0 auto;padding:1.4rem 16px}
.hero h1{font:700 1.7rem Georgia,serif;margin:0 0 .3rem}
.hero p{margin:0;opacity:.92}
main{max-width:62rem;margin:0 auto;padding:1.2rem 16px 3rem}
.steps{display:flex;gap:.5rem;list-style:none;padding:0;margin:0 0 1rem;flex-wrap:wrap;counter-reset:s}
.steps li{counter-increment:s;font-size:.85rem;padding:.35rem .7rem;border-radius:999px;background:#fff;border:1px solid var(--line);color:var(--muted)}
.steps li::before{content:counter(s) ". "}
.steps li.now{border-color:var(--c);color:var(--c);font-weight:600}
.steps li.done{background:var(--c);color:#fff;border-color:var(--c)}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:1.2rem 1.3rem;margin-bottom:1rem}
.card h2{font:700 1.2rem Georgia,serif;margin:.2rem 0 .6rem;color:var(--c)}
.split{display:flex;gap:1.5rem;flex-wrap:wrap;align-items:center}
.split>div{flex:1 1 16rem;min-width:0}
.qr svg{width:260px;max-width:100%;height:auto;border:10px solid #fff;outline:1px solid var(--line)}
.app{display:grid;gap:.8rem;margin:.8rem 0}
.field{display:grid;gap:.25rem}
.field span{font-weight:600;font-size:.9rem}
.field input{font:inherit;padding:.6rem .7rem;border:1px solid var(--line);border-radius:8px;background:#fafbfc}
.field.filled input{background:#eef7f1;border-color:#9cc9ad}
.from{color:#2f7a4e;font-size:.78rem}
.ai{font-size:.85rem;margin:.2rem 0 .6rem}
button{font:inherit;cursor:pointer}
.primary{background:var(--c);color:#fff;border:0;border-radius:8px;padding:.7rem 1.2rem;font-weight:600}
.primary.big{font-size:1.05rem;padding:.85rem 1.4rem}
.link{background:none;border:0;color:var(--c);text-decoration:underline;padding:.3rem 0}
.number{font:700 2.6rem/1 ui-monospace,Menlo,monospace;letter-spacing:.35rem;color:var(--c);margin:.3rem 0 .8rem}
.badge{display:inline-block;font-size:.82rem;font-weight:600;padding:.3rem .65rem;border-radius:999px;margin:0}
.badge.ok{background:#e6f4ea;color:#1e6b3a}
.badge.stop{background:#fdecea;color:#9b1c1c}
.receipt{margin-top:.6rem;font-size:.9rem}
.receipt summary{cursor:pointer;color:var(--c);font-weight:600}
.privacy,.muted{color:var(--muted)}
.error{color:#9b1c1c;font-weight:600}
.done{background:#e6f4ea;border:1px solid #9cc9ad;border-radius:8px;padding:.8rem 1rem}
textarea{width:100%;font:.75rem ui-monospace,Menlo,monospace}
footer{color:var(--muted);font-size:.8rem;text-align:center;padding:1.5rem 1rem}
</style></head>
<body>
<div class="demo"><b>Test site, not OAuth.</b> Made-up data only. ${esc(school.name)} is a fictional school, run on this computer.</div>
<header><div class="bar"><div class="crest">${esc(school.initials)}</div><div><div class="name">${esc(school.name)}</div><div class="town">${esc(school.town)}</div></div></div></header>
<div class="hero"><div class="in"><h1>${esc(program.split("·")[0].trim())}</h1><p>${esc(program)} · Office of Admissions</p></div></div>
<main>
${schoolBody(s, school)}
</main>
<footer>${esc(school.name)} is a made-up school for a Keyring test. Your profile stays on your own VTA; this page can only read what you approve.</footer>
</body></html>`;
}
