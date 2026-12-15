// The room step's pure parts (lib/hcpRoom.mjs). Run: node --test e2e/lab-agent-connect/lib/
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { readRoomFile } from "../../../tsp-reference/ref-25-agent-pairing/p1-exit/run.mjs";
import {
  ROOM_ASSUMPTIONS,
  ROOM_CONTEXTS,
  admittedMembers,
  approveResponsePayload,
  attestPayload,
  didKeyOfCreatedKey,
  externalVtaStatus,
  keyIdOfCreatedKey,
  memberClientEntry,
  membersAddPayload,
  offeredCredentials,
  offlineWriteActions,
  p1RoomFile,
  parseApproverInvite,
  receivePayload,
  messagingNotRunningYet,
  roomIdOfCreated,
  stepUpRequestOf,
  vtcRoomsEntry,
} from "./hcpRoom.mjs";

const OWNER = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
const MEMBER = "did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG";
const VTC = "did:webvh:QmScid:vtc-lab.trycloudflare.com";
const ROOM = "did:webvh:QmRoom:vtc-lab.trycloudflare.com:room-dids:r1";

// vtc admin enrol-approver's stderr at 3a1abb27 (vtc-service main.rs), with made-up values.
const INVITE = `✅ step-up approver invite minted
   Subject:     ${OWNER}
   Invite id:   sui_0123456789abcdef
   Expires:     2026-12-02T03:00:00Z

Enrolment URL (one-shot):
   https://vtc-lab.trycloudflare.com/admin/enrol-approver#token=sua_AbC-123_xyz

Claim code (deliver via a SEPARATE channel — Signal/SMS/in person):
   ABCD-EFGH-JKLM
`;

test("parseApproverInvite: the token is the URL fragment, not the invite id; the claim code follows its heading", () => {
  const i = parseApproverInvite(INVITE);
  assert.equal(i.token, "sua_AbC-123_xyz");
  assert.equal(i.inviteId, "sui_0123456789abcdef");
  assert.equal(i.claimCode, "ABCD-EFGH-JKLM");
  assert.equal(i.expiresAt, "2026-12-02T03:00:00Z");
  assert.throws(() => parseApproverInvite("refusing: the daemon is running"), /no token or claimCode/);
});

test("didKeyOfCreatedKey: did:key from a z6Mk publicKey only", () => {
  assert.equal(didKeyOfCreatedKey({ key: { publicKey: OWNER.slice(8) } }), OWNER);
  assert.throws(() => didKeyOfCreatedKey({ key: { publicKey: "zQ3sh..." } }), /no Ed25519/);
  assert.throws(() => didKeyOfCreatedKey({}), /no Ed25519/);
});

test("keyIdOfCreatedKey: the VTA's keyId, which an entry's listed keys must name", () => {
  assert.equal(keyIdOfCreatedKey({ key: { keyId: "m/26'/2'/2'/0'", publicKey: "z6Mk" } }), "m/26'/2'/2'/0'");
  assert.throws(() => keyIdOfCreatedKey({ key: { publicKey: "z6Mk" } }), /no keyId/);
  assert.throws(() => keyIdOfCreatedKey({ key: { keyId: " " } }), /no keyId/);
});

test("vtcRoomsEntry: the VTC's did:webvh, initiator on its context, the listed room capabilities", () => {
  const e = vtcRoomsEntry(VTC);
  assert.equal(e.role, "initiator");
  assert.deepEqual(e.act, { scope: "contexts", contexts: ["vtc"] });
  assert.deepEqual(
    e.capabilities.grants.map((g) => g.capability),
    ["key-mint", "credential-write", "vault-write", "room-open", "vault-read"],
  );
  assert.throws(() => vtcRoomsEntry(OWNER), /not a did:webvh/);
});

test("memberClientEntry: role admin (rooms/keys/act refuses a delegate), acting in room-member only; not an AI agent kind", () => {
  const e = memberClientEntry(MEMBER);
  assert.equal(e.role, "admin");
  assert.deepEqual(e.act, { scope: "contexts", contexts: [ROOM_CONTEXTS.member] });
  assert.equal(e.consumerKind, undefined);
  assert.throws(() => memberClientEntry("did:webvh:x:y"), /not an Ed25519 did:key/);
});

test("stepUpRequestOf: only a refusal that carries a full stepUpRequest", () => {
  const req = { subject: OWNER, challenge: "c", boundTo: "b", accepts: ["approverSigned"] };
  assert.equal(stepUpRequestOf({ ok: false, code: "permissionDenied", payload: { details: { stepUpRequest: req } } }), req);
  assert.equal(stepUpRequestOf({ ok: false, code: "permissionDenied", payload: { message: "run vtc admin enrol-approver" } }), undefined);
  assert.equal(stepUpRequestOf({ ok: true, payload: { details: { stepUpRequest: req } } }), undefined);
  assert.equal(stepUpRequestOf(undefined), undefined);
});

test("attestPayload and approveResponsePayload: the statement's members, no sessionId", () => {
  const p = attestPayload({ purpose: "stepUp", subject: OWNER, audience: VTC, challenge: "c", boundTo: "b" });
  assert.deepEqual(p, { purpose: "stepUp", subject: OWNER, audience: VTC, challenge: "c", boundTo: "b" });
  assert.throws(() => attestPayload({ purpose: "login", subject: OWNER, audience: VTC, challenge: "c", boundTo: "b" }), /enrol or stepUp/);
  assert.throws(() => attestPayload({ purpose: "enrol", subject: OWNER, audience: VTC, challenge: "", boundTo: "b" }), /needs challenge/);
  const statement = { type: "x", payload: p, proof: { proofValue: "z1" } };
  const r = approveResponsePayload({ subject: OWNER, challenge: "c", boundTo: "b" }, statement);
  assert.deepEqual(r, { subject: OWNER, challenge: "c", decision: "approved", evidence: { kind: "approverSigned", statement } });
  assert.equal("sessionId" in r, false);
  assert.throws(() => approveResponsePayload({ subject: OWNER, challenge: "c" }, { payload: p }), /not signed/);
});

test("roomIdOfCreated: the DID at room.room.roomId", () => {
  assert.equal(roomIdOfCreated({ room: { room: { roomId: ROOM }, label: "x" }, roomProfile: "written" }), ROOM);
  assert.throws(() => roomIdOfCreated({ room: ROOM }), /no room DID/);
});

test("membersAddPayload: read and write, a whole-second validUntil", () => {
  const p = membersAddPayload(ROOM, MEMBER, new Date("2026-12-01T00:00:00.123Z"), 30);
  assert.deepEqual(p, { roomId: ROOM, member: MEMBER, actions: ["read", "write"], validUntil: "2026-12-31T00:00:00Z", reason: "lab P1 room" });
});

test("offlineWriteActions: the acknowledge items for an offline acl add naming the DID", () => {
  const item = (over) => ({ actionId: "a", category: "acknowledge", typeUri: "https://trusttasks.org/spec/vtc/operator/offline-write/0.2", payload: { command: "aclAdd", dids: [OWNER] }, ...over });
  const items = [item(), item({ actionId: "b", category: "consent" }), item({ actionId: "c", payload: { command: "aclAdd", dids: [MEMBER] } }), item({ actionId: "d", payload: { command: "enrolApprover", dids: [OWNER] } })];
  assert.deepEqual(offlineWriteActions(items, OWNER).map((a) => a.actionId), ["a"]);
  assert.deepEqual(offlineWriteActions(undefined, OWNER), []);
});

test("admittedMembers: state admitted only", () => {
  assert.deepEqual(admittedMembers({ items: [{ member: OWNER, state: "admitted" }, { member: MEMBER, state: "offered" }] }), [OWNER]);
  assert.deepEqual(admittedMembers({}), []);
});

test("offeredCredentials: the room's membership and authority from offers/list/0.4, parsed from their JSON strings", () => {
  const room = "did:webvh:Qm1:vtc.example:rooms:r1";
  const vc = (kind) => JSON.stringify({ type: ["VerifiableCredential", kind], issuer: room, proof: { type: "DataIntegrityProof" } });
  const item = { roomId: room, state: "accepted", credentials: { invitation: vc("InvitationCredential"), membership: vc("MembershipCredential"), authority: vc("AuthorityCredential") } };
  const got = offeredCredentials({ items: [{ roomId: "did:webvh:other", credentials: {} }, item] }, room);
  assert.deepEqual(got.membership.type, ["VerifiableCredential", "MembershipCredential"]);
  assert.deepEqual(got.authority.type, ["VerifiableCredential", "AuthorityCredential"]);
  assert.equal("invitation" in got, false);
  assert.throws(() => offeredCredentials({ items: [] }, room), /lists no offer/);
  assert.throws(() => offeredCredentials({ items: [{ ...item, credentials: { ...item.credentials, authority: "not json" } }] }, room), /no authority credential/);
  assert.throws(() => offeredCredentials({ items: [{ ...item, credentials: { membership: vc("MembershipCredential") } }] }, room), /no authority credential/);
});

test("receivePayload: the credential and the persona's context, nothing else", () => {
  assert.deepEqual(receivePayload({ id: "x" }, "room-owner"), { credential: { id: "x" }, contextId: "room-owner" });
  assert.throws(() => receivePayload("{}", "room-owner"), /credential object/);
  assert.throws(() => receivePayload({}, ""), /context/);
});

test("externalVtaStatus: lab/vta.sh's shape plus external", () => {
  const s = externalVtaStatus({ baseUrl: "http://127.0.0.1:8172", vtaDid: VTC, adminDid: OWNER, adminSeedFile: "/lab/admin.seed", commit: "3a1abb27d4e9", version: "hcp-3a1abb27", project: "lab-hcp" });
  assert.equal(s.external, "docker compose project lab-hcp");
  assert.equal(s.running, true);
  assert.equal(s.binarySha256, null);
  assert.deepEqual(s.source, { repository: "OpenVTC/verifiable-trust-infrastructure", commit: "3a1abb27d4e9", version: "hcp-3a1abb27" });
  assert.throws(() => externalVtaStatus({ baseUrl: "x" }), /needs vtaDid/);
});

test("p1RoomFile: what p1-exit's readRoomFile accepts, the member seed inside the lab dir", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hcp-room-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seed = join(dir, "member.seed");
  writeFileSync(seed, "00".repeat(32));
  const room = p1RoomFile({ roomId: ROOM, hostDid: VTC, hostUrl: "http://127.0.0.1:8272/v1", ownerPersonaDid: OWNER, ownerPersonaKeyId: "m/26'/2'/2'/0'", memberPersonaDid: MEMBER, memberSeedFile: seed });
  assert.equal(room.tier, "open");
  assert.equal(room.personaContext, ROOM_CONTEXTS.owner);
  const file = join(dir, "p1-room.json");
  writeFileSync(file, JSON.stringify(room));
  assert.deepEqual(readRoomFile(file, dir), room);
  assert.throws(() => p1RoomFile({ ...room, memberPersonaDid: OWNER }), /one DID/);
  assert.throws(() => p1RoomFile({ ...room, roomId: "" }), /no roomId/);
});

test("ROOM_ASSUMPTIONS: each unconfirmed shape is written down", () => {
  assert.ok(ROOM_ASSUMPTIONS.length >= 8);
  for (const a of ROOM_ASSUMPTIONS) assert.equal(typeof a, "string");
});

test("messagingNotRunningYet: only the VTC's 422 keyHolderUnavailable 'messaging is not running yet' is retried", () => {
  const msg = "the community's VTA could not be reached: VTC messaging is not running yet";
  assert.equal(messagingNotRunningYet({ ok: false, status: 422, code: "vtc/rooms/community/create:keyHolderUnavailable", message: msg }), true);
  assert.equal(messagingNotRunningYet({ ok: false, status: 422, code: "keyHolderUnavailable", message: msg }), true);
  assert.equal(messagingNotRunningYet({ ok: false, status: 422, code: "vtc/rooms/community/create:keyHolderUnavailable", message: "the key holder refused" }), false);
  assert.equal(messagingNotRunningYet({ ok: false, status: 403, code: "permissionDenied", message: msg }), false);
  assert.equal(messagingNotRunningYet({ ok: false, status: 500, code: "keyHolderUnavailable", message: msg }), false);
  assert.equal(messagingNotRunningYet({ ok: true, status: 200, payload: {} }), false);
  assert.equal(messagingNotRunningYet(undefined), false);
});
