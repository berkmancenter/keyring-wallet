#!/usr/bin/env node
/**
 * A stand-in for the plugin's channel servers in channelClient's and roomSessionClient's tests: MCP over stdio,
 * newline-delimited JSON-RPC, as v0.8.4-fork.14's `serve` (src/server.rs) and `serve --room` (src/room_server.rs) speak
 * it with their channel on. It declares `capabilities.experimental["claude/channel"]` and, once
 * `notifications/initialized` arrives (server.rs `on_initialized`), pushes each event as a
 * `notifications/claude/channel` with `{ content, meta }` (channel.rs `notification_for`).
 *
 *   FAKE_CHANNEL_EVENTS   the events it pushes, as a JSON list of { content, meta } (default: none)
 *   FAKE_CHANNEL_TOOLS    the tool names it offers, comma-separated (default: reply,suggest_note,inbox,memory_recall,memory_get)
 *   FAKE_CHANNEL_LOG      a file each message it receives is appended to, one JSON line: { method, name?, arguments?, id? }
 *   FAKE_CHANNEL_ARGS_TO  a file its argv, role and HOME are written to (JSON)
 *   FAKE_CHANNEL_PING     "1": send the host a `ping` request, and an unknown request, before the first event
 *   FAKE_CHANNEL_NO_CAP   "1": declare no channel capability
 *   FAKE_RECALL           what memory_recall answers, as JSON (default: { "memories": [], "count": 0 })
 *   FAKE_GET              what memory_get answers for each key, as a JSON object of key → JSON (default: {})
 *   FAKE_REFUSE           a tool name whose every call is refused as an RPC error
 */
import { appendFileSync, writeFileSync } from "node:fs";

const env = process.env;
const events = JSON.parse(env.FAKE_CHANNEL_EVENTS || "[]");
const tools = (env.FAKE_CHANNEL_TOOLS ?? "reply,suggest_note,inbox,memory_recall,memory_get").split(",").filter(Boolean);
const record = (entry) => env.FAKE_CHANNEL_LOG && appendFileSync(env.FAKE_CHANNEL_LOG, `${JSON.stringify(entry)}\n`);
if (env.FAKE_CHANNEL_ARGS_TO)
  writeFileSync(env.FAKE_CHANNEL_ARGS_TO, JSON.stringify({ argv: process.argv.slice(2), role: env.VTA_AGENT_MEMORY_ROLE ?? null, home: env.HOME ?? null }));

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const ANSWERS = {
  reply: () => text("Sent to the user's Keyring."),
  suggest_note: () => text("Suggested to the user's Keyring: they decide on their phone."),
  room_reply: () => text("Queued for the room."),
  room_inbox: () => text("[]"),
  inbox: () => text("[]"),
  memory_recall: () => text(JSON.parse(env.FAKE_RECALL || '{"memories":[],"count":0}')),
  memory_get: (a) => {
    const got = JSON.parse(env.FAKE_GET || "{}")[a?.key];
    return got === undefined ? { ...text(`no memory ${a?.key}`), isError: true } : text(got);
  },
};
let pushed = false;

function push() {
  if (pushed) return;
  pushed = true;
  if (env.FAKE_CHANNEL_PING === "1") {
    send({ jsonrpc: "2.0", id: "srv-1", method: "ping" });
    send({ jsonrpc: "2.0", id: "srv-2", method: "sampling/createMessage", params: {} });
  }
  for (const e of events) send({ jsonrpc: "2.0", method: "notifications/claude/channel", params: e });
}

function handle(m) {
  if (m.method === undefined) return record({ answer: m.id, result: m.result ?? null, error: m.error ?? null });
  if (m.id === undefined) {
    record({ method: m.method });
    if (m.method === "notifications/initialized") push();
    return;
  }
  record({ method: m.method, name: m.params?.name, arguments: m.params?.arguments });
  if (m.method === "initialize")
    return send({
      jsonrpc: "2.0",
      id: m.id,
      result: {
        protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {}, ...(env.FAKE_CHANNEL_NO_CAP === "1" ? {} : { experimental: { "claude/channel": {} } }) },
        serverInfo: { name: "fake-channel-server", version: "1" },
      },
    });
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) } });
  if (m.method === "tools/call") {
    const name = m.params?.name;
    if (!tools.includes(name) || name === env.FAKE_REFUSE) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `tool ${name} refused` } });
    return send({ jsonrpc: "2.0", id: m.id, result: (ANSWERS[name] ?? (() => text("ok")))(m.params?.arguments) });
  }
  send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no ${m.method}` } });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buffer += d;
  for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (line) handle(JSON.parse(line));
  }
});
process.stdin.on("end", () => process.exit(0));
