// The run's order and what a stop does to it (sequence.mjs), with the steps, the release and the abort faked: a stop
// runs the down steps, then releases the lock, then exits non-zero. Node built-ins only: runs in CI's e2e step.
import assert from "node:assert/strict";
import { test } from "node:test";

import { KEEP_NOTE, createSequence } from "./sequence.mjs";

const step = (id, phase, extra = {}) => ({ id, phase, title: id, ...extra });
const PLAN = {
  checks: [step("config", "check", { check: "config" }), step("lock", "check", { check: "lock" })],
  up: [step("mediator-up", "up"), step("emulator-up", "up")],
  leg: [step("pair", "leg"), step("walk", "leg"), step("companion", "leg")],
  down: [step("emulator-down", "down"), step("vta-down", "down"), step("mediator-down", "down")],
};
const DOWN = ["emulator-down", "vta-down", "mediator-down"];

/** A sequence over PLAN whose steps pass unless `outcomes` says otherwise; `during[id](seq)` runs while that step runs. */
function harness({ command = "run", keep = false, outcomes = {}, during = {} } = {}) {
  const events = [];
  const logs = [];
  let seq;
  seq = createSequence({
    command,
    plan: PLAN,
    keep,
    runStep: async (st) => {
      events.push(st.id);
      if (during[st.id]) during[st.id](seq);
      return outcomes[st.id] ?? "ok";
    },
    release: () => {
      events.push("release");
      return true;
    },
    abort: () => events.push("abort"),
    log: (l) => logs.push(l),
  });
  return { seq, events, logs };
}

test("a run: checks, the lab, the leg, the teardown, then the release; exit 0", async () => {
  const h = harness();
  assert.equal(await h.seq.run(), 0);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "emulator-up", "pair", "walk", "companion", ...DOWN, "release"]);
});

test("a failed leg step still runs the teardown, then releases; exit 1", async () => {
  const h = harness({ outcomes: { pair: "failed: no" } });
  assert.equal(await h.seq.run(), 1);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "emulator-up", "pair", ...DOWN, "release"]);
});

test("a refused check starts nothing, stops nothing, and releases nothing it did not take", async () => {
  const h = harness({ outcomes: { config: "failed: bad pin" } });
  assert.equal(await h.seq.run(), 1);
  assert.deepEqual(h.events, ["config"]);
});

test("a stop (TERM) during the leg stops the command, runs the down steps, then releases; exit 143", async () => {
  const h = harness({ outcomes: { walk: "failed: node: stopped (SIGTERM)" }, during: { walk: (seq) => seq.stop("SIGTERM") } });
  assert.equal(await h.seq.run(), 143);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "emulator-up", "pair", "walk", "abort", ...DOWN, "release"]);
  assert.equal(h.seq.state.stopping, "SIGTERM");
});

test("a stop (INT) between steps: no further step starts; the teardown, then the release; exit 130", async () => {
  const h = harness({ during: { "mediator-up": (seq) => seq.stop("SIGINT") } });
  assert.equal(await h.seq.run(), 130);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "abort", ...DOWN, "release"]);
});

test("a stop (HUP) during the checks starts nothing and releases the lock it holds; exit 129", async () => {
  const h = harness({ during: { lock: (seq) => seq.stop("SIGHUP") } });
  assert.equal(await h.seq.run(), 129);
  assert.deepEqual(h.events, ["config", "lock", "abort", "release"]);
});

test("a stop during the teardown, and a second stop, let the teardown finish before the release", async () => {
  const h = harness({
    during: {
      "emulator-down": (seq) => assert.equal(seq.stop("SIGINT"), "finishing"),
      "vta-down": (seq) => assert.equal(seq.stop("SIGTERM"), "again"),
    },
  });
  assert.equal(await h.seq.run(), 130);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "emulator-up", "pair", "walk", "companion", ...DOWN, "release"]);
});

test("LAB_KEEP=1 leaves the lab up, releases, and says plainly that a kept lab holds up the nightly gate until down", async () => {
  const h = harness({ keep: true });
  assert.equal(await h.seq.run(), 0);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "emulator-up", "pair", "walk", "companion", "release"]);
  assert.equal(h.logs.at(-1), KEEP_NOTE);
  assert.match(KEEP_NOTE, /nightly gate/);
  assert.match(KEEP_NOTE, /run\.mjs down/);
});

test("a stop on a LAB_KEEP=1 run still runs the teardown", async () => {
  const h = harness({ keep: true, during: { pair: (seq) => seq.stop("SIGTERM") } });
  assert.equal(await h.seq.run(), 143);
  assert.deepEqual(h.events, ["config", "lock", "mediator-up", "emulator-up", "pair", "abort", ...DOWN, "release"]);
  assert.ok(!h.logs.includes(KEEP_NOTE));
});

test("down: the lock, then the teardown, then the release; with the lock refused, nothing", async () => {
  const h = harness({ command: "down" });
  assert.equal(await h.seq.run(), 0);
  assert.deepEqual(h.events, ["lock", ...DOWN, "release"]);
  const r = harness({ command: "down", outcomes: { lock: "failed: busy" } });
  assert.equal(await r.seq.run(), 1);
  assert.deepEqual(r.events, ["lock"]);
});
