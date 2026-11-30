/**
 * Step 7.11's emulator walk of agent connect, the pure half: which catalogue states a running app can reach, how, and
 * the pairs file the dated companion is written from (docs/plans/agent-connect-plan.md §7.11; backlog 2, Part R5).
 *
 * The screen catalogue (e2e/lib/agent-connect-screens*.json) says what each state looks like: its marker testID, its
 * words, its canvas frame. It does not say how to get there in a running app, so this file does, per state:
 * - a route: the taps from the app's home to the state's screen, then the manifest's own steps;
 * - or the reason it is not reached here: what it needs that a single emulator with the lab VTA does not have.
 *
 * A state with neither is listed as "no route written", never skipped. A route or reason naming a state no manifest
 * has is an error: the table must follow the catalogue, not drift from it.
 *
 * WRITTEN, NOT YET RUN (2026-11-28). The routes use testIDs read from the source at feat/agent-connect 6ac0d130b and
 * from #1126 (the developer switches). No device has walked them yet; the first run is its own step, one heavy run at a
 * time on the shared Mac.
 *
 * The P1 routes (step 7.17, L19; backlog 4 part 12) are WRITTEN, NOT YET RUN (2026-11-30), from the source at
 * feat/agent-connect bdf797191 (#1204, the P1 views wired; #1177, the "Agents in rooms (P1)" switch). Running them is
 * the lab's row L19.
 *
 * @module e2e/lib/agentConnectWalk
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const BASE_MANIFEST = "agent-connect-screens.json";
const MANIFEST = /^agent-connect-screens(\..+)?\.json$/;

/**
 * The P1 walk (plan §7.17, "the screens of §6 marked P1 walked and screenshotted as step 10a does"; the P1 lab sheet's
 * row L19; backlog 4, part 12). Its routes run only with WALK_P1=1, on the P1 lab below; without it each P1 state is
 * listed as not reached, with what it needs, and the P0 walk is as it was.
 *
 * The lab lane sets the lab up (the sheet's "Lab setup"); the walk checks none of it and a state whose given is missing
 * ends at its route's first wait, recorded with the reason. The rooms are rooms-setup.sh's, found by their label.
 */
export const P1_AGENT = "Notes helper";
/** The label scripts/openvtc/local-vti-stack/rooms-setup.mjs gives a slot's room (createPayload). */
export const p1RoomLabel = (slot) => `P1 lab: ${slot}`;
export const P1_GIVEN = {
  agent: `the owner's agent "${P1_AGENT}" connected (L1), acting as the persona the owner uses in the lab community, with a memory`,
  inRoom: `"${P1_AGENT}" in the room "${p1RoomLabel("open-allowed")}", and the owner a member of that room, listed in Messages`,
  notStatedRoom: `the owner a member of "${p1RoomLabel("open-not-stated")}", listed in Messages, "${P1_AGENT}" not in it`,
};

/** Every manifest in `dir`, the base first by its name, the others in name order (as the jest catalogue reads them). */
export function readManifests(dir, read = (f) => readFileSync(join(dir, f), "utf8"), list = () => readdirSync(dir)) {
  const names = list().filter((f) => MANIFEST.test(f));
  if (!names.includes(BASE_MANIFEST)) throw new Error(`no ${BASE_MANIFEST} in ${dir}`);
  const ordered = [BASE_MANIFEST, ...names.filter((f) => f !== BASE_MANIFEST).sort()];
  return ordered.map((file) => ({ file, ...JSON.parse(read(file)) }));
}

/**
 * The routes from the app's home, as steps. `tap` presses a testID, `type` sets text on one, `wait` waits for one.
 * Each ends on the screen its name says.
 */
export const ROUTES = {
  // The My Agent tab opens on "AI agents" with the switch on (R2, step 7.8).
  aiAgents: [{ tap: "MyAgent" }, { wait: "AgentList" }],
  // "Connect an agent", then the form once the guard has checked the VTA (ConnectAgentChecking passes on its own).
  connectForm: [{ route: "aiAgents" }, { tap: "AgentListConnect" }, { wait: "ConnectAgentForm" }],
  // The form filled in, then Continue: the pairing starts at the VTA and the scanner opens.
  connectScan: [
    { route: "connectForm" },
    { type: "ConnectAgentName", text: "Notes helper" },
    { pressLabel: "Education", within: "MemoryPickerRow" },
    { tap: "ConnectAgentContinue" },
    { wait: "ConnectScan" },
  ],
  // Settings: the tab bar's Settings, as openDeveloperScreen reaches it.
  settings: [{ tap: "Settings" }, { wait: "MyVtaRow" }],

  // P1 (step 7.17, L19; backlog 4 part 12). Each needs the P1 lab of P1_GIVEN and the walk run with WALK_P1=1.
  // The agent's details: its row on "AI agents", picked by its name (AgentRowOpen's label is "<name>, AI agent").
  agentDetails: [
    { route: "aiAgents" },
    { pressLabel: `${P1_AGENT}, AI agent`, within: "AgentRowOpen" },
    { wait: "AgentDetails" },
  ],
  // A lab room from Messages, by the label rooms-setup.sh gives it: the row's label starts "Room <label>" (Rooms.RowLabel
  // and RowLabelIn), then the room's community, last post and time, so it is matched by its start.
  roomOpenAllowed: [
    { tap: "Message" },
    { pressLabelStarts: `Room ${p1RoomLabel("open-allowed")}`, within: "RoomMessageRow" },
    { wait: "RoomDetailsOpen" },
  ],
  roomOpenNotStated: [
    { tap: "Message" },
    { pressLabelStarts: `Room ${p1RoomLabel("open-not-stated")}`, within: "RoomMessageRow" },
    { wait: "RoomDetailsOpen" },
  ],
  // Room info: the room's header opens it.
  roomInfoOpenAllowed: [{ route: "roomOpenAllowed" }, { tap: "RoomDetailsOpen" }, { wait: "RoomInfo" }],
  roomInfoOpenNotStated: [{ route: "roomOpenNotStated" }, { tap: "RoomDetailsOpen" }, { wait: "RoomInfo" }],
  // The members tab: room info's "Members" part.
  roomMembersOpenAllowed: [{ route: "roomInfoOpenAllowed" }, { tap: "RoomInfoMembers" }, { wait: "RoomMembers" }],
  // The owner's agent's sheet: its row in the members tab's Agents section ("<name>, AI agent, Belongs to <owner>").
  ownAgentSheet: [
    { route: "roomMembersOpenAllowed" },
    { pressLabelStarts: `${P1_AGENT}, AI agent`, within: "AgentsSectionRow" },
    { wait: "AgentIdentity" },
  ],
  // The composer's "+": with the switch on and an active agent of the room's persona, it opens the sheet.
  composerPlusNotStated: [{ route: "roomOpenNotStated" }, { tap: "RoomComposerAttach" }, { wait: "ComposerMoreSheet" }],
  // "@no" typed in the open room's composer: the agents in the room whose name or handle holds "no". Typed, never sent.
  mentionTyped: [
    { route: "roomOpenAllowed" },
    { type: "RoomComposerInput", text: "@no" },
    { wait: "MentionSuggestions" },
  ],
  // "Answers other people" turned on in the details: the confirmation opens; nothing is sent until "Turn on".
  answersConfirm: [{ route: "agentDetails" }, { tap: "AnswersOthersSwitch" }, { wait: "AnswersOnConfirm" }],
  // Room info's agent row opens "What it remembers" (the first row: the lab has one agent in the room).
  whatItRemembers: [{ route: "roomInfoOpenAllowed" }, { tap: "AgentRoomRow" }, { wait: "WhatItRemembers" }],
  // The suggestion picked (the first: the lab has one agent in the room): its whole handle in the field, not sent.
  mentionPicked: [{ route: "mentionTyped" }, { tap: "MentionSuggestionRow" }, { wait: "RoomComposerInput" }],
};

/**
 * What a state needs that this walk cannot give it. Each is a fact about the setup, not a judgement of the state.
 */
export const NEEDS = {
  agent: "a connected agent: the pairing harness on the lab (ref-25, step 7.5) on the other end",
  failure: "a failure induced at the VTA or the mediator, which the lab can stage and a plain walk does not",
  transient: "a state the app passes through on its own in about a second; caught only by luck",
  twoAgents: "several agents in different states at once (expired, unreachable, revoked)",
  personas: "a lab VTA with two personas, so the form asks which one",
  p1Lab: "the P1 lab (P1_GIVEN) and WALK_P1=1: a P1 route, not run in the P0 walk",
  settingAllowed:
    "a room whose agents setting Keyring reads as allowed: its communitySetting port answers \"not stated\" for every room today (rooms-setup.sh, fixture deviation 2), so \"Add an agent\" and \"Add my agent\" are off in every room",
  otherMember: "a second member's agent posting in the room (the lab's second Keyring and agent host B)",
  pluginReport: "the plugin's mention report (RM4, keyring/agent/mention-report/1.0), which no plugin sends yet",
  secondAgent: "a second agent of the owner in the room, connected with no memory (AgentRoomRow has no label, so the walk cannot pick it from the first)",
};

/**
 * Per catalogue state: `{ route }` (with the manifest's steps after it), or `{ needs, note? }`. The lab VTA, linked and
 * administered by the phone, is assumed for every route: without it the form shows the not-an-administrator end.
 */
export const REACH = {
  // agent-connect-screens.json (step 7.7)
  "connect-name": { route: "connectForm" },
  "connect-new-memory": { route: "connectForm" },
  "connect-checking": { needs: "transient" },
  "connect-not-administrator": { needs: "failure", note: "a phone whose VTA session is not a full administrator" },
  "connect-vta-too-old": { needs: "failure", note: "a VTA that serves none of the auth/oob versions" },
  "connect-unreachable": { needs: "failure", note: "the VTA unreachable at the guard's check" },
  scan: { route: "connectScan" },
  "scan-paste": { route: "connectScan" },
  number: { needs: "agent" },
  "end-wrong-number": { needs: "agent" },
  "end-expired": { needs: "agent", note: "and 300 seconds without a scan" },
  "end-spent": { needs: "agent" },
  "end-foreign-vta": { needs: "agent", note: "a code from a VTA this phone does not administer" },
  "end-not-a-pairing-code": { needs: "failure", note: "a pasted link that is not a pairing code" },
  "end-grant-refused": { needs: "failure" },
  "end-unsupported": { needs: "failure" },
  "end-rotation-lost-limits": { needs: "failure" },
  "end-handle-collision": { needs: "failure" },
  "end-invalid-choice": { needs: "failure" },
  "end-mediator-closed": { needs: "failure" },
  "end-terminal-refused": { needs: "agent", note: "the terminal declining the pairing" },
  "end-locked": { needs: "agent", note: "three wrong numbers in 60 minutes" },
  approve: { needs: "agent" },
  "approve-no-memory": { needs: "agent" },
  "approve-signals": { needs: "agent" },
  connecting: { needs: "transient" },
  connected: { needs: "agent" },
  list: { needs: "agent" },
  "list-states": { needs: "twoAgents" },
  details: { needs: "agent" },
  "details-drift": { needs: "failure", note: "the agent's entry changed outside Keyring" },
  "details-key-changed": { needs: "agent", note: "the agent moved to another key" },
  "details-expired": { needs: "agent", note: "and 4 hours" },
  "change-memories-widen": { needs: "agent" },
  "change-memories-narrow": { needs: "agent" },
  "contacts-row": { needs: "agent" },
  revoke: { needs: "agent" },
  "revoke-no-rooms": { needs: "agent" },
  "revoke-unreachable": { needs: "failure" },
  "revoke-not-confirmed": { needs: "failure" },
  // agent-connect-screens.delete.json (step 7.16, P1): reached since backlog 4 part 1, with the P1 switch on, from the
  // agent details and from "My VTA"'s home ("Your memories"). Their routes are not written yet, so they are listed as
  // "no route written".
  // agent-connect-screens.u5-acting-as.json (finding 18)
  "connect-acting-as": { needs: "personas" },
  "connect-acting-as-chosen": { needs: "personas" },

  // P1 (step 7.17, L19). A route marked `p1` runs only with WALK_P1=1, its `given` (keys of P1_GIVEN) set up by the lab.
  // agent-connect-screens.answers.json (step 7.14, frames 12 to 16)
  "answers-off": { route: "ownAgentSheet", p1: true, given: ["agent", "inRoom"] },
  "answers-on-confirm": { route: "answersConfirm", p1: true, given: ["agent"] },
  "agent-details-rooms": { route: "agentDetails", p1: true, given: ["agent", "inRoom"] },
  "agent-list-answers": { route: "aiAgents", p1: true, given: ["agent"] },
  "answers-not-offered": { needs: "failure", note: "the plugin's hook check failed (D23); fb answers offered today" },
  "answers-pending": { needs: "failure", note: "the agent unreachable when the setting changes, so the change waits unsent" },
  // agent-connect-screens.members.json (step 7.14, frames 14 and 38 to 40)
  "room-members-agents": { route: "roomMembersOpenAllowed", p1: true, given: ["agent", "inRoom"] },
  "agent-sheet-own": { route: "ownAgentSheet", p1: true, given: ["agent", "inRoom"] },
  "other-agent-verified": {
    needs: "otherMember",
    note: "with a verified delegation record: no service gives useAgentIdentity the reads yet (#1204, T4), so it never answers verified",
  },
  "other-agent-unknown": { needs: "otherMember" },
  "room-members-agents-own-only": { route: "roomMembersOpenAllowed", p1: true, given: ["agent", "inRoom"] },
  // agent-connect-screens.composer.json (steps 7.13 and 7.14, frames 31 to 33)
  "composer-plus": { needs: "settingAllowed" },
  "composer-plus-refused": { route: "composerPlusNotStated", p1: true, given: ["agent", "notStatedRoom"] },
  "composer-mention": { route: "mentionPicked", p1: true, given: ["agent", "inRoom"] },
  "composer-mention-suggestions": { route: "mentionTyped", p1: true, given: ["agent", "inRoom"] },
  // agent-connect-screens.mention.json (step 7.14)
  "agent-chat-mention": { needs: "pluginReport" },
  "agent-chat-mention-replied": { needs: "pluginReport" },
  // agent-connect-screens.rooms.json (step 7.13, frames 34 to 37)
  "room-agents": {
    route: "roomInfoOpenAllowed",
    p1: true,
    given: ["agent", "inRoom"],
    note: "today \"Add an agent\" is off with the not-stated line, where frame 37 draws it on (NEEDS.settingAllowed)",
  },
  "agent-picker": { needs: "settingAllowed", note: "and two agents of the persona addable to the room" },
  "add-to-room": { needs: "settingAllowed" },
  "add-to-room-no-widen": { needs: "settingAllowed", note: "and the agent already in another room of the persona" },
  "add-to-room-not-addable": { needs: "settingAllowed", note: "and the agent leaving the addable list before the press" },
  "add-to-room-refused": { needs: "settingAllowed", note: "and the VTA refusing the update" },
  "what-it-remembers": { route: "whatItRemembers", p1: true, given: ["agent", "inRoom"] },
  "what-it-remembers-none": { needs: "secondAgent" },
  "room-agents-setting-not-stated": { route: "roomInfoOpenNotStated", p1: true, given: ["agent", "notStatedRoom"] },
};

/**
 * App screens the walk visits that no manifest lists. Step 7.11 asks for every screen in the app, and a screen not in
 * §6's catalogue is listed as such, with its frame where one exists.
 */
export const EXTRAS = [
  { id: "ai-agents-empty", route: "aiAgents", marker: "AgentList", frame: null, why: "the list with no agent yet: frame 12 draws agents" },
  { id: "settings-my-vta", route: "settings", marker: "MyVtaRow", frame: "20-settings.png", why: "the My VTA row, frame 20" },
];

/** Expand a route's `{ route }` steps into plain steps, refusing a cycle or an unknown route. */
export function expandRoute(name, routes = ROUTES, seen = []) {
  if (seen.includes(name)) throw new Error(`route cycle: ${[...seen, name].join(" > ")}`);
  const steps = routes[name];
  if (!steps) throw new Error(`no route named ${name}`);
  return steps.flatMap((s) => ("route" in s ? expandRoute(s.route, routes, [...seen, name]) : [s]));
}

/**
 * The walk's plan, in the manifests' order then the extras: per state, `walk` with its steps, or `notReached` with the
 * reason. Throws when the table names a state no manifest has. A P1 route (`p1`) is walked only with `{ p1: true }`
 * (WALK_P1=1); without it the state is not reached, and says what it needs.
 */
export function planWalk(manifests, reach = REACH, extras = EXTRAS, routes = ROUTES, { p1 = false } = {}) {
  const states = manifests.flatMap((m) => m.states.map((s) => ({ ...s, manifest: m.file })));
  const known = new Set(states.map((s) => s.id));
  const stale = Object.keys(reach).filter((id) => !known.has(id));
  if (stale.length) throw new Error(`the walk names states no manifest has: ${stale.join(", ")}`);
  const plan = states.map((s) => {
    const r = reach[s.id];
    const base = {
      id: s.id,
      manifest: s.manifest,
      marker: s.marker,
      frame: s.frame ?? null,
      kit: s.kit ?? null,
      noKit: s.noKit ?? null,
    };
    if (!r) return { ...base, status: "notReached", reason: "no route written for this state yet" };
    if (r.needs) {
      if (!NEEDS[r.needs]) throw new Error(`unknown need ${r.needs} for ${s.id}`);
      return { ...base, status: "notReached", reason: NEEDS[r.needs] + (r.note ? ` (${r.note})` : "") };
    }
    const given = (r.given ?? []).map((g) => {
      if (!P1_GIVEN[g]) throw new Error(`unknown given ${g} for ${s.id}`);
      return P1_GIVEN[g];
    });
    // Expanded either way, so a P1 route naming a missing route fails the plan in the P0 walk too.
    const steps = [...expandRoute(r.route, routes), ...(s.steps ?? [])];
    if (r.p1 && !p1) return { ...base, status: "notReached", reason: [NEEDS.p1Lab, ...given].join("; "), p1: true };
    return { ...base, status: "walk", steps, ...(r.p1 ? { p1: true, given, note: r.note ?? null } : {}) };
  });
  for (const e of extras) {
    plan.push({
      id: e.id,
      manifest: null,
      marker: e.marker,
      frame: e.frame,
      kit: null,
      status: "walk",
      steps: expandRoute(e.route, routes),
      extra: e.why,
    });
  }
  return plan;
}

/**
 * The lab leg's walk (e2e/lab-agent-connect, part 3): after the pairing, on the lab VTA, without the local lab community
 * until it is online. On top of the plan above:
 * - with an agent paired, the states it makes reachable get routes (PAIRED_REACH);
 * - a state that needs the community is planned as `waits`, never walked and never passed. That is a room (every P1
 *   room manifest and the revoke sheet's rooms line), two personas, and, while the phone holds no persona, every state
 *   behind "Connect an agent", since a phone gets a persona only by joining a community.
 */
export const LAB_COMMUNITY_WAITS = "waits on the local lab community";

/** The manifests whose every state is about a community: its rooms, or the personas joining one gives. */
export const COMMUNITY_MANIFESTS = {
  "agent-connect-screens.rooms.json": "a room in the community (step 7.13)",
  "agent-connect-screens.members.json": "a room's members in the community (step 7.14)",
  "agent-connect-screens.mention.json": "a mention in a room of the community (step 7.14)",
  "agent-connect-screens.answers.json": "\"Answers other people\", which is about the community's rooms (step 7.14)",
  "agent-connect-screens.composer.json": "a room's composer in the community (steps 7.13 and 7.14)",
  "agent-connect-screens.u5-acting-as.json": "two personas, each from joining a community",
};

/** Single states of other manifests that need the community. */
export const COMMUNITY_STATES = {
  revoke: "an agent in a room of the community (the revoke sheet's rooms line)",
};

/** Why a state behind "Connect an agent" waits while the phone holds no persona. */
export const NO_PERSONA = "a persona on the phone, which comes only from joining a community (companion 2026-11-28-al-2, finding 8)";

/** Routes to what one paired agent makes reachable, from the app's home. */
export const PAIRED_ROUTES = {
  agentList: [{ route: "aiAgents" }, { wait: "AgentRow" }],
  agentDetails: [{ route: "agentList" }, { tap: "AgentRowOpen" }, { wait: "AgentDetails" }],
  revokeSheet: [{ route: "agentDetails" }, { tap: "AgentDetailsRevoke" }, { wait: "RevokeAgentSheet" }],
  agentChat: [{ route: "agentDetails" }, { tap: "AgentDetailsMessage" }, { wait: "AgentChat" }],
  contacts: [{ tap: "Contacts" }, { wait: "AgentContactCard" }],
};

/** The states one paired agent makes reachable, with no room and no failure staged. */
export const PAIRED_REACH = {
  list: { route: "agentList" },
  details: { route: "agentDetails" },
  "revoke-no-rooms": { route: "revokeSheet" },
  "contacts-row": { route: "contacts" },
  "agent-chat": { route: "agentChat" },
};

/** Whether route `name` passes through route `target`. */
export function routeUses(name, target, routes) {
  if (name === target) return true;
  return (routes[name] ?? []).some((s) => "route" in s && routeUses(s.route, target, routes));
}

/**
 * The lab leg's walk plan: `planWalk` with the paired routes when `paired`, and every state that needs the community
 * marked `waits` when `community` is false. `persona` false: the phone holds no persona, so the connect states wait too.
 */
export function planLabWalk(manifests, { paired = false, persona = true, community = false } = {}) {
  const routes = { ...ROUTES, ...PAIRED_ROUTES };
  const reach = paired ? { ...REACH, ...PAIRED_REACH } : REACH;
  return planWalk(manifests, reach, EXTRAS, routes).map((p) => {
    const r = reach[p.id];
    const needsPersona = (r?.route && routeUses(r.route, "connectForm", routes)) || r?.needs === "agent" || r?.needs === "personas" || p.id in PAIRED_REACH;
    const why = COMMUNITY_MANIFESTS[p.manifest] ?? COMMUNITY_STATES[p.id] ?? (persona === false && needsPersona ? NO_PERSONA : null);
    if (why && !community) {
      const { steps: _steps, ...rest } = p;
      return { ...rest, status: "waits", reason: `${LAB_COMMUNITY_WAITS}: ${why}` };
    }
    return p;
  });
}

/** The pairs file the dated companion is written from: one row per state, walked or not, never fewer. */
export function pairsFile(plan, results, { platform, appCommit, planCommit, date, p1 = false }) {
  const byId = new Map(results.map((r) => [r.id, r]));
  const rows = plan.map((p) => {
    const r = byId.get(p.id);
    let outcome =
      p.status === "notReached" ? `not reached: ${p.reason}` : p.status === "waits" ? p.reason : r ? r.outcome : "walk stopped before it";
    // A walked P1 state says what the lab gave it, so a failure reads against its setup.
    if (p.status === "walk" && p.given?.length) outcome += `; given: ${p.given.join("; ")}`;
    if (p.status === "walk" && p.note) outcome += ` (${p.note})`;
    const shot = r?.screenshot ?? "";
    const frame = p.frame ?? "(no frame)";
    const kit = p.kit ?? "(no kit mockup)";
    const extra = p.extra ? ` (not in the catalogue: ${p.extra})` : "";
    return `| ${p.id}${extra} | ${frame} | ${kit} | ${shot} | ${outcome} |`;
  });
  return [
    `# Agent connect, step 7.11${p1 ? " and P1 (7.17, L19)" : ""} walk: ${platform}, ${date}`,
    "",
    `App ${appCommit}; plan ${planCommit}. Every difference between a screenshot and its frame and kit mockup needs a`,
    "disposition (fixed, mockup updated, or accepted) in the dated companion; this file only pairs them.",
    "",
    "| State | Frame | Kit mockup | Screenshot | Outcome |",
    "|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}
