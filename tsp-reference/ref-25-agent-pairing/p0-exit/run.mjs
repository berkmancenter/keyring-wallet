#!/usr/bin/env node
// p0-exit/run.mjs: the P0 lab run of agent-connect-plan.md step 7.12, at protocol level, against a ref-25 lab that
// is already up (lab/vta.sh, lab/mediator.sh). It starts and stops nothing.
//
//   P0_LAB_DIR=<the lab's directory> node p0-exit/run.mjs              run every row, then remove what it made
//   P0_LAB_DIR=… node p0-exit/run.mjs --dry-run                        the checks and each row's plan; contacts nothing, writes nothing
//   P0_LAB_DIR=… node p0-exit/run.mjs --only connect,revoke            some rows (the result is then INCOMPLETE)
//   P0_LAB_DIR=… node p0-exit/run.mjs --keep                           leave what it made; cleanup.json lists it
//   P0_LAB_DIR=… node p0-exit/run.mjs --cleanup <a run's cleanup.json> remove what that run made
//
// WHO PLAYS WHOM. The owner is the lab VTA's administrator key, playing Keyring; the agent is a fresh did:key. A PASS
// proves what the VTA and the mediator do, and not the phone's code path. No pairing number is typed and no biometric
// is asked, because no phone is in this run; nothing in the product is switched off to make that so. The phone rows
// come from the phone walk (e2e/lab-agent-connect) and the attended run.
//
// LOCAL LAB ONLY (guard.mjs). P0_LAB_DIR is required and has no default; it is refused when it is, or contains,
// the live shared stack's directory (~/vti-stack, symbolic links resolved). Every URL a call would reach must be on
// loopback, or on a tunnel host listed by exact name in LAB_TUNNEL_HOSTS; keyring-vti-*, keyring-signin-*, ic3.dev and
// firstperson.dev are refused whatever is listed.
//
// Files, under <P0_LAB_DIR>/p0-exit/<run id>/ (or --out <dir>): result.json, rows.md, cleanup.json. Exit status:
// 0 every judged row passed; 1 a row failed; 3 no row failed but one did not run or was not counted; 2 refused or
// misused; 4 the rows did not fail and the cleanup left something on the lab, or could not run.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addressableDid, callableUrl, homes, inside, labDir, labEnv, noForeignMediator, outDir, Refusal, tunnelHosts } from "./guard.mjs";
import { code, FAIL, NOT_COVERED, PASS, ROWS, runRows, summarize } from "./rows.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const RUNG = resolve(here, "..");
/** The flags that take a value. One given with none (the end of the line, or another flag next) is a misuse, never "absent". */
const VALUED = ["--only", "--out", "--cleanup", "--expiry-seconds"];
const known = new Set(["--dry-run", "--keep", ...VALUED, "--help", "-h"]);

export const PLAYED_BY =
  "This run plays the owner with the lab VTA's administrator key, and the agent with a fresh did:key. A PASS proves what the VTA and the mediator do. It does not prove the phone's code path: no pairing number is typed and no biometric is asked here. The phone rows come from the phone walk (e2e/lab-agent-connect) and the attended run on a physical phone.";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const uniq = () => Array.from(randomBytes(10), (b) => BASE32[b % 32]).join("");
const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const compact = (value) => JSON.stringify(value);

/** One row as a terminal line and its evidence. */
function printRow(row, log = console.log) {
  log(`${row.status.padEnd(11)} ${row.id}`);
  log(`            ${row.title}`);
  if (row.why) log(`            why: ${row.why}`);
  log(`            evidence: ${compact(row.evidence)}`);
}

/** rows.md: the rows as a table the run companion can cite, under the statement of who played whom. */
export function rowsMarkdown(result) {
  const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");
  const lines = [
    `# P0 lab run, protocol level (agent-connect-plan.md step 7.12): ${result.exit}${result.cleanupLeftSomething ? ", and the cleanup left something on the lab or could not run (exit status 4; see cleanup.json and run --cleanup with it)" : ""}`,
    "",
    `Run \`${result.runId}\`, ${result.ranAt}. VTA ${result.lab.vta.source?.version ?? "?"} at \`${String(result.lab.vta.source?.commit ?? "?").slice(0, 9)}\`; mediator ${result.lab.mediator ? `${result.lab.mediator.source?.version ?? "?"} at \`${String(result.lab.mediator.source?.commit ?? "?").slice(0, 9)}\`, configuration \`${result.lab.mediator.mode}\`` : `not used: ${result.lab.mediatorNote ?? "not running"}`}.`,
    "",
    `**${PLAYED_BY}**`,
    "",
    "| Row | Plan | Result | Evidence |",
    "|---|---|---|---|",
    ...result.rows.map((row) => `| ${cell(row.title)} | ${cell(row.plan)} | **${row.status}**${row.why ? `: ${cell(row.why)}` : ""} | \`${cell(compact(row.evidence))}\` |`),
    "",
    `${result.summary.pass} passed, ${result.summary.fail} failed, ${result.summary.notRun} not run, ${result.summary.notCounted} not counted, ${result.summary.measured} recorded and not judged, of ${ROWS.length} rows.`,
    "",
    "Not covered by this run:",
    "",
    ...NOT_COVERED.map((line) => `- ${line}`),
    "",
  ];
  return lines.join("\n");
}

function usage() {
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 22).map((line) => line.replace(/^\/\/ ?/, "")).join("\n"));
}

/**
 * The DID the lab's own generated configuration gives its mediator (`mediator_did` in conf/mediator.toml, as
 * mediator-setup writes it: `did://<did>`, or `${VAR:did://<did>}`), or undefined when it names none.
 */
export function configuredMediatorDid(text) {
  const found = /^\s*mediator_did\s*=\s*"([^"]*)"/m.exec(String(text ?? ""));
  if (!found) return undefined;
  let value = found[1].trim();
  const withDefault = /^\$\{[A-Za-z_][A-Za-z_0-9]*:(.*)\}$/.exec(value);
  if (withDefault) value = withDefault[1];
  return value.replace(/^did:\/\//, "") || undefined;
}

/**
 * The lab as its own status commands report it, with every host checked before anything is called. `exec` starts the
 * two status scripts (each with the built environment, never the caller's); the rest reads the lab directory.
 */
export function readLab(dir, env, { exec = execFileSync, realpath = realpathSync, readFile = readFileSync, exists = existsSync, rung = RUNG } = {}) {
  const tunnels = tunnelHosts(env);
  const childEnv = labEnv(env, dir);
  const status = (script) => JSON.parse(exec(join(rung, "lab", script), ["status"], { encoding: "utf8", env: childEnv, stdio: ["ignore", "pipe", "pipe"] }));
  let vta;
  try {
    vta = status("vta.sh");
  } catch {
    throw new Refusal(`no lab VTA is running in ${dir}: start one with \`LAB_DIR=${dir} lab/vta.sh up <vta binary> <commit>\``);
  }
  callableUrl(vta.baseUrl, "the lab VTA's address", { tunnels });
  addressableDid(vta.vtaDid, "the lab VTA's DID");
  let seedFile;
  try {
    seedFile = realpath(vta.adminSeedFile);
  } catch {
    throw new Refusal(`the lab VTA's status names an administrator seed that is not there: ${vta.adminSeedFile}`);
  }
  if (!inside(dir, seedFile)) throw new Refusal(`the lab VTA's status names an administrator seed outside the lab directory: ${seedFile}`);

  let mediator;
  let mediatorNote;
  try {
    mediator = status("mediator.sh");
  } catch (error) {
    const said = [error?.stderr, error?.stdout].map((text) => String(text ?? "").trim()).filter(Boolean).join(" ").split("\n").pop();
    mediatorNote = `no lab mediator answered \`lab/mediator.sh status\` for ${dir} (in a git worktree it needs MEDIATOR_SRC)${said ? `: ${said}` : ""}`;
  }
  if (mediator) {
    addressableDid(mediator.mediatorDid, "the lab mediator's DID");
    // The mediator is found by a port, and loopback does not tell this lab's from another stack's on the same machine.
    // Its identity is in the configuration this lab generated, and `lab/mediator.sh up` writes it down once what
    // answered on the port had it. What answers now must have it too.
    const recorded = join(dir, "mediator", "did");
    const configFile = join(dir, "mediator", "conf", "mediator.toml");
    const configured = exists(configFile) ? configuredMediatorDid(readFile(configFile, "utf8")) : undefined;
    if (!exists(recorded)) {
      mediatorNote = `the lab directory holds no record of its mediator's DID (${recorded}): it was started by an earlier lab/mediator.sh. Start it again with this one, so the run can tell it is this lab's`;
      mediator = undefined;
    } else if (!configured) {
      mediatorNote = `the lab's own mediator configuration (${configFile}) names no mediator_did, so what answers on the port cannot be told to be this lab's`;
      mediator = undefined;
    } else if (readFile(recorded, "utf8").trim() !== configured) {
      throw new Refusal(`the record of the lab mediator's DID (${recorded}) is not the identity in the lab's own configuration (${configFile}). Start the mediator again with lab/mediator.sh up.`);
    } else if (mediator.mediatorDid !== configured) {
      throw new Refusal(`what answers as the lab mediator is not the one this lab started: its DID differs from the one in ${configFile}. Is LAB_MEDIATOR_PORT the port it was started on?`);
    }
  }
  return { dir, vta, seedFile, mediator, mediatorNote, tunnels, childEnv };
}

/**
 * The rung's own mediator cases, run once in their own process with the lab's built environment (no MEDIATOR_DID or
 * MEDIATOR_MODE to take in place of this lab's status), and the report of THIS run, never one an earlier run left.
 */
export function mediatorCasesOf({ mode, env, rung = RUNG, spawn = spawnSync, now = () => Date.now(), readFile = readFileSync, exists = existsSync }) {
  const started = now();
  const ran = spawn(process.execPath, [join(rung, "run.mjs"), "--quiet"], { cwd: rung, env, encoding: "utf8" });
  const reportFile = join(rung, "out", `report-${mode}.json`);
  const recordedFile = join(rung, "fixtures", `recorded-${mode}.json`);
  if (!exists(reportFile)) return { error: `run.mjs wrote no report (exit ${ran.status}): ${String(ran.stderr).trim().split("\n").pop()}` };
  const report = JSON.parse(readFile(reportFile, "utf8"));
  if (!(Date.parse(report.ranAt) >= started)) return { error: `run.mjs left no new report (exit ${ran.status}): ${String(ran.stderr || ran.stdout).trim().split("\n").pop()}` };
  const recorded = exists(recordedFile) ? JSON.parse(readFile(recordedFile, "utf8")).cases : {};
  return { mode, cases: report.cases, recorded, source: { ...report.source, binarySha256: report.binarySha256 } };
}

/**
 * A cleanup file, checked before the lab is asked anything: only a list this tool wrote, for this lab, is ever acted
 * on, since the cleanup removes what the file names (memories with `force`). `tool` is the tool that wrote it
 * (p1-exit passes its own name, so neither run takes the other's file).
 */
export function readCleanupFile(file, dir, { readFile = readFileSync, realpath = realpathSync, tool = "p0-exit" } = {}) {
  let manifest;
  try {
    manifest = JSON.parse(readFile(file, "utf8"));
  } catch {
    throw new Refusal(`${file} is not a cleanup file this tool wrote: it cannot be read as JSON. Nothing was removed.`);
  }
  if (manifest?.tool !== tool || !Array.isArray(manifest.subjects) || !Array.isArray(manifest.contexts)) throw new Refusal(`${file} is not a cleanup file this tool wrote. Nothing was removed.`);
  let theirs = manifest.labDir;
  try {
    theirs = realpath(manifest.labDir);
  } catch {
    // Compared as written.
  }
  if (typeof manifest.labDir !== "string" || theirs !== dir) throw new Refusal(`${file} was written for the lab in ${manifest.labDir}, and this lab is ${dir}. Nothing was removed.`);
  return manifest;
}

/**
 * The command line read: the flags, each valued flag's value, and a refusal for anything else. `valued` and `flags`
 * are this run's by default; p1-exit passes its own.
 */
export function readArgs(args, { valued = VALUED, flags = known } = {}) {
  const unknown = args.filter((a) => a.startsWith("-") && !flags.has(a));
  if (unknown.length) throw new Refusal(`unknown argument: ${unknown.join(", ")} (see --help)`);
  const given = {};
  for (const name of valued) {
    if (!args.includes(name)) continue;
    const value = args[args.indexOf(name) + 1];
    if (value === undefined || value.startsWith("-")) throw new Refusal(`${name} needs a value (see --help)`);
    given[name] = value;
  }
  // A word that is neither a flag nor a flag's value: `run.mjs cleanup.json` is a misuse, never a full run.
  const stray = args.filter((a, i) => !a.startsWith("-") && !(i > 0 && valued.includes(args[i - 1])));
  if (stray.length) throw new Refusal(`unexpected argument: ${stray.join(", ")} (did you mean --cleanup <file>? see --help)`);
  return { flag: (name) => args.includes(name), given };
}

async function loadClient() {
  // Imported only for a real run, so a dry run and a refusal load nothing that could open a socket.
  const { identityFromSeed, mintIdentity } = await import("../identity.mjs");
  const { call, signIn, trySignIn } = await import("../vta.mjs");
  const { ed25519 } = await import("@noble/curves/ed25519.js");
  return { identityFromSeed, mintIdentity, call, signIn, trySignIn, ed25519 };
}

async function loadMediatorClient() {
  const { attach, grantSelfForwarding, mediatorOf, postInbound } = await import("../mediator.mjs");
  const { forwardVia, plainMessage, sealFor } = await import("../envelope.mjs");
  const { readProblemReport } = await import("../refusal.mjs");
  return { attach, grantSelfForwarding, mediatorOf, postInbound, forwardVia, plainMessage, sealFor, readProblemReport };
}

/**
 * The run. Everything it starts, reads the time from or ends with comes in `io`, so the tests can run it against the
 * in-memory lab. Returns the exit status; a refusal is a thrown `Refusal`.
 */
export async function main(args = process.argv.slice(2), env = process.env, io = {}) {
  const {
    exec = execFileSync,
    spawn = spawnSync,
    rung = RUNG,
    homeDirs = homes(),
    client = loadClient,
    mediatorClient = loadMediatorClient,
    now = () => Date.now(),
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    // Sockets a failed row left open would keep the process alive.
    exit = (status) => setTimeout(() => process.exit(status), 200),
    log = console.log,
    clean = cleanUp,
  } = io;
  if (args.includes("--help") || args.includes("-h")) {
    usage();
    return 0;
  }
  // Read first, so a misuse is refused before anything else is looked at.
  const { flag, given } = readArgs(args);
  const dry = flag("--dry-run");
  const only = given["--only"]?.split(",");
  const badOnly = (only ?? []).filter((id) => !ROWS.some((row) => row.id === id));
  if (badOnly.length) throw new Refusal(`--only names no such row: ${badOnly.join(", ")} (rows: ${ROWS.map((row) => row.id).join(", ")})`);
  const expirySeconds = Number(given["--expiry-seconds"] ?? 30);
  if (!Number.isInteger(expirySeconds) || expirySeconds < 5 || expirySeconds > 600) throw new Refusal("--expiry-seconds takes a whole number from 5 to 600");

  const dir = labDir(env, { homes: homeDirs });
  noForeignMediator(env);
  // The cleanup file and --out are checked before the lab is asked anything, in a dry run as in a real one.
  const cleanupFile = given["--cleanup"];
  const toClean = cleanupFile ? readCleanupFile(cleanupFile, dir) : undefined;
  const outGiven = given["--out"] ? outDir(given["--out"], dir, { homes: homeDirs }) : undefined;
  log(PLAYED_BY);
  log("");

  if (dry) {
    // Contacts nothing and writes nothing: the lab's own status files are read from disk, never asked for.
    log(`DRY RUN. Lab directory: ${dir}`);
    const file = join(dir, "vta", "status.json");
    if (existsSync(file)) {
      const vta = JSON.parse(readFileSync(file, "utf8"));
      callableUrl(vta.baseUrl, "the lab VTA's address", { tunnels: tunnelHosts(env) });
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
    log("Would ask `lab/mediator.sh status` for the mediator; without one, the chat and mediator rows are NOT RUN.");
    log("");
    for (const row of ROWS) {
      if (only && !only.includes(row.id)) continue;
      log(`${row.id}  (${row.plan})`);
      log(`    ${row.title}`);
      log(`    sends: ${row.sends.join("; ")}`);
    }
    log("");
    log(`Would write result.json, rows.md and cleanup.json under ${outGiven ?? join(dir, "p0-exit", "<run id>")}, then remove what it made (unless --keep).`);
    log("Nothing was contacted and nothing was written.");
    return 0;
  }

  const { identityFromSeed, mintIdentity, call, signIn, trySignIn, ed25519 } = await client();
  const lab = readLab(dir, env, { exec, rung });
  const at = { baseUrl: lab.vta.baseUrl, vtaDid: lab.vta.vtaDid };
  const admin = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(lab.seedFile, "utf8").trim(), "hex")));
  const vta = {
    signIn: (identity) => signIn({ ...at, identity }),
    trySignIn: (identity) => trySignIn({ ...at, identity }),
    call,
  };

  if (toClean) {
    if (toClean.vta?.vtaDid !== at.vtaDid) throw new Refusal(`${cleanupFile} is for the VTA ${toClean.vta?.vtaDid}, and the lab in ${dir} is ${at.vtaDid}. Nothing was removed.`);
    // The run never grants the administrator anything, so a list naming it was not written by a run.
    if (toClean.subjects.includes(admin.did)) throw new Refusal(`${cleanupFile} names the lab VTA's administrator (${admin.did}) as a subject to remove. Nothing was removed.`);
    const done = await clean(vta, admin, toClean);
    writeFileSync(cleanupFile, `${JSON.stringify({ ...toClean, cleaned: done }, null, 2)}\n`);
    log(`cleanup: ${compact(done)}`);
    const status = cleanedAll(done) ? 0 : 4;
    exit(status);
    return status;
  }

  const runId = `${stamp()}-${uniq().slice(0, 6)}`;
  const out = outGiven ?? join(dir, "p0-exit", runId);
  mkdirSync(out, { recursive: true });
  const manifest = { tool: "p0-exit", runId, vta: at, labDir: dir, contexts: [], subjects: [], devices: [], mediatorAccounts: [], note: "Written before each thing is made. `node p0-exit/run.mjs --cleanup <this file>` removes the contexts and the entries; a device goes with its entry; a mediator account stays until the lab mediator is stopped (its Redis saves nothing)." };
  const plural = { context: "contexts", subject: "subjects", device: "devices", mediatorAccount: "mediatorAccounts" };
  const saveManifest = () => writeFileSync(join(out, "cleanup.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  saveManifest();

  let chat;
  let mediatorCases;
  if (lab.mediator) {
    const { attach, grantSelfForwarding, mediatorOf, postInbound, forwardVia, plainMessage, sealFor, readProblemReport } = await mediatorClient();
    const mediator = await mediatorOf(lab.mediator.mediatorDid);
    for (const name of ["restEndpoint", "wsEndpoint", "authEndpoint"]) {
      if (mediator[name]) callableUrl(mediator[name], `the lab mediator's ${name}`, { tunnels: lab.tunnels });
    }
    chat = {
      async open(identity) {
        const party = await attach(identity, lab.mediator.mediatorDid);
        return {
          async selfGrant() {
            const { answer, problem } = await grantSelfForwarding(party);
            if (problem) return { granted: false, refused: readProblemReport(problem)?.code ?? "problem report" };
            return { granted: Boolean(answer) && JSON.stringify(answer.body?.payload ?? answer.body).includes('"sendForwarded":true') };
          },
          async send(toDid, text, thid) {
            const message = plainMessage({ from: identity.did, to: toDid, body: { content: text }, thid });
            const innerJwe = await sealFor(message, identity, toDid);
            const outer = await forwardVia({ innerJwe, next: toDid, sender: identity, mediator });
            const answer = await postInbound(mediator, outer, { token: party.auth.accessToken });
            return { status: answer.status, code: answer.refused ? answer.code : undefined, id: message.id };
          },
          async receive(id, fromDid, ms) {
            const deadline = now() + ms;
            for (;;) {
              const left = deadline - now();
              if (left <= 0) return { got: false };
              const got = await party.next(left);
              if (!got) return { got: false };
              if (got.message?.id === id) return { got: got.sender?.did === fromDid, thid: got.message.thid, text: got.message.body?.content };
            }
          },
          close: () => party.close(),
        };
      },
    };
    mediatorCases = async () => mediatorCasesOf({ mode: lab.mediator.mode, env: lab.childEnv, rung, spawn, now });
  } else {
    log(`note: ${lab.mediatorNote}`);
    log("");
  }

  const linkProof = (next) => {
    const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${b64({ alg: "EdDSA", typ: "JWT", kid: next.authVm })}.${b64({ iss: next.did, aud: at.vtaDid, exp: Math.floor(now() / 1000) + 300, vp: { type: ["VerifiablePresentation", "AclSwapRequest"], holder: next.did } })}`;
    return `${input}.${Buffer.from(ed25519.sign(new TextEncoder().encode(input), next.edSecret)).toString("base64url")}`;
  };

  const ranAt = new Date().toISOString();
  log(`run ${runId}  lab ${dir}`);
  log(`VTA ${at.baseUrl}  ${lab.vta.source?.version ?? "?"} at ${String(lab.vta.source?.commit ?? "?").slice(0, 9)}`);
  log(lab.mediator ? `mediator ${lab.mediator.restEndpoint}  configuration '${lab.mediator.mode}'` : "mediator: not running");
  log("");

  const rows = await runRows({
    vta,
    admin,
    mint: mintIdentity,
    linkProof,
    chat,
    mediatorCases,
    mediatorNote: lab.mediator ? undefined : lab.mediatorNote,
    created(kind, value) {
      manifest[plural[kind]].push(value);
      saveManifest();
    },
    now,
    sleep,
    uniq,
    runId,
    expirySeconds,
    only,
    say: (row) => printRow(row, log),
  });

  const { summary, exit: word } = summarize(rows);
  const statusFor = (cleaned) => (word === FAIL ? 1 : !cleaned ? 4 : word === PASS ? 0 : 3);
  const result = {
    tool: "p0-exit",
    plan: "docs/plans/agent-connect-plan.md step 7.12 (P0 lab validation), with the lab rows of step 7.28",
    runId,
    ranAt,
    finishedAt: new Date().toISOString(),
    playedBy: PLAYED_BY,
    lab: {
      dir,
      vta: { baseUrl: at.baseUrl, vtaDid: at.vtaDid, source: lab.vta.source, binarySha256: lab.vta.binarySha256 },
      mediator: lab.mediator ? { mode: lab.mediator.mode, mediatorDid: lab.mediator.mediatorDid, restEndpoint: lab.mediator.restEndpoint, source: lab.mediator.source, binarySha256: lab.mediator.binarySha256 } : null,
      ...(lab.mediator ? {} : { mediatorNote: lab.mediatorNote }),
    },
    node: process.version,
    ...(only ? { only } : {}),
    rows,
    summary,
    exit: word,
    exitStatus: statusFor(true),
    notCovered: NOT_COVERED,
  };

  // The run's files first: a cleanup that goes wrong must not cost the run its result.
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

  log(`\n${word}${cleaned ? "" : " (and the cleanup left something on the lab)"}: ${summary.pass} passed, ${summary.fail} failed, ${summary.notRun} not run, ${summary.notCounted} not counted, ${summary.measured} recorded and not judged, of ${ROWS.length} rows.`);
  log(`result: ${join(out, "result.json")}`);
  log(`rows:   ${join(out, "rows.md")}`);
  const status = statusFor(cleaned);
  exit(status);
  return status;
}

/** Whether a cleanup removed everything it was asked to. */
export const cleanedAll = (done) => Boolean(done) && !done.error && Array.isArray(done.left) && done.left.length === 0;

/**
 * Remove what a run made: each entry still listed, then each memory; then look again. Reports what went and what is
 * left. A list that does not answer is an error, never "nothing there".
 */
export async function cleanUp(vta, admin, manifest) {
  const A = await vta.signIn(admin);
  const list = async (path, member) => {
    const answer = await vta.call(A, path, {});
    if (!answer.ok || !Array.isArray(answer.payload?.[member])) throw new Error(`${path} gave no list: ${code(answer)}`);
    return answer.payload[member];
  };
  const done = { entriesRemoved: 0, entriesAlreadyGone: 0, contextsRemoved: 0, contextsAlreadyGone: 0, left: [] };
  const entries = new Set((await list("acl/list/0.4", "entries")).map((entry) => entry.subject));
  for (const subject of manifest.subjects ?? []) {
    if (!entries.has(subject)) {
      done.entriesAlreadyGone += 1;
      continue;
    }
    const answer = await vta.call(A, "acl/revoke/0.3", { subject, revocation: { kind: "entry" } });
    if (answer.ok) done.entriesRemoved += 1;
    else done.left.push({ subject, why: code(answer) });
  }
  const contexts = new Set((await list("vta/contexts/list/1.0", "contexts")).map((context) => context.id));
  for (const id of manifest.contexts ?? []) {
    if (!contexts.has(id)) {
      done.contextsAlreadyGone += 1;
      continue;
    }
    const answer = await vta.call(A, "vta/contexts/delete/1.2", { id, force: true });
    if (answer.ok) done.contextsRemoved += 1;
    else done.left.push({ context: id, why: code(answer) });
  }
  // A device goes with its entry. Looked for afterwards, so one that stayed is reported.
  const devices = new Set((await list("device/list/0.3", "devices")).map((device) => device.deviceId));
  for (const deviceId of manifest.devices ?? []) if (devices.has(deviceId)) done.left.push({ device: deviceId, why: "still listed" });
  done.mediatorAccountsLeft = (manifest.mediatorAccounts ?? []).length;
  return done;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (error instanceof Refusal) {
      console.error(`p0-exit: refusing: ${error.message}`);
      process.exit(2);
    }
    console.error(error);
    process.exit(1);
  });
}
