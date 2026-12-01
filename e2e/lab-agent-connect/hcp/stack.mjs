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
 *   node hcp/stack.mjs down            the project's containers and volumes, the tunnels, hcp.env
 *
 * Environment: LAB_HCP_STATE (this stack's directory: the admin's seed, tunnel logs and pids, hcp.env),
 * COMPOSE_PROJECT_NAME, VTA_PORT, MEDIATOR_PORT, VTA_IMAGE, MEDIATOR_IMAGE (the `hcp` pins), DOCKER_HOST (optional).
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
const ports = { vta: Number(need("VTA_PORT")), mediator: Number(need("MEDIATOR_PORT")) };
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

function dc(args, { extra = {}, quiet = false, timeout = 300_000 } = {}) {
  const r = spawnSync("docker", ["compose", "-f", composeFile, "-p", project, ...args], {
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
    const doc = signTask(identity, "https://trusttasks.org/spec/hcp/entries/create/0.1", env.HCP_VTA_DID, hcpSeedEntry(text));
    const reply = await client.sendAndWait(TRUST_TASK_ENVELOPE_TYPE, doc, 30_000);
    if (reply?.body?.payload?.entry?.content?.value !== text) die(`seed: the VTA did not create "${text}": ${JSON.stringify(reply?.body ?? reply).slice(0, 400)}`);
  } finally {
    client.close();
  }
  say(`seeded "${text}" (person-declared)`);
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
  case "down":
    down();
    break;
  default:
    die(`usage: stack.mjs up | env | seed | grant <did> | manage <phone|did> | down`);
}
process.exit(0);
