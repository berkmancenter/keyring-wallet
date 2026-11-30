/**
 * The network half of rooms-setup.sh: the five P1 lab rooms, created in the lab community as rooms the community
 * owns (`vtc/rooms/community/create`), found again on a re-run by their tags, and written to rooms.json.
 *
 * Run it through rooms-setup.sh, which checks first that the stack is the lab's (preflight.sh, the lab VTC, never
 * the live shared stack or the Farm). It signs with the community's admin credential, as ref-20's vtc-admin.mjs does
 * (that module's signer and credential reader are reused, so its `npm ci` is needed).
 *
 *   node rooms-setup.mjs <vtcBase/v1> <vtcDid> <adminCredential.json> <rooms.json> <labRoomsPolicy.rego>
 *
 * Exit codes: 0 every room exists and rooms.json says so; 1 a refusal or a transport failure (rooms.json keeps the
 * rooms that exist, `complete: false`); 3 the admin holds no step-up factor at the community (nothing was created
 * after that point; the message says how to enrol one).
 */
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { holderFromCredential, newestServed, signTask } from "../../../tsp-reference/ref-20-local-vetting/vtc-admin.mjs";

const SPEC = "https://trusttasks.org/spec/";

export const TASK = {
  create05: `${SPEC}vtc/rooms/community/create/0.5`,
  list04: `${SPEC}vtc/rooms/community/list/0.4`,
  // 0.3 is what the lab's VTI (Fig) serves; an older community answers unsupportedVersion and is asked at 0.2.
  policyUpsert: `${SPEC}policy/upsert/0.3`,
  policyActivate: `${SPEC}policy/activate/0.1`,
  policyActive: `${SPEC}policy/active/0.1`,
  stepUpAnswer: `${SPEC}auth/step-up/approve-response/0.7`,
};

/** The tag every lab room carries, and the prefix of each room's own tag. */
export const LAB_TAG = "p1-lab";

/** The name the lab rooms policy is uploaded under; an active policy with this name and module is not re-uploaded. */
export const LAB_POLICY_NAME = "rooms (P1 lab: private allowed)";

/** The purpose a policy revision names in `ext` (vtc-admin.mjs PURPOSE_EXT). */
const PURPOSE_EXT = "org.openvtc.purpose";

/**
 * The five rooms of the P1 lab sheet's "Community and rooms" (agent-connect-p1-lab-sheet.md). `agents` is the
 * setting the lab records for the room: `allowed`, `notAllowed`, or null for "not stated".
 *
 * - The private room is `allowed`, so the only reason to refuse an agent there is its tier (as the attributed room).
 * - The `notAllowed` and the not-stated rooms are `open`, so the only reason to refuse is the setting.
 */
export const SLOTS = [
  { slot: "open-allowed", tier: "open", agents: "allowed" },
  { slot: "attributed-allowed", tier: "attributed", agents: "allowed" },
  { slot: "private", tier: "private", agents: "allowed" },
  { slot: "open-not-allowed", tier: "open", agents: "notAllowed" },
  { slot: "open-not-stated", tier: "open", agents: null },
];

const settingWord = (agents) => (agents === null ? "not stated" : agents);

/** The tag that records a slot's agents setting: `agents-allowed`, `agents-notallowed` or `agents-notstated`. */
export const agentsTag = (agents) => `agents-${agents === null ? "notstated" : agents.toLowerCase()}`;

/** What a slot's room is created with: label, tier, a plain-text description and its tags. */
export function createPayload({ slot, tier, agents }) {
  return {
    label: `P1 lab: ${slot}`,
    visibility: tier,
    reason: "P1 lab fixture (agent connect plan 7.17; the lab sheet's Community and rooms)",
    description: `P1 lab room, ${tier}. The lab records its agents setting as: ${settingWord(agents)}. A lab fixture, not a real community's room.`,
    tags: [LAB_TAG, `${LAB_TAG}-${slot}`, agentsTag(agents)],
  };
}

/** Unpadded base64url. */
const b64url = (bytes) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Where the community's admin console answers an operation-bound step-up (cnm-cli git.rs `step_up_url`). */
export function stepUpUrl(base, request) {
  return `${new URL(base).origin}/admin/step-up#request=${b64url(JSON.stringify(request))}`;
}

/**
 * The passkey assertion in the answer code `/admin/step-up` shows a signer with no console key:
 * `sua1.<rawId>.<authenticatorData>.<clientDataJSON>.<signature>[.<userHandle>]` (cnm-cli git.rs
 * `assertion_from_answer_code`).
 */
export function assertionFromAnswerCode(code) {
  if (!code.startsWith("sua1.")) throw new Error("that is not an answer code from the step-up page (it starts with `sua1.`)");
  const parts = code.slice(5).split(".");
  if (parts.length < 4 || parts.length > 5 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    throw new Error("that answer code is incomplete or damaged; copy all of it again");
  }
  const response = { authenticatorData: parts[1], clientDataJSON: parts[2], signature: parts[3] };
  if (parts[4]) response.userHandle = parts[4];
  return { id: parts[0], rawId: parts[0], type: "public-key", response, clientExtensionResults: {} };
}

/** A line from the operator, or null at end of input. */
export function promptLine(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    let answered = false;
    rl.question(question, (line) => {
      answered = true;
      rl.close();
      resolve(line);
    });
    rl.on("close", () => answered || resolve(null));
  });
}

export class StepUpUnavailable extends Error {}

/** A signed-document client for one community, with the step-up a gated task asks for. */
export function client({ base, vtcDid, holder, prompt = promptLine, log = (s) => console.error(s), fetchImpl = fetch }) {
  async function post(doc) {
    const short = doc.type.replace(SPEC, "");
    let res;
    try {
      res = await fetchImpl(`${base}/trust-tasks`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(doc),
      });
    } catch (err) {
      const cause = err.cause ? `: ${err.cause.code ?? ""} ${err.cause.message ?? ""}`.trimEnd() : "";
      throw new Error(`POST /trust-tasks (${short}): ${err.message}${cause}`);
    }
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`POST /trust-tasks (${short}) answered ${res.status} with a body that is not JSON: ${text.slice(0, 120)}`);
    }
    if (!body || typeof body !== "object" || !("payload" in body)) {
      // A gate that refuses before the spine (AppError) answers a bare error body.
      return { status: res.status, payload: body ?? {} };
    }
    return { status: res.status, payload: body.payload ?? {} };
  }

  /** Answer `request` with the assertion in `code`, signed as the admin (approve-response 0.7). */
  async function answerStepUp(request, code) {
    if (request.subject !== holder.did) {
      throw new Error(`this step-up was asked of ${request.subject}, not of the admin credential (${holder.did})`);
    }
    const payload = {
      subject: request.subject,
      challenge: request.challenge,
      decision: "approved",
      evidence: { kind: "webauthn", assertion: assertionFromAnswerCode(code) },
    };
    const ack = await post(signTask(TASK.stepUpAnswer, payload, holder, vtcDid));
    if (ack.status !== 200 || ack.payload.status !== "recorded") {
      throw new Error(`the community did not record the gesture: ${ack.payload.reason ?? ack.payload.message ?? ack.status}`);
    }
  }

  /**
   * Send `payload` as `typeUri`. A newer community's `unsupportedVersion` is asked again at its newest version, once.
   * A refusal carrying `details.stepUpRequest` is shown with the console link, answered, and the identical document
   * sent again (re-signed, same payload, if the first is near its 10-minute freshness bound), at most three times.
   */
  async function send(typeUri, payload, { retried = false } = {}) {
    let doc = signTask(typeUri, payload, holder, vtcDid);
    let signedAt = Date.now();
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await post(doc);
      const served = r.payload.code === "unsupportedVersion" ? r.payload.details?.servedVersions : undefined;
      if (!retried && Array.isArray(served) && served.length && !served.includes(typeUri)) {
        const newest = newestServed(served);
        log(`  this community serves ${newest.replace(SPEC, "")}; asking at that`);
        return send(newest, payload, { retried: true });
      }
      const request = r.payload.details?.stepUpRequest;
      if (r.status === 200 || !request) {
        if (r.status !== 200 && /step-up factor|stepUp/i.test(`${r.payload.code ?? ""} ${r.payload.message ?? ""} ${r.payload.error ?? ""}`)) {
          throw new StepUpUnavailable(r.payload.message ?? r.payload.error ?? JSON.stringify(r.payload));
        }
        return { ...r, typeUri };
      }
      if (attempt === 3) break;
      log(`\n  This needs a passkey gesture bound to this one request.\n    ${request.reason ?? ""}\n    bound to: ${request.boundTo ?? ""}`);
      log(`  Open this in a browser and confirm with the admin's passkey:\n    ${stepUpUrl(base, request)}`);
      const line = await prompt("  Paste the answer code the page shows, or press Enter once it says the gesture is recorded: ");
      if (line === null) throw new Error("no answer to the step-up (end of input); nothing more was created");
      if (line.trim()) await answerStepUp(request, line.trim());
      if (Date.now() - signedAt > 8 * 60_000) {
        doc = signTask(typeUri, payload, holder, vtcDid);
        signedAt = Date.now();
      }
    }
    throw new Error("the step-up was not completed after three answers; nothing more was created");
  }

  return { send };
}

/** Every lab room the community owns (every page of `list`, tag `p1-lab`, removed rooms left out). */
export async function listLabRooms(api) {
  const items = [];
  let cursor;
  for (let page = 0; page < 50; page++) {
    const r = await api.send(TASK.list04, { limit: 100, tag: LAB_TAG, ...(cursor ? { cursor } : {}) });
    if (r.status !== 200 || !Array.isArray(r.payload.items)) {
      throw new Error(`listing the community's rooms was refused: ${r.status} ${JSON.stringify(r.payload).slice(0, 300)}`);
    }
    items.push(...r.payload.items);
    cursor = r.payload.nextCursor;
    if (!cursor) return items;
  }
  throw new Error("more than 50 pages of lab rooms");
}

/**
 * The existing room for `slot`, the oldest when there are several. Throws when its tier is not the slot's, or when
 * its agents tag is not the slot's (or it carries none, or more than one): rooms.json records the slot's setting, so
 * a reused room must carry that same setting.
 */
export function findSlotRoom(items, { slot, tier, agents }, log = () => {}) {
  const mine = items
    .filter((it) => Array.isArray(it.tags) && it.tags.includes(`${LAB_TAG}-${slot}`) && it.room?.roomId)
    .sort((a, b) => String(a.room.createdAt ?? "").localeCompare(String(b.room.createdAt ?? "")));
  if (mine.length === 0) return undefined;
  if (mine.length > 1) log(`  ${slot}: ${mine.length} rooms carry its tag; reusing the oldest, ${mine[0].room.roomId}`);
  if (mine[0].room.visibility !== tier) {
    throw new Error(`${slot}: the room ${mine[0].room.roomId} is ${mine[0].room.visibility}, not ${tier}; remove it or its tag first`);
  }
  const want = agentsTag(agents);
  const carried = mine[0].tags.filter((t) => t.startsWith("agents-"));
  if (carried.length !== 1 || carried[0] !== want) {
    const has = carried.length ? carried.join(", ") : "no agents tag";
    throw new Error(`${slot}: the room ${mine[0].room.roomId} carries ${has}, not ${want}; remove it or its tag first`);
  }
  return mine[0];
}

/** Make the lab rooms policy (private allowed) the community's active `rooms` policy, unless it already is. */
export async function ensureLabPolicy(api, policyFile, log = () => {}) {
  const module = readFileSync(policyFile, "utf8");
  const active = await api.send(TASK.policyActive, { purpose: "rooms" });
  const binding = (active.payload.bindings ?? []).find((b) => b.purpose === "rooms");
  if (active.status === 200 && binding?.policy?.name === LAB_POLICY_NAME && binding.policy.module === module) {
    log("  the lab rooms policy is already active");
    return { changed: false, id: binding.policy.id };
  }
  const up = await api.send(TASK.policyUpsert, { name: LAB_POLICY_NAME, module, ext: { [PURPOSE_EXT]: "rooms" } });
  const id = up.payload.policy?.id;
  if (up.status !== 200 || !id) throw new Error(`uploading the lab rooms policy was refused: ${up.status} ${JSON.stringify(up.payload).slice(0, 300)}`);
  const act = await api.send(TASK.policyActivate, { id, purpose: "rooms" });
  if (act.status !== 200) throw new Error(`activating the lab rooms policy was refused: ${act.status} ${JSON.stringify(act.payload).slice(0, 300)}`);
  log(`  activated the lab rooms policy ${id} (private allowed: a declared fixture deviation)`);
  return { changed: true, id };
}

/** rooms.json, written whole and renamed into place. */
export function writeRoomsJson(out, doc) {
  const tmp = path.join(path.dirname(out), `.${path.basename(out)}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o644 });
  renameSync(tmp, out);
}

/** Find or create each slot's room, recording each in rooms.json as soon as it exists. */
export async function run({ api, vtcDid, base, out, policyFile, log = (s) => console.error(s), now = () => new Date() }) {
  const doc = {
    writtenAt: now().toISOString(),
    by: "scripts/openvtc/local-vti-stack/rooms-setup.sh",
    community: vtcDid,
    vtc: base,
    complete: false,
    note: "agents is the setting the lab records for each room: allowed, notAllowed, or null (not stated). No VTI record carries it (VTI-Q31); see the script's header.",
    rooms: [],
  };
  const save = () => {
    doc.writtenAt = now().toISOString();
    writeRoomsJson(out, doc);
  };
  const existing = await listLabRooms(api);
  for (const s of SLOTS) {
    let item = findSlotRoom(existing, s, log);
    const reused = Boolean(item);
    let roomProfile;
    if (!item) {
      if (s.tier === "private") await ensureLabPolicy(api, policyFile, log);
      log(`  ${s.slot}: creating (${s.tier}, agents ${settingWord(s.agents)})`);
      const r = await api.send(TASK.create05, createPayload(s));
      if (r.status !== 200 || !r.payload.room?.room?.roomId) {
        save();
        throw new Error(`${s.slot}: the create was refused: ${r.status} ${JSON.stringify(r.payload).slice(0, 400)}`);
      }
      item = r.payload.room;
      roomProfile = r.payload.roomProfile;
    } else {
      log(`  ${s.slot}: reusing ${item.room.roomId}`);
    }
    doc.rooms.push({
      slot: s.slot,
      roomId: item.room.roomId,
      tier: item.room.visibility,
      agents: s.agents,
      label: item.label,
      reused,
      ...(roomProfile ? { roomProfile } : {}),
    });
    save();
  }
  doc.complete = true;
  save();
  return doc;
}

async function main() {
  const [base, vtcDid, credPath, out, policyFile] = process.argv.slice(2);
  if (!base || !vtcDid || !credPath || !out || !policyFile) {
    console.error("usage: node rooms-setup.mjs <vtcBase/v1> <vtcDid> <adminCredential.json> <rooms.json> <labRoomsPolicy.rego>");
    process.exit(1);
  }
  const holder = holderFromCredential(credPath);
  console.error(`  admin ${holder.did}`);
  const api = client({ base, vtcDid, holder });
  try {
    const doc = await run({ api, vtcDid, base, out, policyFile });
    for (const r of doc.rooms) console.log(`  ${r.slot.padEnd(20)} ${r.tier.padEnd(10)} agents ${settingWord(r.agents).padEnd(11)} ${r.roomId}${r.reused ? " (reused)" : ""}`);
    console.log(`  wrote ${out}`);
  } catch (err) {
    if (err instanceof StepUpUnavailable) {
      console.error(`\n  The community refused: ${err.message}`);
      console.error("  The admin needs a step-up factor at the lab community first: a passkey for its DID, enrolled through");
      console.error("  the console's install URL (README, \"The admin portal\"), or a step-up approver. Then re-run this script.");
      process.exit(3);
    }
    throw err;
  }
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invoked) {
  main().catch((err) => {
    console.error(`rooms-setup: ${err.message}`);
    process.exit(1);
  });
}
