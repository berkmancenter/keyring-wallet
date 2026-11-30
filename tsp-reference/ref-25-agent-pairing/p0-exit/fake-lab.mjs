// fake-lab.mjs: an in-memory lab for the tests: a VTA that does everything the plan asks of one, a mediator for the
// chat row, and the rung's mediator cases as a recording. Each `faults` flag makes it misbehave in one way, so a test
// can show that the row meant to catch that does. It is a model for the tests, and says nothing about any real VTA.

import { readFileSync } from "node:fs";

const clone = (value) => JSON.parse(JSON.stringify(value));
/** An entry as a VTA returns one: its members in the VTA's own order (here, by name), not the order it was sent in. */
const stored = (value) => (Array.isArray(value) ? value.map(stored) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stored(value[key])])) : value);
const refuse = (code, status = 403, message = code) => ({ ok: false, status, code, message });
const ok = (payload = {}) => ({ ok: true, status: 200, payload });

export function fakeLab(faults = {}) {
  let clock = Date.parse("2026-11-30T12:00:00Z");
  let counter = 0;
  const adminDid = "did:key:zAdmin";
  const entries = new Map(); // subject -> entry
  const devices = new Map(); // deviceId -> device
  const contexts = new Map(); // id -> Map(key -> value)
  const calls = [];
  const created = [];
  const revoked = new Set(); // subjects whose entry a revoke removed
  const swappedOut = new Set(); // subjects a key swap moved away from
  const disabled = new Set(); // subjects a revoke left listed but dead (a fault)
  const wire = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const expired = (entry) => Boolean(entry?.expiresAt) && Date.parse(entry.expiresAt) <= clock;
  const mayReach = (entry, contextId) => entry.act?.scope === "all" || (entry.act?.contexts ?? []).includes(contextId);

  const mint = () => {
    counter += 1;
    return { did: `did:key:zParty${counter}`, authVm: `did:key:zParty${counter}#k`, kid: `did:key:zParty${counter}#x` };
  };
  const admin = { did: adminDid };

  const signIn = (identity) => {
    if (faults.adminCannotSignIn && identity.did === adminDid) throw new Error("auth/authenticate refused: 403 permissionDenied");
    if (identity.did !== adminDid) {
      const entry = entries.get(identity.did);
      const accepted = (faults.signInAfterRevokeAccepted && revoked.has(identity.did)) || (faults.signInWithASwappedOutKeyAccepted && swappedOut.has(identity.did));
      if (accepted) return { identity, token: `token-${identity.did}-${(counter += 1)}`, claims: { contexts: [] }, session: { issuedAt: wire(clock), expiresAt: wire(clock + 900e3) } };
      if (!entry || disabled.has(identity.did)) throw Object.assign(new Error("auth/authenticate refused: 403 permissionDenied"), { answer: refuse("permissionDenied") });
      if (expired(entry) && !faults.expiryNotEnforcedAtSignIn) throw Object.assign(new Error("auth/authenticate refused: 403 permissionDenied"), { answer: refuse("permissionDenied") });
    }
    // A session carries what its entry allowed when it was opened, and ends 15 minutes later.
    const claims = { contexts: identity.did === adminDid ? "all" : [...(entries.get(identity.did).act?.contexts ?? [])] };
    return { identity, token: `token-${identity.did}-${(counter += 1)}`, claims, session: { issuedAt: wire(clock), expiresAt: wire(clock + 900e3) } };
  };
  const trySignIn = (identity) => {
    try {
      return { ok: true, session: signIn(identity) };
    } catch (error) {
      return { ok: false, status: 403, code: "permissionDenied", error: String(error.message) };
    }
  };

  /** The refusal for a memory call, or undefined when it is served. Access first, then the purpose of a read. */
  const memory = (path, session, payload) => {
    const who = session.identity.did;
    if (who === adminDid) return undefined;
    const route = path.split("/").slice(0, 3).join("/");
    const verb = route.split("/")[2];
    const reads = verb === "get" || (verb === "list" && payload.includeValues !== false);
    const entry = disabled.has(who) ? undefined : entries.get(who);
    if (!entry) {
      // The entry is gone and the session is still open.
      if (reads) return faults.openSessionReadsServedAfterRevoke ? undefined : refuse(`${route}:purposeNotGranted`);
      if (faults.openSessionWritesServedAfterRevoke && session.claims.contexts.includes(payload.contextId)) return undefined;
      return refuse("permissionDenied");
    }
    if (expired(entry) && !faults.openSessionServedAfterExpiry) return refuse("permissionDenied");
    if (!mayReach(entry, payload.contextId) && !(faults.outsideAllowed ?? []).includes(verb)) return refuse(`${route}:contextForbidden`);
    const granted = (purpose) => entry.purposes?.scope === "any" || (entry.purposes?.purposes ?? []).includes(purpose);
    if (reads && !faults.readsNotPurposeBound && !granted(payload.purpose)) return refuse(`${route}:purposeNotGranted`);
    if (!reads && payload.purpose !== undefined && !granted(payload.purpose)) return refuse(`${route}:purposeNotGranted`);
    return undefined;
  };

  const call = (session, path, payload = {}) => {
    calls.push({ by: session.identity.did, path, payload: clone(payload) });
    const who = session.identity.did;
    const isAdmin = who === adminDid;
    const adminOnly = () => (isAdmin ? undefined : refuse("permissionDenied"));
    switch (path) {
      case "auth/whoami/0.1":
        return isAdmin || (entries.has(who) && !disabled.has(who)) ? ok({ subject: who }) : refuse("permissionDenied");
      case "vta/contexts/create/1.0": {
        const denied = adminOnly();
        if (denied) return denied;
        if (contexts.has(payload.id)) return refuse("taskFailed", 409, "conflict");
        contexts.set(payload.id, new Map());
        return ok({ id: payload.id, name: payload.name });
      }
      case "vta/contexts/delete/1.2": {
        const denied = adminOnly();
        if (denied) return denied;
        if (!contexts.has(payload.id)) return refuse("vta/contexts/delete:notFound", 404);
        contexts.delete(payload.id);
        return ok({});
      }
      case "acl/grant/0.3": {
        const denied = adminOnly();
        if (denied) return denied;
        const entry = clone(payload.entry);
        if (!(entry.act?.contexts ?? []).every((id) => contexts.has(id))) return refuse("taskFailed", 400);
        if (faults.grantRewritesExpiry && entry.expiresAt) entry.expiresAt = wire(Date.parse(entry.expiresAt) + 3600e3);
        if (faults.grantShiftsExpiryMs && entry.expiresAt) entry.expiresAt = wire(Date.parse(entry.expiresAt) + faults.grantShiftsExpiryMs);
        // The one the agent's reads do not name, so only the read-back can notice.
        if (faults.grantDropsAPurpose) entry.purposes = { scope: "listed", purposes: entry.purposes.purposes.slice(1) };
        entries.set(entry.subject, { ...entry, approve: { scope: "none" }, createdAt: wire(clock - (faults.createdAtIsAnHourEarly ? 3600e3 : 0)), createdBy: adminDid, delegatedBy: adminDid });
        return ok({ entry: stored(entries.get(entry.subject)) });
      }
      case "acl/list/0.4": {
        const denied = adminOnly();
        if (denied) return denied;
        return ok({ entries: [...entries.values()].map(stored) });
      }
      case "acl/show/0.3": {
        const denied = adminOnly();
        if (denied) return denied;
        const entry = entries.get(payload.subject);
        if (!entry) return refuse("acl/show:subjectNotPresent", 404);
        const shown = stored(entry);
        if (faults.showDiffersFromList) shown.label = `${shown.label} (shown)`;
        return ok({ entry: shown });
      }
      case "acl/update/0.3": {
        const denied = adminOnly();
        if (denied) return denied;
        const entry = entries.get(payload.subject);
        if (!entry) return refuse("acl/update:subjectNotPresent", 404);
        if ("expiresAt" in payload) {
          if (payload.expiresAt === null) {
            if (faults.clearRefused) return refuse("acl/update:malformedRequest", 400);
            if (!faults.nullDoesNotClear) delete entry.expiresAt;
            if (faults.clearRenamesTheEntry) entry.label = "renamed by the clear";
          } else {
            if (!faults.extendIgnored) entry.expiresAt = payload.expiresAt;
            if (faults.extendRenamesTheEntry) entry.label = "renamed by the extend";
          }
        }
        if (payload.act) entry.act = clone(payload.act);
        return ok({ entry: stored(entry) });
      }
      case "acl/revoke/0.3": {
        const denied = adminOnly();
        if (denied) return denied;
        if (!entries.has(payload.subject)) return faults.revokeOfAStaleKeyAnswersOk ? ok({}) : refuse("acl/revoke:subjectNotPresent", 404);
        if (faults.revokeDoesNotRemove) return ok({});
        revoked.add(payload.subject);
        if (faults.revokeLeavesTheEntryListed) disabled.add(payload.subject);
        else entries.delete(payload.subject);
        if (!faults.revokeLeavesTheDevice) for (const [id, device] of devices) if (device.consumerDid === payload.subject) devices.delete(id);
        return ok({});
      }
      case "acl/swap-key/0.1": {
        const entry = entries.get(who);
        if (!entry || payload.currentSubject !== who) return refuse("permissionDenied");
        if (!payload.linkProof) return refuse("taskFailed", 400, "acl:link_proof_required");
        entries.delete(who);
        swappedOut.add(who);
        const moved = { ...entry, subject: payload.newSubject };
        if (faults.swapDropsTheExpiry) delete moved.expiresAt;
        entries.set(payload.newSubject, moved);
        if (faults.swapKeepsTheOldEntry) entries.set(who, entry);
        if (!faults.deviceListNamesAnOldKey) for (const device of devices.values()) if (device.consumerDid === who) device.consumerDid = payload.newSubject;
        if (faults.deviceListNamesATwin && !entries.has("did:key:zTwin")) {
          // Another key with the very same entry, and the device says it is that one.
          entries.set("did:key:zTwin", { ...moved, subject: "did:key:zTwin" });
          for (const device of devices.values()) if (device.consumerDid === payload.newSubject) device.consumerDid = "did:key:zTwin";
        }
        return ok({});
      }
      case "device/register/0.2": {
        if (!entries.has(who) || disabled.has(who)) return refuse("permissionDenied");
        if ([...devices.values()].some((device) => device.consumerDid === who)) return refuse("device/register:alreadyRegistered", 409);
        if (faults.registerRefused) return refuse("permissionDenied");
        counter += 1;
        const deviceId = `device-${counter}`;
        devices.set(deviceId, { deviceId, consumerDid: who, consumerKind: faults.deviceKindIsNotAnAgent ? { kind: "browser" } : clone(payload.consumerKind) });
        return ok({ binding: { deviceId } });
      }
      case "device/list/0.3": {
        const denied = adminOnly();
        if (denied) return denied;
        return ok({ devices: [...devices.values()].map(clone) });
      }
      case "vta/memory/put/0.3": {
        const denied = memory(path, session, payload);
        if (denied) return denied;
        if (!contexts.has(payload.contextId)) return refuse("vta/memory/put:notFound", 404);
        if (faults.putFails) return refuse("taskFailed", 500);
        contexts.get(payload.contextId).set(payload.key, payload.value);
        return ok({});
      }
      case "vta/memory/get/0.2": {
        const denied = memory(path, session, payload);
        if (denied) return denied;
        return ok({ items: (payload.keys ?? []).map((key) => ({ key, value: contexts.get(payload.contextId)?.get(key) })) });
      }
      case "vta/memory/delete/0.3": {
        const denied = memory(path, session, payload);
        if (denied) return denied;
        return ok({ existed: Boolean(contexts.get(payload.contextId)?.delete(payload.key)) });
      }
      case "vta/memory/list/0.3": {
        const denied = memory(path, session, payload);
        if (denied) return denied;
        return ok({ items: [...(contexts.get(payload.contextId) ?? new Map()).keys()].map((key) => ({ key })) });
      }
      default:
        return refuse("unsupportedType", 400);
    }
  };

  // The chat row's mediator: two accounts, each with a queue.
  const inboxes = new Map();
  const forwarding = new Set();
  const chat = {
    open(identity) {
      if (faults.chatCannotAttach) throw new Error("the socket was refused");
      inboxes.set(identity.did, []);
      return {
        selfGrant() {
          if (faults.selfGrantRefused) return { granted: false, refused: "e.p.authorization" };
          forwarding.add(identity.did);
          // Forwarding works, and the answer does not say the account's setting is on.
          if (faults.selfGrantUnconfirmed) return { granted: false };
          return { granted: true };
        },
        send(toDid, text, thid) {
          counter += 1;
          const id = `urn:uuid:message-${counter}`;
          if (!forwarding.has(identity.did)) return { status: 403, code: "e.p.authorization.send_forwarded", id };
          if (!inboxes.has(toDid)) return { status: 403, code: "e.p.delivery.refused", id };
          if (!faults.chatDropsDelivery) inboxes.get(toDid).push({ id, from: faults.chatWrongSender ? "did:key:zSomeoneElse" : identity.did, thid: faults.chatLosesTheThread ? undefined : thid, text: faults.chatGarblesText ? "…" : text });
          return { status: 200, id };
        },
        receive(id, fromDid) {
          const found = (inboxes.get(identity.did) ?? []).find((message) => message.id === id);
          return found ? { got: found.from === fromDid, thid: found.thid, text: found.text } : { got: false };
        },
        close() {},
      };
    },
  };

  const recorded = (mode) => JSON.parse(readFileSync(new URL(`../fixtures/recorded-${mode}.json`, import.meta.url), "utf8")).cases;
  const mediatorCases = () => {
    if (faults.mediatorCasesError) return { error: "run.mjs wrote no report (exit 2)" };
    const mode = faults.mediatorMode ?? "mailbox";
    const cases = clone(recorded(mode));
    if (faults.mediatorCaseDiffers) cases[faults.mediatorCaseDiffers] = { send: { status: 200 }, delivered: true };
    const base = clone(recorded(mode));
    if (faults.recordingAgreesWithADifference) base[faults.recordingAgreesWithADifference] = cases[faults.recordingAgreesWithADifference] = { send: { status: 200 }, delivered: true };
    return { mode, cases, recorded: base, source: { version: "0.53.0", commit: "f6ed8159a" } };
  };

  return {
    ctx: (extra = {}) => ({
      vta: { signIn, trySignIn, call },
      admin,
      mint,
      linkProof: (next) => `proof.${next.did}`,
      chat: faults.noMediator ? undefined : chat,
      mediatorCases: faults.noMediator ? undefined : mediatorCases,
      created: (kind, value) => created.push({ kind, value }),
      now: () => clock,
      sleep: (ms) => {
        clock += ms;
      },
      uniq: () => `u${(counter += 1)}`,
      runId: "test-run",
      expirySeconds: 30,
      ...extra,
    }),
    calls,
    created,
    entries,
    devices,
    contexts,
    advance: (ms) => {
      clock += ms;
    },
  };
}
