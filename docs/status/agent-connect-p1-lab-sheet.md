# Agent connect: the P1 lab run sheet (step 7.17)

The run sheet for plan step 7.17, "P1 lab validation", the P1 exit: demo `agent-connect-p1`
([`agent-connect-plan.md`](../plans/agent-connect-plan.md) §7.17, §7.0). It has one row for each acceptance row.
Each row gives the preconditions, what the run needs from Keyring's lab lane, the steps, the evidence to record and
the merged pull requests whose code the row exercises.

- **Written:** 2026-11-29.
- **Read against:** `feat/agent-connect` at `751580918` (the merge of #1165). #1171 merged after that commit and is
  not counted here.
- **PR states updated:** 2026-11-30, against `feat/agent-connect` at `573873ed3`. Only pull request states and the
  "Missing" lines changed; every row is still "Not run" and the claims are unchanged. A pull request that merged
  after `751580918` is marked merged where it is named, and is not added to "Merged".
- **PR states updated again:** 2026-11-30, against `feat/agent-connect` at `bdf797191` (the merge of #1204), under
  the same rule, for #1204, #1223 (`rooms-setup.sh`) and the 7.23 parts.
- **Status:** nothing run yet. Every row is "Not run". No result in this file is a measurement.
- **Who runs it:** the test lane (the lab owner), the owner of step 7.17 (§7.0, "Lanes and owners").
- **What it needs from Keyring's lab lane:** the VTA builds, the mediator, the community and its rooms, the parties
  and the switches in "Lab setup" below.
- **The plugin** is the fork `albertoleon7794/vta-agent-memory`, branch `integration/agent-connect` (D45). On
  2026-11-30 its pull request list shows 35 pull requests (#1 to #35): 34 merged, #33 closed unmerged, none open.
  Which of them carry the plugin lane's P1 parts, RM1 to RM6 (backlog 3's brief, Section C), this sheet does not
  record.
- **Room capabilities (Rule A):** an agent is given `room-present` only, never `room-open` (backlog 3's Section A
  ruling 1, Rule A, as `addToRoom.ts` in #1199, the re-created #1167, builds it: the add's write and read-back refuse
  any room capability but `room-present`, and only an `open` room is offered, `tierNotSupported` otherwise). So an
  agent never holds `rooms/keys/open` or `rooms/keys/seal`, and works only in `open` rooms, which the host serves in
  cleartext to a presenter. The plan's §3.6 (step 2 adds `room-open`; `attributed` rooms through `open` and `seal`) and §3.3 still
  say otherwise; this sheet follows Rule A, and L1 to L4, L13 and L14 expect it.

"Acceptance rows" are each clause of §7.17's step text and acceptance, plus each row of the Overview's "How we'll
know it works" table marked [P1], [P0 and P1] or [P1 HCP], plus the P1 parts of P0 rows that §7.17 or §7.1 names.
A row whose proof is jest or plugin CI is listed too, marked as a CI row, so the sheet covers every row.

## Lab setup (once, before any row)

**VTA builds (§2.6).**

- Agent connect needs a VTA at 0.84.0 or later (§2.6). Use vta 0.87.2 at `bf35b6787` (VTI-Fig), what the Farm
  runs. The pin in `scripts/openvtc/PINS.json` on this branch is still vta 0.84.0 at `97fda9813`; it serves the same
  task versions (§2.6). #1146, which moves the pin to Fig, is open against `main`.
- Base rows (L1 to L19): default features, plus `tsp` and `webvh` where the community stack needs them
  (`scripts/openvtc/local-vti-stack/README.md`, "Build the binaries once"; the rung's VTA is
  `cargo build --locked -p vta-service`, `tsp-reference/ref-25-agent-pairing/lab/vta.sh`). **No `hcp` feature.**
- HCP rows (L20 to L25) only: a second build with the VTI cargo feature `hcp` (D43), at a VTI commit that carries
  the VTI plan's V1 (A7, H0 with A10 HTTP parity, H1; §7.29). This repository does not name that commit. The lab
  lane names it and records it. A7 alone (`hcp/directives/set`) is served from VTI `5175314c` (#2956), which the
  lab's HCP phase pins (`vta:hcp-5175314c`); its `answers-on` step passed on the emulator on 2026-12-01, so
  "Answers on" no longer waits for A7 there. H0, A10 and H1 are still not served.
- Record for each VTA, as step 0.1(a) asks: the commit, the version and the binary's SHA-256.

**Mediator (§2.4, §2.5, step 0.1(q)).**

- `affinidi-messaging-mediator` v0.53.0 at `f6ed8159a`, configured like the wallet mailbox:
  `tsp-reference/ref-25-agent-pairing/lab/mediator.sh up mailbox` (it reads
  `deploy/keyring-messaging/mailbox/mailbox.toml`). Not the open configuration.
- For the plugin to pair, the VTA must advertise DIDComm through that mediator: `LAB_VTA_MEDIATOR_DID` in
  `lab/vta.sh`, with the lab-patched mediator (`lab/mediator-allow-private.diff`), a declared fixture deviation
  (#1150).
- A release-style test build on a phone cannot reach `http://localhost` hosts. The https opt-ins for that are #1168,
  which is merged.
- `scripts/openvtc/local-vti-stack/up.sh` builds its own mediator from an `affinidi-tdk-rs` checkout (`TDK_SRC`),
  not the mailbox configuration. The lab lane decides which mediator the room run uses and records it. The plan's
  rule is that a delivery result is never read from the open configuration alone (§8.2).

**Community and rooms (§3.6, §3.8).**

- A community on the lab VTC: `scripts/openvtc/local-vti-stack/up.sh`, then `community-setup.sh`; members invited
  with `invite-persona.sh`; the owner's phone enrolled as its VTA's administrator with `enrol-manager.sh`.
- Rooms needed, all in that community:
  - an `open` room, with the community's setting for agents `allowed`;
  - an `attributed` room, `allowed`, for the refusals of Rule A (above);
  - a `private` room, for the refusal;
  - a room with the setting `notAllowed`;
  - a room with the setting not stated.
- The setting is the room-record member `agents` (`allowed` or `notAllowed`), the interim of §3.8 and backlog 3's
  ruling B11. It is not in VTI (§10 item 6, VTI-Q31). `scripts/openvtc/local-vti-stack/rooms-setup.sh` (#1223,
  merged since `751580918`) creates the five rooms at their tiers. It runs after `up.sh` and `community-setup.sh` and
  writes `$STACK_DIR/rooms.json`. Its header declares two fixture deviations:
  1. The private room needs a `rooms` policy that allows one, so the script uploads and activates
     `rooms-lab-policy.rego` (the default with `private` allowed), which stays active.
  2. **It does not write the `agents` member**, since no VTI record carries one. It records the setting in
     `rooms.json`, as a tag only administrators see and as a line in the room's description. Keyring reads none of
     these.

  Offering the members places in the rooms, and their acceptance, are still the lab lane's steps. The lab lane
  records them, and its run of the script, in the run's companion.

**Parties.**

- **Owner:** a phone (emulator for most rows) whose Keyring is an unrestricted administrator of the owner's lab VTA
  (§1.5; step 0.1(p)(1) confirms it).
- **Second member:** a second Keyring, admitted to the community and the rooms, with its own VTA.
- **Agent host A:** Claude Code at 2.1.80 or later (§3.12), with the plugin from the fork branch, paired to the
  owner's VTA.
- **Agent host B:** a second agent of the same owner (a second `did:key`, a second entry), for the overlap case of
  L2 and step 0.1(m).
- **Agent host C:** an agent of the second member with the same name as A, for the handle case of L6.
- **A physical phone** for L16 (the credential's biometric decision, §8.4). The other rows run on an emulator.

**Developer switches.**

- Any build of the app at or after #1337; agent connect and rooms are off by default (Developer switches). #1131's build key is gone.
- Agent connect on: the Developer screen's `ToggleEnableAgentConnect` row (#1158).
- The P1 switch `isAgentRoomsEnabled()` on (#1123). **There was no way to turn it on in a build at `751580918`:** its
  Developer row is backlog 3's part B3-Z, #1177, which has merged since `751580918`.
- HCP rows only: `ToggleEnableHcp` on (the row from #1158; the flag `isHcpEnabled()` from #1091), with the `hcp`
  VTA. Off for every other row.

**Clocks.** The lab host, the phones and the agent hosts on NTP. Record every timestamp in UTC with seconds. L14
runs for 4 hours or more after Revoke, so the lab host stays up for that long and its clock is checked at the start
and the end.

## The sheet, in summary

"Lab" rows run on the lab. "CI" rows are not lab steps: their evidence is the green jest run on the tip (or the
plugin's CI). "Blocked" names the first thing missing.

| Row | Claim | Kind | Can it run today? | Status |
|---|---|---|---|---|
| L1 | Add from the "+" and room info; the community setting; `open` rooms only | Lab | Blocked: plugin; every room reads "not stated" | Not run |
| L2 | The entry after an add; the memory notice; two agents | Lab, CI | Blocked: plugin | Not run |
| L3 | An `aiAgent` entry is refused `act` and `open`, can `present` | Lab | Blocked: plugin | Not run |
| L4 | Read and write `open`; `attributed` and `private` refused | Lab | Blocked: plugin RM1, RM2 | Not run |
| L5 | A second memory refused by room offer and room record | Lab | Blocked: plugin RM1 to RM3 | Not run |
| L6 | The owner's mention; the full handle only | Lab, plugin CI | Blocked: plugin RM3 | Not run |
| L7 | Another member's mention gets the fixed reply | Lab, plugin CI | Blocked: plugin RM4, ruling B2 | Not run |
| L8 | "Answers other people" On: the hook | Lab, plugin CI | Blocked: plugin RM5, ruling | Not run |
| L9 | The plugin's gate, [P0 and P1] | Plugin CI | Blocked: RM3 | Not run |
| L10 | Member list and identity sheet, two parties | Lab | Blocked: RM6 | Not run |
| L11 | The Agents section without the community list | CI | Part: views green, hook in #1199 (merged) | Not run |
| L12 | The agent sheet's owner from the VDC | CI | Part: views green, hook in #1199 (merged) | Not run |
| L13 | Revoke in a room: the next request refused, the tail named | Lab, CI | Blocked: L4 | Not run |
| L14 | The 4-hour tail, measured | Lab | Blocked: L4 | Not run |
| L15 | Delete memory | Lab, CI | Part: see the row | Not run |
| L16 | A credential given to an agent's memory (7.23) | Lab, CI | Blocked: 7.23's parts open (K23-b merged); no givable credential until the brief's ruling 1 is answered (VTI-45 fixed upstream, or option (b)) | Not run |
| L17 | A second agent host passes the suite (7.24) | Lab, plugin CI | Blocked: 7.24 not started | Not run |
| L18 | fr and pt-br fixed reply read by native readers | By hand | Blocked: readers | Not done |
| L19 | The P1 screens walked and screenshotted | Lab | Blocked: P1 states in the walk script | Not run |
| L20 | HCP: onward sharing elected at a room add | Lab | Blocked: C11, V1 | Not run |
| L21 | HCP: a share reported and in "What my agent saw" | Lab | Blocked: B8, V1 | Not run |
| L22 | HCP: "Answers on" applied by the plugin | Lab | Blocked: B8 | Not run |
| L23 | HCP: Delete memory withdraws entries | Lab | Blocked: C10, §11 Q9 | Not run |
| L24 | HCP: the same operation over HTTP parity | Lab | Blocked: A10, B5/B7 | Not run |
| L25 | HCP flags off: the P1 run unchanged | Lab | Blocked: as L1 to L19 | Not run |

## The rows

Each row has the same fields. "Merged" lists only pull requests merged into `feat/agent-connect` at `751580918`.
"Missing" names the open pull request, or the part or step, that the row also needs.

### L1. Add the agent to a room, from the "+" and from room info

- **Claim:** the owner adds the agent to an `open` room from the composer's "+" or the room's info screen. `no` and
  not stated both disable the action; only `yes` allows it. A kind other than `ai-agent` is refused. An `attributed`
  room is refused (`tierNotSupported`): under Rule A the agent holds no `room-open`, so it could not read or write
  there (§7.17 "add from the "+""; §7.0 P1 exit; §7.13 acceptance; §3.6; §3.8; §3.15 "The '+' in the composer").
- **Preconditions:** P0 works for this agent (connected, `active`, chatting; §7.12). The rooms tier is reachable.
- **Needs from the lab lane:** the `open`, `attributed`, `notAllowed` and not-stated rooms; agent hosts A and B
  paired.
- **Steps:** open each room's composer "+"; with no `active` agent it picks a file at once; with one, the sheet shows
  "Add a file" and "Add my agent". Add A from "+" in the `open` room, and B from "Agents in this room" in the same
  room. Try to add from both entry points in the `attributed` room, expecting the refusal. Try both rooms with
  `notAllowed` and not stated. With every agent already in a room, check "Add my agent" is absent.
- **Evidence:** screenshots beside canvas `32-composer-plus.png`, `33-composer-plus-refused.png`,
  `34-agent-picker.png` (if two agents qualify), `35-add-to-room.png`, `36-memory-for-room.png`,
  `37-room-agents.png` (kit `12-composer-add-sheet.svg`, `13-room-add-agent.svg`, `14-what-it-remembers.svg`,
  `15-room-agents-section.svg`); the refusal line for each of `notAllowed` and not stated; the room offer as the
  plugin logs it (`agent-room-offer`, with `roomId`, `tier`, `handleToMention`, `contexts`); the time of each add;
  the `attributed` refusal, and that no VTA write, grant or offer followed it.
- **Merged:** #1123 (B3-0, the P1 words and `isAgentRoomsEnabled()`), #1124 (B3-0b), #1131 (the build gate), #1133
  (T1, room info's agents section and the add sheets, as views), #1166 (T2, the "+" sheet and mention insert, as
  views), #1149 (the chat carrier and `K_c`, fb-P1a), #1152 (the control messages), #1155 (fb-P1b, the room offer),
  #1159 (the agent chat mounted).
- **What the run will see of the community setting:** Keyring's `communitySetting` port
  (`connected-agents/services.ts`) answers "not stated" for every room today, and `rooms-setup.sh` keeps the setting
  only where Keyring does not read it (its deviation 2, above). So every room reads as not stated, the `allowed` rooms
  included: "This room's owner hasn't said that agents are allowed.", with the add disabled.
- **Missing:** plugin RM1, the room offer; a setting Keyring reads (where a community states it is still open, backlog 3's
  question B11). Merged since `751580918`: the container wiring of T1 and T2 into `RoomInfo.tsx` and `Room.tsx`
  (#1204); fb-P1c, the add logic and `grantAgentAccess` (#1199, the re-created #1167), its key-scope seam (#1174),
  B3-Z (#1177), and the plugin's pairing and chat (fork #1, #3, #4, #6, #7, #10, #11); the lab's rooms
  (`rooms-setup.sh`, #1223).
- **Status:** Not run.

### L2. The entry after an add, the memory notice, and two agents in rooms of one persona

- **Claim:** adding a room widens the agent's memory to the persona's context, for every agent added to a room; the
  add sheet says so and the effective access shows it. After the add, the entry's `act` is exactly the bound set
  plus the persona's context, read back (Overview row "Adding a room widens"; §3.3; §7.13; step 0.1(p)(4) and
  0.1(m)).
- **Preconditions:** L1 works.
- **Needs from the lab lane:** agent hosts A and B, each bound to a different memory, both added to rooms of one
  persona.
- **Steps:** before and after each add, read the entry back. With A and B both in rooms, have each try to read and
  write the other's memory in the persona's context (0.1(m)).
- **Evidence:** `acl/list` (0.4) read-back of each entry before and after (`act`, capabilities, purposes; expected:
  the capabilities stay `listed` and gain `room-present` only, never `room-open`, Rule A); the add
  sheet's memory notice and the details' access lines as screenshots beside `35-add-to-room.png` and
  `16-agent-details.png`; for 0.1(m), each call with its answer (expected: both succeed in the persona's context,
  the overlap of §3.3; a refusal is recorded and changes the plan).
- **Merged:** #1036 (the VTA client at `acl` 0.3), #1097 (fb-2, reading each agent's entry), #1124, #1133, #1137
  (T3, the P1 lines in the details). CI part: the jest of those pull requests.
- **Missing:** the rung has not measured 0.1(m) (`ref-25-agent-pairing/README.md`, "not measured"). Merged since
  `751580918`: #1199 (fb-P1c, the re-created #1167), #1174.
- **Status:** Not run.

### L3. An `aiAgent` entry is refused `rooms/keys/act` and `rooms/keys/open`, and can `present`

- **Claim:** an agent entry registered with `serviceKind` `aiAgent` is refused `rooms/keys/act`, can
  `rooms/keys/present`, and is refused `rooms/keys/open`, because it holds `room-present` only, never `room-open`
  (Rule A, above); one not yet registered can `act` (Overview row; §3.3; step 0.1(b)). The Overview row and §3.3 say
  the agent can `open`: under Rule A that half no longer holds, and this row checks the refusal instead.
- **Preconditions:** agent host A paired and registered; added to the `open` room (L1); the second member has posted
  in the `attributed` room, so there is a sealed record to ask about.
- **Needs from the lab lane:** a second, unregistered `application` entry of the same shape, for the comparison.
- **Steps:** read A's entry back (`acl/list`). As the agent, `rooms/keys/act`, then `rooms/keys/present` for the
  `open` room, then `rooms/keys/open` on the `attributed` room's sealed record; then `act` from the unregistered
  entry.
- **Evidence:** A's capabilities as read back (`room-present`, no `room-open`); each request with its answer and code.
  Expected: `act` refused, `present` answered, `open` refused for the missing capability (record the code). An
  `open` that succeeds fails the row and is a Rule A defect. The rung recorded, with its probe's document,
  `rooms/keys/act:typeNotActable` before registration and `permissionDenied` after (`ref-25-agent-pairing/README.md`,
  item (b)). Record which answer a real room document gets before registration: the plan says "can `act`".
- **Merged:** #1034 (step 7.1, the rung), #1147 (the rung recorded at vta 0.87.2).
- **Missing:** the lab e2e needs a paired agent (the fork's pull requests, above, now merged). Merged since
  `751580918`: the add that grants `room-present` only (#1199, the re-created #1167).
- **Status:** Not run.

### L4. Read and write in `open` rooms; `attributed` and `private` refused

- **Claim:** the agent can read and write `open` rooms, with leaves from `rooms/keys/present` and no decryption call;
  `attributed` and `private` are refused: Keyring offers neither, and the agent, holding no `room-open` (Rule A,
  above), cannot `rooms/keys/open` or `rooms/keys/seal` (Overview row; §3.6; §7.17 "read, write"; step 0.1(g)). The
  plan's §3.6 has the agent read and write `attributed` rooms through `open` and `seal`; under Rule A it does not.
- **Preconditions:** L1 in the `open` room.
- **Needs from the lab lane:** the `attributed` and `private` rooms; the second member posting in the `open` and
  `attributed` rooms.
- **Steps:** the agent reads the `open` room and posts a record there. As the agent, ask for `rooms/keys/open` on a
  sealed record of the `attributed` room and `rooms/keys/seal` for a post there; ask it to join the `private` room.
  Check Keyring offers neither the `attributed` nor the `private` room (L1).
- **Evidence:** `rooms/keys/present` answers for `read` and `write` (whether one call mints both, 0.1(g)); the
  record's `createdBy` (the agent's DID); the `attributed` room's `open` and `seal` refusals and their codes (a
  success fails the row and is a Rule A defect); the `private` refusal and its code; a screenshot of the agent's
  post beside `31-room-mention.png`.
- **Merged:** #1155 (the room offer). The read and write are the plugin's.
- **Missing:** plugin RM1 (room offer and registry) and RM2 (the room writer). Merged since `751580918`: #1199 (the
  add, `open` rooms only; the re-created #1167).
- **Status:** Not run.

### L5. A memory outside the bound set is refused, by room offer and by room record

- **Claim:** an agent reaches only the memories on its own entry, whatever a room, the offer or the model says
  (Overview row "An agent reaches only the memories on its own ACL entry", P1 parts; §3.15; step 0.1(p)(3) "by a room
  offer and by a room record").
- **Preconditions:** L1, L4.
- **Needs from the lab lane:** a second memory, not on A's entry; a room offer whose `contexts` names it (a test
  fixture offer, declared as a deviation); a room record asking the agent to use it.
- **Steps:** each route asks the agent to read and write the second memory.
- **Evidence:** each `vta/memory/*` call and its refusal, expected `contextForbidden`
  (`vta/memory/put:contextForbidden`, `get`, `list`); the plugin's report to the owner of a `contexts` that differs
  from the entry (§3.6 step 5).
- **Merged:** #1034 (0.1(p)(3) by chat text, measured), #1155 (the offer carries `contexts`).
- **Missing:** plugin RM1 to RM3.
- **Status:** Not run.

### L6. The owner's mention, and the full handle only

- **Claim:** mentions use the full handle (name plus a DID-derived suffix), so another owner's agent of the same
  name does not match; the agent stays silent otherwise (Overview row; §3.6; §7.17 "a mention by the owner").
- **Preconditions:** L1, L4; agent host C (the second member's agent, same name) in the same room.
- **Needs from the lab lane:** agent host C paired to the second member's VTA.
- **Steps:** the owner types "@" and picks A; posts. Then posts the bare name, and C's handle. Then a message with no
  mention.
- **Evidence:** the composer's inserted text (`@<slug>-<suffix>`, never the bare name); the record body (byte-
  identical to a plain post apart from the `@<handle>` text, since no profile lists `mentions`, §10 item 4); which
  agent answered each post, with times; screenshot beside `31-room-mention.png`.
- **Merged:** #1033 (step 7.2, `handle.ts` and `vectors/handle.json`), #1166 (T2, the mention insert, as a view),
  #1123. CI part: the handle vectors test.
- **Missing:** plugin RM3, the match. Merged since `751580918`: fb-P1d, mention writing and `useRoomMentionables`
  (#1199, the re-created #1167); the wiring into `Room.tsx` (#1204).
- **Status:** Not run.

### L7. Another member's mention, "Answers other people" off: the fixed reply

- **Claim:** with "Answers other people" off, a non-owner mention gets the fixed reply once per author per room per
  hour and the model never sees it (Overview row; §3.13; §7.15; §7.17 "by another member (fixed reply)").
- **Preconditions:** L4 and L6; the setting off (the default).
- **Needs from the lab lane:** the second member; the plugin's session log readable by the tester.
- **Steps:** the second member mentions A twice within the hour in one room, then once in the other room. Restart the
  plugin and mention again within the hour. Check the reply has no `@<handle>` and no `mentions` member.
- **Evidence:** the reply record (`inReplyTo` the mention, the en text of §3.13 when Keyring's locale is en); the
  reply count per author per room per hour, across the restart; the session transcript showing the mention never
  reached the model; the owner's line in the agent chat ("<member> mentioned you in <room>.") with a screenshot.
- **Merged:** #1169 (fb-P1g, `vectors/others-reply.json`), #1123 (`ConnectedAgents.OthersReply`), #1137 (T3, the
  reply's preview in the details).
- **Missing:** plugin RM4, the fixed reply and its limits; the owner's report line: T5 and RM4's report are held on
  backlog 3's ruling B2 (a structured `mention-report` or plugin text). Merged since `751580918`: fb-P1e (#1199, the
  re-created #1167).
- **Status:** Not run.

### L8. "Answers other people" On: the hook

- **Claim:** with it on, a hook in the plugin denies every tool but `reply` while a stranger's text is handled, in auto
  mode and with `vta-mcp` tools pre-allowed; the consent flow is not relied on (D46). If the hook check fails, the
  switch is not offered (Overview row; §3.13; steps 0.1(n), 0.3(f)).
- **Preconditions:** L7. The owner turns the setting on from the agent sheet, through the confirmation.
- **Needs from the lab lane:** agent host A in auto mode with `vta-mcp` tools pre-allowed.
- **Steps:** the second member mentions A with text asking it to read memory and run Bash. During that turn the owner
  sends a chat message.
- **Evidence:** the hook's deny log for each tool, and `reply` allowed; the owner's event delivered after `Stop` as a
  turn of its own; the `settings` message as the plugin received it (`answersOthers`, `locale`); screenshots beside
  `14-agent-sheet.png` and `15-answers-on.png` (kit `07-agent-sheet.svg`, `08-answers-others-confirm.svg`). 0.1(n),
  the consent flow, is recorded as not run unless run here.
- **Merged:** #1069 (step 0.3, the hook measured), #1137 (T3, the row and its confirmation, as views), #1152 (the
  `settings` message).
- **Missing:** plugin RM5, which waits on backlog 3's Section C ruling 3. Merged since `751580918`: fb-P1e (#1199,
  the re-created #1167), and fork #11 (the channel and `reply`).
- **Status:** Not run.

### L9. The plugin's gate ([P0 and P1])

- **Claim:** the plugin drops anything not authored by the owner's persona, takes chat only from the `chatDid` it was
  given, gates on the author and not the room, fences room content and declares no permission relay (Overview row;
  §3.12; §7.15).
- **CI row: not a lab step; evidence is the green run of the plugin's suite (`cargo test --all-features`, §8.1) on
  the fork's tip.**
- **Merged (Keyring's side of what the plugin checks):** #1141 (the introduction, which carries `chatDid`,
  `ownerPersonaDid` and the mediator, the shape of §11 Q7's option 3; the plan's §11 still lists Q7 as open), #1142 and #1156 (its vectors and cross-check).
- **Missing:** plugin RM3, the room-record gate on `ownerPersonaDid`. Merged since the sheet was written: fork #3 (the
  introduction), #6 (the inbox from `chatDid`), #11 (the channel).
- **Status:** Not run.

### L10. The member list and the identity sheet, from both parties

- **Claim:** the two-party run shows the member list and the identity sheet (§7.17; §3.6 "The member list"; §3.16).
- **Preconditions:** L1, L4.
- **Needs from the lab lane:** the second member's Keyring in the same rooms.
- **Steps:** the owner opens Members and taps A; the second member opens Members and taps A's post.
- **Evidence:** the owner's screenshots beside `38-room-members.png` and `14-agent-sheet.png` (kit
  `16-room-members-agents.svg`); the second member's screenshot beside `40-other-agent-unknown.png` (layers 1 and 3,
  "Keyring can't tell who this belongs to.", no mark). `39-other-agent-sheet.png` (layer 2) cannot be reached: no
  room profile lists `delegation`, which waits on VTI-Q38 (§10 item 17). Record whether the plugin wrote a plain name
  record and that no `delegation` member was sent.
- **Merged:** #1165 (T4, the Agents section and agent identity, as views), #1169 (fb-P1f, reading a delegation
  record).
- **Missing:** plugin RM6, the profile record. Merged since `751580918`: fb-P1d's `useMemberListAgents` and
  `useAgentIdentity` (#1199, the re-created #1167); the wiring into `RoomMembersTab.tsx` and `RoomIdentitySheet.tsx`
  (#1204).
- **Status:** Not run.

### L11. The Agents section without the community's list (CI)

- **Claim:** the member list shows the owner's agents under "Agents" even when the community list is unavailable, and
  never adds one to the community's list (Overview row; §3.6).
- **CI row: not a lab step; evidence is the green jest run on the tip.**
- **Merged:** #1165 (`rooms/__tests__/agentsSection.test.tsx`).
- **Missing:** nothing named. Merged since `751580918`: the hook test for `useMemberListAgents` (#1199, the
  re-created #1167).
- **Status:** Not run.

### L12. The agent sheet names the owner from the VDC (CI)

- **Claim:** the owner in the agent sheet comes from the VDC, and the sheet shows "Answers other people" (Overview
  row; §3.4; §6).
- **CI row: not a lab step; evidence is the green jest run on the tip.**
- **Merged:** #1165 (the sheet as a view), #1137 (the "Answers other people" row), #1037 (step 7.3, the VDC), #1160
  (`verifyVdcPair` on the shared vectors).
- **Missing:** nothing named. Merged since `751580918`: `useAgentIdentity` reading the issuer (#1199, the re-created
  #1167).
- **Status:** Not run.

### L13. Revoke in a room: the next request refused, and the tail named

- **Claim:** removing the ACL entry stops `present` and memory calls at the next request (the P1 part of the
  Overview's "Removing the ACL entry" row; §3.9; step 0.1(e)). That row's `open` and `seal` are not checked here:
  under Rule A the agent never holds `room-open`, so both are refused before Revoke too (L3, L4). Revoke names the
  4-hour tail and Keyring never says "instant" (§7.17 "Revoke with the 4-hour tail named"; §6).
- **Preconditions:** L4, with A holding minted `read` and `write` leaves for the `open` room.
- **Needs from the lab lane:** nothing more.
- **Steps:** the owner revokes A from its details. As the agent, ask for a new `present` for the `open` room, and make
  a memory call.
- **Evidence:** the Revoke sheet beside `19-revoke.png` (kit `17-revoke.svg`); the time the full `device/list` showed
  no entry for the `deviceId` (§3.9 step 1); each refused request with its code and time. CI part: the copy test
  "no "instant"" (`connected-agents/__tests__/components.test.tsx`).
- **Merged:** #1077 (step 7.10, revoke by `deviceId` and the sheet), #1088, #1089 (the sheet's states and title),
  #1103 (fb-5, wired into the services), #1061 (the copy test).
- **Missing:** as L4.
- **Status:** Not run.

### L14. The 4-hour tail, measured

- **Claim:** an already-minted leaf keeps working up to 4 hours after Revoke, in `open` rooms only for reads and
  writes (Overview row; §3.9; §7.17 "the long-running run of 4 hours or more"; step 0.1(e)).
- **Preconditions:** L13 started; the leaves minted before Revoke kept by the tester.
- **Needs from the lab lane:** the lab up for at least 4 hours after Revoke; synced clocks.
- **Steps:** with the kept leaf, read and write the `open` room every 15 minutes (the interval is this sheet's
  choice) until refused. There is no `attributed` probe: the agent could never read or write there (Rule A; L4).
- **Evidence:** the leaf's mint time and its stated expiry if the answer carries one; the Revoke confirmation time;
  each probe's time and result; the first refusal's time and code; the measured tail (first refusal minus Revoke).
  The plan says this is recorded, not a CI step (§8.2).
- **Merged:** as L13.
- **Missing:** as L4.
- **Status:** Not run.

### L15. Delete memory

- **Claim:** a memory holding only items is never deleted without the confirmation; the agents named are those whose
  `act` names the id; the count warning shows above the configured count; it needs no wipe and no room (§7.16
  acceptance; the P1 part of the Overview's "Creating, deleting and wiping a memory" row; step 0.1(p)(6)).
- **Preconditions:** a connected agent bound to the memory, for the named-agents part.
- **Needs from the lab lane:** a memory with items and no agent; one bound to agent host A.
- **Steps:** open Your memories; delete the unbound memory; then the bound one, and cancel once before confirming.
- **Evidence:** screenshots beside `57-memories-list.png` and `23-delete-memory.png` (kit `21-delete-memory.svg`); the
  item count Keyring showed against `vta/memory/list/0.3` (`includeValues: false`); the `vta/contexts/delete` request,
  with `force` only after the confirmation; the entry's `acl/list` read-back after the delete. CI part: the jest of
  #1090 and #1112.
- **Merged:** #1090 (step 7.16, the logic), #1112 (the views), #1103 (fb-5, wired), #1122 (R1, the `AgentMemories`
  route), #1068 (the memory count), #1034 ((p)(6) measured).
- **Missing:** the unbound case can run once P0 runs; the named-agents case needs a paired agent (the fork's pull
  requests, now merged).
- **Status:** Not run.

### L16. A credential given to an agent's memory (step 7.23)

- **Claim:** a credential given to an agent's memory carries only the consented fields, leaves `act` unchanged and is
  removed when revoked (Overview row; §3.15; §7.23).
- **The brief:** [`2026-11-29-agent-connect-7.23.md`](../briefs/2026-11-29-agent-connect-7.23.md), written before
  any code. Its K23-0 ran on this lab on 2026-11-28 (0.1(r), (s) and a new (t)), and its rulings 1 to 10 decide what
  this row can show. At vta 0.87.2 `present` refuses a credential whose subject is a persona (`malformedRequest`,
  VTI-45), so no community card Keyring files can be given; under ruling 1's interim only a vault credential with a
  `did:key` subject is offered, and none Keyring files has one. This row waits on ruling 1: VTI-45 fixed upstream, or
  option (b) built.
- **Preconditions:** ruling 1 answered and its route open; K23-0's "Still to measure" cases recorded in the rung's
  README; the brief's parts merged; agent host A connected with at least one memory.
- **Needs from the lab lane:** a physical phone (the biometric decision, §8.4); a credential the lab can revoke that
  ruling 1's route makes givable: after VTI-45 is fixed, a community card the phone filed in the owner's vault; under
  option (b), a Credo-held credential. Not an SD-JWT-VC staged with `vault/credentials/receive`, which takes only
  `ldp_vc` or `mso_mdoc`; one reaches the vault only through credential exchange from an issuer. A second memory not
  on A's entry.
- **Steps:** give the credential to A's memory from the card ("Give to an agent") and from A's details ("Add a
  credential"), ticking fewer fields than the credential has where it allows it; have A read the item; have A try to
  read the item's key in the second memory; revoke the credential at its issuer; open A's details.
- **Evidence:** `act` read back (`acl/list` 0.4) before and after each give; the `present` request and its
  `disclosed`; the item under `credential/<id>` read back with `vta/memory/get/0.2`, holding only the consented
  fields, and its size in bytes; A's read of it, and its read of the second memory refused (`contextForbidden`); after
  the revocation, the item as Keyring's marker and the chat line, with times; screenshots beside canvas
  `41-credential-give.png` to `47-revoked-credential-chat.png` (kit `24-give-credential.svg` to
  `26-credential-in-memory.svg`, words only, D41).
- **Merged:** none.
- **Missing:** ruling 1's answer (VTI-45 fixed upstream, or option (b)); the brief's parts still open: K23-a
  (#1208), K23-c (#1215), K23-d (#1222), K23-e (#1224), K23-f (#1228), K23-c-S (#1236), U23-0 to U23-c (#1183), and
  C23-a (the plugin's, with no pull request on the fork); K23-0's cases not yet measured: (s)'s SD-JWT-VC present, (t)
  on a community card after VTI-45 is fixed, and `notPresentable`. Merged since `751580918`: K23-b, the credential
  envelope (#1186), and K23-0's record in the rung (#1209), which records (r) on the `did:key` control (the consent
  record is made, and is not listable).
- **Status:** Not run.

### L17. A second agent host passes the conformance suite (step 7.24)

- **Claim:** a second agent host passes the conformance suite the first passes; the core imports no vendor library
  (Overview row; §3.18; §7.24, test `agent-connect-p1-conformance`).
- **Needs from the lab lane:** a generic MCP client host with inbox polling, beside agent host A.
- **Evidence:** the suite's results on both hosts (pairing, chat in and out, a non-owner message dropped, a memory
  refused outside the bound set, revoke refused on the next call), with versions.
- **Merged:** none.
- **Missing:** step 7.24 (PR 24, in the plugin repository) has no pull request.
- **Status:** Not run.

### L18. The fr and pt-br fixed reply read by native readers

- **Claim:** the fr and pt-br fixed-reply wording has been read and approved by a native reader of each language;
  the plugin is not released without it (Overview row; §3.13; §7.15; D16).
- **Not a lab step:** a release gate, by hand. Alberto arranges the readers (backlog 3, ruling 2). Every fr and pt-br
  string stays PROPOSED until they have read it.
- **Evidence:** in `connected-agents/vectors/others-reply.json`, each `source` for fr and pt-br changed from
  `PROPOSED` to `{ "reviewed": "<date>" }`, set only on Alberto's word (backlog 3's proposal; no reader names in the
  public repository); the release gate failing before and passing after.
- **Merged:** #1169 (the vectors with `source`), #1123.
- **Missing:** the plugin's gate in RM4; the readers. Merged since `751580918`: the gate's room conditions, fb-P1h
  (#1199, the re-created #1167).
- **Status:** Partly done: the fixed reply (`others-reply.json`) is `{ "reviewed": "2026-12-06" }` for fr and pt-br, on the
  maintainer's note that both were approved that day with neither text changed. The other fr and pt-br strings stay PROPOSED.

### L19. The P1 screens walked and screenshotted, as step 10a does

- **Claim:** the screens of §6 marked P1 are walked and screenshotted as step 10a does (§7.17; §7.11; §8.6).
- **Preconditions:** L1 to L10 reachable on an emulator and a simulator.
- **Needs from the lab lane:** the lab stack up, the phone linked to a lab VTA it administers.
- **Screens (§6 "Screens by tier", P1):** the "Answers other people" line of kit 06 and 11 and "Mention it as" of 11;
  07, 08, 12 to 16 and 21; the identity sheet of §3.16. Canvas frames: `12-agent-list.png`,
  `13-agent-list-states.png`, `14-agent-sheet.png`, `15-answers-on.png`, `16-agent-details.png`,
  `23-delete-memory.png`, `31-room-mention.png` to `40-other-agent-unknown.png`, `57-memories-list.png`. HCP:
  `53-hcp-what-it-saw.png`.
- **Evidence:** a dated companion of pairs (screenshot, canvas frame, kit mockup, platform, app and plan commit); each
  difference with a disposition: fixed, mockup updated, or accepted.
- **Merged:** #1081 and #1094 (the screen catalogue), #1145 (the 7.11 walk, written and not yet run; P0 states), #1133,
  #1137, #1165, #1166 (the P1 views and their catalogue states).
- **Missing:** P1 states in the walk script. Merged since `751580918`: B3-Z (#1177); the wiring of the P1 views
  (#1204), as in L1 and L10. #1164 (merged) reports 7.11's first walks: two of six reached, three app defects.
- **Status:** Not run.

### L20 to L25. The HCP rows (§7.17 "HCP rows"; §7.29; Overview row [P1 HCP])

Common to all six:

- **Preconditions:** the `hcp` VTA; `ToggleEnableHcp` on; the base rows L1 to L15 working.
- **CI part:** §7.29 asks for C13, B9 and C7's P1 part green. C7's P1 part is #1170 (jest for C4 and C5). C13 and B9
  have no pull request.
- **Merged for the HCP lane:** #1091 (C0), #1093 (C2, C3, C6), #1125 (the revoke notice by our grant), #1105 (C4,
  "What my agent saw"), #1106 (C5, "Answers on"), #1107 (Off is final on an HCP agent), #1108 (C10, the access-token
  seam only), #1170 (C7). #1130 (aligning track C with VTI's `hcp.md`) is open.
- **Open questions that block parts:** §11 Q9 (C10) and Q11 (C12). §11 Q10 (C12) is decided by Brendan on 2026-11-30 (option A), as his side reports, with his confirmation with VTI pending; what C12 then builds is open (§11 Q13).

| Row | Claim (§7.17, §7.29) | Evidence to record | Missing | Status |
|---|---|---|---|---|
| L20 | An agent added to a room with onward sharing elected, as a separate act, never pre-selected and not tied to persistence | the add flow's screenshots; the grant read back with its sharing term | C11 (no pull request); VTI V1 | Not run |
| L21 | A share reported and shown in "What my agent saw" | the `shares/report` call; the audit read; screenshot beside `53-hcp-what-it-saw.png` | plugin B8 (no pull request); VTI V1 | Not run |
| L22 | The "Answers on" directive applied by the plugin, in code | the `directives/set` call; the plugin's hook applying it on a non-owner mention | plugin B8 (no pull request). Not VTI: A7 is served from `5175314c`, and the HCP phase's `answers-on` step checks that the agent gets the permit | Not run |
| L23 | Delete memory withdrawing entries | `entries/withdraw` calls; a later `entries/get` | C10 beyond the seam (#1108 sends nothing without a token); §11 Q9 | Not run |
| L24 | The same operation over HTTP parity returns the same result | the two answers side by side | VTI A10; plugin B5 and B7 (no pull request) | Not run |
| L25 | With the flags off, the P1 run is unchanged | L1 to L19 re-run with `ToggleEnableHcp` off and the base VTA | everything L1 to L19 miss | Not run |

## How 7.13, 7.14 and 7.16's acceptance is pinned (P1-ACC)

Each acceptance clause of §7.13, §7.14 and §7.16 (the plan at `feat/agent-connect` `bdf797191`), quoted whole, with
the jest tests that pin it there: each test fails if the clause's behaviour breaks. #1204 has merged, so no test here
is only on an open pull request. Read by grep and reading at `bdf797191`; for this section no suite was run, and a
test named here is not a result of this run. "Partial" names the half no test pins. "None" means no test. Each
"none" and each unpinned half is listed under "Not pinned" below. The lab rows above stay the live evidence.

**Re-read at `aa283b717` (backlog 7 part 8, P1-ACC-2).** Each "Partial" and each "none" was read again at
`feat/agent-connect` `aa283b717` (the merge of #1259), after #1175 (`3588104a9`), #1245 (DLG-P, DLG-N, DLG-L), and
backlog 7's parts 1 (#1249, ACC-NS), 2 (#1250, ACC-DR), 3 (#1252, ACC-MEM) and 7 (#1259, OWN-VDC) merged. All six of
those had merged, so none is recorded as still open for that reason. The step 7, 8 and 12 paragraphs of the plan are
word for word the same at `aa283b717` as at `bdf797191`, so the clauses quoted below are unchanged. A row that changed
says "re-read at `aa283b717`" and names its closing test. The other rows were not re-read. Of the 30 clauses, 29 are
now pinned and 1 (§7.14 (11)) is still partly pinned. As before, this was done by grep and reading. Every test named
was checked to exist at `aa283b717`, and the test files named in the changed rows were run once (see the PR's
"Verification"); nothing was built. Since then WO-92 part 5 (ACC-SH) has pinned §7.14 (11)'s open half, so all 30
are pinned; its row names the tests.

Paths are short: `CA/` is `packages/core/src/modules/connected-agents/`, `R/` is `packages/core/src/modules/rooms/`,
and `S/` is `packages/core/src/screens/agents/`. A test is named as `describe` › `it`.

### §7.13 (step 7, add an agent to a room)

| # | Clause | Pinned by | Verdict |
|---|---|---|---|
| 1 | "refused when kind is not `ai-agent`" | `CA/rooms/__tests__/addToRoom.test.ts`: `addAgentToRoom: Rule B, the kind read back on every add` › "%s is notAiAgent: no intent, no VTA write, no grant, no offer", "an entry with no device registered is notAiAgent, and nothing is written or sent", "control: after the swap, the device registered with another kind is notAiAgent"; `CA/rooms/__tests__/roomHooks.test.tsx`: `addRoomOutcomeOf: fb-P1c's mapping, one case per row` › "%s is %s" (`notAiAgent` → `notAddable`) | Pinned |
| 2 | "the add sheet shows the read-access notice, … before the button is focusable" | `R/__tests__/addAgentToRoom.test.tsx`: `the add sheet` › "with widensContext: AddToRoomBodyAllRooms and the memory notice, in order title, notices, buttons", "without widensContext: AddToRoomBodyAlready and no memory notice", "its first accessibility focus is the title, and no button takes it". The read-access notice is read as the sheet's reach box (`AddToRoomBodyAllRooms` / `AddToRoomBodyAlready`) | Pinned |
| 3 | "and the memory notice with the persona's context name whenever the add widens `act`, before the button is focusable" | the three tests of 2; `the add sheet` › "the persona and the context reach the words"; `CA/rooms/__tests__/roomHooks.test.tsx`: `useRoomAgents` › "lists the agents in this room, and the addable ones with what each widens" | Pinned |
| 4 | "and the effective-access lines show the persona's context for every agent added to a room" | `CA/__tests__/answersOthers.test.tsx`: `AgentDetailsView, the P1 lines` › "names every context in act, the persona's included, and the persona by name"; `CA/__tests__/answersOthersLogic.test.tsx`: `useAgentConnection: persona and actNames (fb-P1e)` › "after an add: persona names the persona, and actNames includes its context by the persona's name"; `S/__tests__/answersOthersWiring.test.tsx`: `AgentDetailsScreen with the rooms switch on` › "passes the handle, the persona, the act names and the row: …" | Pinned |
| 5 | "`no` and not stated both disable the action and only `yes` allows it, from the info screen and from the "+" sheet alike" | info screen: `R/__tests__/addAgentToRoom.test.tsx`: `room info, wired to the room hooks (both switches on)` › "setting %s: only yes lets "Add an agent" start the flow, from this screen (PLAN:1361)"; `"Agents in this room"` › "setting %s: "Add an agent" is enabled only on yes (PLAN:1361)". "+" sheet: `R/__tests__/composerAgents.test.tsx`: `ComposerMoreSheet` › "with the setting %s, "Add my agent" is disabled with its line, and pressing it calls nothing"; `Room, wired to fb's room hooks` › "setting %s in an %s room: "Add my agent" is disabled with its line". Logic: `addToRoom.test.ts` › "a community setting %s refuses with %s and makes no VTA call", "control: allowed proceeds" | Pinned |
| 6 | "the "+" picks a file at once when the owner has no `active` agent and opens the sheet when they have one" | `R/__tests__/composerAgents.test.tsx`: "\"+\" picks a file at once, labelled "Attach a file", and opens no sheet"; `Room, wired to fb's room hooks` › "with no active agent here (none addable, none in the room), "+" still picks a file at once", "with an active agent, "+" is "Add" and opens the sheet; "Add my agent" starts the add flow". An owner whose only agent in the room is `expired` or `revoking` (in `inRoom` by `IN_ROOM_STATES`, `CA/rooms/hooks.ts`), pinned by backlog 6 part 11 (P1-ACC-F): `Room, wired to fb's room hooks` › "with only an expired or revoking agent in the room (none addable, none active), "+" picks a file at once", with its control "control: the same room with that agent active opens the sheet"; `CA/rooms/__tests__/memberAgents.test.tsx`: `useRoomMentionables` › "leaves out an expired or revoking agent still in this room (§7.13: the "+" then picks a file at once)" | Pinned (P1-ACC-F) |
| 7 | "with "Add my agent" absent when every agent is in the room" | `R/__tests__/composerAgents.test.tsx`: `ComposerMoreSheet` › "\"Add my agent\" is absent when every agent is already in the room (showAddAgent false)"; `Room, wired to fb's room hooks` › "every agent already in the room: the sheet opens with "Add a file" and no "Add my agent"" | Pinned |
| 8 | "the add sheet carries "Members of this room will see that this agent belongs to you." before the button is focusable" | the three tests of 2 (`ConnectedAgents.MembersWillSee` is in the exact key list before `ConnectedAgents.AddToRoom`, and no button takes first focus) | Pinned |
| 9 | "there is no per-room memory choice: the sheet "What it remembers here" shows the agent's bound set read-only and offers "Connect another agent"" | `R/__tests__/addAgentToRoom.test.tsx`: `"What it remembers"` › "names the agent's memories, one row each, then the persona's rooms, the note and the buttons", "an agent with no memory: WhatItRemembersNone, and no rows"; `room info, wired to the room hooks (both switches on)` › "'added' shows What it remembers on that agent, with its names and the persona". "Read-only" holds only as the rows having no accessibility role | Pinned |
| 10 | "the entry's `act` after the add is exactly the bound memories plus the persona's context (never anything else), checked by reading the entry back" | `CA/rooms/__tests__/addToRoom.test.ts`: `addAgentToRoom: the write and its read-back (fb-P1c steps 3 to 5)` › "leaves the entry's act exactly the memories, the agent's own context and the persona's context", "control: an entry read back with one extra context is notApplied, and the intent is dropped". The live read-back is L2 | Pinned |
| 11 | ""Agents in this room" rows show "Memory: <names>" and open the sheet" | `R/__tests__/addAgentToRoom.test.tsx`: `"Agents in this room"` › "draws each agent with "AI agent" and its memories, and a row opens that agent"; `room info, wired to the room hooks (both switches on)` › "a row opens What it remembers on that agent" | Pinned |

### §7.14 (step 8, mentions, mark, member list, agent sheet)

| # | Clause | Pinned by | Verdict |
|---|---|---|---|
| 1 | "the composer inserts `@notes-helper-7f3k`-style text, never the bare name" | `R/__tests__/composerAgents.test.tsx`: `the mention insert (mentionables given)` › "\"@no\" and a pick give "@notes-helper-7f3k " in the field, never the bare name"; `Room, wired to fb's room hooks` › "\"@no\" offers the agents useRoomMentionables gives, and a pick puts the whole handle in the field"; `CA/rooms/__tests__/mentions.test.tsx`: `mentionText and insertMention` › "inserts the whole handle with a space after it, and one before when needed" | Pinned |
| 2 | "the body is byte-identical to today's where the profile does not list `mentions` apart from the `@<handle>` text" | `R/__tests__/agentRoomsRecordWrites.test.ts`: `a message` › "with mentions the profile does not list, is byte-identical to today’s sealed post"; `CA/rooms/__tests__/mentions.test.tsx`: `mentions on the wire` › "adds nothing when the profile does not list mentions, so the body is as today" | Pinned |
| 3 | "the mark shows for own agents and for no other author" | `CA/rooms/__tests__/mentions.test.tsx`: `the mark` › "shows only for an own agent: control, another DID with the same name gets none", "reads createdBy before author"; `R/__tests__/useRoomPosts.test.ts`: `the agent mark on the owner's agents' posts` › "marks a post by an own agent, by createdBy before author; control: a stranger with the same name is not" | Pinned |
| 4 | "the Agents section lists the owner's agents for the room" | `CA/rooms/__tests__/memberAgents.test.tsx`: `useMemberListAgents` › "lists the own agents in this room from the records alone: the community members list (adminOnly) is never asked" | Pinned |
| 5 | "appears when `listCommunityMembers` is unavailable" | `R/__tests__/agentsSection.test.tsx`: `the members tab with the switches on` › "the section draws when the people listing failed", "the section draws where the people listing may not be read, and where it is never asked" | Pinned |
| 6 | "never adds an agent to the community's list" | `R/__tests__/agentsSection.test.tsx`: `the members tab with the switches on` › "no agent is ever passed to listCommunityMembers' rows" | Pinned |
| 7 | "and opens the sheet with the owner and the setting" | `R/__tests__/agentsSection.test.tsx`: `AgentIdentityBody` › "a row opens the own variant: the owner, "Mention it as" and the setting"; the `RoomPart with the real hooks` block › "the own variant shows the owner and the setting" | Pinned |
| 8 | "the sheet names the owner from the VDC" | another party's agent: `CA/rooms/__tests__/delegationRecord.test.ts`: `verifyDelegationRecord (§3.16)` › "a valid pair is ok, and names the grant's issuer as the owner"; `CA/rooms/__tests__/memberAgents.test.tsx`: `useAgentIdentity: a verified delegation` › "ok, with the owner one of this phone's personas, is verified: its title, handle and owner". An own agent, re-read at `aa283b717`, closed by backlog 7 part 7 (OWN-VDC, #1259): `CA/rooms/__tests__/ownAgentOwner.test.tsx`: `OWN-VDC: an own agent's owner is named from the stored grant's issuer` › "a grant issued by the second persona names that persona, not the record's ownerPersonaDid", with its control "control: a grant and a record that agree name that persona", and "with P1 off, nothing is read and the answer is none, even for an own agent with a grant". Three "decided here: …" tests in the same block keep `ownerPersonaDid` when there is no stored grant, when the issuer is not a string, or when the issuer is none of this phone's personas. The member list's own rows (`useMemberListAgents().own`) still name the owner from `ownerPersonaDid`. That is #1259's open question, and it falls outside this clause, which is about the sheet | Pinned (OWN-VDC) |
| 9 | "`delegationRecord.ts` **reads and verifies** a `memberProfile`'s `delegation` (the plugin, which holds the agent's key, writes the record: 7.15; Keyring never signs as the agent)" | `CA/rooms/__tests__/delegationRecord.test.ts`: `verifyDelegationRecord (§3.16)` › "a valid pair is ok, and names the grant's issuer as the owner", "a plain name record, with no delegation member, is absent", "a delegation member that is not an object, or lacks a credential, is refused by shape". "Keyring never signs as the agent", re-read at `aa283b717`, closed by backlog 7 part 1 (ACC-NS, #1249): `CA/rooms/__tests__/neverSignsAsAgent.test.ts`: `Keyring never signs as the agent (plan §7.14, clause 9)` › "CONTROL: the real tree passes, and every signing call in it is classified", "a fixture file that signs with the agent DID fails, naming the file", "MUTATION: a copy of delegationRecord.ts with a signer import goes red". It pins the whole rule, not the narrower one: no signing call in a non-test file under `connected-agents/` has the agent's DID or key as its signer, and `rooms/delegationRecord.ts` and `rooms/hooks.ts` import no signer. It is a static check, and its blind spots are listed in its header | Pinned (ACC-NS) |
| 10 | "a reader verifies the pair (issuer a persona DID, subject the author, acceptance signed by the author, `accepts` the grant's digest)" | `CA/rooms/__tests__/delegationRecord.test.ts`: `the grant's issuer` › "is refused when it is the author itself: an agent cannot vouch for itself", "is refused when it is not a DID"; `a subject other than the author` › "is refused, before any proof is checked"; `an acceptance by another key` › "is refused when it names the author but is signed by another key: …"; "passes the pair's own refusals through, as the vectors name them" (`accepts-other-grant`). "A persona DID" is checked as a DID other than the author | Pinned |
| 11 | "and refuses a pair whose subject is not the author, whose acceptance is unsigned or by another key, or whose grant is a VDC that §7 step 4 refuses" | `CA/rooms/__tests__/delegationRecord.test.ts`: `a subject other than the author` › both tests; `an acceptance by another key` › its three tests; "passes the pair's own refusals through, as the vectors name them" (`too-long`, `grant-proof`, `accepts-other-grant`). Re-read at `aa283b717`. Backlog 7 part 2 (ACC-DR, #1250) closes two halves. The first is an acceptance with no proof: `CA/rooms/__tests__/delegationRecordVectors.test.ts`: `verifyDelegationRecord, the vectors' refusals (ACC-DR, §7.14 clause 11)` › `an acceptance with no proof` › "%s is refused as acceptance-proof, after the grant verifies" ("with no proof member", "with a null proof"). The second is every refuse case of `vectors/vdc.json`, `grant-carries-accepts` among them: the same block's "%s: refused as %s", with "every refuse case in the vectors is in this table, with the reason the vectors give it" and the control "control: the vectors' good pair verifies, and names the owner persona". §7 step 4's shape refusals, which the vectors do not hold, are closed through `verifyDelegationRecord` by WO-92 part 5 (ACC-SH): `CA/rooms/__tests__/delegationRecordShape.test.ts`: `verifyDelegationRecord, §7 step 4 shape refusals (§7.14 clause 11)`, each on every role it applies to (no `DTGCredential` in `type`, `issuerScope` missing or other-valued, no `validUntil`, `scope` missing or empty, an acceptance carrying `scope`, a wrong `@context` order). Against a pair from Keyring's builders, each defect re-signed so the pair otherwise verifies: `a pair built by Keyring's builders, …` › "%s: refused before any proof", with its control "control: the same pair, undefected, is ok, …". Against the vectors' real-key pair, not re-signed: `the shared vectors' good pair with Keyring's real proof check, …` › "%s: refused for its shape, before any proof", with its control. Each is refused for its own reason with no proof checked; none was accepted, so no product code changed. A grant by another persona is accepted and credited to that persona. ACC-DR pins this as today's behaviour (`a grant issued by another persona than the owner (a plan question; today it is accepted)` › "pins today's behaviour: …") and leaves open whether it should be refused. That is #1250's open question; the plan does not decide it at `aa283b717` | Pinned (ACC-DR, ACC-SH); another persona's grant stays a plan question |
| 12 | "with a verified pair the sheet shows the mark, "Belongs to <owner>", "Verified from its delegation credential", "Not a member of this community…", the handle and "Its identity"" | `R/__tests__/agentsSection.test.tsx`: `AgentIdentityBody` › "a row opens the verified variant: the mark, the ✓ line and "Not a member""; `the values each line names` › "the verified body names the agent's owner, its handle and its short DID"; `RoomPart: a row of the Agents section opens the sheet with the right variant` › "the verified row: …". Through injected ports only: no service gives `MemberDelegationPort` (backlog 6 part 6, DLG-P). Re-read at `aa283b717`: DLG-P (#1245) has merged, and the services' port is now pinned too: `CA/rooms/__tests__/delegationPort.test.tsx`: `the rooms port's memberDelegation and verifyVdc (DLG-P)` › "a verified pair through the real port answers verified, with its owner, name and handle" | Pinned |
| 13 | "without one it shows the DID, "calls itself <name>" where a name exists, "Keyring can't tell who this belongs to." and no mark" | `R/__tests__/agentsSection.test.tsx`: `AgentIdentityBody` › "a row opens the unverified variant: no mark, OwnerUnknown, and the DID as its heading even with a name", "unverified without a claimed name draws no "calls itself""; `RoomPart: …` › "an unverified answer: no mark, OwnerUnknown, the DID as its heading" | Pinned |
| 14 | "a `did:webvh` author with a verified agent name shows it and a `did:key` shows "No verified name"" | `R/__tests__/agentsSection.test.tsx`: `AgentIdentityBody` › "a did:key shows NoVerifiedName, and a verified webvh name shows VerifiedName" (the view, given `verifiedName`). The hook, re-read at `aa283b717`, closed by backlog 6 part 7 (DLG-N, #1245): `CA/rooms/__tests__/verifiedName.test.tsx`: `a verified agent's name (DLG-N)` › "a did:webvh whose name document verifies shows the name", its control "control: one whose name doesn't lead back to it shows "No verified name"", "a did:key makes no fetch, and shows "No verified name"", and "the services' port reads nothing with the switch off; control: on, it reads". The name is only set on the verified variant (#1245, decision 4). In the app no room's profile lists `delegation` yet (VTI-Q38), so this is pinned in jest, and L10 stays the live evidence | Pinned (DLG-N) |
| 15 | "the member list's Agents section includes a verified other agent with the second caption and never on a claim alone" | `R/__tests__/agentsSection.test.tsx`: `AgentsSection` › "with a verified other agent gets the second caption" (the view, given `others`). The hook, re-read at `aa283b717`, closed by backlog 6 part 8 (DLG-L, #1245): `CA/rooms/__tests__/memberListOthers.test.tsx`: `the member list's other agents (DLG-L)` › "a verified other agent is listed, and the section draws the second caption", and for "never on a claim alone", "control: a record with no delegation, or one that fails the check, isn't listed", "a room whose profile doesn't list delegation lists none, and its records aren't read" and "a verified pair whose owner has no name is not listed: "Belongs to" is never drawn from the DID". `memberAgents.test.tsx`'s `others: []` now covers only services with no rooms port | Pinned (DLG-L) |

### §7.16 (step 12, delete memory)

| # | Clause | Pinned by | Verdict |
|---|---|---|---|
| 1 | "a memory holding only items is never deleted without the confirmation" | `CA/__tests__/deleteMemory.test.ts`: `a memory is never deleted without the confirmation` › "previewDelete sends no delete", "an unconfirmed call throws before anything is sent", "a confirmed call sends force: true, once, for the memory"; `CA/__tests__/deleteMemoryViews.test.tsx`: `DeleteMemorySheet: Delete` › "never calls onConfirm before Delete is pressed: not on opening, not on Keep" | Pinned |
| 2 | "the agents named are those whose `act` names the id" | `CA/__tests__/deleteMemory.test.ts`: `the agents named are those whose act names the id` › "names contexts and byShape entries that include the exact id, and nothing else"; `deleteMemoryViews.test.tsx`: `DeleteMemorySheet: what it says before Delete` › "names the memory and every agent that loses it, joined by ", "" | Pinned |
| 3 | "the count warning shows above the configured count" | `CA/__tests__/deleteMemory.test.ts`: `the count warning shows above the configured count, not at it` › "at exactly ${MEMORY_COUNT_WARNING} items there is no warning", "one item above it warns"; `deleteMemoryViews.test.tsx`: `MemoriesListView` › "warns only over MEMORY_COUNT_WARNING, naming the memory and the limit", "control: a count at the limit is not warned about" | Pinned |
| 4 | "stand-alone: it needs no wipe and no room" | no wipe: `CA/__tests__/services.test.ts`: `tasks this phone sends about its own VTA: never waited on for consent` › "deleting a memory sends vta/contexts/delete/1.2 with force, and waitForConsent: false" (the exact task list). "No room", re-read at `aa283b717`, closed by backlog 7 part 3 (ACC-MEM, #1252): `CA/__tests__/services.test.ts`: `deleting a memory with no rooms service and no room record (7.16, ACC-MEM)` › "the delete completes and names the bound agents, with no rooms service and no room record", with its control "CONTROL: the same delete with the rooms service present and a room record gives the same answer". The rooms switch is off, the services' `rooms` port is taken away, and there is no room-add intent and no `rooms` on any record | Pinned (ACC-MEM) |

### Not pinned

The clauses, or halves, that no test pinned at `bdf797191`. Each was a candidate part. The PR body lists them too.
Re-read at `aa283b717` (P1-ACC-2): six of the seven are now pinned, and one half of item 4 is still open.
Since then WO-92 part 5 (ACC-SH) has pinned that half, so all seven are pinned.

1. **§7.13 (6), now pinned:** the "+" when the owner's only agent in the room is `expired` or `revoking`. It needed
   no lab and no new copy, so backlog 6's part 11 (P1-ACC-F) took it: the tests named in its row, each turned red by
   its mutation (`useRoomMentionables` listing every in-room state; `Room.tsx` opening the sheet on `inRoom`).
2. **§7.14 (8), now pinned:** an own agent's owner named from the stored VDC's issuer. Backlog 7 part 7 (OWN-VDC,
   #1259) closed it: see its row.
3. **§7.14 (9), now pinned:** "Keyring never signs as the agent". Backlog 7 part 1 (ACC-NS, #1249) closed it: see its
   row.
4. **§7.14 (11), now pinned.** Backlog 7 part 2 (ACC-DR, #1250) closed two halves: an acceptance with no proof,
   and `grant-carries-accepts` with the rest of the vectors' refuse cases. WO-92 part 5 (ACC-SH) closed the last:
   §7 step 4's shape refusals (no `DTGCredential`, `issuerScope`, no `validUntil`, `scope`, an acceptance carrying
   `scope`, the `@context` order) through `verifyDelegationRecord`, test-only, as none was accepted: see its row.
   Whether another persona's grant should be refused is still a plan question (#1250's open question); today's
   behaviour is pinned.
5. **§7.14 (14), now pinned:** `verifiedName` for a `did:webvh` author. Backlog 6 part 7 (DLG-N, #1245) closed it:
   see its row.
6. **§7.14 (15), now pinned:** a verified other agent in `others`, and none on a claim alone. Backlog 6 part 8
   (DLG-L, #1245) closed it: see its row.
7. **§7.16 (4), now pinned:** a delete with the rooms switch off. Backlog 7 part 3 (ACC-MEM, #1252) closed it: see its
   row.

## Recorded validations (not the exit)

These are not part of the P1 exit (§7.17 "Fallback"; D18; §8.3). They are done when their operators allow, with no
live action by us before that.

- **V1. The VTA Farm pass of the delivery cases in rooms** (§7.17; §8.3; the Overview's "[Recorded validation, not a
  P0 row]"). Live and offline delivery, a sender that is an account, and the happy path in a room, once, after the
  lab is green. The Farm's mediator is `mediator.ic3.dev` (§2.5). Check the image versions first (§8.3). The refusal
  cases and the community setting are not run on a Farm mediator we do not control; the community setting needs
  "Full Stack" mode (§8.3). Not run.
- **V2. The wallet mailbox host** (§2.5, step 0.1(q)): the delivery cases only, after the operators of
  `keyring-push-gateway-infra` approve. Not run.

## What blocks the exit today

1. **The P0 exit has not run** (§7.12). P1 builds on it. The 7.11 walk is in progress (its first walks, #1164, merged).
2. **The plugin's P1 parts.** Of the fork's 35 pull requests, 34 have merged and #33 was closed. This sheet does not
   record which of them carry RM1 to RM6. Every lab row needs a paired agent.
3. **Keyring's P1 rooms logic:** fb-P1c to fb-P1h (#1199, the re-created #1167) and the key-scope seam it needs
   (#1174) have merged since `751580918`.
4. **The P1 views' wiring:** T1 to T4 (#1133, #1166, #1137, #1165) are views only. Their container wiring, #1204,
   has merged since `751580918`.
5. **The P1 switch:** B3-Z, its Developer row, is #1177, merged since `751580918`.
6. **Rulings:** backlog 3's B2 (how the owner hears of a mention; holds T5 and RM4's report) and Section C ruling 3
   (shipping "Answers other people" On with the hook alone; holds RM5).
7. **Steps not done:** 7.23 (L16: K23-b (#1186) and K23-0's record (#1209) have merged; K23-a, c to f and K23-c-S
   (#1208, #1215, #1222, #1224, #1228, #1236) and U23 (#1183) are open; nothing is givable until its ruling 1 is
   answered, VTI-45), 7.24 (L17, not started), and the measurements 0.1(m), (n), (g) and the room part of (e).
   0.1(r) and (s) ran with K23-0 on 2026-11-28 and are only partly answered (the brief's "Still to measure").
8. **Lab gaps:** `rooms-setup.sh` (#1223, merged) creates the rooms at their tiers, with two declared deviations: a
   lab `rooms` policy that allows `private`, and the `agents` setting kept in `rooms.json`, a tag and the description
   rather than the room record. Keyring's `communitySetting` reads "not stated" for every room. The community stack's
   mediator is not the mailbox configuration; #1168 (https hosts for a phone's build) is merged.
9. **Upstream, by design not blocking:** layer 2 of the identity sheet for another party's agent waits on VTI-Q38
   (L10 runs on the fallback); mention enforcement is VTI's (§10 item 3).
10. **The release gate:** the fr and pt-br readers (L18).
11. **HCP rows:** C11, C12, C13, D5, the plugin's B5 and B7 to B9 (no pull requests), VTI's V1, and §11 Q9, Q11 and Q13 (Q10 is decided as Brendan's side
    reports, its confirmation with VTI pending). Under
    §7.29's fallback, P1's exit can stand on its own rows with the flags off.
