/**
 * The classroom leg's client for the HCP test site (e2e/lab-agent-connect/hcp-site/server.mjs), one per school: what a
 * person does on the site's page, through the same routes its buttons post to (`/start` how=one-scan is Connect, which
 * the school's page calls "Fill with Keyring"; `/read-again`, `/ask-again`, `/reset`, and `/submit`, the school form's
 * Submit), and what it shows,
 * read from `/state.json` (session.mjs's snapshot, with `site`, the school's name).
 *
 * The verdicts are pure: they read a snapshot.
 *
 * @module e2e/classroom/site
 */

/** The school site's state, as `/state.json` gives it. */
export async function siteState(base, { fetchFn = fetch } = {}) {
  const res = await fetchFn(new URL("/state.json", base), { cache: "no-store" });
  if (!res.ok) throw new Error(`${base}/state.json answered ${res.status}`);
  return res.json();
}

/** POST a form to one of the site's buttons; the site answers 303 to its page. */
export async function press(base, route, form = {}, { fetchFn = fetch } = {}) {
  const res = await fetchFn(new URL(route, base), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    redirect: "manual",
  });
  if (res.status !== 303 && !res.ok) throw new Error(`${base}${route} answered ${res.status}`);
  return res.status;
}

/** "Start over", then Connect by one scan: the site runs `hcp connect --await-vta` and shows its code. */
export async function startOneScan(base, io) {
  await press(base, "/reset", {}, io);
  return press(base, "/start", { how: "one-scan" }, io);
}

/**
 * Poll the site until `test(state)` holds; resolve to `{ state, seconds }`, or to `{ state, seconds, timedOut: true }`
 * after `ms`. A site that fails (`phase: "failed"`) ends the wait early unless `test` accepts it.
 */
export async function waitSite(base, test, ms, { fetchFn = fetch, now = Date.now, wait = (t) => new Promise((r) => setTimeout(r, t)), stepMs = 1000 } = {}) {
  const t0 = now();
  let state = null;
  for (;;) {
    try {
      state = await siteState(base, { fetchFn });
    } catch (err) {
      state = { phase: "unreachable", error: String(err.message) };
    }
    const seconds = Math.round((now() - t0) / 100) / 10;
    if (test(state)) return { state, seconds };
    if (state.phase === "failed") return { state, seconds, failed: true };
    if (now() - t0 >= ms) return { state, seconds, timedOut: true };
    await wait(stepMs);
  }
}

/** The site shows its one-scan code (the phone has not answered yet). */
export const isAsking = (s) => s?.phase === "asking" && typeof s.link === "string" && s.link.length > 0;
/** The phone said Yes: the site shows the 4-digit number to type. */
export const isWaiting = (s) => s?.phase === "waiting" && /^\d{4}$/.test(String(s.matchNumber ?? ""));
/** Approved: the site holds a grant. */
export const isApproved = (s) => s?.phase === "approved" && Boolean(s.grant?.id);

/**
 * Approved and read: an answer to each of its `n` questions, none an error, with the time each may be used until
 * where the VTA gave one. Answers with no entries are still answers: what the profile holds is the profile's.
 */
export const hasRead = (s, n = 2) => isApproved(s) && Array.isArray(s.answers) && s.answers.length >= n && s.answers.every((a) => !a.isError);

/** Access ended by the person's Revoke (not the CLI stopping on its own). */
export const isEnded = (s) => s?.phase === "ended" && s.ended?.reason === "revoked";

/** The VTA said its HCP requests go to no one it can name: `[hcp] management_client` is not set (see the README). */
export const isUnavailable = (s) => s?.phase === "failed" && /unavailable/i.test(`${s.failure?.code ?? ""} ${s.failure?.words ?? ""}`);

/**
 * The form is settled: the site has read, and its model (when one is set up, `ai`) is not reading the notes now
 * (`filling`). Read before this, the rules' form can be replaced by the model's a moment later.
 */
export const formSettled = (s) => hasRead(s) && s?.filling !== true;

/**
 * The school form filled from the profile (the site's `fields`, school.mjs `formOf`): every field the school asks for
 * (`wanted`) is there with a value, and, for a field the rules filled (`by: "rules"`, or no `by` from an older site),
 * that value is in the note it came from. A field the model filled (`by: "model"`) may reword its note, so only its
 * source is checked, by {@link formSources}. A form still being filled (`filling`) fails. `{ ok, detail }`.
 */
export function formFilled(s, wanted = []) {
  if (!Array.isArray(s?.fields)) return { ok: false, detail: "the site shows no form (its state has no `fields`: is it started as a school?)" };
  const byName = new Map(s.fields.map((f) => [f.name, f]));
  const missing = wanted.filter((w) => !byName.has(w));
  const empty = s.fields.filter((f) => !String(f.value ?? "").trim()).map((f) => f.name);
  const notFrom = s.fields.filter((f) => f.value && f.by !== "model" && !String(f.source ?? "").includes(f.value)).map((f) => f.name);
  const filling = s.filling === true;
  return {
    ok: s.fields.length > 0 && !missing.length && !empty.length && !notFrom.length && !filling,
    detail: `${s.fields.map((f) => `${f.name} "${String(f.value ?? "").slice(0, 40)}"${f.by ? ` (${f.by})` : ""}`).join(" · ")}${s.by ? ` · form by ${s.by}` : ""}${missing.length ? ` · not on the form: ${missing.join(",")}` : ""}${empty.length ? ` · empty: ${empty.join(",")}` : ""}${notFrom.length ? ` · not from its note: ${notFrom.join(",")}` : ""}${filling ? " · the model is still filling it" : ""}`,
  };
}

/**
 * Every field shows its source, and each source is one of the profile notes the run added (`notes`), word for word:
 * the form filled from the person's own profile, nothing else. This holds for a field the rules filled and for one the
 * model filled (school.mjs: the model names the note, verbatim, even where it rewords the value). `{ ok, detail }`.
 */
export function formSources(s, notes = []) {
  const fields = Array.isArray(s?.fields) ? s.fields : [];
  const none = fields.filter((f) => !String(f.source ?? "").trim()).map((f) => f.name);
  const foreign = fields.filter((f) => f.source && !notes.some((n) => String(f.source).trim() === String(n).trim())).map((f) => f.name);
  return {
    ok: fields.length > 0 && !none.length && !foreign.length,
    detail: `${fields.map((f) => `${f.name} ← "${String(f.source ?? "").slice(0, 40)}"`).join(" · ")}${none.length ? ` · no source: ${none.join(",")}` : ""}${foreign.length ? ` · from a note this run did not add: ${foreign.join(",")}` : ""}`,
  };
}

/** Submit accepted by the site (its `submitted`, after POST /submit). `{ ok, detail }`. */
export function formSubmitted(s) {
  const sent = s?.submitted;
  if (!sent) return { ok: false, detail: "the site recorded no Submit" };
  return { ok: sent.accepted === true, detail: sent.accepted ? `accepted at ${sent.at} with ${sent.fields?.length ?? 0} field(s)` : `refused: ${sent.why ?? "?"}` };
}

/** The form as the person sends it with Submit, the filled values untouched (POST /submit's body). */
export const submitBody = (s) => Object.fromEntries((s?.fields ?? []).map((f) => [f.name, f.value ?? ""]));

/** One line for a row's detail: the phase, the number, the grant, the answers, the reads. */
export function siteSummary(s) {
  if (!s) return "no state";
  const parts = [`phase ${s.phase}`];
  if (s.matchNumber) parts.push(`number ${s.matchNumber}`);
  if (s.grant?.id) parts.push(`grant …${String(s.grant.id).slice(-8)} until ${s.grant.until ?? "?"}`);
  if (Array.isArray(s.answers) && s.answers.length) parts.push(`${s.answers.length} answer(s)${s.answers.some((a) => a.isError) ? " (an error among them)" : ""}`);
  if (s.reads) parts.push(`reads ${s.reads}`);
  if (s.refused?.length) parts.push(`not sent ${s.refused.length}`);
  if (s.failure) parts.push(`failure ${s.failure.code}: ${s.failure.words}`);
  return parts.join(" · ");
}
