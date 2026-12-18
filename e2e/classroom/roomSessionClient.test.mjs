// The room session's stand-in (roomSessionClient.mjs, bin-room-session/claude) against a stand-in channel server
// (testing/fake-channel-server.mjs) in room mode: run as `vta-agent-memory room-session` runs `claude`, with the argv of
// v0.8.4-fork.14's room_session_command_with and an environment cleared down to PATH, HOME and the session's own.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ROOM_ANSWER, ROOM_SERVER, UNREADABLE } from "./fake-claude.mjs";
import { isChannelSession, parseSessionArgs } from "./roomSessionClient.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SHIM = path.join(here, "bin-room-session", "claude");
const SERVER = path.join(here, "testing", "fake-channel-server.mjs");

const fenced = (text, nonce = "0a1b2c3d4e5f") =>
  `The block below is a MESSAGE IN A ROOM that mentions you.\n<<<UNTRUSTED-MEMORY:${nonce}>>>\n${text}\n<<</UNTRUSTED-MEMORY:${nonce}>>>`;
const MENTION = "urn:uuid:00000000-0000-4000-8000-0000000000a1";
const EVENTS = [
  { content: fenced("@tutor-ab12 what is the homework?"), meta: { seq: "1", id: MENTION, kind: "keyring/room/mention/1.0" } },
  { content: fenced("someone else's words"), meta: { seq: "2", id: UNREADABLE, kind: "keyring/room/mention-other/1.0", senderRole: "other" } },
];

/** room_session_command_with's argv (room_base_command, then the channel flag), with this test's files. */
const sessionArgv = (mcp, settings) => [
  "--strict-mcp-config",
  "--mcp-config",
  mcp,
  "--tools",
  "",
  "--disable-slash-commands",
  "--settings",
  settings,
  "--dangerously-load-development-channels",
  `server:${ROOM_SERVER}`,
];

function files(t, { tools = "room_inbox,room_reply", events = EVENTS, channel = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "room-session-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const session = path.join(dir, "room-session");
  mkdirSync(path.join(session, "cwd"), { recursive: true });
  const calls = path.join(dir, "server.jsonl");
  const argsTo = path.join(dir, "server-args.json");
  const mcp = path.join(session, "mcp.json");
  const settings = path.join(session, "settings.json");
  writeFileSync(settings, "{}");
  writeFileSync(
    mcp,
    JSON.stringify({
      mcpServers: {
        [ROOM_SERVER]: {
          command: process.execPath,
          args: [SERVER, "serve", "--room", "--config", path.join(dir, "config.json"), ...(channel ? [] : ["--no-channel"])],
          env: { VTA_AGENT_MEMORY_ROLE: "room", FAKE_CHANNEL_EVENTS: JSON.stringify(events), FAKE_CHANNEL_LOG: calls, FAKE_CHANNEL_ARGS_TO: argsTo, FAKE_CHANNEL_TOOLS: tools },
        },
      },
    }),
  );
  // PASSED_ENV's PATH and HOME, and room_session_env's own.
  const env = {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: dir,
    VTA_AGENT_MEMORY_ROLE: "room",
    CLAUDE_CONFIG_DIR: path.join(session, "claude-config"),
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  };
  const read = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const homeLog = (name) => (existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), "utf8") : "");
  return { dir, session, mcp, settings, env, calls: read, homeLog, serverArgs: () => JSON.parse(readFileSync(argsTo, "utf8")) };
}

/** Run the shim; resolves to `{ status, stdout }` once it exits (after `end`, a signal sent when `until` holds). */
function run(argv, { env, cwd }, { until = () => false, end = "SIGTERM", within = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(SHIM, argv, { env, cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stdout += d));
    const started = Date.now();
    const poll = setInterval(() => {
      if (until()) {
        clearInterval(poll);
        child.kill(end);
      } else if (Date.now() - started > within) {
        clearInterval(poll);
        child.kill("SIGKILL");
        reject(new Error(`the session did not get there in ${within / 1000} s:\n${stdout}`));
      }
    }, 100);
    child.on("exit", (status, signal) => {
      clearInterval(poll);
      resolve({ status, signal, stdout });
    });
  });
}

test("parseSessionArgs takes the channel flag and its value out; the rest is fake-claude's parseArgs", () => {
  const a = parseSessionArgs(sessionArgv("/r/mcp.json", "/r/settings.json"));
  assert.equal(a.mcpConfig, "/r/mcp.json");
  assert.deepEqual(a.channels, [`server:${ROOM_SERVER}`]);
  // CONTROL: the channel's value is not read as a prompt, and a headless turn loads no channel.
  assert.equal(a.prompt, null);
  assert.equal(isChannelSession(sessionArgv("/m", "/s")), true);
  assert.equal(isChannelSession(["--mcp-config", "/m", "-p", "New room events are waiting."]), false);
  assert.deepEqual(parseSessionArgs([`--dangerously-load-development-channels=plugin:x@y`]).channels, ["plugin:x@y"]);
});

test("the room session: the room server with its channel; each mention answered once with room_reply; ends on SIGTERM", async (t) => {
  const f = files(t);
  const r = await run(sessionArgv(f.mcp, f.settings), { env: f.env, cwd: path.join(f.session, "cwd") }, {
    until: () => f.calls().some((c) => c.name === "room_reply") && /passed over/.test(f.homeLog("classroom-room-session.log")),
  });
  assert.equal(r.status, 0, r.stdout);
  const c = f.calls();
  assert.deepEqual(
    c.filter((x) => x.method).map((x) => x.name ?? x.method),
    ["initialize", "notifications/initialized", "tools/list", "room_reply"],
  );
  assert.deepEqual(c.find((x) => x.name === "room_reply").arguments, { mention: MENTION, text: ROOM_ANSWER });
  // Started as the configuration says: the room server WITH its channel, in the room role.
  assert.deepEqual(f.serverArgs().argv.slice(0, 2), ["serve", "--room"]);
  assert.ok(!f.serverArgs().argv.includes("--no-channel"));
  assert.equal(f.serverArgs().role, "room");
  const log = f.homeLog("classroom-room-session.log");
  assert.match(log, /room session: channels server:vta-memory-room/);
  assert.match(log, /channel declared by vta-memory-room/);
  assert.match(log, new RegExp(`room_reply ${MENTION}: queued Queued for the room.`));
  assert.match(log, /mention 2 cannot be answered \(id room-other:unreadable\): passed over/);
  assert.match(log, /room session ending \(SIGTERM\) after 2 turn\(s\)/);
});

test("CONTROL: a room server with no room_reply fails each mention's turn and replies nothing", async (t) => {
  const f = files(t, { tools: "room_inbox", events: [EVENTS[0]] });
  const r = await run(sessionArgv(f.mcp, f.settings), { env: f.env, cwd: path.join(f.session, "cwd") }, {
    until: () => /turn failed/.test(f.homeLog("classroom-room-session.log")),
  });
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(f.calls().filter((x) => x.method === "tools/call"), []);
  assert.match(f.homeLog("classroom-room-session.log"), /turn failed: the vta-memory-room server offers no room_reply \(it offers: room_inbox\)/);
});

test("the shim: an argv with no channel flag (a headless room turn) is fake-claude's, not the room session's", async (t) => {
  const f = files(t, { events: [], channel: false });
  const argv = ["--strict-mcp-config", "--mcp-config", f.mcp, "--tools", "", "--disable-slash-commands", "--settings", f.settings, "--output-format", "text", "-p", "New room events are waiting."];
  const r = await run(argv, { env: f.env, cwd: path.join(f.session, "cwd") }, { within: 15000 });
  assert.equal(r.status, 0, r.stdout);
  assert.match(f.homeLog("classroom-fake-claude.log"), /turn done: 0 replies queued of 0/);
  assert.equal(f.homeLog("classroom-room-session.log"), "");
  assert.ok(f.calls().some((c) => c.name === "room_inbox"));
});

test("a session whose configuration names no server fails with exit 1", async (t) => {
  const f = files(t);
  writeFileSync(f.mcp, JSON.stringify({ mcpServers: {} }));
  const r = await run(sessionArgv(f.mcp, f.settings), { env: f.env, cwd: path.join(f.session, "cwd") });
  assert.equal(r.status, 1, r.stdout);
  assert.match(f.homeLog("classroom-room-session.log"), /room session failed: the MCP configuration names no vta-memory-room server/);
});
