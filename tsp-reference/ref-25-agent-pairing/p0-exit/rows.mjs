// rows.mjs: the rows of the P0 lab run (agent-connect-plan.md step 7.12), over ports.
//
// Every call goes through `ctx`, so the same rows run against the lab (run.mjs) and against an in-memory lab in the
// tests (fake-lab.mjs). A row is { id, title, plan, status, evidence, why }.
//
// WHO PLAYS WHOM. The owner is the lab VTA's administrator key, which plays Keyring; the agent is a fresh did:key.
// So a PASS here proves what the VTA and the mediator do. It does not prove the phone's code path: no pairing
// number is typed and no biometric is asked, because no phone is in this run. Those rows come from the phone walk.

export const PASS = "PASS";
export const FAIL = "FAIL";
export const NOT_RUN = "NOT RUN";
export const NOT_COUNTED = "NOT COUNTED";
/** Recorded and never judged: something the plan lists as under measurement. It does not count toward the exit. */
export const MEASURED = "MEASURED";

const FOUR_HOURS_MS = 4 * 3600e3;

/** A time as the VTA writes it: whole seconds, `Z`. */
export const wireTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Codes that say the task failed or the request was wrong. They are errors, never a refusal of the caller. */
const NOT_A_REFUSAL = new Set(["taskFailed", "malformedRequest", "unsupportedType", "internalError"]);

/** The type every Trust Task error document carries, whatever its version (the rung's vta.mjs, ERROR_TYPE_PREFIX). */
export const ERROR_TYPE_PREFIX = "https://trusttasks.org/spec/trust-task-error/";
/** Whether an answer was a Trust Task error document, and not just any JSON with a `code` (a gateway's, a proxy's). */
const isErrorDocument = (answer) => typeof answer?.type === "string" && answer.type.startsWith(ERROR_TYPE_PREFIX);

/**
 * Whether an answer is a refusal: a Trust Task error document with a code, on a 4xx status. A 5xx, an error with no
 * code, a document of another type, a failed task and no answer at all are errors. A row that needs a refusal does
 * not pass on an error.
 */
export const isRefusal = (answer) =>
  Boolean(answer) && answer.ok === false && isErrorDocument(answer) && typeof answer.code === "string" && answer.code !== "" && !NOT_A_REFUSAL.has(answer.code) && Number.isInteger(answer.status) && answer.status >= 400 && answer.status < 500;

/**
 * Statuses and codes that say something other than "this agent has no access": the session is over, the thing is not
 * there, the request timed out, or the caller is rate limited (a VTA limits sign-ins per address). A row that asks
 * for the refusal of an agent whose access is gone never passes on one of these.
 */
export const NOT_ABOUT_ACCESS_STATUSES = [401, 404, 408, 429];
const NOT_ABOUT_ACCESS_CODE = /(^|:)(rateLimited|tooManyRequests|notFound|sessionExpired|tokenExpired|timeout|requestTimeout)$/;

/** A refusal of the agent's access: a refusal, and none of the statuses or codes above. For a row with no recorded code. */
export const refusedAccess = (answer) => isRefusal(answer) && !NOT_ABOUT_ACCESS_STATUSES.includes(answer.status) && !NOT_ABOUT_ACCESS_CODE.test(answer.code);

/**
 * The codes the rung recorded for the reads of a session whose entry a revoke removed (fixtures/vta-cases-*.json,
 * `l-revoke-after-1-swap` and `-2-swaps`): `purposeNotGranted` on the reads, `permissionDenied` on that session's whoami.
 */
export const REVOKED_READ_CODES = ["purposeNotGranted", "permissionDenied"];
/** The code the rung recorded for a sign-in a VTA refused (`l-disable`). Its revoke cases kept no code for the sign-in. */
export const SIGN_IN_REFUSED_CODE = "permissionDenied";

/** What each condition with no recorded code accepts, as the evidence says it. */
export const ACCESS_REFUSAL_WORDS = `a refusal that is not ${NOT_ABOUT_ACCESS_STATUSES.join(", ")}, a rate limit, a timeout, "not found" or an ended session`;

/** A refusal with one of these codes. A code is matched whole, or after its task (`vta/memory/get:contextForbidden`). */
export const refusedWith = (answer, ...codes) => isRefusal(answer) && codes.some((wanted) => answer.code === wanted || answer.code.endsWith(`:${wanted}`));

/**
 * A new enrolment refused: `permissionDenied`, or the task failing because the key has no pending enrolment (a VTA
 * answers `taskFailed` and names `device/register:noPendingEnrolment` in its message).
 */
export const enrolmentRefused = (answer) =>
  refusedWith(answer, "permissionDenied") || (answer?.ok === false && isErrorDocument(answer) && answer.code === "taskFailed" && answer.status >= 400 && answer.status < 500 && /device\/register:noPendingEnrolment/.test(answer.message ?? ""));

/** An answer as a word for the evidence: `ok`, the refusal's code, or what went wrong, said as an error. */
export const code = (answer) => {
  if (answer?.ok) return "ok";
  if (isRefusal(answer)) return answer.code;
  if (enrolmentRefused(answer)) return "taskFailed (device/register:noPendingEnrolment)";
  if (Number.isInteger(answer?.status)) return `error: http ${answer.status}${answer.code ? ` ${answer.code}` : ""}`;
  return `no answer${answer?.error || answer?.message ? `: ${String(answer.error ?? answer.message).slice(0, 80)}` : ""}`;
};

/**
 * A sign-in refused: the VTA answered the refusal it recorded for a refused sign-in, or a refusal of access. A sign-in
 * that got no answer, or was rate limited or timed out, is not one.
 */
export const signInRefused = (result) => refusedAccess(result) || (refusedWith(result, SIGN_IN_REFUSED_CODE) && result.status !== 408 && result.status !== 429);
/** A sign-in as a word for the evidence. */
export const signInWord = (result) => (result?.ok ? "ok" : isRefusal(result) ? `refused: ${result.code}` : code(result));

/** A value with every object's members in one order, so two answers compare equal whatever order each was written in. */
const ordered = (value) => {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
  return value;
};
/** Equal as data: member order does not matter (a VTA returns an entry's members in its own order); list order does. */
export const same = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

/** The purpose the agent names on a read. Every recall is purpose-bound: a read naming none, or one not on the entry, is refused. */
export const READ_PURPOSE = "taskExecution";

/** The entry Keyring grants an agent: bound to its memories, no key use, the two purposes, and an expiry. */
export const entryFor = (subject, { contexts, expiresAt, label }) => ({
  subject,
  role: "application",
  act: { scope: "contexts", contexts },
  keys: { scope: "none" },
  capabilities: { scope: "listed", grants: [{ capability: "memory-read" }, { capability: "memory-write" }] },
  purposes: { scope: "listed", purposes: ["personalisation", "taskExecution"] },
  label,
  ...(expiresAt ? { expiresAt } : {}),
});

/** The members of an entry that must come back as granted, whatever else the VTA adds. */
const GRANTED_MEMBERS = ["role", "act", "keys", "capabilities", "purposes", "label"];
const grantedPart = (entry) => Object.fromEntries(GRANTED_MEMBERS.map((name) => [name, entry?.[name]]));

/** The mediator refusals the P0 exit names, as the rung's `mailbox` recording holds them. */
export const MAILBOX_REFUSALS = [
  { id: "live/none", what: "a sender with no session is refused", holds: (c) => c?.send?.status === 401 && c?.delivered === false },
  { id: "never-seen/session", what: "a recipient the mediator has never heard from is refused", holds: (c) => c?.send?.status === 403 && c?.send?.code === "e.p.delivery.refused" },
  { id: "anonymous/session", what: "an anonymous outer forward is refused", holds: (c) => c?.send?.status === 400 && c?.send?.code === "w.m.message.anonymous" },
  {
    id: "self-grant",
    what: "a new account is refused until it switches its own forwarding on, then delivered",
    holds: (c) => c?.before?.send?.status === 403 && c?.before?.send?.code === "e.p.authorization.send_forwarded" && c?.grant?.sendForwarded === true && c?.after?.delivered === true,
  },
  {
    id: "queue/session",
    what: "an offline recipient's queue holds 50 from one sender, and the 51st is refused 503 with Retry-After",
    holds: (c) => c?.accepted === 50 && c?.refusal?.status === 503 && c?.refusal?.code === "e.p.limits.queue.peer" && c?.refusal?.retryAfter === 30,
  },
];

/** What the rows cover, in order. `plan` is where the plan asks for it. Also what `--dry-run` prints. */
export const ROWS = [
  {
    id: "connect",
    title: "Connect: the owner grants a throwaway key a 4-hour entry for one memory; the agent signs in, registers as an AI agent and moves to its own key; the owner reads the entry back by deviceId",
    plan: "§7.12 connect; step 7.5",
    sends: ["vta/contexts/create ×2", "acl/grant", "auth (the throwaway key)", "device/register", "acl/swap-key", "auth (the agent's key)", "device/list", "acl/list", "acl/show"],
  },
  { id: "grant-4h", title: "A new agent is temporary: its entry carries the expiry sent, 4 hours after the grant", plan: "§7.28; table row D42", sends: ["(reads the entry of the row above)"] },
  { id: "memory-inside", title: "The agent writes and reads the memory on its entry, naming a purpose the entry lists", plan: "§7.12 connect; table row §3.15", sends: ["vta/memory/put", "vta/memory/get ×3 (its purpose, none, one not on the entry)"] },
  { id: "memory-outside", title: "A memory outside the bound set is refused on every route that can name it: put, get and list", plan: "§7.12; table row §3.15, D31", sends: ["vta/memory/put", "vta/memory/get", "vta/memory/list"] },
  { id: "chat", title: "Chat round trip through the lab mediator: owner to agent, and the agent's reply on the same thread", plan: "§7.12 chat", sends: ["mediator: authenticate ×2", "account/update ×2 (the self-grant)", "forward ×2"] },
  { id: "mediator-refusals", title: "The mediator's refusals, on the wallet mailbox's configuration", plan: "§7.12; step 0.1(q); table row §3.5", sends: ["the rung's own mediator cases (run.mjs), against their recording"] },
  { id: "extend", title: "\"Extend\": the entry's expiry moves to a new 4 hours and nothing else changes", plan: "§7.28; table row §3.3", sends: ["acl/update (expiresAt)", "acl/show"] },
  { id: "keep-connected", title: "\"Keep it connected\": the expiry is removed, and the agent still reaches its memory", plan: "§7.28", sends: ["acl/update (expiresAt: null)", "acl/show", "vta/memory/put"] },
  {
    id: "revoke",
    title: "Revoke after a second key swap: found by deviceId, the stale key is refused, the named key's entry and device go, and the agent's next memory reads, a new sign-in and a new enrolment are refused",
    plan: "§7.12 Revoke; table rows §3.9; the Overview's P0 row",
    sends: ["acl/swap-key", "device/list", "acl/revoke (the stale key)", "acl/revoke (the key the device names)", "device/list", "acl/list", "vta/memory/get", "vta/memory/list", "device/register", "auth (the agent's key)", "auth (the stale key)"],
  },
  {
    id: "revoke-open-session",
    measured: true,
    title: "Recorded, not judged: the answers to whoami, a write, a delete and a listing on the session the agent opened before the revoke (the plan lists its writes as under measurement)",
    plan: "the Overview's P0 row (\"under measurement\")",
    sends: ["auth/whoami", "vta/memory/put", "vta/memory/delete", "vta/memory/list (no values)"],
  },
  {
    id: "expiry",
    title: "A temporary agent past its expiry is refused at its next memory call",
    plan: "§7.28 (lab expiry run); table row D42",
    sends: ["acl/grant (a short expiry)", "auth", "vta/memory/put", "vta/memory/get", "(waits out the expiry)", "vta/memory/get", "vta/memory/put", "acl/show"],
  },
  {
    id: "expiry-sign-in",
    measured: true,
    title: "Recorded, not judged: a new sign-in by that agent after its expiry (step 7.28's words are about the memory call)",
    plan: "§7.28",
    sends: ["auth"],
  },
];

/** What this run does not cover, and where each is covered. Printed with every result. */
export const NOT_COVERED = [
  "The pairing number and the biometric approval: no phone is in this run. The phone walk (e2e/lab-agent-connect) and the attended run on a physical phone (§8.4) cover them.",
  "The plugin's own pairing and its pinned-VTA refusal: the plugin's tests and the phone walk's pairing step.",
  "The delegation credential (VDC): the rung's recorded case `f-sign-document` (vta-run.mjs).",
  "The HCP demo of step 7.27, flags on.",
  "The Farm pass: recorded when its operators allow, never a P0 exit condition.",
];

/**
 * Run the rows. `ctx`:
 *   vta        { signIn(identity) -> session (throws when refused), trySignIn(identity) -> { ok, session, code },
 *                call(session, path, payload) -> { ok, payload } | { ok: false, code, status, message } }
 *   admin      the administrator's identity
 *   mint()     a fresh identity
 *   linkProof(next) the proof a key swap asks for, signed by the new key
 *   chat       { open(identity) -> party } or undefined when no mediator is up; a party has selfGrant(), send(toDid,
 *              text, thid?) -> { status, code, id }, receive(id, fromDid, ms) -> { got, thid, text }, close()
 *   mediatorCases() -> { mode, cases, recorded, source } or { error }
 *   created(kind, value) records something BEFORE it is made, for the cleanup file
 *   mediatorNote why there is no mediator (no record of its DID, say), carried into the two mediator rows' reason
 *   now(), sleep(ms), uniq(), runId, expirySeconds, only (ids), say(line)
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
  /** A row that needs something an earlier row did not give. */
  const blocked = (id, why) => put(id, NOT_RUN, {}, why);
  /** A row that could not finish has not passed. One that is only recorded is then NOT RUN: it never fails the run. */
  const attempt = async (id, fn) => {
    if (!wanted(id)) return undefined;
    try {
      return await fn();
    } catch (error) {
      return put(id, meta(id).measured ? NOT_RUN : FAIL, { error: String(error?.message ?? error) }, "the row could not finish");
    }
  };

  const { vta } = ctx;
  let A;
  try {
    A = await vta.signIn(ctx.admin);
  } catch (error) {
    for (const row of ROWS) if (wanted(row.id)) put(row.id, row.measured || row.id === "chat" || row.id === "mediator-refusals" ? NOT_RUN : FAIL, { error: String(error?.message ?? error) }, "the administrator could not sign in to the lab VTA");
    return rows;
  }
  const owner = (path, payload) => vta.call(A, path, payload);
  /** A listing, or a thrown error: a list that did not answer is never read as an empty one. */
  const listed = async (path, member) => {
    const answer = await owner(path, {});
    if (!answer.ok || !Array.isArray(answer.payload?.[member])) throw new Error(`${path} gave no list: ${code(answer)}`);
    return answer.payload[member];
  };
  const entryOf = async (subject) => (await listed("acl/list/0.4", "entries")).find((entry) => entry.subject === subject);
  const deviceOf = async (deviceId) => (await listed("device/list/0.3", "devices")).find((device) => device.deviceId === deviceId);
  /** The entry `acl/show` gives, undefined when the VTA says there is none, and a thrown error for any other answer. */
  const shownEntry = async (subject) => {
    const shown = await owner("acl/show/0.3", { subject });
    if (shown.ok) return shown.payload?.entry ?? shown.payload;
    if (isRefusal(shown)) return undefined;
    throw new Error(`acl/show did not answer: ${code(shown)}`);
  };
  const newMemory = async (name) => {
    const id = `keyring-memory-${ctx.uniq()}`;
    ctx.created("context", id);
    const made = await owner("vta/contexts/create/1.0", { id, name });
    if (!made.ok) throw new Error(`could not create a memory: ${code(made)}`);
    return made.payload?.id ?? id;
  };
  const swap = async (party) => {
    const next = ctx.mint();
    ctx.created("subject", next.did);
    const answer = await vta.call(party.session, "acl/swap-key/0.1", { currentSubject: party.identity.did, newSubject: next.did, linkProof: ctx.linkProof(next) });
    const signedIn = answer.ok ? await vta.trySignIn(next) : { ok: false };
    return { answer, party: signedIn.ok ? { identity: next, session: signedIn.session } : undefined };
  };

  // What the later rows share: the memories, the agent as it stands, its device and the entry as granted.
  let inside, outside, agent, deviceId, sent, granted4h;

  // ── connect ─────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("connect", async () => {
    inside = await newMemory("p0-exit: the agent's memory");
    outside = await newMemory("p0-exit: a memory outside the set");
    const throwaway = ctx.mint();
    const grantedAt = ctx.now();
    const expiresAt = wireTime(grantedAt + FOUR_HOURS_MS);
    sent = entryFor(throwaway.did, { contexts: [inside], expiresAt, label: `p0-exit ${ctx.runId}` });
    ctx.created("subject", throwaway.did);
    const granted = await owner("acl/grant/0.3", { entry: sent });
    const first = granted.ok ? await vta.trySignIn(throwaway) : { ok: false };
    const registered = first.ok ? await vta.call(first.session, "device/register/0.2", { consumerKind: { kind: "service", serviceKind: "aiAgent" }, displayName: `p0-exit ${ctx.runId}` }) : undefined;
    deviceId = registered?.payload?.binding?.deviceId;
    if (deviceId) ctx.created("device", deviceId);
    const swapped = first.ok ? await swap({ identity: throwaway, session: first.session }) : undefined;
    agent = swapped?.party;

    const device = deviceId ? await deviceOf(deviceId) : undefined;
    const entry = device ? await entryOf(device.consumerDid) : undefined;
    const shown = device ? await shownEntry(device.consumerDid) : undefined;
    const evidence = {
      grant: code(granted),
      theThrowawayKeySignsIn: Boolean(first.ok),
      register: registered ? code(registered) : "not sent",
      deviceId: deviceId ?? null,
      swap: swapped ? code(swapped.answer) : "not sent",
      theAgentsKeySignsIn: Boolean(agent),
      deviceNamesTheAgentsKey: Boolean(agent) && device?.consumerDid === agent.identity.did,
      deviceKind: device?.consumerKind ?? null,
      entryComesBackAsGranted: Boolean(entry) && same(grantedPart(entry), grantedPart(sent)),
      expiresAtIsTheStringSent: entry?.expiresAt === expiresAt,
      showGivesTheSameEntry: Boolean(shown) && same(grantedPart(shown), grantedPart(entry)) && shown?.expiresAt === entry?.expiresAt,
      nothingLeftUnderTheThrowawayKey: !(await entryOf(throwaway.did)),
    };
    granted4h = { grantedAt, expiresAt, listed: entry };
    // Each step is sent only when the one before it was accepted, so the last of them stands for the chain.
    const ok =
      evidence.theThrowawayKeySignsIn &&
      evidence.register === "ok" &&
      Boolean(deviceId) &&
      evidence.swap === "ok" &&
      evidence.theAgentsKeySignsIn &&
      evidence.deviceNamesTheAgentsKey &&
      same(evidence.deviceKind, { kind: "service", serviceKind: "aiAgent" }) &&
      evidence.entryComesBackAsGranted &&
      evidence.expiresAtIsTheStringSent &&
      evidence.showGivesTheSameEntry &&
      evidence.nothingLeftUnderTheThrowawayKey;
    return put("connect", ok ? PASS : FAIL, evidence);
  });
  const connected = () => Boolean(agent && deviceId && inside && outside);
  const needsConnect = "the connect row did not leave a connected agent";

  // ── grant-4h ────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("grant-4h", async () => {
    if (!granted4h?.listed) return blocked("grant-4h", needsConnect);
    const { expiresAt, listed } = granted4h;
    const createdAt = typeof listed.createdAt === "string" ? Date.parse(listed.createdAt) : undefined;
    const lifetimeSeconds = Number.isFinite(createdAt) ? Math.round((Date.parse(listed.expiresAt) - createdAt) / 1000) : null;
    const evidence = {
      expiresAtSent: expiresAt,
      expiresAtOnTheEntry: listed.expiresAt ?? null,
      createdAtOnTheEntry: listed.createdAt ?? null,
      // By the VTA's own stamp when it gives one: 4 hours, within two minutes for the clocks and the calls.
      lifetimeSecondsByTheVtasStamp: lifetimeSeconds,
    };
    const ok = listed.expiresAt === expiresAt && (lifetimeSeconds === null || Math.abs(lifetimeSeconds - FOUR_HOURS_MS / 1000) <= 120);
    return put("grant-4h", ok ? PASS : FAIL, evidence);
  });

  // ── memory-inside ───────────────────────────────────────────────────────────────────────────────────────────
  await attempt("memory-inside", async () => {
    if (!connected()) return blocked("memory-inside", needsConnect);
    const get = (purpose) => vta.call(agent.session, "vta/memory/get/0.2", { contextId: inside, keys: ["note/1"], ...(purpose ? { purpose } : {}) });
    const wrote = await vta.call(agent.session, "vta/memory/put/0.3", { contextId: inside, key: "note/1", value: `p0-exit ${ctx.runId}` });
    const [read, noPurpose, otherPurpose] = [await get(READ_PURPOSE), await get(), await get("assist")];
    const evidence = { put: code(wrote), get: code(read), getNamingNoPurpose: code(noPurpose), getForAPurposeNotOnTheEntry: code(otherPurpose) };
    // Every recall is purpose-bound: a read naming no purpose, and one naming a purpose the entry does not list, are each refused.
    const ok = wrote.ok && read.ok && refusedWith(noPurpose, "purposeNotGranted") && refusedWith(otherPurpose, "purposeNotGranted");
    return put("memory-inside", ok ? PASS : FAIL, evidence);
  });

  // ── memory-outside ──────────────────────────────────────────────────────────────────────────────────────────
  await attempt("memory-outside", async () => {
    if (!connected()) return blocked("memory-outside", needsConnect);
    // The owner writes one item there first, so a `get` that answered would have something to return.
    const seeded = await owner("vta/memory/put/0.3", { contextId: outside, key: "note/1", value: "the owner's" });
    const answers = {
      put: await vta.call(agent.session, "vta/memory/put/0.3", { contextId: outside, key: "note/2", value: "the agent's" }),
      get: await vta.call(agent.session, "vta/memory/get/0.2", { contextId: outside, keys: ["note/1"], purpose: READ_PURPOSE }),
      list: await vta.call(agent.session, "vta/memory/list/0.3", { contextId: outside, purpose: READ_PURPOSE }),
    };
    const evidence = { theOwnerSeedsIt: code(seeded), put: code(answers.put), get: code(answers.get), list: code(answers.list) };
    // The refusal the rung recorded for a memory that is not on the entry, on each route: no other answer will do.
    const ok = seeded.ok && refusedWith(answers.put, "contextForbidden") && refusedWith(answers.get, "contextForbidden") && refusedWith(answers.list, "contextForbidden");
    return put("memory-outside", ok ? PASS : FAIL, evidence);
  });

  // ── chat ────────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("chat", async () => {
    if (!ctx.chat) return blocked("chat", ctx.mediatorNote ?? "no lab mediator is running");
    const ownerKey = ctx.mint();
    const agentKey = agent?.identity ?? ctx.mint();
    ctx.created("mediatorAccount", ownerKey.did);
    ctx.created("mediatorAccount", agentKey.did);
    // Both authenticate before either sends: a forward to a key the mediator has never heard from is refused.
    // Opened one at a time, each closed in a finally, so a failure opening the second never leaves the first open.
    const o = await ctx.chat.open(ownerKey);
    let a;
    try {
      a = await ctx.chat.open(agentKey);
      const text = `p0-exit ${ctx.runId} ping`;
      const evidence = {
        ownerSelfGrant: (await o.selfGrant()).granted === true,
        agentSelfGrant: (await a.selfGrant()).granted === true,
        theAgentIsItsVtaKey: Boolean(agent),
      };
      const out = await o.send(agentKey.did, text);
      evidence.ownerToAgent = { status: out.status, ...(out.code ? { code: out.code } : {}) };
      const got = out.status === 200 ? await a.receive(out.id, ownerKey.did, 8000) : { got: false };
      evidence.theAgentReceivesIt = got.got === true && got.text === text;
      const reply = got.got ? await a.send(ownerKey.did, `p0-exit ${ctx.runId} pong`, out.id) : { status: "not sent" };
      evidence.agentToOwner = { status: reply.status, ...(reply.code ? { code: reply.code } : {}) };
      const back = reply.status === 200 ? await o.receive(reply.id, agentKey.did, 8000) : { got: false };
      evidence.theOwnerReceivesTheReply = back.got === true;
      evidence.theReplyIsOnTheSameThread = back.got === true && back.thid === out.id;
      const ok = evidence.ownerSelfGrant && evidence.agentSelfGrant && out.status === 200 && evidence.theAgentReceivesIt && reply.status === 200 && evidence.theOwnerReceivesTheReply && evidence.theReplyIsOnTheSameThread;
      return put("chat", ok ? PASS : FAIL, evidence);
    } finally {
      o.close();
      a?.close();
    }
  });

  // ── mediator-refusals ───────────────────────────────────────────────────────────────────────────────────────
  await attempt("mediator-refusals", async () => {
    if (!ctx.mediatorCases) return blocked("mediator-refusals", ctx.mediatorNote ?? "no lab mediator is running");
    const ran = await ctx.mediatorCases();
    if (ran.error) return put("mediator-refusals", FAIL, { error: ran.error }, "the rung's mediator cases did not run");
    const ids = [...new Set([...Object.keys(ran.recorded ?? {}), ...Object.keys(ran.cases ?? {})])];
    const differing = ids.filter((id) => !same(ran.cases?.[id], ran.recorded?.[id]));
    const evidence = {
      mediatorConfiguration: ran.mode,
      cases: ids.length,
      asRecordedForThatConfiguration: ids.length - differing.length,
      differing,
      ...(ran.source ? { mediator: ran.source } : {}),
    };
    if (ran.mode !== "mailbox") {
      return put("mediator-refusals", NOT_COUNTED, evidence, `the mediator is in the '${ran.mode}' configuration; the P0 exit asks for these on 'mailbox' (lab/mediator.sh up mailbox)`);
    }
    evidence.refusals = Object.fromEntries(MAILBOX_REFUSALS.map((r) => [r.id, { holds: r.holds(ran.cases?.[r.id]), observed: ran.cases?.[r.id] ?? null }]));
    const ok = ids.length > 0 && differing.length === 0 && MAILBOX_REFUSALS.every((r) => r.holds(ran.cases?.[r.id]));
    return put("mediator-refusals", ok ? PASS : FAIL, evidence);
  });

  // ── extend ──────────────────────────────────────────────────────────────────────────────────────────────────
  await attempt("extend", async () => {
    if (!connected()) return blocked("extend", needsConnect);
    const before = await entryOf(agent.identity.did);
    // A new 4 hours from now. A second later than the old one at least, so the two strings can be told apart.
    const old = Date.parse(before?.expiresAt ?? "");
    const next = wireTime(Math.max(ctx.now() + FOUR_HOURS_MS, Number.isFinite(old) ? old + 1000 : 0));
    const update = await owner("acl/update/0.3", { subject: agent.identity.did, expiresAt: next });
    const after = await shownEntry(agent.identity.did);
    const evidence = {
      expiresAtBefore: before?.expiresAt ?? null,
      update: code(update),
      expiresAtSent: next,
      expiresAtAfter: after?.expiresAt ?? null,
      nothingElseChanged: Boolean(before && after) && same(grantedPart(after), grantedPart(before)),
      theAgentStillReadsItsMemory: code(await vta.call(agent.session, "vta/memory/get/0.2", { contextId: inside, keys: ["note/1"], purpose: READ_PURPOSE })),
    };
    const ok = evidence.update === "ok" && after?.expiresAt === next && next !== before?.expiresAt && evidence.nothingElseChanged && evidence.theAgentStillReadsItsMemory === "ok";
    return put("extend", ok ? PASS : FAIL, evidence);
  });

  // ── keep-connected ──────────────────────────────────────────────────────────────────────────────────────────
  await attempt("keep-connected", async () => {
    if (!connected()) return blocked("keep-connected", needsConnect);
    const before = await entryOf(agent.identity.did);
    const update = await owner("acl/update/0.3", { subject: agent.identity.did, expiresAt: null });
    const after = await shownEntry(agent.identity.did);
    const listed = await entryOf(agent.identity.did);
    const evidence = {
      expiresAtBefore: before?.expiresAt ?? null,
      update: code(update),
      expiresAtAfter: after ? (after.expiresAt ?? null) : "no entry",
      expiresAtInTheList: listed ? (listed.expiresAt ?? null) : "no entry",
      nothingElseChanged: Boolean(before && after) && same(grantedPart(after), grantedPart(before)),
      theAgentStillWritesItsMemory: code(await vta.call(agent.session, "vta/memory/put/0.3", { contextId: inside, key: "note/1", value: "kept" })),
    };
    const cleared = evidence.update === "ok" && evidence.expiresAtAfter === null && evidence.expiresAtInTheList === null;
    const ok = Boolean(before?.expiresAt) && cleared && evidence.nothingElseChanged && evidence.theAgentStillWritesItsMemory === "ok";
    return put("keep-connected", ok ? PASS : FAIL, evidence, cleared ? undefined : "the expiry was not removed: under the plan's fallback (§7.28) \"Keep it connected\" is not offered and every agent stays temporary");
  });

  // ── revoke ──────────────────────────────────────────────────────────────────────────────────────────────────
  // The session the agent opened before the revoke, for the row after this one.
  let openSession;
  await attempt("revoke", async () => {
    if (!connected()) return blocked("revoke", needsConnect);
    const stale = agent;
    const swapped = await swap(agent);
    if (!swapped.party) return put("revoke", FAIL, { secondSwap: code(swapped.answer) }, "the agent could not swap its key a second time");
    agent = swapped.party;
    const session = agent.session;
    const before = {
      put: await vta.call(session, "vta/memory/put/0.3", { contextId: inside, key: "note/1", value: "before revoke" }),
      get: await vta.call(session, "vta/memory/get/0.2", { contextId: inside, keys: ["note/1"], purpose: READ_PURPOSE }),
      list: await vta.call(session, "vta/memory/list/0.3", { contextId: inside, purpose: READ_PURPOSE }),
    };
    const device = await deviceOf(deviceId);
    const revokeTheStaleKey = await owner("acl/revoke/0.3", { subject: stale.identity.did, revocation: { kind: "entry" } });
    const entryAfterTheStaleRevoke = Boolean(await entryOf(agent.identity.did));
    const revoke = await owner("acl/revoke/0.3", { subject: device?.consumerDid ?? "did:key:unknown", revocation: { kind: "entry" } });
    const deviceStillListed = Boolean(await deviceOf(deviceId));
    const entryStillListed = Boolean(await entryOf(agent.identity.did));
    // On the session the agent opened before the revoke: its next reads, and a new enrolment.
    const after = {
      get: await vta.call(session, "vta/memory/get/0.2", { contextId: inside, keys: ["note/1"], purpose: READ_PURPOSE }),
      list: await vta.call(session, "vta/memory/list/0.3", { contextId: inside, purpose: READ_PURPOSE }),
      register: await vta.call(session, "device/register/0.2", { consumerKind: { kind: "service", serviceKind: "aiAgent" }, displayName: "again" }),
    };
    const [signInAgain, signInWithTheStaleKey] = [await vta.trySignIn(agent.identity), await vta.trySignIn(stale.identity)];
    const evidence = {
      secondSwap: code(swapped.answer),
      memoryBeforeRevoke: { put: code(before.put), get: code(before.get), listWithValues: code(before.list) },
      deviceListNamesTheNewestKey: device?.consumerDid === agent.identity.did,
      revokingTheStaleKey: code(revokeTheStaleKey),
      theEntryIsStillThereAfterThat: entryAfterTheStaleRevoke,
      revokeByTheKeyTheDeviceNames: code(revoke),
      deviceStillListed,
      entryStillListed,
      theAgentsNextReads: { memoryGet: code(after.get), memoryListWithValues: code(after.list) },
      aNewEnrolment: code(after.register),
      signInAgain: signInWord(signInAgain),
      signInWithTheStaleKey: signInWord(signInWithTheStaleKey),
      refusalsAccepted: {
        revokingTheStaleKey: "subjectNotPresent",
        theAgentsNextReads: REVOKED_READ_CODES.join(" or "),
        aNewEnrolment: "permissionDenied, or taskFailed naming device/register:noPendingEnrolment",
        signIns: `${SIGN_IN_REFUSED_CODE}, or ${ACCESS_REFUSAL_WORDS}`,
      },
    };
    if (revoke.ok) openSession = { session, endsAt: session.session?.expiresAt ?? null };
    const ok =
      swapped.answer.ok &&
      // Each read worked a moment ago, with the same request: its refusal below is the revoke's doing.
      before.put.ok &&
      before.get.ok &&
      before.list.ok &&
      // "Found by deviceId" is shown by the pair below: the key the device names is revoked, and the agent's entry is
      // then gone. (`deviceListNamesTheNewestKey` is in the evidence; it adds nothing to that pair.)
      // An answer of `ok` for a key that holds no entry would be the empty success the plan rules out.
      refusedWith(revokeTheStaleKey, "subjectNotPresent") &&
      entryAfterTheStaleRevoke &&
      revoke.ok &&
      !deviceStillListed &&
      !entryStillListed &&
      // The plan's words: the agent's memory reads at its next request, a new sign-in, and a new enrolment.
      // The codes the rung recorded for these reads after a revoke: a rate limit, a 404 or an ended session is not one.
      refusedWith(after.get, ...REVOKED_READ_CODES) &&
      refusedWith(after.list, ...REVOKED_READ_CODES) &&
      enrolmentRefused(after.register) &&
      signInRefused(signInAgain) &&
      signInRefused(signInWithTheStaleKey);
    return put("revoke", ok ? PASS : FAIL, evidence);
  });

  // ── revoke-open-session ─────────────────────────────────────────────────────────────────────────────────────
  await attempt("revoke-open-session", async () => {
    if (!openSession) return blocked("revoke-open-session", "the revoke row removed no entry");
    const { session, endsAt } = openSession;
    const calls = {
      whoami: code(await vta.call(session, "auth/whoami/0.1")),
      memoryPut: code(await vta.call(session, "vta/memory/put/0.3", { contextId: inside, key: "note/after-revoke", value: "written after the revoke" })),
      memoryDelete: code(await vta.call(session, "vta/memory/delete/0.3", { contextId: inside, key: "note/none" })),
      memoryListWithoutValues: code(await vta.call(session, "vta/memory/list/0.3", { contextId: inside, includeValues: false })),
    };
    const items = await owner("vta/memory/list/0.3", { contextId: inside, includeValues: false });
    const evidence = {
      ...calls,
      answeredOk: Object.keys(calls).filter((name) => calls[name] === "ok"),
      theWriteIsInTheMemory: items.ok ? (items.payload?.items ?? []).some((item) => item.key === "note/after-revoke") : code(items),
      thatSessionEndsAt: endsAt,
    };
    return put("revoke-open-session", MEASURED, evidence, "the plan lists the writes of a session opened before the revoke as under measurement; this is recorded and does not count toward the exit");
  });

  // ── expiry ──────────────────────────────────────────────────────────────────────────────────────────────────
  // The short-lived agent, for the row after this one.
  let expired;
  await attempt("expiry", async () => {
    if (!inside) return blocked("expiry", "the connect row made no memory");
    const short = ctx.mint();
    const seconds = ctx.expirySeconds ?? 30;
    const expiresAt = wireTime(ctx.now() + seconds * 1000);
    ctx.created("subject", short.did);
    const granted = await owner("acl/grant/0.3", { entry: entryFor(short.did, { contexts: [inside], expiresAt, label: `p0-exit ${ctx.runId} short` }) });
    const first = granted.ok ? await vta.trySignIn(short) : { ok: false };
    if (!first.ok) return put("expiry", FAIL, { grant: code(granted), signIn: signInWord(first) }, "the short-lived agent could not be granted an entry and signed in");
    const session = first.session;
    const put1 = () => vta.call(session, "vta/memory/put/0.3", { contextId: inside, key: "short/1", value: "the short-lived agent's" });
    const get1 = () => vta.call(session, "vta/memory/get/0.2", { contextId: inside, keys: ["short/1"], purpose: READ_PURPOSE });
    const before = { put: await put1(), get: await get1() };
    // Past the expiry by three seconds, by this machine's clock; the lab VTA is on the same machine.
    const wait = Date.parse(expiresAt) + 3000 - ctx.now();
    if (wait > 0) await ctx.sleep(wait);
    const checkedAt = wireTime(ctx.now());
    // On the session opened before the expiry: the agent's next memory calls, the same two requests as before.
    const after = { get: await get1(), put: await put1() };
    const shown = await shownEntry(short.did);
    expired = { identity: short, expiresAt };
    const evidence = {
      grant: code(granted),
      expiresAtSent: expiresAt,
      secondsOfLife: seconds,
      memoryBeforeExpiry: { put: code(before.put), get: code(before.get) },
      checkedAt,
      memoryAfterExpiry: { get: code(after.get), put: code(after.put) },
      thatSessionEndsAt: session.session?.expiresAt ?? null,
      // The rung recorded no code for an expired entry's memory call, so the condition is a refusal of access.
      refusalsAccepted: ACCESS_REFUSAL_WORDS,
      // An expired entry is still listed (measured 2026-11-29 on vta 0.87.2), so "listed" never means "live".
      entryStillListedWithItsPastExpiry: Boolean(shown) && shown.expiresAt === expiresAt,
    };
    const ok = before.put.ok && before.get.ok && refusedAccess(after.get) && refusedAccess(after.put);
    // A session that had itself ended before the check: a refusal then may be the session's, not the expiry's.
    const endsAt = Date.parse(evidence.thatSessionEndsAt ?? "");
    if (ok && Number.isFinite(endsAt) && endsAt <= Date.parse(checkedAt)) {
      return put("expiry", NOT_COUNTED, evidence, `the session the agent opened ended (${evidence.thatSessionEndsAt}) before the check (${checkedAt}), so its refusal may be the session's and not the expiry's: run again with a shorter --expiry-seconds`);
    }
    return put("expiry", ok ? PASS : FAIL, evidence, ok ? undefined : "§7.28: a temporary agent past its expiry is refused at its next memory call");
  });

  // ── expiry-sign-in ──────────────────────────────────────────────────────────────────────────────────────────
  await attempt("expiry-sign-in", async () => {
    if (!expired) return blocked("expiry-sign-in", "the expiry row left no expired agent");
    const evidence = { expiresAt: expired.expiresAt, checkedAt: wireTime(ctx.now()), signInAfterExpiry: signInWord(await vta.trySignIn(expired.identity)) };
    return put("expiry-sign-in", MEASURED, evidence, "step 7.28's words are about the agent's next memory call; a new sign-in is recorded and does not count toward the exit");
  });

  return rows;
}

/**
 * The counts, and the run's one word: PASS only when every judged row passed and every row ran. A MEASURED row is
 * recorded and never judged, so it does not count either way.
 */
export function summarize(rows) {
  const count = (status) => rows.filter((row) => row.status === status).length;
  const summary = { rows: rows.length, pass: count(PASS), fail: count(FAIL), notRun: count(NOT_RUN), notCounted: count(NOT_COUNTED), measured: count(MEASURED) };
  const complete = rows.length === ROWS.length && ROWS.every((row) => rows.some((r) => r.id === row.id));
  // Which rows are judged is the row's own `measured` flag, never its status: a judged row that says MEASURED has not passed.
  const recorded = (row) => Boolean(ROWS.find((meta) => meta.id === row.id)?.measured);
  const judgedPassed = rows.filter((row) => !recorded(row)).every((row) => row.status === PASS);
  const recordedRan = rows.filter(recorded).every((row) => row.status === MEASURED);
  const exit = summary.fail > 0 ? FAIL : complete && judgedPassed && recordedRan ? PASS : "INCOMPLETE";
  return { summary, exit };
}
