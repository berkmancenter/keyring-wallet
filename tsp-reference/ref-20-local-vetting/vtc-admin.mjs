/**
 * ref-20 — the community administrator's half of the lab ceremonies (peer
 * identity vetting, invitations, join decisions), as the VTC's own admin
 * console drives them.
 *
 * Two doors, chosen per command the way the console chooses them (VTI main,
 * vtc-service/admin-ui/src):
 *
 * - **Signed Trust Task documents** at `POST /v1/trust-tasks`. VTI #1824,
 *   #1827 and #1834 moved the administrator's verbs onto the signed-document
 *   spine and removed their bearer routes (`GET /v1/invitations` now answers
 *   the console's HTML). Each document is issued by the admin DID, addressed to
 *   the community's DID, stamped `issuedAt` (whole seconds — see
 *   `wireSeconds`), and carries an eddsa-jcs-2022 proof made for
 *   `authentication`. The VTC verifies the proof against the document's own
 *   `issuer` and reads that signer's ACL row (`trust_tasks/mod.rs`
 *   `admin_signer`); there is no sign-in, so these commands leave no pending
 *   challenge behind and are charged to the signer's own rate bucket, not the
 *   per-address anonymous one (`routing/trust_task_admission.rs`).
 * - **Bearer REST routes**, behind DID auth (`/v1/auth/challenge` → signed
 *   `auth/authenticate/0.1` → `/v1/auth/`): whoami and branding. Each sends
 *   the `Trust-Task` header its route is bound to, or none on a route mounted
 *   without one (`routes/mod.rs`) — as the console's `getJsonExempt` does.
 *   VTI 0.47 (#1858) retired these and the REST sign-in with them.
 * - **Signed first, REST if the VTC predates the task**: the vetter grant
 *   listing, resend, and the endorsement list and revoke. VTI 0.47 serves them
 *   only as signed documents; a VTC that answers `unsupportedType` (resend/0.2,
 *   the administrator's form, is newer than the rest) gets the bearer route
 *   it still has, and the label says which door answered.
 *
 * The signer is `di-proof.mjs`, which mirrors
 * `@bifold/trust-tasks/src/documentProof.ts` (JCS, proof-config-hash ||
 * document-hash, eddsa-jcs-2022).
 *
 * Output contract, which the e2e harness parses: log lines first (never a
 * `{`, never `->`), then `[ref-20] <label> -> <status>`, then the answer as
 * JSON — the response document's `payload` for a signed task, the body for a
 * REST route. A refusal prints its status and the `trust-task-error` payload
 * (`{ code, message }`) and still exits 0; a transport failure, or an answer
 * that is not JSON, exits 1 with one line on stderr.
 *
 * Usage:
 *   node vtc-admin.mjs <vtcBaseUrl/v1> <vtcDid> <adminCredentialJson> <command> [args]
 *
 *   signed Trust Tasks:
 *     invite <subjectDid> [role|none]       vtc/invitations/issue/0.1 (30 days; "none" sends no role)
 *     invitations-list                      vtc/invitations/list/0.1
 *     invitation-deliver <id> [offer|message]  vtc/invitations/deliver/0.1
 *     invitation-revoke <id>                vtc/invitations/revoke/0.1
 *     members [cursor]                      vtc/members/list/0.1, every page from cursor
 *     member-remove <did> [reason]          vtc/members/admin-remove/0.1 (the community's default disposition)
 *     join-list [status]                    vtc/join-requests/list/0.1, every page
 *     join-decide <id> [approved|rejected]  vtc/join-requests/decide/0.1
 *     manifest                              vtc/join-requests/manifest/0.2
 *     register-type <typeUri> [description] vtc/endorsement-types/register/0.1
 *     list-types                            vtc/endorsement-types/list/0.1, every page
 *     vetter-grant <memberDid> [validitySeconds]  vtc/vetting/vetters/grant/0.1
 *     put-policy <regoFile> [purpose] [name]      policy/upsert/0.2
 *     activate-policy <id> [purpose]        policy/activate/0.1 (purpose read from the revision if omitted)
 *     active-policies [purpose]             policy/active/0.1
 *     put-criterion <jsonFile>              vtc/schemas/accepts/register/0.1
 *     delete-criterion <id>                 vtc/schemas/accepts/delete/0.1
 *     criteria                              vtc/schemas/accepts/list/0.2 (a community that serves join 0.3)
 *     put-criterion-0.2 <jsonFile>          vtc/schemas/accepts/register/0.2 (admission, query + issuers, invitation, vetting)
 *   signed, REST on a VTC that predates the task:
 *     vetters-list                          vtc/vetting/vetters/grants/list/0.1, every page
 *     vetter-resend <memberDid>             vtc/vetting/vetters/resend/0.2
 *     endorsements                          vtc/endorsements/list/0.1, every page
 *     revoke-endorsement <id>               vtc/endorsements/revoke/0.1
 *   signed, rooms the community owns (admin-ui lib/community-rooms-api.ts), each behind a bound step-up:
 *     room-create [--record-members <list>] <label> [open|attributed|private] [reason]
 *                                           vtc/rooms/community/create/0.5; with --record-members (a comma list, e.g.
 *                                           kind,inReplyTo,writtenAt,memberProfile) create/0.6, whose room profile
 *                                           lists them (without it the profile lists none)
 *     room-member-add <roomId> <memberDid> <actions> [days] [reason]
 *                                           vtc/rooms/community/members/add/0.2; actions a comma list of read, write
 *                                           and curate (curate: a curator of that room); days default 30
 *     room-member-remove <roomId> <memberDid> [reason]  vtc/rooms/community/members/remove/0.2
 *     room-archive <roomId> [noAccess|readOnly] [reason] vtc/rooms/community/archive/0.1 (default noAccess: every
 *                                           credential the room issued is withdrawn at its host)
 *     room-remove <roomId> [graceDays] [reason]         vtc/rooms/community/remove/0.1 (graceDays absent: the default);
 *                                           an active room is refused (wrongState): archive it first
 *   signed, the admin's own step-up approver:
 *     approver-redeem <inviteUrlOrToken> <claimCode> <approverSeedOutFile>
 *                                           auth/step-up/approver/redeem/start/0.1 then redeem/finish/0.1: a fresh
 *                                           approver did:key, its 32-byte hex seed written to the file (mode 600,
 *                                           never over an existing one), bound to this admin by the invite
 *   REST (bearer; not on VTI 0.47):
 *     whoami, branding-show, branding-set <displayName> [logoUrl]
 *
 * An approver for the bound step-up: an administrator granted at the community is shown, once, an approver invite (a
 * URL `/admin/enrol-approver#token=…` and a claim code: admin-ui plugins/actions.tsx ApproverInviteView). Redeeming it
 * (admin-ui pages/EnrolApprover.tsx, lib/step-up-approvers.ts `redeemApproverStart`, `redeemApproverFinish`) is the
 * invited subject's own signature on redeem/start `{ token, claimCode }`, then on redeem/finish `{ enrollmentId,
 * approverDid, label?, statement }`, where the statement is the approver's attest/0.1 (`purpose: enrol`, `subject`,
 * `audience` from the start's answer, `challenge`, `boundTo` = the enrollmentId): proof that it holds the key.
 * e2e/lab-agent-connect/hcp/stack.mjs redeems the lab stack's invite the same way. `approver-redeem` does it as this
 * admin, with a fresh approver, and keeps its seed for VTC_STEPUP_APPROVER_SEED.
 *
 * A curator: VTI has no community role by that name (vtc-service src/acl/role.rs `VtcRole`: admin, moderator, issuer,
 * member, custom; vtc/members/role/set/0.1 moves between those). A room's curator is a member admitted to that room with
 * the `curate` action (admin-ui lib/community-rooms-api.ts MEMBER_ACTIONS: "Edit and remove what others wrote"), and
 * Keyring reads the role from it (packages/core connected-agents/rooms/hooks.ts `roleForAgents`). So `room-member-add …
 * read,write,curate` makes one, and `room-member-remove` takes it back.
 *
 * The bound step-up (admin-ui lib/signed-act.ts `postSignedWithStepUp`; vtc-service `acl::bound_step_up`): the VTC
 * refuses the first document with `details.stepUpRequest`, and the identical payload is sent again once the gesture is
 * recorded. With VTC_STEPUP_APPROVER_SEED (a file holding the 32-byte hex seed of a did:key enrolled as this admin's
 * step-up approver) the gesture is answered here: the approver's signed `auth/step-up/approver/attest/0.1` statement,
 * in an `auth/step-up/approve-response/0.7` the admin signs for assertionMethod (as e2e/lab-agent-connect/hcp/stack.mjs
 * does on the lab stack). Without it the refusal is printed as it came, with the admin console's step-up link.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateDidKeyHolder, signDocument } from "./di-proof.mjs";
import { withRetryAfter } from "./retry-after.mjs";

const SPEC = "https://trusttasks.org/spec/";

export const TASK = {
  // Signed documents (VTI main `vtc-service/src/trust_tasks/`).
  invitationIssue: `${SPEC}vtc/invitations/issue/0.1`,
  invitationList: `${SPEC}vtc/invitations/list/0.1`,
  invitationDeliver: `${SPEC}vtc/invitations/deliver/0.1`,
  invitationRevoke: `${SPEC}vtc/invitations/revoke/0.1`,
  membersList: `${SPEC}vtc/members/list/0.1`,
  memberAdminRemove: `${SPEC}vtc/members/admin-remove/0.1`,
  joinList: `${SPEC}vtc/join-requests/list/0.1`,
  joinDecide: `${SPEC}vtc/join-requests/decide/0.1`,
  manifest: `${SPEC}vtc/join-requests/manifest/0.2`,
  typeRegister: `${SPEC}vtc/endorsement-types/register/0.1`,
  typeList: `${SPEC}vtc/endorsement-types/list/0.1`,
  acceptsRegister: `${SPEC}vtc/schemas/accepts/register/0.1`,
  acceptsDelete: `${SPEC}vtc/schemas/accepts/delete/0.1`,
  acceptsList02: `${SPEC}vtc/schemas/accepts/list/0.2`,
  acceptsRegister02: `${SPEC}vtc/schemas/accepts/register/0.2`,
  joinDiscoveryShow: `${SPEC}vtc/community/join-discovery/show/0.1`,
  joinDiscoveryUpdate: `${SPEC}vtc/community/join-discovery/update/0.1`,
  memberRemove: `${SPEC}vtc/members/admin-remove/0.1`,
  memberCredentials: `${SPEC}vtc/members/credentials/0.1`,
  vettersGrant: `${SPEC}vtc/vetting/vetters/grant/0.1`,
  vettersGrantsList: `${SPEC}vtc/vetting/vetters/grants/list/0.1`,
  vettersResendAdmin: `${SPEC}vtc/vetting/vetters/resend/0.2`,
  policyUpsert: `${SPEC}policy/upsert/0.2`,
  policyGet: `${SPEC}policy/get/0.1`,
  policyActivate: `${SPEC}policy/activate/0.1`,
  policyActive: `${SPEC}policy/active/0.1`,
  // Bearer sign-in, and the REST routes bound to a task.
  challenge: `${SPEC}auth/challenge/0.1`,
  authenticate: `${SPEC}auth/authenticate/0.1`,
  whoami: `${SPEC}auth/whoami/0.1`,
  vettersResend: `${SPEC}vtc/vetting/vetters/resend/0.1`,
  endorsementList: `${SPEC}vtc/endorsements/list/0.1`,
  endorsementRevoke: `${SPEC}vtc/endorsements/revoke/0.1`,
  // Rooms the community owns (admin-ui lib/community-rooms-api.ts, the versions it sends).
  roomCreate: `${SPEC}vtc/rooms/community/create/0.5`,
  // create/0.6 is 0.5 and the record members the room's profile lists (vtc-service-v0.41.0 docs/03-vtc/community-rooms.md
  // "Replies and reactions"); sent only when room-create is given --record-members.
  roomCreateWithMembers: `${SPEC}vtc/rooms/community/create/0.6`,
  roomMemberAdd: `${SPEC}vtc/rooms/community/members/add/0.2`,
  roomMemberRemove: `${SPEC}vtc/rooms/community/members/remove/0.2`,
  roomArchive: `${SPEC}vtc/rooms/community/archive/0.1`,
  roomRemove: `${SPEC}vtc/rooms/community/remove/0.1`,
  // The bound step-up's answer and the approver's statement in it.
  stepUpAnswer: `${SPEC}auth/step-up/approve-response/0.7`,
  stepUpAttest: `${SPEC}auth/step-up/approver/attest/0.1`,
  // An administrator's approver invite, redeemed (admin-ui lib/step-up-approvers.ts).
  approverRedeemStart: `${SPEC}auth/step-up/approver/redeem/start/0.1`,
  approverRedeemFinish: `${SPEC}auth/step-up/approver/redeem/finish/0.1`,
};

/**
 * A comma list of a room profile's record members, checked as create/0.6's `RoomRecordMembers` is (vtc-service-v0.41.0
 * admin-ui/openapi.json `VtcRoomsCommunityCreateV0_6RoomRecordMembers`): 1 to 32 names, each `^[a-z][A-Za-z0-9]*$` and
 * at most 64 characters, each once. A value the community does not know is kept, never refused, so none is refused
 * here either: `memberProfile` (a member's name record, rooms/_shared/0.3) is not among the schema's defined values.
 */
export function roomRecordMembers(list) {
  const members = String(list ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const bad = members.filter((m) => !/^[a-z][A-Za-z0-9]*$/.test(m) || m.length > 64);
  if (!members.length || members.length > 32 || bad.length || new Set(members).size !== members.length)
    throw new Error(`record members are a comma list of 1 to 32 names like kind or memberProfile, each once (got "${list ?? ""}")`);
  return members;
}

/**
 * room-create's arguments as the task it sends and that task's payload: `[--record-members <list>] <label>
 * [open|attributed|private] [reason…]`. Without --record-members it is create/0.5 as before, and the room's profile
 * lists none; with it, create/0.6 carrying them, which the community writes into the room's profile at creation.
 */
export function roomCreateRequest(args) {
  const rest = [...args];
  let recordMembers;
  const at = rest.findIndex((a) => a === "--record-members" || String(a).startsWith("--record-members="));
  if (at >= 0) {
    const [flag] = rest.splice(at, 1);
    recordMembers = roomRecordMembers(flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : rest.splice(at, 1)[0]);
  }
  const [label, visibility = "open", ...reason] = rest;
  if (!label) throw new Error("usage: room-create [--record-members <list>] <label> [open|attributed|private] [reason]");
  if (!["open", "attributed", "private"].includes(visibility)) throw new Error(`room-create: visibility is open, attributed or private, not ${visibility}`);
  return {
    type: recordMembers ? TASK.roomCreateWithMembers : TASK.roomCreate,
    payload: { label, visibility, ...(recordMembers ? { recordMembers } : {}), reason: reason.join(" ") || "ref-20: a room the community owns" },
  };
}

/** The actions a room member may be given (admin-ui MEMBER_ACTIONS); never `admin`, the community's own. */
export const ROOM_ACTIONS = Object.freeze(["read", "write", "curate"]);

/** A comma list of room actions, checked: each one of ROOM_ACTIONS, at least one, no repeats. */
export function roomActions(list) {
  const actions = String(list ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
  const bad = actions.filter((a) => !ROOM_ACTIONS.includes(a));
  if (!actions.length || bad.length || new Set(actions).size !== actions.length)
    throw new Error(`room actions are a comma list of ${ROOM_ACTIONS.join(", ")}, each once (got "${list ?? ""}")`);
  return actions;
}

/** `days` from `now` as a whole-second RFC 3339 instant (admin-ui `validUntilIn`). */
export const validUntilIn = (days, now = new Date()) => wireSeconds(new Date(now.getTime() + Number(days) * 86_400_000));

/** Unpadded base64url. */
const b64url = (text) => Buffer.from(text).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Where the community's admin console answers an operation-bound step-up (scripts/openvtc/local-vti-stack/rooms-setup.mjs). */
export const stepUpUrl = (base, request) => `${new URL(base).origin}/admin/step-up#request=${b64url(JSON.stringify(request))}`;

/** The step-up request in a refusal's payload, or undefined when the refusal is anything else. */
export function stepUpRequestOf(r) {
  const req = r?.status !== 200 ? r?.body?.details?.stepUpRequest : undefined;
  return req && typeof req.challenge === "string" && typeof req.boundTo === "string" && typeof req.subject === "string" ? req : undefined;
}

/**
 * The bound step-up's answer for `request`, as the admin signs it: the approver's statement (attest/0.1, purpose
 * stepUp, for authentication) inside approve-response/0.7 (signed for assertionMethod: the VTC's spine refuses an
 * authentication proof there).
 */
export function stepUpAnswer(request, admin, approver, vtcDid, now = new Date()) {
  if (request.subject !== admin.did) throw new Error(`this step-up was asked of ${request.subject}, not of the admin credential (${admin.did})`);
  const statement = signTask(
    TASK.stepUpAttest,
    { purpose: "stepUp", subject: admin.did, audience: vtcDid, challenge: request.challenge, boundTo: request.boundTo },
    approver,
    vtcDid,
    now
  );
  const doc = {
    id: `urn:uuid:${crypto.randomUUID()}`,
    type: TASK.stepUpAnswer,
    issuer: admin.did,
    recipient: vtcDid,
    issuedAt: wireSeconds(now),
    payload: { subject: request.subject, challenge: request.challenge, decision: "approved", evidence: { kind: "approverSigned", statement } },
  };
  return signDocument(doc, admin, { proofPurpose: "assertionMethod", created: wireSeconds(new Date(now.getTime() - CREATED_BACKDATE_MS)) });
}

/**
 * The invite token from the invite's URL (`…/admin/enrol-approver#token=…`) or as given bare, checked as the admin
 * console checks it (admin-ui lib/step-up-passkeys.ts `tokenFromHash`: 16 to 512 of [A-Za-z0-9_-]); null otherwise.
 */
export function inviteToken(urlOrToken) {
  const text = String(urlOrToken ?? "").trim();
  const hash = text.includes("#") ? text.slice(text.indexOf("#") + 1) : /^[A-Za-z0-9_-]+$/.test(text) ? `token=${text}` : "";
  const token = new URLSearchParams(hash).get("token");
  return token && token.length >= 16 && token.length <= 512 && /^[A-Za-z0-9_-]+$/.test(token) ? token : null;
}

/**
 * Redeem an approver invite as this admin (`holder`), with a fresh approver did:key whose seed goes to `outFile`
 * (owner-only, written before the finish so a bound approver's key is never lost; removed again when the VTC refuses
 * the start or the finish, as nothing was bound). Answers the last task's `{ status, body }`.
 */
export async function approverRedeem(base, vtcDid, holder, urlOrToken, claimCode, outFile, { log = console.log, seedHex = randomBytes(32).toString("hex") } = {}) {
  const token = inviteToken(urlOrToken);
  if (!token) throw new Error("approver-redeem: no invite token (give the invite's URL, …/admin/enrol-approver#token=…, or the token)");
  if (!String(claimCode ?? "").trim()) throw new Error("approver-redeem: no claim code");
  if (!outFile) throw new Error("approver-redeem: name the file the approver's seed is written to");
  if (existsSync(outFile)) throw new Error(`approver-redeem: ${outFile} exists; an approver's seed is never written over`);
  const approver = generateDidKeyHolder(seedHex);
  writeFileSync(outFile, `${seedHex}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(outFile, 0o600);
  const forget = (why) => {
    rmSync(outFile, { force: true });
    log(`[ref-20] ${why}: nothing was bound, so the approver's seed was removed again`);
  };
  const start = await sendTask(base, vtcDid, holder, TASK.approverRedeemStart, { token, claimCode: String(claimCode).trim() });
  const started = start.body ?? {};
  if (start.status !== 200 || !started.enrollmentId || !started.challenge) {
    forget(`redeem/start answered ${start.status}`);
    return start;
  }
  const statement = signTask(
    TASK.stepUpAttest,
    { purpose: "enrol", subject: holder.did, audience: started.audience ?? vtcDid, challenge: started.challenge, boundTo: started.enrollmentId },
    approver,
    vtcDid
  );
  const finish = await sendTask(base, vtcDid, holder, TASK.approverRedeemFinish, {
    enrollmentId: started.enrollmentId,
    approverDid: approver.did,
    label: "vtc-admin.mjs approver",
    statement,
  });
  if (finish.status !== 200) forget(`redeem/finish answered ${finish.status}`);
  else log(`[ref-20] approver ${approver.did} bound to ${holder.did}; its seed is in ${outFile} (VTC_STEPUP_APPROVER_SEED)`);
  return finish;
}

/** The approver named by VTC_STEPUP_APPROVER_SEED (a file holding a 64-hex seed), or null when it is not set. */
export function approverFromEnv(env = process.env) {
  const file = env.VTC_STEPUP_APPROVER_SEED;
  if (!file) return null;
  const hex = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`VTC_STEPUP_APPROVER_SEED (${file}) does not hold a 32-byte hex seed`);
  return generateDidKeyHolder(hex.toLowerCase());
}

/**
 * Send a task that takes the requester's bound step-up: once; on a stepUpRequest, answer it with `approver` and send
 * the identical payload again (at most twice more). Without an approver, the refusal comes back as it is, with the
 * console link said.
 */
export async function sendStepped(base, vtcDid, holder, typeUri, payload, { approver = approverFromEnv(), log = console.log } = {}) {
  let r = await sendTask(base, vtcDid, holder, typeUri, payload);
  for (let attempt = 0; attempt < 2; attempt++) {
    const request = stepUpRequestOf(r);
    if (!request) return r;
    if (!approver) {
      log(`[ref-20] this needs a step-up bound to this request (${request.reason ?? request.boundTo}): no VTC_STEPUP_APPROVER_SEED, so not answered; the admin console's link: ${stepUpUrl(base, request)}`);
      return r;
    }
    const ack = await exchange(
      `${base}/trust-tasks`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(stepUpAnswer(request, holder, approver, vtcDid)) },
      "POST /trust-tasks (auth/step-up/approve-response/0.7)"
    );
    const said = ack.body?.payload ?? ack.body ?? {};
    if (ack.status !== 200) {
      log(`[ref-20] the step-up answer was refused: ${ack.status} ${JSON.stringify(said).slice(0, 200)}`);
      return r;
    }
    log(`[ref-20] step-up answered by approver ${approver.did.slice(-12)} (${said.status ?? "recorded"}); sending the same payload again`);
    r = await sendTask(base, vtcDid, holder, typeUri, payload);
  }
  return r;
}

/** The purpose a policy revision names in `ext` (admin-ui `lib/policies-api.ts` PURPOSE_EXT). */
const PURPOSE_EXT = "org.openvtc.purpose";

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decode a base58btc multibase string (leading `z`) to bytes. */
function base58decode(s) {
  if (!s.startsWith("z")) throw new Error(`not base58btc multibase: ${s.slice(0, 8)}…`);
  let num = 0n;
  for (const ch of s.slice(1)) {
    const idx = BASE58.indexOf(ch);
    if (idx < 0) throw new Error(`bad base58 char ${ch}`);
    num = num * 58n + BigInt(idx);
  }
  const bytes = [];
  while (num > 0n) {
    bytes.unshift(Number(num & 0xffn));
    num >>= 8n;
  }
  for (const ch of s.slice(1)) {
    if (ch !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/**
 * A VTA-exported admin credential carries `privateKeyMultibase` — a Multikey
 * ed25519-priv (0x80 0x26 prefix) over the 32-byte seed. di-proof.mjs wants
 * that seed as hex.
 */
export function holderFromCredential(path) {
  const cred = JSON.parse(readFileSync(path, "utf8"));
  const raw = base58decode(cred.privateKeyMultibase);
  // `vta export-admin` emits the bare 32-byte seed base58-encoded; a Multikey
  // ed25519-priv (0x80 0x26 prefix, 34 bytes) is the other shape in the wild.
  let seed;
  if (raw.length === 32) {
    seed = raw;
  } else if (raw.length === 34 && raw[0] === 0x80 && raw[1] === 0x26) {
    seed = raw.slice(2, 34);
  } else {
    throw new Error(`unrecognised private key: ${raw.length} bytes, head ${Buffer.from(raw.slice(0, 2)).toString("hex")}`);
  }
  const holder = generateDidKeyHolder(Buffer.from(seed).toString("hex"));
  if (holder.did !== cred.did) {
    throw new Error(`derived ${holder.did} but credential says ${cred.did}`);
  }
  return holder;
}

/**
 * RFC 3339 UTC at whole-second precision: `2026-09-28T10:15:00Z`.
 *
 * The VTC verifies a proof over its own re-serialisation of the document, and
 * chrono writes a zero fraction as nothing, so `…:00.000Z` from
 * `toISOString()` canonicalises differently there and the proof fails — about
 * one document in a thousand (admin-ui `lib/console-key.ts` `isoSeconds`;
 * `@bifold/trust-tasks` `wireTimestamp`). Whole seconds round-trip always.
 */
export function wireSeconds(at) {
  return `${at.toISOString().slice(0, 19)}Z`;
}

/**
 * How far back a proof's `created` is stamped. A Data-Integrity verifier
 * refuses a `created` in its future, and this clock is not the VTC's; the
 * document's `issuedAt` carries the freshness bound (10 minutes). The console
 * back-dates by the same 60 s (`console-key.ts` CREATED_BACKDATE_MS).
 */
const CREATED_BACKDATE_MS = 60_000;

/**
 * The signed Trust Task document: `{id, type, issuer, recipient, issuedAt,
 * payload, proof}`, as admin-ui `buildTrustTaskDocument` +
 * `signTrustTaskDocument` and vta-sdk `trust_task_sign::build_unsigned` build
 * it — issued by the admin DID itself (whose ACL row is the authority), for
 * `authentication` as vta-sdk signs every request that is not an approval.
 */
export function signTask(typeUri, payload, holder, recipient, now = new Date()) {
  const doc = {
    id: `urn:uuid:${crypto.randomUUID()}`,
    type: typeUri,
    issuer: holder.did,
    recipient,
    issuedAt: wireSeconds(now),
    payload,
  };
  return signDocument(doc, holder, {
    proofPurpose: "authentication",
    created: wireSeconds(new Date(now.getTime() - CREATED_BACKDATE_MS)),
  });
}

/** The body as JSON, or a one-line error naming what came back instead. */
function parseBody(text, res, what) {
  try {
    return JSON.parse(text);
  } catch {
    const type = res.headers.get("content-type") ?? "";
    if (/html/i.test(type) || /^\s*<(!doctype|html)/i.test(text)) {
      throw new Error(`${what} answered HTML (${res.status}), not JSON: this VTC serves no such route — it moved to a signed Trust Task or is gone`);
    }
    throw new Error(`${what} answered ${res.status} with a body that is not JSON: ${text.slice(0, 120)}`);
  }
}

/** One HTTP exchange; a 429 is retried after the wait it names (retry-after.mjs). */
async function exchange(url, init, what) {
  const r = await withRetryAfter(async () => {
    let res;
    try {
      res = await fetch(url, init);
    } catch (err) {
      // undici says only "fetch failed"; the cause is the useful part.
      const cause = err.cause ? `: ${err.cause.code ?? ""} ${err.cause.message ?? ""}`.trimEnd() : "";
      throw new Error(`${what}: ${err.message}${cause}`);
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, res };
  });
  return { status: r.status, body: r.text === "" ? null : parseBody(r.text, r.res, what) };
}

/**
 * The highest version in a community's `servedVersions`, by number. The VTC sorts that list as text (vtc-service
 * trust_tasks/mod.rs `sort_unstable`), so 0.10 comes before 0.9 and its last entry is not always its newest.
 */
export function newestServed(served) {
  const version = (uri) => uri.split("/").pop().split(".").map(Number);
  return [...served].sort((a, b) => version(a)[0] - version(b)[0] || version(a)[1] - version(b)[1]).at(-1);
}

/**
 * Sign `payload` as `typeUri` and post it to `POST <base>/trust-tasks` — no
 * bearer and no `Trust-Task` header: the document's own `type` routes it
 * (admin-ui `lib/api.ts` `postDocument`). Answers `{ status, body }` where
 * `body` is the response document's `payload`: the result, or the
 * `trust-task-error` payload `{ code, message, details? }` on a refusal.
 */
export async function sendTask(base, vtcDid, holder, typeUri, payload, { retried = false } = {}) {
  const doc = signTask(typeUri, payload, holder, vtcDid);
  const short = typeUri.replace(SPEC, "");
  const { status, body } = await exchange(
    `${base}/trust-tasks`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(doc) },
    `POST /trust-tasks (${short})`
  );
  if (!body || typeof body !== "object" || !("payload" in body)) {
    throw new Error(`POST /trust-tasks (${short}) answered ${status} without a Trust Task document: ${JSON.stringify(body)?.slice(0, 160)}`);
  }
  // A newer community serves a later version of the same task and says which (unsupportedVersion, VTC 0.17: members/list 0.2,
  // join-requests/manifest 0.4): ask again at its newest, once. A payload that changed shape still fails, and says so.
  const served = body.payload?.code === "unsupportedVersion" ? body.payload?.details?.servedVersions : undefined;
  if (!retried && Array.isArray(served) && served.length && !served.includes(typeUri)) {
    const newest = newestServed(served);
    console.log(`[ref-20] ${short}: this VTC serves ${newest.replace(SPEC, "")}, asking at that`);
    return sendTask(base, vtcDid, holder, newest, payload, { retried: true });
  }
  return { status, body: body.payload };
}

/**
 * Every page of a signed list (members, join requests, endorsement types): each
 * pages at `limit` up to 200 (or the payload's own `limit`, where a task's
 * maximum is lower) with `cursor` / `nextCursor`. Reading one page
 * misses whoever joined after the 50th — the lab passed 50 members on
 * 2026-09-25 and a join read as "not a member". Returns the first failing page
 * as is, or every item under one `items` (no `nextCursor`).
 */
export async function sendTaskAll(base, vtcDid, holder, typeUri, payload = {}, cursor) {
  const items = [];
  for (let page = 0; page < 100; page++) {
    const r = await sendTask(base, vtcDid, holder, typeUri, { limit: 200, ...payload, ...(cursor ? { cursor } : {}) });
    if (r.status !== 200 || !Array.isArray(r.body?.items)) return r;
    items.push(...r.body.items);
    cursor = r.body.nextCursor;
    if (!cursor) return { status: 200, body: { items, pages: page + 1 } };
  }
  throw new Error(`${typeUri}: more than 100 pages`);
}

/** One bearer REST call. `task` is the route's bound Trust-Task URI, or undefined for a route mounted without one. */
async function rest(base, path, { method = "GET", task, body, token } = {}) {
  return exchange(
    `${base}${path}`,
    {
      method,
      headers: {
        "content-type": "application/json",
        ...(task ? { "Trust-Task": task } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    `${method} ${path}`
  );
}

/** `/v1/auth/challenge` → signed `auth/authenticate/0.1` → `/v1/auth/` → bearer. */
async function authenticate(base, vtcDid, holder) {
  const challenge = await rest(base, "/auth/challenge", { method: "POST", task: TASK.challenge, body: { subject: holder.did } });
  if (challenge.status !== 200) {
    throw new Error(`challenge failed ${challenge.status}: ${JSON.stringify(challenge.body)}`);
  }
  const now = new Date();
  const signed = signDocument(
    {
      id: `urn:uuid:${crypto.randomUUID()}`,
      type: TASK.authenticate,
      payload: { challenge: challenge.body.challenge, sessionId: challenge.body.sessionId, scope: [] },
      issuer: holder.did,
      recipient: vtcDid,
      issuedAt: wireSeconds(now),
    },
    holder,
    { created: wireSeconds(new Date(now.getTime() - CREATED_BACKDATE_MS)) }
  );
  const auth = await rest(base, "/auth/", { method: "POST", task: TASK.authenticate, body: signed });
  if (auth.status !== 200) {
    throw new Error(`authenticate failed ${auth.status}: ${JSON.stringify(auth.body)}`);
  }
  const token = auth.body.payload?.tokens?.accessToken ?? auth.body.tokens?.accessToken;
  if (!token) throw new Error(`no access token in ${JSON.stringify(auth.body)}`);
  return token;
}

const show = (label, r) => {
  console.log(`[ref-20] ${label} -> ${r.status}`);
  console.log(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {}, null, 2));
  return r;
};

/** The label a signed task prints: `trust-task vtc/invitations/issue/0.1`. */
const taskLabel = (typeUri) => `trust-task ${typeUri.replace(SPEC, "")}`;

/**
 * Every command: `signed` ones send documents with `send`/`sendAll`; the rest
 * get a bearer `token` first.
 */
const COMMANDS = {
  // ── signed Trust Tasks ─────────────────────────────────────────────────
  invite: {
    signed: true,
    // admin-ui lib/api.ts issueInvitation: { subjectDid, validityDays?, role? }.
    run: ({ send }, [subjectDid, role]) =>
      // "none": no role, so the VIC's subject is { id } only. A role rides as credentialSubject.scopes, which openvtc 0.5.0
      // (dtg-credentials 0.13, deny_unknown_fields) refuses as "not a conformant DTG Invitation Credential" (2026-10-16).
      send(TASK.invitationIssue, role === "none" ? { subjectDid, validityDays: 30 } : { subjectDid, role: role ?? "member", validityDays: 30 }),
  },
  // The answer is { invitations: [...] }, not a paged { items } list.
  "invitations-list": { signed: true, run: ({ send }) => send(TASK.invitationList, {}) },
  // What the console's Send (channel "message") and QR offer (channel "offer") do.
  "invitation-deliver": {
    signed: true,
    run: ({ send }, [id, channel]) => send(TASK.invitationDeliver, { id, channel: channel ?? "offer" }),
  },
  "invitation-revoke": { signed: true, run: ({ send }, [id]) => send(TASK.invitationRevoke, { id }) },
  // A cursor, if given, starts there (e2e/openvtc/communityMembers.js passes the last page's).
  members: { signed: true, run: ({ sendAll }, [cursor]) => sendAll(TASK.membersList, {}, cursor) },
  // An administrator removing another member. No disposition is sent: the community applies its own default.
  "member-remove": {
    signed: true,
    run: ({ send }, [did, ...reason]) => {
      if (!did) throw new Error("usage: member-remove <memberDid> [reason]");
      return send(TASK.memberAdminRemove, { did, ...(reason.length ? { reason: reason.join(" ") } : {}) });
    },
  },
  "join-list": {
    signed: true,
    run: ({ sendAll }, [status]) => sendAll(TASK.joinList, status ? { status } : {}),
  },
  "join-decide": {
    signed: true,
    run: ({ send }, [id, decision, role]) => {
      // decide/0.1 is { id, decision, reason? } (additionalProperties: false);
      // the member's role comes from the invitation or the policy, not here.
      if (role && role !== "member") console.error(`[ref-20] join-decide: role ${role} ignored — decide/0.1 carries no role`);
      return send(TASK.joinDecide, { id, decision: decision ?? "approved", reason: process.env.JOIN_DECIDE_REASON ?? "ref-20: seed the vetter" });
    },
  },
  // Read as the same signed document an applicant sends (admin-ui plugins/vetting/api.ts fetchManifest).
  manifest: { signed: true, run: ({ send }) => send(TASK.manifest, {}) },
  "register-type": {
    signed: true,
    run: ({ send }, [typeUri, description]) => send(TASK.typeRegister, { typeUri, description: description ?? "" }),
  },
  "list-types": { signed: true, run: ({ sendAll }) => sendAll(TASK.typeList) },
  // VTI #1835 retired /v1/schemas; the criterion file is the register payload
  // as it was the POST body (surface_tasks.rs handle_accepts_register).
  "put-criterion": {
    signed: true,
    run: ({ send }, [file]) => send(TASK.acceptsRegister, JSON.parse(readFileSync(file, "utf8"))),
  },
  "delete-criterion": { signed: true, run: ({ send }, [id]) => send(TASK.acceptsDelete, { id }) },
  // A community from vti #1907 on serves these two at 0.2 only; a criterion states its admission.
  criteria: { signed: true, run: ({ send }) => send(TASK.acceptsList02, {}) },
  "put-criterion-0.2": {
    signed: true,
    run: ({ send }, [file]) => send(TASK.acceptsRegister02, JSON.parse(readFileSync(file, "utf8"))),
  },
  // Whether the join manifest answers a caller the community cannot identify
  // (vtc-service routes/community/join_discovery.rs). "closed" makes an
  // applicant's anonymous REST read fail, so the phone must ask over DIDComm or
  // TSP: the path keyring-bifold #158 signs.
  // What the community issued a member (its membership card, memberVmc, with
  // its credentialStatus), for checking the revocation bit after a removal.
  "member-credentials": { signed: true, run: ({ send }, [did]) => send(TASK.memberCredentials, { did }) },
  // The administrator removes a member; the community then pushes the member a
  // vtc/members/removal-notice/0.1 (vtc-service ceremony/removal_notice.rs).
  "member-remove": {
    signed: true,
    run: ({ send }, [did, reason]) => send(TASK.memberRemove, { did, ...(reason ? { reason } : {}) }),
  },
  "join-discovery-show": { signed: true, run: ({ send }) => send(TASK.joinDiscoveryShow, {}) },
  "join-discovery-set": {
    signed: true,
    run: ({ send }, [state]) => {
      if (state !== "open" && state !== "closed") throw new Error('join-discovery-set takes "open" or "closed"');
      return send(TASK.joinDiscoveryUpdate, { joinDiscovery: { public: state === "open" } });
    },
  },
  // Rooms the community owns, each behind the bound step-up (sendStepped). The member must be an active member of the
  // community (members/add/0.2's schema); the offer is collected by the member's own VTA.
  "approver-redeem": {
    signed: true,
    run: ({ redeem }, [urlOrToken, claimCode, outFile]) => redeem(urlOrToken, claimCode, outFile),
  },
  "room-create": {
    signed: true,
    run: ({ stepped }, args) => {
      const { type, payload } = roomCreateRequest(args);
      return stepped(type, payload);
    },
  },
  "room-member-add": {
    signed: true,
    run: ({ stepped }, [roomId, member, actions, days = "30", ...reason]) => {
      if (!roomId || !member) throw new Error("usage: room-member-add <roomId> <memberDid> <read,write,curate> [days] [reason]");
      return stepped(TASK.roomMemberAdd, { roomId, member, actions: roomActions(actions), validUntil: validUntilIn(days), reason: reason.join(" ") || "ref-20: admitted by the community's admin" });
    },
  },
  "room-member-remove": {
    signed: true,
    run: ({ stepped }, [roomId, member, ...reason]) => {
      if (!roomId || !member) throw new Error("usage: room-member-remove <roomId> <memberDid> [reason]");
      return stepped(TASK.roomMemberRemove, { roomId, member, reason: reason.join(" ") || "ref-20: removed by the community's admin" });
    },
  },
  // archive/0.1 { roomId, access, reason } (admin-ui lib/community-rooms-api.ts archiveCommunityRoom, ARCHIVE_ACCESS;
  // the same at vtc-service-v0.41.0): `readOnly` keeps members reading, `noAccess` withdraws every credential the room
  // issued. A room must be archived before remove/0.1 takes it (`wrongState`).
  "room-archive": {
    signed: true,
    run: ({ stepped }, [roomId, ...rest]) => {
      if (!roomId) throw new Error("usage: room-archive <roomId> [noAccess|readOnly] [reason]");
      const access = ["noAccess", "readOnly"].includes(rest[0]) ? rest.shift() : "noAccess";
      return stepped(TASK.roomArchive, { roomId, access, reason: rest.join(" ") || "ref-20: archived by the community's admin" });
    },
  },
  "room-remove": {
    signed: true,
    run: ({ stepped }, [roomId, graceDays, ...reason]) => {
      if (!roomId) throw new Error("usage: room-remove <roomId> [graceDays] [reason]");
      const grace = graceDays === undefined || graceDays === "" ? {} : { graceDays: Number(graceDays) };
      return stepped(TASK.roomRemove, { roomId, ...grace, reason: reason.join(" ") || "ref-20: removed by the community's admin" });
    },
  },
  "vetter-grant": {
    signed: true,
    run: ({ send }, [memberDid, seconds]) =>
      send(TASK.vettersGrant, { memberDid, validitySeconds: Number(seconds ?? 15552000) }),
  },
  // The dry-run guide's step 00: an older community keeps the join policy it
  // was first booted with; upload the shipped default and ACTIVATE it
  // (uploading alone activates nothing).
  "put-policy": {
    signed: true,
    run: ({ send }, [file, purpose, name]) =>
      send(TASK.policyUpsert, {
        name: name ?? "join (default, Eucalyptus)",
        module: readFileSync(file, "utf8"),
        ext: { [PURPOSE_EXT]: purpose ?? "join" },
      }),
  },
  // policy/activate/0.1 requires the purpose, and refuses one the revision
  // does not decide (VTI #1834); the revision names it in `ext`.
  "activate-policy": {
    signed: true,
    run: async ({ send }, [id, purpose]) => {
      if (!purpose) {
        const got = await send(TASK.policyGet, { id });
        purpose = got.body?.policy?.ext?.[PURPOSE_EXT];
        if (got.status !== 200 || !purpose) {
          throw new Error(`activate-policy: no purpose given and policy/get ${id} answered ${got.status} naming none — pass it: activate-policy <id> <purpose>`);
        }
      }
      return send(TASK.policyActivate, { id, purpose });
    },
  },
  "active-policies": {
    signed: true,
    run: ({ send }, [purpose]) => send(TASK.policyActive, purpose ? { purpose } : {}),
  },

  // ── Signed first, REST on a VTC that predates the task ─────────────────
  // The grant listing, as the REST route answered it ({ vetters: [...] }).
  "vetters-list": {
    hybrid: true,
    signed: async ({ sendAll }) => {
      const r = await sendAll(TASK.vettersGrantsList, { limit: 100 }); // the task's maximum
      return r.status === 200 ? { status: 200, body: { vetters: r.body.items } } : r;
    },
    rest: ({ token, base }) => rest(base, "/vetting/vetters", { token }),
  },
  // A grant is issued once and delivered once. A vetter whose client was not
  // listening — or was reinstalled since — has the role and not the
  // credential, and shows no vetter seat at all. This hands it over again
  // (resend/0.2 with `memberDid` is the administrator's form).
  "vetter-resend": {
    hybrid: true,
    signed: ({ send }, [memberDid]) => send(TASK.vettersResendAdmin, { memberDid }),
    rest: ({ token, base }, [memberDid]) =>
      rest(base, `/vetting/vetters/${encodeURIComponent(memberDid)}/resend`, { method: "POST", task: TASK.vettersResend, token, body: {} }),
  },
  // A vetter grant is an endorsement, withdrawn through endorsements/revoke,
  // which flips the status-list bit the grant's `credentialStatus` points at.
  endorsements: {
    hybrid: true,
    signed: ({ sendAll }) => sendAll(TASK.endorsementList, { includeRevoked: true }),
    rest: ({ token, base }) => rest(base, "/credentials/endorsements", { task: TASK.endorsementList, token }),
  },
  // Both answers carry `statusListIndex` — the bit that just flipped.
  "revoke-endorsement": {
    hybrid: true,
    signed: ({ send }, [endorsementId]) => send(TASK.endorsementRevoke, { endorsementId }),
    rest: ({ token, base }, [id]) =>
      rest(base, `/credentials/endorsements/${encodeURIComponent(id)}`, { method: "DELETE", task: TASK.endorsementRevoke, token }),
  },

  // ── Bearer REST (gone from VTI 0.47) ───────────────────────────────────
  // `whoami` describes the bearer session a request carries, which a signed
  // document does not have, so it stays with the session surface (routes/mod.rs).
  whoami: { run: ({ token, base }) => rest(base, "/auth/whoami", { task: TASK.whoami, token }) },
  // What an applicant's client shows before it joins: `branding` on
  // join-requests/manifest/0.2. Admin REST with no Trust Task of its own.
  "branding-show": { run: ({ token, base }) => rest(base, "/community/branding", { token }) },
  "branding-set": {
    run: ({ token, base }, [displayName, logoUrl]) => {
      if (!displayName) throw new Error("usage: branding-set <displayName> [logoUrl]");
      return rest(base, "/community/branding", { method: "PUT", token, body: { displayName, ...(logoUrl ? { logoUrl } : {}) } });
    },
  },
};

/** The label a REST command prints, as before the port: `GET /members`. */
const REST_LABEL = {
  whoami: () => "GET /auth/whoami",
  "vetters-list": () => "GET /vetting/vetters",
  "vetter-resend": ([did]) => `POST /vetting/vetters/${did}/resend`,
  endorsements: () => "GET /credentials/endorsements",
  "revoke-endorsement": ([id]) => `DELETE /credentials/endorsements/${id}`,
  "branding-show": () => "GET /community/branding",
  "branding-set": () => "PUT /community/branding",
};

/** The task a signed command's answer comes from, for its label. */
const SIGNED_TASK = {
  invite: TASK.invitationIssue,
  "invitations-list": TASK.invitationList,
  "invitation-deliver": TASK.invitationDeliver,
  "invitation-revoke": TASK.invitationRevoke,
  members: TASK.membersList,
  "member-remove": TASK.memberAdminRemove,
  "join-list": TASK.joinList,
  "join-decide": TASK.joinDecide,
  manifest: TASK.manifest,
  "register-type": TASK.typeRegister,
  "list-types": TASK.typeList,
  "put-criterion": TASK.acceptsRegister,
  "delete-criterion": TASK.acceptsDelete,
  criteria: TASK.acceptsList02,
  "put-criterion-0.2": TASK.acceptsRegister02,
  "member-remove": TASK.memberRemove,
  "member-credentials": TASK.memberCredentials,
  "join-discovery-show": TASK.joinDiscoveryShow,
  "join-discovery-set": TASK.joinDiscoveryUpdate,
  "vetter-grant": TASK.vettersGrant,
  "put-policy": TASK.policyUpsert,
  "activate-policy": TASK.policyActivate,
  "active-policies": TASK.policyActive,
  "vetters-list": TASK.vettersGrantsList,
  "vetter-resend": TASK.vettersResendAdmin,
  endorsements: TASK.endorsementList,
  "revoke-endorsement": TASK.endorsementRevoke,
  "approver-redeem": TASK.approverRedeemFinish,
  "room-create": (args) => roomCreateRequest(args).type,
  "room-member-add": TASK.roomMemberAdd,
  "room-member-remove": TASK.roomMemberRemove,
  "room-archive": TASK.roomArchive,
  "room-remove": TASK.roomRemove,
};

/** Whether a signed answer is the VTC saying it does not serve that task at all. */
const unsupportedType = (r) => r.status !== 200 && /unsupported.?type/i.test(String(r.body?.code ?? ""));

async function main() {
  const [base, vtcDid, credPath, command, ...args] = process.argv.slice(2);
  if (!base || !vtcDid || !credPath || !command) {
    console.error("usage: node vtc-admin.mjs <vtcBaseUrl/v1> <vtcDid> <adminCredential.json> <command> [args]");
    process.exit(1);
  }
  const cmd = COMMANDS[command];
  if (!cmd) {
    console.error(`unknown command ${command}`);
    process.exit(1);
  }
  const holder = holderFromCredential(credPath);
  console.log(`[ref-20] admin ${holder.did}`);

  if (cmd.hybrid) {
    console.log(`[ref-20] signed Trust Tasks to ${base}/trust-tasks, no sign-in`);
    const ctx = {
      send: (typeUri, payload) => sendTask(base, vtcDid, holder, typeUri, payload),
      sendAll: (typeUri, payload, cursor) => sendTaskAll(base, vtcDid, holder, typeUri, payload, cursor),
    };
    const answer = await cmd.signed(ctx, args);
    if (!unsupportedType(answer)) return void show(taskLabel(SIGNED_TASK[command]), answer);
    console.log(`[ref-20] the VTC does not serve ${taskLabel(SIGNED_TASK[command])}; asking its REST route`);
    const token = await authenticate(base, vtcDid, holder);
    console.log(`[ref-20] authenticated, bearer acquired`);
    return void show(REST_LABEL[command](args), await cmd.rest({ token, base }, args));
  }

  if (cmd.signed) {
    console.log(`[ref-20] signed Trust Tasks to ${base}/trust-tasks, no sign-in`);
    const ctx = {
      send: (typeUri, payload) => sendTask(base, vtcDid, holder, typeUri, payload),
      sendAll: (typeUri, payload, cursor) => sendTaskAll(base, vtcDid, holder, typeUri, payload, cursor),
      stepped: (typeUri, payload) => sendStepped(base, vtcDid, holder, typeUri, payload),
      redeem: (urlOrToken, claimCode, outFile) => approverRedeem(base, vtcDid, holder, urlOrToken, claimCode, outFile),
    };
    const answer = await cmd.run(ctx, args);
    const task = SIGNED_TASK[command];
    return void show(taskLabel(typeof task === "function" ? task(args) : task), answer);
  }

  const token = await authenticate(base, vtcDid, holder);
  console.log(`[ref-20] authenticated, bearer acquired`);
  return void show(REST_LABEL[command](args), await cmd.run({ token, base }, args));
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invoked) {
  main().catch((err) => {
    console.error(`[ref-20] ${err.message}`);
    process.exit(1);
  });
}
