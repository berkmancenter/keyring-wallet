/**
 * The room step on the HCP stack (`hcp/stack.mjs room`; README, "Rooms on the HCP stack"): its pure parts. The step
 * makes one community-owned open room at the stack's VTC, an owner persona and a second member, and writes what the P1
 * run (tsp-reference/ref-25-agent-pairing/p1-exit) reads: `<lab dir>/p1-room.json` and `<lab dir>/vta/status.json`.
 *
 * Shapes are VTI's at the lab's commit (3a1abb27), read from its source; the ones a live run has not yet confirmed are
 * in ROOM_ASSUMPTIONS, which the step prints and the README and the PR repeat.
 *
 * @module e2e/lab-agent-connect/lib/hcpRoom
 */

/** The VTA contexts the personas live in: the owner's (the P1 run's personaContext) and the second member's. */
export const ROOM_CONTEXTS = Object.freeze({ owner: "room-owner", member: "room-member" });

const DID_KEY = /^did:key:z6Mk[1-9A-HJ-NP-Za-km-z]+$/;

/** What this step takes on trust from VTI's source at 3a1abb27, not yet from a live answer. */
export const ROOM_ASSUMPTIONS = Object.freeze([
  "`vtc setup` writes no `[rooms.community]`; the entrypoint adds `context = \"vtc\"` (the VTC's own VTA context) before the first serve.",
  "The VTC reaches its VTA as its own did:webvh, which has no VTA entry after setup; the step grants it role `initiator` on context `vtc` with key-mint, credential-write, vault-write, room-open and vault-read (docs/03-vtc/community-rooms.md).",
  "The shipped default `rooms` policy allows community-owned open rooms and is active after setup.",
  "`vtc admin enrol-approver` prints its invite on stderr; the token is the URL fragment after `#token=` (`sua_…`), not the invite id.",
  "The approver is a separate, fresh did:key (an approver ever bound is burned); its attest statement is a full signed Trust Task (eddsa-jcs-2022, purpose authentication) addressed to the VTC.",
  "community/create and members/add are refused `permissionDenied` with `details.stepUpRequest`; approve-response/0.7 signed by the admin with an approverSigned statement records a mark keyed by the task type and payload, so a new document with the same payload passes.",
  "The room's DID is at `payload.room.room.roomId` of the community/create answer.",
  "A persona is a VTA-held Ed25519 key; its did:key is `did:key:` + the key's `publicKey` (z6Mk multibase). The lab admin (act scope all) may act as one in room-owner; the second member's client, role application on room-member, may act as one there.",
  "offers/accept {roomId} through rooms/keys/act moves the member to `admitted` and stores nothing at the VTA: the step then lists the offer again as the persona (offers/list/0.4 keeps an accepted one listed for seven days) and stores its membership and authority credentials (JSON strings) with the lab admin's vault/credentials/receive into the persona's context. rooms/keys/act and rooms/keys/present find a member only by those (vta-service room_oracle::principals: issuerNotPrincipal, or 422 taskFailed notFound, without them); the member's own client, role application, has no vault-write.",
  "VTI-VTC-023's item may not be acknowledgeable by the lab admin (the acknowledgers are the admins at the time of the write); a refusal there is recorded and harmless.",
]);

/**
 * The invite `vtc admin enrol-approver` prints (on stderr): `{ inviteId, expiresAt, url, token, claimCode }`, or
 * throws naming what is missing. The claim code is the first non-empty line after the "Claim code" heading.
 */
export function parseApproverInvite(text) {
  const lines = String(text ?? "").split("\n");
  const after = (label) => lines.find((l) => l.trim().startsWith(label))?.trim().slice(label.length).trim() ?? "";
  const url = lines.map((l) => l.trim()).find((l) => /^https?:\/\/\S+#token=/.test(l)) ?? "";
  const token = url.match(/#token=([A-Za-z0-9_-]+)/)?.[1] ?? "";
  const heading = lines.findIndex((l) => /^\s*Claim code/.test(l));
  const claimCode = heading < 0 ? "" : (lines.slice(heading + 1).find((l) => l.trim()) ?? "").trim();
  const out = { inviteId: after("Invite id:"), expiresAt: after("Expires:"), url, token, claimCode };
  const missing = ["token", "claimCode"].filter((k) => !out[k]);
  if (missing.length) throw new Error(`the approver invite gives no ${missing.join(" or ")} (vtc admin enrol-approver's output changed?)`);
  return out;
}

/** The did:key of a VTA key from keys/create/0.1's answer (`{ key: { publicKey } }`), or throws. */
export function didKeyOfCreatedKey(payload) {
  const pk = payload?.key?.publicKey;
  const did = `did:key:${pk}`;
  if (typeof pk !== "string" || !DID_KEY.test(did)) throw new Error(`keys/create gave no Ed25519 multibase publicKey: ${JSON.stringify(payload?.key ?? payload).slice(0, 200)}`);
  return did;
}

/** The VTA's keyId of a key from keys/create/0.1's answer (`{ key: { keyId } }`), or throws. */
export function keyIdOfCreatedKey(payload) {
  const id = payload?.key?.keyId;
  if (typeof id !== "string" || !id.trim()) throw new Error(`keys/create gave no keyId: ${JSON.stringify(payload?.key ?? payload).slice(0, 200)}`);
  return id;
}

/** The VTA entry the VTC's own DID needs to open community rooms (VtaLink signs as the VTC's did:webvh). */
export function vtcRoomsEntry(vtcDid, context = "vtc") {
  if (!/^did:webvh:\S+$/.test(String(vtcDid ?? ""))) throw new Error(`the VTC's DID is not a did:webvh: ${vtcDid}`);
  return {
    subject: vtcDid,
    role: "initiator",
    act: { scope: "contexts", contexts: [context] },
    keys: { scope: "all" },
    capabilities: { scope: "listed", grants: ["key-mint", "credential-write", "vault-write", "room-open", "vault-read"].map((capability) => ({ capability })) },
    purposes: { scope: "any" },
    label: "VTC community rooms (lab)",
  };
}

/**
 * The second member's client at the VTA: role admin, acting in room-member only. From VTI 5175314c (#2950)
 * rooms/keys/act refuses any narrower role as a delegate ("a delegate presents under its own identifier"): only an admin
 * entry is the member's own client. The contexts scope keeps it out of every other context.
 */
export function memberClientEntry(subject, context = ROOM_CONTEXTS.member) {
  if (!DID_KEY.test(String(subject ?? ""))) throw new Error(`the second member's client is not an Ed25519 did:key: ${subject}`);
  return {
    subject,
    role: "admin",
    act: { scope: "contexts", contexts: [context] },
    keys: { scope: "all" },
    capabilities: { scope: "ceiling" },
    purposes: { scope: "any" },
    label: "P1 second member (lab rooms)",
  };
}

/** The step-up request in a refusal (`readAnswer`'s shape), or undefined when the refusal is anything else. */
export function stepUpRequestOf(answer) {
  if (!answer || answer.ok) return undefined;
  const req = answer.payload?.details?.stepUpRequest;
  return req && typeof req.challenge === "string" && typeof req.boundTo === "string" && typeof req.subject === "string" ? req : undefined;
}

/** The approver's attest/0.1 payload: `enrol` for the redeem ceremony, `stepUp` for a step-up answer. */
export function attestPayload({ purpose, subject, audience, challenge, boundTo }) {
  if (!["enrol", "stepUp"].includes(purpose)) throw new Error(`attest purpose is enrol or stepUp, not ${purpose}`);
  for (const [k, v] of Object.entries({ subject, audience, challenge, boundTo })) if (typeof v !== "string" || !v) throw new Error(`attest needs ${k}`);
  return { purpose, subject, audience, challenge, boundTo };
}

/** approve-response/0.7's payload for a step-up request, with the approver's signed statement. No sessionId. */
export function approveResponsePayload(request, statement) {
  if (!statement?.proof) throw new Error("the approver's statement is not signed");
  return { subject: request.subject, challenge: request.challenge, decision: "approved", evidence: { kind: "approverSigned", statement } };
}

/** The room's DID from community/create/0.6's answer. */
export function roomIdOfCreated(payload) {
  const id = payload?.room?.room?.roomId;
  if (typeof id !== "string" || !id.startsWith("did:")) throw new Error(`community/create gave no room DID at room.room.roomId: ${JSON.stringify(payload).slice(0, 300)}`);
  return id;
}

/** members/add/0.2 for a persona: read and write, valid for `days`. */
export function membersAddPayload(roomId, member, now, days = 30) {
  return { roomId, member, actions: ["read", "write"], validUntil: new Date(now.getTime() + days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z"), reason: "lab P1 room" };
}

/**
 * The membership and authority credentials of the persona's offer for `roomId`, from offers/list/0.4's answer
 * (`items[].credentials`, each a credential serialised as a JSON string), parsed for vault/credentials/receive; or
 * throws naming what is missing.
 */
export function offeredCredentials(payload, roomId) {
  const item = (payload?.items ?? []).find((i) => i?.roomId === roomId);
  if (!item) throw new Error(`offers/list lists no offer for ${roomId}: ${JSON.stringify((payload?.items ?? []).map((i) => ({ roomId: i?.roomId, state: i?.state })))}`);
  const out = {};
  for (const kind of ["membership", "authority"]) {
    const raw = item.credentials?.[kind];
    let parsed;
    try {
      parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      parsed = undefined;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`the offer for ${roomId} carries no ${kind} credential the vault can take`);
    out[kind] = parsed;
  }
  return out;
}

/** vault/credentials/receive/0.1's payload: a Data-Integrity credential, kept in the persona's context. */
export function receivePayload(credential, contextId) {
  if (!credential || typeof credential !== "object") throw new Error("vault/credentials/receive needs a credential object");
  if (typeof contextId !== "string" || !contextId) throw new Error("vault/credentials/receive needs the persona's context");
  return { credential, contextId };
}

/** The VTI-VTC-023 items to acknowledge: offline `acl add` writes naming `did`, from admin/actions/list/0.3. */
export function offlineWriteActions(actions, did) {
  return (actions ?? []).filter(
    (a) => a?.category === "acknowledge" && String(a?.typeUri ?? "").endsWith("/vtc/operator/offline-write/0.2") && a?.payload?.command === "aclAdd" && (a?.payload?.dids ?? []).includes(did),
  );
}

/** Which members are `admitted` in community/members/list/0.2's answer. */
export const admittedMembers = (payload) => (payload?.items ?? []).filter((m) => m?.state === "admitted").map((m) => m.member);

/**
 * `<lab dir>/vta/status.json` for the stack's VTA, in lab/vta.sh's shape plus `external`: vta.sh status then probes
 * baseUrl instead of a pid, and up and down leave it alone.
 */
export function externalVtaStatus({ baseUrl, vtaDid, adminDid, adminSeedFile, commit, version, project }) {
  for (const [k, v] of Object.entries({ baseUrl, vtaDid, adminDid, adminSeedFile, commit, project })) if (typeof v !== "string" || !v) throw new Error(`the VTA status needs ${k}`);
  return {
    running: true,
    baseUrl,
    vtaDid,
    adminDid,
    adminSeedFile,
    source: { repository: "OpenVTC/verifiable-trust-infrastructure", commit, version: version ?? null },
    binarySha256: null,
    external: `docker compose project ${project}`,
  };
}

/** `<lab dir>/p1-room.json` in the shape p1-exit's readRoomFile reads (every member a non-empty string). */
export function p1RoomFile({ roomId, hostDid, hostUrl, ownerPersonaDid, ownerPersonaKeyId, memberPersonaDid, memberSeedFile, personaContext = ROOM_CONTEXTS.owner }) {
  const room = { roomId, hostDid, hostUrl, tier: "open", personaContext, ownerPersonaDid, ownerPersonaKeyId, memberPersonaDid, memberSeedFile };
  const missing = Object.entries(room).filter(([, v]) => typeof v !== "string" || !v).map(([k]) => k);
  if (missing.length) throw new Error(`p1-room.json would give no ${missing.join(", ")}`);
  if (ownerPersonaDid === memberPersonaDid) throw new Error("the owner's and the second member's personas are one DID");
  return room;
}

/**
 * A refusal that only says "try again in a moment": the VTC answers HTTP before its messaging link to its VTA is up, and
 * `vtc/rooms/community/create` then fails `422 keyHolderUnavailable` ("the community's VTA could not be reached: VTC
 * messaging is not running yet"). Nothing else is retried: a refusal for any other reason is the answer.
 */
export function messagingNotRunningYet(answer) {
  return Boolean(answer) && answer.ok === false && answer.status === 422 && typeof answer.code === "string" && /(^|:)keyHolderUnavailable$/.test(answer.code) && /messaging is not running yet/i.test(answer.message ?? "");
}
