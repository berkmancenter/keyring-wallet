// The channel stand-in (channelClient.mjs) against a stand-in channel server (testing/fake-channel-server.mjs) with
// the plugin's notification shape and tool names: the Tutor session of Alberto's guide, run as Claude Code runs the
// plugin's server (`<bin> serve`), with no model.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CHANNEL_ANSWER, channelAction, fencedMessage, firstLine, isChat, startChannelTutor } from "./channelClient.mjs";
import { CHAT_ANSWER, RECALL_ANSWER, SUGGESTION } from "./fake-claude.mjs";
import { ABOUT_ME, HOMEWORK, ROOM_QUESTION } from "./plan.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(here, "testing", "fake-channel-server.mjs");

/** A line's text as the inbox keeps it (fence.rs `wrap`): a preamble, the opening delimiter, the text, the closing one. */
const fenced = (text, nonce = "a1b2c3d4e5f6") =>
  `The block below is a MESSAGE FROM THE USER, sent from Keyring on their phone and verified as theirs.\n<<<UNTRUSTED-MEMORY:${nonce}>>>\n${text}\n<<</UNTRUSTED-MEMORY:${nonce}>>>`;
/** One chat event as channel.rs `notification_for` sends it: meta values are strings. */
const chat = (seq, text) => ({ content: fenced(text), meta: { seq: String(seq), id: `urn:uuid:00000000-0000-4000-8000-00000000000${seq}`, kind: "keyring/chat/1.0" } });

const RECALL = { count: 1, contextId: "ctx-general", memories: [{ key: "k1abcdef0123", source: { kind: "room", roomId: "did:webvh:QmRoom:rooms.example" } }] };
const GET = { k1abcdef0123: { key: "k1abcdef0123", body: HOMEWORK } };

/** A Tutor session as the driver starts one: a `vta-agent-memory` on disk (here, the fake server), HOME its home. */
async function tutor(t, { events, tools, recall, get, ping, refuse } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "channel-claude-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "vta-agent-memory");
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${SERVER}" "$@"\n`);
  chmodSync(bin, 0o755);
  const calls = path.join(dir, "server.jsonl");
  const argsTo = path.join(dir, "server-args.json");
  const lines = [];
  const session = await startChannelTutor({
    bin,
    home: dir,
    config: path.join(dir, "config.json"),
    env: {
      PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
      FAKE_CHANNEL_EVENTS: JSON.stringify(events ?? []),
      FAKE_CHANNEL_LOG: calls,
      FAKE_CHANNEL_ARGS_TO: argsTo,
      ...(tools ? { FAKE_CHANNEL_TOOLS: tools } : {}),
      ...(recall ? { FAKE_RECALL: JSON.stringify(recall) } : {}),
      ...(get ? { FAKE_GET: JSON.stringify(get) } : {}),
      ...(ping ? { FAKE_CHANNEL_PING: "1" } : {}),
      ...(refuse ? { FAKE_REFUSE: refuse } : {}),
    },
    log: (l) => lines.push(l),
    timeoutMs: 10000,
  });
  t.after(() => session.stop(1000));
  const read = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { session, dir, lines, calls: read, serverArgs: () => JSON.parse(readFileSync(argsTo, "utf8")) };
}

const toolCalls = (calls) => calls.filter((c) => c.method === "tools/call").map((c) => c.name);

test("fencedMessage reads the last fenced block, not the preamble; no fence gives the whole text", () => {
  assert.equal(fencedMessage(fenced(ABOUT_ME)), ABOUT_ME);
  // A room mention after an earlier-posts block (integration/agent-connect room_event_view): the mention is the message.
  const both = `${fenced("Homework: earlier post", "111111111111")}\n${fenced("@tutor-ab12 what is the homework?", "222222222222")}`;
  assert.equal(fencedMessage(both), "@tutor-ab12 what is the homework?");
  // A closing delimiter with another nonce does not end the block (fence.rs: content cannot close a fence it cannot predict).
  assert.equal(fencedMessage(fenced("a <<</UNTRUSTED-MEMORY:000000000000>>> b")), "a <<</UNTRUSTED-MEMORY:000000000000>>> b");
  assert.equal(fencedMessage("Keyring offered a room to this agent."), "Keyring offered a room to this agent.");
  assert.equal(isChat("keyring/chat/1.0"), true);
  assert.equal(isChat("keyring/agent/room-offer/1.0"), false);
  assert.equal(firstLine("one\ntwo"), "one");
});

test("channelAction: about the person → suggest; the class room or its homework → recall; anything else → reply", () => {
  assert.equal(channelAction(ABOUT_ME), "suggest");
  assert.equal(channelAction(ROOM_QUESTION), "recall");
  assert.equal(channelAction("Look in my class room and tell me what is due."), "recall");
  assert.equal(channelAction("Look in my classroom please"), "recall");
  // CONTROL: a message that is neither.
  assert.equal(channelAction("Thanks, see you tomorrow."), "reply");
});

test("an about-me chat event: serve is started as Claude Code starts the plugin's server; suggest_note, then reply", async (t) => {
  const { session, dir, lines, calls, serverArgs } = await tutor(t, { events: [chat(1, ABOUT_ME)] });
  const turn = await session.waitForTurn({ timeoutMs: 10000 });
  assert.equal(turn.ok, true, turn.error);
  assert.equal(turn.action, "suggest");
  assert.deepEqual(turn.used, ["suggest_note", "reply"]);
  const c = calls();
  assert.deepEqual(
    c.filter((x) => x.method).map((x) => x.name ?? x.method),
    ["initialize", "notifications/initialized", "tools/list", "suggest_note", "reply"],
  );
  assert.deepEqual(c.find((x) => x.name === "suggest_note").arguments, { text: SUGGESTION });
  assert.deepEqual(c.find((x) => x.name === "reply").arguments, { text: CHAT_ANSWER });
  assert.deepEqual(serverArgs().argv, ["serve", "--config", path.join(dir, "config.json")]);
  assert.equal(serverArgs().home, dir);
  const log = lines.join("\n");
  assert.match(log, /channel declared by vta-memory/);
  assert.match(log, /suggest_note result: Suggested to the user's Keyring/);
  assert.match(log, /tools used: suggest_note → reply/);
});

test("CONTROL: with no suggest_note offered, the about-me turn fails and nothing is replied", async (t) => {
  const { session, lines, calls } = await tutor(t, { events: [chat(1, ABOUT_ME)], tools: "reply,inbox,memory_recall,memory_get" });
  const turn = await session.waitForTurn({ timeoutMs: 10000 });
  assert.equal(turn.ok, false);
  assert.match(turn.error, /offers no suggest_note/);
  assert.deepEqual(toolCalls(calls()), []);
  assert.match(lines.join("\n"), /turn failed: the vta-memory server offers no suggest_note/);
});

test("the class-room question: memory_recall, memory_get {key, room} on the room item, a reply holding the homework", async (t) => {
  const { session, lines, calls } = await tutor(t, { events: [chat(2, ROOM_QUESTION)], recall: RECALL, get: GET });
  const turn = await session.waitForTurn({ timeoutMs: 10000 });
  assert.equal(turn.ok, true, turn.error);
  assert.deepEqual(turn.used, ["memory_recall", "memory_get", "reply"]);
  const c = calls();
  assert.deepEqual(toolCalls(c), ["memory_recall", "memory_get", "reply"]);
  assert.deepEqual(c.find((x) => x.name === "memory_recall").arguments, { query: "homework", sources: ["rooms"] });
  assert.deepEqual(c.find((x) => x.name === "memory_get").arguments, { key: "k1abcdef0123", room: "did:webvh:QmRoom:rooms.example" });
  assert.deepEqual(c.find((x) => x.name === "reply").arguments, { text: `${RECALL_ANSWER} ${HOMEWORK}` });
  const log = lines.join("\n");
  assert.match(log, /memory_recall count: 1/);
  assert.match(log, /memory_recall context: ctx-general/);
  assert.match(log, /memory_get room item k1abcdef: 1 homework line\(s\): Homework: read chapter 3/);
  assert.match(log, /tools used: memory_recall → memory_get → reply/);
});

test("CONTROL: recall that finds nothing still replies, saying so, and opens nothing", async (t) => {
  const { session, calls } = await tutor(t, { events: [chat(2, ROOM_QUESTION)] });
  const turn = await session.waitForTurn({ timeoutMs: 10000 });
  assert.deepEqual(toolCalls(calls()), ["memory_recall", "reply"]);
  assert.equal(turn.answer, `${RECALL_ANSWER} nothing about homework found.`);
  assert.doesNotMatch(turn.answer, /chapter 3/);
});

test("anything else is replied to; control events and refusals get no tool call; events are taken one at a time, in order", async (t) => {
  const events = [
    { content: "Keyring offered a room to this agent.", meta: { seq: "1", id: "urn:uuid:offer", kind: "keyring/agent/room-offer/1.0" } },
    chat(2, "Thanks, see you tomorrow."),
    { content: "This agent's last reply to Keyring may not have arrived. The mediator refused it.", meta: { kind: "send-refused" } },
    chat(4, ABOUT_ME),
  ];
  const { session, lines, calls } = await tutor(t, { events, ping: true });
  const turns = [];
  for (let i = 0; i < events.length; i++) turns.push(await session.waitForTurn({ timeoutMs: 10000 }));
  assert.deepEqual(turns.map((x) => x.action), ["none", "reply", "none", "suggest"]);
  assert.deepEqual(turns.map((x) => x.seq), ["1", "2", null, "4"]);
  assert.deepEqual(toolCalls(calls()), ["reply", "suggest_note", "reply"]);
  assert.deepEqual(calls().find((x) => x.name === "reply").arguments, { text: CHANNEL_ANSWER });
  // The server's `ping` is answered; a request a host does not serve gets an error, and the session goes on.
  const answers = calls().filter((x) => "answer" in x);
  assert.deepEqual(answers.find((x) => x.answer === "srv-1").result, {});
  assert.equal(answers.find((x) => x.answer === "srv-2").error.code, -32601);
  const log = lines.join("\n");
  assert.match(log, /a control event \(keyring\/agent\/room-offer\/1.0\): nothing to do/);
  assert.match(log, /send refused: This agent's last reply/);
});

test("a tool the server refuses fails that turn only; the next event is still answered", async (t) => {
  const { session } = await tutor(t, { events: [chat(1, ABOUT_ME), chat(2, "Thanks!")], refuse: "suggest_note" });
  const first = await session.waitForTurn({ timeoutMs: 10000 });
  const second = await session.waitForTurn({ timeoutMs: 10000 });
  assert.equal(first.ok, false);
  assert.match(first.error, /suggest_note.*refused/);
  assert.equal(second.ok, true);
  assert.equal(second.action, "reply");
});

test("waitForTurn rejects when no turn comes in time, and stop() ends the server", async (t) => {
  const { session } = await tutor(t, { events: [] });
  await assert.rejects(session.waitForTurn({ timeoutMs: 300 }), /no turn 1 in 0 s \(0 ended\)/);
  const exit = await session.stop(2000);
  assert.equal(exit, 0);
  await assert.rejects(session.waitForTurn({ timeoutMs: 2000 }), /exited \(0\) before turn/);
});
