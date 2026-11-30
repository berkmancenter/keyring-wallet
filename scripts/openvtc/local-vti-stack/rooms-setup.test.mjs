/**
 * rooms-setup.mjs against a fake community (an injected fetch: no network, no stack): what it creates, what a re-run
 * reuses, the step-up it answers, and what rooms.json says. Needs ref-20's `npm ci` (its signer is reused).
 *
 *   node --test scripts/openvtc/local-vti-stack/rooms-setup.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateDidKeyHolder } from "../../../tsp-reference/ref-20-local-vetting/di-proof.mjs";
import {
  LAB_POLICY_NAME,
  SLOTS,
  StepUpUnavailable,
  TASK,
  assertionFromAnswerCode,
  client,
  createPayload,
  run,
  stepUpUrl,
} from "./rooms-setup.mjs";

const SPEC = "https://trusttasks.org/spec/";
const VTC_DID = "did:webvh:QmTest:lab-vtc.example.test";
const BASE = "https://lab-vtc.example.test/v1";
const holder = generateDidKeyHolder("11".repeat(32));
const quiet = () => {};

/** A fake community: `handlers[short]` answers each signed document; every document received is kept. */
function fakeCommunity(handlers) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, `${BASE}/trust-tasks`);
    const doc = JSON.parse(init.body);
    assert.equal(doc.issuer, holder.did);
    assert.equal(doc.recipient, VTC_DID);
    assert.ok(doc.proof, "every document is signed");
    const short = doc.type.replace(SPEC, "");
    seen.push({ short, doc });
    const h = handlers[short];
    if (!h) throw new Error(`fake community: no handler for ${short}`);
    const [status, payload] = h(doc.payload, doc);
    return new Response(JSON.stringify({ type: `${doc.type}#response`, payload }), { status });
  };
  return { seen, fetchImpl };
}

/** A community that stores what it is asked to create, lists it by tag, and keeps an active rooms policy. */
function statefulCommunity({ items = [], extra = {} } = {}) {
  let n = 0;
  const state = { items, active: undefined };
  const fake = fakeCommunity({
    "vtc/rooms/community/list/0.4": (p) => [200, { items: state.items.filter((it) => !p.tag || it.tags?.includes(p.tag)) }],
    "vtc/rooms/community/create/0.5": (p) => {
      const room = {
        label: p.label,
        tags: p.tags,
        admitted: 0,
        offered: 0,
        room: { roomId: `did:webvh:QmRoom${++n}:lab-vtc.example.test`, visibility: p.visibility, createdAt: `2026-11-29T00:00:0${n}Z` },
      };
      state.items.push({ ...room, status: "active" });
      return [200, { room, roomProfile: "written" }];
    },
    "policy/active/0.1": () => [200, { bindings: state.active ? [{ purpose: "rooms", policy: state.active }] : [] }],
    "policy/upsert/0.3": (p) => [200, { created: true, policy: { id: "pol-1", name: p.name, module: p.module } }],
    "policy/activate/0.1": (p) => {
      state.active = { id: p.id, name: LAB_POLICY_NAME, module: readFileSync(POLICY, "utf8") };
      return [200, { activated: p.id, purpose: p.purpose }];
    },
    ...extra,
  });
  return { ...fake, state };
}

const here = path.dirname(new URL(import.meta.url).pathname);
const POLICY = path.join(here, "rooms-lab-policy.rego");
const outFile = () => path.join(mkdtempSync(path.join(tmpdir(), "rooms-setup-")), "rooms.json");

test("a fresh lab community: the five rooms are created, the lab policy first for the private one, rooms.json complete", async () => {
  const c = statefulCommunity();
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  const out = outFile();
  const doc = await run({ api, vtcDid: VTC_DID, base: BASE, out, policyFile: POLICY, log: quiet });

  const creates = c.seen.filter((s) => s.short === "vtc/rooms/community/create/0.5");
  assert.deepEqual(creates.map((s) => s.doc.payload.visibility), ["open", "attributed", "private", "open", "open"]);
  const order = c.seen.map((s) => s.short);
  const privateCreate = c.seen.indexOf(creates[2]);
  assert.ok(order.indexOf("policy/activate/0.1") > c.seen.indexOf(creates[1]), "the policy is changed only when the private room is due");
  assert.ok(order.indexOf("policy/activate/0.1") < privateCreate, "the policy is active before the private create");
  assert.equal(order.filter((s) => s === "policy/upsert/0.3").length, 1);
  const upsert = c.seen.find((s) => s.short === "policy/upsert/0.3").doc.payload;
  assert.deepEqual(upsert.ext, { "org.openvtc.purpose": "rooms" });
  assert.match(upsert.module, /"open", "attributed", "private"/);

  const written = JSON.parse(readFileSync(out, "utf8"));
  assert.deepEqual(written, doc);
  assert.equal(written.complete, true);
  assert.equal(written.community, VTC_DID);
  assert.deepEqual(
    written.rooms.map((r) => [r.slot, r.tier, r.agents, r.reused]),
    [
      ["open-allowed", "open", "allowed", false],
      ["attributed-allowed", "attributed", "allowed", false],
      ["private", "private", "allowed", false],
      ["open-not-allowed", "open", "notAllowed", false],
      ["open-not-stated", "open", null, false],
    ],
  );
  for (const r of written.rooms) assert.match(r.roomId, /^did:webvh:QmRoom\d/);
});

test("the create payloads fit the published schema's limits (label, tags, description)", () => {
  for (const s of SLOTS) {
    const p = createPayload(s);
    assert.deepEqual(Object.keys(p).sort(), ["description", "label", "reason", "tags", "visibility"]);
    assert.ok(p.label.length <= 128 && p.description.length <= 1000);
    assert.ok(p.tags.length <= 8);
    for (const t of p.tags) assert.match(t, /^[a-z0-9][a-z0-9-]{0,31}$/);
    assert.ok(p.tags.includes(`p1-lab-${s.slot}`));
  }
  assert.ok(createPayload(SLOTS[4]).tags.includes("agents-notstated"));
  assert.ok(createPayload(SLOTS[3]).tags.includes("agents-notallowed"));
});

test("a re-run reuses every room: no create, no policy change, rooms.json says reused", async () => {
  const c = statefulCommunity();
  const first = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  const out = outFile();
  const before = await run({ api: first, vtcDid: VTC_DID, base: BASE, out, policyFile: POLICY, log: quiet });
  c.seen.length = 0;
  const again = await run({ api: first, vtcDid: VTC_DID, base: BASE, out, policyFile: POLICY, log: quiet });
  assert.deepEqual(c.seen.map((s) => s.short), ["vtc/rooms/community/list/0.4"]);
  assert.deepEqual(again.rooms.map((r) => r.roomId), before.rooms.map((r) => r.roomId));
  assert.ok(again.rooms.every((r) => r.reused));
  assert.equal(again.complete, true);
});

test("a room found with the wrong tier is refused, and nothing is created for it", async () => {
  const wrong = { label: "P1 lab: open-allowed", tags: ["p1-lab", "p1-lab-open-allowed"], room: { roomId: "did:x:1", visibility: "attributed" } };
  const c = statefulCommunity({ items: [wrong] });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  await assert.rejects(run({ api, vtcDid: VTC_DID, base: BASE, out: outFile(), policyFile: POLICY, log: quiet }), /open-allowed: the room did:x:1 is attributed, not open/);
  assert.equal(c.seen.filter((s) => s.short.endsWith("create/0.5")).length, 0);
});

test("a room found with the wrong agents setting is refused, and nothing is created for it", async () => {
  const room = (slot, tags) => ({ label: `P1 lab: ${slot}`, tags: ["p1-lab", `p1-lab-${slot}`, ...tags], room: { roomId: `did:x:${slot}`, visibility: "open" } });
  for (const [tags, has] of [
    [["agents-allowed"], "agents-allowed"],
    [[], "no agents tag"],
    [["agents-notallowed", "agents-allowed"], "agents-notallowed, agents-allowed"],
  ]) {
    const c = statefulCommunity({ items: [room("open-not-allowed", tags)] });
    const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
    const out = outFile();
    await assert.rejects(
      run({ api, vtcDid: VTC_DID, base: BASE, out, policyFile: POLICY, log: quiet }),
      new RegExp(`open-not-allowed: the room did:x:open-not-allowed carries ${has}, not agents-notallowed; remove it or its tag first`),
    );
    // The slots before it were made; the mismatched one is neither recorded nor created again.
    assert.equal(c.seen.filter((s) => s.short.endsWith("create/0.5")).length, 3);
    const written = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(written.complete, false);
    assert.ok(!written.rooms.some((r) => r.slot === "open-not-allowed"));
  }
});

test("a reused room whose agents tag matches its slot is recorded with that setting", async () => {
  const ok = { label: "P1 lab: open-not-allowed", tags: ["p1-lab", "p1-lab-open-not-allowed", "agents-notallowed"], room: { roomId: "did:x:ok", visibility: "open" } };
  const c = statefulCommunity({ items: [ok] });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  const doc = await run({ api, vtcDid: VTC_DID, base: BASE, out: outFile(), policyFile: POLICY, log: quiet });
  const r = doc.rooms.find((x) => x.slot === "open-not-allowed");
  assert.deepEqual([r.roomId, r.agents, r.reused], ["did:x:ok", "notAllowed", true]);
});

test("a refused create keeps the rooms made so far in rooms.json, complete: false", async () => {
  let creates = 0;
  const c = statefulCommunity();
  const inner = c.fetchImpl;
  const fetchImpl = async (url, init) => {
    const doc = JSON.parse(init.body);
    if (doc.type.endsWith("create/0.5") && ++creates === 2) {
      return new Response(JSON.stringify({ payload: { code: "vtc/rooms/community/create:keyHolderRefused", message: "not a persona you may act as" } }), { status: 403 });
    }
    return inner(url, init);
  };
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl });
  const out = outFile();
  await assert.rejects(run({ api, vtcDid: VTC_DID, base: BASE, out, policyFile: POLICY, log: quiet }), /attributed-allowed: the create was refused: 403 .*keyHolderRefused/);
  const written = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(written.complete, false);
  assert.deepEqual(written.rooms.map((r) => r.slot), ["open-allowed"]);
});

test("a step-up: the link is shown, Enter re-sends the identical document, which then succeeds", async () => {
  const request = { subject: holder.did, challenge: "chal-1", boundTo: "sha256:abc", reason: "Create the community room" };
  let calls = 0;
  const c = fakeCommunity({
    "vtc/rooms/community/create/0.5": () => (++calls === 1 ? [403, { code: "permissionDenied", message: "step-up", details: { stepUpRequest: request } }] : [200, { room: { label: "x", room: { roomId: "did:r:1", visibility: "open" } } }]),
  });
  const logs = [];
  const prompts = [];
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: (s) => logs.push(s), prompt: async (q) => (prompts.push(q), ""), fetchImpl: c.fetchImpl });
  const r = await api.send(TASK.create05, createPayload(SLOTS[0]));
  assert.equal(r.status, 200);
  assert.equal(prompts.length, 1);
  assert.equal(c.seen.length, 2);
  assert.equal(c.seen[0].doc.id, c.seen[1].doc.id, "the same document is sent again");
  assert.ok(logs.join("\n").includes(stepUpUrl(BASE, request)));
});

test("a step-up answered with a code: approve-response 0.7 is signed as the admin, then the document is re-sent", async () => {
  const request = { subject: holder.did, challenge: "chal-2", boundTo: "sha256:def" };
  let creates = 0;
  const c = fakeCommunity({
    "vtc/rooms/community/create/0.5": () => (++creates === 1 ? [403, { code: "permissionDenied", details: { stepUpRequest: request } }] : [200, { room: { label: "x", room: { roomId: "did:r:2", visibility: "open" } } }]),
    "auth/step-up/approve-response/0.7": () => [200, { status: "recorded" }],
  });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, prompt: async () => "sua1.cred.authdata.client.sig", fetchImpl: c.fetchImpl });
  await api.send(TASK.create05, createPayload(SLOTS[0]));
  assert.deepEqual(c.seen.map((s) => s.short), ["vtc/rooms/community/create/0.5", "auth/step-up/approve-response/0.7", "vtc/rooms/community/create/0.5"]);
  const answer = c.seen[1].doc.payload;
  assert.equal(answer.subject, holder.did);
  assert.equal(answer.challenge, "chal-2");
  assert.equal(answer.decision, "approved");
  assert.deepEqual(answer.evidence.assertion.response, { authenticatorData: "authdata", clientDataJSON: "client", signature: "sig" });
});

test("a step-up asked of another subject is not answered", async () => {
  const c = fakeCommunity({
    "vtc/rooms/community/create/0.5": () => [403, { code: "permissionDenied", details: { stepUpRequest: { subject: "did:key:zOther", challenge: "c" } } }],
  });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, prompt: async () => "sua1.a.b.c.d", fetchImpl: c.fetchImpl });
  await assert.rejects(api.send(TASK.create05, createPayload(SLOTS[0])), /asked of did:key:zOther/);
});

test("end of input at the step-up prompt stops the run", async () => {
  const c = fakeCommunity({
    "vtc/rooms/community/create/0.5": () => [403, { code: "permissionDenied", details: { stepUpRequest: { subject: holder.did, challenge: "c" } } }],
  });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, prompt: async () => null, fetchImpl: c.fetchImpl });
  await assert.rejects(api.send(TASK.create05, createPayload(SLOTS[0])), /end of input/);
});

test("an admin with no step-up factor is told so (StepUpUnavailable)", async () => {
  const c = fakeCommunity({
    "vtc/rooms/community/create/0.5": () => [403, { code: "stepUpRequired", message: "this operation needs a step-up from did:key:z…, who holds no step-up factor at this community" }],
  });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  await assert.rejects(api.send(TASK.create05, createPayload(SLOTS[0])), StepUpUnavailable);
});

test("unsupportedVersion: asked again once at the community's newest served version", async () => {
  const c = fakeCommunity({
    "vtc/rooms/community/create/0.5": () => [400, { code: "unsupportedVersion", details: { servedVersions: [`${SPEC}vtc/rooms/community/create/0.3`, `${SPEC}vtc/rooms/community/create/0.4`] } }],
    "vtc/rooms/community/create/0.4": () => [200, { room: { label: "x", room: { roomId: "did:r:3", visibility: "open" } } }],
  });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  const r = await api.send(TASK.create05, createPayload(SLOTS[0]));
  assert.equal(r.status, 200);
  assert.equal(r.typeUri, `${SPEC}vtc/rooms/community/create/0.4`);
});

test("policy/upsert is sent at 0.3 first, and a community serving only 0.2 is asked again at 0.2", async () => {
  assert.equal(TASK.policyUpsert, `${SPEC}policy/upsert/0.3`);
  const c = fakeCommunity({
    "policy/upsert/0.3": () => [400, { code: "unsupportedVersion", details: { servedVersions: [`${SPEC}policy/upsert/0.2`] } }],
    "policy/upsert/0.2": (p) => [200, { created: true, policy: { id: "pol-2", name: p.name } }],
  });
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  const r = await api.send(TASK.policyUpsert, { name: LAB_POLICY_NAME, module: "package vtc.rooms\n" });
  assert.equal(r.status, 200);
  assert.deepEqual(c.seen.map((s) => s.short), ["policy/upsert/0.3", "policy/upsert/0.2"]);
});

test("an already active lab policy is not uploaded again", async () => {
  const c = statefulCommunity();
  c.state.active = { id: "pol-0", name: LAB_POLICY_NAME, module: readFileSync(POLICY, "utf8") };
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  await run({ api, vtcDid: VTC_DID, base: BASE, out: outFile(), policyFile: POLICY, log: quiet });
  assert.equal(c.seen.filter((s) => s.short.startsWith("policy/upsert") || s.short.startsWith("policy/activate")).length, 0);
});

test("stepUpUrl and assertionFromAnswerCode", () => {
  const url = stepUpUrl(BASE, { a: 1 });
  assert.ok(url.startsWith("https://lab-vtc.example.test/admin/step-up#request="));
  assert.deepEqual(JSON.parse(Buffer.from(url.split("=")[1], "base64url").toString()), { a: 1 });
  assert.deepEqual(assertionFromAnswerCode("sua1.id.ad.cd.sig.uh").response.userHandle, "uh");
  assert.throws(() => assertionFromAnswerCode("nope"), /sua1/);
  assert.throws(() => assertionFromAnswerCode("sua1.a.b"), /incomplete/);
});

test("rooms.json is replaced whole, never left half-written", async () => {
  const out = outFile();
  writeFileSync(out, "stale");
  const c = statefulCommunity();
  const api = client({ base: BASE, vtcDid: VTC_DID, holder, log: quiet, fetchImpl: c.fetchImpl });
  await run({ api, vtcDid: VTC_DID, base: BASE, out, policyFile: POLICY, log: quiet });
  assert.equal(JSON.parse(readFileSync(out, "utf8")).rooms.length, 5);
});
