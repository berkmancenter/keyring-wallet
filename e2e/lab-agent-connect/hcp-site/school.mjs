/**
 * The HCP test site as a made-up school (the demo video's "Fill with Keyring" enrollment form): its settings from the
 * environment, the form's fields filled from what the site read of the person's profile (each with the note it came
 * from), and Submit. Pure: settings and snapshots in, fields and verdicts out. page.mjs draws it; server.mjs serves it.
 *
 * Settings (environment). The site's own names win where both are set:
 *
 *   HCP_SITE_NAME | SCHOOL_NAME             the school's name (page, one-scan code, the agent's name on the phone)
 *   HCP_SITE_EXPIRES_IN | SCHOOL_EXPIRES    how long it asks to read, in seconds (`hcp connect --expires-in`)
 *   SCHOOL_PURPOSE_TEXT                     the words the phone shows for its purpose (`--purpose-description`)
 *   SCHOOL_FIELDS                           the form's fields, a comma list of name, grade, courses, activities, awards
 *                                           (default name,grade,courses)
 *   SCHOOL_PROGRAM, SCHOOL_INITIALS, SCHOOL_COLOR, SCHOOL_ACCENT, SCHOOL_TOWN   its look
 *   HCP_SITE_FROM_SITE=1                    the code carries the site marker (`--from-site`)
 *   ANTHROPIC_API_KEY, SCHOOL_FILL_MODEL    a Claude model reads the notes into the form (model-fill.mjs); without the
 *                                           key, the rules below fill it and nothing is sent anywhere
 *
 * Any SCHOOL_* set makes the site a school; without them it is the plain test site, as before. Either way the page says
 * "Test site, not OAuth" and that its data is made up.
 *
 * @module e2e/lab-agent-connect/hcp-site/school
 */

/** The questions a school asks once it holds a grant (made-up, as the travel site's). */
export const SCHOOL_QUESTIONS = Object.freeze([
  "Which courses has the student completed, with grades?",
  "Which awards and activities does the student have?",
]);

/** The fields a school form can have, with their labels. */
export const FIELD_INFO = Object.freeze({
  name: { label: "Student's full name" },
  grade: { label: "Grade entering" },
  courses: { label: "Courses completed (with grades)" },
  activities: { label: "Activities" },
  awards: { label: "Awards" },
});

/** The words a profile note may label a field with ("Grade: 10th grade", "Activities robotics"). */
const LABELS = Object.freeze({
  name: ["full name", "student", "name"],
  grade: ["grade level", "grade", "year"],
  courses: ["completed courses", "transcript", "courses", "course"],
  activities: ["activities", "activity", "clubs", "sports"],
  awards: ["awards", "award", "honors", "honours"],
});

const SCHOOL_KEYS = ["SCHOOL_NAME", "SCHOOL_PROGRAM", "SCHOOL_INITIALS", "SCHOOL_COLOR", "SCHOOL_ACCENT", "SCHOOL_TOWN", "SCHOOL_FIELDS", "SCHOOL_PURPOSE_TEXT", "SCHOOL_EXPIRES"];

const value = (env, ...keys) => {
  for (const k of keys) {
    const v = env[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
};

/** A CSS colour from the environment: a hex colour only (it goes into a style sheet), else the default. */
const colour = (v, d) => (/^#[0-9a-fA-F]{3,8}$/.test(v ?? "") ? v : d);

/**
 * The site's settings from `env`: `{ name, expiresIn, purposeText, fromSite, school }`, `school` null unless a SCHOOL_*
 * is set. Throws on fields it does not know or a time outside the CLI's bounds, before anything starts.
 */
export function siteSettings(env = process.env, defaultName = "Example Travel Helper") {
  const isSchool = SCHOOL_KEYS.some((k) => value(env, k));
  const name = value(env, "HCP_SITE_NAME", "SCHOOL_NAME") ?? (isSchool ? "Lincoln High School" : defaultName);
  const exp = value(env, "HCP_SITE_EXPIRES_IN", "SCHOOL_EXPIRES");
  const expiresIn = exp === undefined ? undefined : Number(exp);
  if (expiresIn !== undefined && !(Number.isInteger(expiresIn) && expiresIn >= 60 && expiresIn <= 86400))
    throw new Error(`HCP_SITE_EXPIRES_IN / SCHOOL_EXPIRES is whole seconds from 60 to 86400, not ${exp}`);
  const fields = (value(env, "SCHOOL_FIELDS") ?? "name,grade,courses").split(",").map((f) => f.trim()).filter(Boolean);
  const unknown = fields.filter((f) => !FIELD_INFO[f]);
  if (unknown.length) throw new Error(`SCHOOL_FIELDS names fields a school form does not have: ${unknown.join(", ")} (it has ${Object.keys(FIELD_INFO).join(", ")})`);
  return {
    name,
    expiresIn,
    purposeText: value(env, "SCHOOL_PURPOSE_TEXT"),
    fromSite: env.HCP_SITE_FROM_SITE === "1",
    school: isSchool
      ? {
          name,
          program: value(env, "SCHOOL_PROGRAM") ?? "Transfer enrollment · Fall 2027",
          initials: (value(env, "SCHOOL_INITIALS") ?? "LH").slice(0, 3),
          color: colour(value(env, "SCHOOL_COLOR"), "#0b3d2e"),
          accent: colour(value(env, "SCHOOL_ACCENT"), "#f5c542"),
          town: value(env, "SCHOOL_TOWN") ?? "Lincoln, Massachusetts",
          fields,
        }
      : null,
  };
}

/** Every text the site may read now: the newest answer to each question, each text once, in order. */
export function readTexts(s) {
  const latest = new Map();
  for (const a of s?.answers ?? []) latest.set(a.question, a);
  const out = [];
  for (const a of latest.values()) for (const t of a.texts ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

const cap = (s) => s.trim().replace(/^\w/, (c) => c.toUpperCase());

/**
 * The form's fields filled from the profile's texts: `{ <field>: { value, source } }`, `source` the note the value
 * came from. A labelled note ("Grade: 10th grade", or several labels in one note, each value running to the next
 * label; without a colon a label counts only at the start) wins; plain sentences, as an agent writes a note ("Maya is
 * a 10th-grade student.", "I currently have grades as A in algebra and B in biology", "Plays violin.", "won awards in
 * robotics"), and then first-person notes ("My name is Sam Rivera.", "I take Algebra II (A) and Biology (B+)", "I play
 * violin", "I won first place at …"), fill only what no labelled note did. Only `fields` are filled.
 */
export function fill(texts, fields) {
  const all = Object.entries(LABELS).flatMap(([field, words]) => words.map((w) => ({ field, w })));
  all.sort((a, b) => b.w.length - a.w.length);
  const alt = all.map((x) => x.w.replace(/ /g, "\\s+")).join("|");
  const re = new RegExp(`(?:^|[\\s,;.])(${alt})\\s*:?\\s+`, "gi");
  const v = {};
  const put = (field, val, source) => {
    if (fields.includes(field) && val && !v[field]) v[field] = { value: val, source };
  };
  for (const t of texts) {
    const text = ` ${String(t).trim()}`;
    const hits = [...text.matchAll(re)].filter((m) => m[0].includes(":") || m.index === 0 || text[m.index] === "\n");
    hits.forEach((m, i) => {
      const word = m[1].toLowerCase().replace(/\s+/g, " ");
      const field = all.find((x) => x.w === word)?.field;
      const from = m.index + m[0].length;
      const to = i + 1 < hits.length ? hits[i + 1].index : text.length;
      const val = text
        .slice(from, to)
        .trim()
        .replace(/[,;.]$/, "")
        .trim();
      if (field) put(field, val, String(t).trim());
    });
  }
  const acts = [];
  for (const t of texts) {
    const s = String(t).trim();
    let m;
    if ((m = s.match(/^(?:my name is\s+)?([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\s+is\s+an?\s+(\d{1,2})(?:st|nd|rd|th)?[-\s]grade/))) {
      put("name", m[1], s);
      put("grade", m[2], s);
    } else if ((m = s.match(/\b(?:in|entering)\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)[-\s]grade/i))) put("grade", m[1], s);
    if (/\bgrades?\b/i.test(s)) {
      const pairs = [...s.matchAll(/\b([A-F][+-]?)\s+in\s+([A-Za-z][A-Za-z ]*?)(?=\s+and\s+|[,;.]|$)/g)];
      if (pairs.length) put("courses", pairs.map((p) => `${cap(p[2])} (${p[1]})`).join(", "), s);
    }
    const topic = s.match(/\b(?:enjoys|likes|interested in|does|plays)\s+([a-z][a-z ]*?)(?=\s+and\s+|[,;.]|$)/i)?.[1];
    if (topic && !/\bfavou?rite\b|\btea\b|\bseat\b/i.test(s)) acts.push({ value: cap(topic), source: s });
    if (/\bwon\b.*\bawards?\b|\bawards?\b.*\bwon\b/i.test(s)) {
      const about = s.match(/awards?\s+in\s+([a-z][a-z ]*?)(?=[,;.]|$)/i)?.[1];
      const field = about && !/^it$/i.test(about) ? about : topic;
      put("awards", field ? `${cap(field)} awards` : "Awards (see profile)", s);
    }
  }
  // First-person notes, as a person writes them or an agent passes them on: "My name is Sam Rivera.", "I'm in 10th
  // grade", "I take Algebra II (A) and Biology (B+)", "I got an A in Algebra 2.", "I play violin in the school
  // orchestra.", "I won first place at the regional science fair." Each sentence of a note on its own; the source is
  // the whole note. Also only where nothing above filled a field. Values the note spells out are kept in its own words
  // (no capital added), so each one is found inside its note.
  const courses = [];
  const awards = [];
  for (const t of texts) {
    const note = String(t).trim();
    for (const raw of note.split(/(?<=[.!?])\s+|\n+/)) {
      const s = raw.trim();
      let m;
      if ((m = s.match(/\b[Mm]y name is\s+([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)*)/u))) put("name", m[1], note);
      if ((m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)[-\s]?grade(?:r)?\b/i) ?? s.match(/\bgrade\s+(\d{1,2})\b/i))) put("grade", m[1], note);
      // "I take Algebra II (A) and Biology (B+)": a list with each grade in brackets, kept as the note says it, up to
      // the end of the sentence or the next "and I …".
      const list = s.match(/\bI\s+(?:take|took|am taking|have taken|completed|finished)\s+(.+?)(?=,?\s+and\s+I\b|[;!.](?:\s|$)|$)/i)?.[1];
      if (list && /\([A-F][+-]?\)/.test(list)) courses.push({ value: list.replace(/[,;\s]+$/, ""), source: note });
      else if ((m = s.match(/\bI\s+(?:take|took|am taking|have taken|completed|finished)\s+(.+?)\s+and\s+(?:I\s+)?(?:got|have|received|earned|get)\s+an?\s+([A-F][+-]?)(?=[\s,;.!]|$)/i)))
        courses.push({ value: `${cap(m[1])} (${m[2].toUpperCase()})`, source: note });
      else
        for (const p of s.matchAll(/\b(?:(?:got|have|received|earned|get)|(?<=\band))\s+an?\s+([A-F][+-]?)\s+in\s+([\p{L}0-9][\p{L}0-9 ]*?)(?=\s+and\s+|[,;.!]|$)/giu))
          courses.push({ value: `${cap(p[2])} (${p[1].toUpperCase()})`, source: note });
      // "won first place at the regional science fair": the award as the note words it.
      if ((m = s.match(/\b(?:won|received|earned|got|took)\s+((?:(?:first|second|third|1st|2nd|3rd)\s+place|an?\s+[\p{L} ]*?(?:award|prize|medal)|[\p{L} ]*?(?:award|prize|medal))(?:\s+(?:at|in|for)\s+[\p{L}0-9 ]+?)?)(?=[,;.!]|$)/iu)))
        awards.push({ value: m[1].replace(/^an?\s+/i, ""), source: note });
      if ((m = s.match(/\bI\s+(?:play|do|am in|joined|belong to|am on|am a member of)\s+(?:the\s+)?([\p{L} ]+?)(?=[,;.!]|$)/iu)))
        acts.push({ value: m[1].trim(), source: note });
    }
  }
  const joined = (list, sep) => (list.length ? { value: [...new Set(list.map((x) => x.value))].join(sep), source: list[0].source } : null);
  const c = joined(courses, ", ");
  if (c) put("courses", c.value, c.source);
  const a = joined(awards, "; ");
  if (a) put("awards", a.value, a.source);
  if (acts.length) put("activities", [...new Set(acts.map((x) => x.value))].join(", "), acts[0].source);
  return v;
}

/** The key of a set of notes: a fill made from other notes is not this one's. */
export const notesKey = (notes) => JSON.stringify(notes);

/**
 * The form as /state.json shows it: each configured field, `{ name, label, value, source, by }` ("" when not filled).
 * `by` says what filled it: "rules" (`fill` above) or "model" (model-fill.mjs). With `extracted` (model-fill.mjs's
 * `extractFields` result, with the `key` of the notes it read) for the notes read now, that is the form; otherwise, or
 * for other notes, the rules fill it.
 */
export function formOf(s, school, extracted = null) {
  const texts = readTexts(s);
  const done = extracted && extracted.key === notesKey(texts) ? extracted.fields : null;
  const filled = done ?? Object.fromEntries(Object.entries(fill(texts, school.fields)).map(([k, f]) => [k, { ...f, by: "rules" }]));
  return school.fields.map((name) => ({
    name,
    label: FIELD_INFO[name].label,
    value: filled[name]?.value ?? "",
    source: filled[name]?.source ?? "",
    by: filled[name]?.value ? filled[name].by : "",
  }));
}

/**
 * Submit: accepted only while the site holds a grant and has read, with every field holding a value. `posted` is the
 * form as sent (a field typed over keeps its value, its source and `by` then "typed"); a field left out of it keeps its
 * filled value. `extracted` as for formOf. Resolves to `{ accepted, at, why?, fields }`. Nothing goes anywhere: it is a
 * test site.
 */
export function submitForm(s, school, posted = {}, now = () => new Date(), extracted = null) {
  const at = now().toISOString();
  if (s?.phase !== "approved" || !(s.answers ?? []).length)
    return { accepted: false, at, why: "The form can be sent only after your profile was read, while access lasts.", fields: [] };
  const fields = formOf(s, school, extracted).map((f) => {
    const sent = typeof posted[f.name] === "string" ? posted[f.name].trim() : undefined;
    return sent === undefined || sent === f.value ? f : { ...f, value: sent, source: sent ? "typed" : "", by: sent ? "typed" : "" };
  });
  const empty = fields.filter((f) => !f.value).map((f) => f.label);
  if (empty.length) return { accepted: false, at, why: `Please fill in: ${empty.join(", ")}.`, fields };
  return { accepted: true, at, fields };
}
