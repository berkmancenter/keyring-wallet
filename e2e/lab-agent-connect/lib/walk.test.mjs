// The lab leg's pure parts, part 3: the walk after pairing (planLabWalk), the walk's switches, and the dated run
// companion written from its rows. Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  COMMUNITY_MANIFESTS,
  LAB_COMMUNITY_WAITS,
  PAIRED_REACH,
  PAIRED_ROUTES,
  REACH,
  ROUTES,
  expandRoute,
  planLabWalk,
  planWalk,
  readManifests,
} from "../../lib/agentConnectWalk.mjs";
import {
  companionName,
  initialsOf,
  nextReviewRow,
  reviewIndexRow,
  runCompanion,
  shotsFolder,
  tally,
  walkRows,
} from "./companion.mjs";
import { resolveSettings } from "./config.mjs";
import { companionDir, walkEnv, walkSteps } from "./leg.mjs";
import { DRY_CONTEXT, describeStep } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const manifests = () => readManifests(join(repoRoot, "e2e", "lib"));
const config = () => JSON.parse(readFileSync(join(here, "..", "lab.config.json"), "utf8"));
const settings = (env = {}) => resolveSettings(config(), env, "/home/t");
const ctx = { ...DRY_CONTEXT, runDir: "/lab/runs/20261130T190000Z" };
const byId = (plan) => new Map(plan.map((p) => [p.id, p]));

test("the lab walk without a community: every room state waits on it, and none is walked", () => {
  const plan = planLabWalk(manifests(), { paired: true, persona: true, community: false });
  const rooms = plan.filter((p) => p.manifest in COMMUNITY_MANIFESTS);
  assert.ok(rooms.length >= 20);
  for (const p of rooms) {
    assert.equal(p.status, "waits", p.id);
    assert.ok(p.reason.startsWith(`${LAB_COMMUNITY_WAITS}: `), p.reason);
    assert.equal(p.steps, undefined);
  }
  assert.equal(byId(plan).get("revoke").status, "waits");
});

test("the lab walk with an agent paired: the states it makes reachable are walked by their routes", () => {
  const plan = byId(planLabWalk(manifests(), { paired: true, persona: true, community: false }));
  for (const id of Object.keys(PAIRED_REACH)) {
    const p = plan.get(id);
    assert.ok(p, `${id} is in the catalogue`);
    assert.equal(p.status, "walk", id);
    assert.ok(p.steps.length > 0, id);
  }
  assert.equal(plan.get("connect-name").status, "walk");
  assert.equal(plan.get("number").status, "notReached", "a number is still the agent's, not the walk's");
});

test("the lab walk with no agent paired keeps the plain walk's reasons for the paired states", () => {
  const plan = byId(planLabWalk(manifests(), { paired: false, persona: true, community: false }));
  assert.equal(plan.get("details").status, "notReached");
  assert.match(plan.get("details").reason, /a connected agent/);
});

test("with no persona on the phone, everything behind Connect an agent waits on the community; the rest is walked", () => {
  const plan = byId(planLabWalk(manifests(), { paired: false, persona: false, community: false }));
  for (const id of ["connect-name", "connect-new-memory", "scan", "scan-paste", "approve", "list", "details"]) {
    assert.equal(plan.get(id).status, "waits", id);
    assert.match(plan.get(id).reason, /persona on the phone/);
  }
  assert.equal(plan.get("settings-my-vta").status, "walk");
  assert.equal(plan.get("ai-agents-empty").status, "walk");
  assert.equal(plan.get("connect-checking").status, "notReached", "a transient state keeps its own reason");
});

test("with the community online nothing waits, and the plain walk is unchanged by the lab", () => {
  const lab = planLabWalk(manifests(), { paired: false, persona: true, community: true });
  assert.equal(lab.filter((p) => p.status === "waits").length, 0);
  assert.deepEqual(lab, planWalk(manifests()));
});

test("the paired routes expand, and every testID they name is in the app (e2e/lib/testids.json)", () => {
  const known = new Set(Object.keys(JSON.parse(readFileSync(join(repoRoot, "e2e", "lib", "testids.json"), "utf8")).keys));
  const routes = { ...ROUTES, ...PAIRED_ROUTES };
  for (const name of Object.keys(PAIRED_ROUTES)) {
    for (const s of expandRoute(name, routes)) for (const k of ["tap", "wait"]) if (s[k]) assert.ok(known.has(s[k]), `${name}: ${s[k]}`);
  }
  for (const id of Object.keys(PAIRED_REACH)) assert.ok(PAIRED_ROUTES[PAIRED_REACH[id].route], id);
  for (const id of Object.keys(PAIRED_REACH)) if (id in REACH) assert.equal(REACH[id].needs, "agent", id);
});

test("the walk's switches follow the pairing", () => {
  const s = settings({ LAB_APP_COMMIT: "abc1234" });
  const paired = walkEnv(s, { ...ctx, pair: { outcome: "paired" } });
  assert.equal(paired.WALK_LAB, "1");
  assert.equal(paired.WALK_PAIRED, "1");
  assert.equal(paired.WALK_PERSONA, "1");
  assert.equal(paired.WALK_COMMUNITY, "0");
  assert.equal(paired.E2E_KEEP_STATE, "1");
  assert.equal(paired.APP_COMMIT, "abc1234");
  assert.equal(paired.ANDROID_UDID, "emulator-5590");
  assert.equal(paired.E2E_RUN_DIR, ctx.runDir);
  const waits = walkEnv(s, { ...ctx, pair: { outcome: "waits" } });
  assert.equal(waits.WALK_PAIRED, "0");
  assert.equal(waits.WALK_PERSONA, "0");
  assert.equal(walkEnv(s, { ...ctx, community: true }).WALK_COMMUNITY, "1");
});

test("the walk and companion steps print in a DRY run, and the companion goes to the run directory unless told", () => {
  const s = settings();
  const [walk, companion] = walkSteps(s, "/repo");
  assert.equal(walk.id, "walk");
  assert.deepEqual(walk.build(ctx).cmds[0].allowExit, [1]);
  assert.match(describeStep(walk, ctx, 1), /run-agent-connect-walk\.js/);
  assert.match(describeStep(walk, ctx, 1), /WALK_LAB=1/);
  assert.equal(companion.effect, "companion");
  assert.match(describeStep(companion, ctx, 2), /companion in the run directory/);
  assert.doesNotMatch(describeStep(companion, ctx, 2), /docs\/plans\/agent-connect-plan/);
  assert.equal(companionDir(s, "/lab/runs/1"), "/lab/runs/1");
  assert.equal(companionDir(settings({ LAB_COMPANION_DIR: "~/c" }), "/lab/runs/1"), "/home/t/c");
});

test("the companion's name: initials from a name, the next free suffix for the day", () => {
  assert.equal(initialsOf("Brendan A. Miller"), "bam");
  assert.equal(initialsOf("Alberto Leon"), "al");
  assert.equal(companionName("2026-11-30", "bam", []), "2026-11-30-bam.md");
  assert.equal(companionName("2026-11-30", "bam", ["2026-11-30-bam.md", "2026-11-30-bam-2.md"]), "2026-11-30-bam-3.md");
  assert.throws(() => companionName("2026-11-30", "Bam", []));
  assert.throws(() => companionName("30-11-2026", "bam", []));
  assert.equal(shotsFolder("2026-11-30-bam-2.md"), "walk-2026-11-30-bam-2");
});

const PLAN = [
  { id: "connect-name", manifest: "agent-connect-screens.json", frame: "05.png", status: "walk" },
  { id: "list", manifest: "agent-connect-screens.json", frame: "12.png", status: "walk" },
  {
    id: "room-agents",
    manifest: "agent-connect-screens.rooms.json",
    frame: "30.png",
    status: "waits",
    reason: `${LAB_COMMUNITY_WAITS}: a room in the community (step 7.13)`,
  },
  { id: "number", manifest: "agent-connect-screens.json", frame: "07.png", status: "notReached", reason: "a connected agent" },
  { id: "details", manifest: "agent-connect-screens.json", frame: "13.png", status: "walk" },
  { id: "settings-my-vta", manifest: null, frame: "20-settings.png", status: "walk", extra: "the My VTA row, frame 20" },
];
const RESULTS = [
  { id: "connect-name", outcome: "reached", screenshot: "/lab/runs/1/walk-connect-name.png" },
  { id: "list", outcome: "failed: no AgentRow | in 60s", screenshot: "" },
];

test("the rows: reached only when reached in this run; a community row waits; a row not walked says so", () => {
  const rows = walkRows(PLAN, RESULTS);
  assert.deepEqual(rows.map((r) => r.kind), ["reached", "failed", "waits", "notReached", "stopped", "stopped"]);
  assert.deepEqual(tally(rows), { reached: 1, failed: 1, waits: 1, notReached: 1, stopped: 2 });
  assert.equal(rows[2].outcome, `${LAB_COMMUNITY_WAITS}: a room in the community (step 7.13)`);
  assert.equal(rows[3].outcome, "not reached: a connected agent");
});

const s0 = settings();
const run = (over = {}) => ({
  date: "2026-11-30",
  runId: "20261130T190000Z",
  pins: { vta: s0.vta, mediator: s0.mediator, plugin: s0.plugin },
  lab: { vtaDid: "did:webvh:Qm1:vta.lab.example" },
  emulator: s0.emulator,
  app: { commit: "0123456789abcdef" },
  pair: { outcome: "waits", why: "waits on the local lab community: the phone holds no persona" },
  rows: walkRows(PLAN, RESULTS),
  shots: (r) => (r.screenshot ? `./walk-2026-11-30-bam/${r.screenshot.split("/").pop()}` : ""),
  ...over,
});

test("the companion is in the two-part form the plan checker holds a dated companion to", () => {
  const text = runCompanion(run());
  const lines = text.split("\n");
  const h2 = lines.filter((l) => l.startsWith("## "));
  assert.equal(h2[0], "## Summary");
  assert.equal(h2[1], "## Findings and decisions");
  const human = lines.indexOf("<!-- plan-part: human -->");
  assert.equal(human, lines.indexOf("## Summary") + 1);
  assert.match(lines.slice(human + 1).find((l) => l.trim()), /^> \*\*Human part\b/);
  const precision = lines.indexOf("<!-- plan-part: precision -->");
  assert.ok(precision > human && precision < lines.indexOf("## Findings and decisions"));
  assert.match(lines.slice(precision + 1).find((l) => l.trim()), /^> \*\*Precision part\b/);
  assert.doesNotMatch(text, /\b(the user|the product owner|the owner)\b/i);
  assert.match(lines[0], /^# 2026-11-30 — /);
});

test("the companion records each row, the pairing that waited, and never a waiting row as passed", () => {
  const text = runCompanion(run());
  assert.match(
    text,
    /\| `connect-name` \| `agent-connect-screens\.json` \| 05\.png \| \[walk-connect-name\.png\]\(\.\/walk-2026-11-30-bam\/walk-connect-name\.png\) \| \*\*reached\*\* \|/,
  );
  assert.match(text, /\| `room-agents` .* \| waits on the local lab community: a room in the community \(step 7\.13\) \|/);
  assert.match(text, /failed: no AgentRow \\\| in 60s/, "a pipe in an outcome is escaped");
  assert.match(text, /\| `settings-my-vta` \(not in the catalogue: the My VTA row, frame 20\) \| \(none\)/);
  assert.match(text, /The pairing:\nwaits on the local lab community \(the phone holds no persona\)\./);
  assert.match(text, /\*\*1 reached\*\*, 1 failed on their route, 1 wait on the/);
  assert.match(text, /vta 0\.87\.2 at `bf35b6787`/);
  assert.match(text, /a Test build at `012345678`/);
  assert.doesNotMatch(text, /The walk stopped/);
  assert.match(runCompanion(run({ walkFatal: "no Settings in the tab bar" })), /\*\*The walk stopped:\*\* no Settings in the tab bar\./);
});

test("a paired run says whether the phone asked for the number, and how Approve was answered", () => {
  const paired = { outcome: "paired", agentDid: "did:key:z6Mkagent", numberAsked: false, fingerprintTouches: 1 };
  const text = runCompanion(run({ pair: paired }));
  assert.match(text, /paired: the agent signs in as `did:key:z6Mkagent`; the phone asked for no number \(the P0 fallback/);
  assert.match(text, /Approve answered with 1 fingerprint touch/);
  const asked = runCompanion(run({ pair: { ...paired, numberAsked: true, numberTyped: "4821" } }));
  assert.match(asked, /the terminal's `4821` was typed/);
});

test("the review-index row: the next number after the plan's last companion row", () => {
  const plan = "| 27 | [`agent-connect-plan/2026-11-29-bam-2.md`](./x) |\n| 28 | [`agent-connect-plan/2026-11-29-al-5.md`](./y) |\n| 29 of 30 | 7.29 |";
  assert.equal(nextReviewRow(plan), 29);
  assert.equal(nextReviewRow(""), 1);
  const row = reviewIndexRow(29, "2026-11-30-bam.md", run());
  assert.match(row, /^\| 29 \| \[`agent-connect-plan\/2026-11-30-bam\.md`\]\(\.\/agent-connect-plan\/2026-11-30-bam\.md\): /);
  assert.match(row, /the pairing waits on the local lab community \(the phone holds no persona\); the walk 1 reached, 1 failed, 1 waiting/);
  assert.match(row, /, 2 not walked \|$/);
  assert.match(reviewIndexRow(29, "x.md", run({ pair: { outcome: "paired", agentDid: "did:key:z" } })), /the pairing paired; /);
});

test("the real plan's review index gives a row number past every companion it lists", () => {
  const text = readFileSync(join(repoRoot, "docs", "plans", "agent-connect-plan.md"), "utf8");
  assert.ok(nextReviewRow(text) >= 29);
});
