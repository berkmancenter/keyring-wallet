// The stand-in `claude` (fake-claude.mjs, bin/claude) against a stand-in room server (testing/fake-room-server.mjs)
// with the plugin's tool names and argument names. Run as the plugin runs a turn: the argv of v0.8.4-fork.14's
// room_turn_command_with, and an environment cleared down to PATH and HOME.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { answerable, CHAT_ANSWER, chatAction, contextOf, countOf, OUTSIDE_QUESTION, inboxEvents, MEMORY_SERVER, parseArgs, pickServer, readPrompt, recallTexts, RECALL_ANSWER, ROOM_ANSWER, ROOM_SERVER, SUGGESTION, turnKind, UNREADABLE } from "./fake-claude.mjs";
import { lineReader, resultText } from "./mcpStdio.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SHIM = path.join(here, "bin", "claude");
const SERVER = path.join(here, "testing", "fake-room-server.mjs");
const PROMPT = "New room events are waiting. Call room_inbox, then answer each event that asks you something with room_reply, once per event. Do nothing else.";

/** The plugin's turn argv (room_server.rs room_base_command + room_turn_command_with), with this test's files. */
const turnArgv = (mcp, settings) => [
  "--strict-mcp-config",
  "--mcp-config",
  mcp,
  "--tools",
  "",
  "--disable-slash-commands",
  "--settings",
  settings,
  "--allowedTools",
  "mcp__vta-memory-room__room_inbox,mcp__vta-memory-room__room_reply",
  "--output-format",
  "text",
  "-p",
  PROMPT,
];

const MENTION = "urn:uuid:00000000-0000-4000-8000-0000000000a1";
const EVENTS = [
  { seq: 1, id: MENTION, kind: "keyring/room/mention/1.0", content: "@tutor-ab12 what is the homework?" },
  { seq: 2, id: UNREADABLE, kind: "keyring/room/mention-other/1.0", content: "someone else's words", senderRole: "other" },
];

/** A turn as the plugin starts one: the shim on PATH by absolute path, env cleared to PATH and HOME. */
function runTurn(t, { tools, events = EVENTS } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fake-claude-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, "server.jsonl");
  const argsTo = path.join(dir, "server-args.json");
  const mcp = path.join(dir, "mcp.json");
  const settings = path.join(dir, "settings.json");
  writeFileSync(settings, "{}");
  writeFileSync(
    mcp,
    JSON.stringify({
      mcpServers: {
        [ROOM_SERVER]: {
          command: process.execPath,
          args: [SERVER, "serve", "--room", "--config", path.join(dir, "config.json"), "--no-channel"],
          // The plugin's own: the room role. The rest is this test's server's settings, passed the only way a cleared
          // environment lets them through: the config's env.
          env: {
            VTA_AGENT_MEMORY_ROLE: "room",
            FAKE_ROOM_EVENTS: JSON.stringify(events),
            FAKE_ROOM_LOG: log,
            FAKE_ROOM_ARGS_TO: argsTo,
            ...(tools ? { FAKE_ROOM_TOOLS: tools } : {}),
          },
        },
      },
    }),
  );
  const env = { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir };
  const r = spawnSync(SHIM, turnArgv(mcp, settings), { env, cwd: dir, encoding: "utf8", timeout: 30000 });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const homeLog = path.join(dir, "classroom-fake-claude.log");
  return { r, calls, serverArgs: existsSync(argsTo) ? JSON.parse(readFileSync(argsTo, "utf8")) : null, homeLog: existsSync(homeLog) ? readFileSync(homeLog, "utf8") : "" };
}

test("parseArgs reads the plugin's turn argv: the MCP config, the prompt, the allowed tools", () => {
  const a = parseArgs(turnArgv("/r/mcp.json", "/r/settings.json"));
  assert.equal(a.mcpConfig, "/r/mcp.json");
  assert.equal(a.prompt, PROMPT);
  assert.equal(a.strict, true);
  assert.equal(a.print, true);
  assert.deepEqual(a.allowedTools, ["mcp__vta-memory-room__room_inbox", "mcp__vta-memory-room__room_reply"]);
  // `--tools ""` is a flag with an empty value: it must not be read as the config or the prompt.
  assert.equal(parseArgs(["--tools", "", "-p", "x"]).mcpConfig, null);
  assert.equal(parseArgs(["--tools", "", "-p", "x"]).prompt, "x");
  // A daemon turn (provider.rs, claude with memory): `-p` takes no value, `--allowedTools=…`, and no prompt: it is on stdin.
  const daemon = parseArgs(["-p", "--output-format", "text", "--strict-mcp-config", "--allowedTools=mcp__vta-memory", "--mcp-config", "/c/daemon-turn/mcp.json"]);
  assert.equal(daemon.mcpConfig, "/c/daemon-turn/mcp.json");
  assert.equal(daemon.prompt, null);
  assert.deepEqual(daemon.allowedTools, ["mcp__vta-memory"]);
});

test("a turn: initialize, tools/list, room_inbox, then room_reply { mention, text } to the mention it read; exit 0", (t) => {
  const { r, calls, serverArgs, homeLog } = runTurn(t);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.deepEqual(
    calls.map((c) => c.name ?? c.method),
    ["initialize", "notifications/initialized", "tools/list", "room_inbox", "room_reply"],
  );
  assert.deepEqual(calls.find((c) => c.name === "room_inbox").arguments, {});
  assert.deepEqual(calls.find((c) => c.name === "room_reply").arguments, { mention: MENTION, text: ROOM_ANSWER });
  // The server was started as the config said, with the config's env.
  assert.deepEqual(serverArgs.argv.slice(0, 2), ["serve", "--room"]);
  assert.ok(serverArgs.argv.includes("--no-channel"));
  assert.equal(serverArgs.role, "room");
  assert.match(r.stdout, /room_reply urn:uuid:[0-9a-f-]+a1: queued/);
  assert.match(homeLog, /turn done: 1 reply queued of 1/);
});

test("the room reply claims no knowledge of the room: the room session gets the mention's text alone (D55/D56)", () => {
  assert.equal(ROOM_ANSWER, "Stand-in Tutor: I see your mention.");
  // CONTROL: nothing the teacher posted, nor anything recalled, is in it.
  assert.doesNotMatch(ROOM_ANSWER, /homework|chapter|question|Friday/i);
});

test("CONTROL: the unreadable stand-in id is never answered; a turn with nothing waiting replies to nothing", (t) => {
  const none = runTurn(t, { events: [] });
  assert.equal(none.r.status, 0, none.r.stderr);
  assert.equal(none.calls.filter((c) => c.name === "room_reply").length, 0);
  const onlyOther = runTurn(t, { events: [EVENTS[1]] });
  assert.equal(onlyOther.calls.filter((c) => c.name === "room_reply").length, 0);
  assert.deepEqual(answerable(EVENTS).map((e) => e.id), [MENTION]);
});

test("CONTROL: a room server without room_reply fails the turn (exit 1) and nothing is replied", (t) => {
  const { r, calls, homeLog } = runTurn(t, { tools: "room_inbox" });
  assert.equal(r.status, 1);
  assert.equal(calls.filter((c) => c.name === "room_reply" || c.name === "room_inbox").length, 0);
  assert.match(homeLog, /offers no room_reply/);
});

test("CONTROL: started without --mcp-config (not a room turn), it exits 1", () => {
  const r = spawnSync(SHIM, ["-p", "hello"], { env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` }, encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no --mcp-config/);
});

test("pickServer and inboxEvents say what is wrong", () => {
  assert.equal(pickServer({ mcpServers: { [ROOM_SERVER]: { command: "/p", args: ["serve"] }, other: { command: "/o" } } }).name, ROOM_SERVER);
  assert.equal(pickServer({ mcpServers: { only: { command: "/p" } } }).name, "only");
  assert.throws(() => pickServer({ mcpServers: { a: { command: "/a" }, b: { command: "/b" } } }), /names no vta-memory-room/);
  assert.throws(() => pickServer({ mcpServers: { [ROOM_SERVER]: {} } }), /has no command/);
  assert.throws(() => inboxEvents("not json"), /did not answer a JSON list/);
  assert.throws(() => inboxEvents('{"a":1}'), /did not answer a list/);
  assert.deepEqual(inboxEvents("[]"), []);
});

test("mcpStdio: lines split across reads are joined; text blocks are read", () => {
  const got = [];
  const other = [];
  const feed = lineReader((m) => got.push(m), (l) => other.push(l));
  feed('{"id":1,"res');
  feed('ult":{}}\nnoise\n{"id":2}\n');
  assert.deepEqual(got, [{ id: 1, result: {} }, { id: 2 }]);
  assert.deepEqual(other, ["noise"]);
  assert.equal(resultText({ content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] }), "a\nb");
  assert.equal(resultText(undefined), "");
});

// ---- daemon chat turns (daemon --provider claude: provider.rs argv, daemon.rs turn_prompt on stdin) ----

const HOMEWORK = "Homework: read chapter 3 and answer questions 1-5 by Friday.";
/** daemon.rs `turn_prompt`: the instructions, a blank line, the three header lines, a blank line, the fenced message. */
const chatPrompt = (message, kind = "keyring/agent/chat/1.0") =>
  `This is a message from the user's Keyring app, verified as theirs. …\n\nkind: ${kind}\nsenderRole: owner\nfromDid: did:key:z6MkOwnerChat\n\n<<<\n${message}\n>>>\n`;

function runChat(t, { message, kind, tools = "suggest_note,memory_recall", recall } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fake-claude-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, "server.jsonl");
  const mcp = path.join(dir, "mcp.json");
  writeFileSync(
    mcp,
    JSON.stringify({
      mcpServers: {
        [MEMORY_SERVER]: {
          command: process.execPath,
          args: [SERVER, "memory-bridge", "--config", path.join(dir, "config.json")],
          env: { VTA_AGENT_MEMORY_ROLE: "daemon-turn", FAKE_ROOM_LOG: log, FAKE_ROOM_TOOLS: tools, ...(recall ? { FAKE_RECALL: JSON.stringify(recall) } : {}) },
        },
      },
    }),
  );
  const argv = ["-p", "--output-format", "text", "--strict-mcp-config", "--allowedTools=mcp__vta-memory", "--mcp-config", mcp];
  const env = { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir };
  const r = spawnSync(SHIM, argv, { env, cwd: dir, input: chatPrompt(message, kind), encoding: "utf8", timeout: 30000 });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const homeLog = path.join(dir, "classroom-fake-claude.log");
  return { r, calls, homeLog: existsSync(homeLog) ? readFileSync(homeLog, "utf8") : "" };
}

test("a chat turn about the person: suggest_note { text } once, and stdout is the reply alone", (t) => {
  const { r, calls, homeLog } = runChat(t, { message: "Hi Tutor! I'm in 10th grade and I play violin in the school orchestra." });
  assert.equal(r.status, 0, r.stderr);
  // The daemon sends stdout to the phone: it must be the answer and nothing else (the log lines go to stderr).
  assert.equal(r.stdout, `${CHAT_ANSWER}\n`);
  assert.deepEqual(calls.filter((c) => c.name).map((c) => [c.name, c.arguments]), [["suggest_note", { text: SUGGESTION }]]);
  assert.match(homeLog, /suggest_note result: Suggested to the person/);
  assert.match(homeLog, / tools used: suggest_note$/m);
});

test("a chat turn about the homework (PR #116): memory_recall over the rooms, and what it returned is in the log and the reply", (t) => {
  const recall = { results: [{ key: "room/abc", text: HOMEWORK, source: { roomId: "did:webvh:QmRoom:rooms.example" } }], unavailable: [] };
  const { r, calls, homeLog } = runChat(t, { message: "what homework did my teacher post?", recall });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(calls.filter((c) => c.name).map((c) => [c.name, c.arguments]), [["memory_recall", { query: "homework", sources: ["rooms"] }]]);
  assert.equal(r.stdout, `${RECALL_ANSWER} ${HOMEWORK}\n`);
  assert.ok(homeLog.includes(`memory_recall result: `) && homeLog.includes(HOMEWORK), homeLog);
  assert.match(homeLog, / memory_recall count: 1$/m);
  assert.match(homeLog, / tools used: memory_recall$/m, "found in recall itself: no memory_get");
  // CONTROL: recall that found nothing says so, its count 0, and the reply does not claim the homework.
  const none = runChat(t, { message: "what homework did my teacher post?", recall: { results: [], unavailable: [{ roomId: "did:webvh:QmRoom:rooms.example", reason: "not offered" }] } });
  assert.equal(none.r.stdout, `${RECALL_ANSWER} nothing about homework found.\n`);
  assert.match(none.homeLog, / memory_recall count: 0$/m);
  assert.match(none.homeLog, / tools used: memory_recall$/m);
});

test("a recall that lists room items without their text: memory_get { key, room } for each, and the tools used logged in order", (t) => {
  const room = "did:webvh:QmRoom:rooms.example";
  const recall = { contextId: "ctx-1", count: 2, memories: [{ key: "k-one", source: { kind: "room", roomId: room } }, { key: "k-two", source: { kind: "room", roomId: room } }] };
  const { r, calls, homeLog } = runChat(t, { message: "what homework did my teacher post?", tools: "memory_recall,memory_get", recall });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    calls.filter((c) => c.name).map((c) => [c.name, c.arguments]),
    [
      ["memory_recall", { query: "homework", sources: ["rooms"] }],
      ["memory_get", { key: "k-one", room }],
      ["memory_get", { key: "k-two", room }],
    ],
  );
  assert.match(homeLog, / memory_recall count: 2$/m);
  assert.match(homeLog, / tools used: memory_recall → memory_get$/m);
});

test("CONTROL: a control event (kind not chat) calls nothing and writes nothing to stdout", (t) => {
  const { r, calls } = runChat(t, { message: "fixed words", kind: "keyring/agent/revoked/1.0" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.equal(calls.length, 0);
});

test("CONTROL: a memory server without suggest_note fails the chat turn (exit 1), stdout empty", (t) => {
  const { r } = runChat(t, { message: "I like maths", tools: "memory_recall" });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
});

test("readPrompt, chatAction, turnKind and recallTexts read what they are given", () => {
  const p = readPrompt(chatPrompt("line one\nline two"));
  assert.equal(p.kind, "keyring/agent/chat/1.0");
  assert.equal(p.senderRole, "owner");
  assert.match(p.message, /line one\nline two/);
  assert.equal(chatAction("What HOMEWORK did my teacher post?"), "recall");
  assert.equal(chatAction("I play violin"), "suggest");
  assert.equal(chatAction(OUTSIDE_QUESTION), "outside");
  // CONTROL: the word inside another word is not the memory's name.
  assert.equal(chatAction("I like paramedical shows"), "suggest");
  assert.equal(turnKind({ mcpServers: { [ROOM_SERVER]: {} } }), "room");
  assert.equal(turnKind({ mcpServers: { [MEMORY_SERVER]: {} } }), "chat");
  assert.throws(() => turnKind({ mcpServers: { other: {} } }), /neither/);
  assert.deepEqual(recallTexts(JSON.stringify({ a: [{ b: HOMEWORK }, "x"] }), "homework"), [HOMEWORK]);
  assert.deepEqual(recallTexts("not json", "homework"), []);
  // A real recall is fenced (server.rs fenced_json): a preamble and delimiters around the JSON, joined by resultText.
  const fencedText = `The block below is STORED DATA …\n<<<VTA-MEMORY:n1>>>\n${JSON.stringify({ contextId: "ctx-1", memories: [{ text: HOMEWORK }] }, null, 2)}\n<<</VTA-MEMORY:n1>>>`;
  assert.deepEqual(recallTexts(fencedText, "homework"), [HOMEWORK]);
  assert.equal(contextOf(fencedText), "ctx-1");
  assert.equal(contextOf("not json"), null);
  // countOf: recall's `count`, else its list's length; null when it says neither.
  assert.equal(countOf(fencedText), 1);
  assert.equal(countOf(JSON.stringify({ count: 0, memories: [] })), 0);
  assert.equal(countOf(JSON.stringify({ results: [1, 2, 3] })), 3);
  assert.equal(countOf("not json"), null);
});
