// rows.mjs: the rows of the P1 lab run (agent-connect-plan.md step 7.17), protocol half, over ports.
//
// Every call goes through `ctx`, so the same rows run against the lab (run.mjs) and against an in-memory lab in the
// tests (fake-lab.mjs). A row is { id, title, plan, status, evidence, why }. What a refusal is, and how an answer is
// written in the evidence, is the P0 run's (../p0-exit/rows.mjs), imported and not copied.
//
// WHO PLAYS WHOM. The owner is the lab VTA's administrator key acting as the room owner's persona, which plays
// Keyring; the second member is a key the lab's room file names, acting as its own persona; the agent is a fresh
// did:key. The run also plays the plugin's decisions (the owner gate and the fixed reply): it writes what the plugin
// would write. So a PASS proves what the VTA and the room's host do and carry, not the phone's or the plugin's code.

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  ACCESS_REFUSAL_WORDS,
  code as codeOnly,
  entryFor,
  FAIL,
  isRefusal,
  NOT_RUN,
  PASS,
  REVOKED_READ_CODES,
  refusedAccess,
  refusedWith,
  same,
  SIGN_IN_REFUSED_CODE,
  signInRefused,
  signInWord,
  wireTime,
} from "../p0-exit/rows.mjs";

export { FAIL, NOT_RUN, PASS } from "../p0-exit/rows.mjs";

/**
 * An answer as a word for the evidence, as the P0 run's `code`, with a refusal's `message` beside its code: a VTA's
 * `taskFailed` says why only there (`notFound` and the rest ride under it, VTI's reject mapping).
 */
export const code = (answer) => {
  const word = codeOnly(answer);
  const message = !answer?.ok && typeof answer?.message === "string" ? answer.message.trim().replace(/\s+/g, " ") : "";
  return message && !word.includes(message) ? `${word} (${message.length > 240 ? `${message.slice(0, 239)}…` : message})` : word;
};

/**
 * The refusals of `rooms/keys/act` by an agent that holds a delegate's session, not the persona's: VTA 0.100 answers
 * `issuerNotPrincipal` (the persona is not a member the delegate may act as) where 0.95 answered `permissionDenied`.
 * Both say the agent cannot act; no other code does.
 */
export const ACT_BY_THE_AGENT_REFUSED_CODES = ["permissionDenied", "issuerNotPrincipal"];

/**
 * After a revoke by deviceId the VTA (0.100) ends the agent's session, so its next present and memory read answer
 * http 401 with no Trust Task error document. That is the revoke working, and counts only here, where the row also
 * requires the entry and the device to be gone and a new sign-in to be refused. A session that still works is not one.
 */
export const sessionEnded = (answer) => answer?.ok === false && answer.status === 401;

const FOUR_HOURS_MS = 4 * 3600e3;
/** Slack for the clocks and the calls, as the P0 run allows for its 4-hour expiry. */
export const CLOCK_SLACK_MS = 120e3;

/** The capability an agent added to a room gets, and the one it must never get (§3.6 step 2). */
export const ROOM_PRESENT = "room-present";
export const ROOM_OPEN = "room-open";

/** The fixed reply, from the one vector file Keyring and the plugin both test against (§3.13, §8.1). */
export const OTHERS_REPLY = JSON.parse(readFileSync(new URL("../../../packages/core/src/modules/connected-agents/vectors/others-reply.json", import.meta.url), "utf8")).en;

/** The agent's handle as §3.6 defines it: `<slug>-<suffix>`, the suffix from SHA-256 of the agent's key. */
export function handleOf(name, did) {
  const slug = name.toLowerCase().replace(/ /g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 32);
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = createHash("sha256").update(did).digest();
  let bits = "";
  for (const byte of bytes.subarray(0, 3)) bits += byte.toString(2).padStart(8, "0");
  const suffix = [0, 5, 10, 15].map((at) => alphabet[parseInt(bits.slice(at, at + 5), 2)]).join("");
  return `${slug}-${suffix}`;
}

/** The time a leaf's presentation says it stops, as milliseconds, or undefined when it says none. */
export function leafExpiry(answer) {
  const payload = answer?.payload ?? {};
  // rooms/keys/present/0.2 answers `{ presentation, expiresAt }` (VTI vti-specs-rooms; room_oracle MintedPresentation).
  const stated = payload.expiresAt ?? payload.validUntil ?? payload.presentation?.validUntil ?? payload.presentation?.expirationDate;
  const at = typeof stated === "string" ? Date.parse(stated) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

/**
 * The payload of `rooms/keys/act/0.12` (VTI vti-specs-rooms rooms/keys/act/0.12; vta-service room_act.rs): the inner
 * Trust Task as an unsigned `document` addressed to the room's host, issued as the persona, with no `proof` and no
 * `presentation` (the VTA adds both). `issuedAt` must be within the VTA's 5-minute window.
 */
export function actRequest(room, persona, path, payload, nowMs) {
  return {
    document: {
      id: randomUUID(),
      type: `https://trusttasks.org/spec/${path}`,
      recipient: room.hostDid,
      issuer: persona,
      issuedAt: wireTime(nowMs),
      payload,
    },
  };
}

/** The record in a rooms/records/get/0.3 answer, which is the record itself (`{ key, version, cleartext, createdBy, … }`). */
export const recordOf = (answer) => (answer?.ok && typeof answer.payload?.key === "string" ? answer.payload : undefined);

/** What the rows cover, in order. `hcp` rows wait on VTI V1 and never change the P1 run's own word (§7.17 fallback). */
export const ROWS = [
  {
    id: "connect",
    title: "Connect: the owner grants the agent a 4-hour entry for one memory; the agent signs in and registers as an AI agent",
    plan: "§7.17; as §7.12",
    sends: ["vta/contexts/create", "acl/grant", "auth (the agent's key)", "device/register"],
  },
  {
    id: "add",
    title: "Add to the room: one acl/update adds room-present, the persona's context and its signing key, never room-open, and changes nothing else; the agent is refused rooms/keys/act",
    plan: "§7.17 add; §3.6 step 2; the Overview's P1 row on rooms/keys/act",
    sends: ["acl/list", "acl/update (capabilities, act)", "acl/show", "rooms/keys/act (as the agent)"],
  },
  {
    id: "read",
    title: "Read: the agent mints a read leaf of at most 4 hours and reads the owner's record from the host, which names the owner's persona as its author",
    plan: "§7.17 read; §3.6 (D53)",
    sends: ["rooms/keys/act + rooms/records/put (the owner)", "rooms/keys/present (read)", "rooms/records/list", "rooms/records/get"],
  },
  {
    id: "write",
    title: "Write: the agent writes with a write leaf, the host records the agent as the author, and a put with its read leaf is refused",
    plan: "§7.17 write; §3.6 (D52)",
    sends: ["rooms/keys/present (write)", "rooms/records/put (write leaf)", "rooms/records/put (read leaf)", "rooms/keys/act + rooms/records/get (the owner)"],
  },
  {
    id: "mention-owner",
    title: "A mention by the owner: the agent finds it, its author is the owner's persona, and its reply is recorded in reply to it, as the agent",
    plan: "§7.17 mention by the owner; §3.6 Mentions (D54)",
    sends: ["rooms/keys/act + rooms/records/put (the owner's mention)", "rooms/records/list", "rooms/records/get", "rooms/records/put (the reply)", "rooms/keys/act + rooms/records/get (the owner)"],
  },
  {
    id: "mention-member",
    title: "A mention by another member: its author is not the owner, and the fixed reply is recorded in reply to it, as the agent, with no handle and no mentions",
    plan: "§7.17 mention by another member (fixed reply); §3.13",
    sends: ["rooms/keys/act + rooms/records/put (the member's mention)", "rooms/records/list", "rooms/records/get", "rooms/records/put (the fixed reply)", "rooms/keys/act + rooms/records/get (the member)"],
  },
  {
    id: "member-list",
    title: "The member list: the agent is never a member, and the room's records name it as an author, which is what Keyring's Agents section reads",
    plan: "§7.17 the member list; §3.6 The member list",
    sends: ["vtc/rooms/community/members/list (the VTC administrator)", "rooms/keys/act + rooms/records/list (the owner)"],
  },
  {
    id: "revoke",
    title: "Revoke by deviceId: the entry and the device go, and the agent's next present, memory read and sign-in are refused; the leaves it holds are kept for the tail",
    plan: "§7.17 Revoke; §3.9 step 1",
    sends: ["rooms/keys/present (read, write)", "device/list", "acl/revoke", "acl/list", "rooms/keys/present", "vta/memory/get", "auth (the agent's key)"],
  },
  {
    id: "tail",
    title: "The 4-hour tail: the leaves minted before Revoke are probed at the host until they expire; each is refused by its expiry, at most 4 hours after it was minted",
    plan: "§7.17 the long-running run; §3.9; the Overview's P1 row on a minted leaf",
    sends: ["(only with --tail) rooms/records/list (read leaf) and rooms/records/put (write leaf), every interval, for 4 hours or more"],
  },
  { id: "hcp-room-add", hcp: true, title: "HCP: an agent added to a room, no onward sharing (D59)", plan: "§7.17 HCP rows; §7.29", sends: ["(not run: pending VTI V1)"] },
  { id: "hcp-what-my-agent-saw", hcp: true, title: "HCP: \"What my agent saw\" visible", plan: "§7.17 HCP rows; §7.29 C4", sends: ["(not run: pending VTI V1)"] },
  { id: "hcp-answers-on", hcp: true, title: "HCP: the \"Answers on\" directive applied by the plugin", plan: "§7.17 HCP rows; §7.29 C5, B8", sends: ["(not run: pending VTI V1)"] },
  { id: "hcp-delete-memory", hcp: true, title: "HCP: Delete memory withdrawing entries", plan: "§7.17 HCP rows; §7.29 C10", sends: ["(not run: pending VTI V1)"] },
  { id: "hcp-http-parity", hcp: true, title: "HCP: the same operation over HTTP parity returns the same result", plan: "§7.17 HCP rows; §7.29 (A10)", sends: ["(not run: pending VTI V1)"] },
];

/** Why every HCP row is not run. Recorded as NOT RUN, never as a pass. */
export const HCP_PENDING = "pending VTI V1 (A7, H0 with A10 HTTP parity, H1), which is not served yet; with the flags off P1's exit stands on its own rows (§7.17 fallback)";

/** What this run does not cover, and where each is covered. Printed with every result. */
export const NOT_COVERED = [
  "The phone: adding from the \"+\", the identity sheet, the Agents section as drawn, the §6 screens marked P1 and \"never 'instant'\" copy. The phone walk (e2e/lab-agent-connect) and the attended runs on iOS and Android cover them.",
  "The plugin's own decisions: its owner gate, the fixed reply's once-per-author-per-room-per-hour limit, its handle matching and \"Answers other people\" on. This run writes what the plugin would write; the plugin's tests cover what it decides.",
  "Keyring's refusal of an attributed or private room (tierNotSupported): Keyring's jest (addToRoom.ts). This run uses one open room.",
  "The HCP rows: recorded NOT RUN until VTI V1 is served.",
  "The Farm pass of the delivery cases in rooms: recorded when its operators allow, never a P1 exit condition.",
];

/**
 * Run the rows. `ctx`:
 *   vta, admin, mint(), created(kind, value), now(), sleep(ms), uniq(), runId, only, say(row)  as the P0 run's
 *   member     the second member's identity (a key on the lab VTA that acts as its own persona)
 *   room       { roomId, hostDid, tier, personaContext, ownerPersonaDid, memberPersonaDid }
 *   host       { call(identity, path, payload) -> answer: a request signed as `identity` to the room's host;
 *                relay(document) -> answer: a request the VTA completed as a persona, sent to the host unchanged }
 *   tail       { enabled, intervalMs, graceMs }
 */
export async function runRows(ctx) {
  const rows = [];
  const wanted = (id) => !ctx.only || ctx.only.includes(id);
  const meta = (id) => ROWS.find((row) => row.id === id);
  const put = (id, status, evidence, why) => {
    const row = { id, title: meta(id).title, plan: meta(id).plan, status, evidence, ...(why ? { why } : {}) };
    rows.push(row);
    ctx.say?.(row);
    return row;
  };
  const blocked = (id, why) => put(id, NOT_RUN, {}, why);
  const attempt = async (id, fn) => {
    if (!wanted(id)) return undefined;
    try {
      return await fn();
    } catch (error) {
      return put(id, FAIL, { error: String(error?.message ?? error) }, "the row could not finish");
    }
  };

  const { vta, room, host } = ctx;
  let A;
  let M;
  try {
    A = await vta.signIn(ctx.admin);
    M = await vta.signIn(ctx.member);
  } catch (error) {
    for (const row of ROWS) if (wanted(row.id)) put(row.id, row.hcp || row.id === "tail" ? NOT_RUN : FAIL, { error: String(error?.message ?? error) }, `${A ? "the second member" : "the administrator"} could not sign in to the lab VTA`);
    return rows;
  }
  const owner = (path, payload) => vta.call(A, path, payload);
  const listed = async (path, member) => {
    const answer = await owner(path, {});
    if (!answer.ok || !Array.isArray(answer.payload?.[member])) throw new Error(`${path} gave no list: ${code(answer)}`);
    return answer.payload[member];
  };
  const entryOf = async (subject) => (await listed("acl/list/0.4", "entries")).find((entry) => entry.subject === subject);
  const deviceOf = async (deviceId) => (await listed("device/list/0.3", "devices")).find((device) => device.deviceId === deviceId);
  const personaOf = (session) => (session === A ? room.ownerPersonaDid : room.memberPersonaDid);
  /**
   * A room request completed by the VTA as the caller's persona (`rooms/keys/act`), then sent to the host unchanged.
   */
  const asPersona = async (session, path, payload) => {
    const acted = await vta.call(session, "rooms/keys/act/0.12", actRequest(room, personaOf(session), path, { roomId: room.roomId, ...payload }, ctx.now()));
    if (!acted.ok) return acted;
    if (!acted.payload?.document) throw new Error(`rooms/keys/act answered with no document for ${path}`);
    return host.relay(acted.payload.document);
  };
  const ownerWrites = (key, cleartext) => asPersona(A, "rooms/records/put/0.5", { key, cleartext });
  const recordAs = async (session, key) => {
    const answer = await asPersona(session, "rooms/records/get/0.3", { key });
    if (!answer.ok) throw new Error(`the record ${key} could not be read back: ${code(answer)}`);
    return recordOf(answer);
  };

  // What the later rows share: the agent as it stands, its device, its memory and its leaves.
  let agent, deviceId, inside, sent;
  let leaves = {};
  const handle = () => handleOf("p1 exit agent", agent.identity.did);
  const present = (action) => vta.call(agent.session, "rooms/keys/present/0.2", { roomId: room.roomId, action });
  const hostAs = (path, leaf, payload) => host.call(agent.identity, path, { roomId: room.roomId, presentation: leaf.payload?.presentation, ...payload });
  /** The keys the agent sees in the room, by its read leaf. A listing that did not answer is an error. */
  const agentLists = async () => {
    const answer = await hostAs("rooms/records/list/0.6", leaves.read, {});
    if (!answer.ok || !Array.isArray(answer.payload?.records)) throw new Error(`rooms/records/list gave no list to the agent: ${code(answer)}`);
    return answer.payload.records;
  };

  // ── connect ─────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("connect", async () => {
    inside = `keyring-memory-${ctx.uniq()}`;
    ctx.created("context", inside);
    const made = await owner("vta/contexts/create/1.0", { id: inside, name: "p1-exit: the agent's memory" });
    const key = ctx.mint();
    sent = entryFor(key.did, { contexts: [inside], expiresAt: wireTime(ctx.now() + FOUR_HOURS_MS), label: `p1-exit ${ctx.runId}` });
    ctx.created("subject", key.did);
    const granted = made.ok ? await owner("acl/grant/0.3", { entry: sent }) : { ok: false };
    const first = granted.ok ? await vta.trySignIn(key) : { ok: false };
    const registered = first.ok ? await vta.call(first.session, "device/register/0.2", { consumerKind: { kind: "service", serviceKind: "aiAgent" }, displayName: `p1-exit ${ctx.runId}` }) : undefined;
    deviceId = registered?.payload?.binding?.deviceId;
    if (deviceId) ctx.created("device", deviceId);
    // A memory item for the revoke row's read before and after.
    const wroteMemory = deviceId ? await vta.call(first.session, "vta/memory/put/0.3", { contextId: inside, key: "note/1", value: `p1-exit ${ctx.runId}` }) : { ok: false };
    const device = deviceId ? await deviceOf(deviceId) : undefined;
    const evidence = {
      memory: code(made),
      grant: code(granted),
      theAgentSignsIn: Boolean(first.ok),
      register: registered ? code(registered) : "not sent",
      deviceId: deviceId ?? null,
      deviceKind: device?.consumerKind ?? null,
      deviceNamesTheAgent: device?.consumerDid === key.did,
      memoryWrite: code(wroteMemory),
    };
    if (first.ok && deviceId) agent = { identity: key, session: first.session };
    const ok = made.ok && granted.ok && first.ok && evidence.register === "ok" && Boolean(deviceId) && evidence.deviceNamesTheAgent && same(evidence.deviceKind, { kind: "service", serviceKind: "aiAgent" }) && wroteMemory.ok;
    return put("connect", ok ? PASS : FAIL, evidence);
  });
  const needsConnect = "the connect row did not leave a connected agent";

  // ── add ─────────────────────────────────────────────────────────────────────────────────────────────────────
  let added = false;
  await attempt("add", async () => {
    if (!agent) return blocked("add", needsConnect);
    const before = await entryOf(agent.identity.did);
    const capabilities = { scope: "listed", grants: [...(before?.capabilities?.grants ?? []), { capability: ROOM_PRESENT }] };
    const act = { scope: "contexts", contexts: [...(before?.act?.contexts ?? []), room.personaContext] };
    // The persona's signing key, listed: rooms/keys/present signs the leaf with it under the agent's own key scope
    // (VTI's signing gate matches the VTA's keyId exactly), and an agent paired with keys `none` has no key.
    const keys = { scope: "listed", keys: [room.ownerPersonaKeyId] };
    // One update, as Keyring sends it: the capability, the persona's context and its key together.
    const update = await owner("acl/update/0.3", { subject: agent.identity.did, capabilities, act, keys });
    const shown = await owner("acl/show/0.3", { subject: agent.identity.did });
    const after = shown.ok ? (shown.payload?.entry ?? shown.payload) : undefined;
    const grants = (after?.capabilities?.grants ?? []).map((grant) => grant.capability);
    const unchanged = (entry) => Object.fromEntries(["role", "purposes", "label", "expiresAt"].map((name) => [name, entry?.[name]]));
    // A VTA session carries the contexts its entry had at sign-in (the token's `contexts`), so the persona's context
    // reaches the agent with its next session, as it does the plugin's: sign in again before using it.
    const again = update.ok ? await vta.trySignIn(agent.identity) : { ok: false };
    if (again.ok) agent.session = again.session;
    const actByTheAgent = await vta.call(agent.session, "rooms/keys/act/0.12", actRequest(room, agent.identity.did, "rooms/records/list/0.6", { roomId: room.roomId }, ctx.now()));
    const evidence = {
      roomTier: room.tier,
      update: code(update),
      capabilitiesAfter: grants,
      actAfter: after?.act ?? null,
      keysAfter: after?.keys ?? null,
      nothingElseChanged: Boolean(before && after) && same(unchanged(after), unchanged(before)),
      theAgentSignsInAgain: Boolean(again.ok),
      roomsKeysActByTheAgent: code(actByTheAgent),
      refusalsAccepted: { roomsKeysActByTheAgent: `${ACT_BY_THE_AGENT_REFUSED_CODES.join(" or ")} (a delegate presents under its own identifier)` },
    };
    const ok =
      room.tier === "open" &&
      update.ok &&
      shown.ok &&
      grants.includes(ROOM_PRESENT) &&
      !grants.includes(ROOM_OPEN) &&
      same(after?.act, act) &&
      same(after?.keys, keys) &&
      evidence.nothingElseChanged &&
      again.ok &&
      refusedWith(actByTheAgent, ...ACT_BY_THE_AGENT_REFUSED_CODES);
    added = update.ok && grants.includes(ROOM_PRESENT);
    return put("add", ok ? PASS : FAIL, evidence);
  });
  const needsAdd = "the add row did not give the agent room-present";

  // ── read ────────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("read", async () => {
    if (!added) return blocked("read", needsAdd);
    const key = `p1-exit/${ctx.runId}/owner-note`;
    const body = `p1-exit ${ctx.runId}: the owner's note`;
    const wrote = await ownerWrites(key, { body });
    const mintedAt = ctx.now();
    leaves.read = await present("read");
    const until = leafExpiry(leaves.read);
    const seen = leaves.read.ok ? await agentLists() : [];
    const got = leaves.read.ok ? await hostAs("rooms/records/get/0.3", leaves.read, { key }) : { ok: false };
    const record = recordOf(got);
    const evidence = {
      theOwnerWrites: code(wrote),
      present: code(leaves.read),
      leafValidUntil: until ? wireTime(until) : null,
      leafLifetimeSeconds: until ? Math.round((until - mintedAt) / 1000) : null,
      listed: seen.some((r) => r.key === key),
      get: code(got),
      bodyAsWritten: record?.cleartext?.body === body,
      createdBy: record?.createdBy ?? null,
      createdByIsTheOwnersPersona: record?.createdBy === room.ownerPersonaDid,
    };
    const ok = wrote.ok && leaves.read.ok && Boolean(until) && until - mintedAt <= FOUR_HOURS_MS + CLOCK_SLACK_MS && evidence.listed && got.ok && evidence.bodyAsWritten && evidence.createdByIsTheOwnersPersona;
    return put("read", ok ? PASS : FAIL, evidence, until ? undefined : "the read leaf states no expiry");
  });

  // ── write ───────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("write", async () => {
    if (!added) return blocked("write", needsAdd);
    leaves.write = await present("write");
    const key = `p1-exit/${ctx.runId}/agent-note`;
    const body = `p1-exit ${ctx.runId}: the agent's note`;
    const wrote = leaves.write.ok ? await hostAs("rooms/records/put/0.5", leaves.write, { key, cleartext: { body } }) : { ok: false };
    // One action per leaf: a put with the read leaf is refused. The same put was accepted a moment ago with the write leaf.
    const withTheReadLeaf = leaves.read?.ok ? await hostAs("rooms/records/put/0.5", leaves.read, { key: `${key}-by-read-leaf`, cleartext: { body } }) : undefined;
    const record = wrote.ok ? await recordAs(A, key) : undefined;
    const evidence = {
      present: code(leaves.write),
      put: code(wrote),
      putWithTheReadLeaf: withTheReadLeaf ? code(withTheReadLeaf) : "no read leaf",
      refusalsAccepted: { putWithTheReadLeaf: ACCESS_REFUSAL_WORDS },
      theOwnerReadsItBack: Boolean(record),
      bodyAsWritten: record?.cleartext?.body === body,
      createdBy: record?.createdBy ?? null,
      createdByIsTheAgent: record?.createdBy === agent.identity.did,
    };
    const ok = leaves.write.ok && wrote.ok && Boolean(withTheReadLeaf) && refusedAccess(withTheReadLeaf) && evidence.bodyAsWritten && evidence.createdByIsTheAgent;
    return put("write", ok ? PASS : FAIL, evidence);
  });

  /** One mention and its reply: written by `by`, found by the agent, answered with `reply`, read back as `by`. */
  const mentionRound = async (id, by, authorDid, reply) => {
    if (!leaves.read?.ok || !leaves.write?.ok) return blocked(id, "the read and write rows did not leave the agent its leaves");
    const key = `p1-exit/${ctx.runId}/${id}`;
    const text = `@${handle()} p1-exit ${ctx.runId}: ${id}`;
    const wrote = await asPersona(by, "rooms/records/put/0.5", { key, cleartext: { body: text } });
    const found = (await agentLists()).some((r) => r.key === key);
    const got = found ? await hostAs("rooms/records/get/0.3", leaves.read, { key }) : { ok: false };
    const mention = recordOf(got);
    const replyKey = `${key}/reply`;
    // A RecordReference (rooms/records/put/0.5): the key, and the version answered.
    const cleartext = { body: reply.body(mention), inReplyTo: { key, ...(Number.isInteger(mention?.version) ? { version: mention.version } : {}) } };
    const answered = mention ? await hostAs("rooms/records/put/0.5", leaves.write, { key: replyKey, cleartext }) : { ok: false };
    const back = answered.ok ? await recordAs(by, replyKey) : undefined;
    return {
      wrote,
      evidence: {
        theMentionIsWritten: code(wrote),
        theAgentFindsIt: found,
        mentionAuthor: mention?.createdBy ?? null,
        theMentionNamesTheHandle: Boolean(mention?.cleartext?.body?.includes(`@${handle()}`)),
        reply: code(answered),
        replyReadBackByTheMentioner: Boolean(back),
        replyAuthorIsTheAgent: back?.createdBy === agent.identity.did,
        replyIsInReplyToTheMention: back?.cleartext?.inReplyTo?.key === key,
        replyBodyAsWritten: back?.cleartext?.body === cleartext.body,
      },
      mention,
      back,
      authorIs: mention?.createdBy === authorDid,
    };
  };
  const roundPasses = (r) => r.wrote.ok && r.evidence.theAgentFindsIt && r.evidence.theMentionNamesTheHandle && r.evidence.reply === "ok" && r.evidence.replyReadBackByTheMentioner && r.evidence.replyAuthorIsTheAgent && r.evidence.replyIsInReplyToTheMention && r.evidence.replyBodyAsWritten;

  // ── mention-owner ───────────────────────────────────────────────────────────────────────────────────────────
  await attempt("mention-owner", async () => {
    const r = await mentionRound("mention-owner", A, room.ownerPersonaDid, { body: () => `p1-exit ${ctx.runId}: the agent's answer to its owner` });
    if (r.status) return r;
    // The owner gate's input (D54): the host's author of the mention is the owner's persona.
    const evidence = { ...r.evidence, mentionAuthorIsTheOwnersPersona: r.authorIs };
    return put("mention-owner", roundPasses(r) && r.authorIs ? PASS : FAIL, evidence);
  });

  // ── mention-member ──────────────────────────────────────────────────────────────────────────────────────────
  await attempt("mention-member", async () => {
    const r = await mentionRound("mention-member", M, room.memberPersonaDid, { body: () => OTHERS_REPLY });
    if (r.status) return r;
    const body = r.back?.cleartext?.body ?? "";
    const evidence = {
      ...r.evidence,
      mentionAuthorIsTheMembersPersona: r.authorIs,
      mentionAuthorIsNotTheOwner: Boolean(r.mention) && r.mention.createdBy !== room.ownerPersonaDid,
      replyIsTheFixedReply: body === OTHERS_REPLY,
      replyHasNoHandleAndNoMentions: Boolean(r.back) && !body.includes("@") && r.back.cleartext?.mentions === undefined,
    };
    const ok = roundPasses(r) && r.authorIs && evidence.replyIsTheFixedReply && evidence.replyHasNoHandleAndNoMentions;
    return put("mention-member", ok ? PASS : FAIL, evidence);
  });

  // ── member-list ─────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("member-list", async () => {
    if (!agent) return blocked("member-list", needsConnect);
    // The room's own member list is the community's (vtc/rooms/community/members/list/0.2), asked by a VTC
    // administrator signing as itself, never through rooms/keys/act (whose types are rooms/*, offers and the
    // caller's own memberships). The lab VTA's administrator is the lab's VTC administrator too.
    const answer = await host.call(ctx.admin, "vtc/rooms/community/members/list/0.2", { roomId: room.roomId });
    if (!answer.ok || !Array.isArray(answer.payload?.items)) return put("member-list", FAIL, { members: code(answer) }, "the member list did not answer; it is never read as an empty list");
    const members = answer.payload.items.filter((m) => m?.state === "admitted").map((m) => m.member);
    const records = await asPersona(A, "rooms/records/list/0.6", {});
    if (!records.ok || !Array.isArray(records.payload?.records)) return put("member-list", FAIL, { memberships: "ok", records: code(records) }, "the room's records did not list");
    const authors = [...new Set(records.payload.records.map((r) => r.createdBy).filter(Boolean))];
    const evidence = {
      members: members.length,
      theOwnersPersonaIsAMember: members.includes(room.ownerPersonaDid),
      theMembersPersonaIsAMember: members.includes(room.memberPersonaDid),
      theAgentIsAMember: members.includes(agent.identity.did),
      theAgentIsAnAuthor: authors.includes(agent.identity.did),
    };
    const ok = evidence.theOwnersPersonaIsAMember && evidence.theMembersPersonaIsAMember && !evidence.theAgentIsAMember && evidence.theAgentIsAnAuthor;
    return put("member-list", ok ? PASS : FAIL, evidence);
  });

  // ── revoke ──────────────────────────────────────────────────────────────────────────────────────────────────
  let held;
  await attempt("revoke", async () => {
    if (!added || !deviceId) return blocked("revoke", needsAdd);
    // Fresh leaves just before the revoke: these are the ones the tail follows.
    const mintedAt = ctx.now();
    const tailLeaves = { read: await present("read"), write: await present("write") };
    const memoryBefore = await vta.call(agent.session, "vta/memory/get/0.2", { contextId: inside, keys: ["note/1"], purpose: "taskExecution" });
    const device = await deviceOf(deviceId);
    const revoke = await owner("acl/revoke/0.3", { subject: device?.consumerDid ?? "did:key:unknown", revocation: { kind: "entry" } });
    const revokedAt = ctx.now();
    const deviceStillListed = Boolean(await deviceOf(deviceId));
    const entryStillListed = Boolean(await entryOf(agent.identity.did));
    const after = {
      present: await present("read"),
      memory: await vta.call(agent.session, "vta/memory/get/0.2", { contextId: inside, keys: ["note/1"], purpose: "taskExecution" }),
      signIn: await vta.trySignIn(agent.identity),
    };
    const evidence = {
      presentBefore: { read: code(tailLeaves.read), write: code(tailLeaves.write) },
      memoryReadBefore: code(memoryBefore),
      deviceNamesTheAgent: device?.consumerDid === agent.identity.did,
      revokeByTheKeyTheDeviceNames: code(revoke),
      deviceStillListed,
      entryStillListed,
      theAgentsNextPresent: code(after.present),
      theAgentsNextMemoryRead: code(after.memory),
      signInAgain: signInWord(after.signIn),
      refusalsAccepted: {
        theAgentsNextPresent: `${ACCESS_REFUSAL_WORDS}, or http 401 (the session the revoke ended)`,
        theAgentsNextMemoryRead: `${REVOKED_READ_CODES.join(" or ")}, or http 401 (the session the revoke ended)`,
        signInAgain: `${SIGN_IN_REFUSED_CODE}, or ${ACCESS_REFUSAL_WORDS}`,
      },
    };
    if (revoke.ok && tailLeaves.read.ok && tailLeaves.write.ok) held = { ...tailLeaves, mintedAt, revokedAt };
    const ok =
      tailLeaves.read.ok &&
      tailLeaves.write.ok &&
      memoryBefore.ok &&
      revoke.ok &&
      !deviceStillListed &&
      !entryStillListed &&
      (refusedAccess(after.present) || sessionEnded(after.present)) &&
      (refusedWith(after.memory, ...REVOKED_READ_CODES) || sessionEnded(after.memory)) &&
      signInRefused(after.signIn);
    return put("revoke", ok ? PASS : FAIL, evidence);
  });

  // ── tail ────────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("tail", async () => {
    if (!ctx.tail?.enabled) return blocked("tail", "the tail is a long-running run of 4 hours or more after Revoke: run with --tail");
    if (!held) return blocked("tail", "the revoke row left no leaves minted before the revoke");
    const until = Math.max(leafExpiry(held.read) ?? NaN, leafExpiry(held.write) ?? NaN);
    const base = { mintedAt: wireTime(held.mintedAt), revokedAt: wireTime(held.revokedAt) };
    if (!Number.isFinite(until)) return put("tail", FAIL, base, "a leaf minted before the revoke states no expiry");
    const lifetime = until - held.mintedAt;
    base.leafValidUntil = wireTime(until);
    base.leafLifetimeSeconds = Math.round(lifetime / 1000);
    if (lifetime > FOUR_HOURS_MS + CLOCK_SLACK_MS) return put("tail", FAIL, base, "a leaf minted before the revoke lives longer than 4 hours; the run does not wait it out");
    const probes = [];
    const last = { read: null, write: null };
    const first = { read: null, write: null };
    const probe = async (n) => {
      const at = ctx.now();
      const read = await host.call(agent.identity, "rooms/records/list/0.6", { roomId: room.roomId, presentation: held.read.payload?.presentation });
      const write = await host.call(agent.identity, "rooms/records/put/0.5", { roomId: room.roomId, presentation: held.write.payload?.presentation, key: `p1-exit/${ctx.runId}/tail/${n}`, cleartext: { body: `p1-exit tail probe ${n}` } });
      for (const [name, answer] of [["read", read], ["write", write]]) {
        if (answer.ok) last[name] = wireTime(at);
        else if (!first[name] && isRefusal(answer)) first[name] = wireTime(at);
      }
      const p = { at: wireTime(at), read: code(read), write: code(write) };
      probes.push(p);
      return { read, write };
    };
    // Probe now, then every interval until past the expiry and the grace, then once more.
    let n = 0;
    let latest = await probe(n);
    const stopAt = until + (ctx.tail.graceMs ?? CLOCK_SLACK_MS);
    while (ctx.now() < stopAt) {
      await ctx.sleep(Math.min(ctx.tail.intervalMs, Math.max(1000, stopAt - ctx.now())));
      n += 1;
      latest = await probe(n);
    }
    const evidence = {
      ...base,
      probes: probes.length,
      firstProbe: probes[0],
      finalProbe: probes.at(-1),
      lastWorkedAt: last,
      firstRefusedAt: first,
      workedRightAfterRevoke: { read: probes[0].read === "ok", write: probes[0].write === "ok" },
      refusedBeforeItsExpiry: { read: Boolean(first.read) && Date.parse(first.read) < until, write: Boolean(first.write) && Date.parse(first.write) < until },
      errors: probes.filter((p) => p.read.startsWith("error") || p.read.startsWith("no answer") || p.write.startsWith("error") || p.write.startsWith("no answer")),
      refusalsAccepted: ACCESS_REFUSAL_WORDS,
      allProbes: probes,
    };
    // Judged: past the leaf's own expiry (at most 4 hours after it was minted) the host refuses both. A leaf that
    // stopped earlier is recorded, not failed: the plan's claim is "up to 4 hours".
    const ok = refusedAccess(latest.read) && refusedAccess(latest.write);
    return put("tail", ok ? PASS : FAIL, evidence, ok ? undefined : "past the leaf's expiry the host still served it, or did not refuse it");
  });

  for (const row of ROWS) if (row.hcp && wanted(row.id)) put(row.id, NOT_RUN, {}, HCP_PENDING);
  return rows;
}

/**
 * The counts, and two words: the P1 run's own (PASS only when every non-HCP row passed and every one ran) and the
 * HCP rows' (never PASS until they run; they never change the P1 run's word, §7.17 fallback).
 */
export function summarize(rows) {
  const isHcp = (row) => Boolean(ROWS.find((meta) => meta.id === row.id)?.hcp);
  const base = rows.filter((row) => !isHcp(row));
  const hcp = rows.filter(isHcp);
  const count = (list, status) => list.filter((row) => row.status === status).length;
  const summary = { rows: rows.length, pass: count(base, PASS), fail: count(base, FAIL), notRun: count(base, NOT_RUN), hcpNotRun: count(hcp, NOT_RUN), hcpPass: count(hcp, PASS), hcpFail: count(hcp, FAIL) };
  const baseIds = ROWS.filter((row) => !row.hcp).map((row) => row.id);
  const complete = base.length === baseIds.length && baseIds.every((id) => base.some((row) => row.id === id));
  const exit = summary.fail > 0 ? FAIL : complete && base.every((row) => row.status === PASS) ? PASS : "INCOMPLETE";
  const hcpIds = ROWS.filter((row) => row.hcp).map((row) => row.id);
  const hcpExit = summary.hcpFail > 0 ? FAIL : hcp.length === hcpIds.length && hcp.every((row) => row.status === PASS) ? PASS : "NOT RUN";
  return { summary, exit, hcpExit };
}
