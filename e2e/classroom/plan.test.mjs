// The classroom leg's pure parts: rows and needs, the handle, page reading, spans, smoothness; the site's verdicts; the
// student runner's ACL reads. Fixtures only: no device, no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { hasEntry, isStamp, madeSince, phoneKey, readAcl } from "./acl.mjs";
import {
  ALREADY_PAIRED,
  APPROVE_ROUTE,
  approveClaimLineVerdict,
  buildVersionVerdict,
  directNotesPlan,
  doneScreenOf,
  formNotesSkip,
  MIN_UPDATE,
  olderRelease,
  ownAgentAsks,
  ownAgentRequestSkip,
  ownAgentRequestVerdict,
  ownPostVerdict,
  PAIR_FORCE_OFF,
  pairForceOn,
  pairForceVerdict,
  plainPairRefusedVerdict,
  profileNotesOnceVerdict,
  ROOM_NAMES_RELEASED,
  ROOM_NAMES_SKIP,
  roomSessionOn,
  suggestionCardOf,
  suggestionCardsOf,
  openSuggestionCards,
  requestsLogLines,
  profileNotesDrawn,
  visitStopped,
  withoutKeyLines,
  TEST_BUILD_VERSION,
  tutorNameTeacherSkip,
  versionOf,
  BACK_TO_BACK,
  base32Lower,
  budgets,
  chatMessagesIn,
  chatReplyVerdict,
  chatSuggestionVerdict,
  codexRecallVerdict,
  elementsOf,
  foldSamples,
  handleFor,
  handleInSuggestion,
  HOMEWORK,
  insideOf,
  isReadRow,
  LEG_ROWS,
  legBlock,
  legOutcomes,
  MC_OFF,
  MC_ROWS,
  MC_WORDS,
  mcCardOf,
  mcDidVerdict,
  mcGetAfterVerdict,
  mcNoneBeforeVerdict,
  mcOn,
  mcRemoveDialogVerdict,
  mcRemovePanelOf,
  mcSetTap,
  mcSetVerdict,
  mcShownVerdict,
  mcSourceOf,
  mcSourceVerdict,
  mcTeacherVerdict,
  mergeRows,
  metricLines,
  NAME_STEP_IDS,
  navLinesOf,
  navLogVerdict,
  NEEDS,
  noNameStepVerdict,
  NOT_A_PAIRING_CODE,
  plain,
  postsIn,
  postsWith,
  PRE_138,
  READER_NAME_UNCHECKED,
  readGfxinfo,
  recallPrivateVerdict,
  requestRowsOf,
  requestsRowsVerdict,
  ROOM_RECORD_MEMBERS,
  roomCreateArgs,
  ROOM_REPLY_KNOWS_HOMEWORK_SKIP,
  ROOM_REPLY_READS_ROOM,
  roomReplyKnowsHomeworkSkip,
  roomReplyKnowsHomeworkVerdict,
  ROW_NAMES,
  ROWS,
  sampleOf,
  approveScreenOf,
  scannerRoutesAskVerdict,
  spanVerdict,
  SUGGEST_NOT_SENT,
  suggestionAfterReplyVerdict,
  suggestionOrderOf,
  codexIsolated,
  turnLogOf,
  turnToolsVerdict,
  whatItReadLines,
  whatItReadVerdict,
  whatItSawOf,
  wordsUnder,
  wordsWithin,
} from "./plan.mjs";
import { formFilled, formSettled, formSources, formSubmitted, hasRead, isAsking, isEnded, isUnavailable, isWaiting, siteSummary, submitBody, waitSite } from "./site.mjs";
import { CHAT_ANSWER, ROOM_ANSWER, SUGGESTION, SUGGESTIONS } from "./fake-claude.mjs";

// The run's second note (Tutor's suggestion for the guide's second message), where the tests used the hand-typed note.
const DIRECT_NOTE = SUGGESTIONS[1];
import { formOf } from "../lab-agent-connect/hcp-site/school.mjs";

test("room-reply-knows-homework: after tutor-reply-student and needing it; SKIPped with its reason until one constant flips", () => {
  const at = (n) => ROW_NAMES.indexOf(n);
  assert.equal(at("room-reply-knows-homework"), at("tutor-reply-student") + 1);
  assert.deepEqual(NEEDS["room-reply-knows-homework"], ["tutor-reply-student"]);
  for (const [name, needs] of ROWS) assert.ok(!needs.includes("room-reply-knows-homework"), `${name} needs it: a SKIP would spread`);
  // Off now: the row SKIPs with the reason that names the open question.
  assert.equal(ROOM_REPLY_READS_ROOM, false);
  assert.equal(roomReplyKnowsHomeworkSkip(), ROOM_REPLY_KNOWS_HOMEWORK_SKIP);
  assert.equal(
    ROOM_REPLY_KNOWS_HOMEWORK_SKIP,
    "expected to fail until the plugin lets the room session read its own room's recent posts (open question to Brendan; D56)",
  );
  // Flipped: no skip, and the verdict checks the reply for "Homework:".
  assert.equal(roomReplyKnowsHomeworkSkip(true), undefined);
  const knows = roomReplyKnowsHomeworkVerdict({ texts: ["Tutor · AI agent", `Stand-in Tutor: ${HOMEWORK}`] });
  assert.equal(knows.ok, true, knows.detail);
  // CONTROL: today's neutral reply (the stand-in's ROOM_ANSWER) fails it, and so does no reply.
  const neutral = roomReplyKnowsHomeworkVerdict({ texts: ["Tutor · AI agent", ROOM_ANSWER] });
  assert.equal(neutral.ok, false);
  assert.match(neutral.detail, /does NOT hold "Homework:"/);
  assert.equal(roomReplyKnowsHomeworkVerdict(undefined).ok, false);
});

test("rows: unique names, every need an earlier row, in the demo's chapter order", () => {
  assert.equal(new Set(ROW_NAMES).size, ROW_NAMES.length);
  const seen = new Set(LEG_ROWS);
  for (const [name, needs] of ROWS) {
    for (const n of needs) assert.ok(seen.has(n), `${name} needs ${n}, which does not run before it`);
    seen.add(name);
  }
  const at = (n) => ROW_NAMES.indexOf(n);
  // CH1 < CH2 < CH3 < CH4 < CH5 < beyond < CH6, as the video runs.
  for (const [a, b] of [
    ["tutor-pair", "chat-suggestion"],
    ["chat-suggestion", "lincoln-ask"],
    ["lincoln-read", "riverside-ask"],
    ["riverside-read", "room-created"],
    ["tutor-reply-teacher", "tutor-name-teacher"],
    ["two-mentions-once", "revoke-lincoln"],
    // CH7 after the room rows and claude's own recall, before CH6's revoke.
    ["recall-room-private", "codex-daemon-up"],
    ["codex-no-owner-servers", "revoke-lincoln"],
  ])
    assert.ok(at(a) < at(b), `${a} before ${b}`);
  // The leg's rows are not in the driver's needs map (rows.js would SKIP on them as "did not run").
  for (const needs of Object.values(NEEDS)) for (const l of LEG_ROWS) assert.ok(!needs.includes(l));
});

test("CH7 rows: each needs what it compares or reads", () => {
  const codexRows = ROW_NAMES.filter((n) => n.startsWith("codex-"));
  assert.deepEqual(codexRows, ["codex-daemon-up", "codex-recalls-granted", "codex-same-memory", "codex-refused-outside-grant", "codex-no-owner-servers"]);
  // Contiguous: one chapter.
  const first = ROW_NAMES.indexOf(codexRows[0]);
  assert.deepEqual(ROW_NAMES.slice(first, first + codexRows.length), codexRows);
  assert.deepEqual(NEEDS["codex-daemon-up"], ["tutor-connected"]);
  // The homework must be in the room, as for claude's recall (recall-room-private).
  assert.deepEqual(NEEDS["codex-recalls-granted"], ["codex-daemon-up", ...NEEDS["recall-room-private"]]);
  // The comparison needs both turns.
  assert.deepEqual(NEEDS["codex-same-memory"], ["codex-recalls-granted", "recall-room-private"]);
  for (const n of ["codex-refused-outside-grant", "codex-no-owner-servers"]) assert.deepEqual(NEEDS[n], ["codex-daemon-up"]);
  // CONTROL: the student's link failing SKIPs the chapter; the teacher's alone does not SKIP the rows that need no room.
  assert.match(legBlock("codex-no-owner-servers", legOutcomes("link-student=FAIL,link-teacher=PASS")), /link-student/);
  assert.equal(legBlock("codex-refused-outside-grant", legOutcomes("link-student=PASS,link-teacher=FAIL")), null);
  assert.match(legBlock("codex-recalls-granted", legOutcomes("link-student=PASS,link-teacher=FAIL")), /link-teacher/);
});

test("turnLogOf and codexIsolated read the stand-ins' log lines", () => {
  const claudeLog = [
    "[fake-claude] 2000-01-01T00:00:00.000Z vta-memory: /bin/vam memory-bridge --config /c/config.json",
    "[fake-claude] 2000-01-01T00:00:01.000Z memory_recall result: …",
    "[fake-claude] 2000-01-01T00:00:01.000Z memory_recall context: ctx-1",
    "[fake-claude] 2000-01-01T00:00:02.000Z memory_get Medical refused: no memory called `Medical`. Ask the person …",
  ].join("\n");
  assert.deepEqual(turnLogOf(claudeLog), {
    server: "/bin/vam memory-bridge --config /c/config.json",
    context: "ctx-1",
    refusal: "no memory called `Medical`. Ask the person …",
    notRefused: false,
    providers: [],
    suggestResult: null,
    recallCount: null,
    toolsUsed: null,
    contextStatus: null,
    contextText: null,
    contextNumber: null,
    offered: null,
  });
  const line = "provider codex · exec yes · --ignore-user-config yes · sandbox read-only · prompt stdin · mcp servers in line: vta-memory";
  const codexLog = `[fake-codex] 2000-01-01T00:00:00.000Z ${line}\n[fake-codex] 2000-01-01T00:00:00.000Z memory_recall context: none\n[fake-codex] t memory_get Medical NOT refused: 12 characters returned`;
  const x = turnLogOf(codexLog);
  assert.deepEqual(x.providers, [line]);
  assert.equal(x.context, null, '"none" is no memory');
  assert.equal(x.notRefused, true);
  assert.equal(x.server, null, "the provider line's server list is not a server line");
  assert.ok(codexIsolated(line));
  // CONTROL: each missing part fails it.
  assert.equal(codexIsolated(line.replace("--ignore-user-config yes", "--ignore-user-config no")), false);
  assert.equal(codexIsolated(line.replace("sandbox read-only", "sandbox none")), false);
  assert.equal(codexIsolated(`${line},owners-own`), false);
  assert.deepEqual(turnLogOf(""), { server: null, context: null, refusal: null, notRefused: false, providers: [], suggestResult: null, recallCount: null, toolsUsed: null, contextStatus: null, contextText: null, contextNumber: null, offered: null });
  // The lines fake-claude.mjs adds: suggest_note's result, recall's count, the tools a turn used, the tools it was offered.
  const more = turnLogOf(
    [
      "[fake-claude] t tools offered by vta-memory: memory_get,memory_recall,suggest_note",
      "[fake-claude] t suggest_note result: Suggested to the person; nothing is saved until they tap Add on their phone.",
      "[fake-claude] t memory_recall count: 0",
      "[fake-claude] t tools used: memory_recall → memory_get",
    ].join("\n"),
  );
  assert.deepEqual(more.offered, ["memory_get", "memory_recall", "suggest_note"]);
  assert.equal(more.suggestResult, "Suggested to the person; nothing is saved until they tap Add on their phone.");
  assert.equal(more.recallCount, 0);
  assert.equal(more.toolsUsed, "memory_recall → memory_get");
  assert.deepEqual(turnLogOf("[fake-claude] t tools offered by vta-memory: none").offered, []);
  assert.equal(turnLogOf("[fake-claude] t memory_recall count: unknown").recallCount, null, "a count the stand-in could not read is no count");
});

test("legBlock: a failed leg row SKIPs everything that needs it, all the way down; others run", () => {
  const out = legOutcomes("link-student=PASS,link-teacher=FAIL");
  assert.deepEqual(out, { "link-student": "PASS", "link-teacher": "FAIL" });
  assert.match(legBlock("join-teacher", out), /needs "link-teacher", which was FAIL/);
  assert.match(legBlock("teacher-post", out), /link-teacher/, "through teacher-in-room → curator-teacher → room-created → join-teacher");
  assert.equal(legBlock("lincoln-ask", out), null);
  assert.equal(legBlock("tutor-pair", out), null);
  // CONTROL: a leg row that did not run at all blocks too.
  assert.match(legBlock("join-student", legOutcomes("")), /did not run/);
});

test("handleFor matches Keyring's handle.ts (slug, '-', 4 base32 of sha256(DID))", () => {
  // RFC 4648 test vectors, lower-case and unpadded.
  assert.equal(base32Lower(Buffer.from("foobar")), "mzxw6ytboi");
  assert.equal(base32Lower(Buffer.from("f")), "my");
  const did = "did:key:z6MkTutorTutorTutorTutorTutorTutorTutorTutorTutor";
  const digest = base32Lower(createHash("sha256").update(did).digest());
  assert.equal(handleFor("Tutor", did), `tutor-${digest.slice(0, 4)}`);
  assert.equal(handleFor("My Study Buddy!", did, 6), `my-study-buddy-${digest.slice(0, 6)}`);
  assert.equal(handleFor("!!!", did).split("-")[0], "agent");
  assert.equal(handleInSuggestion("Tutor, AI agent, @tutor-ab12", "Tutor"), "tutor-ab12");
  assert.equal(handleInSuggestion("Ms Rivera", "Tutor"), null, "a person's row has no handle");
  assert.equal(handleInSuggestion("Tutor 2, AI agent, @tutor-2-ab12", "Tutor"), null, "another agent's row");
});

// A page source in UiAutomator2's shape: a post by the agent on the owner's phone, one by a member, and the composer.
const P = "com.ariesbifold:id/";
const PAGE = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <android.widget.FrameLayout class="android.widget.FrameLayout" resource-id="" text="" content-desc="">
    <android.view.ViewGroup class="android.view.ViewGroup" resource-id="${P}RoomPost_a1b2c3d4e5" text="" content-desc="">
      <android.widget.TextView class="android.widget.TextView" resource-id="" text="Ms Rivera" content-desc=""/>
      <android.widget.TextView class="android.widget.TextView" resource-id="" text="${HOMEWORK}" content-desc=""/>
      <android.widget.TextView class="android.widget.TextView" resource-id="${P}RoomPostTime" text="10:02" content-desc=""/>
    </android.view.ViewGroup>
    <android.view.ViewGroup class="android.view.ViewGroup" resource-id="${P}RoomPost_f6g7h8i9j0" text="" content-desc="">
      <android.widget.TextView class="android.widget.TextView" resource-id="" text="Tutor · AI agent" content-desc=""/>
      <android.widget.TextView class="android.widget.TextView" resource-id="" text="${ROOM_ANSWER}" content-desc=""/>
    </android.view.ViewGroup>
    <android.view.ViewGroup class="android.view.ViewGroup" resource-id="${P}AgentChatMessage" text="" content-desc="Stand-in Tutor: thanks!, 10:05" />
    <android.widget.EditText class="android.widget.EditText" resource-id="${P}RoomComposerInput" text="Message" content-desc=""/>
  </android.widget.FrameLayout>
</hierarchy>`;

test("page reading: posts with their texts; the reply named by its author line, never by its own words", () => {
  const els = elementsOf(PAGE);
  assert.ok(els.some((e) => e.id === "RoomComposerInput"));
  const posts = postsIn(PAGE);
  assert.deepEqual(posts.map((p) => p.id), ["RoomPost_a1b2c3d4e5", "RoomPost_f6g7h8i9j0"]);
  const reply = postsWith(posts, ROOM_ANSWER, "Tutor");
  assert.equal(reply.length, 1);
  assert.equal(reply[0].named, true);
  assert.equal(reply[0].author, "Tutor · AI agent");
  // CONTROL: on a phone that shows "Member …a1b2c3" for the agent, the reply is found but not named, although its own
  // text says "Stand-in Tutor".
  const unnamed = PAGE.replace("Tutor · AI agent", "Member …a1b2c3");
  const r = postsWith(postsIn(unnamed), ROOM_ANSWER, "Tutor");
  assert.equal(r.length, 1);
  assert.equal(r[0].named, false);
  assert.equal(postsWith(posts, HOMEWORK, "Tutor")[0].named, false);
  assert.deepEqual(chatMessagesIn(PAGE), ["Stand-in Tutor: thanks!, 10:05"]);
  // Entities decode.
  assert.equal(elementsOf(`<a resource-id="x" text="a &amp; b &quot;c&quot;"/>`)[0].text, 'a & b "c"');
  assert.equal(BACK_TO_BACK.length, 2);
});

test("spans: within budget PASS, over budget WARN (PASS) unless STRICT_TIMING, unmeasured FAIL", () => {
  assert.deepEqual(spanVerdict(42, 90), { ok: true, warn: false, detail: "42.0 s (budget 90 s)" });
  const over = spanVerdict(120, 90);
  assert.equal(over.ok, true);
  assert.equal(over.warn, true);
  assert.match(over.detail, /WARN: over budget/);
  assert.equal(spanVerdict(120, 90, true).ok, false);
  assert.equal(spanVerdict(null, 90).ok, false);
  const b = budgets({ CLASSROOM_BUDGET_REPLY_S: "45", CLASSROOM_BUDGET_JOIN_S: "nonsense" });
  assert.equal(b.REPLY, 45);
  assert.equal(b.JOIN, 30, "an unreadable budget keeps the default");
});

test("smoothness: gfxinfo read; samples count loading and trouble; METRIC lines", () => {
  const gfx = readGfxinfo(`Stats since: 1234ns
Total frames rendered: 812
Janky frames: 37 (4.56%)
50th percentile: 6ms
90th percentile: 13ms
95th percentile: 19ms
99th percentile: 48ms`);
  assert.deepEqual(gfx, { frames: 812, janky: 37, jankyPct: 4.56, p90: 13, p99: 48 });
  assert.deepEqual(readGfxinfo("nothing"), { frames: null, janky: null, jankyPct: null, p90: null, p99: null });
  const s1 = sampleOf(`<x resource-id="${P}AgentListLoading"/><y class="android.widget.ProgressBar"/>`);
  assert.deepEqual(s1.loading, ["AgentListLoading", "spinner"]);
  const s2 = sampleOf(`<x resource-id="${P}RoomReadFailed"/>`);
  assert.deepEqual(s2.trouble, ["RoomReadFailed"]);
  // CONTROL: "AgentListLoadingMore" is not AgentListLoading.
  assert.deepEqual(sampleOf(`<x resource-id="${P}AgentListLoadingMore"/>`).loading, []);
  const folded = foldSamples([s1, s2, sampleOf("<x/>")]);
  assert.deepEqual(folded, { samples: 3, loadingSamples: 1, loadingIds: ["AgentListLoading", "spinner"], troubleSamples: 1, troubleIds: ["RoomReadFailed"] });
  const lines = metricLines({
    rows: [{ name: "join-student", outcome: "PASS", seconds: 61.24 }],
    spans: [{ name: "span-reply-student", seconds: 95.5, budget: 90, warn: true }],
    chapters: [{ chapter: "CH5", phones: { student: { gfx, samples: folded } } }],
  });
  assert.deepEqual(lines, [
    "METRIC row join-student PASS 61.2s",
    "METRIC span span-reply-student 95.5s budget=90s WARN",
    "METRIC smooth CH5 student frames=812 janky=4.56% p90=13ms p99=48ms loading=1/3 trouble=1 (RoomReadFailed)",
  ]);
});

test("site verdicts read session.mjs's snapshot", async () => {
  assert.ok(isAsking({ phase: "asking", link: "https://link.example/t#x" }));
  assert.ok(!isAsking({ phase: "asking", link: null }));
  assert.ok(isWaiting({ phase: "waiting", matchNumber: "0427" }));
  assert.ok(!isWaiting({ phase: "waiting", matchNumber: "42" }));
  const read = { phase: "approved", grant: { id: "g-1" }, answers: [{ isError: false }, { isError: false }] };
  assert.ok(hasRead(read));
  assert.ok(!hasRead({ ...read, answers: [{ isError: false }, { isError: true }] }), "an error answer is not a read");
  assert.ok(!hasRead({ ...read, answers: [{ isError: false }] }), "one question unanswered");
  assert.ok(isEnded({ phase: "ended", ended: { reason: "revoked" } }));
  assert.ok(!isEnded({ phase: "ended", ended: { reason: "stopped" } }), "the CLI stopping on its own is not a revoke");
  assert.ok(isUnavailable({ phase: "failed", failure: { code: "unavailable", words: "…" } }));
  assert.ok(!isUnavailable({ phase: "failed", failure: { code: "declined", words: "You said no" } }));
  assert.match(formFilled({ phase: "approved" }).detail, /shows no form/);
  assert.match(siteSummary({ phase: "failed", failure: { code: "declined", words: "no" } }), /failure declined/);
  // waitSite: polls until the test holds, stops early on failed, and times out.
  let n = 0;
  const states = [{ phase: "starting" }, { phase: "asking", link: "l" }];
  const fetchFn = async () => ({ ok: true, json: async () => states[Math.min(n++, states.length - 1)] });
  let clock = 0;
  const io = { fetchFn, now: () => clock, wait: async (t) => void (clock += t) };
  const got = await waitSite("http://127.0.0.1:1/", isAsking, 10000, io);
  assert.equal(got.state.phase, "asking");
  assert.equal(got.seconds, 1);
  const failed = await waitSite("http://127.0.0.1:1/", isAsking, 10000, { ...io, fetchFn: async () => ({ ok: true, json: async () => ({ phase: "failed" }) }) });
  assert.equal(failed.failed, true);
  const late = await waitSite("http://127.0.0.1:1/", isAsking, 3000, { ...io, fetchFn: async () => ({ ok: true, json: async () => ({ phase: "starting" }) }) });
  assert.equal(late.timedOut, true);
});

test("acl: the list is read past pnm's own lines; the phone key; what the leg made, never the phone's own", () => {
  const out = `\x1b[32mINFO\x1b[0m pnm connected
[{"subject":"did:key:z6MkPhoneOld","label":"keyring-admin","createdAt":"2026-12-01T10:00:00Z","createdBy":"did:key:z6MkRunner"},
 {"subject":"did:key:z6MkPhone","label":"keyring-admin","createdAt":"2026-12-06T09:00:05Z","createdBy":"did:key:z6MkRunner"},
 {"subject":"did:key:z6MkTutor","label":"agent","createdAt":"2026-12-06T09:20:00Z","createdBy":"did:key:z6MkPhone"},
 {"subject":"did:key:z6MkSchool","createdAt":"2026-12-06T09:40:00Z","createdBy":"did:key:z6MkPhone"}]
done in 1.2 s`;
  const acl = readAcl(out);
  assert.equal(acl.length, 4);
  assert.equal(phoneKey(acl, "2026-12-06T09:00:00"), "did:key:z6MkPhone");
  assert.equal(phoneKey(acl, "2026-12-07T00:00:00"), null);
  assert.ok(hasEntry(acl, "did:key:z6MkPhoneOld"));
  assert.deepEqual(madeSince(acl, "2026-12-06T09:00:00", "did:key:z6MkPhone"), ["did:key:z6MkTutor", "did:key:z6MkSchool"]);
  // CONTROL: without the keep, the phone's own key would go too.
  assert.ok(madeSince(acl, "2026-12-06T09:00:00").includes("did:key:z6MkPhone"));
  assert.throws(() => madeSince(acl, "1733475600"), /not an ISO start time/);
  assert.ok(!isStamp(""));
  assert.throws(() => readAcl("no list here"), /no ACL list/);
});

test("the school forms fill from this run's two notes alone (the site's own fill), with sources; Submit read back", () => {
  // What the site reads: the profile's notes, as answers (school.mjs readTexts/fill, the site's own code).
  const read = { phase: "approved", grant: { id: "g" }, answers: [{ question: "q", texts: [SUGGESTION, DIRECT_NOTE], isError: false }] };
  for (const fields of [
    ["name", "grade", "courses"],
    ["name", "grade", "activities", "awards"],
  ]) {
    const state = { ...read, fields: formOf(read, { fields }) };
    const filled = formFilled(state, fields);
    assert.equal(filled.ok, true, filled.detail);
    const sources = formSources(state, [SUGGESTION, DIRECT_NOTE]);
    assert.equal(sources.ok, true, sources.detail);
    assert.deepEqual(Object.keys(submitBody(state)), fields);
  }
  // CONTROLS: without the chat's note, Lincoln's grade is empty; a source this run did not add is said.
  const onlyDirect = { ...read, answers: [{ question: "q", texts: [DIRECT_NOTE], isError: false }] };
  const lincoln = formFilled({ ...onlyDirect, fields: formOf(onlyDirect, { fields: ["name", "grade", "courses"] }) }, ["name", "grade", "courses"]);
  assert.equal(lincoln.ok, false);
  assert.match(lincoln.detail, /empty: grade/);
  const other = { ...read, answers: [{ question: "q", texts: ["Name: Someone Else.", SUGGESTION, DIRECT_NOTE], isError: false }] };
  const foreign = formSources({ ...other, fields: formOf(other, { fields: ["name"] }) }, [SUGGESTION, DIRECT_NOTE]);
  assert.equal(foreign.ok, false);
  assert.match(foreign.detail, /did not add: name/);
  assert.equal(formSubmitted({ submitted: { accepted: true, at: "t", fields: [1, 2, 3] } }).ok, true);
  assert.match(formSubmitted({ submitted: { accepted: false, why: "Please fill in: Grade entering." } }).detail, /refused: Please fill in/);
  assert.equal(formSubmitted({ submitted: null }).ok, false);
});

test("approveScreenOf reads the Approve screen from one page source, in both shapes its accessible lines take", () => {
  const row = (id, desc, text) =>
    `<android.view.ViewGroup class="android.view.ViewGroup" resource-id="${P}${id}" text="" content-desc="${desc}">` +
    (text ? `<android.widget.TextView class="android.widget.TextView" resource-id="" text="${text}" content-desc=""/>` : "") +
    `</android.view.ViewGroup>`;
  const screen = (rows) => `<hierarchy><android.view.ViewGroup class="android.view.ViewGroup" resource-id="${P}HcpApprove" text="" content-desc="">
<android.widget.TextView class="android.widget.TextView" resource-id="" text="Let “Lincoln High School 1206-0756” read your profile?" content-desc=""/>
${rows}
<android.widget.Button class="android.widget.Button" resource-id="${P}HcpApproveButton" text="" content-desc="Approve with fingerprint"/>
</android.view.ViewGroup></hierarchy>`;
  const want = {
    shown: true,
    title: "Let “Lincoln High School 1206-0756” read your profile?",
    wants: "“Lincoln High School 1206-0756” says it wants: Carry out a task you asked the agent to do",
    reads: "Reads: general preferences",
    until: "For: 2 hours",
    unchecked: "",
  };
  // Run 5's shape: each accessible line's words are its content-desc (React Native's from its children), and getText of
  // the View is "" (which is why the row read nothing).
  const merged = screen([row("HcpApproveWants", want.wants), row("HcpApproveReads", want.reads), row("HcpApproveUntil", want.until)].join("\n"));
  assert.deepEqual(approveScreenOf(merged), want);
  // The other shape: no content-desc, the words in a child TextView.
  const kids = screen([row("HcpApproveWants", "", want.wants), row("HcpApproveReads", "", want.reads), row("HcpApproveUntil", "", want.until)].join("\n"));
  assert.deepEqual(approveScreenOf(kids), want);
  // CONTROL: another screen (the failed confirm's dialog) is not the Approve screen.
  assert.deepEqual(approveScreenOf(`<hierarchy><android.widget.TextView resource-id="android:id/message" text="Keyring couldn't confirm it's you." /></hierarchy>`), {
    shown: false,
    title: "",
    wants: "",
    reads: "",
    until: "",
    unchecked: "",
  });
});

// ---- run 6: real sources




const RUN6_TEACHER = readFileSync(new URL("./testing/fixtures/teacher-post-run6.xml", import.meta.url), "utf8");

test("run 6's teacher page (a real source): the post is the RoomPostBubble beside an empty RoomPost_, found with its body and author", () => {
  const posts = postsIn(RUN6_TEACHER);
  assert.equal(posts.length, 1, "one post: the empty RoomPost_ beside it adds none");
  assert.equal(posts[0].id, "RoomPostBubble");
  assert.equal(posts[0].desc, `${HOMEWORK}, 3:20 AM`);
  const hw = postsWith(posts, HOMEWORK, "Tutor");
  assert.equal(hw.length, 1);
  assert.equal(hw[0].author, "Member …ad-use | 3:20 AM");
  assert.equal(hw[0].named, false);
  // CONTROLS: a body the page does not hold is not found; the old reader (RoomPost_ subtrees alone) found nothing here.
  assert.equal(postsWith(posts, ROOM_ANSWER, "Tutor").length, 0);
  const oldReader = elementsOf(RUN6_TEACHER).filter((e) => /^RoomPost_/.test(e.id));
  assert.equal(oldReader.length, 1);
  assert.equal(postsWith(postsIn(RUN6_TEACHER.replace(/RoomPostBubble/g, "SomethingElse")), HOMEWORK).length, 0);
});

test("run 6's Approve screen shape: HcpApprove holds nothing, the title is drawn beside it, the lines carry an icon glyph", () => {
  const G = "&#984545;"; // U+F05E1, the row icon React Native folds into each line's description
  const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy index="0" class="hierarchy" rotation="0" width="1080" height="2400">
<android.view.ViewGroup class="android.view.ViewGroup" text="" resource-id="${P}HcpApprove" bounds="[0,275][1080,2196]" />
<android.widget.ScrollView class="android.widget.ScrollView" text="" resource-id="">
<android.view.ViewGroup class="android.view.ViewGroup" text="" resource-id="">
<android.widget.TextView class="android.widget.TextView" text="Let “Lincoln High School 1206-0905” read your profile?" resource-id="" heading="true" />
<android.view.ViewGroup class="android.view.ViewGroup" text="" content-desc="${G} “Lincoln High School 1206-0905” says it wants: Carry out a task you asked the agent to do" resource-id="${P}HcpApproveWants" />
<android.view.ViewGroup class="android.view.ViewGroup" text="" content-desc="${G} Reads: general preferences" resource-id="${P}HcpApproveReads" />
<android.view.ViewGroup class="android.view.ViewGroup" text="" content-desc="${G} For: 2 hours" resource-id="${P}HcpApproveUntil" />
</android.view.ViewGroup>
</android.widget.ScrollView>
</hierarchy>`;
  assert.deepEqual(approveScreenOf(xml), {
    shown: true,
    title: "Let “Lincoln High School 1206-0905” read your profile?",
    wants: "“Lincoln High School 1206-0905” says it wants: Carry out a task you asked the agent to do",
    reads: "Reads: general preferences",
    until: "For: 2 hours",
    unchecked: "",
  });
  // CONTROL: a "Let …" text on another screen is not taken for the title.
  assert.equal(approveScreenOf(xml.replace(`resource-id="${P}HcpApprove"`, 'resource-id=""')).title, "");
  assert.equal(plain("\u{F05E1} Reads:  general\npreferences"), "Reads: general preferences");
});

test("gfxinfo with no frame since the reset is not a measurement: no janky share, no percentiles", () => {
  const empty = readGfxinfo("Total frames rendered: 0\nJanky frames: 0 (0.00%)\n90th percentile: 4950ms\n99th percentile: 4950ms");
  assert.deepEqual(empty, { frames: 0, janky: 0, jankyPct: null, p90: null, p99: null });
  assert.match(metricLines({ chapters: [{ chapter: "CH6", phones: { student: { gfx: empty, samples: foldSamples([]), reads: 3, sampleMs: 0 } } }] })[0], /frames=0 janky=-% p90=-ms p99=-ms .* reads=3 sample=off$/);
});

test("the class room's profile lists what Tutor's name record needs; CLASSROOM_ROOM_RECORD_MEMBERS overrides it", () => {
  // vtc-admin.mjs room-create sends create/0.6 with these (its own test, tsp-reference/ref-20-local-vetting).
  const args = roomCreateArgs("Class 12-06", "classroom gate: the class room", {});
  assert.deepEqual(args, ["--record-members", "kind,inReplyTo,writtenAt,memberProfile", "Class 12-06", "open", "classroom gate: the class room"]);
  // The plugin's rule (fork.14 src/connect/profile.rs NAME_RECORD_MEMBERS): `kind` and `memberProfile` both listed.
  for (const m of ["kind", "memberProfile"]) assert.ok(ROOM_RECORD_MEMBERS.includes(m), m);
  // And the VTC console's replies-and-reactions set, which a console-made room starts with.
  for (const m of ["kind", "inReplyTo", "writtenAt"]) assert.ok(ROOM_RECORD_MEMBERS.includes(m), m);
  // CONTROL: set empty, no flag: the room the leg made before (create/0.5, a profile listing none).
  assert.deepEqual(roomCreateArgs("Class 12-06", "r", { CLASSROOM_ROOM_RECORD_MEMBERS: "" }), ["Class 12-06", "open", "r"]);
  assert.deepEqual(roomCreateArgs("C", "r", { CLASSROOM_ROOM_RECORD_MEMBERS: "kind, memberProfile" }), ["--record-members", "kind,memberProfile", "C", "open", "r"]);
});

// ---------------------------------------------------------------- MC: the Management Client card (PR #1749)

test("MC rows: one chapter after setup's joins and before CH3, each needing what it reads", () => {
  assert.deepEqual(MC_ROWS, ["mc-card-shown", "mc-none-before", "mc-set-main", "mc-get-after", "mc-did-is-acl", "mc-source-phone", "mc-remove-dialog", "mc-teacher-control"]);
  const at = (n) => ROW_NAMES.indexOf(n);
  assert.deepEqual(ROW_NAMES.slice(at(MC_ROWS[0]), at(MC_ROWS[0]) + MC_ROWS.length), MC_ROWS, "contiguous");
  for (const n of MC_ROWS) {
    assert.ok(at("join-teacher") < at(n) && at("join-student") < at(n), `${n} after the joins`);
    assert.ok(at(n) < at("lincoln-ask") && at(n) < at("hcp-management-client"), `${n} before CH3`);
  }
  assert.deepEqual(NEEDS["mc-card-shown"], [], "the leg's link-student only (judged by legBlock)");
  assert.deepEqual(NEEDS["mc-none-before"], ["mc-card-shown"]);
  assert.deepEqual(NEEDS["mc-set-main"], ["mc-card-shown"]);
  for (const n of ["mc-get-after", "mc-did-is-acl", "mc-source-phone", "mc-remove-dialog"]) assert.deepEqual(NEEDS[n], ["mc-set-main"], n);
  assert.deepEqual(NEEDS["mc-teacher-control"], ["mc-card-shown"]);
  // CONTROL: a kept runner where an earlier run already set it fails mc-none-before; that must not SKIP the set and
  // what reads after it.
  for (const n of MC_ROWS) assert.ok(!NEEDS[n].includes("mc-none-before"), `${n} does not need mc-none-before`);
  // CH3's row keeps its own needs: the MC chapter is said in its detail, never needed by it.
  assert.deepEqual(NEEDS["hcp-management-client"], ["lincoln-ask"]);
  // The student's link failing SKIPs the chapter; the teacher's alone SKIPs only the control.
  for (const n of MC_ROWS) assert.match(legBlock(n, legOutcomes("link-student=FAIL,link-teacher=PASS")), /link-student/, n);
  const teacherDown = legOutcomes("link-student=PASS,link-teacher=FAIL");
  assert.match(legBlock("mc-teacher-control", teacherDown), /link-teacher/);
  for (const n of MC_ROWS.slice(0, -1)) assert.equal(legBlock(n, teacherDown), null, n);
});

test("MC is off unless CLASSROOM_MC_CARD=1", () => {
  assert.equal(mcOn({ CLASSROOM_MC_CARD: "1" }), true);
  // CONTROL: unset, 0, or any other value is off.
  for (const env of [{}, { CLASSROOM_MC_CARD: "0" }, { CLASSROOM_MC_CARD: "true" }, { CLASSROOM_MC_CARD: "" }]) assert.equal(mcOn(env), false, JSON.stringify(env));
  assert.match(MC_OFF, /CLASSROOM_MC_CARD/);
});

// A page as UiAutomator2 draws the card (ManagementClientCard.tsx): the card's View, its title, a row per key, the line
// and the buttons (a TouchableOpacity holding its label).
const ME = "did:peer:2.Ez6LSphoneLongTermKey.Vz6MkphoneSigningKey";
const OTHER = "did:key:z6MkotherPhoneOnTheList";
const TEMP = "did:key:z6MklinkScreenTemporaryKey";
const tv = (id, text) => `<android.widget.TextView index="0" text="${text}" resource-id="${id ? P + id : ""}" content-desc=""/>`;
const btn = (id, label) => `<android.view.ViewGroup index="0" text="" resource-id="${P}${id}" content-desc="${label}">${tv("", label)}</android.view.ViewGroup>`;
const card = (...kids) =>
  `<?xml version="1.0" encoding="UTF-8"?><hierarchy><android.widget.ScrollView resource-id="${P}YourProfile"><android.view.ViewGroup resource-id="${P}MgmtClientCard" text="" content-desc="">${tv("", MC_WORDS.title)}${kids.join("")}</android.view.ViewGroup></android.widget.ScrollView></hierarchy>`;
const keyRow = (did, text) => tv(`MgmtClientKey-${did}`, text);
const LINE = (text) => tv("MgmtClientLine", text);
const CONFIG = "Your agent's setup already names who answers for you, so this phone can't be set here. Ask whoever runs the agent to remove that setting.";

test("mcCardOf reads each state the card draws, in PR #1749's words", () => {
  assert.deepEqual(mcCardOf('<hierarchy><x resource-id="com.ariesbifold:id/YourProfile"/></hierarchy>'), { shown: false, state: "absent", line: "", keys: [], myDid: null, mainDid: null, pending: [], actions: [], words: [] });
  const none = mcCardOf(card(LINE(MC_WORDS.none), btn("MgmtClientNamePhone", "Make this phone answer for you")));
  assert.equal(none.state, "none");
  assert.deepEqual(none.words, [MC_WORDS.title, MC_WORDS.none, "Make this phone answer for you"]);
  assert.equal(mcSetTap(none), "MgmtClientNamePhone");
  assert.equal(mcCardOf(card(LINE("This phone isn't a full administrator of the agent, so it can't answer for you."), btn("MgmtClientNamePhone", "Make this phone answer for you"))).state, "setFailed");
  assert.equal(mcCardOf(card(keyRow(OTHER, "did:key:z6Mkot…OnTheList"), LINE(CONFIG))).state, "config");
  // The configured key IS this phone: still the config state (fixed by the VTA's setup, no change offered).
  assert.equal(mcCardOf(card(keyRow(ME, "This phone"), LINE(CONFIG))).state, "config");
  assert.equal(mcCardOf(card(keyRow(OTHER, "did:key:z6Mkot…OnTheList"), LINE("Who answers for you is already set, and only a phone on the list can change it. Ask one of them to add this phone."))).state, "other");
  assert.equal(mcCardOf(card(LINE(MC_WORDS.unreachable), btn("MgmtClientTryAgain", "Try again"))).state, "getFailed");
  // A sole key is the main one, with no " · Main" (drawn only where there are several).
  const sole = mcCardOf(card(keyRow(ME, "This phone"), btn(`MgmtClientRemove-${ME}`, "Remove this phone"), btn("MgmtClientAdd", "Add a phone")));
  assert.equal(sole.state, "main");
  assert.equal(sole.myDid, ME);
  assert.equal(sole.mainDid, ME);
  assert.equal(mcSetTap(sole), null, "nothing to tap: main already");
  const two = mcCardOf(card(keyRow(ME, "This phone · Main"), keyRow(OTHER, "did:key:z6Mkot…OnTheList"), btn(`MgmtClientMakeMain-${OTHER}`, "Make main")));
  assert.equal(two.state, "main");
  // CONTROL: another phone main, this one listed: "listed", and the tap is "Make main" on THIS phone's row.
  const second = mcCardOf(card(keyRow(ME, "This phone"), btn(`MgmtClientMakeMain-${ME}`, "Make main"), keyRow(OTHER, "did:key:z6Mkot…OnTheList · Main")));
  assert.equal(second.state, "listed");
  assert.equal(second.mainDid, OTHER);
  assert.equal(mcSetTap(second), `MgmtClientMakeMain-${ME}`);
  // CONTROL: "Make main" on the other phone's row is never this phone's set.
  assert.equal(mcSetTap({ ...second, actions: [`MgmtClientMakeMain-${OTHER}`] }), null);
  // A removal that waits, with its date.
  const pending = mcCardOf(card(keyRow(ME, "This phone · Main"), keyRow(OTHER, "did:key:z6Mkot…OnTheList"), tv(`MgmtClientRemoving-${OTHER}`, "did:key:z6Mkot…OnTheList will be removed on Dec 7."), btn(`MgmtClientCancelRemoval-${OTHER}`, "Cancel removal")));
  assert.deepEqual(pending.pending, [{ did: OTHER, text: "did:key:z6Mkot…OnTheList will be removed on Dec 7." }]);
  assert.equal(mcGetAfterVerdict(pending).ok, true, "a removal of ANOTHER phone does not fail it");
  // CONTROL: a removal waiting for this phone does.
  assert.equal(mcGetAfterVerdict({ ...pending, pending: [{ did: ME, text: "" }] }).ok, false);
});

test("MC verdicts: shown, nobody named before, set, source, and the DID against the ACL entry", () => {
  const none = mcCardOf(card(LINE(MC_WORDS.none), btn("MgmtClientNamePhone", "Make this phone answer for you")));
  const main = mcCardOf(card(keyRow(ME, "This phone"), btn(`MgmtClientRemove-${ME}`, "Remove this phone"), btn("MgmtClientAdd", "Add a phone")));
  const config = mcCardOf(card(keyRow(OTHER, "did:key:z6Mkot…OnTheList"), LINE(CONFIG)));
  const absent = mcCardOf("<hierarchy/>");
  assert.equal(mcShownVerdict(none).ok, true);
  assert.equal(mcShownVerdict(absent).ok, false);
  assert.equal(mcNoneBeforeVerdict(none, none).ok, true);
  // CONTROL: set already on either read fails it, and says why.
  assert.equal(mcNoneBeforeVerdict(none, main).ok, false);
  assert.match(mcNoneBeforeVerdict(main, main).detail, /already set before this run/);
  // The set: none → main after the tap.
  const set = mcSetVerdict(none, main, { tap: "MgmtClientNamePhone", seconds: 4.2, touches: 0 });
  assert.equal(set.ok, true);
  assert.match(set.detail, /none → main .* owner check not asked · main after 4\.2 s/);
  assert.equal(mcSetVerdict(main, null, { tap: null }).ok, true, "already main: no tap, a PASS");
  // The config line (0.95's setup on a 0.97) FAILs with its own words, before or after the tap.
  for (const v of [mcSetVerdict(config, null, { tap: null }), mcSetVerdict(none, config, { tap: "MgmtClientNamePhone" })]) {
    assert.equal(v.ok, false);
    assert.match(v.detail, /^VTA still has the config line: remove it on 0\.97\+/);
  }
  // CONTROL: tapped, still none (the set refused): a FAIL.
  assert.equal(mcSetVerdict(none, none, { tap: "MgmtClientNamePhone" }).ok, false);
  // Source, in the PR's words: store where this phone is listed with changes offered.
  assert.equal(mcSourceOf(main), "store");
  assert.equal(mcSourceVerdict(main).ok, true);
  assert.equal(mcSourceOf(config), "config");
  assert.equal(mcSourceOf(none), "none");
  // CONTROL: main but no change offered (as drawn while a set is on its way): not read as store.
  assert.equal(mcSourceVerdict({ ...main, actions: [] }).ok, false);
  assert.equal(mcSourceVerdict(config).ok, false);
  // The DID named: the ACL's permanent entry.
  assert.equal(mcDidVerdict(main, ME).ok, true);
  assert.match(mcDidVerdict(main, ME).detail, /\(did:peer\) .* the same$/);
  // CONTROL: the link screen's temporary did:key as the ACL entry, or none given, fails.
  assert.equal(mcDidVerdict(main, TEMP).ok, false);
  assert.match(mcDidVerdict(main, TEMP).detail, /NOT the ACL entry/);
  assert.equal(mcDidVerdict(main, undefined).ok, false);
  // CONTROL: listed but another phone is main: the DID the VTA names is not this phone's.
  const second = mcCardOf(card(keyRow(ME, "This phone"), keyRow(OTHER, "did:key:z6Mkot…OnTheList · Main")));
  assert.equal(mcDidVerdict(second, ME).ok, false);
});

test("MC remove dialog: read, cancelled, nothing waiting; the teacher's 0.95 control", () => {
  const xml = card(
    keyRow(ME, "This phone"),
    `<android.view.ViewGroup resource-id="${P}MgmtClientRemovePanel" text="" content-desc="">${tv("", "Remove This phone?")}${tv("", "This phone stops answering for you at once.")}${btn("MgmtClientRemoveConfirm", "Remove")}${btn("MgmtClientRemoveCancel", "Cancel")}</android.view.ViewGroup>`,
  );
  const panel = mcRemovePanelOf(xml);
  assert.equal(panel.shown, true);
  assert.deepEqual(panel.words, ["Remove This phone?", "This phone stops answering for you at once.", "Remove", "Cancel"]);
  assert.deepEqual(panel.options, [
    { id: "MgmtClientRemoveConfirm", label: "Remove" },
    { id: "MgmtClientRemoveCancel", label: "Cancel" },
  ]);
  const main = mcCardOf(card(keyRow(ME, "This phone"), btn(`MgmtClientRemove-${ME}`, "Remove this phone")));
  assert.equal(mcRemoveDialogVerdict(panel, true, main).ok, true);
  // CONTROL: not closed, not opened, or a removal now waiting for this phone: each a FAIL.
  assert.equal(mcRemoveDialogVerdict(panel, false, main).ok, false);
  assert.equal(mcRemoveDialogVerdict(mcRemovePanelOf(card()), true, main).ok, false);
  assert.equal(mcRemoveDialogVerdict(panel, true, { ...main, pending: [{ did: ME, text: "" }] }).ok, false);
  // The teacher: no card, or the config line, and no change offered.
  assert.equal(mcTeacherVerdict(mcCardOf("<hierarchy/>"), false).ok, true);
  assert.equal(mcTeacherVerdict(mcCardOf("<hierarchy/>"), true).ok, true);
  assert.equal(mcTeacherVerdict(mcCardOf(card(keyRow(OTHER, "did:key:z6Mkot…"), LINE(CONFIG))), true).ok, true);
  // CONTROL: a card offering to name the phone, or a change, fails the control.
  assert.equal(mcTeacherVerdict(mcCardOf(card(LINE(MC_WORDS.none), btn("MgmtClientNamePhone", "Make this phone answer for you"))), true).ok, false);
  assert.equal(mcTeacherVerdict(mcCardOf(card(keyRow(ME, "This phone"), btn("MgmtClientAdd", "Add a phone"))), true).ok, false);
});

test("metricLines prints the MC steps' seconds", () => {
  assert.deepEqual(metricLines({ steps: [{ name: "mc-set-tap-to-main", seconds: 4.24 }, { name: "mc-card-open", seconds: null }] }), ["METRIC step mc-set-tap-to-main 4.2s", "METRIC step mc-card-open unmeasured"]);
});

// ---------------------------------------------------------------- the UX fixes (#1756, #1758, #1759, #1760)

test("UX rows: each after what it reads, needing it, so a build without the fixes FAILs them and SKIPs nothing else", () => {
  const at = (n) => ROW_NAMES.indexOf(n);
  assert.deepEqual(NEEDS["ux-suggestion-after-reply"], ["chat-suggestion"]);
  assert.equal(at("ux-suggestion-after-reply"), at("chat-suggestion") + 1);
  assert.deepEqual(NEEDS["ux-scanner-routes-ask"], NEEDS["riverside-ask"], "it runs where Riverside's ask runs");
  assert.equal(at("ux-scanner-routes-ask"), at("riverside-ask") + 1);
  assert.deepEqual(NEEDS["ux-no-name-step"], ["lincoln-ask"]);
  assert.deepEqual(NEEDS["ux-approve-claim-line"], ["lincoln-approve-screen"]);
  assert.deepEqual(NEEDS["ux-requests-rows"], ["lincoln-approve", "riverside-approve"]);
  // Both visits are read: after CH4's rows, before CH5.
  for (const n of ["ux-no-name-step", "ux-approve-claim-line", "ux-requests-rows"]) assert.ok(at("await-fetch") < at(n) && at(n) < at("room-created"), n);
  assert.equal(ROW_NAMES.at(-1), "nav-log", "read at the end");
  assert.deepEqual(NEEDS["nav-log"], [], "the leg's link-student only (judged by legBlock)");
  assert.match(legBlock("nav-log", legOutcomes("link-student=FAIL,link-teacher=PASS")), /link-student/);
  // CONTROL: no row needs a ux-* row or nav-log: on a build without the fixes they FAIL alone.
  for (const [name, needs] of ROWS) for (const n of needs) assert.ok(!/^ux-|^nav-log$/.test(n), `${name} needs ${n}`);
});

test("elementsOf reads where a node is drawn; none where the source gives no bounds", () => {
  const [e] = elementsOf(`<a resource-id="${P}X" text="" bounds="[0,275][1080,2196]"/>`);
  assert.deepEqual([e.top, e.bottom], [275, 2196]);
  assert.deepEqual([elementsOf(`<a resource-id="x"/>`)[0].top, elementsOf(`<a resource-id="x"/>`)[0].bottom], [null, null]);
});

test("ux-no-name-step: the number right after Yes in each visit; a name step fails it, even answered", () => {
  const lincoln = { school: "Lincoln High School", reachedYes: true, nameStep: "ConnectNumber", numberAsked: true };
  const riverside = { school: "Riverside STEM Academy", reachedYes: true, nameStep: "ConnectNumber", numberAsked: true };
  const v = noNameStepVerdict([lincoln, riverside]);
  assert.equal(v.ok, true, v.detail);
  assert.match(v.detail, /Lincoln High School: ConnectNumber after Yes, the number asked · Riverside/);
  // The number slower than the 90 s look (nothing seen yet), then asked: still no name step.
  assert.equal(noNameStepVerdict([{ ...lincoln, nameStep: null }]).ok, true);
  // CONTROLS: an older build's "Connect “<name>”" or "Name this site" (each answered by the visit, so the number came).
  for (const step of NAME_STEP_IDS) {
    const old = noNameStepVerdict([lincoln, { ...riverside, nameStep: step }]);
    assert.equal(old.ok, false, step);
    assert.match(old.detail, new RegExp(`Riverside STEM Academy: ${step} shown after Yes \\(a name step\\)`));
  }
  // CONTROL: no number after Yes is no proof.
  assert.equal(noNameStepVerdict([{ ...lincoln, nameStep: "ConnectFailure", numberAsked: false }]).ok, false);
  // A visit that never reached Yes is said, not judged; none at all fails.
  const notReached = noNameStepVerdict([lincoln, { school: "Riverside STEM Academy", reachedYes: false }]);
  assert.equal(notReached.ok, true);
  assert.match(notReached.detail, /Riverside STEM Academy: Yes not reached/);
  assert.equal(noNameStepVerdict([{ school: "x", reachedYes: false }]).ok, false);
  assert.equal(noNameStepVerdict(undefined).ok, false);
});

// The Approve screen as #1760 draws it where the code gave the name: the unchecked line above the flow's view.
const approvePage = (unchecked, name = "Lincoln High School 1207-0900") => `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
${unchecked === null ? "" : `<android.view.ViewGroup class="android.view.ViewGroup" text="" resource-id="${P}HcpConnectNameUnverified"><android.widget.TextView class="android.widget.TextView" text="${unchecked}" resource-id=""/></android.view.ViewGroup>`}
<android.view.ViewGroup class="android.view.ViewGroup" text="" resource-id="${P}HcpApprove" />
<android.widget.TextView class="android.widget.TextView" text="Let “${name}” read your profile?" resource-id="" />
<android.view.ViewGroup class="android.view.ViewGroup" text="" content-desc="“${name}” says it wants: Carry out a task you asked the agent to do" resource-id="${P}HcpApproveWants" />
</hierarchy>`;

test("ux-approve-claim-line: Approve says the school's name is not checked, in the reader row's words", () => {
  assert.equal(READER_NAME_UNCHECKED, "Its name isn't checked. Anyone can type any name.");
  const shown = approveScreenOf(approvePage(READER_NAME_UNCHECKED.replace("'", "&apos;")));
  assert.equal(shown.unchecked, READER_NAME_UNCHECKED);
  const visit = (school, screen) => ({ school, shown: screen.shown, title: screen.title, unchecked: screen.unchecked });
  const riverside = approveScreenOf(approvePage(READER_NAME_UNCHECKED, "Riverside STEM Academy 1207-0905"));
  const v = approveClaimLineVerdict([visit("Lincoln High School 1207-0900", shown), visit("Riverside STEM Academy 1207-0905", riverside)]);
  assert.equal(v.ok, true, v.detail);
  assert.match(v.detail, /Lincoln High School 1207-0900: titled with its name · the unchecked line shown/);
  // CONTROL: an older build's Approve has no such line (its "not checked" words were on the name step, gone by now).
  const old = approveScreenOf(approvePage(null));
  assert.equal(old.unchecked, "");
  const oldV = approveClaimLineVerdict([visit("Lincoln High School 1207-0900", old)]);
  assert.equal(oldV.ok, false);
  assert.match(oldV.detail, /NO unchecked line/);
  // CONTROL: other words in that place, or the line under another school's title, fail it.
  assert.equal(approveClaimLineVerdict([visit("Lincoln High School 1207-0900", approveScreenOf(approvePage("Is this name checked?")))]).ok, false);
  assert.equal(approveClaimLineVerdict([visit("Lincoln High School 1207-0900", riverside)]).ok, false);
  // CONTROL: the line read off another screen is not the Approve screen's.
  assert.equal(approveScreenOf(approvePage(READER_NAME_UNCHECKED).replace(`${P}HcpApprove"`, '"')).unchecked, "");
  // A school whose Approve never showed is said, not judged; none shown fails.
  assert.equal(approveClaimLineVerdict([visit("Lincoln High School 1207-0900", shown), { school: "Riverside", shown: false }]).ok, true);
  assert.equal(approveClaimLineVerdict([{ school: "Lincoln", shown: false }]).ok, false);
});

test("ux-scanner-routes-ask: AI agents' scanner opens the ask; an older build's refusal fails it, with its words", () => {
  const v = scannerRoutesAskVerdict({ at: "VtaAsk", words: [] }, "VtaAsk");
  assert.equal(v.ok, true, v.detail);
  assert.match(v.detail, /AI agents' scanner → VtaAsk · Lincoln from the home scanner: VtaAsk/);
  assert.equal(scannerRoutesAskVerdict({ at: "VtaAskResult", words: ["You answered this code already."] }, "VtaAsk").ok, true, "the same screen, with its answer");
  // CONTROL: the base path's failure (ConnectFailureView), read from its page, then the visit from the home scanner.
  const failure = `<hierarchy><android.view.ViewGroup resource-id="${P}ConnectFailure" text=""><android.widget.TextView text="${NOT_A_PAIRING_CODE.replace("'", "&apos;")}" resource-id=""/><android.widget.Button resource-id="${P}ConnectFailureClose" text="" content-desc="Close"/></android.view.ViewGroup></hierarchy>`;
  const words = wordsUnder(failure, "ConnectFailure");
  assert.deepEqual(words, [NOT_A_PAIRING_CODE, "Close"]);
  const old = scannerRoutesAskVerdict({ at: "ConnectFailure", words, fellBack: true, homeAt: "VtaAsk" }, "VtaAsk");
  assert.equal(old.ok, false);
  assert.match(old.detail, /→ ConnectFailure \(the base path's "not a code for connecting an agent"\) .* the visit went on from the home scanner: VtaAsk/);
  // CONTROL: nothing, a paste that failed, or no code at all.
  assert.equal(scannerRoutesAskVerdict({ at: null, words: [] }, "VtaAsk").ok, false);
  assert.match(scannerRoutesAskVerdict({ at: null, words: [], error: "ConnectScan not shown" }).detail, /the paste failed: ConnectScan not shown/);
  assert.equal(scannerRoutesAskVerdict(undefined, "VtaAsk").ok, false);
  assert.deepEqual(wordsUnder(failure, "VtaAsk"), []);
});

// The agent chat as GiftedChat draws it: an inverted list, so the source has the newest first and the bounds say where.
const chatPage = ({ cardTop, replyTop }) => `<hierarchy>
<android.view.ViewGroup resource-id="${P}AgentChat" bounds="[0,0][1080,2400]">
<android.view.ViewGroup resource-id="${P}AgentChatSuggestion" bounds="[40,${cardTop}][1040,${cardTop + 300}]"><android.widget.TextView resource-id="${P}AgentChatSuggestionText" text="${SUGGESTION}" bounds="[60,${cardTop + 20}][1000,${cardTop + 120}]"/></android.view.ViewGroup>
<android.view.ViewGroup resource-id="${P}AgentChatMessage" content-desc="${CHAT_ANSWER}, 10:05" bounds="[40,${replyTop}][900,${replyTop + 150}]"/>
<android.view.ViewGroup resource-id="${P}AgentChatMessage" content-desc="${HOMEWORK}, 10:04" bounds="[180,${replyTop - 200}][1040,${replyTop - 50}]"/>
</android.view.ViewGroup></hierarchy>`;

test("ux-suggestion-after-reply: the card drawn below the reply, by where each is on screen, not the source's order", () => {
  const order = suggestionOrderOf(chatPage({ cardTop: 1500, replyTop: 1300 }), CHAT_ANSWER, SUGGESTION);
  assert.deepEqual(order, { reply: { top: 1300, bottom: 1450 }, card: { top: 1500, bottom: 1800 } });
  const v = suggestionAfterReplyVerdict(order);
  assert.equal(v.ok, true, v.detail);
  assert.equal(v.detail, "the reply at y 1300–1450, the card at y 1500–1800: the card below the reply");
  // CONTROL: an older build placed the card by its time, above the reply of the same turn.
  const old = suggestionAfterReplyVerdict(suggestionOrderOf(chatPage({ cardTop: 1000, replyTop: 1400 }), CHAT_ANSWER, SUGGESTION));
  assert.equal(old.ok, false);
  assert.match(old.detail, /the card ABOVE the reply/);
  // CONTROL: either one off the page, or no bounds, is no verdict.
  assert.match(suggestionAfterReplyVerdict(suggestionOrderOf(chatPage({ cardTop: 1500, replyTop: 1300 }), "Another reply", SUGGESTION)).detail, /the reply is not on the page/);
  assert.equal(suggestionAfterReplyVerdict(suggestionOrderOf(PAGE, CHAT_ANSWER, SUGGESTION)).ok, false);
  assert.match(suggestionAfterReplyVerdict({ reply: { top: null, bottom: null }, card: { top: 1, bottom: 2 } }).detail, /no bounds/);
  assert.equal(suggestionAfterReplyVerdict(undefined).ok, false);
});

// Requests after both visits: #1759's decided card (one accessible View saying it all), and an older build's card.
const doneRow = (handle, name, state) =>
  `<android.view.ViewGroup resource-id="${P}MemoryAccessRequestDone_${handle}" text=""><android.view.ViewGroup resource-id="" text="" content-desc="${name}, Website, Asks to read your profile, ${READER_NAME_UNCHECKED.replace("'", "&apos;")}, ${state}"><android.widget.TextView resource-id="${P}RequestAsks" text="${name}"/><android.view.ViewGroup resource-id="${P}MemoryAccessRequestState"><android.widget.TextView resource-id="" text="${state}"/></android.view.ViewGroup></android.view.ViewGroup><android.widget.Button resource-id="${P}RequestTaskToggle" text="" content-desc="Technical name"/></android.view.ViewGroup>`;
const oldRow = (handle, who, state) =>
  `<android.view.ViewGroup resource-id="${P}AgentApprovalCard_${handle}" text=""><android.widget.TextView resource-id="${P}RequestAsks" text="${who}"/><android.view.ViewGroup resource-id="${P}AgentApprovalDecided_${handle}"><android.widget.TextView resource-id="${P}AgentApprovalDecided" text="${state}"/></android.view.ViewGroup></android.view.ViewGroup>`;
const requestsPage = (...rows) =>
  `<hierarchy><android.widget.ScrollView resource-id="${P}Requests"><android.view.ViewGroup resource-id="${P}RequestsEarlier"><android.widget.TextView resource-id="" text="Earlier"/>${rows.join("")}</android.view.ViewGroup></android.widget.ScrollView></hierarchy>`;
const SCHOOL_NAMES = [
  { name: "Lincoln High School 1207-0900", approved: true },
  { name: "Riverside STEM Academy 1207-0905", approved: true },
];

test("ux-requests-rows: both schools' rows use their kept names and none says Declined; the rows' words are evidence", () => {
  const top = requestRowsOf(requestsPage(doneRow("a1", SCHOOL_NAMES[0].name, "Approved")));
  const scrolled = requestRowsOf(requestsPage(doneRow("a1", SCHOOL_NAMES[0].name, "Approved"), doneRow("b2", SCHOOL_NAMES[1].name, "Approved")));
  const rows = mergeRows(top, scrolled);
  assert.deepEqual(rows.map((r) => r.id), ["MemoryAccessRequestDone_a1", "MemoryAccessRequestDone_b2"]);
  assert.equal(rows[0].words[0], `${SCHOOL_NAMES[0].name}, Website, Asks to read your profile, ${READER_NAME_UNCHECKED}, Approved`);
  assert.ok(rows[0].words.includes("Approved"));
  const v = requestsRowsVerdict(rows, SCHOOL_NAMES);
  assert.equal(v.ok, true, v.detail);
  assert.match(v.detail, /^Lincoln High School 1207-0900: 1 row\(s\), under Earlier, marked Approved · Riverside STEM Academy 1207-0905: 1 row\(s\), under Earlier, marked Approved · 2 row\(s\) read: "Lincoln/);
  // The guide (step 4): "under Earlier, each marked Approved". CONTROL: a row outside the Earlier section, or the
  // section with no heading drawn, or a row not marked Approved, fails it.
  const outside = requestRowsOf(`<hierarchy><android.widget.ScrollView resource-id="${P}Requests">${doneRow("a1", SCHOOL_NAMES[0].name, "Approved")}${doneRow("b2", SCHOOL_NAMES[1].name, "Approved")}</android.widget.ScrollView></hierarchy>`);
  assert.deepEqual(outside.map((r) => [r.earlier, r.heading]), [[false, false], [false, false]]);
  const notEarlier = requestsRowsVerdict(outside, SCHOOL_NAMES);
  assert.equal(notEarlier.ok, false);
  assert.match(notEarlier.detail, /NOT under Earlier/);
  const noHeading = requestsRowsVerdict(requestRowsOf(requestsPage(doneRow("a1", SCHOOL_NAMES[0].name, "Approved"), doneRow("b2", SCHOOL_NAMES[1].name, "Approved")).replace('text="Earlier"', 'text=""')), SCHOOL_NAMES);
  assert.equal(noHeading.ok, false);
  const expired = requestsRowsVerdict(requestRowsOf(requestsPage(doneRow("a1", SCHOOL_NAMES[0].name, "Expired"), doneRow("b2", SCHOOL_NAMES[1].name, "Approved"))), SCHOOL_NAMES);
  assert.equal(expired.ok, false);
  assert.match(expired.detail, /Lincoln High School 1207-0900: 1 row\(s\), under Earlier, NOT marked Approved/);
  // A row seen under Earlier in one read keeps it when another read (scrolled) has more words but no section.
  assert.deepEqual(mergeRows([{ id: "x", words: ["a"], earlier: true, heading: true }], [{ id: "x", words: ["a", "b"], earlier: false, heading: false }]), [{ id: "x", words: ["a", "b"], earlier: true, heading: true }]);
  // CONTROL: an older build titles each row with the name the VTA gives the requester: no school is named.
  const old = requestsRowsVerdict(requestRowsOf(requestsPage(oldRow("a1", "Agent …k3xq asks to read your profile", "Approved"), oldRow("b2", "Agent …p9zt asks to read your profile", "Declined"))), SCHOOL_NAMES);
  assert.equal(old.ok, false);
  assert.match(old.detail, /Lincoln High School 1207-0900: no row names it .* 2 row\(s\) read, 1 saying Declined\/Denied: "Agent …k3xq/);
  // CONTROL: a school's own row saying Declined (or Denied) for a request it approved.
  for (const word of ["Declined", "Denied"]) {
    const declined = requestsRowsVerdict(requestRowsOf(requestsPage(doneRow("a1", SCHOOL_NAMES[0].name, word), doneRow("b2", SCHOOL_NAMES[1].name, "Approved"))), SCHOOL_NAMES);
    assert.equal(declined.ok, false, word);
    assert.match(declined.detail, /Lincoln High School 1207-0900: 1 row\(s\), 1 saying Declined\/Denied/);
  }
  // A school not approved is not judged; none approved, or no rows, fails.
  assert.equal(requestsRowsVerdict(requestRowsOf(requestsPage(doneRow("a1", SCHOOL_NAMES[0].name, "Approved"))), [SCHOOL_NAMES[0], { ...SCHOOL_NAMES[1], approved: false }]).ok, true);
  assert.equal(requestsRowsVerdict(rows, SCHOOL_NAMES.map((s) => ({ ...s, approved: false }))).ok, false);
  assert.equal(requestsRowsVerdict([], SCHOOL_NAMES).ok, false);
  // mergeRows keeps the read with more words (a row half under the fold read first).
  assert.deepEqual(mergeRows([{ id: "x", words: ["a"] }], [{ id: "x", words: ["a", "b"] }]), [{ id: "x", words: ["a", "b"] }]);
});

test("nav-log: this run's [Nav] lines, the Approve screen's route among them; names only, counted", () => {
  const log = [
    "--------- beginning of main",
    "  1765000000.100  4321  4400 I ReactNativeJS: [Nav] My Agent › AI agents",
    "  1765090000.200  4321  4400 I ReactNativeJS: [Nav] Tab Stack › Contacts",
    "  1765090100.300  4321  4400 I ReactNativeJS: [Nav] My Agent › Which VTA?",
    `  1765090160.400  4321  4400 I ReactNativeJS: [Nav] My Agent › ${APPROVE_ROUTE}`,
    "  1765090300.500  4321  4400 I ReactNativeJS: [Nav] Tab Stack › Contacts",
  ].join("\n");
  assert.deepEqual(navLinesOf(log, 1765090000), ["Tab Stack › Contacts", "My Agent › Which VTA?", `My Agent › ${APPROVE_ROUTE}`, "Tab Stack › Contacts"]);
  assert.equal(navLinesOf(log).length, 5, "with no start, every line");
  const v = navLogVerdict(navLinesOf(log, 1765090000));
  assert.equal(v.ok, true, v.detail);
  assert.equal(v.detail, `4 [Nav] line(s) · 3 screen(s): Tab Stack › Contacts | My Agent › Which VTA? | My Agent › ${APPROVE_ROUTE} · the Approve screen's route "${APPROVE_ROUTE}" logged`);
  assert.deepEqual(v.screens, ["Tab Stack › Contacts", "My Agent › Which VTA?", `My Agent › ${APPROVE_ROUTE}`]);
  // CONTROL: a build without the screen log writes none.
  const none = navLogVerdict(navLinesOf("--------- beginning of main\n  1765090000.1 1 1 I ReactNativeJS: rooms: record members read"));
  assert.equal(none.ok, false);
  assert.match(none.detail, /no \[Nav\] line in logcat/);
  // CONTROL: lines, but not the Approve screen's (another route only, or an earlier run's lines alone).
  assert.equal(navLogVerdict(navLinesOf(log.replace(`My Agent › ${APPROVE_ROUTE}`, "My Agent › Connect an agent"), 1765090000)).ok, false);
  assert.equal(navLogVerdict(navLinesOf(log, 1765090200)).ok, false);
  assert.match(navLogVerdict(["My Agent › Connect an agent (HCP) extra"]).detail, /NOT logged/);
});

// ---------------------------------------------------------------- What it saw: every read opened

// "What <school> saw" as HcpWhatItSawView draws it: each row in its wrapper; a read that names notes is a button (the
// TouchableOpacity), its notes a sibling below it while open; other rows a plain accessible View.
const READ_A = "Read your general preferences to carry out a task you asked the agent to do, 10:05 AM";
const READ_B = "Read your general preferences to carry out a task you asked the agent to do, 10:06 AM";
const wisRow = (title, { button = true, notes = null } = {}) =>
  `<android.view.ViewGroup resource-id="" text="">` +
  `<android.view.ViewGroup resource-id="${P}HcpWhatItSawRow" text="" content-desc="${title}" clickable="${button}"><android.widget.TextView resource-id="" text="${title}"/></android.view.ViewGroup>` +
  (notes === null ? "" : `<android.view.ViewGroup resource-id="${P}HcpWhatItSawNotes" text="">${notes}</android.view.ViewGroup>`) +
  `</android.view.ViewGroup>`;
const note = (text) => `<android.view.ViewGroup resource-id="${P}HcpWhatItSawNote" text="" content-desc=""><android.widget.TextView resource-id="" text="${text}"/></android.view.ViewGroup>`;
const wisPage = (...rows) =>
  `<hierarchy><android.widget.ScrollView resource-id="${P}HcpWhatItSaw"><android.view.ViewGroup resource-id="${P}HcpWhatItSawRows" text="">${rows.join("")}</android.view.ViewGroup></android.widget.ScrollView></hierarchy>`;

test("whatItSawOf: the rows, which open, and the open read's notes under the row they belong to", () => {
  const closed = whatItSawOf(wisPage(wisRow("Connected, 10:04 AM", { button: false }), wisRow(READ_A), wisRow(READ_B)));
  assert.deepEqual(closed.rows, [
    { title: "Connected, 10:04 AM", expandable: false },
    { title: READ_A, expandable: true },
    { title: READ_B, expandable: true },
  ]);
  assert.equal(closed.open, null);
  assert.deepEqual(closed.rows.map((r) => isReadRow(r.title)), [false, true, true]);
  // The second read open: its notes, said under row 2, never row 1.
  const open = whatItSawOf(wisPage(wisRow("Connected, 10:04 AM", { button: false }), wisRow(READ_A), wisRow(READ_B, { notes: note(SUGGESTION) + note(DIRECT_NOTE) })));
  assert.deepEqual(open.open, { row: 2, texts: [SUGGESTION, DIRECT_NOTE], deleted: 0, failed: 0, loading: 0, more: false });
  // Still loading, a deleted note, a failed one, and "Show all".
  const mixed = whatItSawOf(
    wisPage(
      wisRow(READ_A, {
        notes: `<android.widget.ProgressBar class="android.widget.ProgressBar" resource-id=""/><android.widget.TextView resource-id="${P}HcpWhatItSawNoteDeleted" text="This note was deleted"/><android.widget.TextView resource-id="${P}HcpWhatItSawNoteFailed" text="Couldn't load it"/><android.view.ViewGroup resource-id="${P}HcpWhatItSawShowAll"/>`,
      }),
    ),
  );
  assert.deepEqual(mixed.open, { row: 0, texts: [], deleted: 1, failed: 1, loading: 1, more: true });
  // The open row scrolled off the top: its notes are read, the row they belong to is not on the page.
  const off = whatItSawOf(`<hierarchy><android.view.ViewGroup resource-id="">${`<android.view.ViewGroup resource-id="${P}HcpWhatItSawNotes" text="">${note(SUGGESTION)}</android.view.ViewGroup>`}</android.view.ViewGroup></hierarchy>`);
  assert.deepEqual([off.open.row, off.open.texts], [null, [SUGGESTION]]);
  // CONTROL: a note's words given as its description are read from there.
  assert.deepEqual(whatItSawOf(wisPage(wisRow(READ_A, { notes: `<android.view.ViewGroup resource-id="${P}HcpWhatItSawNote" content-desc="${SUGGESTION}"/>` }))).open.texts, [SUGGESTION]);
});

test("what-it-read-rows: every read row of each school opens to a note text; WHAT_IT_READ lines say each row's texts", () => {
  const row = (title, texts, more = {}) => ({ title, expandable: true, texts, deleted: 0, failed: 0, loading: 0, more: false, ...more });
  const schools = [
    { school: "Lincoln High School 1207-0900", rows: [row(READ_A, [SUGGESTION, DIRECT_NOTE]), row(READ_B, [DIRECT_NOTE])], error: null },
    { school: "Riverside STEM Academy 1207-0905", rows: [row(READ_A, [SUGGESTION])], error: null },
  ];
  const v = whatItReadVerdict(schools);
  assert.equal(v.ok, true, v.detail);
  assert.equal(v.detail, "Lincoln High School 1207-0900: 2 read row(s), 2 with notes · Riverside STEM Academy 1207-0905: 1 read row(s), 1 with notes");
  assert.deepEqual(whatItReadLines(schools), [
    `WHAT_IT_READ Lincoln High School 1207-0900 · "${READ_A}" · 2 note(s): "${SUGGESTION}" | "${DIRECT_NOTE}"`,
    `WHAT_IT_READ Lincoln High School 1207-0900 · "${READ_B}" · 1 note(s): "${DIRECT_NOTE}"`,
    `WHAT_IT_READ Riverside STEM Academy 1207-0905 · "${READ_A}" · 1 note(s): "${SUGGESTION}"`,
  ]);
  // CONTROL: the second read (not the first, which the old step opened alone) opens to no text: a FAIL that says why.
  const second = whatItReadVerdict([{ ...schools[0], rows: [row(READ_A, [SUGGESTION]), row(READ_B, [], { deleted: 1 })] }]);
  assert.equal(second.ok, false);
  assert.match(second.detail, /2 read row\(s\), 1 with notes · "Read your .*10:06 AM" no note text \(1 deleted\)/);
  // CONTROL: a read row that does not open, one still loading, a school with no read row, or a screen not read.
  assert.match(whatItReadVerdict([{ ...schools[0], rows: [{ ...row(READ_A, []), expandable: false }] }]).detail, /does not open/);
  assert.match(whatItReadVerdict([{ ...schools[0], rows: [row(READ_A, [], { loading: 2 })] }]).detail, /no note text \(2 still loading\)/);
  assert.equal(whatItReadVerdict([schools[0], { school: "Riverside", rows: [], error: null }]).ok, false);
  assert.equal(whatItReadVerdict([{ school: "Lincoln", rows: [], error: "What it saw not opened" }]).ok, false);
  assert.deepEqual(whatItReadLines([{ school: "Lincoln", rows: [], error: "What it saw not opened" }]), ["WHAT_IT_READ Lincoln · not read: What it saw not opened"]);
  assert.equal(whatItReadVerdict([]).ok, false);
  // Its place: after both schools' reads, in UX, needing Lincoln's read; nothing needs it.
  assert.deepEqual(NEEDS["what-it-read-rows"], ["lincoln-read"]);
  assert.ok(ROW_NAMES.indexOf("riverside-what-it-saw") < ROW_NAMES.indexOf("what-it-read-rows"));
  for (const [name, needs] of ROWS) assert.ok(!needs.includes("what-it-read-rows"), name);
});

// ---------------------------------------------------------------- RN 0.81 new architecture: children hoisted to siblings

// A View with a testID that is not accessible keeps its node, but its children follow it as siblings drawn inside its
// bounds (a real dump: AgentChatDelivery, then the "Sent" TextView with the same bounds).
const DELIVERY = `<hierarchy><android.view.ViewGroup resource-id="" bounds="[0,0][1080,2400]">
<android.view.ViewGroup resource-id="${P}AgentChatDelivery" text="" bounds="[982,1644][1049,1691]" />
<android.widget.TextView resource-id="" text="Sent" bounds="[982,1644][1049,1691]" />
<android.widget.TextView resource-id="" text="10:05" bounds="[880,1644][970,1691]" />
<android.widget.TextView resource-id="" text="no bounds" />
</android.view.ViewGroup>
<android.widget.TextView resource-id="" text="Sent later" bounds="[990,1650][1040,1680]" />
</hierarchy>`;

test("insideOf / wordsWithin: hoisted siblings drawn within the node are its; one drawn outside, or after its parent closes, is not", () => {
  const els = elementsOf(DELIVERY);
  const i = els.findIndex((e) => e.id === "AgentChatDelivery");
  assert.deepEqual([els[i].left, els[i].top, els[i].right, els[i].bottom], [982, 1644, 1049, 1691]);
  assert.deepEqual(insideOf(els, i).map((k) => els[k].text), ["Sent"]);
  assert.deepEqual(wordsWithin(els, i), ["Sent"]);
  // CONTROL: the old reader (real descendants alone) read nothing here; "10:05" (drawn beside it), the node with no
  // bounds, and the text after the parent closes (inside the bounds, but another branch) are not taken.
  assert.deepEqual(wordsUnder(DELIVERY, "AgentChatDelivery"), []);
  // Real descendants still count, with or without bounds.
  const nested = elementsOf(`<a resource-id="${P}X" bounds="[0,0][10,10]"><b text="kid"/></a><c text="beside" bounds="[20,0][30,10]"/>`);
  assert.deepEqual(wordsWithin(nested, 0), ["kid"]);
});

test("elementsOf reads a value in single quotes (UiAutomator2's form for a value that holds a double quote)", () => {
  const [e] = elementsOf(`<a resource-id="${P}X" content-desc='What "Lincoln High School" read' text="it&apos;s" bounds="[1,2][3,4]"/>`);
  assert.equal(e.desc, 'What "Lincoln High School" read');
  assert.equal(e.text, "it's");
  assert.equal(e.id, "X");
  assert.deepEqual([e.left, e.top, e.right, e.bottom], [1, 2, 3, 4]);
});

test("approveScreenOf: each line's words hoisted beside it are read; the next line's (outside its bounds) are not", () => {
  const xml = `<hierarchy><android.view.ViewGroup resource-id="" bounds="[0,0][1080,2400]">
<android.view.ViewGroup resource-id="${P}HcpApprove" text="" bounds="[0,275][1080,2196]" />
<android.widget.TextView resource-id="" text="Let “Lincoln High School 1207-0900” read your profile?" bounds="[40,300][1040,400]" />
<android.view.ViewGroup resource-id="${P}HcpApproveWants" text="" content-desc="" bounds="[40,420][1040,560]" />
<android.widget.TextView resource-id="" text="“Lincoln High School 1207-0900” says it wants: Carry out a task you asked the agent to do" bounds="[100,430][1000,550]" />
<android.view.ViewGroup resource-id="${P}HcpApproveReads" text="" content-desc="" bounds="[40,580][1040,700]" />
<android.widget.TextView resource-id="" text="Reads: general preferences" bounds="[100,590][1000,690]" />
<android.view.ViewGroup resource-id="${P}HcpApproveUntil" text="" content-desc="" bounds="[40,720][1040,840]" />
<android.widget.TextView resource-id="" text="For: 2 hours" bounds="[100,730][1000,830]" />
<android.view.ViewGroup resource-id="${P}HcpConnectNameUnverified" text="" bounds="[40,860][1040,960]" />
<android.widget.TextView resource-id="" text="${READER_NAME_UNCHECKED.replace("'", "&apos;")}" bounds="[60,870][1020,950]" />
</android.view.ViewGroup></hierarchy>`;
  assert.deepEqual(approveScreenOf(xml), {
    shown: true,
    title: "Let “Lincoln High School 1207-0900” read your profile?",
    wants: "“Lincoln High School 1207-0900” says it wants: Carry out a task you asked the agent to do",
    reads: "Reads: general preferences",
    until: "For: 2 hours",
    unchecked: READER_NAME_UNCHECKED,
  });
  // CONTROL: a line's description, where it has one, is still its words (the accessible shape).
  assert.equal(approveScreenOf(xml.replace(`resource-id="${P}HcpApproveReads" text="" content-desc=""`, `resource-id="${P}HcpApproveReads" text="" content-desc="Reads: your name"`)).reads, "Reads: your name");
});

test("requestRowsOf: a card's words hoisted beside it are read; the next card's are not", () => {
  const [a, b] = SCHOOL_NAMES.map((s) => s.name);
  const xml = `<hierarchy><android.widget.ScrollView resource-id="${P}Requests" bounds="[0,200][1080,2200]"><android.view.ViewGroup resource-id="${P}RequestsEarlier" bounds="[0,200][1080,2200]">
<android.view.ViewGroup resource-id="${P}MemoryAccessRequestDone_a1" text="" bounds="[40,300][1040,600]" />
<android.widget.TextView resource-id="${P}RequestAsks" text="${a}" bounds="[60,320][1000,380]" />
<android.widget.TextView resource-id="" text="Approved" bounds="[60,500][300,560]" />
<android.view.ViewGroup resource-id="${P}MemoryAccessRequestDone_b2" text="" bounds="[40,620][1040,920]" />
<android.widget.TextView resource-id="${P}RequestAsks" text="${b}" bounds="[60,640][1000,700]" />
<android.widget.TextView resource-id="" text="Declined" bounds="[60,820][300,880]" />
</android.view.ViewGroup></android.widget.ScrollView></hierarchy>`;
  const rows = requestRowsOf(xml);
  // Each drawn inside RequestsEarlier's bounds (its hoisted siblings), with no "Earlier" heading on this page.
  assert.deepEqual(rows, [
    { id: "MemoryAccessRequestDone_a1", words: [a, "Approved"], earlier: true, heading: false },
    { id: "MemoryAccessRequestDone_b2", words: [b, "Declined"], earlier: true, heading: false },
  ]);
  // CONTROL: Riverside's "Declined" (drawn below Lincoln's card) is not Lincoln's: Lincoln passes, Riverside fails.
  const v = requestsRowsVerdict(rows, SCHOOL_NAMES);
  assert.equal(v.ok, false);
  assert.match(v.detail, /Lincoln High School 1207-0900: 1 row\(s\), NOT under Earlier, marked Approved · Riverside STEM Academy 1207-0905: 1 row\(s\), 1 saying Declined\/Denied/);
});

const hoistedWis = ({ spinner = false, spinnerOutside = false } = {}) => `<hierarchy><android.widget.ScrollView resource-id="${P}HcpWhatItSaw" bounds="[0,200][1080,2200]"><android.view.ViewGroup resource-id="${P}HcpWhatItSawRows" text="" bounds="[0,200][1080,2200]">
<android.view.ViewGroup resource-id="" text="" bounds="[0,300][1080,1100]">
<android.view.ViewGroup resource-id="${P}HcpWhatItSawRow" text="" content-desc="${READ_A}" clickable="true" bounds="[0,300][1080,450]" />
<android.view.ViewGroup resource-id="${P}HcpWhatItSawNotes" text="" bounds="[40,460][1040,1000]" />
<android.view.ViewGroup resource-id="${P}HcpWhatItSawNote" text="" content-desc="" bounds="[40,460][1040,600]" />
<android.widget.TextView resource-id="" text="${SUGGESTION}" bounds="[60,470][1020,590]" />
<android.view.ViewGroup resource-id="${P}HcpWhatItSawNote" text="" content-desc="" bounds="[40,610][1040,750]" />
<android.widget.TextView resource-id="" text="${DIRECT_NOTE}" bounds="[60,620][1020,740]" />
${spinner ? `<android.widget.ProgressBar class="android.widget.ProgressBar" resource-id="" bounds="[500,760][580,840]" />` : ""}
${spinnerOutside ? `<android.widget.ProgressBar class="android.widget.ProgressBar" resource-id="" bounds="[500,1020][580,1090]" />` : ""}
</android.view.ViewGroup>
</android.view.ViewGroup></android.widget.ScrollView></hierarchy>`;

test("whatItSawOf: notes and spinners hoisted beside the notes' View are found, each note with its own text", () => {
  assert.deepEqual(whatItSawOf(hoistedWis()).open, { row: 0, texts: [SUGGESTION, DIRECT_NOTE], deleted: 0, failed: 0, loading: 0, more: false });
  // The spinner within the notes' bounds is a note still loading (openRead waits on it).
  assert.equal(whatItSawOf(hoistedWis({ spinner: true })).open.loading, 1);
  // CONTROL: a spinner drawn outside the notes' bounds is not theirs.
  assert.equal(whatItSawOf(hoistedWis({ spinnerOutside: true })).open.loading, 0);
});

test("suggestionOrderOf: the card is found by its words hoisted beside it; an earlier card's are not taken for them", () => {
  const xml = `<hierarchy><android.view.ViewGroup resource-id="${P}AgentChat" bounds="[0,0][1080,2400]">
<android.view.ViewGroup resource-id="${P}AgentChatSuggestion" bounds="[40,800][1040,1100]" />
<android.widget.TextView resource-id="${P}AgentChatSuggestionText" text="Grade: 9th grade." bounds="[60,820][1000,920]" />
<android.view.ViewGroup resource-id="${P}AgentChatMessage" content-desc="${CHAT_ANSWER}, 10:05" bounds="[40,1300][900,1450]" />
<android.view.ViewGroup resource-id="${P}AgentChatSuggestion" bounds="[40,1500][1040,1800]" />
<android.widget.TextView resource-id="${P}AgentChatSuggestionText" text="${SUGGESTION}" bounds="[60,1520][1000,1620]" />
</android.view.ViewGroup></hierarchy>`;
  const order = suggestionOrderOf(xml, CHAT_ANSWER, SUGGESTION);
  assert.deepEqual(order.card, { top: 1500, bottom: 1800 }, "the card holding the suggestion, not the first card");
  assert.equal(suggestionAfterReplyVerdict(order).ok, true);
  // CONTROL: the first card's words are its own only (the suggestion's text, drawn below it, is not taken).
  const els = elementsOf(xml);
  assert.deepEqual(wordsWithin(els, els.findIndex((e) => e.id === "AgentChatSuggestion")), ["Grade: 9th grade."]);
});

// ---------------------------------------------------------------- the plugin's results, said as they came

const SUGGESTED = "Suggested to the person; nothing is saved until they tap Add on their phone.";
const NOT_SENT_RESULT = "The note could not be sent: this agent is not paired with a phone.";
const turnLog = (...lines) => lines.map((l) => `[fake-claude] 2000-01-01T00:00:00.000Z ${l}`).join("\n");

test("chat-reply quotes suggest_note's own result; chat-suggestion says when the plugin did not send the card", () => {
  const sent = turnLog(`suggest_note result: ${SUGGESTED}`, "tools used: suggest_note");
  const reply = chatReplyVerdict({ reply: `${CHAT_ANSWER}, 10:05`, seconds: 12 }, sent);
  assert.equal(reply.ok, true);
  assert.match(reply.detail, new RegExp(`suggest_note result: "${SUGGESTED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"$`));
  assert.match(chatReplyVerdict({ reply: "x", seconds: 1 }, "").detail, /suggest_note result: not called$/);
  assert.deepEqual(chatReplyVerdict({ error: "no reply in 180 s" }, sent), { ok: false, detail: "no reply in 180 s" });
  // The plugin could not send it: said as the plugin's, with its words, not "card false".
  const notSent = chatSuggestionVerdict({ reply: "x", suggestion: false, suggestionText: null }, turnLog(`suggest_note result: ${NOT_SENT_RESULT}`), SUGGESTION);
  assert.equal(notSent.ok, false);
  assert.ok(notSent.detail.startsWith(SUGGEST_NOT_SENT), notSent.detail);
  assert.equal(SUGGEST_NOT_SENT, "the plugin did not send it (daemon turn without the phone connection; needs plugin fork #138 or later)");
  assert.match(chatSuggestionVerdict({}, turnLog("suggest_note result: could not be sent"), SUGGESTION).detail, /needs plugin fork #138/);
  // CONTROL: a sent suggestion with its card passes; without the card it fails as before ("card false").
  assert.equal(chatSuggestionVerdict({ suggestion: true, suggestionText: SUGGESTION }, sent, SUGGESTION).ok, true);
  const noCard = chatSuggestionVerdict({ suggestion: false, suggestionText: null }, sent, SUGGESTION);
  assert.equal(noCard.ok, false);
  assert.match(noCard.detail, /^card false/);
});

test("chat-turn-tools: suggest_note judged; reply or inbox offered in a daemon turn flagged as a pre-#138 binary", () => {
  const old = turnToolsVerdict(turnLog("tools offered by vta-memory: inbox,memory_get,memory_recall,reply,suggest_note"));
  assert.equal(old.ok, true, "recorded, not judged");
  assert.match(old.detail, new RegExp(`reply/inbox offered in a DAEMON turn: ${PRE_138}$`));
  assert.equal(PRE_138, "a pre-#138 plugin binary");
  assert.match(turnToolsVerdict(turnLog("tools offered by vta-memory: inbox,suggest_note")).detail, /pre-#138/);
  // CONTROL: a daemon turn without them is not flagged; without suggest_note it fails; no line, no verdict.
  const now = turnToolsVerdict(turnLog("tools offered by vta-memory: memory_get,memory_recall,suggest_note"));
  assert.equal(now.ok, true);
  assert.equal(now.detail, "suggest_note offered · reply not offered · inbox not offered · 3 tool(s)");
  assert.equal(turnToolsVerdict(turnLog("tools offered by vta-memory: memory_get")).ok, false);
  assert.deepEqual(turnToolsVerdict(""), { ok: false, detail: "no tools line in the stand-in's log" });
});

test("recall rows: a recall of 0 items is said; recall-room-private says the stand-in's tool choice", () => {
  const found = turnLog(
    'memory_recall result: { "contextId": "ctx-1", "count": 1, "memories": [ { "key": "k1", "source": { "kind": "room" } } ] }',
    "memory_recall count: 1",
    `memory_get room item k1: 1 homework line(s): ${HOMEWORK}`,
    "tools used: memory_recall → memory_get",
  );
  const ok = recallPrivateVerdict(`Stand-in Tutor: from your rooms: ${HOMEWORK}`, found, HOMEWORK);
  assert.equal(ok.ok, true, ok.detail);
  assert.match(ok.detail, /^recall returned the homework · chat ".*" · stand-in: memory_recall → memory_get \(a real model may choose differently\)$/);
  assert.doesNotMatch(ok.detail, /0 items/);
  // Recall returned nothing: said as such.
  const zero = turnLog('memory_recall result: { "contextId": "ctx-1", "count": 0, "memories": [] }', "memory_recall count: 0", "tools used: memory_recall");
  const z = recallPrivateVerdict("Stand-in Tutor: from your rooms: nothing about homework found.", zero, HOMEWORK);
  assert.equal(z.ok, false);
  assert.match(z.detail, /^recall did not return it \(recall returned 0 items\) · .* · stand-in: memory_recall \(a real model/);
  // CONTROL: items that did not hold it are not "0 items"; an older log with no tools line still says the stand-in's path.
  const other = recallPrivateVerdict("x", turnLog('memory_recall result: { "count": 2 }', "memory_recall count: 2"), HOMEWORK);
  assert.doesNotMatch(other.detail, /0 items/);
  assert.match(other.detail, /did not return it: result: \{ "count": 2 \}/);
  assert.match(other.detail, /stand-in: memory_recall → memory_get \(a real model may choose differently\)$/);
  assert.match(recallPrivateVerdict(null, "", HOMEWORK).detail, /^recall not called/);
  // codex-recalls-granted: the same, with its provider line.
  const provider = "[fake-codex] t provider codex · exec yes · --ignore-user-config yes · sandbox read-only · prompt stdin · mcp servers in line: vta-memory";
  assert.equal(codexRecallVerdict(`Stand-in Tutor (codex): from your rooms: ${HOMEWORK}`, `${provider}\n${found}`, HOMEWORK).ok, true);
  const cz = codexRecallVerdict("Stand-in Tutor (codex): from your rooms: nothing about homework found.", `${provider}\n${zero}`, HOMEWORK);
  assert.equal(cz.ok, false);
  assert.match(cz.detail, /fake codex: provider codex · recall did not return it \(recall returned 0 items\)$/);
  assert.equal(codexRecallVerdict(`x ${HOMEWORK}`, found, HOMEWORK).ok, false, "no codex turn");
});

// ---------------------------------------------------------------- the guide's steps (the demo runbook, 7 Dec)

test("guide rows: each in its chapter, needing what it reads; the flags' rows SKIP with their reasons", () => {
  const at = (n) => ROW_NAMES.indexOf(n);
  for (const [a, b] of [
    ["build-version", "join-student"],
    ["tutor-pair", "pair-plain-refused"],
    ["pair-force-ok", "tutor-connected"],
    ["profile-note-listed", "chat-reply-name"],
    ["chat-note-added-name", "profile-note-direct"],
    ["profile-note-direct", "profile-notes-once"],
    ["profile-notes-once", "chat-channel-reply"],
    ["chat-channel-suggestion", "lincoln-ask"],
    ["serve-up", "room-session-up"],
    ["teacher-post", "teacher-post-is-hers"],
    ["recall-room-private", "recall-room-private-channel"],
    ["recall-room-private-channel", "ux-requests-own-agent"],
    ["ux-requests-own-agent", "codex-daemon-up"],
  ])
    assert.ok(at(a) < at(b), `${a} before ${b}`);
  assert.deepEqual(NEEDS["profile-notes-once"], ["chat-note-added", "chat-note-added-name"]);
  assert.deepEqual(NEEDS["chat-note-added-name"], ["chat-suggestion-name"]);
  assert.deepEqual(NEEDS["teacher-post-is-hers"], ["teacher-post"]);
  // The form rows no longer need the hand-typed note: formNotesSkip decides at run time.
  assert.deepEqual(NEEDS["lincoln-form-filled"], ["lincoln-read"]);
  assert.deepEqual(NEEDS["riverside-form-filled"], ["riverside-read"]);
  for (const [name, needs] of ROWS) assert.ok(!needs.includes("profile-note-direct"), `${name} needs the fallback`);
  // Off by default: CLASSROOM_PAIR_FORCE and CLASSROOM_ROOM_SESSION.
  assert.equal(pairForceOn({}), false);
  assert.equal(pairForceOn({ CLASSROOM_PAIR_FORCE: "1" }), true);
  assert.match(PAIR_FORCE_OFF, /writes to the student lab runner/);
  assert.equal(roomSessionOn({}), false);
  assert.equal(roomSessionOn({ CLASSROOM_ROOM_SESSION: "1" }), true);
});

test("tutor-name-teacher: SKIPped as expected until the upstream room-profile fix is released, saying what showed", () => {
  assert.equal(ROOM_NAMES_RELEASED, false);
  assert.equal(ROOM_NAMES_SKIP, "expected until the upstream room-profile fix is released (VTA after 0.99.0)");
  assert.equal(tutorNameTeacherSkip({ author: "Member …k3xq" }), `${ROOM_NAMES_SKIP} · the teacher's phone shows the reply's author as "Member …k3xq"`);
  assert.match(tutorNameTeacherSkip(undefined), /\(no reply read\)/);
  // Flipped: no skip, the row judges.
  assert.equal(tutorNameTeacherSkip({ author: "x" }, true), undefined);
});

const P2 = "com.ariesbifold:id/";
const donePage = (unchecked) => `<hierarchy>
${unchecked === null ? "" : `<android.view.ViewGroup resource-id="${P2}HcpConnectNameUnverified" text=""><android.widget.TextView resource-id="" text="${unchecked}"/></android.view.ViewGroup>`}
<android.view.ViewGroup resource-id="${P2}ConnectConnected" text=""><android.widget.TextView resource-id="" text="Connected"/></android.view.ViewGroup></hierarchy>`;

test("ux-approve-claim-line reads the Done screen too: the same unchecked line, where it was read", () => {
  const done = doneScreenOf(donePage(READER_NAME_UNCHECKED.replace("'", "&apos;")));
  assert.deepEqual([done.shown, done.unchecked], [true, READER_NAME_UNCHECKED]);
  const school = "Lincoln High School 1207-0900";
  const visit = { school, shown: true, title: `Let “${school}” read your profile?`, unchecked: READER_NAME_UNCHECKED };
  const v = approveClaimLineVerdict([{ ...visit, doneShown: true, doneUnchecked: done.unchecked }]);
  assert.equal(v.ok, true, v.detail);
  assert.match(v.detail, /· Done: the unchecked line shown/);
  // CONTROL: Done drawn without the line fails it; Done not read is said, not judged.
  const none = doneScreenOf(donePage(null));
  assert.deepEqual([none.shown, none.unchecked], [true, ""]);
  const bad = approveClaimLineVerdict([{ ...visit, doneShown: true, doneUnchecked: none.unchecked }]);
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /Done: NO unchecked line/);
  const notRead = approveClaimLineVerdict([{ ...visit, doneShown: false, doneUnchecked: "" }]);
  assert.equal(notRead.ok, true);
  assert.match(notRead.detail, /Done not read/);
  assert.equal(doneScreenOf("").shown, false);
});

const waitingRow = (handle, words) =>
  `<android.view.ViewGroup resource-id="${P2}MemoryAccessRequest_${handle}" text=""><android.widget.Button resource-id="${P2}MemoryAccessRequest" text="" content-desc="${words}"/></android.view.ViewGroup>`;
const waitingPage = (...rows) => `<hierarchy><android.widget.ScrollView resource-id="${P2}Requests"><android.view.ViewGroup resource-id="${P2}RequestsWaiting">${rows.join("")}</android.view.ViewGroup></android.widget.ScrollView></hierarchy>`;

test("ux-requests-own-agent (#1763): Requests says '<name> (your AI agent)', never 'Agent …' or 'Unnamed reader'", () => {
  assert.equal(ownAgentAsks("Tutor"), "Tutor (your AI agent) asks to read your profile");
  const good = requestRowsOf(waitingPage(waitingRow("t1", "Tutor (your AI agent) asks to read your profile, AI agent, Expires in 9 min")));
  const v = ownAgentRequestVerdict(good, "Tutor", { approve: { shown: true, title: "Let “Tutor” read your profile?" }, declined: true });
  assert.equal(v.ok, true, v.detail);
  assert.match(v.detail, /"Tutor \(your AI agent\) asks to read your profile" shown .* declined$/);
  // CONTROLS: an older build's words, the neutral "Someone asks", or "Unnamed reader" on the Approve screen.
  for (const words of ["Agent …k3xq asks to read your profile, Expires in 9 min", "Someone asks to read your profile, Expires in 9 min", "Unnamed reader, Expires in 9 min"]) {
    const old = ownAgentRequestVerdict(requestRowsOf(waitingPage(waitingRow("t1", words))), "Tutor");
    assert.equal(old.ok, false, words);
    assert.match(old.detail, /NO row says/);
  }
  assert.equal(ownAgentRequestVerdict(good, "Tutor", { approve: { shown: true, title: "Let “Unnamed reader” read your profile?" } }).ok, false);
  // CONTROL: Tutor's row named, and another waiting row still says "Agent …": the phone named one request, not all.
  const mixed = ownAgentRequestVerdict(requestRowsOf(waitingPage(waitingRow("t1", "Tutor (your AI agent) asks to read your profile"), waitingRow("t2", "Agent …k3xq asks to read your profile"))), "Tutor");
  assert.equal(mixed.ok, false);
  assert.match(mixed.detail, /1 waiting row\(s\) with "Agent …"/);
  // A decided row (Done_) is not the waiting request.
  assert.equal(ownAgentRequestVerdict([{ id: "MemoryAccessRequestDone_x", words: ["Tutor (your AI agent) asks to read your profile"] }], "Tutor").ok, false);
  // The SKIP reasons, from the stand-in's log: only approval-needed or waiting can have put a request at the VTA.
  assert.equal(ownAgentRequestSkip({ contextStatus: "approval-needed" }), undefined);
  assert.equal(ownAgentRequestSkip({ contextStatus: "waiting" }), undefined);
  assert.match(ownAgentRequestSkip({ contextStatus: "unavailable", contextText: "This agent has no HCP Context Client." }), /has no HCP side/);
  assert.match(ownAgentRequestSkip({ contextStatus: "not-offered" }), /without the hcp feature/);
  assert.match(ownAgentRequestSkip({ contextStatus: "unavailable", contextText: "The person's context could not be reached. Try again later." }), /answered unavailable "The person's context/);
  assert.equal(ownAgentRequestSkip({ contextStatus: null }), null, "no context_query line: a failure, not a skip");
  const t = turnLogOf("[channel-claude] t context_query status: approval-needed\n[channel-claude] t context_query text: The person must approve\n[channel-claude] t context_query match number: 4821");
  assert.deepEqual([t.contextStatus, t.contextText, t.contextNumber], ["approval-needed", "The person must approve", "4821"]);
});

const cardXml = (cards) =>
  `<hierarchy>${cards
    .map(
      ({ text, top, outcome, add }) =>
        `<android.view.ViewGroup resource-id="${P2}AgentChatSuggestion" bounds="[40,${top}][1040,${top + 300}]"><android.widget.TextView resource-id="${P2}AgentChatSuggestionText" text="${text.replace("'", "&apos;")}" bounds="[60,${top + 20}][1000,${top + 120}]"/>${outcome ? `<android.widget.TextView resource-id="${P2}AgentChatSuggestionOutcome" text="${outcome}" bounds="[60,${top + 200}][1000,${top + 260}]"/>` : ""}${add ? `<android.widget.Button resource-id="${P2}AgentChatSuggestionAdd" text="Add" bounds="[60,${top + 200}][300,${top + 260}]"/>` : ""}</android.view.ViewGroup>`,
    )
    .join("")}</hierarchy>`;

test("CH2 notes: each card by its words, the fallback only where no suggestion came, the guide's 'exactly once'", () => {
  const xml = cardXml([
    { text: SUGGESTIONS[1], top: 1500, add: true },
    { text: SUGGESTIONS[0], top: 900, outcome: "Added. It's under Notes about you." },
  ]);
  const second = suggestionCardOf(xml, SUGGESTIONS[1]);
  assert.deepEqual([second.shown, second.addable, second.outcome, second.top], [true, true, null, 1500]);
  const first = suggestionCardOf(xml, SUGGESTIONS[0]);
  assert.deepEqual([first.shown, first.addable, first.outcome], [true, false, "Added. It's under Notes about you."]);
  assert.equal(suggestionCardOf(xml, "another note").shown, false);
  assert.equal(suggestionCardsOf(cardXml([{ text: SUGGESTION, top: 100 }, { text: SUGGESTION, top: 600, add: true }]), SUGGESTION).length, 2);
  // The fallback: nothing when both suggestions came; only the missing one otherwise.
  assert.match(directNotesPlan(SUGGESTIONS, [true, true]).skip, /^not needed/);
  assert.deepEqual(directNotesPlan(SUGGESTIONS, [true, false]), { add: [SUGGESTIONS[1]], skip: undefined });
  // The form rows: SKIP while a note is on neither path.
  assert.equal(formNotesSkip(SUGGESTIONS, [true, true], [false, false]), undefined);
  assert.equal(formNotesSkip(SUGGESTIONS, [true, false], [false, true]), undefined);
  assert.match(formNotesSkip(SUGGESTIONS, [true, false], [false, false]), /lacks 1 of the run's 2 notes/);
  // Exactly once each, nothing else.
  const label = (t) => `Delete, ${t}`;
  assert.equal(profileNotesOnceVerdict(SUGGESTIONS.map(label), SUGGESTIONS).ok, true);
  const twice = profileNotesOnceVerdict([...SUGGESTIONS, SUGGESTIONS[0]].map(label), SUGGESTIONS);
  assert.equal(twice.ok, false);
  assert.match(twice.detail, /×2/);
  const typed = profileNotesOnceVerdict([...SUGGESTIONS, "Name: Sam Rivera."].map(label), SUGGESTIONS);
  assert.equal(typed.ok, false);
  assert.match(typed.detail, /1 other note/);
  assert.equal(profileNotesOnceVerdict([label(SUGGESTIONS[0])], SUGGESTIONS).ok, false);
});

test("the school forms fill from Tutor's two first-person notes (the site's rules); a model's field is judged by its source", () => {
  const read = { phase: "approved", grant: { id: "g" }, answers: [{ question: "q", texts: [...SUGGESTIONS], isError: false }] };
  const lincoln = formOf(read, { fields: ["name", "grade", "courses"] });
  assert.deepEqual(Object.fromEntries(lincoln.map((f) => [f.name, f.value])), { name: "Sam Rivera", grade: "10", courses: "Algebra II (A) and Biology (B+)" });
  const riverside = formOf(read, { fields: ["name", "grade", "activities", "awards"] });
  assert.deepEqual(Object.fromEntries(riverside.map((f) => [f.name, f.value])), { name: "Sam Rivera", grade: "10", activities: "violin in the school orchestra", awards: "first place at the regional science fair" });
  for (const fields of [lincoln, riverside]) {
    const state = { ...read, fields };
    assert.equal(formFilled(state, fields.map((f) => f.name)).ok, true);
    assert.equal(formSources(state, SUGGESTIONS).ok, true);
  }
  // A model's value may reword its note: only its source (a verbatim note) is checked. A rules value must be in it.
  const model = { ...read, by: "model", fields: [{ name: "name", value: "Sam R.", source: SUGGESTIONS[1], by: "model" }] };
  assert.equal(formFilled(model, ["name"]).ok, true);
  assert.equal(formSources(model, SUGGESTIONS).ok, true);
  const rules = { ...read, fields: [{ name: "name", value: "Sam R.", source: SUGGESTIONS[1], by: "rules" }] };
  assert.match(formFilled(rules, ["name"]).detail, /not from its note: name/);
  const reworded = { ...model, fields: [{ ...model.fields[0], source: "Sam's name is Sam Rivera" }] };
  assert.equal(formSources(reworded, SUGGESTIONS).ok, false);
  // CONTROL: a form the model is still filling is not settled, and fails.
  // (hasRead: an answer to each of the site's two questions.)
  const both = { ...read, answers: [...read.answers, { question: "q2", texts: [], isError: false }] };
  assert.equal(formSettled({ ...both, filling: true }), false);
  assert.equal(formSettled({ ...both, filling: false }), true);
  assert.equal(formSettled(both), true, "a site without a model says no filling");
  const still = formFilled({ ...model, filling: true }, ["name"]);
  assert.equal(still.ok, false);
  assert.match(still.detail, /still filling/);
});

test("teacher-post-is-hers, pair --force, build-version", () => {
  assert.equal(ownPostVerdict({ actingAs: "did:webvh:a", author: null, cmp: "no author label (taken as mine)" }).ok, true);
  const member = ownPostVerdict({ actingAs: "did:webvh:Qm1:x", author: "did:scid:vh:1:Qm1", cmp: "same SCID, two forms" });
  assert.equal(member.ok, false);
  assert.match(member.detail, /same SCID, two forms/);
  assert.equal(ownPostVerdict({ error: "no sheet" }).ok, false);
  assert.equal(ownPostVerdict(null).ok, false);
  // A plain pair into a paired home stops with the plugin's words; one that prints a link, or exits 0, does not pass.
  const refused = `Error: this machine already has a finished pairing with did:webvh:x (the agent Tutor). Pairing again would give it a new key…`;
  assert.equal(plainPairRefusedVerdict({ code: 1, text: refused, timedOut: false }).ok, true);
  assert.equal(plainPairRefusedVerdict({ code: null, text: "https://link.trustoverip.org/t#_from=x", timedOut: true }).ok, false);
  assert.equal(plainPairRefusedVerdict({ code: 0, text: refused, timedOut: false }).ok, false);
  // CONTROL: the words, then a link anyway (a pairing started over the finished one), fail it.
  const linked = plainPairRefusedVerdict({ code: 1, text: `${refused}\nhttps://link.trustoverip.org/t#_from=x`, timedOut: false });
  assert.equal(linked.ok, false);
  assert.match(linked.detail, /a link was printed/);
  assert.equal(ALREADY_PAIRED, "already has a finished pairing");
  const forced = { outcome: "paired", force: true, fingerprintTouches: 1, agentDid: "did:key:z6MkNew" };
  assert.equal(pairForceVerdict(forced, "did:key:z6MkOld").ok, true);
  assert.equal(pairForceVerdict(forced, "did:key:z6MkNew").ok, false, "the same key is no new pairing");
  assert.equal(pairForceVerdict({ ...forced, force: false }, "did:key:z6MkOld").ok, false);
  // Settings' version line: the update compared; with none, the build.
  assert.deepEqual(versionOf("Version 1.0.0 Build (283) · Update 283.64"), { version: "1.0.0", build: "283", update: "283.64" });
  assert.equal(olderRelease("283.9", "283.64"), true);
  assert.equal(olderRelease("283.64", "283.64"), false);
  assert.equal(olderRelease("284.1", "283.64"), false);
  assert.equal(MIN_UPDATE, "283.64");
  const ok = buildVersionVerdict([{ role: "student", label: "Version 1.0.0 Build (283) · Update 283.65" }, { role: "teacher", label: "Version 1.0.0 Build (284)" }]);
  assert.equal(ok.ok, true, ok.detail);
  const old = buildVersionVerdict([{ role: "student", label: "Version 1.0.0 Build (283) · Update 283.7" }]);
  assert.equal(old.ok, false);
  assert.match(old.detail, /OLDER than 283\.64/);
  assert.equal(buildVersionVerdict([{ role: "student", label: "Version 1.0.0 Build (282)" }]).ok, false);
  assert.match(buildVersionVerdict([{ role: "student", label: "Version 1.0.0 Build (283)" }]).detail, /not judged/);
  assert.equal(buildVersionVerdict([{ role: "student", label: null, error: "no Settings" }]).ok, false);
});

// ---------------------------------------------------------------- run 1207-1332's four leg misreads

test("build-version: a Test build's line is recorded, not judged; a store build or an update still is", () => {
  const test2 = buildVersionVerdict([{ role: "student", label: "Version 0.1.0 Build (4)" }, { role: "teacher", label: "Version 0.1.0 Build (4)" }]);
  assert.equal(TEST_BUILD_VERSION, "0.1.0");
  assert.match(test2.skip, /^not judged: a Test build/);
  assert.match(test2.skip, /student: "Version 0\.1\.0 Build \(4\)"/);
  // Beside a store build, the store build is judged.
  const mixed = buildVersionVerdict([{ role: "student", label: "Version 1.0.0 Build (283) · Update 283.65" }, { role: "teacher", label: "Version 0.1.0 Build (4)" }]);
  assert.equal(mixed.ok, true, mixed.detail);
  assert.equal(mixed.skip, undefined);
  // CONTROL: a Test build with an older update installed is judged on the update, and fails.
  const updated = buildVersionVerdict([{ role: "student", label: "Version 0.1.0 Build (4) · Update 283.7" }]);
  assert.equal(updated.ok, false);
  assert.match(updated.detail, /OLDER than 283\.64/);
  // CONTROL: a store build below 283 still fails.
  assert.equal(buildVersionVerdict([{ role: "student", label: "Version 1.0.0 Build (4)" }]).ok, false);
});

test("requestRowsOf: a card drawn inside Earlier counts as under it, though a shallower node ends the tree walk first", () => {
  const [a, b] = SCHOOL_NAMES.map((s) => s.name);
  // Run 1207-1332's shape: the section's own node (children hoisted), its heading, Riverside's card; then a shallower
  // wrapper, and Lincoln's card, drawn inside the section's bounds. The waiting card above the section is the control.
  const xml = `<hierarchy><android.widget.ScrollView resource-id="${P}Requests" bounds="[0,200][1080,2200]">
<android.view.ViewGroup resource-id="" bounds="[0,200][1080,1300]">
<android.view.ViewGroup resource-id="${P}MemoryAccessRequest_w0" text="" bounds="[40,300][1040,640]" />
<android.widget.TextView resource-id="" text="Someone asks to read your profile" bounds="[60,320][1000,380]" />
<android.view.ViewGroup resource-id="${P}RequestsEarlier" text="" bounds="[0,756][1080,1826]" />
<android.widget.TextView resource-id="" text="Earlier" bounds="[40,770][300,830]" />
<android.view.ViewGroup resource-id="${P}MemoryAccessRequestDone_b2" text="" bounds="[40,845][1040,1320]" />
<android.widget.TextView resource-id="${P}RequestAsks" text="${b}" bounds="[60,860][1000,920]" />
<android.widget.TextView resource-id="" text="Approved" bounds="[60,1131][300,1191]" />
</android.view.ViewGroup>
<android.view.ViewGroup resource-id="" bounds="[0,1340][1080,1830]">
<android.view.ViewGroup resource-id="${P}MemoryAccessRequestDone_a1" text="" bounds="[40,1351][1040,1826]" />
<android.widget.TextView resource-id="${P}RequestAsks" text="${a}" bounds="[60,1370][1000,1430]" />
<android.widget.TextView resource-id="" text="Approved" bounds="[60,1637][300,1697]" />
</android.view.ViewGroup>
</android.widget.ScrollView></hierarchy>`;
  const rows = requestRowsOf(xml);
  assert.deepEqual(
    rows.map((r) => [r.id, r.earlier, r.heading]),
    [
      ["MemoryAccessRequest_w0", false, false],
      ["MemoryAccessRequestDone_b2", true, true],
      ["MemoryAccessRequestDone_a1", true, true],
    ],
  );
  const v = requestsRowsVerdict(rows, SCHOOL_NAMES);
  assert.equal(v.ok, true, v.detail);
  // CONTROL: the same page with no "Earlier" heading drawn fails, and names the school.
  const bare = requestsRowsVerdict(requestRowsOf(xml.replace('text="Earlier"', 'text=""')), SCHOOL_NAMES);
  assert.equal(bare.ok, false);
  assert.match(bare.detail, /Lincoln High School 1207-0900: 1 row\(s\), NOT under Earlier/);
});

test("openSuggestionCards: a new card is counted though the same text's added card scrolls off", () => {
  // Before: the daemon path's card, added. After: the channel path's new card; the added one scrolled off (run 1207-1332).
  const before = cardXml([{ text: SUGGESTIONS[0], top: 900, outcome: "Added. It's under Notes about you." }]);
  const after = cardXml([{ text: SUGGESTIONS[0], top: 1417, add: true }]);
  assert.equal(openSuggestionCards(before, SUGGESTIONS[0]), 0);
  assert.equal(openSuggestionCards(after, SUGGESTIONS[0]), 1);
  assert.ok(openSuggestionCards(after, SUGGESTIONS[0]) > openSuggestionCards(before, SUGGESTIONS[0]));
  // CONTROL: counting every card with the text, as before, sees no new one here.
  assert.equal(suggestionCardsOf(after, SUGGESTIONS[0]).length > suggestionCardsOf(before, SUGGESTIONS[0]).length, false);
  // CONTROL: nothing new arrived: an added card alone is not counted.
  assert.equal(openSuggestionCards(cardXml([{ text: SUGGESTIONS[0], top: 300, outcome: "Added." }, { text: SUGGESTIONS[1], top: 900, add: true }]), SUGGESTIONS[0]), 0);
});

test("requestsLogLines: #1763's lines from a logcat dump, from their prefix on, the last few", () => {
  const dump = [
    "12-07 14:20:01.000  1234  1300 I ReactNativeJS: [Nav] Requests",
    "12-07 14:20:02.000  1234  1300 I ReactNativeJS: [TrustTasks:Requests] waiting request matched no binding (bindings held: 0)",
    "12-07 14:21:02.000  1234  1300 I ReactNativeJS: [TrustTasks:Requests] waiting request matched a binding (bindings held: 1)",
  ].join("\n");
  assert.deepEqual(requestsLogLines(dump), [
    "[TrustTasks:Requests] waiting request matched no binding (bindings held: 0)",
    "[TrustTasks:Requests] waiting request matched a binding (bindings held: 1)",
  ]);
  assert.deepEqual(requestsLogLines(dump, 1), ["[TrustTasks:Requests] waiting request matched a binding (bindings held: 1)"]);
  // CONTROL: no such line, nothing.
  assert.deepEqual(requestsLogLines("12-07 I ReactNativeJS: [Nav] Requests"), []);
});

test("profileNotesDrawn: run 1207-2117's early read (no labels yet) is waited on; the drawn list is read", () => {
  const two = ["Delete, I'm in 10th grade and I play violin in the school orchestra.", "Delete, My name is Sam Rivera."];
  // Run 1207-2117: read 2 s after opening, before the list: nothing yet.
  assert.equal(profileNotesDrawn([], false, 2), false);
  assert.equal(profileNotesDrawn(two, true, 2), false);
  assert.equal(profileNotesDrawn(two.slice(0, 1), false, 2), false);
  // CONTROL: the list as the page source at the failure held it: drawn.
  assert.equal(profileNotesDrawn(two, false, 2), true);
  // A duplicate is still read (profileNotesOnceVerdict then fails it), not waited on forever.
  assert.equal(profileNotesDrawn([...two, two[0]], false, 2), true);
});

test("visitStopped: the capture runs only for a tool that stopped before a grant", () => {
  // Riverside in run 1207-2117: the tool exited 1 before any hcp event.
  assert.equal(visitStopped({ code: 1, granted: false, failure: { code: "stopped" } }), true);
  // CONTROLS: said no, no answer, a granted visit that later stopped, no exit file.
  assert.equal(visitStopped({ code: 3, granted: false, failure: { code: "declined" } }), false);
  assert.equal(visitStopped({ code: 4, granted: false, failure: { code: "no-answer" } }), false);
  assert.equal(visitStopped({ code: 0, granted: true, failure: null }), false);
  assert.equal(visitStopped(null), false);
});

test("withoutKeyLines: hcp status's own lines are kept; a line that names key material is withheld", () => {
  const status = [
    "{",
    '  "vtaDid": "did:webvh:QmExample:dids.example.org:student-vta",',
    '  "sessionKey": "hcp-owner-1877c6781088f858",',
    '  "agentDid": "did:key:z6MkExampleOnlyNotARealKey000000000000000000000",',
    "}",
  ].join("\n");
  // CONTROL: nothing in status output looks like a key, so all of it is kept.
  assert.deepEqual(withoutKeyLines(status), { text: status, withheld: 0 });
  const leaky = [status, '  "privateKeyMultibase": "z3u2abc"', '  "d": "nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A"', "-----BEGIN PRIVATE KEY-----"].join("\n");
  const out = withoutKeyLines(leaky);
  assert.equal(out.withheld, 3);
  assert.equal(out.text.includes("z3u2abc") || out.text.includes("nWGxne") || out.text.includes("BEGIN"), false);
  assert.equal(out.text.includes("hcp-owner-1877c6781088f858"), true);
});
