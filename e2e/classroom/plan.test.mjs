// The classroom leg's pure parts: rows and needs, the handle, page reading, spans, smoothness; the site's verdicts; the
// student runner's ACL reads. Fixtures only: no device, no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { hasEntry, isStamp, madeSince, phoneKey, readAcl } from "./acl.mjs";
import {
  BACK_TO_BACK,
  base32Lower,
  budgets,
  chatMessagesIn,
  elementsOf,
  foldSamples,
  handleFor,
  handleInSuggestion,
  HOMEWORK,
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
  metricLines,
  NEEDS,
  plain,
  postsIn,
  postsWith,
  readGfxinfo,
  ROOM_RECORD_MEMBERS,
  roomCreateArgs,
  ROW_NAMES,
  ROWS,
  sampleOf,
  approveScreenOf,
  spanVerdict,
  codexIsolated,
  turnLogOf,
} from "./plan.mjs";
import { formFilled, formSources, formSubmitted, hasRead, isAsking, isEnded, isUnavailable, isWaiting, siteSummary, submitBody, waitSite } from "./site.mjs";
import { ROOM_ANSWER, SUGGESTION } from "./fake-claude.mjs";
import { DIRECT_NOTE } from "./plan.mjs";
import { formOf } from "../lab-agent-connect/hcp-site/school.mjs";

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
  assert.deepEqual(turnLogOf(claudeLog), { server: "/bin/vam memory-bridge --config /c/config.json", context: "ctx-1", refusal: "no memory called `Medical`. Ask the person …", notRefused: false, providers: [] });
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
  assert.deepEqual(turnLogOf(""), { server: null, context: null, refusal: null, notRefused: false, providers: [] });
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
