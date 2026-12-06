#!/usr/bin/env node
/**
 * A stand-in for the plugin's MCP servers in fake-claude's tests: MCP over stdio, newline-delimited JSON-RPC, with the
 * tools and argument names of v0.8.4-fork.14. As the room server (`serve --room --no-channel`, src/room_server.rs):
 * `room_inbox` takes nothing; `room_reply` takes exactly `mention` and `text`, and refuses anything else, as
 * `#[serde(deny_unknown_fields)]` does. As the daemon turn's memory server (`memory-bridge`, src/server.rs):
 * `suggest_note { text, memoryKey? }` and `memory_recall { query?, type?, limit?, sources? }`.
 *
 *   FAKE_ROOM_EVENTS   the events room_inbox answers, as JSON (default: none)
 *   FAKE_ROOM_LOG      a file each call is appended to, one JSON line: { method, name?, arguments? }
 *   FAKE_ROOM_TOOLS    the tool names it offers, comma-separated (default: room_inbox,room_reply)
 *   FAKE_RECALL        what memory_recall answers, as JSON (default: { "results": [] })
 *   FAKE_ROOM_ARGS_TO  a file its own argv is written to (JSON), so a test sees what it was started with
 */
import { appendFileSync, writeFileSync } from "node:fs";

const env = process.env;
const events = JSON.parse(env.FAKE_ROOM_EVENTS || "[]");
const tools = (env.FAKE_ROOM_TOOLS ?? "room_inbox,room_reply").split(",").filter(Boolean);
const record = (entry) => env.FAKE_ROOM_LOG && appendFileSync(env.FAKE_ROOM_LOG, `${JSON.stringify(entry)}\n`);
if (env.FAKE_ROOM_ARGS_TO) writeFileSync(env.FAKE_ROOM_ARGS_TO, JSON.stringify({ argv: process.argv.slice(2), role: env.VTA_AGENT_MEMORY_ROLE ?? null }));

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const schemas = {
  room_inbox: { type: "object", properties: {} },
  room_reply: {
    type: "object",
    properties: { mention: { type: "string" }, text: { type: "string" } },
    required: ["mention", "text"],
    additionalProperties: false,
  },
  suggest_note: { type: "object", properties: { text: { type: "string" }, memoryKey: { type: "string" } }, required: ["text"] },
  memory_recall: {
    type: "object",
    properties: { query: { type: "string" }, type: { type: "string" }, limit: { type: "integer" }, sources: { type: "array" } },
  },
};
const ALLOWED = { suggest_note: ["memoryKey", "text"], memory_recall: ["limit", "query", "sources", "type"] };
let queued = 0;

function handle(m) {
  if (m.id === undefined) return record({ method: m.method });
  record({ method: m.method, name: m.params?.name, arguments: m.params?.arguments });
  if (m.method === "initialize")
    return send({
      jsonrpc: "2.0",
      id: m.id,
      result: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "vta-memory-room", version: "test" } },
    });
  if (m.method === "tools/list")
    return send({ jsonrpc: "2.0", id: m.id, result: { tools: tools.map((name) => ({ name, inputSchema: schemas[name] ?? { type: "object" } })) } });
  if (m.method === "tools/call") {
    const { name, arguments: args = {} } = m.params ?? {};
    if (!tools.includes(name)) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `no tool ${name}` } });
    if (name === "room_inbox") {
      if (Object.keys(args).length) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "room_inbox takes no arguments" } });
      return send({ jsonrpc: "2.0", id: m.id, result: text(events) });
    }
    if (ALLOWED[name]) {
      const extra = Object.keys(args).filter((k) => !ALLOWED[name].includes(k));
      if (extra.length) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `${name} takes no ${extra.join(", ")}` } });
      if (name === "suggest_note")
        return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "Suggested to the person; nothing is saved until they tap Add on their phone." }] } });
      return send({ jsonrpc: "2.0", id: m.id, result: text(JSON.parse(env.FAKE_RECALL || '{"results":[]}')) });
    }
    if (name === "room_reply") {
      const keys = Object.keys(args).sort().join(",");
      if (keys !== "mention,text") return send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `room_reply takes mention and text, not ${keys}` } });
      if (!events.some((e) => e.id === args.mention)) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32600, message: "the reply was not queued: unknown-mention" } });
      queued += 1;
      return send({ jsonrpc: "2.0", id: m.id, result: text({ queued, room: "did:webvh:QmRoom:rooms.example", delivery: "queued" }) });
    }
  }
  send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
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
