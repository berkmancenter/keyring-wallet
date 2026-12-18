/**
 * The classroom leg's stand-in for Claude Code on the CHANNEL path: the Tutor session Alberto's guide starts as
 *
 *   claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory
 *
 * Claude Code runs the plugin's MCP server (the plugin's .mcp.json: `${CLAUDE_PLUGIN_ROOT}/bin/vta-agent-memory serve`,
 * server name `vta-memory`), and the server pushes each new inbox line to the session as a channel event; the model
 * answers with the server's tools. This does the same with `vta-agent-memory serve` and no model, so a gate run does
 * not bill a model account. The plugin (v0.8.4-fork.14, read-only; the same on integration/agent-connect):
 *
 * - The server declares `capabilities.experimental["claude/channel"]` and, once `notifications/initialized` arrives,
 *   watches the agent's inbox (src/server.rs `on_initialized`, src/channel.rs `watch`). Nothing else is asked of the
 *   host: no capability of its own, no subscription.
 * - Each line is one `notifications/claude/channel` with params `{ content, meta }` (channel.rs `notification_for`):
 *   `content` is the line's text already fenced (src/fence.rs `wrap`: a preamble, `<<<UNTRUSTED-MEMORY:<nonce>>>`, the
 *   text, `<<</UNTRUSTED-MEMORY:<nonce>>>`), or fixed words for a control event; `meta` holds strings only:
 *   `seq`, `id`, `kind` (`keyring/chat/1.0` for the owner's chat, src/connect/envelope.rs), and `senderRole` for
 *   another member's room mention. A refusal of an earlier `reply` comes as `meta: { kind: "send-refused" }`.
 * - The answer goes back with `reply { text }` (server.rs `ReplyParams`), the profile suggestion with
 *   `suggest_note { text, memoryKey? }`, the rooms with `memory_recall` and `memory_get { key, room }`.
 *
 * What it does with a chat event (one at a time, in the order they came, as a session would):
 *
 * - a message about the person ("I'm in 10th grade…", plan.mjs ABOUT_ME): `suggest_note { text: SUGGESTION }`, then
 *   `reply { text: CHAT_ANSWER }`;
 * - a message about the class room or its homework ("Look in my class room…", plan.mjs ROOM_QUESTION):
 *   `memory_recall { query: "homework", sources: ["rooms"] }`, then `memory_get { key, room }` on each room item recall
 *   listed without its text, then `reply` with RECALL_ANSWER and what it found;
 * - anything else: `reply { text: CHANNEL_ANSWER }`.
 *
 * A control event or a send refusal gets no tool call. A turn whose tool is not offered fails before any call (the
 * CONTROL: with no `suggest_note`, an about-me turn fails and nothing is replied). Each turn logs the tools it called
 * in order (`tools used: suggest_note → reply`) and each tool result's first line, as fake-claude.mjs does, and the
 * texts it answers are fake-claude.mjs's, so the driver looks for the same words on the phone on either path.
 *
 * The room session (`vta-agent-memory room-session`) is the same kind of client on the room server; it is
 * roomSessionClient.mjs.
 *
 * Node built-ins only, so its tests run in the quality job with no install.
 *
 * @module e2e/classroom/channelClient
 */
import { appendFileSync } from "node:fs";

import { CHAT_ANSWER, contextOf, countOf, jsonIn, RECALL_ANSWER, recallTexts, SUGGESTION } from "./fake-claude.mjs";
import { frame, lineReader, resultText, startMcpServer } from "./mcpStdio.mjs";

/** The notification each channel event is (channel.rs NOTIFICATION). */
export const CHANNEL_NOTIFICATION = "notifications/claude/channel";
/** The experimental capability a channel server declares (channel.rs CHANNEL_CAPABILITY). */
export const CHANNEL_CAPABILITY = "claude/channel";
/** The kind of a refusal of an earlier send (channel.rs SEND_REFUSED). */
export const SEND_REFUSED = "send-refused";
/** The private chat answer to a message that is neither about the person nor about the room. */
export const CHANNEL_ANSWER = "Stand-in Tutor: I read your message.";
/** The plugin's MCP server name in its .mcp.json, which Claude Code prefixes its tools with. */
export const PLUGIN_SERVER = "vta-memory";

/** Whether a channel event's kind is the owner's chat (envelope.rs CHAT, any version). */
export const isChat = (kind) => /^keyring\/chat\//.test(String(kind ?? ""));

/**
 * The message inside a channel event's `content`: the text of its LAST fenced block (fence.rs: the opening delimiter
 * `<<<UNTRUSTED-MEMORY:<nonce>>>` on a line of its own, the closing one with the same nonce), so a preamble, or an
 * earlier-posts block before a room mention (integration/agent-connect `room_event_view`), is not read as the message.
 * The whole content, trimmed, when it holds no fence (a control event's fixed words).
 */
export function fencedMessage(content) {
  const text = String(content ?? "");
  const open = /^<<<UNTRUSTED-MEMORY:([0-9a-f]+)>>>$/gm;
  let last = null;
  for (let m = open.exec(text); m; m = open.exec(text)) last = m;
  if (!last) return text.trim();
  const start = last.index + last[0].length;
  const close = text.indexOf(`<<</UNTRUSTED-MEMORY:${last[1]}>>>`, start);
  return (close < 0 ? text.slice(start) : text.slice(start, close)).trim();
}

/** A message about the person themselves (plan.mjs ABOUT_ME): what a model would suggest as a profile note. */
const ABOUT_ME = /\b(I'm|I am|I play|I go to|I have|my name is)\b/i;
/** A message about the class room or its homework (plan.mjs ROOM_QUESTION, the guide's "Look in my class room…"). */
const ABOUT_ROOM = /\b(homework|class ?room)\b/i;

/** What a chat turn does with a message: "recall" (the room), "suggest" (about the person), or "reply". */
export const channelAction = (message) => (ABOUT_ROOM.test(String(message)) ? "recall" : ABOUT_ME.test(String(message)) ? "suggest" : "reply");

/** The first line of a tool result's text, at most 300 characters, for the log. */
export const firstLine = (text) => String(text ?? "").trim().split("\n")[0].slice(0, 300);

/** A `log` option (a file path, a function, or nothing) as a function of one line. */
export function logger(log, tag = "channel-claude") {
  return (line) => {
    const l = `[${tag}] ${new Date().toISOString()} ${line}`;
    if (typeof log === "function") log(l);
    else if (typeof log === "string" && log) {
      try {
        appendFileSync(log, `${l}\n`);
      } catch {
        /* the log is evidence only */
      }
    }
  };
}

/** A tool the session needs and the server does not offer: the turn fails before any call. */
export function needTools(offered, wanted, server) {
  const missing = wanted.filter((t) => !offered.includes(t));
  if (missing.length) throw new Error(`the ${server} server offers no ${missing.join(" or ")} (it offers: ${offered.join(", ") || "nothing"})`);
}

/**
 * Start an MCP server as a channel host does: `initialize`, `notifications/initialized` (which starts its channel),
 * `tools/list`; then each `notifications/claude/channel` goes to `handle(event, ctx)`, one at a time in the order they
 * came. A request the server sends (a `ping`) is answered as a host would. Answers
 * `{ mcp, tools, info, turns, waitForTurn, stop, exited }`.
 *
 * `handle` resolves to what the turn did (an object; `ok` is added). A handler that throws ends that turn with
 * `ok: false` and its `error`, logged as `turn failed: …`, and the session goes on to the next event.
 */
export async function startChannelSession({ command, args = [], env, cwd, spawn, timeoutMs = 60000, say = () => undefined, server = PLUGIN_SERVER, client = "classroom-channel-claude", handle }) {
  say(`${server}: ${command} ${args.join(" ")}`);
  const mcp = startMcpServer({ command, args, env, cwd, spawn, timeoutMs });
  const turns = [];
  const waiters = [];
  let returned = 0;
  let queue = Promise.resolve();
  let tools = [];
  let ready;
  const started = new Promise((r) => (ready = r));

  const settle = () => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const w = waiters[i];
      if (turns.length > w.index) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.resolve(turns[w.index]);
      } else if (mcp.exited() !== null) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.reject(new Error(`the ${server} server exited (${mcp.exited()}) before turn ${w.index + 1}`));
      }
    }
  };

  const onEvent = (params) => {
    const meta = params?.meta ?? {};
    const event = { seq: meta.seq ?? null, id: meta.id ?? null, kind: meta.kind ?? null, senderRole: meta.senderRole ?? null, content: String(params?.content ?? "") };
    queue = queue
      .then(() => started)
      .then(async () => {
        let turn;
        try {
          turn = { ...event, ok: true, ...(await handle(event, { mcp, tools, say })) };
        } catch (err) {
          say(`turn failed: ${err.message}`);
          turn = { ...event, ok: false, error: String(err.message) };
        }
        turns.push(turn);
        settle();
      });
  };

  mcp.child.stdout.on(
    "data",
    lineReader((m) => {
      if (m.method === CHANNEL_NOTIFICATION && m.id === undefined) onEvent(m.params);
      else if (m.method && m.id !== undefined) {
        // A request from the server: a host answers `ping`, and says it has no other method.
        mcp.child.stdin.write(frame(m.method === "ping" ? { jsonrpc: "2.0", id: m.id, result: {} } : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `the stand-in host has no ${m.method}` } }));
      }
    }),
  );
  mcp.child.on("exit", () => setImmediate(settle));

  let info;
  try {
    info = await mcp.initialize(client);
    const listed = await mcp.request("tools/list", {});
    tools = (listed?.tools ?? []).map((t) => t.name);
  } catch (err) {
    await mcp.close(1000);
    throw err;
  }
  say(`channel ${info?.capabilities?.experimental?.[CHANNEL_CAPABILITY] ? "declared" : "NOT declared"} by ${server}`);
  say(`tools offered by ${server}: ${[...tools].sort().join(",") || "none"}`);
  ready();

  return {
    mcp,
    info,
    tools,
    turns,
    /**
     * The next turn not yet returned by an earlier call (or the turn at `index`, 0-based), once it has ended.
     * Rejects when none ends in `timeoutMs`, or the server exits first.
     */
    waitForTurn({ timeoutMs: wait = 120000, index } = {}) {
      const i = index ?? returned++;
      return new Promise((resolve, reject) => {
        const w = { index: i, resolve, reject, timer: null };
        w.timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error(`no turn ${i + 1} in ${Math.round(wait / 1000)} s (${turns.length} ended)`));
        }, wait);
        waiters.push(w);
        settle();
      });
    },
    exited: () => mcp.exited(),
    stderr: () => mcp.stderr(),
    /** Let the turn under way end, then close the server (end of its input, then a TERM). Resolves to its exit. */
    async stop(graceMs = 5000) {
      await Promise.race([queue, new Promise((r) => setTimeout(r, graceMs))]);
      const exit = await mcp.close(graceMs);
      say(`${server} stopped (${exit})`);
      return exit;
    },
  };
}

/** Call a tool; resolves to `{ text, isError }`, or throws the server's refusal (an RPC error). */
async function call(mcp, name, args) {
  const r = await mcp.request("tools/call", { name, arguments: args });
  return { text: resultText(r), isError: r?.isError === true };
}

/** The `reply` that ends a chat turn, logged. */
async function reply(mcp, say, text) {
  const r = await call(mcp, "reply", { text });
  say(`reply result: ${r.isError ? "error " : ""}${firstLine(r.text)}`);
  return r;
}

/** Recall the rooms as fake-claude.mjs's chat turn does; resolves to `{ used, toolText, best }`. */
async function recallRooms(mcp, tools, say) {
  const r = await call(mcp, "memory_recall", { query: "homework", sources: ["rooms"] });
  const used = ["memory_recall"];
  say(`memory_recall result: ${r.isError ? "error " : ""}${r.text.replace(/\s+/g, " ").slice(0, 4000)}`);
  say(`memory_recall context: ${contextOf(r.text) ?? "none"}`);
  say(`memory_recall count: ${countOf(r.text) ?? "unknown"}`);
  const found = recallTexts(r.text, "homework");
  // Recall lists a room's records without their text: open each room item with `memory_get { key, room }`.
  if (!found.length) {
    const items = (jsonIn(r.text)?.memories ?? []).filter((m) => m?.source?.kind === "room" && m.key && m.source.roomId);
    if (items.length) {
      needTools(tools, ["memory_get"], PLUGIN_SERVER);
      used.push("memory_get");
    }
    for (const m of items.slice(0, 8)) {
      try {
        const g = await call(mcp, "memory_get", { key: m.key, room: m.source.roomId });
        const hits = recallTexts(g.text, "homework");
        say(`memory_get room item ${String(m.key).slice(0, 8)}: ${g.isError ? `error ${firstLine(g.text)}` : `${hits.length} homework line(s): ${hits.map((h) => h.replace(/\s+/g, " ").slice(0, 200)).join(" | ")}`}`);
        found.push(...hits);
      } catch (err) {
        say(`memory_get room item ${String(m.key).slice(0, 8)} failed: ${String(err.rpc?.message ?? err.message).slice(0, 200)}`);
      }
    }
  }
  const best = found.find((t) => /^\s*homework:/i.test(t)) ?? found.find((t) => !/^\s*@/.test(t)) ?? found[0];
  return { used, toolText: r.text, best };
}

/**
 * One channel event of the Tutor session: a chat message answered as the module says, anything else passed over.
 * Resolves to `{ action, used, message, answer, toolText? }`; throws (the turn fails) when a tool it needs is not
 * offered or the server refuses a call.
 */
export async function tutorTurn(event, { mcp, tools, say }) {
  if (event.kind === SEND_REFUSED) {
    say(`send refused: ${firstLine(event.content)}`);
    return { action: "none", used: [], message: "", answer: "" };
  }
  if (!isChat(event.kind)) {
    say(`a control event (${event.kind}): nothing to do`);
    return { action: "none", used: [], message: "", answer: "" };
  }
  const message = fencedMessage(event.content);
  const action = channelAction(message);
  say(`chat event ${event.seq ?? "?"}: ${action} · "${message.replace(/\s+/g, " ").slice(0, 120)}"`);
  if (action === "suggest") {
    needTools(tools, ["suggest_note", "reply"], PLUGIN_SERVER);
    const s = await call(mcp, "suggest_note", { text: SUGGESTION });
    say(`suggest_note result: ${s.isError ? "error " : ""}${firstLine(s.text)}`);
    await reply(mcp, say, CHAT_ANSWER);
    say("tools used: suggest_note → reply");
    return { action, used: ["suggest_note", "reply"], message, answer: CHAT_ANSWER, toolText: s.text };
  }
  if (action === "recall") {
    needTools(tools, ["memory_recall", "reply"], PLUGIN_SERVER);
    const { used, toolText, best } = await recallRooms(mcp, tools, say);
    const answer = `${RECALL_ANSWER} ${best ?? "nothing about homework found."}`;
    await reply(mcp, say, answer);
    used.push("reply");
    say(`tools used: ${used.join(" → ")}`);
    return { action, used, message, answer, toolText };
  }
  needTools(tools, ["reply"], PLUGIN_SERVER);
  await reply(mcp, say, CHANNEL_ANSWER);
  say("tools used: reply");
  return { action, used: ["reply"], message, answer: CHANNEL_ANSWER };
}

/**
 * The Tutor session on the channel path: `bin serve` (with `--config <config>` when given) as Claude Code runs the
 * plugin's server, `env` its whole environment with HOME set to `home` (the Tutor's plugin home), each chat event
 * answered by {@link tutorTurn}. `log` is a file path or a function of one line; by default
 * `<home>/classroom-channel-claude.log`. Answers `{ stop, waitForTurn, turns, tools, … }` ({@link startChannelSession}).
 */
export function startChannelTutor({ bin, home, env = {}, config, args, log, cwd, spawn, timeoutMs } = {}) {
  if (!bin) throw new Error("startChannelTutor needs bin: the vta-agent-memory binary");
  const say = logger(log ?? (home ? `${home}/classroom-channel-claude.log` : undefined));
  return startChannelSession({
    command: bin,
    args: args ?? ["serve", ...(config ? ["--config", config] : [])],
    env: { ...env, ...(home ? { HOME: home } : {}) },
    cwd,
    spawn,
    timeoutMs,
    say,
    handle: tutorTurn,
  });
}
