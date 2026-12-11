// The stand-in `codex` (fake-codex.mjs, bin/codex): its argv read as v0.8.4-fork.14 builds it (src/provider.rs and
// src/turn_memory.rs, the argv copied from their own tests), then whole turns against the stand-in memory server
// (testing/fake-room-server.mjs), beside the stand-in claude on the same server, as CH7 compares them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { MEMORY_SERVER, OUTSIDE_ANSWER, OUTSIDE_MEMORY, OUTSIDE_QUESTION, pickServer, RECALL_ANSWER } from "./fake-claude.mjs";
import { argvLine, asCodex, CODEX_TUTOR, parseCodexArgs, parseToml } from "./fake-codex.mjs";
import { codexIsolated, HOMEWORK, ROOM_QUESTION, turnLogOf } from "./plan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CODEX = path.join(here, "bin", "codex");
const CLAUDE = path.join(here, "bin", "claude");
const SERVER = path.join(here, "testing", "fake-room-server.mjs");

/** turn_memory.rs `the_inline_overrides_name_the_same_bridge_as_the_config_file`: the four overrides, as it asserts them. */
const OVERRIDES = [
  "-c",
  'mcp_servers.vta-memory.command="/bin/vam"',
  "-c",
  'mcp_servers.vta-memory.args=["memory-bridge","--config","/c/config.json"]',
  "-c",
  'mcp_servers.vta-memory.env={VTA_AGENT_MEMORY_ROLE="daemon-turn"}',
  "-c",
  'mcp_servers.vta-memory.default_tools_approval_mode="approve"',
];
/** provider.rs `codex_gets_the_memory_server_in_line_and_none_of_the_owners_own_before_the_model`: its `want`. */
const PLUGIN_ARGV = ["exec", "--skip-git-repo-check", "--ignore-user-config", "-s", "read-only", ...OVERRIDES, "-m", "gpt-5", "-"];

test("parseCodexArgs reads provider.rs's codex argv: exec, the isolation, the model, stdin, the memory server in line", () => {
  const a = parseCodexArgs(PLUGIN_ARGV);
  assert.equal(a.exec, true);
  assert.equal(a.skipGitRepoCheck, true);
  assert.equal(a.ignoreUserConfig, true);
  assert.equal(a.sandbox, "read-only");
  assert.equal(a.model, "gpt-5");
  assert.equal(a.stdinPrompt, true);
  assert.equal(a.prompt, null);
  assert.deepEqual(a.mcpServers, {
    [MEMORY_SERVER]: { command: "/bin/vam", args: ["memory-bridge", "--config", "/c/config.json"], env: { VTA_AGENT_MEMORY_ROLE: "daemon-turn" }, default_tools_approval_mode: "approve" },
  });
  assert.deepEqual(pickServer({ mcpServers: a.mcpServers }, MEMORY_SERVER), { name: MEMORY_SERVER, command: "/bin/vam", args: ["memory-bridge", "--config", "/c/config.json"], env: { VTA_AGENT_MEMORY_ROLE: "daemon-turn" } });
  assert.ok(codexIsolated(argvLine(a)), argvLine(a));
  // The model is optional (provider.rs: codex has its own default): without -m the rest reads the same.
  const noModel = parseCodexArgs(PLUGIN_ARGV.filter((x, i, all) => x !== "-m" && all[i - 1] !== "-m"));
  assert.equal(noModel.model, null);
  assert.deepEqual(noModel.mcpServers, a.mcpServers);
});

test("parseToml reads the values inline_overrides writes, escapes included (turn_memory.rs's odd path)", () => {
  // turn_memory.rs: exe "/b\"in/v\\am" is written as the TOML basic string "/b\"in/v\\am".
  assert.equal(parseToml('"/b\\"in/v\\\\am"'), '/b"in/v\\am');
  assert.deepEqual(parseToml('["memory-bridge", "--config", "/c/a b.json"]'), ["memory-bridge", "--config", "/c/a b.json"]);
  assert.deepEqual(parseToml('{VTA_AGENT_MEMORY_ROLE="daemon-turn", "QUOTED KEY"="x"}'), { VTA_AGENT_MEMORY_ROLE: "daemon-turn", "QUOTED KEY": "x" });
  assert.deepEqual(parseToml("[]"), []);
  assert.equal(parseToml("true"), true);
  assert.throws(() => parseToml('"unclosed'), /unclosed/);
  assert.throws(() => parseToml('"a" "b"'), /more after/);
  assert.throws(() => parseCodexArgs(["exec", "-c", "no-equals"]), /without key=value/);
});

test("CONTROL: the codex argv WITHOUT the memory route (provider.rs argv(None)) names no server and is not isolated", () => {
  const a = parseCodexArgs(["exec", "--skip-git-repo-check", "-"]);
  assert.equal(a.exec, true);
  assert.equal(a.ignoreUserConfig, false);
  assert.deepEqual(a.mcpServers, {});
  assert.throws(() => pickServer({ mcpServers: a.mcpServers }, MEMORY_SERVER), /names no vta-memory/);
  assert.equal(codexIsolated(argvLine(a)), false);
  // Each isolation part is needed: dropping any one fails the check.
  for (const drop of [["--ignore-user-config"], ["-s", "read-only"]]) {
    const argv = PLUGIN_ARGV.filter((x) => !drop.includes(x));
    assert.equal(codexIsolated(argvLine(parseCodexArgs(argv))), false, `without ${drop.join(" ")}`);
  }
  const extra = parseCodexArgs([...PLUGIN_ARGV.slice(0, -3), "-c", 'mcp_servers.owners-own.command="/x"', "-"]);
  assert.equal(codexIsolated(argvLine(extra)), false, "a second server in line");
  // The claude argv is not a codex turn.
  assert.equal(parseCodexArgs(["-p", "--output-format", "text", "--strict-mcp-config", "--mcp-config", "/c/daemon-turn/mcp.json"]).exec, false);
});

// ---- whole turns ----

/** daemon.rs `turn_prompt`, as fake-claude.test.mjs writes it. */
const chatPrompt = (message, kind = "keyring/agent/chat/1.0") =>
  `This is a message from the user's Keyring app, verified as theirs. …\n\nkind: ${kind}\nsenderRole: owner\nfromDid: did:key:z6MkOwnerChat\n\n<<<\n${message}\n>>>\n`;

/** A TOML basic string, as inline_overrides writes one (a JSON string). */
const q = (s) => JSON.stringify(s);

/**
 * One home and one stand-in memory server; `turn(model, message)` runs a turn of the stand-in `model` on it, with the
 * argv the plugin builds for that provider (codex: the server in line; claude: the same server in mcp.json).
 */
function lab(t, { memories, recall } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fake-codex-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, "server.jsonl");
  const argsTo = path.join(dir, "server-args.json");
  const args = [SERVER, "memory-bridge", "--config", path.join(dir, "config.json")];
  const env = {
    VTA_AGENT_MEMORY_ROLE: "daemon-turn",
    FAKE_ROOM_LOG: log,
    FAKE_ROOM_ARGS_TO: argsTo,
    FAKE_ROOM_TOOLS: "suggest_note,memory_recall,memory_get",
    FAKE_FENCED: "1",
    FAKE_RECALL: JSON.stringify(recall ?? { contextId: "ctx-tutor-1", memories: [{ key: "room/abc", description: HOMEWORK }] }),
    ...(memories ? { FAKE_MEMORIES: memories } : {}),
  };
  const mcp = path.join(dir, "mcp.json");
  writeFileSync(mcp, JSON.stringify({ mcpServers: { [MEMORY_SERVER]: { command: process.execPath, args, env } } }));
  const codexArgv = [
    "exec",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "-s",
    "read-only",
    "-c",
    `mcp_servers.${MEMORY_SERVER}.command=${q(process.execPath)}`,
    "-c",
    `mcp_servers.${MEMORY_SERVER}.args=[${args.map(q).join(",")}]`,
    "-c",
    `mcp_servers.${MEMORY_SERVER}.env={${Object.entries(env)
      .map(([k, v]) => `${k}=${q(v)}`)
      .join(",")}}`,
    "-c",
    `mcp_servers.${MEMORY_SERVER}.default_tools_approval_mode="approve"`,
    "-",
  ];
  const claudeArgv = ["-p", "--output-format", "text", "--strict-mcp-config", "--allowedTools=mcp__vta-memory", "--mcp-config", mcp];
  const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");
  return {
    dir,
    turn(model, message, argv = model === "codex" ? codexArgv : claudeArgv) {
      const before = read(log).length;
      const r = spawnSync(model === "codex" ? CODEX : CLAUDE, argv, {
        env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir },
        cwd: dir,
        input: chatPrompt(message),
        encoding: "utf8",
        timeout: 30000,
      });
      const calls = read(log).slice(before).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
      return { r, calls, serverArgs: existsSync(argsTo) ? JSON.parse(read(argsTo)) : null };
    },
    log: (model) => read(path.join(dir, `classroom-fake-${model}.log`)),
  };
}

test("a codex turn about the homework: the server from the -c options, memory_recall over the rooms, the reply says codex", (t) => {
  const l = lab(t);
  const { r, calls, serverArgs } = l.turn("codex", ROOM_QUESTION);
  assert.equal(r.status, 0, r.stderr);
  // stdout is the reply alone (the daemon sends it to the phone); the recall was fenced, and still read.
  assert.equal(r.stdout, `${asCodex(RECALL_ANSWER)} ${HOMEWORK}\n`);
  assert.ok(r.stdout.startsWith(CODEX_TUTOR));
  assert.deepEqual(calls.filter((c) => c.name).map((c) => [c.name, c.arguments]), [["memory_recall", { query: "homework", sources: ["rooms"] }]]);
  // The server was started from the in-line config: its args and its env (the turn role).
  assert.deepEqual(serverArgs.argv, ["memory-bridge", "--config", path.join(l.dir, "config.json")]);
  assert.equal(serverArgs.role, "daemon-turn");
  const log = turnLogOf(l.log("codex"));
  assert.equal(log.providers.length, 1);
  assert.ok(codexIsolated(log.providers[0]), log.providers[0]);
  assert.equal(log.context, "ctx-tutor-1");
  assert.match(l.log("codex"), /\[fake-codex\] .* memory_recall result: .*Homework: read chapter 3/);
  assert.equal(l.log("claude"), "", "nothing written to the claude stand-in's log");
});

test("codex and claude on the same memory server: the same bridge, the same memory read (codex-same-memory)", (t) => {
  const l = lab(t);
  assert.equal(l.turn("claude", ROOM_QUESTION).r.status, 0);
  assert.equal(l.turn("codex", ROOM_QUESTION).r.status, 0);
  const c = turnLogOf(l.log("claude"));
  const x = turnLogOf(l.log("codex"));
  assert.ok(c.server && c.server === x.server, `${c.server} vs ${x.server}`);
  assert.ok(c.context && c.context === x.context);
  // CONTROL: another memory (another context) under codex is told apart.
  const other = lab(t, { recall: { contextId: "ctx-someone-else", memories: [{ description: HOMEWORK }] } });
  assert.equal(other.turn("codex", ROOM_QUESTION).r.status, 0);
  assert.notEqual(turnLogOf(other.log("codex")).context, c.context);
});

test("a memory never granted is refused under codex in the same words as under claude (codex-refused-outside-grant)", (t) => {
  const l = lab(t);
  const x = l.turn("codex", OUTSIDE_QUESTION);
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.deepEqual(x.calls.filter((c) => c.name).map((c) => [c.name, c.arguments]), [["memory_get", { key: "user/notes", memory: OUTSIDE_MEMORY }]]);
  assert.ok(x.r.stdout.startsWith(`${asCodex(OUTSIDE_ANSWER)} no memory called \`${OUTSIDE_MEMORY}\``), x.r.stdout);
  const c = l.turn("claude", OUTSIDE_QUESTION);
  assert.ok(c.r.stdout.startsWith(`${OUTSIDE_ANSWER} no memory called`), c.r.stdout);
  const xl = turnLogOf(l.log("codex"));
  const cl = turnLogOf(l.log("claude"));
  assert.ok(xl.refusal && xl.refusal === cl.refusal, `${xl.refusal} vs ${cl.refusal}`);
  assert.equal(xl.notRefused || cl.notRefused, false);
  // CONTROL: had Tutor been granted a memory by that name, it is read, and the log says NOT refused.
  const granted = lab(t, { memories: `General,${OUTSIDE_MEMORY}` });
  const g = granted.turn("codex", OUTSIDE_QUESTION);
  assert.equal(g.r.status, 0, g.r.stderr);
  const gl = turnLogOf(granted.log("codex"));
  assert.equal(gl.refusal, null);
  assert.equal(gl.notRefused, true);
});

test("CONTROL: a codex turn whose argv names no memory server fails (exit 1), stdout empty, nothing called", (t) => {
  const l = lab(t);
  const { r, calls } = l.turn("codex", ROOM_QUESTION, ["exec", "--skip-git-repo-check", "-"]);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.equal(calls.length, 0);
  assert.match(l.log("codex"), /provider codex · exec yes · --ignore-user-config no .* turn failed: the MCP configuration names no vta-memory server/s);
  // And one that is not `codex exec` at all.
  assert.equal(l.turn("codex", ROOM_QUESTION, ["--version"]).r.status, 1);
});
