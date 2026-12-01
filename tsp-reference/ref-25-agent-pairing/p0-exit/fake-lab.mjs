// fake-lab.mjs: an in-memory lab for the tests: a VTA that does everything the plan asks of one, a mediator for the
// chat row, and the rung's mediator cases as a recording. Each `faults` flag makes it misbehave in one way, so a test
// can show that the row meant to catch that does. It is a model for the tests, and says nothing about any real VTA.

import { readFileSync } from "node:fs";

const clone = (value) => JSON.parse(JSON.stringify(value));
/** An entry as a VTA returns one: its members in the VTA's own order (here, by name), not the order it was sent in. */
const stored = (value) => (Array.isArray(value) ? value.map(stored) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stored(value[key])])) : value);
/** The type a Trust Task error document carries (the version is only an example). */
export const ERROR_TYPE = "https://trusttasks.org/spec/trust-task-error/0.6";
/** A refusal as a Trust Task error: an error document with a code, on a 4xx status. */
const refuse = (code, status = 422, message = code) => ({ ok: false, status, type: ERROR_TYPE, code, message });
/** An answer a fault names: `{ status, code }`, a Trust Task error document unless `typed` is false (a gateway's JSON). */
const answerOf = ({ status, code, typed = true }) => ({ ok: false, status, ...(typed ? { type: ERROR_TYPE } : {}), code, message: code });
const denied = () => refuse("permissionDenied", 403);
/** An error that is not a refusal: the server failed. */
const broken = () => ({ ok: false, status: 500, message: "internal error" });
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
  const anyRevoked = () => revoked.size > 0;
  let swaps = 0;
  const secondSwapped = new Set(); // subjects the second key swap (or a later one) moved to

  const mint = () => {
    counter += 1;
    return { did: `did:key:zParty${counter}`, authVm: `did:key:zParty${counter}#k`, kid: `did:key:zParty${counter}#x` };
  };
  const admin = { did: adminDid };
  const session = (identity) => ({ identity, token: `token-${identity.did}-${(counter += 1)}`, session: { issuedAt: wire(clock), expiresAt: wire(clock + (faults.sessionSeconds ?? 900) * 1000) } });

  const signIn = (identity) => {
    const refused = () => Object.assign(new Error("auth/authenticate refused: 403 permissionDenied"), { answer: denied() });
    if (faults.adminCannotSignIn && identity.did === adminDid) throw refused();
    if (identity.did === adminDid) return session(identity);
    const entry = entries.get(identity.did);
    const wasRevoked = revoked.has(identity.did);
    const wasSwappedOut = swappedOut.has(identity.did);
    if ((faults.signInAfterRevokeAccepted && wasRevoked) || (faults.signInWithASwappedOutKeyAccepted && wasSwappedOut)) return session(identity);
    // A VTA that does not answer the sign-in at all: an error, and not a refusal.
    if (faults.signInsAfterRevokeAnswer && (wasRevoked || wasSwappedOut)) throw Object.assign(new Error("auth/authenticate refused"), { answer: answerOf(faults.signInsAfterRevokeAnswer) });
    if ((faults.signInAfterRevokeGetsNoAnswer && (wasRevoked || wasSwappedOut)) || (faults.signInAfterExpiryGetsNoAnswer && expired(entry))) throw new Error("fetch failed");
    if (!entry || disabled.has(identity.did)) throw refused();
    if (expired(entry) && !faults.expiryNotEnforcedAtSignIn) throw refused();
    return session(identity);
  };
  const trySignIn = (identity) => {
    try {
      return { ok: true, session: signIn(identity) };
    } catch (error) {
      return { ok: false, status: error.answer?.status, type: error.answer?.type, code: error.answer?.code, error: String(error.message) };
    }
  };

  /** The refusal for a memory call, or undefined when it is served. Access first, then the purpose of a read. */
  const memory = (path, by, payload) => {
    const who = by.identity.did;
    if (who === adminDid) return undefined;
    const route = path.split("/").slice(0, 3).join("/");
    const verb = route.split("/")[2];
    const reads = verb === "get" || (verb === "list" && payload.includeValues !== false);
    const entry = disabled.has(who) ? undefined : entries.get(who);
    if (!entry) {
      // The entry is gone and the session is still open.
      if (faults.errorsAfterRevoke) return broken();
      if (reads) {
        if (faults.readsAfterRevokeAnswer) return answerOf(faults.readsAfterRevokeAnswer);
        if (faults.openSessionReadsServedAfterRevoke || (faults.openSessionGetServedAfterRevoke && verb === "get") || (faults.openSessionListServedAfterRevoke && verb === "list")) return undefined;
        return refuse(`${route}:purposeNotGranted`);
      }
      return faults.openSessionWritesServedAfterRevoke ? undefined : denied();
    }
    if (expired(entry)) {
      if (faults.errorsAfterExpiry) return broken();
      if (faults.memoryAfterExpiryAnswers) return answerOf(faults.memoryAfterExpiryAnswers);
      const served = faults.openSessionServedAfterExpiry || (faults.openSessionReadServedAfterExpiry && reads) || (faults.openSessionWriteServedAfterExpiry && !reads);
      if (!served) return denied();
    }
    // Refused from the start, so nothing after can be the expiry's or the revoke's doing.
    if (faults.shortLivedRefusedFromTheStart && / short$/.test(entry.label ?? "")) return denied();
    if (faults.readsRefusedAfterTheSecondSwap && secondSwapped.has(who)) return refuse(`${route}:purposeNotGranted`);
    if (!mayReach(entry, payload.contextId)) {
      if ((faults.outsideAllowed ?? []).includes(verb)) return undefined;
      // Refused, and for a reason that is not the memory being outside the set.
      return faults.outsideRefusedForAnotherReason ? denied() : refuse(`${route}:contextForbidden`);
    }
    const granted = (purpose) => entry.purposes?.scope === "any" || (entry.purposes?.purposes ?? []).includes(purpose);
    if (reads && !granted(payload.purpose)) {
      const served = faults.readsNotPurposeBound || (faults.readsServeNoPurpose && payload.purpose === undefined) || (faults.readsServeAnyNamedPurpose && payload.purpose !== undefined);
      if (!served) return refuse(`${route}:purposeNotGranted`);
    }
    if (!reads && payload.purpose !== undefined && !granted(payload.purpose)) return refuse(`${route}:purposeNotGranted`);
    return undefined;
  };

  const call = (by, path, payload = {}) => {
    calls.push({ by: by.identity.did, path, payload: clone(payload) });
    const thrower = (faults.throws ?? []).includes(path);
    if (thrower) throw new Error(`${path}: the connection was reset`);
    const who = by.identity.did;
    const isAdmin = who === adminDid;
    const adminOnly = () => (isAdmin ? undefined : denied());
    switch (path) {
      case "auth/whoami/0.1":
        return isAdmin || (entries.has(who) && !disabled.has(who)) ? ok({ subject: who }) : denied();
      case "vta/contexts/create/1.0": {
        const no = adminOnly();
        if (no) return no;
        if (contexts.has(payload.id)) return refuse("taskFailed", 422, "conflict");
        contexts.set(payload.id, new Map());
        return ok({ id: payload.id, name: payload.name });
      }
      case "vta/contexts/list/1.0": {
        const no = adminOnly();
        if (no) return no;
        if (faults.listsFail) return broken();
        return ok({ contexts: [...contexts.keys()].map((id) => ({ id })) });
      }
      case "vta/contexts/delete/1.2": {
        const no = adminOnly();
        if (no) return no;
        if (!contexts.has(payload.id)) return refuse("vta/contexts/delete:notFound");
        if (faults.contextDeleteRefused) return refuse("vta/contexts/delete:notEmpty");
        contexts.delete(payload.id);
        return ok({});
      }
      case "acl/grant/0.3": {
        const no = adminOnly();
        if (no) return no;
        const entry = clone(payload.entry);
        if (!(entry.act?.contexts ?? []).every((id) => contexts.has(id))) return refuse("taskFailed", 422);
        if (faults.grantRewritesExpiry && entry.expiresAt) entry.expiresAt = wire(Date.parse(entry.expiresAt) + 3600e3);
        if (faults.grantShiftsExpiryMs && entry.expiresAt) entry.expiresAt = wire(Date.parse(entry.expiresAt) + faults.grantShiftsExpiryMs);
        // The one the agent's reads do not name, so only the read-back can notice.
        if (faults.grantDropsAPurpose) entry.purposes = { scope: "listed", purposes: entry.purposes.purposes.slice(1) };
        entries.set(entry.subject, { ...entry, approve: { scope: "none" }, createdAt: wire(clock - (faults.createdAtIsAnHourEarly ? 3600e3 : 0)), createdBy: adminDid, delegatedBy: adminDid });
        return ok({ entry: stored(entries.get(entry.subject)) });
      }
      case "acl/list/0.4": {
        const no = adminOnly();
        if (no) return no;
        if (faults.listsFail || (faults.listsFailAfterRevoke && anyRevoked())) return broken();
        // `listedExpiresAt`: an expiry the list still shows after `acl/show` stopped showing it (a fault).
        const listed = (entry) => {
          const { listedExpiresAt, ...rest } = entry;
          return stored(listedExpiresAt ? { ...rest, expiresAt: listedExpiresAt } : rest);
        };
        return ok({ entries: [...entries.values()].map(listed) });
      }
      case "acl/show/0.3": {
        const no = adminOnly();
        if (no) return no;
        const entry = entries.get(payload.subject);
        if (!entry) return refuse("acl/show:subjectNotPresent");
        const { listedExpiresAt, ...plain } = entry;
        const shown = stored(plain);
        if (faults.showDiffersFromList) shown.label = `${shown.label} (shown)`;
        return ok({ entry: shown });
      }
      case "acl/update/0.3": {
        const no = adminOnly();
        if (no) return no;
        const entry = entries.get(payload.subject);
        if (!entry) return refuse("acl/update:subjectNotPresent");
        if ("expiresAt" in payload) {
          if (payload.expiresAt === null) {
            if (faults.clearRefused) return refuse("acl/update:malformedRequest", 400);
            if (faults.listKeepsTheClearedExpiry) entry.listedExpiresAt = entry.expiresAt;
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
        const no = adminOnly();
        if (no) return no;
        if (!entries.has(payload.subject)) {
          if (faults.revokeOfAStaleKeyAnswersOk) return ok({});
          if (faults.staleRevokeAnswers) return answerOf(faults.staleRevokeAnswers);
          // Not a refusal: the server failed.
          return faults.revokeOfAStaleKeyFails ? broken() : refuse("acl/revoke:subjectNotPresent");
        }
        if (faults.revokeDoesNotRemove) return ok({});
        revoked.add(payload.subject);
        if (faults.revokeLeavesTheEntryListed) disabled.add(payload.subject);
        else entries.delete(payload.subject);
        if (!faults.revokeLeavesTheDevice) for (const [id, device] of devices) if (device.consumerDid === payload.subject) devices.delete(id);
        return ok({});
      }
      case "acl/swap-key/0.1": {
        const entry = entries.get(who);
        if (!entry || payload.currentSubject !== who) return denied();
        if (!payload.linkProof) return refuse("taskFailed", 422, "acl:link_proof_required");
        entries.delete(who);
        swappedOut.add(who);
        swaps += 1;
        if (swaps >= 2) secondSwapped.add(payload.newSubject);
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
        if (!entries.has(who) || disabled.has(who)) {
          if (faults.errorsAfterRevoke) return broken();
          if (faults.enrolmentAcceptedAfterRevoke) return ok({ binding: { deviceId: "device-after-revoke" } });
          // A task that failed for some other reason: an error, and not the refusal of an enrolment.
          if (faults.enrolmentFailsForAnotherReason) return refuse("taskFailed", 422, "task failed: storage unavailable");
          return refuse("taskFailed", 422, `task failed: not found: device/register:noPendingEnrolment — DID ${who}`);
        }
        if ([...devices.values()].some((device) => device.consumerDid === who)) return refuse("device/register:alreadyRegistered");
        if (faults.registerRefused) return denied();
        counter += 1;
        const deviceId = `device-${counter}`;
        devices.set(deviceId, { deviceId, consumerDid: who, consumerKind: faults.deviceKindIsNotAnAgent ? { kind: "browser" } : clone(payload.consumerKind) });
        return ok({ binding: { deviceId } });
      }
      case "device/list/0.3": {
        const no = adminOnly();
        if (no) return no;
        if (faults.listsFail || (faults.listsFailAfterRevoke && anyRevoked())) return broken();
        return ok({ devices: [...devices.values()].map(clone) });
      }
      case "vta/memory/put/0.3": {
        const no = memory(path, by, payload);
        if (no) return no;
        if (!contexts.has(payload.contextId)) return refuse("vta/memory/put:notFound");
        if (faults.putFails) return broken();
        contexts.get(payload.contextId).set(payload.key, payload.value);
        return ok({});
      }
      case "vta/memory/get/0.2": {
        const no = memory(path, by, payload);
        if (no) return no;
        return ok({ items: (payload.keys ?? []).map((key) => ({ key, value: contexts.get(payload.contextId)?.get(key) })) });
      }
      case "vta/memory/delete/0.3": {
        const no = memory(path, by, payload);
        if (no) return no;
        return ok({ existed: Boolean(contexts.get(payload.contextId)?.delete(payload.key)) });
      }
      case "vta/memory/list/0.3": {
        const no = memory(path, by, payload);
        if (no) return no;
        return ok({ items: [...(contexts.get(payload.contextId) ?? new Map()).keys()].map((key) => ({ key })) });
      }
      default:
        return refuse("unsupportedType", 400);
    }
  };

  // The chat row's mediator: two accounts, each with a queue.
  const inboxes = new Map();
  const forwarding = new Set();
  const openSockets = new Set();
  const chat = {
    open(identity) {
      if (faults.chatCannotAttach) throw new Error("the socket was refused");
      if (faults.chatSecondCannotAttach && openSockets.size > 0) throw new Error("the second socket was refused");
      openSockets.add(identity.did);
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
        close() {
          openSockets.delete(identity.did);
        },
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
    openSockets,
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
    vta: { signIn, trySignIn, call },
    admin,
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
