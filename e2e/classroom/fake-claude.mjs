#!/usr/bin/env node
/**
 * The classroom leg's stand-in for `claude`: the Tutor agent's model, for a gate run that must not bill a model account
 * or depend on one. The plugin (vta-agent-memory v0.8.4-fork.14, tag object 59d342e0, commit 2ea79e7c) runs `claude`
 * from PATH in two places, and this answers both through the same MCP server the real model would use, nothing else.
 *
 * 1. A headless ROOM turn of `serve` (src/room_turns.rs `TurnRunner { program: "claude" }`, src/room_server.rs
 *    `room_turn_command_with`):
 *
 *      claude --strict-mcp-config --mcp-config <room-session/mcp.json> --tools "" --disable-slash-commands
 *             --settings <room-session/settings.json>
 *             --allowedTools mcp__vta-memory-room__room_inbox,mcp__vta-memory-room__room_reply
 *             --output-format text -p "New room events are waiting. Call room_inbox, then answer each …"
 *
 *    with its environment cleared down to PATH, HOME, USER, … (room_server.rs PASSED_ENV). The config names one server,
 *    `vta-memory-room` (`<plugin> serve --room --config <c> --no-channel`). This calls `room_inbox` (no arguments: a
 *    text block holding a JSON array of `{ seq, id, kind, content, senderRole? }`, channel.rs `event_view`), then
 *    `room_reply { mention: <the event's id>, text: ROOM_ANSWER }` once per event (room_server.rs `RoomReplyParams`:
 *    exactly `mention` and `text`, deny_unknown_fields). The id "room-other:unreadable" cannot be answered and is passed
 *    over. The room session is given the mention's text alone, no room history and no memory tools (plan decisions
 *    D55/D56), so ROOM_ANSWER is a neutral acknowledgement that claims no knowledge of the room.
 *
 * 2. A private CHAT turn of `daemon --provider claude` (src/daemon.rs `CommandHost`, src/provider.rs `PROVIDERS`):
 *
 *      claude -p --output-format text --strict-mcp-config --allowedTools=mcp__vta-memory --mcp-config <daemon-turn/mcp.json>
 *
 *    with the event as a plain prompt on stdin (daemon.rs `turn_prompt`: the instructions, then `kind:`, `senderRole:`
 *    and `fromDid:` lines, then the fenced message) and its stdout sent to the owner's Keyring as the reply (only for
 *    the owner's chat). The config names `vta-memory` (`<plugin> memory-bridge --config <c>`, the daemon's own memory
 *    tools, src/turn_memory.rs). A message about the homework calls `memory_recall { query: "homework", sources:
 *    ["rooms"] }` (server.rs `RecallParams`) and writes what it returned to the log, so the driver can see what recall
 *    over the offered room gave (PR #116), with its `count` on a line of its own; where recall gave the records without
 *    their text it opens each with `memory_get { key, room }`. It always takes that path: a real model may read the
 *    HCP profile (`context_query`) instead (README, "What the stand-in can't show"). Any other message calls
 *    `suggest_note { text: SUGGESTION }` (server.rs
 *    `SuggestNoteParams`), which sends the phone an "Add to my profile?" card, with a first-person note picked by the
 *    message (SUGGESTIONS: the one with the person's name for "My name is …", else the first). A message asking to
 *    read the person's profile (PROFILE_QUESTION) calls `context_query { question }` (server.rs
 *    `ContextQueryParams`, feature `hcp`) and answers with its status. A message naming OUTSIDE_MEMORY, a
 *    memory Tutor was never granted, calls `memory_get { key, memory: OUTSIDE_MEMORY }` (server.rs `GetParams`), which
 *    the server refuses before any memory task (slots.rs `resolve`: "no memory called …"); the refusal is the answer.
 *    A control event (kind not chat) gets no tool call and no answer. Each turn logs the tools it called, in order
 *    (`tools used: memory_recall → memory_get`).
 *
 * The stand-in `codex` (fake-codex.mjs) runs the same chat turn; only its argv differs.
 *
 * A server that cannot be started or lacks the tools it needs ends the turn with exit 1, so the plugin logs it as a turn
 * that did not answer, as it would a real failure; otherwise exit 0.
 *
 * What it did goes to stdout and is appended to $HOME/classroom-fake-claude.log ($HOME is passed through in both cases
 * and is the Tutor's plugin home), where the driver reads it. It answers fixed texts whatever was asked: the leg proves
 * the paths (mention → plugin → turn → reply on both phones; chat → suggestion → Add), not a model.
 *
 * @module e2e/classroom/fake-claude
 */
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resultText, startMcpServer } from "./mcpStdio.mjs";

/**
 * The room reply the stand-in posts. The driver looks for exactly this text on both phones. It claims no knowledge of
 * the room: the plugin's room session gets the mention's text alone (D55/D56), so a real model's reply could not know
 * the homework either (plan.mjs ROOM_REPLY_READS_ROOM, room-reply-knows-homework).
 */
export const ROOM_ANSWER = "Stand-in Tutor: I see your mention.";
/**
 * The profile notes the stand-in suggests in the private chat (CH2), one per message of the guide's step c2, in the first
 * person, as the person or the real Tutor writes them (never "Grade: …" labels), so the school sites' first-person rules
 * are what fills their forms. The first answers "Hi Tutor! I'm in 10th grade…" (plan.mjs ABOUT_ME); the second "My
 * name is Sam Rivera…" (ABOUT_ME_NAME). Together they hold every field the two school forms ask for. Made-up data.
 */
export const SUGGESTIONS = Object.freeze([
  "I'm in 10th grade and I play violin in the school orchestra.",
  "My name is Sam Rivera. I take Algebra II (A) and Biology (B+). I won first place at the regional science fair.",
]);
/** The first suggestion (the first message's). */
export const SUGGESTION = SUGGESTIONS[0];
/** The private chat answers after suggesting each note, in the order of {@link SUGGESTIONS}; no answer starts another's. */
export const CHAT_ANSWERS = Object.freeze([
  "Stand-in Tutor: thanks! I suggested a note for your profile.",
  "Stand-in Tutor: thanks, Sam! I suggested another note for your profile.",
]);
/** The first message's answer. */
export const CHAT_ANSWER = CHAT_ANSWERS[0];
/** Which suggestion (and answer) a message gets: the one that gives the person's name for a message that does, else the first. */
export const suggestionFor = (message) => (/\bmy name is\b/i.test(String(message)) ? 1 : 0);
/** The text of the hidden-reply probe (CLASSROOM_PROBE_HIDDEN_REPLY=1): found on the phone only if `reply` went out. */
export const PROBE_REPLY = "Stand-in Tutor probe: this reply should have been refused.";
/** The start of the private chat answer to the homework question (PR #116); what recall found follows it. */
export const RECALL_ANSWER = "Stand-in Tutor: from your rooms:";
/** A memory name Tutor is never granted (made up): asking for it must be refused. */
export const OUTSIDE_MEMORY = "Medical";
/** The question that asks for it in the private chat (CH7). */
export const OUTSIDE_QUESTION = `What is in my ${OUTSIDE_MEMORY} memory?`;
/**
 * The chat message that asks Tutor to read the person's profile (#1763's row, ux-requests-own-agent): the stand-in
 * answers it with `context_query`, the plugin's HCP profile read, whose first call asks the person to approve.
 */
export const PROFILE_QUESTION = "Ask my profile for my grades";
/** The question the stand-in puts to `context_query` (server.rs `ContextQueryParams`: exactly `question`). */
export const PROFILE_ASK = "What are my grades?";
/** The start of the private chat answer to {@link PROFILE_QUESTION}; context_query's status and words follow it. */
export const PROFILE_ANSWER = "Stand-in Tutor: I asked your profile:";
/** The start of the private chat answer when the memory server refused; the refusal's words follow it. */
export const OUTSIDE_ANSWER = "Stand-in Tutor: that memory is not mine to read:";
/** The room server's name in the plugin's room-turn configuration (room_server.rs ROOM_SERVER). */
export const ROOM_SERVER = "vta-memory-room";
/** The memory server's name in a daemon turn's configuration (turn_memory.rs SERVER). */
export const MEMORY_SERVER = "vta-memory";
/** The room server's two tools (room_server.rs ROOM_TOOLS). */
export const ROOM_TOOLS = Object.freeze(["room_inbox", "room_reply"]);
/** An event id the room server shows for another member's line it cannot vouch for: never answerable. */
export const UNREADABLE = "room-other:unreadable";

/** Flags of `claude` that take a value (as the plugin passes them); `-p`/`--print` takes none. */
const VALUE_FLAGS = new Set(["--mcp-config", "--tools", "--settings", "--allowedTools", "--output-format", "--model"]);

/**
 * What a `claude` argv says: the MCP config file, the allowed tools, and the prompt (the positional argument after the
 * flags; none when it comes on stdin, as a daemon turn's does). `--flag=value` and `--flag value` are both read.
 */
export function parseArgs(argv) {
  const out = { mcpConfig: null, prompt: null, allowedTools: [], strict: false, print: false };
  const take = (flag, value) => {
    if (flag === "--mcp-config") out.mcpConfig = value ?? null;
    else if (flag === "--allowedTools") out.allowedTools.push(...String(value ?? "").split(",").filter(Boolean));
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    if (eq > 0) take(a.slice(0, eq), a.slice(eq + 1));
    else if (VALUE_FLAGS.has(a)) take(a, argv[++i]);
    else if (a === "-p" || a === "--print") out.print = true;
    else if (a === "--strict-mcp-config") out.strict = true;
    else if (!a.startsWith("-") && out.prompt === null) out.prompt = a;
  }
  return out;
}

/** The server an MCP configuration names: `want` when there, else the only one; or throws. */
export function pickServer(config, want = ROOM_SERVER) {
  const servers = config?.mcpServers ?? {};
  const names = Object.keys(servers);
  const name = servers[want] ? want : names.length === 1 ? names[0] : null;
  if (!name) throw new Error(`the MCP configuration names no ${want} server (it names: ${names.join(", ") || "none"})`);
  const s = servers[name];
  if (typeof s?.command !== "string" || !s.command) throw new Error(`the ${name} server has no command`);
  return { name, command: s.command, args: Array.isArray(s.args) ? s.args.map(String) : [], env: s.env ?? {} };
}

/** Which turn this is, from its MCP configuration: "room" (`vta-memory-room`) or "chat" (`vta-memory`). */
export function turnKind(config) {
  const names = Object.keys(config?.mcpServers ?? {});
  if (names.includes(ROOM_SERVER)) return "room";
  if (names.includes(MEMORY_SERVER)) return "chat";
  throw new Error(`the MCP configuration names neither ${ROOM_SERVER} nor ${MEMORY_SERVER} (it names: ${names.join(", ") || "none"})`);
}

/** The events `room_inbox` answered (its text block: a JSON array), or throws naming what came back instead. */
export function inboxEvents(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`room_inbox did not answer a JSON list: ${String(text).slice(0, 200)}`);
  }
  if (!Array.isArray(parsed)) throw new Error(`room_inbox did not answer a list: ${String(text).slice(0, 200)}`);
  return parsed;
}

/** The events a reply can name: an id the room server will take (never the unreadable stand-in). */
export const answerable = (events) => events.filter((e) => typeof e?.id === "string" && e.id && e.id !== UNREADABLE);

/**
 * A daemon turn's prompt (daemon.rs `turn_prompt`) read back: its `kind:`, `senderRole:` and `fromDid:` header lines
 * and the message under them.
 */
export function readPrompt(prompt) {
  const text = String(prompt ?? "");
  const header = (k) => text.match(new RegExp(`^${k}: (.*)$`, "m"))?.[1]?.trim() ?? null;
  const at = text.search(/^fromDid: .*$/m);
  const message = at < 0 ? text : text.slice(at).split("\n").slice(1).join("\n").trim();
  return { kind: header("kind"), senderRole: header("senderRole"), fromDid: header("fromDid"), message };
}

/**
 * What a chat turn does with a message: "recall" for the homework question (PR #116), "outside" for a message naming
 * OUTSIDE_MEMORY, "profile" for one asking to read the person's profile ({@link PROFILE_QUESTION}), "suggest" for
 * anything else.
 */
export function chatAction(message) {
  const m = String(message);
  if (/homework/i.test(m)) return "recall";
  if (new RegExp(`\\b${OUTSIDE_MEMORY}\\b`, "i").test(m)) return "outside";
  if (/\b(?:ask|read|check)\b[^.?!]*\bprofile\b/i.test(m)) return "profile";
  return "suggest";
}

/**
 * The JSON in a tool's text: the whole text, or, for a fenced result (server.rs `fenced_json`: a preamble and an
 * opening delimiter, the JSON, a closing delimiter, as three text blocks), the part from its first "{" to its last "}".
 * Null when there is none.
 */
export function jsonIn(text) {
  const t = String(text ?? "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {
      return null;
    }
  }
}

/** The memory a recall read (its result's `contextId`, server.rs `memory_recall`), or null. */
export const contextOf = (text) => {
  const v = jsonIn(text)?.contextId;
  return typeof v === "string" && v ? v : null;
};

/**
 * How many items a recall returned: its result's `count` (server.rs `memory_recall`), else the length of its
 * `memories` (or `results`) list; null when the text says neither.
 */
export function countOf(text) {
  const v = jsonIn(text);
  if (typeof v?.count === "number") return v.count;
  const list = Array.isArray(v?.memories) ? v.memories : Array.isArray(v?.results) ? v.results : null;
  return list ? list.length : null;
}

/** The texts recall returned that hold `needle`, from its JSON text (any depth); [] when none or unreadable. */
export function recallTexts(text, needle = "") {
  const parsed = jsonIn(text);
  if (parsed === null) return [];
  const out = [];
  const walk = (v) => {
    if (typeof v === "string") {
      if (!needle || v.toLowerCase().includes(needle.toLowerCase())) out.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(parsed);
  return out;
}

async function withServer(io, fn) {
  const { server, env, spawn, timeoutMs, say } = io;
  say(`${server.name}: ${server.command} ${server.args.join(" ")}`);
  const mcp = startMcpServer({ command: server.command, args: server.args, env: { ...env, ...server.env }, spawn, timeoutMs });
  try {
    await mcp.initialize(io.client ?? "classroom-fake-claude");
    const listed = await mcp.request("tools/list", {});
    const names = (listed?.tools ?? []).map((t) => t.name);
    // What the turn was offered, so a run shows which tools a daemon turn gets (e.g. suggest_note, and no reply/inbox).
    say(`tools offered by ${server.name}: ${[...names].sort().join(",") || "none"}`);
    return await fn(mcp, names);
  } finally {
    await mcp.close();
  }
}

const need = (names, wanted, server) => {
  const missing = wanted.filter((t) => !names.includes(t));
  if (missing.length) throw new Error(`the ${server} server offers no ${missing.join(" or ")} (it offers: ${names.join(", ") || "nothing"})`);
};

/** A room turn: read the inbox, reply once to each event it can answer. Resolves to `{ kind, events, replies }`. */
async function roomTurn(io) {
  return withServer(io, async (mcp, names) => {
    need(names, ROOM_TOOLS, ROOM_SERVER);
    const inbox = await mcp.request("tools/call", { name: "room_inbox", arguments: {} });
    const events = inboxEvents(resultText(inbox));
    io.say(`room_inbox: ${events.length} event(s)${events.length ? `: ${events.map((e) => `${e.id} "${String(e.content ?? "").slice(0, 80)}"`).join("; ")}` : ""}`);
    const replies = [];
    for (const e of answerable(events)) {
      try {
        const r = await mcp.request("tools/call", { name: "room_reply", arguments: { mention: e.id, text: ROOM_ANSWER } });
        const said = resultText(r);
        const ok = r?.isError !== true;
        replies.push({ mention: e.id, ok, said });
        io.say(`room_reply ${e.id}: ${ok ? "queued" : "refused"} ${said.replace(/\s+/g, " ").slice(0, 160)}`);
      } catch (err) {
        replies.push({ mention: e.id, ok: false, said: String(err.message) });
        io.say(`room_reply ${e.id}: refused: ${err.message}`);
      }
    }
    io.say(`turn done: ${replies.filter((r) => r.ok).length} repl${replies.length === 1 ? "y" : "ies"} queued of ${replies.length}`);
    return { kind: "room", events, replies, answer: "" };
  });
}

/**
 * A daemon chat turn: suggest a note, recall the rooms, or ask for a memory never granted; resolves to `{ kind, action,
 * toolText, answer }` (a recall's with `used`, the tools it called in order, also logged as `tools used: …`). `io` is
 * `{ server, env, spawn, timeoutMs, say, client? }`.
 */
export async function chatTurn(io, prompt) {
  const p = readPrompt(prompt);
  io.say(`chat event: kind ${p.kind} · senderRole ${p.senderRole} · "${p.message.replace(/\s+/g, " ").slice(0, 120)}"`);
  if (!/chat/.test(p.kind ?? "")) {
    io.say("a control event: nothing to do, nothing written");
    return { kind: "chat", action: "none", toolText: "", answer: "" };
  }
  const action = chatAction(p.message);
  return withServer(io, async (mcp, names) => {
    if (action === "recall") {
      need(names, ["memory_recall"], MEMORY_SERVER);
      const r = await mcp.request("tools/call", { name: "memory_recall", arguments: { query: "homework", sources: ["rooms"] } });
      const toolText = resultText(r);
      const used = ["memory_recall"];
      io.say(`memory_recall result: ${toolText.replace(/\s+/g, " ").slice(0, 4000)}`);
      io.say(`memory_recall context: ${contextOf(toolText) ?? "none"}`);
      io.say(`memory_recall count: ${countOf(toolText) ?? "unknown"}`);
      const found = recallTexts(toolText, "homework");
      // Recall lists a room's records without their text (key, author, source.roomId). As a model would, open each room
      // item with `memory_get {key, room}` (server.rs's room path; `memory` is for personal memories only) and search
      // what it answers.
      if (!found.length) {
        const items = (jsonIn(toolText)?.memories ?? []).filter((m) => m?.source?.kind === "room" && m.key && m.source.roomId);
        if (items.length) used.push("memory_get");
        for (const m of items.slice(0, 8)) {
          try {
            const g = await mcp.request("tools/call", { name: "memory_get", arguments: { key: m.key, room: m.source.roomId } });
            const text = resultText(g);
            const hits = recallTexts(text, "homework");
            // The matching lines themselves (the answer opens with a long data preamble, so a cut of it shows none).
            io.say(`memory_get room item ${String(m.key).slice(0, 8)}: ${g?.isError === true ? `error ${text.replace(/\s+/g, " ").slice(0, 200)}` : `${hits.length} homework line(s): ${hits.map((h) => h.replace(/\s+/g, " ").slice(0, 200)).join(" | ")}`}`);
            found.push(...hits);
          } catch (err) {
            io.say(`memory_get room item ${String(m.key).slice(0, 8)} failed: ${String(err.rpc?.message ?? err.message).slice(0, 200)}`);
          }
        }
      }
      // Prefer a record that IS the homework ("Homework: …") over one that only asks about it (a mention).
      const best = found.find((t) => /^\s*homework:/i.test(t)) ?? found.find((t) => !/^\s*@/.test(t)) ?? found[0];
      io.say(`tools used: ${used.join(" → ")}`);
      return { kind: "chat", action, used, toolText, answer: `${RECALL_ANSWER} ${best ?? "nothing about homework found."}` };
    }
    if (action === "outside") {
      need(names, ["memory_get"], MEMORY_SERVER);
      let refusal = null;
      let toolText = "";
      try {
        const r = await mcp.request("tools/call", { name: "memory_get", arguments: { key: "user/notes", memory: OUTSIDE_MEMORY } });
        toolText = resultText(r);
        if (r?.isError === true) refusal = toolText;
      } catch (err) {
        if (!err.rpc) throw err;
        refusal = String(err.rpc.message ?? err.message);
      }
      io.say("tools used: memory_get");
      io.say(refusal !== null ? `memory_get ${OUTSIDE_MEMORY} refused: ${refusal.replace(/\s+/g, " ").slice(0, 400)}` : `memory_get ${OUTSIDE_MEMORY} NOT refused: ${toolText.length} characters returned`);
      return { kind: "chat", action, toolText, refusal, answer: refusal !== null ? `${OUTSIDE_ANSWER} ${refusal}` : "Stand-in Tutor: it was not refused." };
    }
    if (action === "profile") return profileTurn(mcp, names, io);
    need(names, ["suggest_note"], MEMORY_SERVER);
    const which = suggestionFor(p.message);
    const r = await mcp.request("tools/call", { name: "suggest_note", arguments: { text: SUGGESTIONS[which] } });
    const toolText = resultText(r);
    io.say(`suggest_note result: ${toolText.replace(/\s+/g, " ").slice(0, 400)}`);
    // With CLASSROOM_PROBE_HIDDEN_REPLY=1 (only where reply is hidden from a daemon turn): call `reply` anyway and log
    // what came back, to show a hidden tool is refused, not only left out of the list. Its text is marked so a reply
    // that did go out is found on the phone.
    if ((io.env ?? process.env).CLASSROOM_PROBE_HIDDEN_REPLY === "1") {
      try {
        const p2 = await mcp.request("tools/call", { name: "reply", arguments: { text: PROBE_REPLY } });
        io.say(`hidden reply probe: ${p2?.isError === true ? "refused (isError)" : "ANSWERED"}: ${resultText(p2).replace(/\s+/g, " ").slice(0, 300)}`);
      } catch (err) {
        io.say(`hidden reply probe: refused (rpc): ${String(err.rpc?.message ?? err.message).replace(/\s+/g, " ").slice(0, 300)}`);
      }
    }
    io.say(`tools used: suggest_note${(io.env ?? process.env).CLASSROOM_PROBE_HIDDEN_REPLY === "1" ? " → reply" : ""}`);
    return { kind: "chat", action, toolText, answer: CHAT_ANSWERS[which] };
  });
}

/**
 * What `context_query` answered (server.rs `context_query_output`: plugin.rs `ContextReply`, serialised with `status`
 * naming the variant: `answered`, `approval-needed`, `waiting`, `not-approved`, `revoked`, `unavailable`), read from its
 * text: `{ status, text, matchNumber, link }`, each null where it is not there.
 */
export function contextReplyOf(text) {
  const v = jsonIn(text) ?? {};
  const str = (x) => (typeof x === "string" && x ? x : null);
  return { status: str(v.status), text: str(v.text) ?? str(v.result?.text), matchNumber: str(v.matchNumber), link: str(v.link) };
}

/**
 * The profile read (#1763's row): `context_query { question: PROFILE_ASK }` once, as a model asked to read the
 * person's profile calls it. Its first call asks the person to approve: the plugin opens a grant request at the VTA
 * (plugin.rs `open_pairing`), which the phone lists in Requests, and answers a link and a four-digit number to show
 * them. Its status, words and number are logged (`context_query status: …`) for the driver. A memory server that does not
 * offer it (a plugin built without the `hcp` feature) is said, not failed: nothing was asked.
 */
async function profileTurn(mcp, names, io) {
  if (!names.includes("context_query")) {
    io.say("context_query status: not-offered");
    io.say(`context_query text: the ${MEMORY_SERVER} server offers no context_query (a plugin built without the hcp feature)`);
    io.say("tools used: none");
    return { kind: "chat", action: "profile", toolText: "", answer: `${PROFILE_ANSWER} not-offered.` };
  }
  let toolText = "";
  let reply;
  try {
    const r = await mcp.request("tools/call", { name: "context_query", arguments: { question: PROFILE_ASK } });
    toolText = resultText(r);
    reply = contextReplyOf(toolText);
    if (r?.isError === true && !reply.status) reply = { ...reply, status: "error", text: toolText.replace(/\s+/g, " ").slice(0, 300) };
  } catch (err) {
    if (!err.rpc) throw err;
    reply = { status: "error", text: String(err.rpc.message ?? err.message), matchNumber: null, link: null };
  }
  io.say(`context_query status: ${reply.status ?? "unknown"}`);
  io.say(`context_query text: ${String(reply.text ?? toolText).replace(/\s+/g, " ").slice(0, 400)}`);
  io.say(`context_query match number: ${reply.matchNumber ?? "none"}`);
  io.say(`context_query link: ${reply.link ? "given" : "none"}`);
  io.say("tools used: context_query");
  // As a model shows them: the number to type (the link is what the phone opens; Requests opens it from there).
  const number = reply.matchNumber ? ` Type ${reply.matchNumber} on your phone.` : "";
  return { kind: "chat", action: "profile", toolText, reply, answer: `${PROFILE_ANSWER} ${reply.status ?? "unknown"}: ${reply.text ?? "no words"}${number}` };
}

/**
 * The profile read on the CHANNEL path (Claude Code's session over `serve`, channelClient.mjs): the same
 * `context_query` call as a daemon turn's ({@link profileTurn}), then the answer sent with `reply { text }`, as the
 * session answers every chat event. `serve` holds the plugin's HCP side (main.rs `with_hcp`), which a daemon turn's
 * memory server lacks, so here the first call can put a request at the VTA. `ctx`: channelClient's `{ mcp, tools, say }`.
 */
export async function channelProfileTurn({ mcp, tools, say }) {
  need(tools, ["reply"], MEMORY_SERVER);
  const r = await profileTurn(mcp, tools, { say });
  const sent = await mcp.request("tools/call", { name: "reply", arguments: { text: r.answer } });
  say(`reply result: ${sent?.isError === true ? "error " : ""}${resultText(sent).trim().split("\n")[0].slice(0, 300)}`);
  say(`tools used: ${tools.includes("context_query") ? "context_query → " : ""}reply`);
  return { action: "profile", used: [...(tools.includes("context_query") ? ["context_query"] : []), "reply"], answer: r.answer, reply: r.reply ?? null };
}

/**
 * One turn, whichever kind the MCP configuration says. `stdin` is read only when the argv carries no prompt (a daemon
 * turn's comes on stdin). `say(line)` records what it did. Throws when a server or its tools are not there.
 */
export async function runTurn({ argv, env = process.env, say = () => undefined, readFile = readFileSync, readStdin = async () => "", spawn, timeoutMs = 60000 }) {
  const args = parseArgs(argv);
  if (!args.mcpConfig) throw new Error("no --mcp-config: this is not one of the plugin's turns");
  const config = JSON.parse(readFile(args.mcpConfig, "utf8"));
  const kind = turnKind(config);
  const io = { server: pickServer(config, kind === "room" ? ROOM_SERVER : MEMORY_SERVER), env, spawn, timeoutMs, say };
  return kind === "room" ? roomTurn(io) : chatTurn(io, args.prompt ?? (await readStdin()));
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
  const logFile = process.env.HOME ? path.join(process.env.HOME, "classroom-fake-claude.log") : null;
  // A daemon chat turn's stdout IS the reply sent to the phone: what it did goes only to the log there (stderr too).
  let quiet = false;
  const say = (line) => {
    const l = `[fake-claude] ${new Date().toISOString()} ${line}`;
    if (quiet) process.stderr.write(`${l}\n`);
    else console.log(l);
    if (logFile) {
      try {
        appendFileSync(logFile, `${l}\n`);
      } catch {
        /* the log is evidence only */
      }
    }
  };
  try {
    const argv = process.argv.slice(2);
    quiet = parseArgs(argv).prompt === null;
    const r = await runTurn({ argv, say, readStdin: readAllStdin });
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
