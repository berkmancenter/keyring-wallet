#!/usr/bin/env node
// p0-exit/run.mjs: the P0 lab run of agent-connect-plan.md step 7.12, at protocol level, against a ref-25 lab that
// is already up (lab/vta.sh, lab/mediator.sh). It starts and stops nothing.
//
//   LAB_STACK_DIR=<the lab's directory> node p0-exit/run.mjs              run every row, then remove what it made
//   LAB_STACK_DIR=… node p0-exit/run.mjs --dry-run                        the checks and each row's plan; contacts nothing, writes nothing
//   LAB_STACK_DIR=… node p0-exit/run.mjs --only connect,revoke            some rows (the result is then INCOMPLETE)
//   LAB_STACK_DIR=… node p0-exit/run.mjs --keep                           leave what it made; cleanup.json lists it
//   LAB_STACK_DIR=… node p0-exit/run.mjs --cleanup <a run's cleanup.json> remove what that run made
//
// WHO PLAYS WHOM. The owner is the lab VTA's administrator key, playing Keyring; the agent is a fresh did:key. A PASS
// proves what the VTA and the mediator do, and not the phone's code path. No pairing number is typed and no biometric
// is asked, because no phone is in this run; nothing in the product is switched off to make that so. The phone rows
// come from the phone walk (e2e/lab-agent-connect) and the attended run.
//
// LOCAL LAB ONLY (guard.mjs). LAB_STACK_DIR is required and has no default; it is refused when it is, or contains,
// the live shared stack's directory (~/vti-stack, symbolic links resolved). Every URL a call would reach must be on
// loopback, or on a tunnel host listed by exact name in LAB_TUNNEL_HOSTS; keyring-vti-*, keyring-signin-*, ic3.dev and
// firstperson.dev are refused whatever is listed.
//
// Files, under <LAB_STACK_DIR>/p0-exit/<run id>/ (or --out <dir>): result.json, rows.md, cleanup.json. Exit status:
// 0 every row passed; 1 a row failed; 3 no row failed but one did not run or was not counted; 2 refused or misused.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addressableDid, callableUrl, inside, labDir, Refusal, tunnelHosts } from "./guard.mjs";
import { code, FAIL, NOT_COVERED, PASS, ROWS, runRows, summarize } from "./rows.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const rung = resolve(here, "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const known = new Set(["--dry-run", "--keep", "--only", "--out", "--cleanup", "--expiry-seconds", "--help", "-h"]);

export const PLAYED_BY =
  "This run plays the owner with the lab VTA's administrator key, and the agent with a fresh did:key. A PASS proves what the VTA and the mediator do. It does not prove the phone's code path: no pairing number is typed and no biometric is asked here. The phone rows come from the phone walk (e2e/lab-agent-connect) and the attended run on a physical phone.";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const uniq = () => Array.from(randomBytes(10), (b) => BASE32[b % 32]).join("");
const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const compact = (value) => JSON.stringify(value);

/** One row as a terminal line and its evidence. */
function printRow(row) {
  console.log(`${row.status.padEnd(11)} ${row.id}`);
  console.log(`            ${row.title}`);
  if (row.why) console.log(`            why: ${row.why}`);
  console.log(`            evidence: ${compact(row.evidence)}`);
}

/** rows.md: the rows as a table the run companion can cite, under the statement of who played whom. */
export function rowsMarkdown(result) {
  const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");
  const lines = [
    `# P0 lab run, protocol level (agent-connect-plan.md step 7.12): ${result.exit}`,
    "",
    `Run \`${result.runId}\`, ${result.ranAt}. VTA ${result.lab.vta.source?.version ?? "?"} at \`${String(result.lab.vta.source?.commit ?? "?").slice(0, 9)}\`; mediator ${result.lab.mediator ? `${result.lab.mediator.source?.version ?? "?"} at \`${String(result.lab.mediator.source?.commit ?? "?").slice(0, 9)}\`, configuration \`${result.lab.mediator.mode}\`` : "not running"}.`,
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

/** The lab as its own status commands report it, with every host checked before anything is called. */
function readLab(dir, env) {
  const tunnels = tunnelHosts(env);
  const labEnv = { ...env, LAB_DIR: dir };
  let vta;
  try {
    vta = JSON.parse(execFileSync(join(rung, "lab", "vta.sh"), ["status"], { encoding: "utf8", env: labEnv }));
  } catch {
    throw new Refusal(`no lab VTA is running in ${dir}: start one with \`LAB_DIR=${dir} lab/vta.sh up <vta binary> <commit>\``);
  }
  callableUrl(vta.baseUrl, "the lab VTA's address", { tunnels });
  addressableDid(vta.vtaDid, "the lab VTA's DID");
  let seedFile;
  try {
    seedFile = realpathSync(vta.adminSeedFile);
  } catch {
    throw new Refusal(`the lab VTA's status names an administrator seed that is not there: ${vta.adminSeedFile}`);
  }
  if (!inside(dir, seedFile)) throw new Refusal(`the lab VTA's status names an administrator seed outside the lab directory: ${seedFile}`);

  let mediator;
  let mediatorNote;
  try {
    mediator = JSON.parse(execFileSync(join(rung, "lab", "mediator.sh"), ["status"], { encoding: "utf8", env: labEnv, stdio: ["ignore", "pipe", "pipe"] }));
  } catch (error) {
    const said = [error?.stderr, error?.stdout].map((text) => String(text ?? "").trim()).filter(Boolean).join(" ").split("\n").pop();
    mediatorNote = `no lab mediator answered \`lab/mediator.sh status\` for ${dir} (in a git worktree it needs MEDIATOR_SRC)${said ? `: ${said}` : ""}`;
  }
  if (mediator) addressableDid(mediator.mediatorDid, "the lab mediator's DID");
  return { dir, vta, seedFile, mediator, mediatorNote, tunnels, labEnv };
}

async function main() {
  if (flag("--help") || flag("-h")) return usage();
  const unknown = args.filter((a) => a.startsWith("-") && !known.has(a));
  if (unknown.length) throw new Refusal(`unknown argument: ${unknown.join(", ")} (see --help)`);
  const dry = flag("--dry-run");
  const only = valueOf("--only")?.split(",");
  const badOnly = (only ?? []).filter((id) => !ROWS.some((row) => row.id === id));
  if (badOnly.length) throw new Refusal(`--only names no such row: ${badOnly.join(", ")} (rows: ${ROWS.map((row) => row.id).join(", ")})`);
  const expirySeconds = Number(valueOf("--expiry-seconds") ?? 30);
  if (!Number.isInteger(expirySeconds) || expirySeconds < 5 || expirySeconds > 600) throw new Refusal("--expiry-seconds takes a whole number from 5 to 600");

  const dir = labDir(process.env);
  console.log(PLAYED_BY);
  console.log("");

  if (dry) {
    // Contacts nothing and writes nothing: the lab's own status files are read from disk, never asked for.
    console.log(`DRY RUN. Lab directory: ${dir}`);
    const file = join(dir, "vta", "status.json");
    if (existsSync(file)) {
      const vta = JSON.parse(readFileSync(file, "utf8"));
      callableUrl(vta.baseUrl, "the lab VTA's address", { tunnels: tunnelHosts(process.env) });
      addressableDid(vta.vtaDid, "the lab VTA's DID");
      console.log(`Would call the lab VTA at ${vta.baseUrl} (${vta.vtaDid}).`);
    } else {
      console.log(`No ${file}: no lab VTA has been started in this directory. A real run would refuse here.`);
    }
    console.log("Would ask `lab/mediator.sh status` for the mediator; without one, the chat and mediator rows are NOT RUN.");
    console.log("");
    for (const row of ROWS) {
      if (only && !only.includes(row.id)) continue;
      console.log(`${row.id}  (${row.plan})`);
      console.log(`    ${row.title}`);
      console.log(`    sends: ${row.sends.join("; ")}`);
    }
    console.log("");
    console.log(`Would write result.json, rows.md and cleanup.json under ${join(dir, "p0-exit", "<run id>")}, then remove what it made (unless --keep).`);
    console.log("Nothing was contacted and nothing was written.");
    return;
  }

  // Imported here, so a dry run and a refusal load nothing that could open a socket.
  const { identityFromSeed, mintIdentity } = await import("../identity.mjs");
  const { call, signIn, trySignIn } = await import("../vta.mjs");
  const { ed25519 } = await import("@noble/curves/ed25519.js");

  const lab = readLab(dir, process.env);
  const at = { baseUrl: lab.vta.baseUrl, vtaDid: lab.vta.vtaDid };
  const admin = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(lab.seedFile, "utf8").trim(), "hex")));
  const vta = {
    signIn: (identity) => signIn({ ...at, identity }),
    trySignIn: (identity) => trySignIn({ ...at, identity }),
    call,
  };

  const cleanupFile = valueOf("--cleanup");
  if (cleanupFile) {
    const manifest = JSON.parse(readFileSync(cleanupFile, "utf8"));
    if (manifest.vta?.vtaDid !== at.vtaDid) throw new Refusal(`${cleanupFile} is for the VTA ${manifest.vta?.vtaDid}, and the lab in ${dir} is ${at.vtaDid}. Nothing was removed.`);
    const done = await cleanUp(vta, admin, manifest);
    writeFileSync(cleanupFile, `${JSON.stringify({ ...manifest, cleaned: done }, null, 2)}\n`);
    console.log(`cleanup: ${compact(done)}`);
    return;
  }

  const runId = `${stamp()}-${uniq().slice(0, 6)}`;
  const out = resolve(valueOf("--out") ?? join(dir, "p0-exit", runId));
  mkdirSync(out, { recursive: true });
  const manifest = { tool: "p0-exit", runId, vta: at, labDir: dir, contexts: [], subjects: [], devices: [], mediatorAccounts: [], note: "Written before each thing is made. `node p0-exit/run.mjs --cleanup <this file>` removes the contexts and the entries; a device goes with its entry; a mediator account stays until the lab mediator is stopped (its Redis saves nothing)." };
  const plural = { context: "contexts", subject: "subjects", device: "devices", mediatorAccount: "mediatorAccounts" };
  const saveManifest = () => writeFileSync(join(out, "cleanup.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  saveManifest();

  let chat;
  let mediatorCases;
  if (lab.mediator) {
    const { attach, grantSelfForwarding, mediatorOf, postInbound } = await import("../mediator.mjs");
    const { forwardVia, plainMessage, sealFor } = await import("../envelope.mjs");
    const { readProblemReport } = await import("../refusal.mjs");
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
            const deadline = Date.now() + ms;
            for (;;) {
              const left = deadline - Date.now();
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
    mediatorCases = async () => {
      const mode = lab.mediator.mode;
      const started = Date.now();
      const ran = spawnSync(process.execPath, [join(rung, "run.mjs"), "--quiet"], { cwd: rung, env: lab.labEnv, encoding: "utf8" });
      const reportFile = join(rung, "out", `report-${mode}.json`);
      const recordedFile = join(rung, "fixtures", `recorded-${mode}.json`);
      if (!existsSync(reportFile)) return { error: `run.mjs wrote no report (exit ${ran.status}): ${String(ran.stderr).trim().split("\n").pop()}` };
      const report = JSON.parse(readFileSync(reportFile, "utf8"));
      // The report of THIS run, never one an earlier run left.
      if (Date.parse(report.ranAt) < started) return { error: `run.mjs left no new report (exit ${ran.status}): ${String(ran.stderr || ran.stdout).trim().split("\n").pop()}` };
      const recorded = existsSync(recordedFile) ? JSON.parse(readFileSync(recordedFile, "utf8")).cases : {};
      return { mode, cases: report.cases, recorded, source: { ...report.source, binarySha256: report.binarySha256 } };
    };
  } else {
    console.log(`note: ${lab.mediatorNote}`);
    console.log("");
  }

  const linkProof = (next) => {
    const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${b64({ alg: "EdDSA", typ: "JWT", kid: next.authVm })}.${b64({ iss: next.did, aud: at.vtaDid, exp: Math.floor(Date.now() / 1000) + 300, vp: { type: ["VerifiablePresentation", "AclSwapRequest"], holder: next.did } })}`;
    return `${input}.${Buffer.from(ed25519.sign(new TextEncoder().encode(input), next.edSecret)).toString("base64url")}`;
  };

  const ranAt = new Date().toISOString();
  console.log(`run ${runId}  lab ${dir}`);
  console.log(`VTA ${at.baseUrl}  ${lab.vta.source?.version ?? "?"} at ${String(lab.vta.source?.commit ?? "?").slice(0, 9)}`);
  console.log(lab.mediator ? `mediator ${lab.mediator.restEndpoint}  configuration '${lab.mediator.mode}'` : "mediator: not running");
  console.log("");

  const rows = await runRows({
    vta,
    admin,
    mint: mintIdentity,
    linkProof,
    chat,
    mediatorCases,
    created(kind, value) {
      manifest[plural[kind]].push(value);
      saveManifest();
    },
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    uniq,
    runId,
    expirySeconds,
    only,
    say: printRow,
  });

  const { summary, exit } = summarize(rows);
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
    },
    node: process.version,
    ...(only ? { only } : {}),
    rows,
    summary,
    exit,
    notCovered: NOT_COVERED,
  };

  if (flag("--keep")) {
    console.log(`\nkept: what the run made is listed in ${join(out, "cleanup.json")}`);
  } else {
    manifest.cleaned = await cleanUp(vta, admin, manifest);
    saveManifest();
    result.cleanup = manifest.cleaned;
    console.log(`\ncleanup: ${compact(manifest.cleaned)}`);
  }
  writeFileSync(join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(join(out, "rows.md"), rowsMarkdown(result));

  console.log(`\n${exit}: ${summary.pass} passed, ${summary.fail} failed, ${summary.notRun} not run, ${summary.notCounted} not counted, ${summary.measured} recorded and not judged, of ${ROWS.length} rows.`);
  console.log(`result: ${join(out, "result.json")}`);
  console.log(`rows:   ${join(out, "rows.md")}`);
  // Sockets a failed row left open would keep the process alive.
  setTimeout(() => process.exit(exit === PASS ? 0 : exit === FAIL ? 1 : 3), 200);
}

/** Remove what a run made: each entry still listed, then each memory. Reports what went and what is left. */
async function cleanUp(vta, admin, manifest) {
  const A = await vta.signIn(admin);
  const done = { entriesRemoved: 0, entriesAlreadyGone: 0, contextsRemoved: 0, left: [] };
  const listed = new Set(((await vta.call(A, "acl/list/0.4", {})).payload?.entries ?? []).map((entry) => entry.subject));
  for (const subject of manifest.subjects ?? []) {
    if (!listed.has(subject)) {
      done.entriesAlreadyGone += 1;
      continue;
    }
    const answer = await vta.call(A, "acl/revoke/0.3", { subject, revocation: { kind: "entry" } });
    if (answer.ok) done.entriesRemoved += 1;
    else done.left.push({ subject, why: code(answer) });
  }
  for (const id of manifest.contexts ?? []) {
    const answer = await vta.call(A, "vta/contexts/delete/1.2", { id, force: true });
    if (answer.ok) done.contextsRemoved += 1;
    else if (!/notFound/i.test(`${answer.code} ${answer.message}`)) done.left.push({ context: id, why: code(answer) });
  }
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
