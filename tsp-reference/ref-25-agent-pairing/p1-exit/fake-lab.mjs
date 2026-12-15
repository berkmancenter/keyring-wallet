// fake-lab.mjs: the P0 run's in-memory lab (../p0-exit/fake-lab.mjs) with one open room added: the VTA's room tasks
// (`rooms/keys/present`, `rooms/keys/act`, `acl/update` of the capabilities) and the room's host. Each `faults` flag
// makes it misbehave in one way, so a test can show that the row meant to catch that does. The P0 lab's own faults
// pass through. It is a model for the tests, and says nothing about any real VTA or room host.

import { ERROR_TYPE, fakeLab as p0Lab } from "../p0-exit/fake-lab.mjs";

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const refuse = (code, status = 422) => ({ ok: false, status, type: ERROR_TYPE, code, message: code });
const answerOf = ({ status, code, typed = true }) => ({ ok: false, status, ...(typed ? { type: ERROR_TYPE } : {}), code, message: code });
const denied = () => refuse("permissionDenied", 403);
const broken = () => ({ ok: false, status: 500, message: "internal error" });
const ok = (payload = {}) => ({ ok: true, status: 200, payload });

const FOUR_HOURS_MS = 4 * 3600e3;
const SPEC = "https://trusttasks.org/spec/";
const ACTIONS = { "rooms/records/list/0.6": "read", "rooms/records/get/0.3": "read", "rooms/records/put/0.5": "write", "vtc/rooms/community/members/list/0.2": "admin" };

export function fakeLab(faults = {}) {
  const lab = p0Lab(faults);
  const base = lab.ctx();
  const now = base.now;
  const wire = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const room = {
    roomId: "did:webvh:zRoom:rooms.lab.example",
    hostDid: "did:webvh:zHost:rooms.lab.example",
    tier: faults.tier ?? "open",
    personaContext: "persona-owner",
    ownerPersonaDid: "did:key:zOwnerPersona",
    ownerPersonaKeyId: "m/26'/2'/1'/0'",
    memberPersonaDid: "did:key:zMemberPersona",
  };
  // The second member: a key on the lab VTA that acts as its own persona, and is no delegate.
  const member = { did: "did:key:zMember" };
  lab.contexts.set(room.personaContext, new Map());
  lab.contexts.set("persona-member", new Map());
  lab.entries.set(member.did, { subject: member.did, role: "application", act: { scope: "contexts", contexts: ["persona-member"] }, capabilities: { scope: "listed", grants: [{ capability: "room-present" }] }, label: "the second member" });

  const leaves = new Map();
  const records = new Map();
  let revoked = false;
  let counter = 0;
  const isDelegate = (did) => [...lab.devices.values()].some((device) => device.consumerDid === did && device.consumerKind?.serviceKind === "aiAgent");
  const personaOf = (did) => (did === lab.admin.did ? room.ownerPersonaDid : did === member.did ? room.memberPersonaDid : undefined);

  const call = (by, path, payload = {}) => {
    const who = by.identity.did;
    switch (path) {
      case "acl/update/0.3": {
        const kept = faults.updateIgnoresAct ? clone(lab.entries.get(payload.subject)?.act) : undefined;
        const answer = lab.vta.call(by, path, payload);
        const entry = lab.entries.get(payload.subject);
        if (answer.ok && entry && kept) entry.act = kept;
        if (answer.ok && entry && payload.capabilities && !faults.updateIgnoresCapabilities) {
          entry.capabilities = clone(payload.capabilities);
          if (faults.updateAddsRoomOpen) entry.capabilities.grants.push({ capability: "room-open" });
        }
        if (answer.ok && entry && payload.keys && !faults.updateIgnoresKeys) entry.keys = clone(payload.keys);
        if (answer.ok && entry && faults.updateRenamesTheEntry) entry.label = "renamed by the add";
        return answer;
      }
      case "acl/revoke/0.3": {
        const answer = lab.vta.call(by, path, payload);
        if (answer.ok) revoked = true;
        return answer;
      }
      case "rooms/keys/present/0.2": {
        lab.calls.push({ by: who, path, payload: clone(payload) });
        const entry = lab.entries.get(who);
        if (!entry) {
          if (faults.presentAfterRevoke && revoked) return mint(who, payload);
          if (faults.presentAfterRevokeAnswers && revoked) return answerOf(faults.presentAfterRevokeAnswers);
          return denied();
        }
        if (entry.expiresAt && Date.parse(entry.expiresAt) <= now()) return denied();
        const grants = (entry.capabilities?.grants ?? []).map((grant) => grant.capability);
        const contexts = contextsAtSignIn.get(by) ?? [];
        if (!grants.includes("room-present") || !contexts.includes(room.personaContext)) return denied();
        // VTI signs the leaf with the persona's key under the caller's key scope, and fails (500) outside it.
        if (entry.keys?.scope !== "all" && !(entry.keys?.keys ?? []).includes(room.ownerPersonaKeyId)) return broken();
        if (payload.roomId !== room.roomId) return refuse("rooms/keys/present:notFound", 404);
        if (payload.action !== "read" && payload.action !== "write") return refuse("malformedRequest", 400);
        return mint(who, payload);
      }
      case "rooms/keys/act/0.12": {
        lab.calls.push({ by: who, path, payload: clone(payload) });
        if (isDelegate(who) && !faults.actServedToDelegate) return faults.actRefusal ? answerOf(faults.actRefusal) : denied();
        const persona = personaOf(who) ?? (faults.actServedToDelegate ? room.ownerPersonaDid : undefined);
        if (!persona) return denied();
        if (faults.actGivesNoDocument) return ok({});
        // The request VTI's act/0.12 takes: an unsigned document to the host, issued as the caller's own persona.
        const doc = payload.document;
        if (!doc || payload.request || doc.proof || doc.recipient !== room.hostDid || !String(doc.type).startsWith(SPEC) || !doc.id || !doc.issuedAt) return refuse("malformedRequest", 400);
        if (doc.issuer !== persona && !(faults.actServedToDelegate && isDelegate(who))) return denied();
        return ok({ document: { ...clone(doc), proof: { proofPurpose: "authentication" } } });
      }
      case "vta/memory/get/0.2":
        // Refused from the start, so a refusal after the revoke cannot be the revoke's doing.
        if (faults.agentMemoryReadsRefused && isDelegate(who)) return refuse("vta/memory/get:purposeNotGranted");
        return lab.vta.call(by, path, payload);
      default:
        return lab.vta.call(by, path, payload);
    }
  };
  const mint = (who, payload) => {
    counter += 1;
    const lifetime = faults.leafLifetimeMs ?? FOUR_HOURS_MS;
    const validUntil = faults.leafStatesNoExpiry ? undefined : wire(now() + lifetime);
    const presentation = { id: `leaf-${counter}`, action: payload.action, grantedTo: who, roomId: payload.roomId, ...(validUntil ? { validUntil } : {}) };
    leaves.set(presentation.id, { ...presentation, expiresAtMs: now() + lifetime });
    return ok({ presentation, ...(validUntil ? { expiresAt: validUntil } : {}) });
  };

  /** What the host does with a request it has accepted, as `author`. */
  const serve = (author, path, payload) => {
    switch (path) {
      case "rooms/records/put/0.5": {
        const cleartext = clone(payload.cleartext) ?? {};
        // As VTI's schema: inReplyTo is a RecordReference, `{ key, version? }`.
        if ("inReplyTo" in cleartext && typeof cleartext.inReplyTo?.key !== "string") return refuse("malformedRequest", 400);
        if (faults.hostLosesInReplyTo) delete cleartext.inReplyTo;
        if (faults.hostGarblesBodies && typeof cleartext.body === "string") cleartext.body = "…";
        let createdBy = author;
        if (faults.hostRecordsTheOwnerForTheAgent && !personaOf(author) && author !== room.ownerPersonaDid && author !== room.memberPersonaDid) createdBy = room.ownerPersonaDid;
        if (faults.hostRecordsTheMemberAsTheOwner && author === room.memberPersonaDid) createdBy = room.ownerPersonaDid;
        if (faults.hostRecordsTheOwnerAsTheMember && author === room.ownerPersonaDid) createdBy = room.memberPersonaDid;
        records.set(payload.key, { key: payload.key, version: 1, cleartext, createdBy, createdAt: wire(now()) });
        return ok({ key: payload.key, version: 1 });
      }
      case "rooms/records/list/0.6":
        if (faults.hostListFails) return broken();
        return ok({ records: [...records.values()].map(({ key, version, createdBy }) => ({ key, version, createdBy })) });
      case "rooms/records/get/0.3": {
        const record = records.get(payload.key);
        return record ? ok(clone(record)) : refuse("rooms/records/get:notFound", 404);
      }
      case "vtc/rooms/community/members/list/0.2": {
        if (faults.memberListFails) return broken();
        const members = faults.memberListOmitsTheOwner ? [room.memberPersonaDid] : [room.ownerPersonaDid, room.memberPersonaDid];
        if (faults.agentListedAsMember) for (const device of lab.devices.values()) members.push(device.consumerDid);
        const items = members.map((member) => ({ member, actions: ["read", "write"], validUntil: "2027-01-01T00:00:00Z", state: "admitted", offeredAt: "2026-12-01T00:00:00Z" }));
        // A member offered and never admitted is not in the room.
        if (faults.memberListOffersTheOwnerOnly) items.find((item) => item.member === room.ownerPersonaDid).state = "offered";
        return ok({ items });
      }
      default:
        return refuse("unsupportedType", 400);
    }
  };

  const host = {
    calls: [],
    /** A request signed as `identity`, carrying a leaf. */
    call(identity, path, payload = {}) {
      host.calls.push({ by: identity.did, path, payload: clone(payload) });
      // The community's member list: a VTC administrator (the lab admin) signing as itself, no leaf.
      if (path === "vtc/rooms/community/members/list/0.2") return identity.did === lab.admin.did && payload.roomId === room.roomId ? serve(identity.did, path, payload) : denied();
      const leaf = leaves.get(payload.presentation?.id);
      if (!leaf || leaf.grantedTo !== identity.did || leaf.roomId !== room.roomId || payload.roomId !== room.roomId) return denied();
      const expired = leaf.expiresAtMs <= now() && !faults.leafNeverExpires;
      if (expired && faults.hostErrorsAfterExpiry) return broken();
      if (expired) return refuse("rooms/records:presentationExpired", 403);
      if (revoked && faults.hostRefusesHeldLeavesAfterRevoke) return denied();
      const action = ACTIONS[path];
      if (action !== leaf.action && !(faults.readLeafWrites && path === "rooms/records/put/0.5")) return denied();
      return serve(identity.did, path, payload);
    },
    /** A request the VTA completed as a persona (`rooms/keys/act`), sent unchanged. */
    relay(sent) {
      const document = { ...sent, type: String(sent.type).replace(SPEC, "") };
      host.calls.push({ by: document.issuer, path: document.type, payload: clone(document.payload) });
      if (document.payload?.roomId !== room.roomId) return denied();
      return serve(document.issuer, document.type, document.payload);
    },
  };

  // As a VTA's token does, a session keeps the contexts its entry had at sign-in: a later acl/update reaches the next one.
  const contextsAtSignIn = new WeakMap();
  const signedIn = (session) => {
    if (session?.identity) contextsAtSignIn.set(session, [...(lab.entries.get(session.identity.did)?.act?.contexts ?? [])]);
    return session;
  };
  const vta = {
    ...lab.vta,
    call,
    signIn: (identity) => signedIn(lab.vta.signIn(identity)),
    trySignIn: (identity) => {
      const tried = lab.vta.trySignIn(identity);
      if (tried.ok) signedIn(tried.session);
      return tried;
    },
  };
  return {
    ...lab,
    vta,
    room,
    member,
    host,
    records,
    leaves,
    ctx: (extra = {}) => lab.ctx({ vta, member, room, host, tail: { enabled: true, intervalMs: 600e3, graceMs: 120e3 }, ...extra }),
  };
}
