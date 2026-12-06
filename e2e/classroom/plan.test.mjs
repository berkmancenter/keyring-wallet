// The classroom leg's pure parts: rows and needs, the handle, page reading, spans, smoothness; the site's verdicts; the
// student runner's ACL reads. Fixtures only: no device, no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
  metricLines,
  NEEDS,
  postsIn,
  postsWith,
  readGfxinfo,
  ROW_NAMES,
  ROWS,
  sampleOf,
  spanVerdict,
} from "./plan.mjs";
import { formVerdict, hasRead, isAsking, isEnded, isUnavailable, isWaiting, siteSummary, waitSite } from "./site.mjs";
import { ROOM_ANSWER } from "./fake-claude.mjs";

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
  ])
    assert.ok(at(a) < at(b), `${a} before ${b}`);
  // The leg's rows are not in the driver's needs map (rows.js would SKIP on them as "did not run").
  for (const needs of Object.values(NEEDS)) for (const l of LEG_ROWS) assert.ok(!needs.includes(l));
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
  assert.match(formVerdict({ phase: "approved" }).detail, /exposes no form/);
  assert.equal(formVerdict({ fields: [{ name: "grade", value: "10", source: "note" }], submitted: { accepted: true } }, ["grade"]).ok, true);
  assert.equal(formVerdict({ fields: [{ name: "grade", value: "10", source: "" }], submitted: { accepted: true } }, ["grade"]).ok, false);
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
