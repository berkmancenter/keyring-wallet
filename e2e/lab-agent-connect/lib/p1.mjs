/**
 * The P1 hook (part 4): the P1 rows need the local lab community, Keyring's local VTI stack
 * (scripts/openvtc/local-vti-stack: up.sh, community-setup.sh) with the P1 lab's five rooms (rooms-setup.sh). This is
 * the step that uses them, and it is **off** until `LAB_COMMUNITY` names the community: the VTC DID of the lab
 * community, the one `$LAB_STACK_DIR/stack.env` records as `VTC_DID`. Off, every hook step is recorded as skipped,
 * with the reason below, and the walk's community rows wait on it.
 *
 * On, it:
 * 1. checks the stack names that community, and is the lab's (never `~/vti-stack`, the live shared stack; never the
 *    Farm), and is healthy (`stack-health.sh`, which reports and heals nothing);
 * 2. prints rooms-setup.sh's own plan (`--dry-run`: contacts nothing, writes nothing);
 * 3. runs rooms-setup.sh, at the terminal: a room it has to create needs the admin's passkey gesture, which it asks
 *    for. A re-run finds each room again by its tag and asks for nothing;
 * 4. reads `$LAB_STACK_DIR/rooms.json`, requires all five slots, and hands the community to the walk
 *    (`WALK_COMMUNITY=1`), so the community's rows are walked, or listed with their reason, instead of waiting.
 *
 * It does not start the stack, join the phone to the community or offer members a place in the rooms: those stay the
 * lab's own steps (the stack's README; the P1 lab sheet). Pure here; legRun.mjs runs the effects.
 *
 * @module e2e/lab-agent-connect/lib/p1
 */
import { join } from "node:path";

import { farmHostsIn } from "./guards.mjs";

/** Why the hook is off. */
export const P1_OFF = "the P1 hook is off: LAB_COMMUNITY is not set (Keyring's local lab community is not online yet)";

/** The five rooms rooms-setup.sh makes (rooms-setup.mjs, SLOTS). */
export const ROOM_SLOTS = ["open-allowed", "attributed-allowed", "private", "open-not-allowed", "open-not-stated"];

/** Whether the hook is on. */
export const p1On = (p1) => Boolean(p1?.community);

/** Why the hook's settings cannot be used. Off is not a problem: it is a skip. */
export function p1Problems(p1, home) {
  if (!p1On(p1)) return [];
  const out = [];
  if (!/^did:[a-z0-9]+:\S+$/.test(p1.community)) out.push(`LAB_COMMUNITY is not a DID: ${p1.community} (it names the community by its VTC DID)`);
  if (!p1.stackDir) out.push("LAB_STACK_DIR is not set: the lab stack's directory, the one its up.sh ran with");
  else if (!p1.stackDir.startsWith("/")) out.push(`LAB_STACK_DIR is not an absolute path: ${p1.stackDir}`);
  else if (p1.stackDir.replace(/\/+$/, "") === join(home, "vti-stack")) out.push(`LAB_STACK_DIR is ${p1.stackDir}, the live shared stack's directory, not a lab's`);
  return out;
}

/** `KEY=value` lines of a stack.env, as an object. */
export function parseStackEnv(text) {
  const out = {};
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

/** Why the stack is not the community LAB_COMMUNITY names, or reaches the Farm. */
export function stackProblems(p1, env, farm) {
  const out = [];
  if (!env.VTC_DID) out.push(`${p1.stackDir}/stack.env names no VTC_DID: run the stack's up.sh`);
  else if (env.VTC_DID !== p1.community) out.push(`${p1.stackDir}/stack.env names the community ${env.VTC_DID}, not LAB_COMMUNITY=${p1.community}`);
  const hosts = farmHostsIn(Object.values(env).join("\n"), farm.hosts);
  if (hosts.length) out.push(`${p1.stackDir}/stack.env reaches the Farm (${hosts.join(", ")}): the hook uses only the local lab`);
  return out;
}

/** Why rooms.json does not give the walk its community: another community, incomplete, or a slot missing. */
export function roomsProblems(rooms, community) {
  if (!rooms || typeof rooms !== "object") return ["rooms.json is missing or not JSON"];
  const out = [];
  if (rooms.community !== community) out.push(`rooms.json is for ${rooms.community ?? "no community"}, not ${community}`);
  if (rooms.complete !== true) out.push("rooms.json says the rooms are not complete (rooms-setup.sh stopped part way)");
  const have = new Set((rooms.rooms ?? []).filter((r) => r?.roomId).map((r) => r.slot));
  const missing = ROOM_SLOTS.filter((s) => !have.has(s));
  if (missing.length) out.push(`rooms.json has no room for ${missing.join(", ")}`);
  return out;
}

/** Why the hook is skipped on a farm target: its community is the local lab's, and a farm run's is the runner's C. */
export const P1_FARM = "the P1 hook is the local lab community's: a farm target walks against the runner's community C";

/** The hook's steps, before the walk. Each is skipped, with P1_OFF, while the hook is off, and on a farm target. */
export function p1Steps(s, repo) {
  const stack = join(repo, "scripts", "openvtc", "local-vti-stack");
  const skip = () => (s.target?.kind === "farm" ? P1_FARM : p1On(s.p1) ? undefined : P1_OFF);
  const env = { STACK_DIR: s.p1.stackDir || "<LAB_STACK_DIR>" };
  return [
    {
      id: "p1-stack",
      title: "the P1 hook: the local lab community LAB_COMMUNITY names, at LAB_STACK_DIR, and its stack healthy",
      phase: "leg",
      skip,
      effect: "p1Stack",
      describe: () => [
        ...(p1On(s.p1) ? [`on: LAB_COMMUNITY=${s.p1.community}, LAB_STACK_DIR=${s.p1.stackDir || "(not set)"}`] : []),
        "reads $STACK_DIR/stack.env: its VTC_DID must be LAB_COMMUNITY, and no URL the Farm",
      ],
      cmds: [{ cmd: join(stack, "stack-health.sh"), args: [], cwd: stack, env }],
    },
    {
      id: "p1-rooms-plan",
      title: "the P1 rooms: rooms-setup.sh's own plan (--dry-run: contacts nothing, writes nothing)",
      phase: "leg",
      skip,
      build: () => ({ cmds: [{ cmd: join(stack, "rooms-setup.sh"), args: ["--dry-run"], cwd: stack, env }] }),
    },
    {
      id: "p1-rooms",
      title: "the P1 rooms: rooms-setup.sh at the terminal (a room it creates asks for the admin's passkey gesture), then rooms.json read",
      phase: "leg",
      skip,
      effect: "p1Rooms",
      describe: () => ["then: $STACK_DIR/rooms.json for LAB_COMMUNITY, complete, with all five slots; the walk gets WALK_COMMUNITY=1"],
      cmds: [{ cmd: join(stack, "rooms-setup.sh"), args: [], cwd: stack, env, timeoutMin: 30 }],
    },
  ];
}
