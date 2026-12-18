#!/usr/bin/env node
/**
 * The classroom leg's stand-in for Claude Code in the ROOM SESSION (`vta-agent-memory room-session`, plan D56): the
 * second terminal of Alberto's guide, which answers room mentions. The plugin (v0.8.4-fork.14, read-only;
 * src/room_server.rs `room_session_command_with`) starts it as
 *
 *   claude --strict-mcp-config --mcp-config <room-session/mcp.json> --tools "" --disable-slash-commands
 *          --settings <room-session/settings.json> --dangerously-load-development-channels server:vta-memory-room [extra…]
 *
 * with `claude` found on PATH, its environment cleared down to PASSED_ENV (PATH and HOME among them) plus the room
 * session's own (`room_session_env`), and the working folder `room-session/cwd`. The configuration names one server,
 * `vta-memory-room` (`<plugin> serve --room --config <c>`, WITH its channel: no `--no-channel`). Its channel pushes each
 * room mention as a `notifications/claude/channel` (channel.rs `notification_for`; `meta.id` the mention's id), and the
 * session answers with `room_reply { mention: <meta.id>, text }` (`RoomReplyParams`: exactly those two). So a stand-in
 * `claude` first on PATH drives it: bin-room-session/claude runs this for the channel flag, and fake-claude.mjs for
 * anything else (a headless room turn, `-p`).
 *
 * Each mention gets ROOM_ANSWER, fake-claude.mjs's neutral acknowledgement (the room session has the mention's text
 * alone, D55/D56), so the driver looks for the same words as on the headless path. The id `room-other:unreadable` is
 * never answered. A session whose server offers no `room_reply` fails each turn (the CONTROL). It runs until a
 * SIGTERM/SIGINT/SIGHUP (the room session ending it) or until its server exits; exit 0, or 1 when the server could not
 * be started or initialized.
 *
 * What it did goes to stdout and to $HOME/classroom-room-session.log.
 *
 * @module e2e/classroom/roomSessionClient
 */
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { firstLine, logger, needTools, SEND_REFUSED, startChannelSession } from "./channelClient.mjs";
import { parseArgs, pickServer, ROOM_ANSWER, ROOM_SERVER, UNREADABLE } from "./fake-claude.mjs";

/** The flag that loads a development channel; its value names the channel (`server:<name>` or `plugin:<name>@<mkt>`). */
export const CHANNELS_FLAG = "--dangerously-load-development-channels";

/**
 * What a room session argv says: fake-claude.mjs `parseArgs` of it with the channel flag and its value taken out
 * (so the value is not read as a prompt), and the channels it loads.
 */
export function parseSessionArgs(argv) {
  const rest = [];
  const channels = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === CHANNELS_FLAG) channels.push(String(argv[++i] ?? ""));
    else if (a.startsWith(`${CHANNELS_FLAG}=`)) channels.push(a.slice(CHANNELS_FLAG.length + 1));
    else rest.push(a);
  }
  return { ...parseArgs(rest), channels };
}

/** Whether an argv is the interactive room session's (it loads a channel), not a headless turn's. */
export const isChannelSession = (argv) => parseSessionArgs(argv).channels.length > 0;

/** One channel event of the room session: a mention answered with ROOM_ANSWER; anything else passed over. */
export async function roomTurn(event, { mcp, tools, say }) {
  if (event.kind === SEND_REFUSED || !/\/room\/mention/.test(String(event.kind ?? ""))) {
    say(`a ${event.kind ?? "kindless"} event: nothing to do`);
    return { action: "none", used: [], answer: "" };
  }
  if (typeof event.id !== "string" || !event.id || event.id === UNREADABLE) {
    say(`mention ${event.seq ?? "?"} cannot be answered (id ${event.id ?? "none"}): passed over`);
    return { action: "none", used: [], answer: "" };
  }
  needTools(tools, ["room_reply"], ROOM_SERVER);
  say(`mention ${event.seq ?? "?"} ${event.id}${event.senderRole ? ` (${event.senderRole})` : ""}`);
  let r;
  try {
    r = await mcp.request("tools/call", { name: "room_reply", arguments: { mention: event.id, text: ROOM_ANSWER } });
  } catch (err) {
    say(`room_reply ${event.id}: refused: ${String(err.rpc?.message ?? err.message).slice(0, 200)}`);
    say("tools used: room_reply");
    return { action: "reply", used: ["room_reply"], answer: ROOM_ANSWER, queued: false };
  }
  const queued = r?.isError !== true;
  const text = (r?.content ?? []).filter((b) => b?.type === "text").map((b) => b.text).join("\n");
  say(`room_reply ${event.id}: ${queued ? "queued" : "refused"} ${firstLine(text)}`);
  say("tools used: room_reply");
  return { action: "reply", used: ["room_reply"], answer: ROOM_ANSWER, queued };
}

/**
 * Start the room session from its argv: the room server its MCP configuration names, with `env` (the session's own)
 * and the configuration's `env`. Answers {@link startChannelSession}'s handle.
 */
export function startRoomSession({ argv, env = process.env, cwd, say = () => undefined, readFile = readFileSync, spawn, timeoutMs } = {}) {
  const args = parseSessionArgs(argv ?? []);
  if (!args.mcpConfig) throw new Error("no --mcp-config: this is not the plugin's room session");
  const server = pickServer(JSON.parse(readFile(args.mcpConfig, "utf8")), ROOM_SERVER);
  say(`room session: channels ${args.channels.join(", ") || "none"}`);
  return startChannelSession({
    command: server.command,
    args: server.args,
    env: { ...env, ...server.env },
    cwd,
    spawn,
    timeoutMs,
    say,
    server: server.name,
    client: "classroom-room-session",
    handle: roomTurn,
  });
}

async function main() {
  const file = process.env.HOME ? path.join(process.env.HOME, "classroom-room-session.log") : null;
  const say = logger((l) => {
    console.log(l);
    if (file) {
      try {
        appendFileSync(file, `${l}\n`);
      } catch {
        /* the log is evidence only */
      }
    }
  }, "room-session-claude");
  let session;
  try {
    session = await startRoomSession({ argv: process.argv.slice(2), say: (l) => say(l) });
  } catch (err) {
    say(`room session failed: ${err.message}`);
    process.exit(1);
  }
  let ending = false;
  const end = async (why) => {
    if (ending) return;
    ending = true;
    say(`room session ending (${why}) after ${session.turns.length} turn(s)`);
    await session.stop(3000);
    process.exit(0);
  };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => end(sig));
  session.mcp.child.on("exit", () => end("its server exited"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
