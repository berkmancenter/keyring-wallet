import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BASE_MANIFEST,
  EXTRAS,
  NEEDS,
  P1_GIVEN,
  REACH,
  ROUTES,
  expandRoute,
  p1RoomLabel,
  pairsFile,
  planWalk,
  readManifests,
} from "./agentConnectWalk.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const readJson = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
// The P1 frames of backlog 4 part 12 (the P1 lab sheet's row L19): 12 to 16, 23, 31 to 40 and 57.
const P1_FRAMES = [12, 13, 14, 15, 16, 23, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 57];
const P1_STEPS = new Set(["7.13", "7.14", "7.16"]);
const frameNumber = (frame) => (frame ? Number(frame.slice(0, 2)) : null);

test("reads every manifest, the base first by name", () => {
  const files = { "agent-connect-screens.zz.json": { states: [] }, [BASE_MANIFEST]: { states: [] }, "agent-connect-screens.aa.json": { states: [] } };
  const got = readManifests("x", (f) => JSON.stringify(files[f]), () => [...Object.keys(files), "other.json"]);
  assert.deepEqual(got.map((m) => m.file), [BASE_MANIFEST, "agent-connect-screens.aa.json", "agent-connect-screens.zz.json"]);
});

test("the real manifests: every state is planned, walked or not reached with a reason, and the table names no stale state", () => {
  const plan = planWalk(readManifests(here));
  const ids = readManifests(here).flatMap((m) => m.states.map((s) => s.id));
  for (const id of ids) {
    const p = plan.find((x) => x.id === id);
    assert.ok(p, id);
    assert.ok(p.status === "walk" ? p.steps.length > 0 : p.reason.length > 0, id);
  }
  // A walked state always ends on its marker's screen: its route waits for something before the manifest's steps.
  for (const p of plan.filter((x) => x.status === "walk")) assert.ok(p.steps.some((s) => "wait" in s), p.id);
});

test("a manifest state the table does not name is listed as 'no route written', never dropped", () => {
  const plan = planWalk([{ file: BASE_MANIFEST, states: [{ id: "new-state", marker: "X" }] }], {}, []);
  assert.deepEqual(
    plan.map((p) => [p.id, p.status, p.reason]),
    [["new-state", "notReached", "no route written for this state yet"]]
  );
});

test("the memories list and the delete sheet (7.16) are not marked as having no route: the app opens them now", () => {
  // Backlog 4 part 1 gave AgentMemories its two entrances, so the "noRoute" need went with its entries (removed, not
  // pointed at another need). Until their routes are written they are listed as "no route written".
  assert.equal(NEEDS.noRoute, undefined);
  const deleteStates = readManifests(here)
    .find((m) => m.file === "agent-connect-screens.delete.json")
    .states.map((s) => s.id);
  assert.ok(deleteStates.includes("memories-list"));
  const plan = planWalk(readManifests(here));
  for (const id of deleteStates) {
    assert.equal(REACH[id], undefined, id);
    assert.equal(plan.find((p) => p.id === id).reason, "no route written for this state yet", id);
  }
});

test("// control: a table naming a state no manifest has is refused", () => {
  assert.throws(() => planWalk([{ file: BASE_MANIFEST, states: [] }], { gone: { route: "aiAgents" } }, []), /gone/);
});

test("a route expands its sub-routes, the manifest's steps come after it, and a cycle is refused", () => {
  const plan = planWalk(
    [{ file: BASE_MANIFEST, states: [{ id: "s", marker: "M", steps: [{ press: "Y" }] }] }],
    { s: { route: "b" } },
    [],
    { a: [{ wait: "A" }], b: [{ route: "a" }, { tap: "B" }] }
  );
  assert.deepEqual(plan[0].steps, [{ wait: "A" }, { tap: "B" }, { press: "Y" }]);
  assert.throws(() => expandRoute("x", { x: [{ route: "y" }], y: [{ route: "x" }] }), /cycle/);
});

test("every need named in the table is described, and every route the table or the extras use exists", () => {
  for (const [id, r] of Object.entries(REACH)) {
    if (r.needs) assert.ok(NEEDS[r.needs], id);
    else assert.ok(ROUTES[r.route], id);
  }
  for (const e of EXTRAS) assert.ok(ROUTES[e.route], e.id);
});

test("the pairs file has one row per planned state, walked, stopped or not reached", () => {
  const plan = [
    { id: "a", frame: "02-main.png", status: "walk", steps: [] },
    { id: "b", frame: null, status: "notReached", reason: "a connected agent" },
    { id: "c", frame: "04-scan.png", status: "walk", steps: [] },
  ];
  const text = pairsFile(plan, [{ id: "a", outcome: "reached", screenshot: "a.png" }], {
    platform: "android",
    appCommit: "abc",
    planCommit: "def",
    date: "2026-11-28",
  });
  const rows = text.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| State"));
  assert.deepEqual(rows, [
    "| a | 02-main.png | (no kit mockup) | a.png | reached |",
    "| b | (no frame) | (no kit mockup) |  | not reached: a connected agent |",
    "| c | 04-scan.png | (no kit mockup) |  | walk stopped before it |",
  ]);
});

test("the pairs file names each state's kit mockup, and a walked P1 state's lab given", () => {
  const plan = [
    { id: "k", frame: "16-agent-details.png", kit: "11-agent-details.svg", status: "walk", steps: [] },
    { id: "p", frame: "38-room-members.png", kit: null, status: "walk", steps: [], p1: true, given: ["G1", "G2"], note: "N" },
  ];
  const text = pairsFile(plan, [{ id: "p", outcome: "reached", screenshot: "p.png" }], {
    platform: "ios",
    appCommit: "abc",
    planCommit: "def",
    date: "2026-11-30",
    p1: true,
  });
  assert.match(text, /^# Agent connect, step 7\.11 and P1 \(7\.17, L19\) walk: ios, 2026-11-30/);
  const rows = text.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| State"));
  assert.deepEqual(rows, [
    "| k | 16-agent-details.png | 11-agent-details.svg |  | walk stopped before it |",
    "| p | 38-room-members.png | (no kit mockup) | p.png | reached; given: G1; G2 (N) |",
  ]);
});

// ---- P1 (backlog 4 part 12; the P1 lab sheet's row L19)

test("every P1 frame (12 to 16, 23, 31 to 40, 57) is drawn by a catalogue state", () => {
  const frames = new Set(readManifests(here).flatMap((m) => m.states.map((s) => frameNumber(s.frame))));
  assert.deepEqual(P1_FRAMES.filter((f) => !frames.has(f)), []);
});

test("every P1 state with a frame names its kit mockup, or says why there is none, and never both", () => {
  const states = readManifests(here).flatMap((m) => m.states.filter((s) => P1_STEPS.has(s.step)));
  assert.ok(states.length > 30, "the P1 manifests are read");
  const problems = states.flatMap((s) => {
    if (!s.frame) return [];
    if (!s.kit && !s.noKit) return [`${s.id}: a frame, no kit mockup and no reason`];
    if (s.kit && s.noKit) return [`${s.id}: a kit mockup and a no-kit reason`];
    return [];
  });
  assert.deepEqual(problems, []);
});

test("every P1 state has a route or a reason in the table, never 'no route written'", () => {
  // Except the 7.16 delete states: the app opens them since #1214, and until their routes are written they are listed
  // as "no route written" (the test above, from feat/agent-connect).
  const p1 = readManifests(here).flatMap((m) =>
    m.file === "agent-connect-screens.delete.json" ? [] : m.states.filter((s) => P1_STEPS.has(s.step)).map((s) => s.id)
  );
  assert.ok(p1.length > 20, "the P1 manifests are read");
  for (const id of p1) assert.ok(REACH[id], id);
  for (const p of planWalk(readManifests(here), REACH, EXTRAS, ROUTES, { p1: true }).filter((x) => p1.includes(x.id)))
    assert.notEqual(p.reason, "no route written for this state yet", p.id);
});

test("without WALK_P1 a P1 route is not walked, and says it needs the P1 lab and what the lab gives it", () => {
  const p0 = planWalk(readManifests(here));
  const p1Routed = Object.entries(REACH).filter(([, r]) => r.p1).map(([id]) => id);
  assert.ok(p1Routed.length >= 10, "the P1 routes are in the table");
  for (const id of p1Routed) {
    const p = p0.find((x) => x.id === id);
    assert.equal(p.status, "notReached", id);
    assert.ok(p.reason.startsWith(NEEDS.p1Lab), id);
    for (const g of REACH[id].given) assert.ok(p.reason.includes(P1_GIVEN[g]), `${id}: ${g}`);
  }
  // The P0 walk walks what it walked before: no P1 state, and the same P0 states.
  assert.deepEqual(
    p0.filter((x) => x.status === "walk" && x.manifest).map((x) => x.id),
    ["connect-name", "connect-new-memory", "scan", "scan-paste"]
  );
});

test("with WALK_P1 the P1 routes are walked, each ending on a wait, with its lab given", () => {
  const plan = planWalk(readManifests(here), REACH, EXTRAS, ROUTES, { p1: true });
  const walked = plan.filter((x) => x.p1);
  assert.ok(walked.length >= 10);
  for (const p of walked) {
    assert.equal(p.status, "walk", p.id);
    assert.ok(p.given.length > 0, p.id);
    assert.ok(p.steps.some((s) => "wait" in s), p.id);
  }
  // Control: a given the lab does not define is refused.
  assert.throws(
    () => planWalk([{ file: BASE_MANIFEST, states: [{ id: "s", marker: "M" }] }], { s: { route: "aiAgents", p1: true, given: ["nope"] } }, [], ROUTES, { p1: true }),
    /unknown given nope/
  );
});

test("no route sends, adds, deletes or turns a setting on: each ends on its screen", () => {
  const acting = new Set(["RoomComposerSend", "AnswersOnTurnOn", "AgentRoomSheetAdd", "DeleteMemoryConfirm", "ConnectApproveConfirm"]);
  for (const name of Object.keys(ROUTES)) {
    const taps = expandRoute(name).filter((s) => "tap" in s || "press" in s).map((s) => s.tap ?? s.press);
    assert.deepEqual(taps.filter((t) => acting.has(t)), [], name);
  }
});

test("every testID a route names is one the app has (e2e/lib/testids.json or testids.app.json)", () => {
  const keys = new Set([...Object.keys(readJson("testids.json").keys), ...Object.keys(readJson("testids.app.json").keys)]);
  const named = Object.keys(ROUTES).flatMap((name) =>
    expandRoute(name).flatMap((s) => [s.tap, s.press, s.wait, s.type, s.within].filter(Boolean).map((k) => [name, k]))
  );
  assert.ok(named.length > 20);
  assert.deepEqual(named.filter(([, k]) => !keys.has(k)), []);
  // Control: a key the app does not have is caught.
  assert.equal(keys.has("NotATestIdAnywhere"), false);
});

test("the P1 rooms are found by the label rooms-setup.mjs gives them, for slots it creates", () => {
  const setup = readFileSync(join(here, "../../scripts/openvtc/local-vti-stack/rooms-setup.mjs"), "utf8");
  assert.ok(setup.includes("label: `P1 lab: ${slot}`"), "rooms-setup.mjs's label is P1 lab: <slot>");
  assert.equal(p1RoomLabel("open-allowed"), "P1 lab: open-allowed");
  for (const slot of ["open-allowed", "open-not-stated"]) assert.ok(setup.includes(`slot: "${slot}"`), slot);
  const starts = Object.keys(ROUTES).flatMap((n) => expandRoute(n).filter((s) => s.within === "RoomMessageRow"));
  assert.ok(starts.length > 0);
  for (const s of starts) assert.match(s.pressLabelStarts, /^Room P1 lab: (open-allowed|open-not-stated)$/);
});
