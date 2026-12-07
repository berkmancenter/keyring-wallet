# 2026-12-07 — Layered room read access for agents: one grant description, enforced by the plugin now and by the VTA later

Companion to [`../agent-connect-plan.md`](../agent-connect-plan.md). Not revised afterwards.

This is a proposal from Brendan's side (written by bam): it edits no section of the plan and adds only its row to the
plan's review index (plan §12). It proposes design text, decisions and tiered steps; Alberto, as the plan's owner,
assigns the real decision and step numbers when he applies it. Decisions are written `D-new-1` to `D-new-8` because
other open work also claims numbers (the highest in the plan at the baseline is D71). It was synced on 2026-12-07 with
[`2026-12-07-al-46.md`](./2026-12-07-al-46.md), which narrowed D71 to the owner's own mention in a room turned on (row 89 of the
review index); each decision below is marked against it in section 8. The plan was read at
`origin/feat/agent-connect` `6745fcca4`, the plugin (`vta-agent-memory`) at `origin/integration/agent-connect`
`264ce02`, VTI at `origin/main` `ca2cff429` (2026-12-06). A VTI design note proposed alongside this document (the
"VTI companion note", `docs/05-design-notes/data-rooms-agent-read-limits.md` in VTI) takes up the section "Asks of the
VTA/VTC (optional strengthening)" (section 7 of this document; the VTA-side proposal is
[OpenVTC/verifiable-trust-infrastructure#3130](https://github.com/OpenVTC/verifiable-trust-infrastructure/pull/3130))
and numbers its own decisions D1 to D5 for VTI's maintainers; section 7 cites them as "VTI note D1" and so on. Its layers 1, 2 and 3 are this document's VTA layers (a),
(b) and (c).

## Summary
<!-- plan-part: human -->

> **Human part: for people deciding and reviewing.** What was concluded and what it
> asks for. The findings below are authoritative; if the two disagree, the findings win.

An agent in a room can answer "@agent what is the homework?" only if it may read that room's recent posts. D69 and
D71 (as narrowed by `2026-12-07-al-46.md`) already allow this, for the owner's own mention only, behind the owner's
per-room switch "Read recent posts here" and a notice to the room; any other member's mention gets the mention alone,
and other questions about a room's posts are answered in the owner's private chat. This
document makes that grant **one shared description**, defined once: which room, the scope (`recentPosts`), the
window (at most 20 posts, 1000 characters each, 12 KiB in all), a start (the notice's time), an end time (default
7 days; 1 day and "until I turn it off" also offered) and who granted it. Keyring writes the room notice and its own
screens from that description. The agent's plugin enforces it, and sends the same description when it asks the VTA
for a read credential for the room. The VTA holds what it can in three layers: (a) which rooms, already possible
today when Keyring writes the agent's room list on the VTA; (b) until when, a small VTA change; (c) nothing older
than the notice, an optional host check. Nothing built in Keyring or the plugin changes when a VTA layer arrives;
the grant is only made stronger, and Keyring says per grant what holds it, from "The agent follows these limits"
to "Enforced by your VTA: which rooms and until when". The number of messages stays the agent's limit.

Around the grant: the room's governance sets a ceiling (Not allowed / See mentions only, the default when unset /
May read recent messages), any member may keep their own posts out, a headless turn handles one room only, the phone
shows "What it read in this room", and the owner's 1:1 `memory_recall` search of offered rooms follows the same
switch. Anything older (an old Keyring or an old plugin) falls back to mentions only. All of it is built after the
Wednesday 2026-12-09 demo. The document says plainly what revoke can and cannot do, and what stays unsolved
(what a model provider keeps, a hostile host faking an owner's mention, memories already saved).

It asks Alberto to accept D-new-1 to D-new-8 (Brendan has chosen them, recommendation first in section 8), and the owners to
decide one question that only they can (section 8.9, minors in school rooms). It asks nothing of VTI that this design needs
in order to ship; section 7 lists the optional asks for Glenn, aligned with the VTI companion note.

```mermaid
flowchart LR
  G["Grant description (room, recentPosts, window, notBefore, endsAt, grantor)"]
  K["Keyring: notice, switch, label, read log, agent's room list"]
  P["Plugin: enforces window and end, one room per turn"]
  V["VTA: (a) only listed rooms, (b) end time, later"]
  H["Room host"]
  G --> K
  G -->|"room offer 1.4"| P
  K -->|"room list, end time (later the floor) on the agent's entry"| V
  P -->|"present request carries the grant under ext"| V
  V -->|"read leaf"| P
  P -->|"list records"| H
  H -.->|"(c) optional: nothing older than the notice"| P
```

*Caption: the same grant description flows from Keyring to the plugin and on to the VTA; each layer enforces what it
can, and the plugin filters regardless of what the VTA does.*

<!-- plan-part: precision -->

> **Precision part: for implementers and agents.** Each finding with its evidence,
> the position it supersedes and the plan sections it changes. A bare `section n` means
> the plan's section n.

## 1. Context, scope and how this document was made

### 1.1 What is already decided

- **D69** (Alberto, 2026-12-06): an owner's mention comes with the room's recent posts only where the owner turned on
  "Read recent posts here" for that agent; off by default; a notice (`agentRecentPosts`) to the room first; carried
  in room offer 1.3 as `recentPosts`. Window: at most 20 posts, each cut to 1000 characters, at most 12 KiB with one
  mention, nothing written before the notice. Built in the plugin (PR #121 and follow-ups, on the integration branch,
  in no release); not built in Keyring.
- **D71** (Alberto, 2026-12-07; narrowed by him the same day, `2026-12-07-al-46.md`, row 89): amends D56: the room-only
  session may read the recent posts of the mentioned room **only for the owner's own mention, and only in a room where the
  owner turned on "Read recent posts here"** (D69's window), read-only, never another room's, fenced as data, bounded;
  D55 unchanged (no memories in rooms). **A mention by anyone else, or the owner's mention in a room not turned on, gets
  the mention only (D56)**, whatever "Answers other people" says. **Other questions about a room's posts are answered in
  the owner's private agent chat**, through `memory_recall` over the offered rooms and `memory_get`. The plugin's
  maintainers' condition for D69 is that members' posts reach the owner's model provider only with a per-room opt-in and
  a notice; this document keeps within it. Its first version, written against D71 as first recorded (the read for any
  mention, `2026-12-07-al-45.md`), is superseded by this reading.
- **D52/D53**: the agent reads and writes a room by contacting the host directly with a leaf minted by
  `rooms/keys/present`, within fixed bounds, polling. **D54**: in an open room the owner gate takes the host's
  `createdBy` as a record's author.

### 1.2 What Brendan decided after the design review (2026-12-07, in chat with BAM's coordinating session)

Build D69 as designed (Option A, section 5.1) with: an end time (default 7 days; 1 day and "until I turn it off"); a
room-level ceiling set by the room's governance (Not allowed / See mentions only, the default when unset / May read
recent messages) with member opt-out; one room per headless turn; a "What it read in this room" log; the 1:1
`memory_recall` room search gated by the same switch; all of it after the Wednesday 2026-12-09 demo. Minors and
teachers in school rooms stay "See mentions only" by default until the owners set a policy (an open question, section 8.9).
New requirement: a **layered** design, one shared grant description enforced by the plugin now and by the VTA later
(section 3, section 4).

These widen D69 (the ceiling, the end time, the gate on `memory_recall`), so they need Alberto's agreement as plan
owner (section 8).

### 1.3 Scope and non-goals

- In scope: open-tier rooms the owner has offered to the agent (Keyring offers agents open-tier rooms only, and the
  plugin refuses other tiers as `TierNotOffered`); the room session's window (D69/D71); the 1:1 `memory_recall` path
  over offered rooms; Keyring's switch, ceiling, notice, label and log; the plugin's enforcement; optional VTA asks.
- Non-goals: sealed-tier rooms (an agent holds no `roomOpen`, D5, D53); a per-question approval card (Option B, section 5.2,
  deferred); any VTI change needed to ship (section 7 is optional strengthening); the Wednesday demo.
- Non-claims: this design does not make a model provider forget, does not stop a modified agent that the VTA still
  lets mint read leaves, and does not make other members' consent cryptographic. section 6 states what each layer enforces.

### 1.4 Investigated vs assumed

Investigated (code and docs at the commits above): the room session's tools (`ROOM_TOOLS = ["room_inbox",
"room_reply"]`, `src/room_server.rs:43`); the window bound `MAX_RECENT = 20` (`src/connect/room_recent.rs:62`); the
offer's `recentPosts` read strictly as boolean `true` (`src/connect/room_offer.rs:93`); the envelope rule "major 1,
any minor; a higher minor may add members" (`src/connect/envelope.rs:13`) and heartbeat 1.1 (`:47`); the 1:1 recall
bound `MAX_ROOM_RECORDS = 256` (`src/rooms.rs:66`); Keyring's strict reading of the room record's `agents` member,
where anything but `allowed`/`notAllowed` is `notStated` and counts as no
(`packages/core/src/modules/connected-agents/rooms/communitySetting.ts:15-23`), and that no field marks a room as the
person's own (same file, header); VTI's `rooms/keys/present/0.2` request and leaf (section 2.3); the room host's checks on a
read leaf (section 2.3); VTI's discovery task, the ACL entry's room list and where a read is checked (section 2.3). The plugin facts were read
by BAM's design review at `ea98b8f` and the cited lines re-read at `264ce02`. The VTI facts were read at `main`
`18ef6e34e` and re-read, with every VTI line cited here, at `origin/main` `ca2cff429` (2026-12-06) by a separate
read-only investigation for this document and the VTI companion note.

Assumed (each marked **Assumption:** where used, collected in section 9): the file name and placement of this document; the
grant's signature; the ceiling's record member; the capability member in the heartbeat; the shape of the VTA-side
announcement; that Keyring's admin session may set the agent entry's room list.

Nothing was run live; no claim here is a lab measurement.

## 2. Current state, restated from the design review

### 2.1 What a room session gets

`serve` polls each offered room's host with a `read` leaf from `rooms/keys/present` (D53); the first poll is a
baseline that reads no bodies. Mentions of the agent are queued to `connect-room-inbox.jsonl`. The room-only session
(D56), interactive or a headless `claude -p` turn started by `serve` (D70, at most 12 turns an hour, 180 s timeout),
runs with only the room server, no other tools, no memory at start. For the **owner's** mention only, the room's
window (posts kept since the room was turned on) is shown before it, each post fenced with its author and the host's
time. Another member's mention never gets the window. The switch is read when the event is shown, so a room turned
off after queuing shows the mention alone.

Keyring sends room offer 1.2, which has no `recentPosts`, so today every room is "mentions only" in practice.

### 2.2 Gaps the design review found

1. **The 1:1 path reads whole rooms.** In the owner's chat session, `memory_recall` adds every offered room as a
   source and lists up to 256 records from its host, ranked with personal memories; there is no switch and no
   notice. The plan already says so (plan §3.13, "The agent already reads the whole room"). Members' consent is therefore
   already engaged by that path, and a notice that says "can read recent posts" would understate it.
2. **Several rooms in one turn.** In a headless turn `room_inbox` returns pending events from every room, each with
   its own window, and the turn is told to answer each. `room_reply` routes to the right room, but only an
   instruction keeps room A's posts out of the text written for room B. D71 asks that posts read for one room's
   mention do not reach a reply in another; today that is an instruction, not a structure.

### 2.3 What the VTA and the host do today (read in VTI, commits in section 1.4)

- `rooms/keys/present` is routed at version 0.2 only (`vta-service/src/trust_tasks/mod.rs:3675`). The request is
  `{ roomId, action: "read"|"write"|"curate"|"admin", ext? }` with `additionalProperties: false`
  (`vti-specs-rooms/trust-tasks/rooms/keys/present/0.2`), so an unknown top-level member is refused as
  `malformedRequest` (`vti-trust-task-server/src/reject.rs:25-36`). `ext` is an object whose keys are reverse-DNS
  names; the handler reads only the room and the action (`vta-service/src/trust_tasks/room_keys.rs:59-103`), so
  content under `ext` is accepted and not acted on.
- It is gated by the `roomPresent` capability (`room_keys.rs:64`), then by **the agent's ACL entry's room list**: an
  entry can carry an allow-list of rooms, `ext["org.openvtc.rooms"]` on `acl/grant/0.3` and `acl/update/0.3`, and
  `present` refuses a room outside it with `permissionDenied`, read from the stored entry on every call
  (`require_room_in_scope`, `vta-service/src/operations/room_member.rs:121-146`; `AclEntry::may_present_in`,
  `vti-common/src/acl/mod.rs:1119`; released in vta-service 0.93.0, `vta-service/CHANGELOG.md:1355`): absent is every
  room, an array is only those rooms, an empty array is none. Keyring does not write this list yet; section 4.2 adds
  it. Then the VTA looks for a persona the caller may act as that holds the room's credentials
  (`room_oracle.rs:168-230`).
- The leaf confers one action, is bound to the authenticated caller's DID, and lives a fixed 4 hours
  (`PRESENTATION_LIFETIME`, `vta-service/src/operations/room_oracle.rs:82`, `:386-409`). It carries no record range,
  version floor, start time or count.
- **The room host, not the VTA, checks a read.** `list_records` and `get_record` authorize the presented chain
  (`vti-rooms-host/src/records.rs:309-470`, `vti-rooms/src/authz.rs:422`); the host code is shared by `room-host`
  and `vtc-service`. A limit that is enforced on reads therefore needs a member in the leaf **and** a host check, as
  purposes were added (VTI-ACL-110: credential member, chain rule, VTA writes it, hosts check it).
- A record carries `version` (monotonic per room, moved by every curation), `createdAt` (host time of the record's
  first version in unix seconds, kept across curations, absent on records stored before hosts kept it; `created_at`
  in the code) and its author (`vti-rooms/src/lib.rs:501-580`). A "nothing before the notice" floor is sound on
  `createdAt`, not on `version`.
- Withdrawal is by removing the ACL entry, which stops future mints (`docs/02-vta/data-rooms.md:1016-1018`); a
  host's revocation list can refuse a subject (`vti-rooms/src/revocation.rs:87-141`, `data-rooms.md:914-919`).
- The VTA lists the task Type URIs it serves through `trust-task-discovery/0.4`, derived from its dispatch table
  (`vta-service/src/trust_tasks/mod.rs:586-604`, `discovery.rs`); a host advertises its limits in `rooms/info/0.5`.
  A new task version is therefore visible to a client without a new mechanism.

## 3. The grant description (defined once)

### 3.1 Shape

A JSON object, `keyring/agent/room-read-grant/1.0`, carried inside the room offer and, later, the present request.
The VTI companion note shows the same object, with the same example values:

```json
{
  "type": "keyring/agent/room-read-grant/1.0",
  "grantId": "6f1c2a9e-4b7d-4c1e-9a53-2f8d0b7e1c44",
  "room": "did:webvh:…:room-b",
  "agent": "did:key:…",
  "grantor": "did:webvh:…:owner-persona",
  "scope": "recentPosts",
  "window": { "maxPosts": 20, "maxChars": 1000, "maxBytes": 12288 },
  "notBefore": "2026-12-07T10:00:00Z",
  "notBeforeVersion": 412,
  "endsAt": "2026-12-14T00:00:00Z",
  "issuedAt": "2026-12-07T10:00:05Z",
  "proof": "…"
}
```

| Member | Type | Meaning |
|---|---|---|
| `type` | string | `keyring/agent/room-read-grant/1.0` |
| `grantId` | string, UUID v4 | this grant; a changed grant (new end time, off) is a new `grantId`, and the newest offer wins |
| `room` | string, DID | the room's DID (its `roomId`) |
| `agent` | string, DID | the agent's DID (K_a), the DID the VTA authenticates as the caller |
| `grantor` | string, DID | the owner's persona in that room, a persona the owner's VTA holds |
| `scope` | string | one value now, `recentPosts`; a reader that does not know a scope treats the grant as absent |
| `window` | object of three integers | `maxPosts` (at most 20), `maxChars` per post (at most 1000), `maxBytes` in all (at most 12288 = 12 KiB); values may be lower than D69's bounds, never higher, and a reader caps each at D69's bound |
| `notBefore` | string, RFC 3339 UTC, whole seconds | the host `createdAt` of the room's `agentRecentPosts` notice record; nothing whose host `createdAt` is earlier enters the window, and a record without `createdAt` is left out |
| `notBeforeVersion` | integer | the host `version` of that notice record; informative only, because curation moves a record's version (section 2.3) |
| `endsAt` | string, RFC 3339 UTC, or `null` | the end time; compared to the reader's own clock with no grace; `null` only when the owner chose "Until I turn it off" |
| `issuedAt` | string, RFC 3339 UTC | when Keyring wrote the grant |
| `proof` | string | the grantor's signature (section 3.3) |

Where Keyring could not write the notice (a room whose profile does not list `kind`, plan §11 Q16(b)), Keyring offers
no switch, so no grant exists without a `notBefore`.

### 3.2 Who uses it, and how

| Layer | Uses the description to |
|---|---|
| Keyring | draw the confirm sheet, the room notice, the header badge, the Room info line, the label (section 4.5) and the read log; send it in room offer 1.4 |
| Plugin | keep and show the window only within it; stop at `endsAt`; send it with the present request when the VTA announces support |
| VTA and host (section 4.3, section 7) | (a) refuse rooms not on the agent's list (VTA 0.93.0 or later, once Keyring writes the list); (b) end leaves at `endsAt` (small change); (c) refuse records older than `notBefore` (optional) |

The notice record (`agentRecentPosts`) carries `{ agent, grantId, scope, window, endsAt, state }` from the same
object, so what members read and what the agent enforces cannot drift. The plugin still never reads the notice to
decide (D69, plan §11 Q16).

### 3.3 Signature

**Assumption:** the grant is signed as the grantor persona (a persona the owner's VTA holds; the VTI companion
note states the same assumption), over the JCS-canonical object without `proof`, so both the plugin and a VTA can check that the owner
wrote it. Fallback (same tier): signed with the key of the administrator that created the agent's ACL entry (the key
that signs the chat identity introduction the agent already accepts, D51), checked against the entry's
`createdBy`. Either way the signature makes the grant evidence of the owner's intent, not a bound on its own: the
bounds that hold whether or not the agent sends it are the owner-set limits on the entry (section 4.3).

## 4. The layers

### 4.1 Mentions only (today, and every fallback)

The room session sees only mentions of the agent. This is what any combination without a valid grant does.

### 4.2 Keyring and the plugin (shipped by this design; includes VTA layer (a))

- Keyring sends room offer **1.4**, with `readGrant` (section 3.1) and `recentPosts: true`, **only to a plugin that
  announced** `roomReadGrant` (section 4.4). To any other plugin it sends no `recentPosts`.
- The new plugin turns the window on only for a valid `readGrant` (known scope, matching room and agent, valid
  proof, `endsAt` not passed). `recentPosts: true` without a valid `readGrant` is off. This changes how the plugin
  reads D69's offer 1.3: since #121 (on the integration branch, in no release) the plugin turns the window on for
  `recentPosts: true` alone (`src/connect/room_offer.rs:93-94`). No Keyring sends `recentPosts` (Keyring sends offer
  1.2), so nothing in use changes.
- It checks `endsAt` when an event is shown and when the window is kept, so an end time takes effect with the phone
  offline.
- Keyring keeps the agent's ACL entry room list (`ext["org.openvtc.rooms"]`, section 2.3) equal to the rooms offered
  to that agent, updating it with `acl/update/0.3` on every offer and withdrawal, on a VTA at 0.93.0 or later. "Which
  rooms" is then enforced by the VTA, for every client holding the agent's key. **Assumption:** Keyring's admin
  session may update the entry it created at pairing. Fallback (same tier): the owner runs `pnm acl rooms`, same
  effect; on an older VTA, "which rooms" stays the plugin's (D52). If Keyring's own entry is ever room-scoped,
  VTI-ACL-053 also bounds the end times it can write (a granter cannot write a later or absent end time than its
  own); probably moot for an admin entry.
- The plugin sends the grant with every `read` present for that room, under `ext["org.openvtc.rooms"].readGrant`,
  once VTI's maintainers agree that name (VTI note D2), and nothing before; later as a typed `readGrant` member of a
  new `present` version (`rooms/keys/present/0.3`, VTI note D2). Every version of
  `present` accepts and ignores content under `ext` (section 2.3), so this is safe today and needs no plugin change
  when a VTA starts reading it. **Assumption:** that name is agreed. Fallback (same tier): a Keyring-owned name
  under `ext`, which a VTA never reads, so the grant stays evidence in Keyring's and the plugin's records only.
- One room per headless turn: a turn takes the first pending event's room, `room_inbox` in that turn returns only
  that room's events, and the next room gets a fresh turn. The interactive session shows no windows.
- Member opt-out (section 5.4): the plugin leaves out posts by members who opted out, and posts marked
  `agents: "exclude"`, from the window and from 1:1 recall.
- 1:1 `memory_recall` reads an offered room only while that room has a valid grant, and then only posts within the
  grant's `notBefore` and the 256-record bound.
- Read log: per shown mention `{ roomId, grantId, mentionKey, shownAt, records: [{ key, version, author }] }`
  (no text) to an owner-only `connect-room-reads-log.jsonl`, and a batched `keyring/agent/room-read-report/1.0` to the
  chat; the same for each `memory_recall` that read a room.

### 4.3 The VTA layers (a), (b), (c)

The limits the VTA and host can hold, aligned with the VTI companion note
(section 1; its layers 1, 2 and 3). Each is useful alone, and each is set from the same grant description:

| VTA layer | Limit | Enforced by | VTI change | Keyring's part |
|---|---|---|---|---|
| (a) | which rooms | VTA, at `present` | **none**: the entry's room list (section 2.3) | write the list on every offer and withdrawal (section 4.2) |
| (b) | until when | VTA at `present`, and the host through the leaf's `validUntil` | **small**: an optional end time per room on the entry's room list; after it `present` refuses the room (and `rooms/keys/act`, `rooms/keys/seal` with `signAsPrincipal` and every member task for that room, which the same list gates), before it the leaf ends at `min(now + 4 h, until)`; an older VTA refuses an entry carrying one (`malformedRequest`, nothing stored) | write the grant's `endsAt` as that room's end time, once the VTA announces support, or where the write is accepted (section 4.4) |
| (c) | nothing older than the notice | room host, on `list` and `get`, tested against each record's `createdAt` | **larger, optional**: an optional floor per room beside the end time on the entry's room list, written by the VTA into the leaf as a credential member and checked by hosts, as purposes were added | write the grant's `notBefore` as that room's floor on the entry, once the VTA and host announce support |

Counts and sizes (20 posts, 1000 characters, 12 KiB), member opt-out and one room per turn stay the plugin's policy at
every layer. Layers (a), (b) and (c) are set by the owner on the agent's entry, so they hold whether or not the agent
sends the grant; the grant on `present` is a request to narrow further (an earlier end, a later floor) and an audit
record. Keyring and the plugin do not
change when (b) or (c) arrive; the plugin keeps filtering (section 4.6).

### 4.4 Capability announcement, by optional fields

As heartbeat 1.1 added an optional `host` claim (plugin #139; Keyring #1766, #1768), each layer announces by an
optional member that an older reader ignores:

- **Plugin to Keyring:** heartbeat 1.x carries `capabilities: ["roomReadGrant/1"]`. **Assumption:** this rides
  heartbeat 1.2 as one more optional member, read as heartbeat 1.1's `host` is. Fallback (same tier): the
  `keyring/agent/settings` acknowledgement carries it.
- **VTA to Keyring and the plugin:** what the VTA serves, read from `trust-task-discovery/0.4` (section 2.3): the
  version of the ACL tasks that takes a per-room end time (layer (b)), and a `present` version with a typed
  `readGrant`. An older VTA also refuses an object in the room list with `malformedRequest` and stores nothing (`rooms_from_ext` accepts only an array of strings or null), so support for (b) can also be detected by that refusal, and Keyring then fails closed to the plugin's bound; this is the lighter path in the VTI note (§5.2), if its maintainers prefer it to a version announcement. Layer (a) needs no announcement beyond the VTA's version (0.93.0 or later). The Farm VTA runs 0.95.0,
  so it has the room list by version; **Assumption:** not yet exercised there by Keyring. Fallback (same tier): if
  Keyring's list write is refused, Keyring keeps the plugin's bound only and says so in the label.
- **Host to the plugin:** for layer (c), a version or flag in `rooms/info`, per the VTI note.
- **Plugin to Keyring, about the host:** the heartbeat carries `hostEnforces: ["recordFloor/1"]` for a room once the
  plugin has seen the host's announcement and a leaf with the floor in it.

### 4.5 Labels per grant

Keyring shows, on each grant in the agent's sheet and in Room info, what holds it:

- "The agent follows these limits." When no VTA layer applies (an older VTA, or Keyring could not write the list).
- "Your VTA lets it into only the rooms you offered. The agent follows the other limits." Layer (a).
- "Enforced by your VTA: which rooms and until when. The agent follows the other limits." Layers (a) and (b).
- With layer (c) as well, the same line adds "and nothing from before the notice".

The number of messages is never labelled as enforced by the VTA: no layer limits it.

### 4.6 Fail-safe

The plugin never relies on the VTA or host to filter. If a read returns a record before `notBefore`, without
`createdAt`, beyond the window, or after `endsAt`, the plugin drops it and logs an enforcement mismatch in the read
report. If the VTA mints a read leaf for a room after its end time, or one that outlives `endsAt`, the plugin does not
use it, and reports the mismatch; Keyring then shows the weaker label and a note "Your VTA did not apply these limits;
the agent did."

### 4.7 Compatibility matrix

| Keyring | Plugin | VTA | Result |
|---|---|---|---|
| old (offer 1.2) | old | any | mentions only; the 1:1 recall path reads offered rooms as today (section 2.2 item 1) |
| old | new | any | mentions only; the new plugin's 1:1 recall reads no offered room without a grant |
| new | old (no `roomReadGrant`) | any | mentions only: Keyring sends no `recentPosts`, and says "Update the agent to let it read recent posts"; the old plugin's 1:1 recall is unchanged; on 0.93.0 or later the room list still holds the agent to offered rooms |
| new | new | before 0.93.0 | window and end time held by the plugin; label "The agent follows these limits" |
| new | new | 0.93.0 or later, no (b) | layer (a): rooms held by the VTA; end time and window by the plugin |
| new | new | with (b) | layers (a) and (b): rooms and end time held by the VTA, even with the phone offline; window by the plugin |
| new | new | with (b) and a host with (c) | as above, plus nothing older than the notice held by the host |

## 5. Rationale and alternatives

### 5.1 Option A (chosen): the D69 switch with end time, ceiling, read log, one room per turn

Pros: already decided (D69/D71) and half built; the owner's intent is explicit, per room and visible; members see it
before it happens; the end time prevents forgotten grants; no VTI work needed to ship. Cons: enforcement is the
plugin's until section 7; the read log needs a report message; the ceiling needs Keyring UI.

### 5.2 Option B (not now): a per-question approval card

The owner approves each read on the phone. Tightest intent and natural audit, but a round trip per question, new
control messages both ways, headless turns must wait, and it does not change other members' consent. Kept for later,
for rooms whose ceiling is "See mentions only" where the owner wants a one-off read.

### 5.3 Option C (rejected): mentions only plus `memory_recall`

Does not answer the room question in the room (D55 keeps memories out of room replies), and pushes room questions to
the 1:1 path, which today reads more (whole room, no notice), so it is worse for members.

### 5.4 Consent of other room members

A member of an open room already accepts that the host stores their posts in cleartext and any member can read and
copy them. New with an agent reading history: posts leave the membership for the owner's model provider, may be
restated, may be saved in the owner's memories, and may be repeated elsewhere. HCP's consent is by the data's owner;
in a room each post has its own owner, so the agent owner's switch alone is not consent for others' posts.

| Option | Pros | Cons |
|---|---|---|
| **R1. The room's governance sets a ceiling; the owner decides within it (chosen)** | matches how the room was set up; one visible rule; per-agent choice stays | a rule, not each member's yes; needs a field and UI |
| R2. The owner alone (D69 as is) | simplest; built in the plugin | members are told, not asked |
| R3. Each member opts in | strongest | one silent member blocks the room; offline members never answer |
| **R4. Each member may opt out (chosen, with R1)** | respects individuals without blocking others | followed by well-behaved agents only; members must know it exists |

**Ceiling.** A new room-record member `agentReads`: `"recentPosts"` allows "May read recent messages"; absent or any
other value means "See mentions only". "Not allowed" stays the existing `agents: "notAllowed"`. **Assumption:** a
separate member, not new values of `agents`, because Keyring reads `agents` strictly and an unknown value there means
agents may not be added at all (`communitySetting.ts:15-23`), so extending it would lock older Keyrings out. This
relates to VTI-Q31 (an `agents` room setting); fallback (same tier): a room profile member once VTI-Q31 is answered.
One default for every room: no field tells a person's own room apart (`communitySetting.ts`, header), so the design
review's per-room-type defaults are dropped.

**Opt-out.** A member record "Keep my messages out of agents' context in this room", signed and visible; per post, an
optional `agents: "exclude"`. Room info says: "Agents that follow this room's rules leave these messages out."

**Visible state.** At on, the notice as a system line ("Sam's agent can now read the last 20 messages here when Sam
asks it something, until 14 Dec."); while on, a header badge and a Room info line naming the agent, owner, end time
and label; at off or end, "Sam's agent no longer reads messages here." If the phone is offline at `endsAt`, Keyring
draws the badge as ended from `endsAt` and writes the line when next online. A member who joins later sees the badge
and Room info line; their posts enter only from when they joined.

## 6. Security posture, as design properties

### 6.1 Who enforces what

| Property | Enforced by | Strength |
|---|---|---|
| Whether the agent can read rooms at all | VTA (`roomPresent` in the agent's ACL entry; entry removal) | enforced |
| Which rooms | VTA, through the entry's room list set by Keyring (section 4.2, VTA 0.93.0 or later); plugin (D52) on older VTAs | enforced where the list is set |
| End time | plugin; VTA and host with layer (b) | enforced with (b) |
| Nothing before the notice | plugin; host with layer (c) | enforced with (c) |
| Counts and sizes of the window | plugin | policy at every layer |
| The ceiling | Keyring (never offers beyond it) | policy for other clients (VTI-Q31) |
| Member opt-out | plugin | policy |
| One room per turn, no memories in rooms | plugin structure (D56, section 4.2) | enforced by the unmodified plugin |
| Posts fenced as data | plugin, and the model following it | policy |

### 6.2 Threat model summary

| Threat | Mitigation in this design |
|---|---|
| Members did not agree to an AI reading their posts | ceiling (R1), opt-out (R4), notice before, badge while on, 1:1 recall gated the same way |
| "Recent" drifting into "everything" | window bounds, `notBefore`, end time |
| Forgotten long-lived grant | end time, default 7 days |
| Posts from one room reaching another room's reply | one room per headless turn; no windows in the interactive session |
| Prompt injection from a post | fenced posts, no tools beyond the room server's, replies only to the mention's room; worst case is a bad reply in the same room, visible to all |
| Room text kept in the owner's memories | room session has no memory tools; a memory saved from a room via 1:1 recall carries its source room and author and is listed in that room's log |
| A member's mention asking for others' posts | only the owner's mention gets the window (kept) |
| A plugin bug, or limits not applied by a client | the agent's room list (a) and end time (b) on the entry hold whatever the client does; the label says who holds what; the hard stop is the VTA ACL |
| Model provider retention | stated in the owner's confirm sheet and the members' notice |

### 6.3 What revoke can and cannot guarantee

Turning the switch off, or `endsAt` passing:

- **Guaranteed by the unmodified plugin:** the next mention is shown without posts; the window entry is dropped; no
  further post is kept; 1:1 recall stops reading the room.
- **Guaranteed by the VTA with layer (a):** at withdrawal, Keyring removes the room from the entry's list, and no new
  leaf is minted for it. A leaf already issued lives until its end, at most 4 hours, unless the host refuses the
  agent as a subject (section 2.3).
- **Guaranteed by the VTA with layer (b):** at `endsAt`, with the phone offline too, no leaf is minted for the room
  and no leaf outlives `endsAt`. Turning the switch off early is the same as withdrawal under (a): it stops new
  leaves, and a leaf already issued ends at most 4 hours later.
- **Not guaranteed:** a turn already running keeps what it was shown (at most 180 s); posts already sent to the
  model provider stay under its retention; memories the owner's 1:1 chat already saved stay until deleted.

Owner's wording at off: "It won't get this room's posts with your mentions from now on. Posts it already got stay
with the AI service that answered."

### 6.4 What stays unsolved

- **Provider retention:** no layer reaches what the owner's model provider kept.
- **The host's attribution of a mention:** in an open room the owner gate takes the host's `createdBy` as a record's
  author (D54), so a host that misattributed a post to the owner would be shown a window of posts it already stores.
  Accepted for the open tier, as D54 accepts it; nothing here changes what an open room trusts its host with.
- **Memories already saved** from room text before the gate on 1:1 recall: listed in the log once marked, never
  removed by revoke.

## 7. Asks of the VTA/VTC (optional strengthening)

None of these is needed to ship section 4.2; each makes a grant stronger. They are the VTI companion note's four asks,
in its order, with its decision numbers and the same recommendations; the note gives the VTI-side design, tests and
effort. Numbers in `../VTI_UPSTREAM_FINDINGS.md` are assigned when Alberto applies this (**Assumption:** registered as
new `VTI-Q` entries under the agent-connect feature; fallback: kept in `vti-asks.md` only).

1. **The entry's room list is the "offered to this agent" bound (VTI note D1; recommend yes).** Confirm that the ACL
   entry's room list (#2993, vta-service 0.93.0) is the intended way for a client to hold an agent to the rooms the
   owner offered, set by the client on every offer and withdrawal. Layer (a); no VTI change; Keyring's part is R5a.
2. **A per-room end time on the room list (VTI note D3; recommend yes).** Each room on the entry's list may carry an
   end time: after it `present` refuses the room, before it the leaf's `validUntil` is `min(now + 4 h, until)`, and
   the audit row records it. It needs a new reading of the ACL tasks' `ext` (or a sibling member an older VTA
   ignores), announced by the ACL task version listed in `trust-task-discovery/0.4`. Layer (b), small. Keyring writes
   end times, and the label claims (b), only where announced.
3. **Where the grant description travels on `present` (VTI note D2; recommend `ext["org.openvtc.rooms"].readGrant`
   now, a typed `readGrant` in `present/0.3` later).** The VTA checks it (room, agent equal to the caller, grantor a
   persona it holds, proof, not ended), treats it as a request to narrow (an earlier end lowers the leaf's
   `validUntil`; nothing in it widens what the entry allows) and records it in the audit row. Fallback if VTI declines
   the name: a Keyring-owned name under `ext`, never read by a VTA.
4. **A record floor, held by the host (VTI note D4; recommend yes, after ask 2, following the purposes path; no
   recommendation on timing).** The floor comes from the entry (the grant's `notBefore`, written by Keyring beside
   the end time) or from the request, whichever is later; the VTA writes it into the leaf as a credential member, and
   hosts drop or refuse records whose `createdAt` is earlier on `list` and `get` alike, a record without `createdAt`
   failing closed. It needs a credential-format member and a chain rule (as VTI-ACL-110 did for purposes), and is
   announced by the host serving new `records/get`/`list` versions or in `rooms/info`. Layer (c), larger.

Not asked (VTI note D5; recommend no): counts and sizes at the host. "At most 20 posts" across a 4-hour leaf would
need per-reader state at the host, and a per-request cap is undone by paging, so they stay the plugin's policy.

**Fallback meanwhile:** section 4.2 with the room list; the hard stop remains removing `roomPresent` or the agent's
entry.

## 8. Decisions (recommendation first)

Brendan has chosen 8.1 to 8.8; each widens D69 or D71 and needs Alberto's agreement as plan owner.

### 8.1 D-new-1: one grant description; Keyring writes the agent's room list; VTA layers (b) and (c) as asks

Recommend **yes** (section 3, section 4). Pros: Keyring's screens, the notice and the plugin cannot drift; "which
rooms" is held by the VTA from the first build with no VTI change; VTA layers can be added later without changing
Keyring or the plugin. Cons: a signed object and a new offer minor now, for a strengthening that may come
late. Alternative: D69's bare `recentPosts` boolean (simpler, but nothing a VTA could bind).

### 8.2 D-new-2: end time, default 7 days

Recommend **7 days, with 1 day and "Until I turn it off"**. Pros: covers a class week; nothing forgotten for months.
Cons: owners re-enable weekly. Alternative: HCP-style 4 h / 24 h (strict, but a room question often comes days after
the post).

### 8.3 D-new-3: room ceiling by governance, plus member opt-out (R1 + R4)

Recommend **yes** (section 5.4). Pros: the room has a say; a visible rule; works with offline members. Cons: more UI; still
a rule agents follow. Alternatives: R2 (members only told), R3 (unworkable).

### 8.4 D-new-4: one room per headless turn; no windows in the interactive session

Recommend **yes**. Pros: D71's "never another room's" becomes structure. Cons: more turns against the 12 an hour.
Against al-46: no conflict; it asks for the same boundary ("a turn for room A sees no post of room B") and this makes it
structure rather than an instruction.

### 8.5 D-new-5: "What it read in this room"

Recommend **yes**, keys, authors and times only, no text. Pros: the owner sees what left the room. Cons: a new report
message and a screen.

### 8.6 D-new-6: the 1:1 `memory_recall` room search follows the same grant

Recommend **yes**. Pros: the notice tells the truth; one rule for both paths. Cons: the owner's chat loses whole-room
search where no grant is on (a change from today). Alternative: keep it and say in every room's notice that the
owner's agent can search the room (honest, but a much broader disclosure).

**Conflict with `2026-12-07-al-46.md`, for Alberto to decide.** al-46 sends every other question about a room's posts
(another member's mention, the owner's mention in a room not turned on) to the owner's private chat, where
`memory_recall` reads the offered rooms and `memory_get` one record, and it states no gate on that path. This decision
would gate that path on the grant, so in a room not turned on the private chat could not answer what al-46 sends it.
Both cannot hold as written. Recommendation unchanged (gate it), because the room's notice must tell the truth about
what is read, and then al-46's redirect holds only for rooms that are turned on. **Fallback (same tier):** leave the
1:1 path as al-46 describes it and say in the room's notice that the owner's agent can search the room.

### 8.7 D-new-7: old Keyring or old plugin means mentions only

Recommend **yes** (section 4.7). Pros: no grant ever runs without an end time; nothing older is widened. Cons: a person with
an old plugin must update to get the feature.

### 8.7a Against al-46 (summary of the marks in this section)

D-new-1, D-new-2, D-new-3, D-new-5 and D-new-7 widen D69's grant (end time, ceiling, opt-out, log, fallback) and apply
to the owner's own mention in a room turned on, which is all D71 now reads: no conflict, no overlap. D-new-4 overlaps
D71's room boundary and makes it structure (see 8.4). D-new-6 conflicts with al-46's private-chat redirect (see 8.6).
D-new-8 only times the work. al-46's four tests (the owner's mention in a room turned on gets the room's posts; another
member's gets none; the owner's mention in a room off gets none; room A's turn sees no post of room B) are all kept; the
test for the ceiling and end time adds cases to the first and third.

### 8.8 D-new-8: after the demo

Recommend **all of this after Wednesday 2026-12-09**; at most, before it, the plugin's answer text "I can only see
messages that mention me in this room." The D71 classroom test row (the owner's mention in a room turned on) is marked not in the demo.

### 8.9 Open: minors and teachers in school rooms

**No recommendation.** Whether minors' posts may reach a parent's or teacher's model provider, and whether a teacher
may set "May read recent messages" for a class, depends on the school's and the project's policy, which only the
owners (Brendan and Alberto, with the schools) can set. Until they decide, class rooms stay "See mentions only"
whatever the ceiling says. Pros of deciding early: the school demo story is complete. Cons: a policy choice made
without the schools.

## 9. Assumptions, collected

| Assumption | Where | Fallback (same tier) |
|---|---|---|
| This document is a dated proposal companion named `2026-12-07-bam-1-room-reads-layered.md` (the folder's `YYYY-MM-DD-<initials>-<n>` form plus a topic, as the 2026-12-03 bam proposals) | header | rename to `2026-12-07-bam.md`, or move the design into a `room-reads_subtask.md` owned by the plan |
| Keyring's admin session may update the agent entry's room list | section 4.2 | the owner runs `pnm acl rooms`; on a VTA before 0.93.0 the plugin's bound only |
| The grant is signed as the grantor persona | section 3.3 | signed by the agent entry's creating administrator key |
| VTI agrees the name `ext["org.openvtc.rooms"].readGrant` | section 4.2 | a Keyring-owned name under `ext`, never read by a VTA |
| The Farm VTA (0.95.0) accepts Keyring's room list write | section 4.4 | the plugin's bound only, and the weaker label |
| The ceiling is a new room-record member `agentReads` | section 5.4 | a room profile member after VTI-Q31 |
| The plugin's capability rides heartbeat 1.2 | section 4.4 | carried on the settings acknowledgement |
| The VTA announces by a Type URI in discovery | section 4.4, section 7 | whatever form the VTI companion note's maintainers choose |
| VTA asks are registered as new `VTI-Q` entries | section 7 | `vti-asks.md` only |

## 10. Steps (tiers follow the plan's §7.0; all after 2026-12-09)

| Step | Tier | Lane, owner | Acceptance |
|---|---|---|---|
| R1. Plugin: one room per headless turn; no windows in the interactive session | P1 | plugin, Brendan's side | a turn for a mention in room A, with one pending in room B, shows no event or post of B (test) |
| R2. Keyring: Room info line "Agents here see only messages that mention them"; read `agentReads` (absent = mentions only) | P1 | Keyring, unassigned | unit tests for the strict reader; the line shows in every room with an agent |
| R3. Grant description: schema, JCS, signature, test vectors shared by both repos | P1 | Keyring + plugin | the same vectors pass in both; an unknown scope, wrong room, ended grant and bad proof are each refused |
| R4. Plugin: offer 1.4 `readGrant`, the grant under `ext["org.openvtc.rooms"].readGrant` on read presents once the name is agreed, `endsAt` at show and keep, opt-out filtering, `roomReadGrant` capability, recall gate, read log and report | P1 | plugin, Brendan's side | `recentPosts` without a grant is off; an ended grant shows the mention alone with the phone offline; recall reads no ungranted room |
| R5. Keyring: switch, confirm sheet with end choices, notice from the grant, badge, label, offer 1.4 only to announcing plugins, off at expiry | P1 | Keyring, unassigned | a plugin with no capability gets no `recentPosts`; the notice text matches the grant |
| R5a. Keyring: keep the agent entry's room list equal to the offered rooms (`acl/update/0.3`) on VTA 0.93.0 or later | P1 | Keyring, unassigned | after an offer and a withdrawal, `present` for a withdrawn room is refused on the lab VTA |
| R6. Keyring: "What it read in this room"; member opt-out toggle; ceiling setting for the room's governance | P2 | Keyring, unassigned | the log lists keys, authors and times, never text |
| R7. Keyring and plugin: write the grant's `endsAt` as the room's end time on the entry where the VTA announces layer (b), and its `notBefore` as the room's floor where layer (c) is announced; read the host's layer (c) announcement; fail-safe on mismatch; labels per section 4.5 | P2 | Keyring + plugin; **blocked on section 7 asks 2 to 4** | **Fallback:** R4, R5 and R5a; a mismatch drops records and the label falls back |

Tests: unit in each repo for R1 to R5; one lab run (two members, one agent, a grant with a one-hour end) for R4 and R5
together, after the larger chunk; nothing here needs physical phones. No testing requirements were set by the request
beyond these.

## 11. Plan sections this would change

Plan §3.6 (the grant, offer 1.4, the ceiling, one room per turn; D71's text there is already al-46's, this adds the
grant to it), plan §3.13 (the 1:1 recall gate; al-46 also changed this section, and D-new-6 is the point in conflict with
it), plan §5
(D-new-1 to D-new-8), plan §6 (the copy in sections 4.5, 5.4 and 6.3 here), plan §7 (steps R1 to R7, with R5a), plan §9
(section 6 here), plan §10 (section 7 here), plan §11 (section 8.9 here).
