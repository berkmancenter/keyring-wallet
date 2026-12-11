#!/usr/bin/env node
/**
 * The HCP phase's stack (LAB_HCP=1; README, "The HCP phase"): hcp/compose.yml under the lab's own compose project and
 * ports, reached by the phone at two cloudflared quick tunnels. run.mjs runs every command here; by hand, set the same
 * environment (below) and run it from anywhere.
 *
 *   node hcp/stack.mjs up              tunnels, mediator (its CORS origin = its tunnel host), VTA with [hcp] whose
 *                                      Management Client is the lab admin, the seed; prints the stack's env (hcp.env)
 *   node hcp/stack.mjs env             print hcp.env
 *   node hcp/stack.mjs seed            one more person-declared entry (HCP_SEED_TEXT; default the demo's seed)
 *   node hcp/stack.mjs grant <did>     an unrestricted admin entry for the phone's temporary key (acl/grant 0.3)
 *   node hcp/stack.mjs manage phone    the phone (the one unrestricted admin besides the lab admin, from acl/list 0.4)
 *                                      becomes the [hcp] Management Client; the VTA restarts. `manage <did>` names it.
 *   node hcp/stack.mjs room            (LAB_HCP_ROOMS=1, after up) the P1 run's room: one community-owned open room at
 *                                      the VTC, an owner persona and a second member; writes p1-room.json and
 *                                      vta/status.json (an external VTA) in LAB_HCP_STATE, the P1 run's lab dir
 *   node hcp/stack.mjs down            the project's containers and volumes, the tunnels, hcp.env
 *
 * With LAB_HCP_ROOMS=1 (D5, the rooms part), `up` also starts a third tunnel and the VTC that hosts the lab's rooms
 * (compose profile `rooms`): it creates the VTC's context at the VTA, gives the VTC's setup did:key a one-time hand-off
 * grant there, waits for the VTC at its tunnel host and adds HCP_VTC_DID and HCP_VTC_URL to hcp.env. It makes no room:
 * `room` does (README, "Rooms on the HCP stack").
 *
 * Environment: LAB_HCP_STATE (this stack's directory: the admin's seed, tunnel logs and pids, hcp.env),
 * COMPOSE_PROJECT_NAME, VTA_PORT, MEDIATOR_PORT, VTA_IMAGE, MEDIATOR_IMAGE (the `hcp` pins), DOCKER_HOST (optional);
 * with LAB_HCP_ROOMS=1 also VTC_PORT and VTC_IMAGE.
 * The admin signs in with ref-25's client (tsp-reference/ref-25-agent-pairing, its packages installed): REST for
 * acl/grant and acl/list, DIDComm through the mediator for the seed. DEV ONLY.
 *
 * @module e2e/lab-agent-connect/hcp/stack
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  HCP_OPERATOR,
  VTC_CONTEXT,
  handoffEntry,
  setupDidFromKey,
  SEED_CONTEXT,
  contextSourcesSetPayload,
  hcpSeedEntry,
  manageScript,
  mediatorDidFromToml,
  parseDemoEnv,
  pickPhoneAdmin,
  renderHcpEnv,
  tunnelHostFromLog,
  vtaDidFromLog,
} from "../lib/hcp.mjs";
import { adminEntry } from "../lib/grant.mjs";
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
} from "../lib/hcpRoom.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..");
const r25 = join(repo, "tsp-reference", "ref-25-agent-pairing");
const composeFile = join(here, "compose.yml");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** What `up` undoes when it fails part-way (its tunnels and containers), so a failed up leaves nothing running. */
let undoUp = null;
const die = (m) => {
  console.error(`[hcp-stack] ${m}`);
  if (undoUp) {
    const undo = undoUp;
    undoUp = null;
    console.error("[hcp-stack] up failed: stopping what it started");
    undo();
  }
  process.exit(1);
};
const say = (m) => console.error(`[hcp-stack] ${m}`);

const need = (k) => process.env[k] || die(`${k} is not set`);
const state = need("LAB_HCP_STATE");
const project = need("COMPOSE_PROJECT_NAME");
const rooms = process.env.LAB_HCP_ROOMS === "1";
const ports = { vta: Number(need("VTA_PORT")), mediator: Number(need("MEDIATOR_PORT")), ...(rooms ? { vtc: Number(need("VTC_PORT")) } : {}) };
const files = {
  seed: join(state, "admin.seed"),
  tunnels: join(state, "tunnels.json"),
  env: join(state, "hcp.env"),
  compose: join(state, "compose.json"),
};
const loopback = `http://127.0.0.1:${ports.vta}`;

/** Every compose variable: the saved ones from `up` (compose.json), else placeholders (down and exec need none real). */
function composeEnv(extra = {}) {
  const saved = existsSync(files.compose) ? JSON.parse(readFileSync(files.compose, "utf8")) : {};
  const ph = "-";
  return {
    VTA_IMAGE: need("VTA_IMAGE"),
    MEDIATOR_IMAGE: need("MEDIATOR_IMAGE"),
    VTA_PORT: String(ports.vta),
    MEDIATOR_PORT: String(ports.mediator),
    ...(rooms ? { VTC_IMAGE: need("VTC_IMAGE"), VTC_PORT: String(ports.vtc) } : {}),
    ADMIN_DID: ph,
    VTA_PUBLIC_HOST: ph,
    MEDIATOR_DID: ph,
    MEDIATOR_PUBLIC_HOST: ph,
    MEDIATOR_CORS_ALLOW_ORIGIN: ph,
    HCP_MANAGEMENT_CLIENT: ph,
    HCP_CLIENT_OPERATOR_ID: HCP_OPERATOR.id,
    HCP_CLIENT_OPERATOR_NAME: HCP_OPERATOR.name,
    ...saved,
    ...extra,
  };
}

/** docker compose on the lab's project; the `rooms` profile with LAB_HCP_ROOMS=1, and always for `down`. */
function dc(args, { extra = {}, quiet = false, timeout = 300_000 } = {}) {
  const profile = rooms || args[0] === "down" ? ["--profile", "rooms"] : [];
  const r = spawnSync("docker", ["compose", "-f", composeFile, "-p", project, ...profile, ...args], {
    env: { ...process.env, ...composeEnv(extra) },
    encoding: "utf8",
    stdio: quiet ? "pipe" : ["ignore", "inherit", "inherit"],
    timeout,
  });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

async function waitFor(what, ms, probe) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      if (await probe()) return;
    } catch {
      // not yet
    }
    if (Date.now() > end) die(`timed out after ${ms / 1000} s: ${what}`);
    await sleep(2000);
  }
}
const ok200 = async (url) => (await fetch(url, { signal: AbortSignal.timeout(10_000) })).ok;

/** A package from ref-25's node_modules, by its `exports["."].import` entry (both are ES modules). */
async function r25Import(name) {
  const dir = join(r25, "node_modules", ...name.split("/"));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const entry = pkg.exports?.["."]?.import ?? pkg.main ?? "index.js";
  return import(pathToFileURL(join(dir, entry)).href);
}

async function adminSession() {
  const { identityFromSeed } = await import(pathToFileURL(join(r25, "identity.mjs")).href);
  const { signIn, call } = await import(pathToFileURL(join(r25, "vta.mjs")).href);
  if (!existsSync(files.seed)) die(`no admin seed at ${files.seed}: stack.mjs up first`);
  const identity = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(files.seed, "utf8").trim(), "hex")));
  const vtaDid = vtaDidFromLog(await (await fetch(`${loopback}/.well-known/did.jsonl`)).text());
  const session = await signIn({ baseUrl: loopback, vtaDid, identity });
  return { session, call, identity };
}

/**
 * A cloudflared quick tunnel to a loopback port, detached; its host from its log. Cloudflare refuses quick tunnels asked
 * for too often ("failed to unmarshal quick Tunnel", "invalid UUID length: 0"), so a refusal is retried up to 8 times,
 * 45 s apart, and the whole wait is bounded.
 */
async function quickTunnel(name, port) {
  const log = join(state, `cloudflared-${name}.log`);
  for (let attempt = 1; ; attempt++) {
    const fd = openSync(log, "w");
    const p = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { detached: true, stdio: ["ignore", fd, fd] });
    p.unref();
    let exited = null;
    p.on("exit", (code) => (exited = code));
    let host = "";
    await waitFor(`cloudflared quick tunnel for ${name} (${log})`, 90_000, async () => {
      host = tunnelHostFromLog(readFileSync(log, "utf8"));
      return !!host || exited !== null;
    });
    if (host) {
      say(`${name} tunnel: https://${host} (pid ${p.pid})`);
      return { host, pid: p.pid };
    }
    const why = readFileSync(log, "utf8").trim().split("\n").pop();
    if (attempt >= 8) die(`cloudflared exited ${exited} without a tunnel ${attempt} times (the quick-tunnel rate limit: wait 15 min): ${why}`);
    say(`cloudflared exited ${exited} without a tunnel (${why}); asking again in 45 s (${attempt}/8)`);
    await sleep(45_000);
  }
}

async function up() {
  if (dc(["ps", "-q"], { quiet: true }).stdout.trim()) die(`compose project ${project} is already running: stack.mjs down first`);
  stopTunnels();
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true, mode: 0o700 });
  writeFileSync(files.seed, randomBytes(32).toString("hex"), { mode: 0o600 });
  const { identityFromSeed } = await import(pathToFileURL(join(r25, "identity.mjs")).href);
  const admin = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(files.seed, "utf8"), "hex")));

  const tunnels = {};
  writeFileSync(files.tunnels, JSON.stringify(tunnels));
  undoUp = () => {
    dc(["down", "-v", "--remove-orphans", "--timeout", "20"], { quiet: true, timeout: 180_000 });
    stopTunnels();
  };
  for (const [name, port] of [
    ["vta", ports.vta],
    ["mediator", ports.mediator],
    ...(rooms ? [["vtc", ports.vtc]] : []),
  ]) {
    tunnels[name] = await quickTunnel(name, port);
    writeFileSync(files.tunnels, JSON.stringify(tunnels, null, 2));
    await sleep(10_000);
  }
  const saved = {
    ADMIN_DID: admin.did,
    VTA_PUBLIC_HOST: tunnels.vta.host,
    MEDIATOR_PUBLIC_HOST: tunnels.mediator.host,
    MEDIATOR_CORS_ALLOW_ORIGIN: `https://${tunnels.mediator.host}`,
    HCP_MANAGEMENT_CLIENT: admin.did,
    ...(rooms ? { VTC_PUBLIC_HOST: tunnels.vtc.host } : {}),
  };
  writeFileSync(files.compose, JSON.stringify(saved, null, 2));

  say("mediator up (its DID is a did:webvh at its tunnel host)");
  if (dc(["up", "-d", "--wait", "--wait-timeout", "180", "redis", "mediator"]).status !== 0) die("the mediator did not come up (docker compose logs mediator)");
  const toml = dc(["exec", "-T", "mediator", "cat", "/conf/mediator.toml"], { quiet: true });
  const mediatorDid = mediatorDidFromToml(toml.stdout);
  if (!mediatorDid) die("no mediator_did in the mediator's config");
  await waitFor(`the mediator at https://${tunnels.mediator.host}`, 180_000, () => ok200(`https://${tunnels.mediator.host}/.well-known/did.jsonl`));
  writeFileSync(files.compose, JSON.stringify({ ...saved, MEDIATOR_DID: mediatorDid }, null, 2));

  say("VTA up ([hcp] management_client = the lab admin, until manage)");
  if (dc(["up", "-d", "--wait", "--wait-timeout", "240", "vta"]).status !== 0) die("the VTA did not come up (docker compose logs vta)");
  const vtaDid = vtaDidFromLog(await (await fetch(`${loopback}/.well-known/did.jsonl`)).text());
  if (!vtaDid.endsWith(`:${tunnels.vta.host}`)) die(`the VTA's DID ${vtaDid} is not at its tunnel host ${tunnels.vta.host}`);
  await waitFor(`the VTA at https://${tunnels.vta.host}`, 180_000, () => ok200(`https://${tunnels.vta.host}/.well-known/did.jsonl`));

  const env = {
    HCP_VTA_DID: vtaDid,
    HCP_MEDIATOR_DID: mediatorDid,
    HCP_MEDIATOR_URL: `https://${tunnels.mediator.host}`,
    HCP_VTA_URL: `https://${tunnels.vta.host}`,
    HCP_MANAGEMENT_CLIENT: admin.did,
    HCP_CLIENT_OPERATOR_NAME: HCP_OPERATOR.name,
    HCP_STARTED_AT: new Date().toISOString(),
  };
  writeFileSync(files.env, renderHcpEnv(env));
  await seed();
  if (rooms) {
    const vtc = await vtcUp(tunnels.vtc.host);
    writeFileSync(files.env, renderHcpEnv({ ...env, ...vtc }));
  }
  undoUp = null;
  process.stdout.write(readFileSync(files.env, "utf8"));
}

/**
 * The demo's context, created as the Management Client (the lab admin until manage): person-declared, no grant, no
 * token. Over DIDComm through the stack's mediator, as Keyring sends it (the binding envelope whose body is the signed
 * Trust Task): the VTA refuses this create over REST (403 with a session, 401 without).
 */
async function seed() {
  const { identityFromSeed } = await import(pathToFileURL(join(r25, "identity.mjs")).href);
  const { signTask } = await import(pathToFileURL(join(r25, "mediator.mjs")).href);
  const { connectVtaViaMediator, TRUST_TASK_ENVELOPE_TYPE } = await r25Import("@openvtc/vti-didcomm-js");
  const { default: WebSocket } = await r25Import("ws");
  const identity = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(files.seed, "utf8").trim(), "hex")));
  const env = parseDemoEnv(readFileSync(files.env, "utf8"));
  const text = process.env.HCP_SEED_TEXT || "Prefers a window seat";
  // The context first (REST, as the VTC's context below; the VTA's REST refuses only the HCP tasks).
  const { session, call } = await adminSession();
  const made = await call(session, "vta/contexts/create/1.0", { id: SEED_CONTEXT, name: "General (lab HCP context)" });
  if (!made.ok && made.status !== 409 && !/already exists/i.test(made.message ?? "")) die(`seed: vta/contexts/create ${SEED_CONTEXT} refused: ${made.status} ${made.code ?? ""} ${made.message ?? ""}`);
  const client = await connectVtaViaMediator({
    vtaDid: env.HCP_VTA_DID,
    mediatorDid: env.HCP_MEDIATOR_DID,
    clientDid: identity.did,
    clientX25519Private: identity.xSecret,
    clientX25519Public: identity.xPublic,
    clientKid: identity.kid,
    WebSocketImpl: WebSocket,
  });
  try {
    // VTA 0.98 and later refuse every entry write (a bare `permissionDenied`, nothing logged) until the Management Client
    // has set the HCP context source, so: the context, then the source, then the entry.
    const send = (type, payload) => client.sendAndWait(TRUST_TASK_ENVELOPE_TYPE, signTask(identity, `https://trusttasks.org/spec/${type}`, env.HCP_VTA_DID, payload), 30_000);
    const refusalOf = (reply) => (reply?.body?.payload?.code ? `${reply.body.payload.code}: ${reply.body.payload.message ?? ""}` : "");
    let setReply = await send("hcp/context-sources/set/0.1", contextSourcesSetPayload());
    if (refusalOf(setReply)) {
      say(`hcp/context-sources/set with an empty prefix map refused (${refusalOf(setReply)}); trying the map preference/ -> general_preferences`);
      setReply = await send("hcp/context-sources/set/0.1", contextSourcesSetPayload({ mapped: true }));
    }
    if (refusalOf(setReply)) die(`seed: hcp/context-sources/set refused: ${JSON.stringify(setReply?.body ?? setReply).slice(0, 400)}`);
    say(`HCP context source set: context "${SEED_CONTEXT}"`);
    const doc = signTask(identity, "https://trusttasks.org/spec/hcp/entries/create/0.1", env.HCP_VTA_DID, hcpSeedEntry(text));
    const reply = await client.sendAndWait(TRUST_TASK_ENVELOPE_TYPE, doc, 30_000);
    if (reply?.body?.payload?.entry?.content?.value !== text) die(`seed: the VTA did not create "${text}": ${JSON.stringify(reply?.body ?? reply).slice(0, 400)}`);
  } finally {
    client.close();
  }
  say(`seeded "${text}" (person-declared)`);
}

/**
 * The rooms part (LAB_HCP_ROOMS=1): the VTC's context at the VTA, the VTC's container (its entrypoint mints the setup
 * did:key, then retries setup until it is granted), the one-time hand-off grant of that key, and the VTC served at its
 * tunnel host. What it adds to hcp.env.
 */
async function vtcUp(host) {
  const { session, call } = await adminSession();
  const c = await call(session, "vta/contexts/create/1.0", { id: VTC_CONTEXT, name: "VTC (lab rooms)" });
  if (!c.ok) die(`vta/contexts/create refused: ${c.status} ${c.code ?? ""} ${c.message ?? ""}`);
  say("VTC up (it waits for the hand-off grant of its setup did:key)");
  if (dc(["up", "-d", "vtc"]).status !== 0) die("the VTC did not start (docker compose logs vtc)");
  let did = "";
  await waitFor("the VTC's setup did:key (docker compose logs vtc)", 120_000, async () => {
    did = setupDidFromKey(dc(["exec", "-T", "vtc", "cat", "/var/lib/vtc/setup-key.json"], { quiet: true }).stdout);
    return !!did;
  });
  const g = await call(session, "acl/grant/0.3", { entry: handoffEntry(did, VTC_CONTEXT, new Date()), reason: "lab rooms: VTC setup hand-off" });
  if (!g.ok) die(`acl/grant (the VTC's hand-off) refused: ${g.status} ${g.code ?? ""} ${g.message ?? ""}`);
  say(`granted the one-time hand-off on "${VTC_CONTEXT}" to the VTC's setup key ${did}`);
  const local = `http://127.0.0.1:${ports.vtc}`;
  await waitFor("the VTC's setup and health (docker compose logs vtc)", 300_000, async () => (await ok200(`${local}/health`)) && (await ok200(`${local}/.well-known/did.jsonl`)));
  const vtcDid = vtaDidFromLog(await (await fetch(`${local}/.well-known/did.jsonl`)).text());
  if (!vtcDid.endsWith(`:${host}`)) die(`the VTC's DID ${vtcDid} is not at its tunnel host ${host}`);
  await waitFor(`the VTC at https://${host}`, 180_000, () => ok200(`https://${host}/.well-known/did.jsonl`));
  return { HCP_VTC_DID: vtcDid, HCP_VTC_URL: `https://${host}` };
}

/**
 * The phone's link grant: an unrestricted admin entry for its temporary key, with no expiry. Keyring then swaps the
 * entry to its own DID (acl/swap-key), and the swapped entry keeps the expiry: with a 1 h grant the phone
 * stopped being an admin an hour after linking and Keyring showed "Link your VTA first" (lab run b2, 2026-11-30). The
 * stack is the run's own and goes at `down`.
 */
async function grant(did) {
  if (!/^did:[a-z0-9]+:\S+$/.test(did ?? "")) die(`grant needs the phone's temporary DID, not ${did}`);
  const { session, call } = await adminSession();
  const a = await call(session, "acl/grant/0.3", { entry: { ...adminEntry(did), label: "Keyring (lab HCP phase)" }, reason: "lab HCP phase: link Keyring" });
  if (!a.ok) die(`acl/grant refused: ${a.status} ${a.code ?? ""} ${a.message ?? ""}`);
  say(`granted admin to ${did}`);
}

async function aclEntries() {
  const { session, call, identity } = await adminSession();
  const out = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const a = await call(session, "acl/list/0.4", cursor ? { cursor } : {});
    if (!a.ok) die(`acl/list/0.4 refused: ${a.status} ${a.code ?? ""} ${a.message ?? ""}`);
    out.push(...(a.payload.entries ?? []));
    cursor = a.payload.nextCursor;
    if (!cursor) break;
  }
  return { entries: out, admin: identity.did };
}

async function manage(target) {
  let did = target;
  if (target === "phone") {
    const { entries, admin } = await aclEntries();
    const picked = pickPhoneAdmin(entries, admin);
    if (picked.error) die(picked.error);
    did = picked.did;
  }
  const r = dc(["exec", "-T", "vta", "sh", "-c", manageScript(did)], { quiet: true });
  if (r.status !== 0) die(`could not set management_client: ${(r.stderr || r.stdout).trim()}`);
  say(`VTA config: ${r.stdout.trim()}; restarting the VTA (the tunnel and the DIDs stay)`);
  if (dc(["restart", "vta"]).status !== 0) die("docker compose restart vta failed");
  await waitFor("the VTA after its restart", 180_000, async () => (await ok200(`${loopback}/health`)) && (await ok200(`${loopback}/.well-known/did.jsonl`)));
  if (existsSync(files.env)) writeFileSync(files.env, readFileSync(files.env, "utf8").replace(/^HCP_MANAGEMENT_CLIENT=.*$/m, `HCP_MANAGEMENT_CLIENT=${did}`));
  console.log(`management_client=${did}`);
}

/** A create refused because the thing is already there (a second `room` on the same stack): 422 taskFailed "already exists". */
const already = (a) => a.status === 409 || /already exists/i.test(a.message ?? "");
const refused = (what, a) => die(`${what} refused: ${a.status} ${a.code ?? ""} ${a.message ?? ""}`);

/**
 * The P1 run's room (LAB_HCP_ROOMS=1, after `up`): VTI's shapes at 3a1abb27, with what a live run has not confirmed in
 * ROOM_ASSUMPTIONS. The lab admin is a VTA administrator and (offline, from the entrypoint) a VTC administrator.
 *   VTA: the VTC's own DID may open rooms in its context; the two persona contexts and a key in each; the second
 *        member's client (admin, acting in room-member only; rooms/keys/act refuses a delegate from 5175314c).
 *   VTC: VTI-VTC-023's item acknowledged if it can be; the entrypoint's approver invite redeemed with a fresh did:key;
 *        both personas admitted as members; community/create (open) and members/add for each, each answering the
 *        step-up; each persona accepts its offer through rooms/keys/act; the member list shows both admitted.
 * Then p1-room.json and vta/status.json. Secrets (the seeds, the invite) stay in LAB_HCP_STATE and are never printed.
 */
async function room() {
  if (!rooms) die("room needs LAB_HCP_ROOMS=1 (the stack's VTC)");
  if (!existsSync(files.env)) die(`no ${files.env}: stack.mjs up first`);
  const env = parseDemoEnv(readFileSync(files.env, "utf8"));
  const vtcDid = env.HCP_VTC_DID || die("hcp.env has no HCP_VTC_DID: was up run with LAB_HCP_ROOMS=1?");
  const { signTask } = await import(pathToFileURL(join(r25, "mediator.mjs")).href);
  const { signIn, readAnswer, task } = await import(pathToFileURL(join(r25, "vta.mjs")).href);
  const { identityFromSeed } = await import(pathToFileURL(join(r25, "identity.mjs")).href);
  const { actRequest } = await import(pathToFileURL(join(r25, "p1-exit", "rows.mjs")).href);
  const { hostClient } = await import(pathToFileURL(join(r25, "p1-exit", "run.mjs")).href);
  const { session, call, identity: admin } = await adminSession();
  const vta = session;
  const vtcUrl = `http://127.0.0.1:${ports.vtc}/v1`;
  const vtc = { baseUrl: vtcUrl, vtaDid: vtcDid, identity: admin };
  const host = hostClient({ hostUrl: vtcUrl, hostDid: vtcDid }, { call, readAnswer, task });
  const freshSeed = (name) => {
    const file = join(state, name);
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
    return { file, identity: identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(file, "utf8"), "hex"))) };
  };

  // VTA.
  const g = await call(vta, "acl/grant/0.3", { entry: vtcRoomsEntry(vtcDid, VTC_CONTEXT), reason: "lab rooms: the VTC opens community rooms" });
  if (!g.ok && !already(g)) refused("acl/grant (the VTC's DID)", g);
  const persona = {};
  const personaKeyId = {};
  for (const [who, id] of Object.entries(ROOM_CONTEXTS)) {
    const c = await call(vta, "vta/contexts/create/1.0", { id, name: `P1 room ${who}` });
    if (!c.ok && !already(c)) refused(`vta/contexts/create ${id}`, c);
    const k = await call(vta, "keys/create/0.1", { keyType: "ed25519", contextId: id, label: `P1 room ${who} persona` });
    if (!k.ok) refused(`keys/create in ${id}`, k);
    persona[who] = didKeyOfCreatedKey(k.payload);
    personaKeyId[who] = keyIdOfCreatedKey(k.payload);
  }
  const member = freshSeed("member.seed");
  const m = await call(vta, "acl/grant/0.3", { entry: memberClientEntry(member.identity.did), reason: "lab rooms: the P1 run's second member" });
  if (!m.ok) refused("acl/grant (the second member)", m);
  say(`VTA: the VTC may open rooms in "${VTC_CONTEXT}"; owner persona ${persona.owner} (${ROOM_CONTEXTS.owner}); member persona ${persona.member} (${ROOM_CONTEXTS.member}) for client ${member.identity.did}`);

  // VTC: VTI-VTC-023 (it holds nothing; acknowledging clears the item only, so a refusal is recorded, not fatal).
  const listed = await call(vtc, "vtc/admin/actions/list/0.3", { view: "waitingForMe" });
  const items = listed.ok ? offlineWriteActions(listed.payload.actions, admin.did) : [];
  for (const item of items) {
    const a = await call(vtc, "vtc/admin/actions/acknowledge/0.3", { actionId: item.actionId });
    say(`VTI-VTC-023 item ${item.actionId}: ${a.ok ? "acknowledged" : `not acknowledged (${a.code ?? a.status}; harmless)`}`);
  }
  if (!items.length) say(`VTI-VTC-023: no offline-write item waiting for the lab admin (${listed.ok ? "none listed" : `list refused: ${listed.code ?? listed.status}`}; harmless)`);

  // VTC: the step-up approver. The invite is one-shot, so a second `room` on the same stack reuses the approver.
  const enrolled = join(state, "approver.enrolled");
  let approver;
  const attest = (payload) => signTask(approver, task("auth/step-up/approver/attest/0.1"), vtcDid, attestPayload({ ...payload, subject: admin.did, audience: vtcDid }));
  if (existsSync(enrolled)) {
    approver = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(join(state, "approver.seed"), "utf8"), "hex")));
    say(`VTC: reusing the step-up approver ${approver.did} (${enrolled})`);
  } else {
    const inviteText = dc(["exec", "-T", "vtc", "cat", "/var/lib/vtc/approver-invite.txt"], { quiet: true }).stdout;
    let invite;
    try {
      invite = parseApproverInvite(inviteText);
    } catch (e) {
      die(`${e.message}; the entrypoint's enrol-approver output is in the vtc volume at /var/lib/vtc/approver-invite.txt`);
    }
    approver = freshSeed("approver.seed").identity;
    const start = await call(vtc, "auth/step-up/approver/redeem/start/0.1", { token: invite.token, claimCode: invite.claimCode });
    if (!start.ok) refused("auth/step-up/approver/redeem/start", start);
    const finish = await call(vtc, "auth/step-up/approver/redeem/finish/0.1", {
      enrollmentId: start.payload.enrollmentId,
      approverDid: approver.did,
      label: "lab approver",
      statement: attest({ purpose: "enrol", challenge: start.payload.challenge, boundTo: start.payload.enrollmentId }),
    });
    if (!finish.ok) refused("auth/step-up/approver/redeem/finish", finish);
    writeFileSync(enrolled, `${approver.did}\n`);
    say(`VTC: step-up approver ${approver.did} enrolled for the lab admin (invite ${invite.inviteId})`);
  }
  // `retry`: the VTC answers HTTP before its messaging link to the VTA is up (422 keyHolderUnavailable "VTC messaging is
  // not running yet"), so that one refusal is asked again every 10 s, for at most 3 minutes; then it fails with the last error.
  const stepped = async (what, path, payload, { retry = false } = {}) => {
    const until = Date.now() + 180_000;
    for (let n = 1; ; n++) {
      const a = await steppedOnce(what, path, payload);
      if (a.ok || !retry || !messagingNotRunningYet(a)) {
        if (!a.ok) refused(what, a);
        return a.payload;
      }
      if (Date.now() >= until) refused(`${what} (still "VTC messaging is not running yet" after ${n} tries over 3 minutes)`, a);
      say(`${what}: the VTC's messaging is not running yet (try ${n}); asking again in 10 s`);
      await sleep(10_000);
    }
  };
  const steppedOnce = async (what, path, payload) => {
    let a = await call(vtc, path, payload);
    const request = stepUpRequestOf(a);
    if (request) {
      const statement = attest({ purpose: "stepUp", challenge: request.challenge, boundTo: request.boundTo });
      // The answer's own proof is made for assertionMethod (the VTC's spine refuses an authentication proof here).
      const answer = signTask(admin, task("auth/step-up/approve-response/0.7"), vtcDid, approveResponsePayload(request, statement), { proofPurpose: "assertionMethod" });
      const r = await host.relay(answer);
      if (!r.ok) refused(`the step-up answer for ${what}`, r);
      a = await call(vtc, path, payload);
      say(`${what}: step-up answered (${r.payload.status ?? "recorded"})`);
    }
    return a;
  };

  // VTC: members, the room, its offers.
  for (const did of [persona.owner, persona.member]) {
    const a = await call(vtc, "vtc/members/admit/0.1", { subject: did, role: "member", reason: "lab P1 room" });
    if (!a.ok) refused(`vtc/members/admit ${did}`, a);
  }
  const created = await stepped("community/create", "vtc/rooms/community/create/0.6", { label: `P1 lab room ${new Date().toISOString().slice(0, 16)}`, visibility: "open", reason: "lab P1 run" }, { retry: true });
  const roomId = roomIdOfCreated(created);
  say(`VTC: open room ${roomId} (profile ${created.roomProfile})`);
  for (const did of [persona.owner, persona.member]) await stepped(`members/add ${did}`, "vtc/rooms/community/members/add/0.2", membersAddPayload(roomId, did, new Date()));
  const memberSession = await signIn({ baseUrl: loopback, vtaDid: env.HCP_VTA_DID, identity: member.identity });
  for (const [s, did] of [
    [vta, persona.owner],
    [memberSession, persona.member],
  ]) {
    const acted = await call(s, "rooms/keys/act/0.12", actRequest({ hostDid: vtcDid }, did, "vtc/rooms/offers/accept/0.1", { roomId }, Date.now()));
    if (!acted.ok) refused(`rooms/keys/act (offers/accept as ${did})`, acted);
    const accepted = await host.relay(acted.payload.document);
    if (!accepted.ok) refused(`vtc/rooms/offers/accept as ${did}`, accepted);
  }
  // VTA: accepting stores nothing at the VTA, and rooms/keys/act and rooms/keys/present find a member only by the
  // room's membership and authority credentials in its vault (room_oracle::principals). So list the offer again as the
  // persona and store both into the persona's context, with the lab admin (the member's client has no vault-write).
  for (const [s, did, contextId] of [
    [vta, persona.owner, ROOM_CONTEXTS.owner],
    [memberSession, persona.member, ROOM_CONTEXTS.member],
  ]) {
    const acted = await call(s, "rooms/keys/act/0.12", actRequest({ hostDid: vtcDid }, did, "vtc/rooms/offers/list/0.4", {}, Date.now()));
    if (!acted.ok) refused(`rooms/keys/act (offers/list as ${did})`, acted);
    const offers = await host.relay(acted.payload.document);
    if (!offers.ok) refused(`vtc/rooms/offers/list as ${did}`, offers);
    const held = offeredCredentials(offers.payload, roomId);
    for (const [kind, credential] of Object.entries(held)) {
      const r = await call(vta, "vault/credentials/receive/0.1", receivePayload(credential, contextId));
      if (!r.ok && !already(r)) refused(`vault/credentials/receive (${kind} for ${did})`, r);
    }
    say(`VTA: the room's membership and authority for ${did} stored in "${contextId}"`);
  }
  const listedMembers = await call(vtc, "vtc/rooms/community/members/list/0.2", { roomId });
  if (!listedMembers.ok) refused("vtc/rooms/community/members/list", listedMembers);
  const admitted = admittedMembers(listedMembers.payload);
  for (const did of [persona.owner, persona.member]) if (!admitted.includes(did)) die(`${did} is not admitted to ${roomId}: ${JSON.stringify(listedMembers.payload).slice(0, 400)}`);
  say("VTC: both personas admitted");

  // The P1 run's files.
  const lab = JSON.parse(readFileSync(join(here, "..", "lab.config.json"), "utf8"));
  mkdirSync(join(state, "vta"), { recursive: true, mode: 0o700 });
  const status = externalVtaStatus({
    baseUrl: loopback,
    vtaDid: env.HCP_VTA_DID,
    adminDid: admin.did,
    adminSeedFile: files.seed,
    commit: lab.hcp?.vta?.build?.commit,
    version: process.env.VTA_IMAGE,
    project,
  });
  writeFileSync(join(state, "vta", "status.json"), `${JSON.stringify(status, null, 2)}\n`);
  const p1 = p1RoomFile({ roomId, hostDid: vtcDid, hostUrl: vtcUrl, ownerPersonaDid: persona.owner, ownerPersonaKeyId: personaKeyId.owner, memberPersonaDid: persona.member, memberSeedFile: member.file });
  writeFileSync(join(state, "p1-room.json"), `${JSON.stringify(p1, null, 2)}\n`);
  say(`wrote ${join(state, "p1-room.json")} and ${join(state, "vta", "status.json")} (P1_LAB_DIR=${state})`);
  say(`assumptions (VTI 3a1abb27's source, not all confirmed live):\n  - ${ROOM_ASSUMPTIONS.join("\n  - ")}`);
  process.stdout.write(`${JSON.stringify(p1, null, 2)}\n`);
}

/** Stop the tunnels `up` started (their pids in tunnels.json). */
function stopTunnels() {
  if (existsSync(files.tunnels)) {
    for (const [name, t] of Object.entries(JSON.parse(readFileSync(files.tunnels, "utf8")))) {
      try {
        process.kill(t.pid, "SIGTERM");
        say(`stopped the ${name} tunnel (pid ${t.pid})`);
      } catch {
        // gone already
      }
    }
  }
}

function down() {
  const r = dc(["down", "-v", "--remove-orphans", "--timeout", "20"], { timeout: 180_000 });
  stopTunnels();
  rmSync(files.env, { force: true });
  rmSync(files.tunnels, { force: true });
  if (r.status !== 0) die(`docker compose down exited ${r.status}`);
}

const [sub, arg] = process.argv.slice(2);
switch (sub) {
  case "up":
    await up();
    break;
  case "env":
    if (!existsSync(files.env)) die(`no ${files.env}: stack.mjs up first`);
    process.stdout.write(readFileSync(files.env, "utf8"));
    break;
  case "seed":
    await seed();
    break;
  case "grant":
    await grant(arg);
    break;
  case "manage":
    if (!arg) die("manage needs phone or a DID");
    await manage(arg);
    break;
  case "room":
    await room();
    break;
  case "down":
    down();
    break;
  default:
    die(`usage: stack.mjs up | env | seed | grant <did> | manage <phone|did> | room | down`);
}
process.exit(0);
