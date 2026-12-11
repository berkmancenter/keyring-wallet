/**
 * A minimal MCP client over stdio (newline-delimited JSON-RPC 2.0, as the plugin's rmcp server speaks it): start a
 * server process, `initialize` it, then make requests. Used by the stand-in `claude` (fake-claude.mjs) to drive the
 * plugin's room server, and by the classroom driver to hold the plugin's `serve` open.
 *
 * Node built-ins only, so its tests run in the quality job with no install.
 *
 * @module e2e/classroom/mcpStdio
 */
import { spawn as nodeSpawn } from "node:child_process";

/** The protocol version asked for; the plugin's room server takes 2024-11-05 through 2025-11-25 (channel.rs SUPPORTED). */
export const PROTOCOL_VERSION = "2025-06-18";

/** One JSON-RPC message as a line on the wire. */
export const frame = (message) => `${JSON.stringify(message)}\n`;

/**
 * A reader of a byte stream of lines: each complete line that is JSON goes to `onMessage`; a line that is not JSON
 * (a server's stray print) goes to `onOther`. A message split across reads is joined first.
 */
export function lineReader(onMessage, onOther = () => undefined) {
  let buffer = "";
  return (chunk) => {
    buffer += chunk;
    for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        onOther(line);
        continue;
      }
      onMessage(message);
    }
  };
}

/** The text of a `tools/call` result's text blocks, joined by newlines; "" when it has none. */
export const resultText = (result) =>
  (result?.content ?? [])
    .filter((b) => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");

/**
 * Start `command args` as an MCP server on stdio. `env` is the whole environment it gets (nothing is added from this
 * process). Answers `{ child, request, notify, initialize, close, stderr(), exited() }`. A request that gets no answer
 * in `timeoutMs`, or whose server exits first, rejects saying which.
 */
export function startMcpServer({ command, args = [], env = process.env, cwd, spawn = nodeSpawn, timeoutMs = 30000 }) {
  const child = spawn(command, args, { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map();
  let nextId = 1;
  let stderr = "";
  let exit = null;
  const fail = (why) => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(`${p.method}: ${why}`));
    }
    pending.clear();
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on(
    "data",
    lineReader((m) => {
      if (m.id === undefined || !pending.has(m.id)) return;
      const p = pending.get(m.id);
      pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(Object.assign(new Error(`${p.method}: ${m.error.message ?? JSON.stringify(m.error)}`), { rpc: m.error }));
      else p.resolve(m.result);
    }),
  );
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.on("error", () => undefined);
  child.on("error", (err) => fail(`the server could not start (${err.message})`));
  child.on("exit", (code, signal) => {
    exit = code ?? (signal ? `signal ${signal}` : "unknown");
    fail(`the server exited (${exit}) before answering`);
  });

  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (exit !== null) return reject(new Error(`${method}: the server has exited (${exit})`));
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method}: no answer in ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      pending.set(id, { method, resolve, reject, timer });
      child.stdin.write(frame({ jsonrpc: "2.0", id, method, params }));
    });
  const notify = (method, params) => {
    if (exit === null) child.stdin.write(frame({ jsonrpc: "2.0", method, ...(params ? { params } : {}) }));
  };

  return {
    child,
    request,
    notify,
    /** `initialize`, then `notifications/initialized`, as an MCP host does first. Resolves to the server's answer. */
    async initialize(clientName = "keyring-classroom") {
      const result = await request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: clientName, version: "1" },
      });
      notify("notifications/initialized");
      return result;
    },
    stderr: () => stderr,
    exited: () => exit,
    /** End its input (an MCP server stops at end of input), then a TERM after `graceMs` if it is still running. */
    async close(graceMs = 5000) {
      if (exit !== null) return exit;
      child.stdin.end();
      for (const until = Date.now() + graceMs; exit === null && Date.now() < until; ) await new Promise((r) => setTimeout(r, 100));
      if (exit === null) child.kill("SIGTERM");
      for (const until = Date.now() + 2000; exit === null && Date.now() < until; ) await new Promise((r) => setTimeout(r, 100));
      return exit;
    },
  };
}
