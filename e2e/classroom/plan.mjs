/**
 * The classroom leg's pure parts: its rows in order and what each needs, the texts it types and looks for, how a
 * page source is read for posts, the agent's mention handle, the timed spans and their budgets, and the smoothness
 * numbers (`dumpsys gfxinfo`, loading and trouble samples) that go to metrics.json. No driver, no device: the tests
 * (plan.test.mjs) run them on fixtures.
 *
 * @module e2e/classroom/plan
 */
import { createHash } from "node:crypto";

import { troubleOn } from "../lib/pages/rooms.js";

// ---------------------------------------------------------------- the texts

export const HOMEWORK = "Homework: read chapter 3 and answer questions 1-5 by Friday.";
/** What the student tells Tutor in the private chat (CH2). */
export const ABOUT_ME = "Hi Tutor! I'm in 10th grade and I play violin in the school orchestra.";
/**
 * The note the student adds in the app directly (CH2). With the chat's suggestion (grade, activities: fake-claude.mjs
 * SUGGESTION) it holds every field the two school forms ask for: Lincoln's name, grade, courses; Riverside's name,
 * grade, activities, awards. Made-up data.
 */
export const DIRECT_NOTE = "Name: Sam Rivera. Courses: Algebra II (A), Biology (B+). Awards: first place at the regional science fair.";
/** The question after the room chapter (PR #116): asked in the private chat, answered from the offered room. */
export const ROOM_QUESTION = "What homework did my teacher post?";
/** The two back-to-back mentions' questions (PRs #129/#130). */
export const BACK_TO_BACK = Object.freeze(["when is it due?", "which chapter is it?"]);
/** The mention question after the agent's handle. */
export const MENTION_QUESTION = "what is the homework?";

// ---------------------------------------------------------------- the rows

/** The leg's own rows (classroom.sh), before the driver runs. */
export const LEG_ROWS = Object.freeze(["link-student", "link-teacher"]);

/**
 * The driver's rows, in the order they run, with what each needs (a row SKIPs when a need did not pass). The chapters
 * follow the demo video (CH1 to CH6), then what fork.14 adds beyond it, then CH7 (Tutor's model switched to codex)
 * before CH6.
 */
export const ROWS = Object.freeze([
  // Setup: both join C; the student's VTA must route a school's request to the phone.
  ["join-student", ["link-student"]],
  ["join-teacher", ["link-teacher"]],
  // CH1 Connect an agent (Tutor).
  ["tutor-pair", ["join-student"]],
  ["tutor-connected", ["tutor-pair"]],
  // CH2 Tell it about you.
  ["chat-daemon-up", ["tutor-connected"]],
  ["chat-reply", ["chat-daemon-up"]],
  ["chat-suggestion", ["chat-daemon-up"]],
  ["chat-note-added", ["chat-suggestion"]],
  ["profile-note-listed", ["chat-note-added"]],
  ["profile-note-direct", ["link-student"]],
  // CH3 Lincoln High School.
  ["lincoln-ask", ["link-student"]],
  ["hcp-management-client", ["lincoln-ask"]],
  ["lincoln-number", ["hcp-management-client"]],
  ["lincoln-approve-screen", ["lincoln-number"]],
  ["lincoln-approve", ["lincoln-approve-screen"]],
  ["span-approve-lincoln", ["lincoln-approve"]],
  ["lincoln-read", ["lincoln-approve"]],
  ["lincoln-form-filled", ["lincoln-read", "profile-note-direct"]],
  ["lincoln-form-sources", ["lincoln-form-filled"]],
  ["lincoln-form-submit", ["lincoln-form-filled"]],
  ["lincoln-what-it-saw", ["lincoln-read"]],
  // CH4 Riverside STEM Academy (its own time limit).
  ["riverside-ask", ["hcp-management-client"]],
  ["riverside-number", ["riverside-ask"]],
  ["riverside-approve-screen", ["riverside-number"]],
  ["riverside-time-limit", ["riverside-approve-screen"]],
  ["riverside-approve", ["riverside-approve-screen"]],
  ["span-approve-riverside", ["riverside-approve"]],
  ["riverside-read", ["riverside-approve"]],
  ["riverside-form-filled", ["riverside-read", "profile-note-direct"]],
  ["riverside-form-sources", ["riverside-form-filled"]],
  ["riverside-form-submit", ["riverside-form-filled"]],
  ["riverside-what-it-saw", ["riverside-read"]],
  ["await-fetch", ["riverside-ask"]],
  // CH5 The class room in C; both personas curators.
  ["room-created", ["join-student", "join-teacher"]],
  ["curator-teacher", ["room-created"]],
  ["curator-student", ["room-created"]],
  ["teacher-in-room", ["curator-teacher"]],
  ["student-sees-offer", ["curator-student"]],
  ["span-offer-visible", ["student-sees-offer"]],
  ["student-joins", ["student-sees-offer"]],
  ["span-join-in", ["student-joins"]],
  ["tutor-added", ["student-joins", "tutor-connected"]],
  ["tutor-listed", ["tutor-added"]],
  ["serve-up", ["tutor-added"]],
  ["teacher-post", ["teacher-in-room", "student-joins"]],
  ["mention-picked", ["tutor-added"]],
  ["tutor-reply-student", ["mention-picked", "serve-up"]],
  ["tutor-reply-teacher", ["mention-picked", "serve-up", "teacher-in-room"]],
  // Beyond the video (fork.14).
  ["tutor-name-teacher", ["tutor-reply-teacher"]],
  ["span-reply-student", ["tutor-reply-student"]],
  ["span-reply-teacher", ["tutor-reply-teacher"]],
  ["two-mentions-once", ["tutor-reply-student"]],
  ["recall-room-private", ["serve-up", "teacher-post"]],
  // CH7 Switch to Codex: the same agent, home and grants, `daemon --provider codex`.
  ["codex-daemon-up", ["tutor-connected"]],
  ["codex-recalls-granted", ["codex-daemon-up", "serve-up", "teacher-post"]],
  ["codex-same-memory", ["codex-recalls-granted", "recall-room-private"]],
  ["codex-refused-outside-grant", ["codex-daemon-up"]],
  ["codex-no-owner-servers", ["codex-daemon-up"]],
  // CH6 Take it back.
  ["revoke-lincoln", ["lincoln-approve"]],
  ["lincoln-ended", ["revoke-lincoln"]],
  ["span-revoke-ended", ["lincoln-ended"]],
  ["lincoln-told", ["revoke-lincoln"]],
  ["span-revoke-told", ["lincoln-told"]],
  ["lincoln-read-again-not-sent", ["lincoln-ended"]],
  ["riverside-still-reads", ["riverside-read", "revoke-lincoln"]],
]);

export const ROW_NAMES = Object.freeze(ROWS.map(([n]) => n));

/** The `needs` map for lib/rows.js: the driver's own rows only (the leg's rows are judged by `legBlock`). */
export const NEEDS = Object.freeze(Object.fromEntries(ROWS.map(([n, needs]) => [n, needs.filter((x) => !LEG_ROWS.includes(x))])));

/** The leg's rows' outcomes, from CLASSROOM_LEG_ROWS ("link-student=PASS,link-teacher=FAIL"). */
export function legOutcomes(text = "") {
  const out = {};
  for (const part of String(text).split(",")) {
    const [k, v] = part.split("=").map((s) => s?.trim());
    if (k && v) out[k] = v;
  }
  return out;
}

/** The leg row a driver row needs, all the way up, that did not pass: the SKIP reason, or null. */
export function legBlock(name, outcomes) {
  const seen = new Set();
  const walk = (n) => {
    if (seen.has(n)) return null;
    seen.add(n);
    for (const need of ROWS.find(([r]) => r === n)?.[1] ?? []) {
      if (LEG_ROWS.includes(need)) {
        if (outcomes[need] !== "PASS") return `needs "${need}", which ${outcomes[need] ? `was ${outcomes[need]}` : "did not run"}`;
      } else {
        const why = walk(need);
        if (why) return why;
      }
    }
    return null;
  };
  return walk(name);
}

// ---------------------------------------------------------------- the agent's mention handle

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Lower-case, unpadded RFC 4648 base32 (packages/core connected-agents/handle.ts `base32Lower`). */
export function base32Lower(bytes) {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

/** The handle Keyring gives an agent (handle.ts `handleWithSuffix`): its name's slug, "-", 4 (or 6) of its DID's digest. */
export function handleFor(name, agentDid, suffixLength = 4) {
  const slug =
    String(name)
      .toLowerCase()
      .replace(/ /g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 32) || "agent";
  return `${slug}-${base32Lower(createHash("sha256").update(String(agentDid), "utf8").digest()).slice(0, suffixLength)}`;
}

/** The handle in a mention suggestion row's label ("<name>, AI agent, @<handle>"), when the row is that agent's. */
export function handleInSuggestion(label, name) {
  const m = String(label ?? "").match(/^(.*), AI agent, @([a-z0-9-]+)$/);
  return m && m[1].trim() === name ? m[2] : null;
}

// ---------------------------------------------------------------- reading a page source

const ATTR = /([\w:-]+)="([^"]*)"/g;
const decode = (s) =>
  String(s)
    .replace(/&#10;/g, "\n")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

/**
 * The elements of an Android page source (UiAutomator2's XML), flat, each `{ depth, id, text, desc, cls }` (`id` the
 * resource-id without the app's prefix). Enough to read posts and rows without an XML package.
 */
export function elementsOf(xml) {
  const out = [];
  let depth = 0;
  for (const m of String(xml).matchAll(/<(\/?)([\w.$]+)([^>]*?)(\/?)>/g)) {
    const [, close, tag, attrs, selfClose] = m;
    if (tag === "?xml") continue;
    if (close) {
      depth--;
      continue;
    }
    const a = {};
    for (const [, k, v] of attrs.matchAll(ATTR)) a[k] = decode(v);
    out.push({ depth, id: String(a["resource-id"] ?? "").replace(/^.*:id\//, ""), text: a.text ?? "", desc: a["content-desc"] ?? "", cls: a.class ?? tag });
    if (!selfClose) depth++;
  }
  return out;
}

/**
 * Words as a person reads them: icon-font glyphs taken out (Unicode's private use areas: React Native folds an Icon's
 * glyph, such as U+F05E1, into a row's description), spaces folded.
 */
export const plain = (s) =>
  String(s ?? "")
    .replace(/[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

/** The subtrees whose root's id passes `test`: each `{ id, desc, texts }`, the texts of every node under it. */
export function subtrees(xml, test) {
  const els = elementsOf(xml);
  const out = [];
  for (let i = 0; i < els.length; i++) {
    if (!test(els[i].id)) continue;
    const root = els[i];
    const texts = [];
    for (let j = i + 1; j < els.length && els[j].depth > root.depth; j++) if (els[j].text.trim()) texts.push(els[j].text.trim());
    if (root.text.trim()) texts.unshift(root.text.trim());
    out.push({ id: root.id, desc: root.desc, texts });
  }
  return out;
}

/**
 * The room posts on a page, each with every text under it (icon glyphs out). This build draws a post as an empty
 * `RoomPost_<handle>` beside its `RoomPostBubble` (content-desc "<body>, <time>"), which holds the author
 * (`RoomPostAuthor`), the body's own text node and the time (run 6's teacher page, testing/fixtures): the bubble is the
 * post. A `RoomPost_` that holds the texts itself (an older layout) counts too.
 */
export const postsIn = (xml) =>
  subtrees(xml, (id) => id === "RoomPostBubble" || /^RoomPost_/.test(id))
    .map((p) => ({ ...p, desc: plain(p.desc), texts: p.texts.map(plain).filter(Boolean) }))
    .filter((p) => p.texts.length);

/**
 * The posts whose text is `body` exactly; for each, whether another text under it (the author line, "Tutor · AI agent"
 * on the owner's phone) names `name`. The body itself is never taken for the name: the reply's own words say "Tutor".
 */
export function postsWith(posts, body, name) {
  return posts
    .filter((p) => p.texts.includes(body))
    .map((p) => {
      const others = p.texts.filter((t) => t !== body);
      return { ...p, named: name ? others.some((t) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t)) : false, author: others.join(" | ") };
    });
}

/**
 * The HCP Approve screen read from one page source, so Approve is tapped at once after it (the code expires): its
 * title ("Let “<site>” read your profile?", the header text under HcpApprove), and its three lines. Each line is an
 * accessible View (HcpApproveView.tsx), so its words are its content-desc (React Native's description from its
 * children) or, failing that, the texts under it. `{ shown, title, wants, reads, until }`, "" for a line not drawn.
 */
export function approveScreenOf(xml) {
  const lineOf = (id) => {
    const t = subtrees(xml, (x) => x === id)[0];
    return t ? plain(t.desc.trim() || t.texts.join(" ")) : "";
  };
  const shown = elementsOf(xml).some((e) => e.id === "HcpApprove");
  // The title is not under HcpApprove in the source (run 6: the three lines were found, the title was not): it is the
  // screen's header text, "Let “<site>” read your profile?" (copy.ts ApproveSiteTitle), found wherever it is drawn.
  const title = shown ? plain(elementsOf(xml).find((e) => /^Let “.+” read your profile\?$/.test(plain(e.text)))?.text ?? "") : "";
  return {
    shown,
    title,
    wants: lineOf("HcpApproveWants"),
    reads: lineOf("HcpApproveReads"),
    until: lineOf("HcpApproveUntil"),
  };
}

/** The agent chat's messages (AgentChatMessage: content-desc "<text>, <time>[, <delivery>]") on a page. */
export const chatMessagesIn = (xml) => elementsOf(xml).filter((e) => e.id === "AgentChatMessage").map((e) => e.desc);

// ---------------------------------------------------------------- the stand-in models' logs

/**
 * What a stand-in's log says (classroom-fake-claude.log, classroom-fake-codex.log; the lines fake-claude.mjs `chatTurn`
 * and fake-codex.mjs write): the last memory server it started (`<command> <args>`), the last memory a recall read
 * (`contextId`), the last refusal of a memory never granted, whether such a memory was ever NOT refused, and each codex
 * turn's provider line.
 */
export function turnLogOf(log) {
  const lines = String(log ?? "").split("\n");
  const last = (re) => {
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = re.exec(lines[i]);
      if (m) return m[1].trim();
    }
    return null;
  };
  const context = last(/ memory_recall context: (\S+)$/);
  return {
    server: last(/ vta-memory: (.+)$/),
    context: context === "none" ? null : context,
    refusal: last(/ memory_get \S+ refused: (.+)$/),
    notRefused: lines.some((l) => / memory_get \S+ NOT refused/.test(l)),
    providers: lines.map((l) => / (provider codex · .+)$/.exec(l)?.[1]).filter(Boolean),
  };
}

/**
 * A codex turn's provider line (fake-codex.mjs `argvLine`) says the plugin isolated it: `--ignore-user-config` (none of
 * the owner's own MCP servers or settings), the read-only sandbox, and the memory server alone given in line.
 */
export const codexIsolated = (line) =>
  /· --ignore-user-config yes ·/.test(line) && /· sandbox read-only ·/.test(line) && /· mcp servers in line: vta-memory$/.test(line);

// ---------------------------------------------------------------- the class room's profile

/**
 * The record members the class room's profile lists, sent with room-create (`vtc-admin.mjs --record-members`,
 * create/0.6). `kind`, `inReplyTo`, `writtenAt` are what the VTC console sends for a new room (vtc-service-v0.41.0
 * admin-ui lib/community-rooms-api.ts REPLIES_AND_REACTIONS, its box ticked by default); `memberProfile` with `kind` is
 * what a member's name record needs (rooms/_shared/0.3; the plugin's profile.rs NAME_RECORD_MEMBERS), so Tutor's name
 * record is written and `tutor-name-teacher` can pass. A room made with none (create/0.5) settles Tutor's name as
 * `notListed`. CLASSROOM_ROOM_RECORD_MEMBERS overrides the list; set empty, the room lists none, as before.
 */
export const ROOM_RECORD_MEMBERS = Object.freeze(["kind", "inReplyTo", "writtenAt", "memberProfile"]);

/** room-create's arguments for the class room: `--record-members <list>` first, unless the list is empty. */
export function roomCreateArgs(name, reason, env = process.env) {
  const set = env.CLASSROOM_ROOM_RECORD_MEMBERS;
  const members = set === undefined ? [...ROOM_RECORD_MEMBERS] : set.split(",").map((m) => m.trim()).filter(Boolean);
  return [...(members.length ? ["--record-members", members.join(",")] : []), name, "open", reason];
}

// ---------------------------------------------------------------- timing

/** The budgets of the timed spans, in seconds, from the environment (CLASSROOM_BUDGET_<NAME>_S). */
export const BUDGET_DEFAULTS = Object.freeze({
  OFFER: 180, // offer made (members/add) → visible on the student's Messages
  JOIN: 30, // Join tapped → the room open ("You're in")
  REPLY: 90, // mention sent → Tutor's reply on that phone (#127/#128)
  APPROVE: 60, // Approve tapped → the school's site says approved
  REVOKE: 60, // Revoke confirmed → the site says Access ended
  TOLD: 60, // Revoke confirmed → Keyring's "was told at" line
});

export function budgets(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(BUDGET_DEFAULTS)) {
    const n = Number(env[`CLASSROOM_BUDGET_${k}_S`]);
    out[k] = Number.isFinite(n) && n > 0 ? n : v;
  }
  return out;
}

/**
 * A timed span's verdict: within its budget a PASS; over it a WARN, which is a PASS with "WARN" in its detail, unless
 * STRICT_TIMING=1 makes it a FAIL; not measured (the end never came) a FAIL.
 */
export function spanVerdict(seconds, budget, strict = false) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return { ok: false, warn: false, detail: `not measured (budget ${budget} s)` };
  const over = seconds > budget;
  return { ok: !over || !strict, warn: over, detail: `${seconds.toFixed(1)} s (budget ${budget} s)${over ? (strict ? " · over budget (STRICT_TIMING=1)" : " · WARN: over budget") : ""}` };
}

// ---------------------------------------------------------------- smoothness

/**
 * `dumpsys gfxinfo <app>` read: total frames, janky frames and their share, the 90th and 99th percentile frame times
 * (ms). Missing lines are null.
 */
export function readGfxinfo(text) {
  const t = String(text ?? "");
  const num = (re) => {
    const m = t.match(re);
    return m ? Number(m[1]) : null;
  };
  const frames = num(/Total frames rendered:\s*(\d+)/);
  // No frame since the reset (the app not drawing in that chapter): gfxinfo then prints its histogram's top bucket
  // (4950ms) as every percentile, which is not a measurement.
  const none = frames === 0;
  return {
    frames,
    janky: num(/Janky frames:\s*(\d+)/),
    jankyPct: none ? null : num(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
    p90: none ? null : num(/90th percentile:\s*([\d.]+)ms/),
    p99: none ? null : num(/99th percentile:\s*([\d.]+)ms/),
  };
}

/** The ids that mean "still loading" (spinners and loading states), as the screens draw them (each in e2e/lib/testids.json). */
export const LOADING_IDS = Object.freeze([
  "AgentListLoading",
  "AiAgentsChecking",
  "YourProfileNotesLoading",
  "YourProfileReadersLoading",
  "VtaAskSending",
  "ConnectConnecting",
  "RoomPostSending",
  "RoomIdentityLoading",
  "RoomLoadingOlder",
  "RequestsLoading",
  "LoadingActivityIndicator",
  "Loading",
]);

/** One sample of a page: the loading ids on it (a ProgressBar, or "Loading" text, counts as "spinner"), and its trouble. */
export function sampleOf(xml) {
  const page = String(xml ?? "");
  const loading = LOADING_IDS.filter((id) => page.includes(`id/${id}"`));
  if (/class="android\.widget\.ProgressBar"/.test(page)) loading.push("spinner");
  if (/text="Loading[^"]*"/i.test(page)) loading.push("Loading text");
  return { loading, trouble: troubleOn(page) };
}

/** Samples folded: how many, how many showed loading, which ids, how many showed trouble, which. */
export function foldSamples(samples) {
  const ids = new Set();
  const trouble = new Set();
  let loadingSamples = 0;
  let troubleSamples = 0;
  for (const s of samples) {
    if (s.loading.length) loadingSamples++;
    if (s.trouble.length) troubleSamples++;
    s.loading.forEach((x) => ids.add(x));
    s.trouble.forEach((x) => trouble.add(x));
  }
  return { samples: samples.length, loadingSamples, loadingIds: [...ids], troubleSamples, troubleIds: [...trouble] };
}

/** The short table metrics.json is summarised as in the leg log: one METRIC line per row of it. */
export function metricLines(metrics) {
  const lines = [];
  for (const r of metrics.rows ?? []) lines.push(`METRIC row ${r.name} ${r.outcome} ${r.seconds.toFixed(1)}s`);
  for (const s of metrics.spans ?? [])
    lines.push(`METRIC span ${s.name} ${s.seconds === null ? "unmeasured" : `${s.seconds.toFixed(1)}s`} budget=${s.budget}s${s.warn ? " WARN" : ""}`);
  for (const c of metrics.chapters ?? [])
    for (const [phone, m] of Object.entries(c.phones ?? {}))
      lines.push(
        `METRIC smooth ${c.chapter} ${phone} frames=${m.gfx?.frames ?? "?"} janky=${m.gfx?.jankyPct ?? "-"}% p90=${m.gfx?.p90 ?? "-"}ms p99=${m.gfx?.p99 ?? "-"}ms loading=${m.samples?.loadingSamples ?? 0}/${m.samples?.samples ?? 0} trouble=${m.samples?.troubleSamples ?? 0}${m.samples?.troubleIds?.length ? ` (${m.samples.troubleIds.join(",")})` : ""}${m.reads !== undefined ? ` reads=${m.reads}${m.sampleMs ? ` sample=${m.sampleMs}ms` : " sample=off"}` : ""}`,
      );
  return lines;
}
