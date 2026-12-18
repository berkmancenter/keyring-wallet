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
/** What the student tells Tutor first in the private chat (CH2; the guide's step c2, its first message). */
export const ABOUT_ME = "Hi Tutor! I'm in 10th grade and I play violin in the school orchestra.";
/**
 * The guide's second message in step c2: the person's name, courses and award, so the schools have more to fill. With
 * the first, Tutor's two suggestions (fake-claude.mjs SUGGESTIONS, first person) hold every field the two school forms
 * ask for: Lincoln's name, grade, courses; Riverside's name, grade, activities, awards. The guide adds profile data only
 * through Tutor's suggestions. Made-up data.
 */
export const ABOUT_ME_NAME = "My name is Sam Rivera. I take Algebra II (A) and Biology (B+), and I won first place at the regional science fair.";
/**
 * The question after the room chapter (PR #116), in the guide's words (its step 5.5): asked in the private chat,
 * answered from the offered room.
 */
export const ROOM_QUESTION = "Look in my class room: what homework did my teacher post?";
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
 * before CH6. The ux-* rows and nav-log check the app's UX fixes (#1756, #1758–#1760) on the same run; on a build
 * without them each FAILs with its reason, and the visits still go on as before.
 */
export const ROWS = Object.freeze([
  // Setup: the build under test (Settings' version line), then both join C.
  ["build-version", ["link-student"]],
  ["join-student", ["link-student"]],
  ["join-teacher", ["link-teacher"]],
  // MC The HCP Management Client card on Your profile (PR #1749), only with CLASSROOM_MC_CARD=1 (MC_ROWS): on a VTA
  // 0.97 or later the phone names itself, so a school's request (CH3, CH4) comes to it; the teacher's 0.95 is the control.
  ["mc-card-shown", ["link-student"]],
  ["mc-none-before", ["mc-card-shown"]],
  ["mc-set-main", ["mc-card-shown"]],
  ["mc-get-after", ["mc-set-main"]],
  ["mc-did-is-acl", ["mc-set-main"]],
  ["mc-source-phone", ["mc-set-main"]],
  ["mc-remove-dialog", ["mc-set-main"]],
  ["mc-teacher-control", ["link-teacher", "mc-card-shown"]],
  // CH1 Connect an agent (Tutor).
  ["tutor-pair", ["join-student"]],
  // The guide's step p1, only with CLASSROOM_PAIR_FORCE=1: a plain `pair` into the same home stops, `pair --force` pairs.
  ["pair-plain-refused", ["tutor-pair"]],
  ["pair-force-ok", ["tutor-pair"]],
  ["tutor-connected", ["tutor-pair"]],
  // CH2 Tell it about you.
  ["chat-daemon-up", ["tutor-connected"]],
  ["chat-reply", ["chat-daemon-up"]],
  ["chat-turn-tools", ["chat-reply"]],
  ["chat-hidden-reply-refused", ["chat-reply"]],
  ["chat-suggestion", ["chat-daemon-up"]],
  // #1758: the card below the reply it came with.
  ["ux-suggestion-after-reply", ["chat-suggestion"]],
  ["chat-note-added", ["chat-suggestion"]],
  ["profile-note-listed", ["chat-note-added"]],
  // The guide's second message (step c2): the person's name, courses and award, and its card added too.
  ["chat-reply-name", ["chat-daemon-up"]],
  ["chat-suggestion-name", ["chat-daemon-up"]],
  ["chat-note-added-name", ["chat-suggestion-name"]],
  // A fallback, run only for a note whose suggestion never arrived (the guide adds profile data only through Tutor).
  ["profile-note-direct", ["link-student"]],
  // The guide's check: each note Tutor suggested listed exactly once, and nothing typed by hand.
  ["profile-notes-once", ["chat-note-added", "chat-note-added-name"]],
  // The channel path (Claude Code's session, channelClient.mjs), beside the daemon rows above as the contrast.
  ["chat-channel-reply", ["tutor-connected"]],
  ["chat-channel-suggestion", ["tutor-connected"]],
  // CH3 Lincoln High School.
  ["lincoln-ask", ["link-student"]],
  ["hcp-management-client", ["lincoln-ask"]],
  ["lincoln-number", ["hcp-management-client"]],
  ["lincoln-approve-screen", ["lincoln-number"]],
  ["lincoln-approve", ["lincoln-approve-screen"]],
  ["span-approve-lincoln", ["lincoln-approve"]],
  ["lincoln-read", ["lincoln-approve"]],
  // The notes must be in place (both added from the chat, or by the fallback): formNotesSkip, judged at run time.
  ["lincoln-form-filled", ["lincoln-read"]],
  ["lincoln-form-sources", ["lincoln-form-filled"]],
  ["lincoln-form-submit", ["lincoln-form-filled"]],
  ["lincoln-what-it-saw", ["lincoln-read"]],
  // CH4 Riverside STEM Academy (its own time limit).
  ["riverside-ask", ["hcp-management-client"]],
  // #1760: Riverside's code goes in through AI agents' own scanner (Lincoln's through the home scanner, the control).
  ["ux-scanner-routes-ask", ["hcp-management-client"]],
  ["riverside-number", ["riverside-ask"]],
  ["riverside-approve-screen", ["riverside-number"]],
  ["riverside-time-limit", ["riverside-approve-screen"]],
  ["riverside-approve", ["riverside-approve-screen"]],
  ["span-approve-riverside", ["riverside-approve"]],
  ["riverside-read", ["riverside-approve"]],
  ["riverside-form-filled", ["riverside-read"]],
  ["riverside-form-sources", ["riverside-form-filled"]],
  ["riverside-form-submit", ["riverside-form-filled"]],
  ["riverside-what-it-saw", ["riverside-read"]],
  ["await-fetch", ["riverside-ask"]],
  // UX: what the two visits showed (#1760), and Requests after them (#1759).
  ["ux-no-name-step", ["lincoln-ask"]],
  ["ux-approve-claim-line", ["lincoln-approve-screen"]],
  ["ux-requests-rows", ["lincoln-approve", "riverside-approve"]],
  // Each school's What it saw: every read opened to the notes it disclosed.
  ["what-it-read-rows", ["lincoln-read"]],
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
  // Only with CLASSROOM_ROOM_SESSION=1: `room-session` answers the mentions, the stand-in claude in it.
  ["room-session-up", ["serve-up"]],
  ["teacher-post", ["teacher-in-room", "student-joins"]],
  ["teacher-post-is-hers", ["teacher-post"]],
  ["mention-picked", ["tutor-added"]],
  ["tutor-reply-student", ["mention-picked", "serve-up"]],
  // The room session gets the mention's text alone (D55/D56): SKIPped until it can read its room's recent posts.
  ["room-reply-knows-homework", ["tutor-reply-student"]],
  ["tutor-reply-teacher", ["mention-picked", "serve-up", "teacher-in-room"]],
  // Beyond the video (fork.14).
  ["tutor-name-teacher", ["tutor-reply-teacher"]],
  ["span-reply-student", ["tutor-reply-student"]],
  ["span-reply-teacher", ["tutor-reply-teacher"]],
  ["two-mentions-once", ["tutor-reply-student"]],
  ["recall-room-private", ["serve-up", "teacher-post"]],
  // The same question on the channel path (serve and its channel, as Claude Code runs it).
  ["recall-room-private-channel", ["serve-up", "teacher-post"]],
  // #1763: Tutor's profile read (context_query) shows in Requests as "<name> (your AI agent)"; declined after.
  ["ux-requests-own-agent", ["tutor-connected"]],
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
  // #1756: the screens the student phone logged, read from logcat at the end.
  ["nav-log", ["link-student"]],
]);

export const ROW_NAMES = Object.freeze(ROWS.map(([n]) => n));

/** The MC chapter's rows: run only with CLASSROOM_MC_CARD=1, SKIPped with {@link MC_OFF} otherwise. */
export const MC_ROWS = Object.freeze(ROW_NAMES.filter((n) => n.startsWith("mc-")));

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

// ---------------------------------------------------------------- what the room reply knows

/**
 * Whether the room reply is checked for the homework (room-reply-knows-homework). The plugin's room session is given the
 * mention's text alone: no room history and no memory tools (plan decisions D55/D56), so a real model's room reply
 * cannot know what the teacher posted, and the stand-in's (fake-claude.mjs ROOM_ANSWER) claims no such knowledge. Set
 * this to true, the one change needed, once the plugin lets the room session read its own room's recent posts.
 */
export const ROOM_REPLY_READS_ROOM = false;
/** room-reply-knows-homework's SKIP reason while {@link ROOM_REPLY_READS_ROOM} is false. */
export const ROOM_REPLY_KNOWS_HOMEWORK_SKIP =
  "expected to fail until the plugin lets the room session read its own room's recent posts (open question to Brendan; D56)";
/** The row's `skip`: the reason while the room session cannot read its room, else none (the row runs). */
export const roomReplyKnowsHomeworkSkip = (reads = ROOM_REPLY_READS_ROOM) => (reads ? undefined : ROOM_REPLY_KNOWS_HOMEWORK_SKIP);

/** room-reply-knows-homework: the reply post on the student's phone (postsWith's) holds "Homework:", the teacher's post. */
export function roomReplyKnowsHomeworkVerdict(post) {
  if (!post) return { ok: false, detail: "no reply on the student's phone" };
  const words = (post.texts ?? []).join(" | ");
  const ok = /Homework:/.test(words);
  return { ok, detail: `the reply ${ok ? "holds" : "does NOT hold"} "Homework:": "${words.slice(0, 160)}"` };
}

// ---------------------------------------------------------------- Tutor's name on another member's phone

/**
 * Whether tutor-name-teacher is judged. Tutor's name on the teacher's phone needs the community's VTA to take the room
 * profile's write, fixed upstream on 6 Dec and not yet released (a VTA after 0.99.0), and the room to list
 * `memberProfile` (the guide's "Know before you start" and step 5.1). Until then the teacher sees "Member …", which
 * is expected, so the row SKIPs and the leg's only red is not a known upstream issue. Set this to true, the one
 * change needed, once that VTA runs on the lab community.
 */
export const ROOM_NAMES_RELEASED = false;
/** tutor-name-teacher's SKIP reason while {@link ROOM_NAMES_RELEASED} is false. */
export const ROOM_NAMES_SKIP = "expected until the upstream room-profile fix is released (VTA after 0.99.0)";
/**
 * tutor-name-teacher's `skip`: the reason, with what the teacher's phone showed as the reply's author, while the
 * fix is not released; else none (the row runs).
 */
export const tutorNameTeacherSkip = (post, released = ROOM_NAMES_RELEASED) =>
  released ? undefined : `${ROOM_NAMES_SKIP} · the teacher's phone shows the reply's author as "${post?.author ?? "(no reply read)"}"`;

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

// An attribute, its value in double quotes or in single quotes: UiAutomator2 writes a value that holds a double quote in
// single quotes (content-desc='What "Lincoln…" read').
const ATTR = /([\w:-]+)=(?:"([^"]*)"|'([^']*)')/g;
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
 * The elements of an Android page source (UiAutomator2's XML), flat, each `{ depth, id, text, desc, cls, left, top,
 * right, bottom, clickable }` (`id` the resource-id without the app's prefix; the four sides from `bounds`, null where
 * the source gives none). Enough to read posts and rows without an XML package.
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
    for (const [, k, dq, sq] of attrs.matchAll(ATTR)) a[k] = decode(dq ?? sq);
    // Where it is drawn: `bounds="[x1,y1][x2,y2]"` (UiAutomator2 gives every node one); null where a source has none.
    const b = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(a.bounds ?? "");
    out.push({
      depth,
      id: String(a["resource-id"] ?? "").replace(/^.*:id\//, ""),
      text: a.text ?? "",
      desc: a["content-desc"] ?? "",
      cls: a.class ?? tag,
      left: b ? Number(b[1]) : null,
      top: b ? Number(b[2]) : null,
      right: b ? Number(b[3]) : null,
      bottom: b ? Number(b[4]) : null,
      clickable: a.clickable === "true",
    });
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
 * children) or, failing that, the texts under it. `{ shown, title, wants, reads, until, unchecked }`, "" for a line not
 * drawn. `unchecked`: the line #1760 draws above Approve when the code gave the name (HcpConnectScreen.tsx,
 * HcpConnectNameUnverified: {@link READER_NAME_UNCHECKED}), read only where the Approve screen is; an older build draws
 * that id only on its name step, never here.
 */
export function approveScreenOf(xml) {
  const els = elementsOf(xml);
  // Its description, else every word drawn inside it (wordsWithin: the texts a not-accessible View's children leave as
  // its siblings on RN 0.81's new architecture are read too).
  const lineOf = (id) => {
    const i = els.findIndex((e) => e.id === id);
    return i < 0 ? "" : plain(els[i].desc) || wordsWithin(els, i).join(" ");
  };
  const shown = els.some((e) => e.id === "HcpApprove");
  // The title is not under HcpApprove in the source (run 6: the three lines were found, the title was not): it is the
  // screen's header text, "Let “<site>” read your profile?" (copy.ts ApproveSiteTitle), found wherever it is drawn.
  const title = shown ? plain(els.find((e) => /^Let “.+” read your profile\?$/.test(plain(e.text)))?.text ?? "") : "";
  return {
    shown,
    title,
    wants: lineOf("HcpApproveWants"),
    reads: lineOf("HcpApproveReads"),
    until: lineOf("HcpApproveUntil"),
    unchecked: shown ? lineOf("HcpConnectNameUnverified") : "",
  };
}

/**
 * The Done screen after Approve (ConnectedView.tsx, `ConnectConnected`), read from one page source before the visit
 * leaves it: `{ shown, unchecked, words }`. #1760 draws the same unchecked line above it as above Approve, where the
 * code gave the name (HcpConnectScreen.tsx: "Where the name is shown (Approve, Done)"); "" where it is not drawn.
 */
export function doneScreenOf(xml) {
  const els = elementsOf(xml);
  const at = els.findIndex((e) => e.id === "ConnectConnected");
  if (at < 0) return { shown: false, unchecked: "", words: [] };
  const u = els.findIndex((e) => e.id === "HcpConnectNameUnverified");
  return { shown: true, unchecked: u < 0 ? "" : plain(els[u].desc) || wordsWithin(els, u).join(" "), words: wordsWithin(els, at) };
}

/** The agent chat's messages (AgentChatMessage: content-desc "<text>, <time>[, <delivery>]") on a page. */
export const chatMessagesIn = (xml) => elementsOf(xml).filter((e) => e.id === "AgentChatMessage").map((e) => e.desc);

/** The words of `els[i]` and of every node under it, in order, each once: descriptions and texts, icon glyphs out. */
function wordsAt(els, i) {
  const out = [];
  const add = (s) => {
    const w = plain(s);
    if (w && !out.includes(w)) out.push(w);
  };
  add(els[i].desc);
  add(els[i].text);
  for (let j = i + 1; j < els.length && els[j].depth > els[i].depth; j++) {
    add(els[j].desc);
    add(els[j].text);
  }
  return out;
}

/** Whether node `a` is drawn inside node `b` (each side within b's), when both have bounds. */
const drawnInside = (a, b) =>
  [a.left, a.top, a.right, a.bottom, b.left, b.top, b.right, b.bottom].every((n) => n !== null && n !== undefined) &&
  a.left >= b.left &&
  a.top >= b.top &&
  a.right <= b.right &&
  a.bottom <= b.bottom;

/**
 * The nodes drawn inside `els[i]`, by index: its own subtree, and the siblings after it (and their subtrees) whose bounds
 * lie inside its bounds, up to where its parent closes. On React Native 0.81's new architecture a View with a testID
 * that is not accessible keeps its native node, but its children are hoisted out of it into the dump as siblings after
 * it, drawn within its bounds: `<ViewGroup resource-id="…/AgentChatDelivery" bounds="[982,1644][1049,1691]" />` then
 * `<TextView text="Sent" bounds="[982,1644][1049,1691]" />`. A reader of real descendants alone reads "" there.
 */
export function insideOf(els, i) {
  const root = els[i];
  const out = [];
  let own = true;
  for (let j = i + 1; j < els.length && els[j].depth >= root.depth; j++) {
    if (els[j].depth === root.depth) own = false;
    if (own || drawnInside(els[j], root)) out.push(j);
  }
  return out;
}

/** The words of `els[i]` and of every node drawn inside it ({@link insideOf}), in order, each once, icon glyphs out. */
export function wordsWithin(els, i) {
  const out = [];
  const add = (s) => {
    const w = plain(s);
    if (w && !out.includes(w)) out.push(w);
  };
  for (const k of [i, ...insideOf(els, i)]) {
    add(els[k].desc);
    add(els[k].text);
  }
  return out;
}

/** The words drawn under testID `id` on a page (the first such node), or [] where it is not drawn. */
export function wordsUnder(xml, id) {
  const els = elementsOf(xml);
  const i = els.findIndex((e) => e.id === id);
  return i < 0 ? [] : wordsAt(els, i);
}

// ---------------------------------------------------------------- the UX fixes (#1756, #1758, #1759, #1760)

/**
 * The line said of a name a code gave (en.json ConnectedAgents.ReaderNameUnchecked, the reader row's words), which
 * #1760 draws above Approve (HcpConnectScreen.tsx, testID HcpConnectNameUnverified).
 */
export const READER_NAME_UNCHECKED = "Its name isn't checked. Anyone can type any name.";
/** What the base connect says of a code that is not a pairing code (ConnectedAgents.FailNotAPairingCode). */
export const NOT_A_PAIRING_CODE = "This isn't a code for connecting an agent.";
/** The name step's screens, which #1760 removes where the code gave a name: "Connect “<name>”", and "Name this site". */
export const NAME_STEP_IDS = Object.freeze(["HcpConnectLabel", "HcpConnectName"]);
/** The route the Approve screen is drawn on (navigators.ts Screens.HcpConnect): the name #1756's [Nav] lines give it. */
export const APPROVE_ROUTE = "Connect an agent (HCP)";

const quoted = (s, n = 120) => `"${String(s ?? "").slice(0, n)}"`;

/**
 * ux-no-name-step (#1760): after Yes on a school's "send you a request?", no name step showed before the number.
 * `visits`: each `{ school, reachedYes, nameStep, numberAsked }`, where `nameStep` is the first screen the visit saw
 * after Yes (a name step's, the number's, a result, a failure; null when none showed in its wait) and `numberAsked`
 * whether the number step then showed. An older build's name step is answered by the visit (Continue, or the name
 * typed), so the number still comes: the name step itself fails the row. A visit that never reached Yes is said, not
 * judged.
 */
export function noNameStepVerdict(visits) {
  const all = visits ?? [];
  const judged = all.filter((v) => v?.reachedYes);
  const said = (v) =>
    !v?.reachedYes
      ? "Yes not reached"
      : NAME_STEP_IDS.includes(v.nameStep)
        ? `${v.nameStep} shown after Yes (a name step)`
        : `${v.nameStep ?? "nothing in 90 s"} after Yes, the number ${v.numberAsked ? "asked" : "NOT asked"}`;
  const ok = judged.length > 0 && judged.every((v) => !NAME_STEP_IDS.includes(v.nameStep) && v.numberAsked === true);
  return { ok, detail: judged.length ? all.map((v) => `${v?.school ?? "?"}: ${said(v)}`).join(" · ") : "no visit reached Yes" };
}

/**
 * ux-approve-claim-line (#1760): each school's Approve screen (approveScreenOf, the one source read before the tap) is
 * titled with the school's name and shows the line that the name is not checked, in the reader row's words
 * ({@link READER_NAME_UNCHECKED}). `visits`: each `{ school, shown, title, unchecked }`; a school whose Approve screen
 * never showed is said, not judged.
 */
export function approveClaimLineVerdict(visits) {
  const all = visits ?? [];
  const judged = all.filter((v) => v?.shown);
  const named = (v) => String(v.title ?? "").includes(v.school);
  const lined = (v) => v.unchecked === READER_NAME_UNCHECKED;
  // The Done screen, where it was read (`doneShown`): the same line. Not read (undefined, or false) is said, not judged.
  const doneOk = (v) => v.doneShown !== true || v.doneUnchecked === READER_NAME_UNCHECKED;
  const done = (v) =>
    v.doneShown === undefined
      ? ""
      : !v.doneShown
        ? " · Done not read"
        : ` · Done: ${v.doneUnchecked === READER_NAME_UNCHECKED ? "the unchecked line shown" : v.doneUnchecked ? `line ${quoted(v.doneUnchecked)}` : "NO unchecked line"}`;
  const said = (v) =>
    !v?.shown
      ? "no Approve screen"
      : `${named(v) ? "titled with its name" : `title ${quoted(v.title)}`} · ${lined(v) ? "the unchecked line shown" : v.unchecked ? `line ${quoted(v.unchecked)}` : "NO unchecked line"}${done(v)}`;
  return {
    ok: judged.length > 0 && judged.every((v) => named(v) && lined(v) && doneOk(v)),
    detail: judged.length ? all.map((v) => `${v?.school ?? "?"}: ${said(v)}`).join(" · ") : "no Approve screen read",
  };
}

/**
 * ux-scanner-routes-ask (#1760): Riverside's code, pasted in AI agents' own scanner ("Connect an agent"), opens the
 * screen the main scanner opens for it ("Which VTA?": VtaAsk, or its result on the same screen), not the base path's
 * "This isn't a code for connecting an agent". `scan`: `{ at, words, error, fellBack, homeAt }`: the screen that paste
 * reached, the words drawn there when it was not VtaAsk, and, when the visit went on from the home scanner instead,
 * what that showed. `lincolnAt`: what Lincoln's home paste showed, the control.
 */
export function scannerRoutesAskVerdict(scan, lincolnAt) {
  const control = ` · Lincoln from the home scanner: ${lincolnAt ?? "not run"}`;
  if (!scan) return { ok: false, detail: `not run: the site gave no code to paste${control}` };
  const ok = scan.at === "VtaAsk" || scan.at === "VtaAskResult";
  const words = (scan.words ?? []).join(" | ");
  const refused = words.includes(NOT_A_PAIRING_CODE);
  const reached = scan.error ? `the paste failed: ${scan.error}` : `AI agents' scanner → ${scan.at ?? "nothing in 60 s"}`;
  return {
    ok,
    detail: `${reached}${ok ? "" : `${refused ? " (the base path's \"not a code for connecting an agent\")" : ""}${words ? ` ${quoted(words, 160)}` : ""}`}${scan.fellBack ? ` · the visit went on from the home scanner: ${scan.homeAt ?? "nothing"}` : ""}${control}`,
  };
}

/**
 * Where the agent's reply and the suggestion card are drawn in the agent chat, from one page source: the
 * AgentChatMessage whose words start with `reply` (the lowest, if several) and the AgentChatSuggestion card (the one
 * holding `suggestion`, else the first), each `{ top, bottom }`, or null where it is not on the page. By place on the
 * screen, never by the source's order: GiftedChat's list is inverted, so the source lists the newest first.
 */
export function suggestionOrderOf(xml, reply, suggestion) {
  const els = elementsOf(xml);
  const replies = els.filter((e) => e.id === "AgentChatMessage" && e.desc.startsWith(reply)).sort((a, b) => (b.top ?? 0) - (a.top ?? 0));
  const cards = els.map((e, i) => ({ e, i })).filter(({ e }) => e.id === "AgentChatSuggestion");
  const card = (suggestion && cards.find(({ i }) => wordsWithin(els, i).some((w) => w.includes(suggestion)))) || cards[0];
  const at = (e) => (e ? { top: e.top, bottom: e.bottom } : null);
  return { reply: at(replies[0]), card: at(card?.e) };
}

/** ux-suggestion-after-reply (#1758): the suggestion card is drawn below the agent's reply it came with. */
export function suggestionAfterReplyVerdict(order) {
  const { reply, card } = order ?? {};
  if (!reply || !card) return { ok: false, detail: [reply ? null : "the reply is not on the page", card ? null : "the suggestion card is not on the page"].filter(Boolean).join(" · ") };
  if (reply.top === null || card.top === null) return { ok: false, detail: "the page source gives no bounds" };
  const ok = card.top > reply.top;
  return { ok, detail: `the reply at y ${reply.top}–${reply.bottom}, the card at y ${card.top}–${card.bottom}: the card ${ok ? "below" : "ABOVE"} the reply` };
}

/**
 * Requests' rows on a page (VtaRequests.tsx), each `{ id, words }`: a memory-access request's card, waiting or decided
 * (#1759: `MemoryAccessRequest_<handle>`, `MemoryAccessRequestDone_<handle>`), or an older build's card for any
 * request (RequestCard: `AgentApprovalCard_<handle>`). The words are every description and text drawn inside it
 * (wordsWithin, hoisted siblings too): #1759's decided card is one accessible View whose description says it all
 * ("<name>, Website, …, Approved").
 */
export function requestRowsOf(xml) {
  const els = elementsOf(xml);
  // The "Earlier" section (RequestsEarlier: its heading, then the decided cards), and what is drawn inside it. A card is
  // under it when the section's subtree holds it OR its bounds lie inside the section's: the tree walk alone stops at the
  // first shallower node, which can sit between two cards (run 1207-1332 left Lincoln, the second card, outside).
  const sections = els.map((e, i) => (e.id === "RequestsEarlier" ? i : -1)).filter((i) => i >= 0);
  const sectionOf = (i) => sections.find((s) => insideOf(els, s).includes(i) || drawnInside(els[i], els[s]));
  const headed = (s) => wordsWithin(els, s).includes("Earlier");
  const out = [];
  els.forEach((e, i) => {
    if (!/^(MemoryAccessRequest_|MemoryAccessRequestDone_|AgentApprovalCard_)/.test(e.id)) return;
    const s = sectionOf(i);
    out.push({ id: e.id, words: wordsWithin(els, i), earlier: s !== undefined, heading: s !== undefined && headed(s) });
  });
  return out;
}

/**
 * Rows read from several sources (the screen scrolled between them), each once by id: the read with the most words,
 * under "Earlier" (and with its heading seen) when any read found it there.
 */
export function mergeRows(...lists) {
  const by = new Map();
  for (const r of lists.flat()) {
    const had = by.get(r.id);
    const best = !had || had.words.length < r.words.length ? r : had;
    const flags = "earlier" in r || (had && "earlier" in had) ? { earlier: Boolean(had?.earlier || r.earlier), heading: Boolean(had?.heading || r.heading) } : {};
    by.set(r.id, { ...best, ...flags });
  }
  return [...by.values()];
}

const REFUSED_WORD = /\b(Declined|Denied)\b/;

/**
 * ux-requests-rows (#1759): after both visits, Requests' rows for the two schools, both approved. Each approved school
 * has a row that names it (the name this phone kept for its connection, never "Agent …" and the end of a key), and no
 * such row says "Declined" (MyAgent.Denied's words) or "Denied". `schools`: each `{ name, approved }`; a school not
 * approved is not judged. Every row's words are said, as evidence.
 */
export function requestsRowsVerdict(rows, schools) {
  const all = rows ?? [];
  const judged = (schools ?? []).filter((s) => s?.approved);
  // The guide (step 4): "Requests lists both schools by name under Earlier, each marked Approved".
  const approvedWord = (r) => r.words.some((w) => /\bApproved\b/.test(w));
  const each = judged.map((s) => {
    const mine = all.filter((r) => r.words.some((w) => w.includes(s.name)));
    return { s, mine, refused: mine.filter((r) => r.words.some((w) => REFUSED_WORD.test(w))), earlier: mine.some((r) => r.earlier && r.heading), approved: mine.some(approvedWord) };
  });
  const ok = judged.length > 0 && each.every((x) => x.mine.length > 0 && x.refused.length === 0 && x.earlier && x.approved);
  const perSchool = each.map(
    (x) =>
      `${x.s.name}: ${
        x.mine.length
          ? `${x.mine.length} row(s)${x.refused.length ? `, ${x.refused.length} saying Declined/Denied` : ""}, ${x.earlier ? "under Earlier" : "NOT under Earlier"}, ${x.approved ? "marked Approved" : "NOT marked Approved"}`
          : "no row names it"
      }`,
  );
  const refusedAll = all.filter((r) => r.words.some((w) => REFUSED_WORD.test(w))).length;
  const evidence = all.map((r) => quoted(r.words.join(" | "), 140)).join(" ; ");
  return { ok, detail: `${judged.length ? perSchool.join(" · ") : "no school approved"} · ${all.length} row(s) read${refusedAll ? `, ${refusedAll} saying Declined/Denied` : ""}${evidence ? `: ${evidence}` : ""}` };
}

// ---------------------------------------------------------------- #1763: Requests names your own agent

/** Requests' words for the person's own agent's profile read (en.json Requests.OwnAgentAsksToReadProfile, #1763). */
export const ownAgentAsks = (name) => `${name} (your AI agent) asks to read your profile`;
/** What an older build, or a phone that does not know its own agent, says instead (#1763's "report it"). */
const NOT_OWN = [/\bAgent …/, /\bUnnamed reader\b/, /\bSomeone asks to read your profile\b/];

/** VtaRequests.tsx's log prefix (#1763, ownAgentReaders.ts REQUESTS_LOG_PREFIX): one line per waiting request. */
export const REQUESTS_LOG_PREFIX = "[TrustTasks:Requests]";
/**
 * The phone's #1763 lines from a logcat dump, the last `max`, each from its prefix on: whether a binding matched the
 * waiting request and how many the phone holds (no DID, key or name).
 */
export function requestsLogLines(logcat, max = 4) {
  return String(logcat ?? "")
    .split("\n")
    .filter((l) => l.includes(REQUESTS_LOG_PREFIX))
    .slice(-max)
    .map((l) => l.slice(l.indexOf(REQUESTS_LOG_PREFIX)).trim().slice(0, 200));
}

/**
 * Your profile has drawn its notes (profile-notes-once): no YourProfileNotesLoading on screen and at least `expected`
 * Delete labels. Run 1207-2117 read the labels 2 s after opening the screen and found none, while the page source kept
 * at the failure, moments later, held both notes once each: the read came before the list, so it is waited for.
 */
export function profileNotesDrawn(labels, loading, expected) {
  return !loading && (labels ?? []).length >= expected;
}

/**
 * A site visit that needs the HCP capture: its `hcp-connect.exit.json` (session.mjs) says the agent's tool stopped
 * before any grant (failureFrom's "stopped"), as Riverside's did in run 1207-2117 while Lincoln's was still connected.
 */
export function visitStopped(exit) {
  return Boolean(exit && !exit.granted && exit.failure?.code === "stopped");
}

/** Lines that look like key material: never kept in a capture (`hcp status` should print none; this checks). */
const KEY_LINE = /(-----BEGIN|private[_ -]?key|secret|seed|mnemonic|"d"\s*:)/i;

/**
 * `text` with every line that looks like key material replaced by a marker, and how many were: a line naming a private
 * key, secret, seed or mnemonic, a JWK's "d", or a PEM block. A key alone on a line, with no label, is not caught: this
 * checks output that should hold none; it is not a scrubber.
 */
export function withoutKeyLines(text) {
  let withheld = 0;
  const out = String(text ?? "")
    .split("\n")
    .map((l) => (KEY_LINE.test(l) ? (withheld++, "[line withheld: it looks like key material]") : l))
    .join("\n");
  return { text: out, withheld };
}

/**
 * ux-requests-own-agent's `skip`, from what the stand-in's context_query got (fake-claude.mjs `profileTurn`'s log
 * lines, read by {@link turnLogOf}): a reason when no request can have reached the phone, else undefined (the row
 * judges Requests). Only `approval-needed` and `waiting` put a request at the VTA for the phone to list.
 */
export function ownAgentRequestSkip(turn) {
  const status = turn?.contextStatus ?? null;
  const text = turn?.contextText ?? "";
  if (status === "approval-needed" || status === "waiting") return undefined;
  if (status === null) return null;
  if (status === "not-offered") return "not run: the plugin offers no context_query (a build without the hcp feature), so Tutor cannot ask for the profile";
  if (/no HCP Context Client/i.test(text))
    return `not run: context_query answered "${text}": this turn's memory server has no HCP side (fork.14's daemon serves MemoryMcp::new without with_hcp; only serve connects one), so no request reached the phone`;
  return `not run: context_query answered ${status}${text ? ` "${text.slice(0, 200)}"` : ""}, so no request reached the phone`;
}

/**
 * ux-requests-own-agent (#1763): Requests lists Tutor's waiting profile read as "<name> (your AI agent) asks to read
 * your profile", and no waiting row says "Agent …", "Unnamed reader" or "Someone asks to read your profile" (each a
 * phone that did not know its own agent). `rows`: {@link requestRowsOf}'s, merged; only the waiting ones are judged
 * (`MemoryAccessRequest_`, or an older build's `AgentApprovalCard_`). `approve`: the Approve screen the decline went
 * through (approveScreenOf), whose title must not say "Unnamed reader" either; `declined`: whether Decline was tapped
 * and the screen left.
 */
export function ownAgentRequestVerdict(rows, name, { approve = null, declined = null } = {}) {
  const waiting = (rows ?? []).filter((r) => /^(MemoryAccessRequest_|AgentApprovalCard_)/.test(r.id));
  const own = ownAgentAsks(name);
  const mine = waiting.filter((r) => r.words.some((w) => w.includes(own)));
  const wrong = waiting.filter((r) => r.words.some((w) => NOT_OWN.some((re) => re.test(w))));
  const approveWrong = /\bUnnamed reader\b/.test(approve?.title ?? "");
  const words = waiting.map((r) => quoted(r.words.join(" | "), 160)).join(" ; ");
  return {
    ok: mine.length > 0 && wrong.length === 0 && !approveWrong,
    detail: `${mine.length ? `"${own}" shown` : `NO row says "${own}"`}${wrong.length ? ` · ${wrong.length} waiting row(s) with "Agent …", "Unnamed reader" or "Someone asks"` : ""} · ${waiting.length} waiting row(s)${words ? `: ${words}` : ""}${approve ? ` · Approve ${approve.shown ? quoted(approve.title) : "not shown"}${approveWrong ? " (Unnamed reader)" : ""}` : ""}${declined === null ? "" : ` · ${declined ? "declined" : "NOT declined"}`}`,
  };
}

// ---------------------------------------------------------------- CH2: the notes, as the guide adds them

/**
 * An agent chat suggestion card, found by its text (`AgentChatSuggestionText` equal to `text`), from one page source:
 * `{ shown, text, outcome, addable, top, bottom }`. `outcome` is its AgentChatSuggestionOutcome's words ("Added. …")
 * where drawn, `addable` whether its Add is there. Each card's own nodes only (insideOf), not an earlier card's.
 */
export function suggestionCardOf(xml, text) {
  return suggestionCardsOf(xml, text)[0] ?? { shown: false, text: null, outcome: null, addable: false, top: null, bottom: null };
}

/**
 * How many suggestion cards holding `text` on a page still wait for Add or Don't add (no outcome yet). A new card is
 * counted by these, not by every card with the text: the screen shows only part of the chat, and when the new card
 * comes, an earlier card with the same text, already added, can scroll off (run 1207-1332, chat-channel-suggestion).
 */
export const openSuggestionCards = (xml, text) => suggestionCardsOf(xml, text).filter((c) => c.addable && !c.outcome).length;

/** Every suggestion card holding `text` on a page ({@link suggestionCardOf}'s shape), in the source's order. */
export function suggestionCardsOf(xml, text) {
  const els = elementsOf(xml);
  const out = [];
  for (let i = 0; i < els.length; i++) {
    if (els[i].id !== "AgentChatSuggestion") continue;
    const inside = insideOf(els, i).map((k) => els[k]);
    const t = inside.find((e) => e.id === "AgentChatSuggestionText");
    if (plain(t?.text || t?.desc) !== text) continue;
    const o = inside.find((e) => e.id === "AgentChatSuggestionOutcome");
    out.push({ shown: true, text, outcome: o ? plain(o.text || o.desc) || null : null, addable: inside.some((e) => e.id === "AgentChatSuggestionAdd"), top: els[i].top, bottom: els[i].bottom });
  }
  return out;
}

/**
 * profile-note-direct, a fallback: which of the run's notes to add by hand. Only a note whose suggestion never arrived
 * (its chat-suggestion row not PASS), as the guide adds profile data only through Tutor; a suggestion that came but
 * was not added stays missing, so the forms show it. `{ add, skip }`: `skip` the reason when there is nothing to add.
 */
export function directNotesPlan(notes, suggested) {
  const add = notes.filter((_, i) => !suggested[i]);
  return { add, skip: add.length ? undefined : "not needed: every note came as Tutor's suggestion (the guide adds profile data only through Tutor)" };
}

/**
 * The form rows' `skip` (lincoln-form-filled, riverside-form-filled): a reason when a note the forms read is on
 * neither path, the chat's Add (`added[i]`) nor the fallback's (`byHand[i]`); else undefined.
 */
export function formNotesSkip(notes, added, byHand) {
  const missing = notes.filter((_, i) => !added[i] && !byHand[i]);
  return missing.length ? `the profile lacks ${missing.length} of the run's ${notes.length} notes (neither added from Tutor's card nor by the fallback): ${missing.map((n) => quoted(n, 60)).join(", ")}` : undefined;
}

/**
 * profile-notes-once (the guide's step c2 check): Your profile lists each note Tutor suggested exactly once, and no
 * other note. `labels`: each note's Delete label on Your profile ("<Delete>, <note text>").
 */
export function profileNotesOnceVerdict(labels, notes) {
  const all = labels ?? [];
  const counts = notes.map((n) => all.filter((l) => l.includes(n)).length);
  const others = all.filter((l) => !notes.some((n) => l.includes(n)));
  const ok = counts.every((c) => c === 1) && others.length === 0;
  return {
    ok,
    detail: `${notes.map((n, i) => `${quoted(n, 40)} ×${counts[i]}`).join(" · ")} · ${others.length ? `${others.length} other note(s): ${others.map((l) => quoted(l, 80)).join(", ")}` : "no other note"}`,
  };
}

// ---------------------------------------------------------------- the teacher's own post

/**
 * teacher-post-is-hers (the guide's step 5.2: "On the teacher's own phone, her post shows as hers"): the post is taken
 * as hers when no author label is drawn on it (RoomPostAuthor shows only on a post not taken as "mine"). `ids`: what
 * the driver's ownPostIdentities read: `{ actingAs, author, cmp }`, or `{ error }`.
 */
export function ownPostVerdict(ids) {
  if (!ids) return { ok: false, detail: "not read" };
  if (ids.error) return { ok: false, detail: `not read: ${ids.error}` };
  const ok = ids.author === null;
  return { ok, detail: ok ? "her post has no author label: shown as hers" : `her post shows an author label (not taken as hers): ${ids.cmp}` };
}

// ---------------------------------------------------------------- pair --force (the guide's step p1)

/** Off unless CLASSROOM_PAIR_FORCE=1: the second pairing writes to the student lab runner (its old entry removed). */
export const PAIR_FORCE_OFF =
  "not run: CLASSROOM_PAIR_FORCE is not 1 (a second pairing with --force writes to the student lab runner: it removes the first Tutor's entry and adds another)";
export const pairForceOn = (env = process.env) => env.CLASSROOM_PAIR_FORCE === "1";
/** The plugin's words when a finished pairing holds the slot (fork.14 src/connect/pair.rs `claim_slot`). */
export const ALREADY_PAIRED = "already has a finished pairing";

/**
 * pair-plain-refused: a plain `pair` into the home that holds a finished pairing stops, with the plugin's words and a
 * non-zero exit, before any link. `run`: `{ code, text, timedOut }`.
 */
export function plainPairRefusedVerdict(run) {
  const text = String(run?.text ?? "");
  const said = text.includes(ALREADY_PAIRED);
  const link = /https:\/\/link\.trustoverip\.org\//.test(text);
  const line = text.split("\n").find((l) => l.includes(ALREADY_PAIRED)) ?? text.trim().split("\n").pop() ?? "";
  return {
    ok: said && !link && !run?.timedOut && run?.code !== 0 && run?.code !== null && run?.code !== undefined,
    detail: `exit ${run?.timedOut ? "none (stopped after the wait)" : run?.code} · ${said ? `"${ALREADY_PAIRED}"` : `NOT "${ALREADY_PAIRED}"`}${link ? " · a link was printed" : ""} · ${quoted(line.trim(), 200)}`,
  };
}

/**
 * pair-force-ok: `pair --force` (run-agent-connect-pair.mjs with PAIR_FORCE=1) paired, approved with the fingerprint,
 * with a new agent key (`before`: the first pairing's agent DID).
 */
export function pairForceVerdict(r, before) {
  const fresh = Boolean(r?.agentDid) && r.agentDid !== before;
  return {
    ok: r?.outcome === "paired" && r?.force === true && (r?.fingerprintTouches ?? 0) > 0 && fresh,
    detail: `outcome ${r?.outcome ?? "none"} · --force ${r?.force ? "given" : "NOT given"} · fingerprint ${r?.fingerprintTouches ?? 0} · agent …${String(r?.agentDid ?? "").slice(-12)} ${fresh ? "(a new key)" : `(NOT new: first …${String(before ?? "").slice(-12)})`}${r?.error ? ` · ${r.error}` : ""}`,
  };
}

// ---------------------------------------------------------------- the room session (CLASSROOM_ROOM_SESSION=1)

/** Off unless CLASSROOM_ROOM_SESSION=1, until a live run proves the room session's stand-in on the lab. */
export const ROOM_SESSION_OFF = "not run: CLASSROOM_ROOM_SESSION is not 1 (serve answers the mentions with headless turns)";
export const roomSessionOn = (env = process.env) => env.CLASSROOM_ROOM_SESSION === "1";

// ---------------------------------------------------------------- the build under test

/** The oldest update the guide runs on (its "Know before you start": update 283.64 or later). */
export const MIN_UPDATE = "283.64";

/**
 * Settings' version line (Settings.tsx, testID Version): "Version <v> Build (<n>)[ · Update <release>]", the update
 * the one installed over the build (app/src/ota/otaStatus.ts updateRelease, "283.4"). `{ version, build, update }`,
 * each null where the line does not say it.
 */
export function versionOf(label) {
  const t = String(label ?? "");
  return {
    version: /\bVersion\s+(\S+)/.exec(t)?.[1] ?? null,
    build: /\bBuild\s*\((\d+)\)/.exec(t)?.[1] ?? null,
    update: /\bUpdate\s+(\d+\.\d+)\b/.exec(t)?.[1] ?? null,
  };
}

const releaseParts = (r) => String(r).split(".").map(Number);
/** Whether release `a` ("283.4") is older than `b` ("283.64"), part by part as numbers. */
export const olderRelease = (a, b) => {
  const [a1, a2 = 0] = releaseParts(a);
  const [b1, b2 = 0] = releaseParts(b);
  return a1 < b1 || (a1 === b1 && a2 < b2);
};

/**
 * The version a Test build reports: test-builds.yml sets no VERSION_NAME, so app/android/app/build.gradle's default
 * versionName stands, and its build number counts CI builds, not store builds (run 1207-1332: "Version 0.1.0 Build (4)").
 */
export const TEST_BUILD_VERSION = "0.1.0";

/**
 * build-version: each phone's version line, recorded; FAIL only where it is older than {@link MIN_UPDATE}. With an
 * update, the update is compared; without one, the build: below 283 is older, above it newer, and 283 itself with no
 * update is not judged (a Test build's bundle is its source at build time, not 283's store bundle). A Test build
 * ({@link TEST_BUILD_VERSION}) with no update is not judged either; when no phone's line could be judged and at least
 * one is a Test build, the row SKIPs with the lines recorded. `phones`: each `{ role, label }` (label null where it was
 * not read).
 */
export function buildVersionVerdict(phones, min = MIN_UPDATE) {
  const all = phones ?? [];
  const minBuild = releaseParts(min)[0];
  const judge = (p) => {
    if (!p.label) return { older: null, said: `${p.role}: version line not read${p.error ? ` (${p.error})` : ""}` };
    const v = versionOf(p.label);
    if (v.update) return { older: olderRelease(v.update, min), said: `${p.role}: ${quoted(p.label)} · update ${v.update} ${olderRelease(v.update, min) ? `OLDER than ${min}` : `≥ ${min}`}` };
    if (v.version === TEST_BUILD_VERSION) return { older: null, test: true, said: `${p.role}: ${quoted(p.label)} · a Test build (its build number counts CI builds): not judged` };
    const b = Number(v.build);
    if (!Number.isFinite(b) || v.build === null) return { older: null, said: `${p.role}: ${quoted(p.label)} · no build number read` };
    if (b < minBuild) return { older: true, said: `${p.role}: ${quoted(p.label)} · build ${b}, no update: OLDER than ${min}` };
    return { older: false, said: `${p.role}: ${quoted(p.label)} · build ${b}, no update${b === minBuild ? ` (not judged against ${min}: the build's own bundle)` : ""}` };
  };
  const each = all.map(judge);
  const read = each.filter((x) => x.older !== null);
  const detail = each.length ? each.map((x) => x.said).join(" · ") : "no phone read";
  if (!read.length && each.some((x) => x.test)) return { skip: `not judged: a Test build, not a store build or update · ${detail}` };
  return { ok: read.length > 0 && read.every((x) => !x.older), detail };
}

// ---------------------------------------------------------------- What it saw: every read opened

/** A read row's line on "What <name> saw" (hcp/whatItSaw/copy.ts: "Read your {{category}} to {{purpose}}, {{time}}"). */
export const isReadRow = (title) => /^Read your /.test(String(title ?? ""));

/**
 * "What <name> saw" read from one page source (HcpWhatItSawView.tsx): its rows on the page, in order, each `{ title,
 * expandable }` (a read that names notes is a button, HcpWhatItSawRow clickable; any other row a plain accessible
 * View), and the open read's notes (`open`, null when none is open): `{ row, texts, deleted, failed, loading, more }`,
 * where `row` is the index in `rows` of the read they open under (their sibling just above), or null when that row is
 * scrolled off; `texts` each HcpWhatItSawNote's words (its description, else its texts); `loading` the spinners still
 * there; `more` whether "Show all" is offered. The view opens notes only under a row tapped open.
 */
export function whatItSawOf(xml) {
  const els = elementsOf(xml);
  const rowAt = [];
  const rows = [];
  els.forEach((e, i) => {
    if (e.id !== "HcpWhatItSawRow") return;
    rowAt.push(i);
    rows.push({ title: plain(e.desc) || wordsAt(els, i).join(" "), expandable: e.clickable });
  });
  const j = els.findIndex((e) => e.id === "HcpWhatItSawNotes");
  if (j < 0) return { rows, open: null };
  let row = null;
  for (let k = j - 1; k >= 0; k--) {
    if (els[k].depth < els[j].depth) break;
    if (els[k].depth > els[j].depth) continue;
    row = els[k].id === "HcpWhatItSawRow" ? rowAt.indexOf(k) : null;
    break;
  }
  const open = { row, texts: [], deleted: 0, failed: 0, loading: 0, more: false };
  // Everything drawn inside the notes (insideOf): on RN 0.81's new architecture the notes' View is not accessible, so its
  // notes and spinners are hoisted out of it into siblings drawn within its bounds.
  for (const k of insideOf(els, j)) {
    const e = els[k];
    if (e.id === "HcpWhatItSawNote") {
      const words = plain(e.desc) || wordsWithin(els, k).join(" ");
      if (words) open.texts.push(words);
    } else if (e.id === "HcpWhatItSawNoteDeleted") open.deleted++;
    else if (e.id === "HcpWhatItSawNoteFailed") open.failed++;
    else if (e.id === "HcpWhatItSawShowAll") open.more = true;
    else if (/ProgressBar$/.test(e.cls)) open.loading++;
  }
  return { rows, open };
}

/**
 * what-it-read-rows: on each school's "What it saw", every read row opened to at least one note's text. `schools`: each
 * `{ school, rows, error }`, `rows` each read row as the leg opened it: `{ title, expandable, texts, deleted, failed,
 * loading, more }`. A school with no read row, or whose screen could not be read, fails it.
 */
export function whatItReadVerdict(schools) {
  const all = schools ?? [];
  const bad = (r) => !r.texts?.length;
  const why = (r) =>
    !r.expandable
      ? "does not open"
      : `no note text${[r.deleted ? `${r.deleted} deleted` : "", r.failed ? `${r.failed} failed` : "", r.loading ? `${r.loading} still loading` : ""].filter(Boolean).map((x) => ` (${x})`).join("")}`;
  const said = (s) =>
    s.error
      ? `${s.school}: not read (${s.error})`
      : !s.rows?.length
        ? `${s.school}: no read row`
        : `${s.school}: ${s.rows.length} read row(s), ${s.rows.filter((r) => !bad(r)).length} with notes${s.rows.filter(bad).map((r) => ` · ${quoted(r.title, 160)} ${why(r)}`).join("")}`;
  const ok = all.length > 0 && all.every((s) => !s.error && s.rows?.length > 0 && !s.rows.some(bad));
  return { ok, detail: all.length ? all.map(said).join(" · ") : "no school's What it saw read" };
}

/** The WHAT_IT_READ log lines: one per read row, its title and every note text it opened to (or why none). */
export const whatItReadLines = (schools) =>
  (schools ?? []).flatMap((s) =>
    s.error || !s.rows?.length
      ? [`WHAT_IT_READ ${s.school} · ${s.error ? `not read: ${s.error}` : "no read row"}`]
      : s.rows.map(
          (r) =>
            `WHAT_IT_READ ${s.school} · ${quoted(r.title, 200)} · ${r.texts?.length ?? 0} note(s)${r.texts?.length ? `: ${r.texts.map((t) => quoted(t, 200)).join(" | ")}` : ""}${r.more ? " · Show all offered" : ""}`,
        ),
  );

/**
 * The screen labels of #1756's [Nav] lines (navLog.ts: `[Nav] <Stack> › <Screen>`) in a logcat dump, in order. With
 * `since` (seconds on the phone's clock), a line `logcat -v epoch` stamped earlier is left out: an earlier run's.
 */
export function navLinesOf(text, since = null) {
  const out = [];
  for (const l of String(text ?? "").split("\n")) {
    const label = /\[Nav\] (.+?)\s*$/.exec(l)?.[1];
    if (!label) continue;
    const at = Number(/^\s*(\d+\.\d+)\s/.exec(l)?.[1] ?? NaN);
    if (since !== null && Number.isFinite(at) && at < since) continue;
    out.push(label);
  }
  return out;
}

/**
 * nav-log (#1756): the student phone logged the screens it showed, the Approve screen's route among them. `labels`:
 * {@link navLinesOf}'s. Route names only, as the app writes them: the detail says how many lines and which screens.
 */
export function navLogVerdict(labels, route = APPROVE_ROUTE) {
  const lines = labels ?? [];
  const screens = [...new Set(lines)];
  const isRoute = (s) => s === route || s.endsWith(` › ${route}`);
  const has = screens.some(isRoute);
  if (!lines.length) return { ok: false, detail: "no [Nav] line in logcat (a build without the screen log, #1756)", screens };
  return { ok: has, detail: `${lines.length} [Nav] line(s) · ${screens.length} screen(s): ${screens.join(" | ").slice(0, 600)} · the Approve screen's route "${route}" ${has ? "logged" : "NOT logged"}`, screens };
}

// ---------------------------------------------------------------- the Management Client card (MC, PR #1749)

/** Off unless CLASSROOM_MC_CARD=1: a build without PR #1749 has no card, and its MC rows SKIP with this. */
export const MC_OFF = "not run: CLASSROOM_MC_CARD is not 1 (the Management Client card is PR #1749's; a build without it is unaffected)";
export const mcOn = (env = process.env) => env.CLASSROOM_MC_CARD === "1";

/**
 * The card's words, as PR #1749 writes them (packages/core en.json, ConnectedAgents.MgmtClient*). `config` and `other`
 * are the start of their lines.
 */
export const MC_WORDS = Object.freeze({
  title: "Phones that answer for you",
  thisPhone: "This phone",
  main: "Main",
  none: "No phone answers for you yet.",
  config: "Your agent's setup already names who answers for you",
  other: "Who answers for you is already set",
  unreachable: "Couldn't reach your agent. Try again.",
});

/** The changes the card offers (each a `set`): none of them may show on a phone that is not on the list. */
const MC_CHANGES = /^MgmtClient(NamePhone|Add|MakeMain-.+|Remove-.+|CancelRemoval-.+)$/;

/**
 * The Management Client card read from one page source (ManagementClientCard.tsx): `{ shown, state, line, keys, myDid,
 * mainDid, pending, actions, words }`. Each key row is `MgmtClientKey-<did>` and reads "This phone" for the phone's own
 * DID (the VTA session's managerDid), else the DID shortened; " · Main" follows the primary only where there are
 * several, so a sole key is the main one. `state`, from what is drawn, is one of the PR's `McEnsure` kinds as the card
 * shows them:
 *   absent     nothing drawn (`notServed`: the VTA does not list the two tasks; or the ask has not answered yet)
 *   config     the config line ("Your agent's setup already names…"): the VTA's `[hcp] management_client` is set
 *   none       "No phone answers for you yet." with "Make this phone answer for you"
 *   setFailed  "Make this phone answer for you" under a refusal's line
 *   other      "Who answers for you is already set…": keys are named, this phone is not one
 *   getFailed  "Couldn't reach your agent." with Try again
 *   main       this phone is listed and is the main one
 *   listed     this phone is listed, another is main ("Make main" on this phone's row)
 */
export function mcCardOf(xml) {
  const els = elementsOf(xml);
  const shown = els.some((e) => e.id === "MgmtClientCard");
  const ids = new Set(els.map((e) => e.id));
  const textOf = (e) => plain(e.text || e.desc);
  const keys = els
    .filter((e) => e.id.startsWith("MgmtClientKey-"))
    .map((e) => {
      const text = textOf(e);
      return { did: e.id.slice("MgmtClientKey-".length), text, mine: text.startsWith(MC_WORDS.thisPhone), marked: text.endsWith(` · ${MC_WORDS.main}`) };
    });
  const lineEl = els.find((e) => e.id === "MgmtClientLine");
  const line = lineEl ? textOf(lineEl) : "";
  const me = keys.find((k) => k.mine);
  const main = keys.length === 1 ? keys[0] : keys.find((k) => k.marked);
  const pending = els.filter((e) => e.id.startsWith("MgmtClientRemoving-")).map((e) => ({ did: e.id.slice("MgmtClientRemoving-".length), text: textOf(e) }));
  const actions = [...ids].filter((id) => /^MgmtClient(NamePhone|Add|TryAgain|MakeMain-.+|Remove-.+|CancelRemoval-.+)$/.test(id)).sort();
  const card = subtrees(xml, (id) => id === "MgmtClientCard")[0];
  // The card's own texts where the source nests them under it, else every MgmtClient* element's.
  const words = (card?.texts.length ? card.texts : els.filter((e) => e.id.startsWith("MgmtClient")).map(textOf)).map(plain).filter(Boolean);
  let state;
  if (!shown) state = "absent";
  else if (line.startsWith(MC_WORDS.config)) state = "config";
  else if (ids.has("MgmtClientTryAgain") || (line === MC_WORDS.unreachable && !keys.length)) state = "getFailed";
  else if (line.startsWith(MC_WORDS.other)) state = "other";
  else if (ids.has("MgmtClientNamePhone")) state = line === MC_WORDS.none ? "none" : "setFailed";
  else if (me) state = main && main.did === me.did ? "main" : "listed";
  else state = keys.length ? "other" : "unknown";
  return { shown, state, line, keys, myDid: me?.did ?? null, mainDid: main?.did ?? null, pending, actions, words };
}

/**
 * The source of the list, in PR #1749's words (`McSource`: config, store, soleAdmin, none), as far as the card shows
 * it. The card draws no source word: "config" is its config line; "none" its "No phone answers for you yet."; a list
 * holding this phone with changes offered (Add a phone, Remove) is "store", because the card offers changes only where
 * the source is not config (`changeable`), and a list the phone's own `set` made is stored (`readManagementClientSet`
 * takes only `source: "store"`). A VTA's sole-admin answer (`soleAdmin`) is drawn the same way, so the row's detail
 * says what it was read from.
 */
export function mcSourceOf(card) {
  if (!card?.shown) return null;
  if (card.state === "config") return "config";
  if (card.state === "none" || card.state === "setFailed") return "none";
  const changes = card.actions.some((a) => a === "MgmtClientAdd" || a === `MgmtClientRemove-${card.myDid}`);
  if ((card.state === "main" || card.state === "listed") && changes) return "store";
  return null;
}

const tail = (did) => (did ? `…${String(did).slice(-12)}` : "-");
const cardWords = (card) => `"${(card?.words ?? []).join(" | ").slice(0, 240)}"`;

/** mc-card-shown: the card is drawn on the student's Your profile. */
export const mcShownVerdict = (card) => ({ ok: Boolean(card?.shown), detail: card?.shown ? `state ${card.state} · ${cardWords(card)}` : "no card on Your profile (the VTA does not serve the Management Client tasks, or the build has no #1749)" });

/** mc-none-before: the first read and a re-read (out and back in) both show nobody named, before any tap. */
export function mcNoneBeforeVerdict(first, again) {
  const ok = first?.state === "none" && again?.state === "none" && !first.keys.length && !again.keys.length;
  return { ok, detail: `first read ${first?.state ?? "-"} · re-read ${again?.state ?? "-"}${ok ? "" : ` · ${cardWords(again ?? first)}`}${first?.state === "main" || again?.state === "main" ? " · already set before this run (a kept runner keeps an earlier run's set)" : ""}` };
}

/**
 * What mc-set-main taps on the card it read: "Make this phone answer for you" where nobody is named (or a first set
 * failed), "Make main" on this phone's row where it is listed but not main; nothing where it is main already, and
 * nothing it may tap otherwise (config, other).
 */
export function mcSetTap(card) {
  if (card?.state === "none" || card?.state === "setFailed") return "MgmtClientNamePhone";
  if (card?.state === "listed" && card.actions.includes(`MgmtClientMakeMain-${card.myDid}`)) return `MgmtClientMakeMain-${card.myDid}`;
  return null;
}

/**
 * mc-set-main: this phone main after the tap (or already). The config line is a FAIL of its own: on 0.97+ the phone
 * sets the Management Client, and a configured one wins over it.
 */
export function mcSetVerdict(before, after, { tap = null, seconds = null, touches = 0 } = {}) {
  if (before?.state === "config" || after?.state === "config") return { ok: false, detail: `VTA still has the config line: remove it on 0.97+ · ${cardWords(after ?? before)}` };
  if (before?.state === "main") return { ok: true, detail: `already main, no tap · this phone ${tail(before.myDid)} · ${cardWords(before)}` };
  if (!tap) return { ok: false, detail: `nothing to tap: state ${before?.state ?? "-"} · ${cardWords(before)}` };
  const ok = after?.state === "main";
  return { ok, detail: `${before.state} → ${after?.state ?? "-"} · tapped ${tap.replace(/-did:.*$/, "-<this phone>")} · owner check ${touches ? `answered (${touches})` : "not asked"} · ${ok ? `main after ${seconds} s` : "not main"} · ${cardWords(after)}` };
}

/** mc-get-after: read again (out and back in), this phone is still the main one, with no removal waiting for it. */
export function mcGetAfterVerdict(card) {
  const waiting = card?.pending.some((p) => p.did === card.myDid);
  return { ok: card?.state === "main" && !waiting, detail: `state ${card?.state ?? "-"} · this phone ${tail(card?.myDid)}${waiting ? " · a removal waits for it" : ""} · ${cardWords(card)}` };
}

const kind = (did) => (did ? String(did).split(":").slice(0, 2).join(":") : "-");

/**
 * mc-did-is-acl: the DID the VTA names as main is this phone's, and it is the phone's PERMANENT access-list entry (the
 * leg's PHONE_ADMIN_DID, student-phone.json `phoneDid`), not the link screen's temporary did:key.
 */
export function mcDidVerdict(card, aclDid) {
  if (!aclDid) return { ok: false, detail: "no PHONE_ADMIN_DID: the leg's link-student row names it" };
  const ok = card?.state === "main" && card.myDid === aclDid && card.mainDid === aclDid;
  return { ok, detail: `main ${tail(card?.mainDid)} (${kind(card?.mainDid)}) · this phone ${tail(card?.myDid)} · ACL ${tail(aclDid)} (${kind(aclDid)}) · ${ok ? "the same" : "NOT the ACL entry"}` };
}

/** mc-source-phone: read again after the set, the source is the phone's own set ("store"), not config. */
export function mcSourceVerdict(card) {
  const source = mcSourceOf(card);
  return { ok: card?.state === "main" && source === "store", detail: `source ${source ?? "unknown"} (read from the card: ${card?.state === "main" ? "this phone main" : `state ${card?.state ?? "-"}`}, ${card?.line ? `line "${card.line}"` : "no config line"}, changes ${card?.actions.filter((a) => MC_CHANGES.test(a)).map((a) => a.replace(/-did:.*$/, "")).join(",") || "none"})` };
}

/** The Remove panel read from one page source: its words, and each option's id and label. */
export function mcRemovePanelOf(xml) {
  const panel = subtrees(xml, (id) => id === "MgmtClientRemovePanel")[0];
  const options = subtrees(xml, (id) => /^MgmtClientRemove(Confirm|Cancel|Lost)$/.test(id)).map((o) => ({ id: o.id, label: plain(o.texts.join(" ") || o.desc) }));
  return { shown: Boolean(panel), words: (panel?.texts ?? []).map(plain).filter(Boolean), options };
}

/** mc-remove-dialog: the panel opened with its options, was cancelled, and the card still shows this phone main, nothing waiting. */
export function mcRemoveDialogVerdict(panel, closed, after) {
  const waiting = after?.pending.some((p) => p.did === after.myDid);
  const ok = Boolean(panel?.shown) && panel.options.some((o) => o.id === "MgmtClientRemoveCancel") && closed && after?.state === "main" && !waiting;
  return { ok, detail: `panel ${panel?.shown ? `"${panel.words.join(" | ").slice(0, 200)}"` : "not opened"} · options ${panel?.options.map((o) => `${o.id.replace("MgmtClientRemove", "")} "${o.label}"`).join(", ") || "none"} · cancelled ${closed ? "and closed" : "NOT closed"} · after: ${after?.state ?? "-"}${waiting ? ", a removal waits" : ""}` };
}

/**
 * mc-teacher-control: the teacher's VTA (0.95, no Management Client tasks) draws no card, or only its config line, and
 * offers no change. `reached`: whether Your profile opened there (it is offered only where the VTA serves HCP).
 */
export function mcTeacherVerdict(card, reached) {
  const offered = (card?.actions ?? []).filter((a) => MC_CHANGES.test(a));
  const ok = (!card?.shown || card.state === "config") && offered.length === 0;
  return { ok, detail: `${reached ? "Your profile opened" : "Your profile not offered (no HCP on the teacher's VTA)"} · card ${card?.shown ? `${card.state} ${cardWords(card)}` : "not drawn"}${offered.length ? ` · offers ${offered.join(",")}` : ""}` };
}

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
  const count = last(/ memory_recall count: (\S+)$/);
  const offered = last(/ tools offered by vta-memory: ?(.*)$/);
  return {
    server: last(/ vta-memory: (.+)$/),
    context: context === "none" ? null : context,
    refusal: last(/ memory_get \S+ refused: (.+)$/),
    notRefused: lines.some((l) => / memory_get \S+ NOT refused/.test(l)),
    providers: lines.map((l) => / (provider codex · .+)$/.exec(l)?.[1]).filter(Boolean),
    suggestResult: last(/ suggest_note result: ?(.*)$/),
    recallCount: count !== null && /^\d+$/.test(count) ? Number(count) : null,
    toolsUsed: last(/ tools used: (.+)$/),
    contextStatus: last(/ context_query status: (\S+)$/),
    contextText: last(/ context_query text: (.*)$/),
    contextNumber: (() => {
      const n = last(/ context_query match number: (\S+)$/);
      return n && /^\d{4}$/.test(n) ? n : null;
    })(),
    offered: offered === null ? null : offered === "none" ? [] : offered.split(",").map((t) => t.trim()).filter(Boolean),
  };
}

// ---------------------------------------------------------------- the plugin's results, said as they came

/** suggest_note's result when the plugin did not send the card: a daemon turn without the phone connection. */
export const suggestNotSent = (result) => /could not be sent|not paired/i.test(String(result ?? ""));
/** What chat-suggestion says then, instead of "card false". */
export const SUGGEST_NOT_SENT = "the plugin did not send it (daemon turn without the phone connection; needs plugin fork #138 or later)";
/** What chat-turn-tools says of a daemon turn offered reply or inbox. */
export const PRE_138 = "a pre-#138 plugin binary";

const said200 = (s) => `"${String(s ?? "").slice(0, 200)}"`;

/**
 * chat-reply: the stand-in's reply reached the phone. `chat`: `{ reply, seconds, error }`; `log`: the stand-in's log of
 * this turn. Its detail quotes suggest_note's own result, not only that it was called.
 */
export function chatReplyVerdict(chat, log) {
  if (chat?.error) return { ok: false, detail: chat.error };
  const r = turnLogOf(log).suggestResult;
  return { ok: Boolean(chat?.reply), detail: `reply "${String(chat?.reply ?? "none").slice(0, 80)}" after ${chat?.seconds ?? "?"} s · suggest_note result: ${r === null ? "not called" : said200(r)}` };
}

/**
 * chat-suggestion: the "Add to my profile?" card shows the suggestion. When suggest_note's result says the card could
 * not be sent, that is the verdict ({@link SUGGEST_NOT_SENT}), not a card that never came.
 */
export function chatSuggestionVerdict(chat, log, want) {
  const r = turnLogOf(log).suggestResult;
  if (r !== null && suggestNotSent(r)) return { ok: false, detail: `${SUGGEST_NOT_SENT} · suggest_note result ${said200(r)}${chat?.error ? ` · ${chat.error}` : ""}` };
  if (chat?.error) return { ok: false, detail: chat.error };
  return { ok: Boolean(chat?.suggestion) && chat?.suggestionText === want, detail: `card ${chat?.suggestion} · text "${chat?.suggestionText ?? ""}"` };
}

/**
 * chat-turn-tools: the daemon turn was offered suggest_note. reply and inbox are recorded, not judged; offered in a
 * DAEMON turn they mark {@link PRE_138}.
 */
export function turnToolsVerdict(log) {
  const names = turnLogOf(log).offered;
  if (names === null) return { ok: false, detail: "no tools line in the stand-in's log" };
  const has = (t) => names.includes(t);
  const old = has("reply") || has("inbox");
  return {
    ok: has("suggest_note"),
    detail: `suggest_note ${has("suggest_note") ? "offered" : "MISSING"} · reply ${has("reply") ? "offered" : "not offered"} · inbox ${has("inbox") ? "offered" : "not offered"} · ${names.length} tool(s)${old ? ` · reply/inbox offered in a DAEMON turn: ${PRE_138}` : ""}`,
  };
}

/** What a turn's recall gave, from its log: the recall lines, whether they hold `homework`, and the words for it. */
function recallOf(log, homework) {
  const t = turnLogOf(log);
  const recall = String(log ?? "")
    .split("\n")
    .filter((l) => l.includes("memory_recall result:") || l.includes("memory_get room item"))
    .join(" ");
  const got = Boolean(recall) && recall.includes(homework);
  const at = Math.max(0, recall.indexOf("result:"));
  const words = !recall ? "not called" : got ? "returned the homework" : `did not return it${t.recallCount === 0 ? "" : `: ${recall.slice(at, at + 200)}`}`;
  return { got, said: `recall ${words}${t.recallCount === 0 ? " (recall returned 0 items)" : ""}`, used: t.toolsUsed };
}

/**
 * recall-room-private: the private chat's answer and the recall behind it both hold the homework. The stand-in's tool
 * choice is said: a real model may read the HCP profile (context_query) instead (README, "What the stand-in can't show").
 */
export function recallPrivateVerdict(reply, log, homework) {
  const r = recallOf(log, homework);
  return {
    ok: r.got && Boolean(reply?.includes(homework)),
    detail: `${r.said} · chat "${String(reply ?? "none").slice(0, 90)}" · stand-in: ${r.used ?? "memory_recall → memory_get"} (a real model may choose differently)`,
  };
}

/** codex-recalls-granted: as recall-room-private, through codex, whose turn must have its provider line. */
export function codexRecallVerdict(reply, log, homework) {
  const r = recallOf(log, homework);
  const codex = turnLogOf(log).providers.length > 0;
  return {
    ok: Boolean(reply?.includes(homework)) && r.got && codex,
    detail: `chat "${String(reply ?? "none").slice(0, 90)}" · fake codex: ${codex ? "provider codex" : "no codex turn"} · ${r.said}`,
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
  for (const s of metrics.steps ?? []) lines.push(`METRIC step ${s.name} ${s.seconds === null ? "unmeasured" : `${s.seconds.toFixed(1)}s`}`);
  for (const s of metrics.spans ?? [])
    lines.push(`METRIC span ${s.name} ${s.seconds === null ? "unmeasured" : `${s.seconds.toFixed(1)}s`} budget=${s.budget}s${s.warn ? " WARN" : ""}`);
  for (const c of metrics.chapters ?? [])
    for (const [phone, m] of Object.entries(c.phones ?? {}))
      lines.push(
        `METRIC smooth ${c.chapter} ${phone} frames=${m.gfx?.frames ?? "?"} janky=${m.gfx?.jankyPct ?? "-"}% p90=${m.gfx?.p90 ?? "-"}ms p99=${m.gfx?.p99 ?? "-"}ms loading=${m.samples?.loadingSamples ?? 0}/${m.samples?.samples ?? 0} trouble=${m.samples?.troubleSamples ?? 0}${m.samples?.troubleIds?.length ? ` (${m.samples.troubleIds.join(",")})` : ""}${m.reads !== undefined ? ` reads=${m.reads}${m.sampleMs ? ` sample=${m.sampleMs}ms` : " sample=off"}` : ""}`,
      );
  return lines;
}
