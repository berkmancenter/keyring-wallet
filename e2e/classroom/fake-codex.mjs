#!/usr/bin/env node
/**
 * The classroom leg's stand-in for `codex`: the Tutor agent's model after CH7 switches it, for a gate run that must not
 * bill a model account or depend on one. The plugin (vta-agent-memory v0.8.4-fork.14) runs it for a private chat turn of
 * `daemon --provider codex` (src/provider.rs `PROVIDERS`, row "codex", and `argv_with_memory` with
 * `StrictMcp::Inline`):
 *
 *   codex exec --skip-git-repo-check --ignore-user-config -s read-only
 *         -c mcp_servers.vta-memory.command="<plugin>"
 *         -c mcp_servers.vta-memory.args=["memory-bridge","--config","<config>"]
 *         -c mcp_servers.vta-memory.env={VTA_AGENT_MEMORY_ROLE="daemon-turn"}
 *         -c mcp_servers.vta-memory.default_tools_approval_mode="approve"
 *         [-m <model>] -
 *
 * The `-c` values are TOML (src/turn_memory.rs `inline_overrides`). The trailing `-` says the prompt is on stdin (the
 * same prompt a claude turn gets, daemon.rs `turn_prompt`), and stdout is the reply. This reads the memory server from
 * those `-c` options alone, starts it over stdio, and runs the same chat turn as the stand-in claude (fake-claude.mjs
 * `chatTurn`): the same tools with the same arguments. Its answers say "(codex)", so the phone shows which model
 * answered.
 *
 * What it did is appended to $HOME/classroom-fake-codex.log (the Tutor's plugin home), each line marked [fake-codex],
 * with a first line per turn saying the provider and the isolation flags it was given. No network, no model.
 *
 * @module e2e/classroom/fake-codex
 */
import { appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chatTurn, MEMORY_SERVER, pickServer } from "./fake-claude.mjs";

/** What a codex answer starts with in place of the stand-in claude's "Stand-in Tutor:". */
export const CODEX_TUTOR = "Stand-in Tutor (codex):";
/** A stand-in answer as the stand-in codex gives it. */
export const asCodex = (answer) => String(answer).replace(/^Stand-in Tutor:/, CODEX_TUTOR);

/** Flags of `codex exec` that take a value (as the plugin passes them). */
const VALUE_FLAGS = new Set(["-s", "--sandbox", "-m", "--model", "-c", "--config"]);

/**
 * One TOML value as the plugin writes it: a basic string (a JSON string), an array, an inline table, or a bare word
 * (true, false, a number). Answers `{ value, rest }`, or throws on anything else.
 */
function tomlValue(text) {
  const s = text.trimStart();
  if (s.startsWith('"')) {
    const m = /^"(?:[^"\\]|\\.)*"/.exec(s);
    if (!m) throw new Error(`an unclosed string: ${s.slice(0, 40)}`);
    return { value: JSON.parse(m[0]), rest: s.slice(m[0].length) };
  }
  if (s.startsWith("[") || s.startsWith("{")) {
    const table = s[0] === "{";
    const value = table ? {} : [];
    let rest = s.slice(1).trimStart();
    while (!rest.startsWith(table ? "}" : "]")) {
      if (table) {
        const k = /^("(?:[^"\\]|\\.)*"|[A-Za-z0-9_-]+)\s*=/.exec(rest);
        if (!k) throw new Error(`an inline table key expected: ${rest.slice(0, 40)}`);
        const v = tomlValue(rest.slice(k[0].length));
        value[k[1].startsWith('"') ? JSON.parse(k[1]) : k[1]] = v.value;
        rest = v.rest.trimStart();
      } else {
        const v = tomlValue(rest);
        value.push(v.value);
        rest = v.rest.trimStart();
      }
      if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
      else if (!rest.startsWith(table ? "}" : "]")) throw new Error(`"," or "${table ? "}" : "]"}" expected: ${rest.slice(0, 40)}`);
    }
    return { value, rest: rest.slice(1) };
  }
  const m = /^[^,\]}\s]+/.exec(s);
  if (!m) throw new Error(`a value expected: ${s.slice(0, 40)}`);
  const word = m[0];
  const value = word === "true" ? true : word === "false" ? false : Number.isFinite(Number(word)) ? Number(word) : word;
  return { value, rest: s.slice(word.length) };
}

/** A whole TOML value; throws when anything follows it. */
export function parseToml(text) {
  const { value, rest } = tomlValue(String(text));
  if (rest.trim()) throw new Error(`more after the value: ${rest.trim().slice(0, 40)}`);
  return value;
}

/**
 * What a `codex exec` argv says: whether it is `exec`, the isolation it was given (`--ignore-user-config`, the
 * sandbox), the model, whether the prompt comes on stdin (`-`), and the MCP servers its `-c mcp_servers.<name>.<field>=`
 * options name, as an MCP configuration (`{ mcpServers: { name: { command, args, env, … } } }`). Other `-c` keys are
 * kept in `overrides`.
 */
export function parseCodexArgs(argv) {
  const out = { exec: false, ignoreUserConfig: false, skipGitRepoCheck: false, sandbox: null, model: null, stdinPrompt: false, prompt: null, overrides: {}, mcpServers: {} };
  const take = (flag, value) => {
    if (flag === "-s" || flag === "--sandbox") out.sandbox = value ?? null;
    else if (flag === "-m" || flag === "--model") out.model = value ?? null;
    else if (flag === "-c" || flag === "--config") {
      const at = String(value ?? "").indexOf("=");
      if (at <= 0) throw new Error(`a -c option without key=value: ${value}`);
      const key = value.slice(0, at).trim();
      const parsed = parseToml(value.slice(at + 1));
      out.overrides[key] = parsed;
      const m = /^mcp_servers\.("(?:[^"\\]|\\.)*"|[A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)$/.exec(key);
      if (m) {
        const name = m[1].startsWith('"') ? JSON.parse(m[1]) : m[1];
        out.mcpServers[name] = { ...out.mcpServers[name], [m[2]]: parsed };
      }
    }
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    if (eq > 0) take(a.slice(0, eq), a.slice(eq + 1));
    else if (VALUE_FLAGS.has(a)) take(a, argv[++i]);
    else if (a === "exec" && !out.exec && out.prompt === null) out.exec = true;
    else if (a === "--ignore-user-config") out.ignoreUserConfig = true;
    else if (a === "--skip-git-repo-check") out.skipGitRepoCheck = true;
    else if (a === "-") out.stdinPrompt = true;
    else if (!a.startsWith("-") && out.prompt === null) out.prompt = a;
  }
  return out;
}

/** The first log line of a turn: the provider, and the isolation the plugin gave it. The driver reads it. */
export const argvLine = (a) =>
  `provider codex · exec ${a.exec ? "yes" : "no"} · --ignore-user-config ${a.ignoreUserConfig ? "yes" : "no"} · sandbox ${a.sandbox ?? "none"} · prompt ${a.stdinPrompt ? "stdin" : a.prompt === null ? "none" : "argv"} · mcp servers in line: ${Object.keys(a.mcpServers).join(",") || "none"}`;

/**
 * One turn: the argv read, the memory server from its `-c` options, the chat turn. `readStdin` is read when the argv
 * says `-`. Throws when it is not `codex exec` or names no memory server.
 */
export async function runCodexTurn({ argv, env = process.env, say = () => undefined, readStdin = async () => "", spawn, timeoutMs = 60000 }) {
  const args = parseCodexArgs(argv);
  say(argvLine(args));
  if (!args.exec) throw new Error("not `codex exec`: this is not one of the plugin's turns");
  const server = pickServer({ mcpServers: args.mcpServers }, MEMORY_SERVER);
  const prompt = args.stdinPrompt ? await readStdin() : (args.prompt ?? "");
  const r = await chatTurn({ server, env, spawn, timeoutMs, say, client: "classroom-fake-codex" }, prompt);
  return { ...r, answer: r.answer ? asCodex(r.answer) : "" };
}

const readAllStdin = () =>
  new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => (text += d));
    process.stdin.on("end", () => resolve(text));
    process.stdin.on("error", () => resolve(text));
  });

async function main() {
  const logFile = process.env.HOME ? path.join(process.env.HOME, "classroom-fake-codex.log") : null;
  // A daemon turn's stdout IS the reply sent to the phone: what it did goes to stderr and the log.
  const say = (line) => {
    const l = `[fake-codex] ${new Date().toISOString()} ${line}`;
    process.stderr.write(`${l}\n`);
    if (logFile) {
      try {
        appendFileSync(logFile, `${l}\n`);
      } catch {
        /* the log is evidence only */
      }
    }
  };
  try {
    const r = await runCodexTurn({ argv: process.argv.slice(2), say, readStdin: readAllStdin });
    if (r.answer) {
      say(`answer: ${r.answer}`);
      process.stdout.write(`${r.answer}\n`);
    }
    process.exit(0);
  } catch (err) {
    say(`turn failed: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
