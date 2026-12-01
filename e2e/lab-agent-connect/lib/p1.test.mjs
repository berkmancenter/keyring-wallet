// The lab leg's pure parts, part 4: the P1 hook, off until LAB_COMMUNITY names the local lab community. Node built-ins
// only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveSettings } from "./config.mjs";
import { walkEnv } from "./leg.mjs";
import { P1_OFF, ROOM_SLOTS, p1On, p1Problems, p1Steps, parseStackEnv, roomsProblems, stackProblems } from "./p1.mjs";
import { DRY_CONTEXT, describeStep } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const config = () => JSON.parse(readFileSync(join(here, "..", "lab.config.json"), "utf8"));
const settings = (env = {}) => resolveSettings(config(), env, "/home/t");
const ctx = { ...DRY_CONTEXT, runDir: "/lab/runs/1" };
const VTC = "did:webvh:QmVtc:keyring-lab-vtc.example.org";
const ON = { LAB_COMMUNITY: VTC, LAB_STACK_DIR: "/srv/lab-stack" };

test("off until LAB_COMMUNITY is set: every hook step is skipped with the reason, and nothing is refused", () => {
  const s = settings();
  assert.equal(p1On(s.p1), false);
  assert.deepEqual(p1Problems(s.p1, "/home/t"), []);
  const steps = p1Steps(s, "/repo");
  assert.deepEqual(steps.map((st) => st.id), ["p1-stack", "p1-rooms-plan", "p1-rooms"]);
  for (const st of steps) {
    assert.equal(st.skip(ctx), P1_OFF);
    assert.match(describeStep(st, ctx, 1), /skipped: the P1 hook is off: LAB_COMMUNITY is not set \(Keyring's local lab community is not online yet\)/);
  }
});

test("on: the steps run, against the stack LAB_STACK_DIR names, with rooms-setup.sh planned first", () => {
  const s = settings(ON);
  assert.equal(p1On(s.p1), true);
  assert.deepEqual(p1Problems(s.p1, "/home/t"), []);
  const [stack, plan, rooms] = p1Steps(s, "/repo");
  for (const st of [stack, plan, rooms]) assert.equal(st.skip(ctx), undefined);
  assert.match(describeStep(stack, ctx, 1), /STACK_DIR=\/srv\/lab-stack .*local-vti-stack\/stack-health\.sh/);
  assert.match(describeStep(plan, ctx, 2), /local-vti-stack\/rooms-setup\.sh --dry-run/);
  assert.match(describeStep(rooms, ctx, 3), /local-vti-stack\/rooms-setup\.sh\b(?! --)/);
  assert.equal(rooms.effect, "p1Rooms");
});

test("the hook's settings: a DID, and a lab stack that is not the live shared one", () => {
  const p = (env) => p1Problems(settings(env).p1, "/home/t");
  assert.match(p({ LAB_COMMUNITY: "keyring-lab" }).join(), /not a DID/);
  assert.match(p({ LAB_COMMUNITY: VTC }).join(), /LAB_STACK_DIR is not set/);
  assert.match(p({ ...ON, LAB_STACK_DIR: "~/vti-stack" }).join(), /the live shared stack/);
  assert.match(p({ ...ON, LAB_STACK_DIR: "/home/t/vti-stack/" }).join(), /the live shared stack/);
  assert.deepEqual(p({ ...ON, LAB_STACK_DIR: "~/vti-stack-lab" }), []);
});

test("the stack must be the community LAB_COMMUNITY names, and never the Farm", () => {
  const s = settings(ON);
  const env = parseStackEnv(`VTC_DID=${VTC}\nVTC_URL=https://keyring-lab-vtc.example.org\nexport MEDIATOR_URL="https://m.example.org"\n# a note\n`);
  assert.equal(env.MEDIATOR_URL, "https://m.example.org");
  assert.deepEqual(stackProblems(s.p1, env, s.farm), []);
  assert.match(stackProblems(s.p1, { ...env, VTC_DID: "did:web:other" }, s.farm).join(), /names the community did:web:other, not LAB_COMMUNITY/);
  assert.match(stackProblems(s.p1, {}, s.farm).join(), /names no VTC_DID/);
  assert.match(stackProblems(s.p1, { ...env, VTC_URL: "https://vtc.ic3.dev" }, s.farm).join(), /reaches the Farm \(vtc\.ic3\.dev\)/);
});

test("rooms.json gives the walk its community only when complete, for that community, with every slot", () => {
  const all = { community: VTC, complete: true, rooms: ROOM_SLOTS.map((slot, i) => ({ slot, roomId: `r${i}` })) };
  assert.deepEqual(roomsProblems(all, VTC), []);
  assert.match(roomsProblems(null, VTC).join(), /missing/);
  assert.match(roomsProblems({ ...all, community: "did:web:x" }, VTC).join(), /for did:web:x, not/);
  assert.match(roomsProblems({ ...all, complete: false }, VTC).join(), /not complete/);
  assert.match(roomsProblems({ ...all, rooms: all.rooms.slice(0, 3) }, VTC).join(), /no room for open-not-allowed, open-not-stated/);
});

test("the slots are rooms-setup.mjs's own", () => {
  const src = readFileSync(join(repoRoot, "scripts", "openvtc", "local-vti-stack", "rooms-setup.mjs"), "utf8");
  const slots = [...src.matchAll(/\{ slot: "([a-z-]+)", tier:/g)].map((m) => m[1]);
  assert.deepEqual(slots, ROOM_SLOTS);
});

test("the walk walks the community rows only once the hook handed it the community", () => {
  const s = settings(ON);
  assert.equal(walkEnv(s, ctx).WALK_COMMUNITY, "0");
  assert.equal(walkEnv(s, { ...ctx, community: { vtcDid: VTC, rooms: [] } }).WALK_COMMUNITY, "1");
});
