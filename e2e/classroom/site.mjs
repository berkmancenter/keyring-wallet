/**
 * The classroom leg's client for the HCP test site (e2e/lab-agent-connect/hcp-site/server.mjs), one per school: what a
 * person does on the site's page, through the same routes its buttons post to (`/start` how=one-scan is Connect, which
 * the school's page calls "Fill with Keyring" in the demo; `/read-again`, `/ask-again`, `/reset`), and what it shows,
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
 * The school form the demo video's site fills (fields, each with its source, and Submit). The site at this branch has
 * no form: its state has no `fields`, so this says so rather than guessing. When a form site lands, it is read here:
 * every field a non-empty `value` and `source`, and `submitted.accepted` true.
 */
export function formVerdict(s, wanted = []) {
  if (!Array.isArray(s?.fields)) return { ok: false, detail: "the site exposes no form (its state has no `fields`): the form site is not in this branch" };
  const byName = new Map(s.fields.map((f) => [f.name, f]));
  const missing = wanted.filter((w) => !byName.has(w));
  const empty = s.fields.filter((f) => !String(f.value ?? "").trim() || !String(f.source ?? "").trim()).map((f) => f.name);
  const accepted = s.submitted?.accepted === true;
  return {
    ok: !missing.length && !empty.length && accepted,
    detail: `fields ${s.fields.length}${missing.length ? ` · missing ${missing.join(",")}` : ""}${empty.length ? ` · no value or source: ${empty.join(",")}` : ""} · submit ${accepted ? "accepted" : "not accepted"}`,
  };
}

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
