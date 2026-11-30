# Agent connect: plan ledger

Each step of [`docs/plans/agent-connect-plan.md`](../plans/agent-connect-plan.md) (§7) with its owner, its state and
the pull requests that carry it. Kept by hand: it is a snapshot, not a live view.

**As of 2026-11-29, about 21:45 PST.** All times are Pacific (PST, UTC-8). First drafted 2026-11-28 at 08:25 PST;
Keyring's corrections of 17:15 PST applied; every row then refreshed from GitHub at 18:20 PST. Keyring's review of
this ledger (18:35 PST) corrected its rows, and those rows, the merges and the open PRs' reviews were read again at
18:50 PST. Keyring's review of 11-29 (10:37 PST) found its rows stale, so every row, the merges, the open PRs and
the plugin fork were read again from GitHub at 10:40 to 10:45 PST on 11-29. After #1178 and #1202 merged, every row,
the merges since that snapshot, the open PRs and the plugin fork were read again from GitHub at 15:30 to 15:45 PST
on 11-29, and the rows that Keyring's backlog 4 brief (`docs/agent-connect-backlog-4`, "Already done, but still
marked open in the docs") lists for this ledger were corrected. After #1223 merged (the tip `eb2ce934e`), every row,
Keyring's included, the merges since the 15:45 PST snapshot, the open PRs with their bases and latest reviews, and
the plugin fork were read again from GitHub at 21:35 to 21:45 PST on 11-29, as Keyring's review 6105702878 of the
15:45 PST ledger asked, and as Keyring's backlog 6 brief (`docs/agent-connect-backlog-6`, part 1, LEDGER-3) lists.

## Sources

- **Plan:** `docs/plans/agent-connect-plan.md` on `feat/agent-connect`, revision 6: 30 steps (7.1 to 7.30) in three
  tiers. #1188 (11-28 23:27 PST) recorded decisions D49 to D51 in it, #1203 (11-29 11:58 PST) D52, #1212 (15:00
  PST) D53 to D55 and #1216 (15:20 PST) D56, and #1202 (13:05 PST) says in §3.6 that agents are added to open rooms
  only; none changed the step list. Since then #1218 (17:42 PST, the P1 run companion, run 0), #1227 (18:04 PST,
  how D56's room session is built, §12 row 28) and #1229 (18:38 PST, a correction to it) changed the plan's text
  and §12 index only: no new decision and no change to the step list. The newest `docs/agent-connect-plan*` branch,
  `docs/agent-connect-plan-hcp` (last commit 11-25 18:03 PST), has the same step list.
- **Briefs** (map work items to steps):
  - backlog 1: `docs/agent-connect-backlog-1` (fb-1 to fb-5, HCP parts 1 to 5, U1 to U5);
  - backlog 2: `docs/agent-connect-backlog-2` (fb-W1, fb-C1 to fb-C5, R1 to R5, plugin P1 to P6);
  - backlog 3: `docs/agent-connect-backlog-3` at `7db740218` (fb-P1a to fb-P1h, B3-0, B3-Z, T1 to T5, RM1 to RM6);
  - backlog 4: `docs/agent-connect-backlog-4` (#1205, open, draft; parts 1 to 14, among them 7.16-E, K23-a, K23-c,
    HCP-R, HCP-V and P1-RUN-0);
  - backlog 5: `docs/agent-connect-backlog-5` (#1226, open, draft; among its parts IDN-L, HCP-G, HCP-DET, K23-c-S,
    K23-d-Q and GATE-CI);
  - backlog 6: `docs/agent-connect-backlog-6` (#1238, open, draft; parts 1 to 11, among them this refresh, LEDGER-3).
- **Merged:** pull requests merged into `feat/agent-connect`, from GitHub. The tip is `eb2ce934e` (#1223), merged
  11-29 19:09 PST. Since #1176 (10:38 PST, the last merge in the 10:45 PST snapshot) these merged: #1186 (11:13),
  #1203 (11:58), #1201 and #1200 (12:36), #1177 (12:46), #1178 (this ledger, 12:57), #1202 (13:05), #1209 (13:24),
  #1212 (15:00) and #1216 (15:20). Since #1216 (the last merge in the 15:45 PST snapshot) these merged: #1221
  (17:25), #1219 (17:26), #1220 (this ledger, 17:28), #1218 (17:42), #1227 (18:04), #1229 (18:38) and #1223 (19:09).
  Since 11-28 18:21 PST the merge queue squashes each PR onto the tip (see #1172 below).
- **Open PRs:** read live on 11-28 (18:10 to 18:20 and 18:50 PST) and again on 11-29 (10:40 to 10:45, 15:30 to
  15:45 and 21:35 to 21:45 PST), with their latest formal review. Stacked PRs (whose base is another PR's branch)
  are included. No open PR has a GitHub review decision; the review lane's verdicts are in its review bodies ("CLEARED at", "NOT CLEARED at", "OUT OF SCOPE at", "SEAM WATCH at").
- **Plugin:** the pull requests on Keyring's plugin fork, `albertoleon7794/vta-agent-memory`, read live at the same
  times.
- **Owners:** as agreed on 11-28, with the owners Keyring settled at 17:15 PST:
  - **Keyring** owns P0 end to end, including 7.28: the chat chain, fb-C5, the plugin, the 7.11 walk and the 7.12
    proof. It also owns fb-P1a and fb-P1b, and 7.24 with the plugin.
  - **Brendan's side** owns the HCP work other than 7.28, the P1 rooms work from fb-P1c on, and 7.17 and 7.23.
  - **P2** is to be decided when P1 nears done.
  - The plan's own lane table (§7.0) assigns lanes differently. The 11-28 agreement is used here.

### How this ledger reads the plan

- **"Phase 0"** in the plan means only the measurement step 7.1; P0 is the first product tier (§7.0).
- **HCP placement.** The plan puts the HCP increments inside each tier: 7.27 and 7.28 in P0, 7.29 in P1 and 7.30 in
  P2. They have their own lane. This ledger lists them again in a separate HCP table and counts them in their tier's
  totals.

### States

| State | Meaning |
|---|---|
| not started | No merged PR and no open PR found for the step. |
| in a PR (open) | At least one PR for the step is open. Some parts may already be merged. For the plugin's steps (7.6, 7.15), an open PR on the plugin fork counts. |
| merged to feat | Every part of the step that a brief or a PR title names has merged into `feat/agent-connect`. |
| verified | The plan or a merged PR says a phase-end check passed. **No step qualifies.** No P0 or P1 exit run (7.12, 7.17) has merged. |
| partly merged | **Added for this ledger.** Some of the step's work packages are merged, the rest have no PR, and none is open. It is counted as not merged. |
| merged on the fork | **Added for this ledger, for 7.6 only** (7.6 is in it: fork #26, its last open PR at the 15:45 PST snapshot, merged 11-29 15:29 PST; fork #28, which also touches its send queue, opened and merged between 16:21 and 16:32 PST). Every PR for the step on the plugin fork has merged into the fork's `integration/agent-connect`, and none is open. The plugin is not in this repository, so this stands in for "merged to feat" and is counted as merged. |

- **"(inferred)"** marks a step mapping made for this ledger from a title, a commit message or a brief section that
  cites the plan's text, not from an explicit step number.
- Test and docs PRs are listed in the Notes for context. They do not change a step's state. The exceptions are steps
  whose work is itself a measurement or a run and its record: 7.1's measurements and the 7.11 walk. There the test or
  docs PR is the step's own PR, and rule (b) below counts it.

---

## P0 (plan §7.0: "ships and works alone"; exit demo `agent-connect-p0`, step 7.12)

| Step | Title | Owner | State | PRs | Notes |
|---|---|---|---|---|---|
| 7.1 | Steps 0.1 to 0.3: measure, no app change | Keyring | merged to feat | #1034 (0.1, 0.2), #1069 (0.3) | Supporting tests: #1051 (the measured tables held to the recordings), #1115 (Q7: an agent cannot read its own ACL entry). |
| 7.2 | Step 1: link flow and pairing machine | Keyring | merged to feat | #1033 | Acceptance lines sharpened in docs #1035 and #1058. Test #1067 (fallback link size). |
| 7.3 | Step 4: VDC | Keyring | merged to feat | #1037; #1098 (fb-3, re-issue policy, inferred) | fb-3 cites §3.4, the re-issue rules in 7.3's acceptance. Tests: #1148 (the VDC grant and acceptance vectors), #1160 (`verifyVdcPair` reads them). |
| 7.4 | Step 3: VTA client additions | Keyring | merged to feat | #1036 | |
| 7.5 | Step 2: pairing carriage | Keyring | merged to feat | #1049 | `deviceEnrol` against draft #1386, behind a seam, plus the fallback. Test #1050. Docs #1048. |
| 7.6 | Step 10: plugin, pairing and chat | Keyring | merged on the fork | Fork PRs, not in this repository. None is open. Merged into the fork's `integration/agent-connect`: the first 16 (11-28, 18:07 to 23:20 PST), and fork #22 (the owner's send queue is kept across a restart, "the later item from #15", 11-29 13:53 PST, inferred), #23 (its follow-up, 14:48 PST, inferred), #26 (review follow-ups to #23, #24 and #25, among them the send queue's; 15:29 PST) and #28 (the room reader lists oldest first, "and a re-pair alone drops the send queue"; 16:32 PST, inferred): fork #1 (pair registers the agent and proves every memory), #2 (pair refuses a VTA with no mediator), #3 (accept the introduction only from the entry's granter), #4 (the core of the agent's mediator session), #5 (P1, signed envelope, 18:20 PST), #6 (P2, inbox, 18:21 PST), #9 (P3, VDC grant check, 18:27 PST), #10 (P4, `deviceEnrol`, 18:35 PST), #7 (serve owns the mediator session, 19:00 PST), #12 (P6, inbox and status, 19:01 PST), #11 (P5, channel, 19:30 PST), #13 (serve rebuilds a dead session, 19:32 PST), #14 (serve's reconnect loop moves into `connect::owner`, 19:58 PST), #15 (the owner answers Keyring's VDC grant over the chat, D49 and D50, 23:05 PST, inferred) | Fork #8 (a fake Keyring and mediator, and a lab tool for 7.12, 19:01 PST) and #16 (the owner's and the acceptance's signer checks, 23:20 PST) are test PRs. Docs #1066. Shared control-message vectors #1074. The step was "in a PR (open)" on 11-29 while each of fork #22, #23 and #26 was open (the last from 15:06 to 15:29 PST); #26 carries #23's review points as well as the room reader's (7.15), so it is listed under both, and so is #28 (the room reader's order and the send queue). No fork PR is open at 21:45 PST. The plugin's RM parts are under 7.15. 7.24 has no fork PR. |
| 7.7 | Step 5: store, list and connect screens, the agent as a contact | Keyring | merged to feat | #1061, #1071, #1072, #1079, #1080, #1065, #1068, #1070, #1073, #1082; #1084 (inferred); #1097 fb-2 (inferred); #1103 fb-5 (inferred); #1119 fb-W1 (inferred); #1101 U5 (backlog 1 cites §7.7); #1143 and its repair #1161 (a connect with no memory, inferred); #1173 (7.11 findings 3 and 8: the screens say what is missing, inferred); #1179 (a persona list that could not be read says so, never that the phone has none, 11-28 19:20 PST, inferred) | #1179 follows #1173's finding 8, the connect form's no-persona view, so it is mapped here like #1173. Everything sits behind the developer switch, which is absent from store builds (#1131). Docs #1060, #1086. |
| 7.8 | Step 5a: My Agent tab opens on the AI agents; "My VTA" under Settings | Keyring | merged to feat | #1122 (R2, with R1); #1173 (the My Agent tab with no VTA linked, inferred) | |
| 7.9 | Step 6: one-to-one chat | Keyring | merged to feat | #1149 (fb-C1, the carrier and K_c, replacing #1117), #1116 (fb-C2), #1152 (fb-C3 and fb-C4, replacing #1121), #1159 (fb-C5, the chat mount), #1158 (R3 chat views and R4 developer switches, replacing #1126 and #1157), #1141 (the Q7 option 3 introduction signer) and its fix #1156, #1113 (chat-wait words, inferred) | The introduction has no sender yet, on purpose (Keyring, 11-28). #1117, #1126 and #1157 were closed unmerged. GitHub shows #1121 as merged at the same minute as #1152, because #1152 carried its commits. #1118, the settled send, is the base #1149 sends on. Tests: #1142 (introduction vectors). Docs #1162 (the chat's own gate is redundant under the root's). R4 is a release-gate item for 7.7 and 7.9 together. |
| 7.10 | Step 9: revoke | Keyring | merged to feat | #1077, #1089; wired in #1103 (fb-5); routed in #1122 (R1); #1144 (each action's failure has its own line, #1122 obligation 1, inferred), #1151 (no agent action fails silently) and its cleanup #1191 (a widen or narrow failure always carries its line, 11-28 23:01 PST, inferred) | Test #1088. |
| 7.11 | Step 10a: every screen on an emulator, against the mockups | Keyring | partly merged | #1164 (the first walks, companion `2026-11-28-al-2`, 11-28 19:10 PST); #1145 (R5, the walk written, not yet run) | #1164: two walks on an Android emulator against the Fig lab VTA; linked, 2 of 6 routed states reached; the four connect states wait on a lab community (the phone has no persona), and no PR walks them yet. It names three app defects; #1173 fixes findings 3 and 8, and #1179 tells a failed persona read apart from none. Docs #1182 records that in §12 row 21. Screen-catalogue checks that lead into it: #1081, #1087, #1094, #1102. |
| 7.12 | Step 11: P0 lab and Farm validation | Keyring | not started | none in this repository | Keyring reports (11-28 17:15 PST) that the plugin half of rows 5, 7 and 8, plus A1, is proven on the Fig lab VTA with deviations declared; no PR records it yet. Supporting: fork #8 (a lab tool for the 7.12 run, merged on the fork), #1147, #1150, #1168 and #1184 (ref-25 at VTI-Fig, the lab mediator, https hosts, the mediator's URL change). This is the P0 exit, so no P0 step is "verified". |
| 7.27 | Step 23: P0 HCP increment, the demo | Brendan's side | in a PR (open) | See the HCP table | |
| 7.28 | Step 24: HCP grant model on the base path | Keyring | merged to feat | See the HCP table | |

## P1 (plan §7.0: "ships and works alone on P0"; exit at step 7.17)

| Step | Title | Owner | State | PRs | Notes |
|---|---|---|---|---|---|
| 7.13 | Step 7: add an agent to a room | Keyring (fb-P1a, fb-P1b); Brendan's side (fb-P1c on, T1, T2, B3-Z) | in a PR (open) | Merged: #1123 (B3-0, the P1 words and the rooms switch), #1124 (B3-0b room words, inferred), #1149 (fb-P1a, with fb-C1; inferred to 7.13: the brief gives no step), #1155 (fb-P1b, inferred likewise), #1133 (T1 views), #1166 (T2 views, 7.13 and 7.14), #1174 (the listed key scope in `VtaClient`, the seam fb-P1c needs, 11-28 19:03 PST, inferred) and its follow-up #1180 (a key scope to write is checked at run time, 19:57 PST), #1199 (fb-P1c, and fb-P1h, inferred; 11-29 10:27 PST), #1201 (fb-P1c, room access writes the listed key; 12:36 PST), #1177 (B3-Z, the developer switch row "Agents in rooms (P1)"; 12:46 PST). Open: #1204 (T1 to T4, the P1 views wired to the hooks, 7.13 and 7.14; ready, opened 12:11 PST), #1233 (WO-67, the room offer goes to 1.1 with an optional `roomName`, for the plugin's RM4b report; ready, opened 19:18 PST) | B3-0 and B3-Z are shared by 7.13 and 7.14. #1199 supersedes #1167: the same tree, re-created so every commit is signed off. #1167 was closed unmerged (11-29 08:41 PST); #1199's latest review is "CLEARED" (08:41 PST). #1204 touches the seam with Keyring (fb's hooks); its latest review is "CLEARED" at its head `ae5ce5d10` (21:00 PST). #1233 changes `vectors/`, a shared seam; its latest review is "NOT CLEARED" (19:38 PST) at `280ab087d`, an earlier head than today's `7d1e7301a`. #1233 is also listed under 7.15, whose RM4b it serves. Test #1239 (GATE-CI, the release gate's room conditions also read `app/container-imp.ts`; ready, opened 20:29 PST, stacked on #1228's branch, no review yet). |
| 7.14 | Step 8: mentions, mark, member list, agent sheet, "Answers other people" | Brendan's side | in a PR (open) | Merged: #1169 (fb-P1f, with fb-P1g), #1166 (T2 views), #1137 (T3 views), #1165 (T4 views), #1199 (fb-P1d, fb-P1e; 11-29 10:27 PST), #1176 (B2 = (a), the mention report message, and T5, its line in the agent chat; 11-29 10:38 PST), #1200 (B2, #1176's review points; 12:36 PST), #1177 (B3-Z; 12:46 PST). Open: #1204 (T1 to T4 wired), #1230 (IDN-L, the identity sheet waits for `useAgentIdentity` to settle; ready, opened 18:49 PST, stacked on #1204's branch, no review yet) | #1169 replaced #1132, which was closed unmerged (11-29 15:03 PST). #1176 was a shared seam: its vector is the contract the plugin's RM4 sends to. Keyring's review lane cleared it (11-28 18:33 PST) before it merged. |
| 7.15 | Step 10b: plugin, rooms, mentions and "Answers other people" | Brendan's side | in a PR (open) | Merged: #1169 (fb-P1g, "Keyring's side of 7.15"). Plugin, merged into the fork's `integration/agent-connect` on 11-29: fork #17 (the agent records the open rooms Keyring offers, RM1, inferred; 11:31 PST), #18 (the agent writes its own room records, RM2, inferred; 12:08 PST), #19 (the host lookup held to D52's bounds; 12:48 PST), #20 (a kept room offer, the registry replaced whole; 13:06 PST), #21 (the room registry belongs to the current pairing; 13:32 PST), #24 (RM3's pure half: the mention match and the owner gate on the host-recorded author; 14:49 PST), #25 (RM3's reader, from each room's host within D52's bounds; 14:56 PST), #26 (review follow-ups to #23, #24 and #25; 15:29 PST), #27 (one pass over the offered rooms keeps the owner's mentions in the inbox, fenced as room messages; 16:11 PST), #28 (the room reader lists oldest first, and a re-pair alone drops the send queue; 16:32 PST, inferred), #29 (the room-only session answers room mentions with no memory tools, no memory at start and no VTA connection, D56; 18:16 PST, inferred), #30 (RM4a, the agent's mention report to its owner; 18:47 PST), #31 (RM4b's first part, the fixed reply to a mention by someone else; 19:04 PST), #32 (RM4b's second part, the owner's report of others' mentions; 20:17 PST). Open: #1233 (WO-67, the room offer's `roomName` for RM4b's report; inferred, see 7.13). No fork PR is open at 21:45 PST | #19 to #21 are follow-ups to RM1 and RM2 (inferred). #24, #25 and #27 say in their bodies that they are RM3 (#27 its last pure part). #30 to #32 say they are RM4a and RM4b; RM4 sends the mention report whose vector #1176 adds (merged, under 7.14). RM5 and RM6 have no fork PR yet: #31 says "Answers other people" On "is RM5's and not built". Fork #33 (a member's name record the host would not give) was closed unmerged (20:49 PST); fork #34 (CI, 20:55 PST) and #35 (docs, a member's name can be stale, 21:07 PST) are not mapped to a step. Without #1233, 7.15 would be "partly merged". |
| 7.16 | Step 12: delete memory | Brendan's side (backlog 1 calls it "Brendan's 7.16"; the 11-28 agreement doesn't name it) | in a PR (open) | Merged: #1090 (logic), #1112 (U4 views); wired in #1103 (fb-5); routed in #1122 (R1). Open: #1214 (7.16-E, "Your memories" reachable from the agent details and My VTA; opened 11-29 14:13 PST, ready since 20:05 PST) | Behind the developer switch. Backlog 4's part 1 (7.16-E) found that nothing on the tip navigates to the memories list, so the step has an open part again. #1214's latest review is "NOT CLEARED" (20:09 PST) at `1a3cc646a`, an earlier head than today's `b95217fa1`. |
| 7.17 | Step 13: P1 lab validation | Brendan's side | not started | none | This is the P1 exit. The P1 lab run sheet is in docs #1175 (open, ready since 18:43 PST). Docs #1218 (P1-RUN-0, the run companion with the CI rows; merged 17:42 PST) records no lab run. Supporting: #1223 (L-ROOMS, `rooms-setup.sh`, a lab script for the P1 lab rooms; merged 19:09 PST). Like ref-25's lab PRs before 7.12, it prepares the run and is not the run, so the step stays "not started". |
| 7.23 | Step 19: give a credential to an agent's memory | Brendan's side | in a PR (open) | Merged: #1186 (K23-b, the credential envelope; 11-29 11:13 PST). Open: #1183 (U23-0 to U23-c, the credential screens as views, draft), #1193 (K23-a and K23-c to K23-f against `did:key` fakes, draft, stacked on #1186's branch; an earlier all-in-one draft of the parts the K23 stack below rebuilds; #1222's body says it "replaces #1193's K23-d; it does not build on it"), and the K23 stack, each ready and stacked on the one before it: #1208 (K23-a, the VTA client's memory and credential calls, on `feat/agent-connect`), #1215 (K23-c, the give flow), #1222 (K23-d, the reconcile, and telling the agent; opened 15:45 PST), #1224 (K23-e, the credential hooks; opened 16:21 PST), #1236 (K23-c-S, the give checks the subject before it presents; opened 19:47 PST), #1240 (K23-d-Q, the reconcile never sends an unfiltered vault query; opened 20:37 PST) | All are built to the 7.23 brief in docs #1175 (open, ready), which Keyring's review lane cleared (11-29 08:22 PST). #1186 is a shared seam: the plugin's C23-a reads its vector `credential-envelope.json`; its last review before it merged was "CLEARED" (10:37 PST). #1183's latest review is "SEAM WATCH" (08:54 PST) and #1193's "SEAM WATCH" (01:08 PST), not clearances, as both are drafts. #1208's latest review is "SEAM WATCH" (21:01 PST). #1215, #1222, #1224, #1236 and #1240 have no review yet. Test #1209 (K23-0 recorded in ref-25, with (r) on the `did:key` control; 13:24 PST). Test #1228 (K23-f, the release gate's two credential conditions; ready, opened 17:10 PST, stacked on #1224's branch, no review yet). |
| 7.24 | Step 20: a second agent host passes the conformance suite | Keyring, with the plugin | not started | none | This is plugin work. |
| 7.29 | Step 25: P1 HCP increment | Brendan's side | in a PR (open) | See the HCP table | |

## P2 (plan §7.0: each step ships alone; no tier exit)

Owners are to be decided when P1 nears done (11-28).

| Step | Title | Owner | State | PRs | Notes |
|---|---|---|---|---|---|
| 7.18 | Step 14: also delete what it remembered | to be decided | not started | none | |
| 7.19 | Step 15: headless daemon front-end | to be decided | not started | none | |
| 7.20 | Step 16: present the VDC to a third party | to be decided | not started | none | |
| 7.21 | Step 17: also cut its room access now | to be decided | not started | none | |
| 7.22 | Step 18: polish and later ideas | to be decided | not started | none | |
| 7.25 | Step 21: provider and host matrix on the daemon | to be decided | not started | none | |
| 7.26 | Step 22: join a room by scanning a code (placeholder) | to be decided | not started | none | |
| 7.30 | Step 26: P2 HCP increment | to be decided | not started | See the HCP table | |

## HCP increments (plan §7.0 lane "HCP increments", D43)

Only Keyring's work packages (track C) and the rung tests are visible in this repository. Tracks A (VTI), B (the agent
CLI and plugin) and D (the demo environment) are elsewhere and **not checked**.

| Step | Tier | Title | Owner | State | PRs | Notes |
|---|---|---|---|---|---|---|
| 7.27 | P0 | P0 HCP increment, the demo | Brendan's side | in a PR (open) | Merged: #1091 (C0), #1093 (C1 to C3, C6; docs #1104 say C1 landed inside it), #1125 (revoke notice by grant, backlog 2 track 5). Open: #1138, #1139, #1140 (U1, U2, U3 views, drafts; they replace #1109, #1110, #1111, all closed; they are a stack, #1139 on #1138's branch and #1140 on #1139's), #1130 (HCP §5.1 consent effects, the revoke notice and the reconcile, aligned with VTI's `hcp.md`), #1206 (HCP-R, the HCP routes so the demo can be driven, stacked on #1140's branch; ready since 16:34 PST), #1235 (HCP-DET, the HCP agent's details, with New memory and the revoke status line; ready, opened 19:43 PST, stacked on #1206's branch), #1232 (HCP-G, an unreadable stored time ends the notice read as a failure; draft, opened 19:13 PST, stacked on #1130's branch), #1237 (the HCP screens wired so the V0 demo runs on a dev build; draft, opened 20:06 PST, stacked on #1130's branch, inferred) | Tests: #1100 (HCP rung part 2), #1170 (C7's P0 part, the HCP jest). C8 is the design work: the plan says it is "drawn on the canvas, not as kit mockups" (the plan's Overview, "The canvas, the grant model (D42) and the HCP lane"), and frames 50 to 55 are on the tip under `agent-connect-plan/canvas/` (from #1030). Demo `agent-connect-p0-hcp`: not run. #1130's latest review: "CLEARED" at its head `bf50ee581` (11-29 21:09 PST). #1138 to #1140: "OUT OF SCOPE" for the review lane, as Brendan's side's area. #1206, #1232, #1235 and #1237 have no review yet. #1237 says it brings #1138, #1139, #1140 and #1206 together on #1130 and is to be retargeted to `feat/agent-connect` once #1130 merges; its step is inferred from its title. |
| 7.28 | P0 | HCP grant model on the base path (C9) | Keyring | merged to feat | #1099 (fb-4, "Keep it connected", built but not offered), #1192 (its sheet, as a view, 11-28 23:28 PST), #1197 (7.28(b): offered, through the sheet and one biometric, 11-29 00:14 PST) | The lab came first, as the plan says: d3 measured on VTA 0.87.2 that `acl/update` removes `expiresAt` and the entry still signs in, so `KEEP_CONNECTED_MEASURED` is now true (#1197). The Approve copy "For 4 hours, until <time>." is in the code (`ApproveUntil` in `en.json`). Test #1195 (a second press while the check is pending asks nothing more). |
| 7.29 | P1 | P1 HCP increment | Brendan's side | in a PR (open) | Merged: #1105 (C4, "What my agent saw") and its fix #1171 (an abandoned revoke notice), #1106 (C5, "Answers on"), #1108 (C10, the access-token seam only). Open: #1210 (HCP-V, C4's and C5's views, unreachable; ready since 16:34 PST, stacked on #1139's branch, no review yet) | Tests: #1170 (C7's P1 part, the HCP jest). No PR for C11, C12 or C13, the plugin's B5 and B7 to B9, or D5. Docs #1107. |
| 7.30 | P2 | P2 HCP increment | to be decided | not started | none | |

---

## Summary

### Steps per state

| Tier (plan's) | Steps | not started | in a PR (open) | partly merged | merged to feat | verified | % merged |
|---|---|---|---|---|---|---|---|
| P0, all (7.1 to 7.12, 7.27, 7.28) | 14 | 1 | 1 | 1 | 11 | 0 | **79%** |
| P0, without the HCP increments | 12 | 1 | 0 | 1 | 10 | 0 | 83% |
| P1, all (7.13 to 7.17, 7.23, 7.24, 7.29) | 8 | 2 | 6 | 0 | 0 | 0 | **0%** |
| P1, without the HCP increment | 7 | 2 | 5 | 0 | 0 | 0 | 0% |
| P2, all (7.18 to 7.22, 7.25, 7.26, 7.30) | 8 | 8 | 0 | 0 | 0 | 0 | **0%** |
| HCP increments only (7.27 to 7.30) | 4 | 1 | 2 | 0 | 1 | 0 | **25%** |

- "% merged" counts only steps in "merged to feat" (or "verified"). Partly merged steps count as not merged. 7.6
  ("merged on the fork") is counted under "merged to feat".
- The P0 open step is 7.27. 7.11 is partly merged: four of the walk's six states are not reached yet. The P0 step
  not started is 7.12, the exit.
- **Changes since the 15:45 PST snapshot.** No step changed state, so every count above is the same.
  - 7.6 stays "merged on the fork": fork #28 (inferred) opened and merged at 16:21 to 16:32 PST, and no fork PR is
    open.
  - 7.15 stays "in a PR (open)", now through #1233 (WO-67, inferred) rather than a fork PR: fork #27 to #32 merged
    (RM3's last pure part, the D56 room-only session, RM4a and RM4b), and RM5 and RM6 have no fork PR. Without #1233
    it would be "partly merged".
  - 7.17 stays "not started": #1218 (the run companion, docs) and #1223 (the lab rooms script) merged, but under the
    ledger's rules neither changes its state, and no lab run is recorded.
  - 7.13, 7.14, 7.23 and 7.27 each gained open PRs: #1233; #1230; #1222, #1224, #1236 and #1240 (and test #1228);
    #1232, #1235 and #1237.
- **Changes since the 10:45 PST snapshot** (as the 15:45 PST ledger gave them). No step moved to "merged to feat".
  Two moved back to "in a PR (open)" because a new part of theirs opened: 7.16 (#1214, 7.16-E) and 7.29 (#1210,
  HCP-V). 7.6 is "merged on the fork" again: fork #22, #23 and #26 opened and merged after 10:45 PST, the last at
  15:29. 7.15 moved from "partly merged" to "in a PR (open)" (fork #17 to #26 merged, #27 open). So P0 stays at 79%
  and P1 falls from 13% to 0%, while more of each step's work is merged than before.

### Steps merged per day (PST)

A step counts on the day of the PR that completes it. Two rules give different days, so both are shown:

- **(a) Titled:** the last merged PR whose title names the step number.
- **(b) Last mapped:** the last merged non-test, non-docs PR mapped to the step, including inferred follow-ons and the
  wiring and routing PRs.

| Day (PST) | (a) Titled | (b) Last mapped |
|---|---|---|
| 11-25 | 0 (the plan itself, #958) | 0 |
| 11-26 | 6: 7.1, 7.2, 7.3, 7.4, 7.5, 7.10 | 4: 7.1, 7.2, 7.4, 7.5 |
| 11-27 | 2: 7.7 (#1082), 7.8 (#1122) | 1: 7.3 (#1098) |
| 11-28 | 0 | 4: 7.7 (#1179), 7.8 (#1173), 7.9 (#1159), 7.10 (#1191) |
| 11-29, to 21:45 | 1: 7.28 (#1197) | 2: 7.6 (fork #28), 7.28 (#1197) |
| Total | 9 | 11 |

7.6 and 7.9 have no merged PR whose title names their step number, so rule (a) cannot date them. 7.6 is dated by
its fork PRs: the 10:45 PST snapshot dated it 11-28 (fork #15), the 15:45 PST snapshot 11-29 (fork #26, 15:29 PST),
and its last fork PR is now #28 (11-29 16:32 PST, inferred), so its day is unchanged. 7.16, counted on 11-27 in the
10:45 PST snapshot, is open again and is no longer counted. No merge since 15:45 PST completes a step.

---

## Merges not mapped to a step

These are merged into `feat/agent-connect` since the plan (#958, 11-25 17:53 PST) and change no step's state.

- **Docs:**
  - #957: the two-part plan format;
  - #958: the plan;
  - #1030: HCP increments in P0 to P2;
  - #1032;
  - #1035: acceptance lines for 7.2 to 7.4;
  - #1048: 7.5;
  - #1058: 7.2 and 7.4;
  - #1060: 7.7;
  - #1066: 7.6 and track B;
  - #1095: canvas version 45;
  - #1104: companion, C1 inside #1093;
  - #1107: HCP "Answers other people";
  - #1153: §2.6 describes vta 0.87.2 (VTI-Fig);
  - #1162: the chat's own gate is redundant under the root's (7.9);
  - #1182: §12 row 21 records 7.11's findings 3 and 8 as fixed (7.11);
  - #1188: decisions D49 to D51, the VDC grant over the chat and where the persona is resolved (7.6 and 7.9);
  - #1203: D52, agent connect's room writes reach the room's host directly, within fixed bounds (11-29 11:58 PST;
    7.13 to 7.15);
  - #1178: this ledger (12:57 PST);
  - #1202: §3.6, agents are added to open rooms only (WO-51; 13:05 PST; 7.13);
  - #1212: D53 room reads via the host, D54 the host-recorded author, D55 no memories in room replies (15:00 PST;
    7.15);
  - #1216: D56, room events on a room-only session, which is how D55 is held (15:20 PST; 7.15);
  - #1221: cite review 6104448559 in the 11-29 companion, and the PROPOSED HCP category labels (17:25 PST);
  - #1220: this ledger at 15:45 PST (17:28 PST);
  - #1218: P1-RUN-0, the P1 run companion, run 0, the CI rows (17:42 PST; 7.17);
  - #1227: how D56's room session is built, and the P1 row reads the room's records (18:04 PST; 7.15);
  - #1229: the room session's shown command is the command run, and no sign-in of the owner's environment is passed
    (18:38 PST; 7.15).
- **Tests and checks:**
  - #1050, #1051, #1067, #1115: rung tests for 7.5, 7.1, 7.2 and Q7;
  - #1074: shared control-message vectors (7.6 and 7.9);
  - #1075: release gate;
  - #1081, #1087, #1094, #1102: screen catalogue (before 7.11);
  - #1088: Revoke sheet states (7.10);
  - #1100: HCP rung part 2 (7.27);
  - #1170: HCP jest, C7's P0 and P1 parts (7.27 and 7.29);
  - #1129: MemoryPicker test;
  - #1142: introduction vectors (7.9);
  - #1145: the 7.11 walk, written (7.11);
  - #1147, #1150, #1168: ref-25 at VTI-Fig, the lab mediator, and https hosts for a release build (before 7.12);
  - #1148, #1160: VDC vectors (7.3);
  - #1184: ref-25's lab mediator moves aside only what is there when its URL changes (before 7.12);
  - #1195: a second press on Keep it connected's sheet asks nothing more (7.28);
  - #1209: K23-0 recorded in ref-25, with (r) on the `did:key` control (11-29 13:24 PST; 7.23);
  - #1223: L-ROOMS, `rooms-setup.sh`, the P1 lab rooms (19:09 PST; before 7.17).
- **Fixes and cross-cutting features:**
  - #1083: the release gate reads live code;
  - #1118: a settled send in trust-tasks, the base for fb-C1 and fb-P1a;
  - #1131: agent connect and its rooms tier absent from store builds (Alberto's decision of 11-28);
  - #1194: a listed entry whose own expiry has passed is not live, and nothing acts on it (VTA 0.87.2 keeps such an
    entry listed), and its follow-up #1196: Restore and Try again send nothing for it (7.3, 7.5 and 7.10);
  - #1219: `_many` for six ConnectedAgents count plurals in fr and pt-br, a follow-up to #1200's review (17:26 PST).
- **Chores and CI:**
  - #1086: screens' notes;
  - #1127: merge main;
  - #1190: merge main at `2c48abeb8`, which brings #1163, #1154 and four other main PRs (11-28 22:57 PST);
  - two "merge main" commits on 11-26 (00:48 and 09:26) with no PR number;
  - #1135: CI rungs;
  - #1172: the six required checks report on `merge_group` (11-28 18:20 PST). The merge queue it prepares is live:
    the ruleset "Agent connect feature branch: merge queue" has been active on `feat/agent-connect` since 11-28 18:21
    PST. It merges by squash, in ALLGREEN groups, and requires the six checks (DCO sign-off and commit signature,
    Lint+Format+Types, Testing, Workflow files, Framework tests, Type check (ratchet));
  - #1181: the DCO check says when a GitHub call fails on a queue entry, and test selection's empty-diff guard works
    there (a follow-up to #1172).
- **Before the plan:** the 60 first-parent merges from 11-20 to 11-25 14:28 are main's history from before the
  feature branch's agent connect work. Going by their titles they are rooms, mailbox, fold, CI and links work. None
  names agent connect.

### Open, not mapped to a step

- #1114: docs, draft, ref-25's test count ("NOT CLEARED", 11-27 15:37 PST).
- #1205: docs, draft, the backlog 4 brief (its parts map to 7.16, 7.17, 7.23, 7.27 and 7.29).
- #1226: docs, draft, the backlog 5 brief (opened 16:42 PST).
- #1238: docs, draft, the backlog 6 brief (opened 20:10 PST).
- #1146: a chore, ready, pins VTI at VTI-Fig (`bf35b6787`) for `openvtc`; its base is `main` ("NOT CLEARED", 11-28
  08:39 PST). Backlog 6 names it as the move of the VTI pin.

## Gaps and things not confirmed

- **The plugin:** the fork's PRs were read live, but which fork PR carries which part (P1 to P6) comes from their
  titles. Fork #15's, #22's, #23's and #28's mapping to 7.6 is inferred, and so is #17's to RM1, #18's to RM2, #19 to
  #21's and #28's to their follow-ups, and #29's (the D56 room-only session) to 7.15. #24, #25 and #27 name RM3 in their
  bodies, and #30 to #32 name RM4a and RM4b. RM5, RM6 and 7.24 have no fork PR.
- **#1233 under 7.15:** its body says it is "for Keyring's RM4b mention report on the plugin side", so it is listed
  under 7.15 as well as 7.13 (inferred). It is the only open PR that keeps 7.15 "in a PR (open)".
- **Tracks outside this repository:** HCP tracks A, B and D were not checked.
- **Missing PRs for named work:** no PR found for RM5 and RM6, or HCP C11 to C13. HCP C8 is the canvas frames 50 to
  55, which are on the tip (see 7.27).
- **7.12:** Keyring's partial proof on the Fig lab VTA is from its 11-28 corrections; no PR in this repository records
  it yet.
- **Items whose brief names no step:** fb-P1a, fb-P1b, fb-P1h, fb-2, fb-5, fb-W1 and R4. Their step mapping is marked
  "inferred". So are #1143, #1161, #1173, #1174, #1179, #1180 and #1191, which no brief names.
- **Stacked PRs** (base read from GitHub at 21:45 PST):
  - the K23 stack: #1215 on #1208's branch, #1222 on #1215's, #1224 on #1222's; #1228 and #1236 both on #1224's;
    #1240 on #1236's; #1239 on #1228's;
  - #1193 on #1186's branch, which has merged;
  - #1230 on #1204's branch;
  - the HCP views: #1139 on #1138's branch, #1140 on #1139's, #1206 on #1140's, #1235 on #1206's, #1210 on #1139's;
  - #1232 and #1237 on #1130's branch (`feat/hcp-align-vti-contract`).
- **Open PRs whose base is the default branch (`main`), not `feat/agent-connect`:** at 21:45 PST, none of the agent
  connect PRs above. Six had shown `main` as their base on 11-29, and each was set back at 20:50 PST: #1140 (on
  `main` from 12:46 PST), #1139 (from 13:30), #1208 (from 14:57), #1222 (from 16:22), #1204 (from 18:59) and #1130
  (from 19:23). #1204, #1208 and #1130 are back on `feat/agent-connect`, and #1139, #1140 and #1222 on their stacks'
  branches. Backlog 6's brief, read at those PRs' earlier bases, still lists them as on `main`. 55 open PRs have
  `main` as their base. Of these, #1146 (the VTI pin, see "Open, not mapped to a step", opened 11-28) is the only one
  that bears on a step here. The other 54 were opened from 09-14 to 11-26 and are not mapped; one of them, #1013
  (opened 11-24 PST, before the plan merged), names "the agent connect" in its title: it stamps the existing VTA
  connect's steps for timing.
- **R4** (the developer switches, #1158) is a release-gate item for 7.7 and 7.9 together. It is listed under 7.9
  because #1158 also carries R3.
- **On `main`, not yet in `feat/agent-connect`:** #1189 (VTI-Q49: an agent cannot learn the granter of its own ACL
  entry), #1198 (VTI-45 reported upstream) and #1213 (VTI-Q51, a delegate room watch or read; 11-29 13:59 PST), all
  docs. They reach the feature branch with the next merge of main.
  #1154 and #1163 arrived through #1190.
