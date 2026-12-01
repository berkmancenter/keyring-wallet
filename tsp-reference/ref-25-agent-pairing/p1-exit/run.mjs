#!/usr/bin/env node
// p1-exit/run.mjs: the P1 lab run of agent-connect-plan.md step 7.17, protocol half, against a ref-25 lab that is
// already up (lab/vta.sh) and one open room the lab's room file names. It starts and stops nothing.
//
//   P1_LAB_DIR=<the lab's directory> node p1-exit/run.mjs --dry-run     the checks and each row's plan; contacts nothing, writes nothing
//   P1_LAB_DIR=… node p1-exit/run.mjs                                    every row but the tail (the result is then INCOMPLETE)
//   P1_LAB_DIR=… node p1-exit/run.mjs --tail                             every row, the 4-hour tail included
//   P1_LAB_DIR=… node p1-exit/run.mjs --only connect,add,read            some rows (the result is then INCOMPLETE)
//   P1_LAB_DIR=… node p1-exit/run.mjs --room <file>                      the room file (default <lab dir>/p1-room.json)
//   P1_LAB_DIR=… node p1-exit/run.mjs --keep                             leave what it made; cleanup.json lists it
//   P1_LAB_DIR=… node p1-exit/run.mjs --cleanup <a run's cleanup.json>   remove what that run made
//   --tail-interval-minutes <n>  how often the tail probes the leaves (default 10, from 1 to 60)
//   --out <dir>                  where the files go (default <lab dir>/p1-exit/<run id>/)
//
// WHO PLAYS WHOM. The owner is the lab VTA's administrator key acting as the room owner's persona (Keyring's part);
// the second member is the key the room file names; the agent is a fresh did:key, and the run writes what the plugin
// would. A PASS proves what the VTA and the room's host do, not the phone's or the plugin's code.
//
// LOCAL LAB ONLY: the P0 run's guard (../p0-exit/guard.mjs), with P1_LAB_DIR. The room host's address must be on
// loopback or a listed tunnel; no DID it names may be a denied host. Exit status as the P0 run's: 0 PASS, 1 FAIL,
// 3 INCOMPLETE, 2 refused or misused, 4 no row failed and the cleanup left something.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addressableDid, callableUrl, homes, inside, labDir, outDir, Refusal, tunnelHosts } from "../p0-exit/guard.mjs";
import { cleanedAll, cleanUp, readArgs, readCleanupFile, readLab } from "../p0-exit/run.mjs";
import { FAIL, HCP_PENDING, NOT_COVERED, PASS, ROWS, runRows, summarize } from "./rows.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const RUNG = resolve(here, "..");
const TOOL = "p1-exit";
const VALUED = ["--only", "--out", "--cleanup", "--room", "--tail-interval-minutes"];
const FLAGS = new Set(["--dry-run", "--keep", "--tail", ...VALUED, "--help", "-h"]);

export const PLAYED_BY =
  "This run plays the owner with the lab VTA's administrator key acting as the room owner's persona, the second member with the key the lab's room file names, and the agent with a fresh did:key; it writes what the plugin would write. A PASS proves what the VTA and the room's host do. It does not prove the phone's or the plugin's code path: those rows come from the phone walk (e2e/lab-agent-connect), the attended runs on iOS and Android, and the plugin's tests.";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const uniq = () => Array.from(randomBytes(10), (b) => BASE32[b % 32]).join("");
const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const compact = (value) => JSON.stringify(value);
/** Members a row's evidence keeps in result.json but not on the terminal or in rows.md (the tail's every probe). */
const brief = (evidence) => {
  const { allProbes, ...rest } = evidence ?? {};
  return rest;
};

function printRow(row, log) {
  log(`${row.status.padEnd(11)} ${row.id}`);
  log(`            ${row.title}`);
  if (row.why) log(`            why: ${row.why}`);
  log(`            evidence: ${compact(brief(row.evidence))}`);
}

/** rows.md: the rows as a table for the run companion, under the statement of who played whom. */
export function rowsMarkdown(result) {
  const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `# P1 lab run, protocol half (agent-connect-plan.md step 7.17): ${result.exit}${result.cleanupLeftSomething ? ", and the cleanup left something on the lab or could not run (exit status 4; see cleanup.json and run --cleanup with it)" : ""}`,
    "",
    `HCP rows: ${result.hcpExit} (${HCP_PENDING}).`,
    "",
    `Run \`${result.runId}\`, ${result.ranAt}. VTA ${result.lab.vta.source?.version ?? "?"} at \`${String(result.lab.vta.source?.commit ?? "?").slice(0, 9)}\`; room \`${result.lab.room.roomId}\` (${result.lab.room.tier}) at \`${result.lab.room.hostDid}\`.`,
    "",
    `**${PLAYED_BY}**`,
    "",
    "| Row | Plan | Result | Evidence |",
    "|---|---|---|---|",
    ...result.rows.map((row) => `| ${cell(row.title)} | ${cell(row.plan)} | **${row.status}**${row.why ? `: ${cell(row.why)}` : ""} | \`${cell(compact(brief(row.evidence)))}\` |`),
    "",
    `${result.summary.pass} passed, ${result.summary.fail} failed, ${result.summary.notRun} not run, of ${ROWS.filter((row) => !row.hcp).length} P1 rows; ${result.summary.hcpNotRun} HCP rows not run.`,
    "",
    "Not covered by this run:",
    "",
    ...NOT_COVERED.map((line) => `- ${line}`),
    "",
  ].join("\n");
}

/** The members a room file must give, each a string. */
const ROOM_FIELDS = ["roomId", "hostDid", "hostUrl", "tier", "personaContext", "ownerPersonaDid", "ownerPersonaKeyId", "memberPersonaDid", "memberSeedFile"];

/**
 * The room file: the one open room the run uses, its host, the owner's persona and its context on the lab VTA, and
 * the second member. Checked before anything is contacted: the host's address must be callable, no DID may be at a
 * denied host, the room must be `open` (Keyring adds an agent to no other, §3.6), and the member's seed must be in
 * the lab directory.
 */
export function readRoomFile(file, dir, { tunnels = [], readFile = readFileSync, realpath = realpathSync } = {}) {
  let room;
  try {
    room = JSON.parse(readFile(file, "utf8"));
  } catch {
    throw new Refusal(`the room file ${file} cannot be read as JSON. Write it for the lab's open room (see p1-exit/README.md).`);
  }
  const missing = ROOM_FIELDS.filter((name) => typeof room?.[name] !== "string" || room[name] === "");
  if (missing.length) throw new Refusal(`the room file ${file} gives no ${missing.join(", ")}.`);
  if (room.tier !== "open") throw new Refusal(`the room in ${file} is '${room.tier}': Keyring adds an agent to open rooms only (§3.6), so the run needs an open room.`);
  if (room.ownerPersonaDid === room.memberPersonaDid) throw new Refusal(`the room file names one persona for the owner and the second member: the run needs two.`);
  callableUrl(room.hostUrl, "the room host's address", { tunnels });
  for (const name of ["roomId", "hostDid", "ownerPersonaDid", "memberPersonaDid"]) addressableDid(room[name], `the room file's ${name}`);
  let seed;
  try {
    seed = realpath(room.memberSeedFile);
  } catch {
    throw new Refusal(`the room file names a member seed that is not there: ${room.memberSeedFile}`);
  }
  if (!inside(dir, seed)) throw new Refusal(`the room file names a member seed outside the lab directory: ${seed}`);
  return { ...room, memberSeedFile: seed };
}

async function loadClient() {
  // Imported only for a real run, so a dry run and a refusal load nothing that could open a socket.
  const { identityFromSeed, mintIdentity } = await import("../identity.mjs");
  const { call, signIn, trySignIn, readAnswer, task } = await import("../vta.mjs");
  return { identityFromSeed, mintIdentity, call, signIn, trySignIn, readAnswer, task };
}

/**
 * The room's host, as the rows' `host` port. A request of the agent's is signed as the agent with the host as its
 * recipient (the rung's `call`, with the host in place of a VTA); a request the VTA completed as a persona is sent
 * unchanged. Both shapes follow VTI's data-rooms.md §7 and §9 and are first checked against a real host by the live run.
 */
export function hostClient(room, { call, readAnswer, task }, { fetch: fetchFn = fetch } = {}) {
  const at = { baseUrl: room.hostUrl, vtaDid: room.hostDid };
  return {
    call: (identity, path, payload) => call({ ...at, identity }, path, payload),
    async relay(document) {
      const type = String(document?.type ?? "");
      const response = await fetchFn(`${room.hostUrl.replace(/\/$/, "")}/trust-tasks`, {
        method: "POST",
        headers: { "content-type": "application/json", "Trust-Task": type.startsWith("https://") ? type : task(type) },
        body: JSON.stringify(document),
      });
      const text = await response.text();
      let body = text;
      try {
        body = JSON.parse(text);
      } catch {
        // Kept as text.
      }
      return readAnswer({ status: response.status, retryAfter: response.headers.get("retry-after") ?? undefined, body });
    },
  };
}

function usage(log) {
  log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 22).map((line) => line.replace(/^\/\/ ?/, "")).join("\n"));
}

/** The run. Everything it starts, reads the time from or ends with comes in `io`. Returns the exit status. */
export async function main(args = process.argv.slice(2), env = process.env, io = {}) {
  const {
    exec = execFileSync,
    rung = RUNG,
    homeDirs = homes(),
    client = loadClient,
    host: makeHost = hostClient,
    now = () => Date.now(),
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    exit = (status) => setTimeout(() => process.exit(status), 200),
    log = console.log,
    clean = cleanUp,
  } = io;
  if (args.includes("--help") || args.includes("-h")) {
    usage(log);
    return 0;
  }
  const { flag, given } = readArgs(args, { valued: VALUED, flags: FLAGS });
  const dry = flag("--dry-run");
  const only = given["--only"]?.split(",");
  const badOnly = (only ?? []).filter((id) => !ROWS.some((row) => row.id === id));
  if (badOnly.length) throw new Refusal(`--only names no such row: ${badOnly.join(", ")} (rows: ${ROWS.map((row) => row.id).join(", ")})`);
  const intervalMinutes = Number(given["--tail-interval-minutes"] ?? 10);
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 60) throw new Refusal("--tail-interval-minutes takes a whole number from 1 to 60");
  const tail = { enabled: flag("--tail"), intervalMs: intervalMinutes * 60e3, graceMs: 120e3 };

  const dir = labDir(env, { homes: homeDirs, variable: "P1_LAB_DIR" });
  const tunnels = tunnelHosts(env);
  const cleanupFile = given["--cleanup"];
  const toClean = cleanupFile ? readCleanupFile(cleanupFile, dir, { tool: TOOL }) : undefined;
  const outGiven = given["--out"] ? outDir(given["--out"], dir, { homes: homeDirs }) : undefined;
  const roomFile = given["--room"] ?? join(dir, "p1-room.json");
  // The room file is checked before the lab is asked anything, in a dry run as in a real one. A cleanup needs none.
  const room = toClean ? undefined : existsSync(roomFile) || !dry ? readRoomFile(roomFile, dir, { tunnels }) : undefined;
  log(PLAYED_BY);
  log("");

  if (dry) {
    log(`DRY RUN. Lab directory: ${dir}`);
    const file = join(dir, "vta", "status.json");
    if (existsSync(file)) {
      const vta = JSON.parse(readFileSync(file, "utf8"));
      callableUrl(vta.baseUrl, "the lab VTA's address", { tunnels });
      addressableDid(vta.vtaDid, "the lab VTA's DID");
      if (toClean && toClean.vta?.vtaDid !== vta.vtaDid) throw new Refusal(`${cleanupFile} is for the VTA ${toClean.vta?.vtaDid}, and the lab in ${dir} is ${vta.vtaDid}. Nothing was removed.`);
      log(`Would call the lab VTA at ${vta.baseUrl} (${vta.vtaDid}).`);
    } else {
      log(`No ${file}: no lab VTA has been started in this directory. A real run would refuse here.`);
    }
    if (toClean) {
      log(`Would remove what ${cleanupFile} lists: ${toClean.subjects.length} entries and ${toClean.contexts.length} memories.`);
      log("Nothing was contacted and nothing was written.");
      return 0;
    }
    log(room ? `Would use the ${room.tier} room ${room.roomId} at ${room.hostUrl} (${room.hostDid}).` : `No room file at ${roomFile}: a real run would refuse here.`);
    log(tail.enabled ? `The tail would probe every ${intervalMinutes} minutes for 4 hours or more after Revoke.` : "Without --tail the tail row is NOT RUN and the result is INCOMPLETE.");
    log("");
    for (const row of ROWS) {
      if (only && !only.includes(row.id)) continue;
      log(`${row.id}  (${row.plan})`);
      log(`    ${row.title}`);
      log(`    sends: ${row.sends.join("; ")}`);
    }
    log("");
    log(`Would write result.json, rows.md and cleanup.json under ${outGiven ?? join(dir, TOOL, "<run id>")}, then remove what it made (unless --keep).`);
    log("Nothing was contacted and nothing was written.");
    return 0;
  }

  const loaded = await client();
  const lab = readLab(dir, env, { exec, rung });
  const at = { baseUrl: lab.vta.baseUrl, vtaDid: lab.vta.vtaDid };
  const seedOf = (file) => loaded.identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(file, "utf8").trim(), "hex")));
  const admin = seedOf(lab.seedFile);
  const vta = { signIn: (identity) => loaded.signIn({ ...at, identity }), trySignIn: (identity) => loaded.trySignIn({ ...at, identity }), call: loaded.call };

  if (toClean) {
    if (toClean.vta?.vtaDid !== at.vtaDid) throw new Refusal(`${cleanupFile} is for the VTA ${toClean.vta?.vtaDid}, and the lab in ${dir} is ${at.vtaDid}. Nothing was removed.`);
    const protectedDids = [admin.did, ...(toClean.member ? [toClean.member] : [])];
    const named = toClean.subjects.filter((subject) => protectedDids.includes(subject));
    if (named.length) throw new Refusal(`${cleanupFile} names the administrator or the room's second member (${named.join(", ")}) as a subject to remove. Nothing was removed.`);
    const done = await clean(vta, admin, toClean);
    writeFileSync(cleanupFile, `${JSON.stringify({ ...toClean, cleaned: done }, null, 2)}\n`);
    log(`cleanup: ${compact(done)}`);
    const status = cleanedAll(done) ? 0 : 4;
    exit(status);
    return status;
  }

  const member = seedOf(room.memberSeedFile);
  if (member.did === admin.did) throw new Refusal("the room file's second member is the lab VTA's administrator: the run needs two parties besides the agent.");
  const runId = `${stamp()}-${uniq().slice(0, 6)}`;
  const out = outGiven ?? join(dir, TOOL, runId);
  mkdirSync(out, { recursive: true });
  const manifest = {
    tool: TOOL,
    runId,
    vta: at,
    labDir: dir,
    member: member.did,
    contexts: [],
    subjects: [],
    devices: [],
    note: "Written before each thing is made. `node p1-exit/run.mjs --cleanup <this file>` removes the contexts and the entries; a device goes with its entry. The room's records stay in the room: an open room keeps what was written.",
  };
  const plural = { context: "contexts", subject: "subjects", device: "devices" };
  const saveManifest = () => writeFileSync(join(out, "cleanup.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  saveManifest();

  const ranAt = new Date(now()).toISOString();
  log(`run ${runId}  lab ${dir}`);
  log(`VTA ${at.baseUrl}  ${lab.vta.source?.version ?? "?"} at ${String(lab.vta.source?.commit ?? "?").slice(0, 9)}`);
  log(`room ${room.roomId} (${room.tier}) at ${room.hostUrl}`);
  log("");

  const rows = await runRows({
    vta,
    admin,
    member,
    mint: loaded.mintIdentity,
    room,
    host: makeHost(room, loaded),
    tail,
    created(kind, value) {
      manifest[plural[kind]].push(value);
      saveManifest();
    },
    now,
    sleep,
    uniq,
    runId,
    only,
    say: (row) => printRow(row, log),
  });

  const { summary, exit: word, hcpExit } = summarize(rows);
  const statusFor = (cleaned) => (word === FAIL ? 1 : !cleaned ? 4 : word === PASS ? 0 : 3);
  const result = {
    tool: TOOL,
    plan: "docs/plans/agent-connect-plan.md step 7.17 (P1 lab validation), protocol half",
    runId,
    ranAt,
    finishedAt: new Date(now()).toISOString(),
    playedBy: PLAYED_BY,
    lab: {
      dir,
      vta: { baseUrl: at.baseUrl, vtaDid: at.vtaDid, source: lab.vta.source, binarySha256: lab.vta.binarySha256 },
      room: { roomId: room.roomId, hostDid: room.hostDid, hostUrl: room.hostUrl, tier: room.tier, ownerPersonaDid: room.ownerPersonaDid, memberPersonaDid: room.memberPersonaDid },
    },
    node: process.version,
    ...(only ? { only } : {}),
    tail: { enabled: tail.enabled, intervalMinutes },
    rows,
    summary,
    exit: word,
    hcpExit,
    exitStatus: statusFor(true),
    notCovered: NOT_COVERED,
  };
  const save = () => {
    writeFileSync(join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
    writeFileSync(join(out, "rows.md"), rowsMarkdown(result));
  };
  save();

  let cleaned = true;
  if (flag("--keep")) {
    log(`\nkept: what the run made is listed in ${join(out, "cleanup.json")}`);
  } else {
    try {
      manifest.cleaned = await clean(vta, admin, manifest);
    } catch (error) {
      manifest.cleaned = { error: String(error?.message ?? error) };
    }
    saveManifest();
    result.cleanup = manifest.cleaned;
    cleaned = cleanedAll(manifest.cleaned);
    result.cleanupLeftSomething = !cleaned;
    result.exitStatus = statusFor(cleaned);
    save();
    log(`\ncleanup: ${compact(manifest.cleaned)}`);
    if (!cleaned) log(`cleanup left something on the lab, or could not run: see ${join(out, "cleanup.json")}, and run --cleanup with it`);
  }

  log(`\n${word}${cleaned ? "" : " (and the cleanup left something on the lab)"}: ${summary.pass} passed, ${summary.fail} failed, ${summary.notRun} not run, of ${ROWS.filter((row) => !row.hcp).length} P1 rows. HCP rows: ${hcpExit}.`);
  log(`result: ${join(out, "result.json")}`);
  log(`rows:   ${join(out, "rows.md")}`);
  const status = statusFor(cleaned);
  exit(status);
  return status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (error instanceof Refusal) {
      console.error(`p1-exit: refusing: ${error.message}`);
      process.exit(2);
    }
    console.error(error);
    process.exit(1);
  });
}
