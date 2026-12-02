/**
 * 7.27's HCP demo script (e2e/lab-agent-connect/lib/hcpScript.mjs) on a phone linked to an HCP VTA and made its
 * Management Client, with the agent's Rust CLI (`vta-agent-memory hcp connect`) run as a terminal would run it. The lab
 * runs it as its `hcp-demo` step (LAB_HCP=1 e2e/lab-agent-connect/run.mjs); it can also be run on its own on a phone
 * already linked (README, "The HCP phase").
 *
 * Environment: HCP_VTA_DID (the VTA), HCP_CLI_BIN (the CLI), HCP_CLI_HOME (a home of its own for the CLI: its key,
 * sessions and events file), PLATFORM (android, the default, or ios), AGENT_NAME, HCP_QUESTION, HCP_SEEDED (an entry the
 * answer must hold), HCP_NEW_MEMORY, E2E_APP_ID (a `.dev` id: never the store app), E2E_KEEP_STATE=1 (the install is
 * the linked one). Android: ANDROID_UDID (an emulator), FINGER (default 1), and DEVICE_PIN with
 * USE_PIN_AT ("x,y") to answer the system's prompt with the device PIN first. iOS: drivers/hcpIos.mjs.
 *
 * Output: `LAB-HCP <json>` on its last line, hcp-result.json and the CLI's hcp-cli.stdout, hcp-cli.stderr and
 * hcp-events.jsonl and hcp-answers.json in the run directory (E2E_RUN_DIR). Exit 0 when every step passed; 1 otherwise.
 */
import "./lib/cli-guard.js";
import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createAndroidHcpDriver } from "./lab-agent-connect/drivers/hcpAndroid.mjs";
import { createIosHcpDriver } from "./lab-agent-connect/drivers/hcpIos.mjs";
import { attendedOnly } from "./lab-agent-connect/lib/fingerprint.mjs";
import { appIdProblems } from "./lab-agent-connect/lib/hcp.mjs";
import { readHcpEvents, readHcpStderr, readHcpStdout } from "./lab-agent-connect/lib/hcpCli.mjs";
import { runHcpScript } from "./lab-agent-connect/lib/hcpScript.mjs";
import { stopAppium } from "./lib/driver.js";

const env = process.env;
const PLATFORM = env.PLATFORM || "android";
const runDir = env.E2E_RUN_DIR || process.cwd();
const home = env.HCP_CLI_HOME;
const eventsFile = home ? join(home, ".config", "vta-agent-memory", "hcp-events.jsonl") : "";
// What the CLI saw of "Answers on" (the directive Keyring sets, delivered with a query): no token, no directive text.
const answersFile = home ? join(home, ".config", "vta-agent-memory", "hcp-answers.json") : "";
/** hcp-answers.json, parsed; null when absent or unreadable. */
function readAnswersOn() {
  try {
    return answersFile && existsSync(answersFile) ? JSON.parse(readFileSync(answersFile, "utf8")) : null;
  } catch {
    return null;
  }
}
const outFile = join(runDir, "hcp-cli.stdout");
const errFile = join(runDir, "hcp-cli.stderr");
const log = (l) => console.log(`[hcp] ${new Date().toISOString().slice(11, 19)}Z ${l}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The CLI, started on demand, its output kept in the run directory; `until` reads its view of it. */
function cliHandle() {
  let p = null;
  let out = "";
  let err = "";
  let exit = null;
  const view = () => ({
    stderr: readHcpStderr(err),
    stdout: readHcpStdout(out),
    events: existsSync(eventsFile) ? readHcpEvents(readFileSync(eventsFile, "utf8")) : [],
    answersOn: readAnswersOn(),
    exit,
  });
  return {
    get proc() {
      return p;
    },
    async start() {
      mkdirSync(join(home, ".config", "vta-agent-memory"), { recursive: true });
      const cenv = {
        ...env,
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        VTI_SECURE_STORE: "file",
        VTA_AGENT_MEMORY_CONFIG: join(home, ".config", "vta-agent-memory", "config.json"),
        RUST_LOG: env.RUST_LOG || "info",
      };
      log(`$ ${env.HCP_CLI_BIN} hcp connect --vta-did ${env.HCP_VTA_DID} --no-qr`);
      p = spawn(env.HCP_CLI_BIN, ["hcp", "connect", "--vta-did", env.HCP_VTA_DID, "--no-qr"], { env: cenv, stdio: ["pipe", "pipe", "pipe"] });
      const o = createWriteStream(outFile);
      const e = createWriteStream(errFile);
      p.stdout.on("data", (c) => ((out += c), o.write(c)));
      p.stderr.on("data", (c) => ((err += c), e.write(c)));
      p.stdin.on("error", () => undefined);
      p.on("exit", (code, sig) => {
        exit = code ?? (sig ? 128 : 1);
        log(`the CLI exited ${code ?? sig}`);
      });
    },
    async until(test, ms, what) {
      for (const end = Date.now() + ms; ; await sleep(250)) {
        const v = view();
        if (test(v)) return v;
        if (Date.now() >= end) throw new Error(ms ? `the CLI showed no ${what} in ${Math.round(ms / 1000)} s` : "not yet");
        if (exit !== null && !test(view())) throw new Error(`the CLI exited ${exit} before ${what}`);
      }
    },
    async ask(question) {
      log(`> ${question}`);
      p.stdin.write(`${question}\n`);
    },
    async files() {
      return {
        "hcp-cli.stdout": out,
        "hcp-cli.stderr": err,
        "hcp-events.jsonl": existsSync(eventsFile) ? readFileSync(eventsFile, "utf8") : "",
        "hcp-answers.json": existsSync(answersFile) ? readFileSync(answersFile, "utf8") : "",
      };
    },
    async stop() {
      if (!p || exit !== null) return;
      p.stdin.end();
      for (let i = 0; i < 20 && exit === null; i++) await sleep(250);
      if (exit === null) p.kill("SIGTERM");
    },
  };
}

const cli = cliHandle();
let driver;
let record = { passed: false, platform: PLATFORM, results: [], why: null };
try {
  for (const k of ["HCP_VTA_DID", "HCP_CLI_BIN", "HCP_CLI_HOME", "AGENT_NAME", "HCP_QUESTION", "HCP_SEEDED", "HCP_NEW_MEMORY"])
    if (!env[k]) throw new Error(`${k} is required`);
  const app = appIdProblems(env.E2E_APP_ID);
  if (app.length) throw new Error(`E2E_APP_ID: ${app.join("; ")}`);
  if (env.E2E_KEEP_STATE !== "1") throw new Error("E2E_KEEP_STATE=1 is required: the install is the linked one, never reset here");
  if (PLATFORM === "android") {
    const attended = attendedOnly(env.ANDROID_UDID);
    if (attended) throw new Error(attended);
    driver = createAndroidHcpDriver({
      serial: env.ANDROID_UDID,
      finger: env.FINGER || "1",
      pin: env.DEVICE_PIN || "",
      usePinAt: env.USE_PIN_AT ? env.USE_PIN_AT.split(",").map(Number) : null,
    });
  } else if (PLATFORM === "ios") driver = createIosHcpDriver({ udid: env.IOS_UDID });
  else throw new Error(`PLATFORM=${PLATFORM}: android or ios`);
  mkdirSync(runDir, { recursive: true });
  const settings = { agentName: env.AGENT_NAME, question: env.HCP_QUESTION, seeded: env.HCP_SEEDED, newMemory: env.HCP_NEW_MEMORY };
  const r = await runHcpScript({ driver, cli, settings, log });
  record = { ...record, passed: r.passed, results: r.results, grantId: r.state.grantId ?? null, agentDid: r.state.agentDid ?? null };
} catch (err) {
  record.why = String(err?.message ?? err).split("\n")[0];
  log(`stopped: ${record.why}`);
} finally {
  await cli.stop();
  await driver?.close().catch(() => undefined);
  stopAppium();
  if (eventsFile && existsSync(eventsFile)) copyFileSync(eventsFile, join(runDir, "hcp-events.jsonl"));
  if (answersFile && existsSync(answersFile)) copyFileSync(answersFile, join(runDir, "hcp-answers.json"));
  writeFileSync(join(runDir, "hcp-result.json"), `${JSON.stringify(record, null, 2)}\n`);
  for (const r of record.results) log(`${r.id}: ${r.outcome}`);
  const line = { passed: record.passed, why: record.why, grantId: record.grantId ?? null, results: record.results.map(({ id, outcome }) => ({ id, outcome })) };
  console.log(`LAB-HCP ${JSON.stringify(line)}`);
}
process.exit(record.passed ? 0 : 1);
