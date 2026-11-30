# Agent connect: plan ledger

Each step of [`docs/plans/agent-connect-plan.md`](../plans/agent-connect-plan.md) (§7) with its owner, its state and
the pull requests that carry it. Kept by hand: it is a snapshot, not a live view.

**As of 2026-11-29, about 15:45 PST.** All times are Pacific (PST, UTC-8). First drafted 2026-11-28 at 08:25 PST;
Keyring's corrections of 17:15 PST applied; every row then refreshed from GitHub at 18:20 PST. Keyring's review of
this ledger (18:35 PST) corrected its rows, and those rows, the merges and the open PRs' reviews were read again at
18:50 PST. Keyring's review of 11-29 (10:37 PST) found its rows stale, so every row, the merges, the open PRs and
the plugin fork were read again from GitHub at 10:40 to 10:45 PST on 11-29. After #1178 and #1202 merged, every row,
the merges since that snapshot, the open PRs and the plugin fork were read again from GitHub at 15:30 to 15:45 PST
on 11-29, and the rows that Keyring's backlog 4 brief (`docs/agent-connect-backlog-4`, "Already done, but still
marked open in the docs") lists for this ledger were corrected.

## Sources

- **Plan:** `docs/plans/agent-connect-plan.md` on `feat/agent-connect`, revision 6: 30 steps (7.1 to 7.30) in three
  tiers. #1188 (11-28 23:27 PST) recorded decisions D49 to D51 in it, #1203 (11-29 11:58 PST) D52, #1212 (15:00
  PST) D53 to D55 and #1216 (15:20 PST) D56, and #1202 (13:05 PST) says in §3.6 that agents are added to open rooms
  only; none changed the step list. The newest `docs/agent-connect-plan*` branch, `docs/agent-connect-plan-hcp`
  (last commit 11-25 18:03 PST), has the same step list.
- **Briefs** (map work items to steps):
  - backlog 1: `docs/agent-connect-backlog-1` (fb-1 to fb-5, HCP parts 1 to 5, U1 to U5);
  - backlog 2: `docs/agent-connect-backlog-2` (fb-W1, fb-C1 to fb-C5, R1 to R5, plugin P1 to P6);
  - backlog 3: `docs/agent-connect-backlog-3` at `7db740218` (fb-P1a to fb-P1h, B3-0, B3-Z, T1 to T5, RM1 to RM6);
  - backlog 4: `docs/agent-connect-backlog-4` (#1205, open, draft; parts 1 to 14, among them 7.16-E, K23-a, K23-c,
    HCP-R, HCP-V and P1-RUN-0).
- **Merged:** pull requests merged into `feat/agent-connect`, from GitHub. The tip is `9ae8ba785` (#1216), merged
  11-29 15:20 PST. Since #1176 (10:38 PST, the last merge in the 10:45 PST snapshot) these merged: #1186 (11:13),
  #1203 (11:58), #1201 and #1200 (12:36), #1177 (12:46), #1178 (this ledger, 12:57), #1202 (13:05), #1209 (13:24),
  #1212 (15:00) and #1216 (15:20). Since 11-28 18:21 PST the merge queue squashes each PR onto the tip (see #1172 below).
- **Open PRs:** read live on 11-28 (18:10 to 18:20 and 18:50 PST) and again on 11-29 (10:40 to 10:45 and 15:30 to
  15:45 PST), with their latest formal review. Stacked PRs (whose base is another PR's branch) are included. No open
  PR has a GitHub review decision; the review lane's verdicts are in its review
  bodies ("CLEARED at", "NOT CLEARED at", "OUT OF SCOPE at", "SEAM WATCH at").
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
| merged on the fork | **Added for this ledger, for 7.6 only** (7.6 is in it: fork #26, its last open PR, merged 11-29 15:29 PST). Every PR for the step on the plugin fork has merged into the fork's `integration/agent-connect`, and none is open. The plugin is not in this repository, so this stands in for "merged to feat" and is counted as merged. |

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
| 7.6 | Step 10: plugin, pairing and chat | Keyring | merged on the fork | Fork PRs, not in this repository. None is open. Merged into the fork's `integration/agent-connect`: the first 16 (11-28, 18:07 to 23:20 PST), and fork #22 (the owner's send queue is kept across a restart, "the later item from #15", 11-29 13:53 PST, inferred), #23 (its follow-up, 14:48 PST, inferred) and #26 (review follow-ups to #23, #24 and #25, among them the send queue's; 15:29 PST): fork #1 (pair registers the agent and proves every memory), #2 (pair refuses a VTA with no mediator), #3 (accept the introduction only from the entry's granter), #4 (the core of the agent's mediator session), #5 (P1, signed envelope, 18:20 PST), #6 (P2, inbox, 18:21 PST), #9 (P3, VDC grant check, 18:27 PST), #10 (P4, `deviceEnrol`, 18:35 PST), #7 (serve owns the mediator session, 19:00 PST), #12 (P6, inbox and status, 19:01 PST), #11 (P5, channel, 19:30 PST), #13 (serve rebuilds a dead session, 19:32 PST), #14 (serve's reconnect loop moves into `connect::owner`, 19:58 PST), #15 (the owner answers Keyring's VDC grant over the chat, D49 and D50, 23:05 PST, inferred) | Fork #8 (a fake Keyring and mediator, and a lab tool for 7.12, 19:01 PST) and #16 (the owner's and the acceptance's signer checks, 23:20 PST) are test PRs. Docs #1066. Shared control-message vectors #1074. The step was "in a PR (open)" on 11-29 while each of fork #22, #23 and #26 was open (the last from 15:06 to 15:29 PST); #26 carries #23's review points as well as the room reader's (7.15), so it is listed under both. The plugin's RM parts are under 7.15. 7.24 has no fork PR. |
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
| 7.13 | Step 7: add an agent to a room | Keyring (fb-P1a, fb-P1b); Brendan's side (fb-P1c on, T1, T2, B3-Z) | in a PR (open) | Merged: #1123 (B3-0, the P1 words and the rooms switch), #1124 (B3-0b room words, inferred), #1149 (fb-P1a, with fb-C1; inferred to 7.13: the brief gives no step), #1155 (fb-P1b, inferred likewise), #1133 (T1 views), #1166 (T2 views, 7.13 and 7.14), #1174 (the listed key scope in `VtaClient`, the seam fb-P1c needs, 11-28 19:03 PST, inferred) and its follow-up #1180 (a key scope to write is checked at run time, 19:57 PST), #1199 (fb-P1c, and fb-P1h, inferred; 11-29 10:27 PST), #1201 (fb-P1c, room access writes the listed key; 12:36 PST), #1177 (B3-Z, the developer switch row "Agents in rooms (P1)"; 12:46 PST). Open: #1204 (T1 to T4, the P1 views wired to the hooks, 7.13 and 7.14; ready, opened 12:11 PST) | B3-0 and B3-Z are shared by 7.13 and 7.14. #1199 supersedes #1167: the same tree, re-created so every commit is signed off. #1167 was closed unmerged (11-29 08:41 PST); #1199's latest review is "CLEARED" (08:41 PST). #1204 touches the seam with Keyring (fb's hooks) and has no formal review yet. |
| 7.14 | Step 8: mentions, mark, member list, agent sheet, "Answers other people" | Brendan's side | in a PR (open) | Merged: #1169 (fb-P1f, with fb-P1g), #1166 (T2 views), #1137 (T3 views), #1165 (T4 views), #1199 (fb-P1d, fb-P1e; 11-29 10:27 PST), #1176 (B2 = (a), the mention report message, and T5, its line in the agent chat; 11-29 10:38 PST), #1200 (B2, #1176's review points; 12:36 PST), #1177 (B3-Z; 12:46 PST). Open: #1204 (T1 to T4 wired) | #1169 replaced #1132, which was closed unmerged (11-29 15:03 PST). #1176 was a shared seam: its vector is the contract the plugin's RM4 sends to. Keyring's review lane cleared it (11-28 18:33 PST) before it merged. |
| 7.15 | Step 10b: plugin, rooms, mentions and "Answers other people" | Brendan's side | in a PR (open) | Merged: #1169 (fb-P1g, "Keyring's side of 7.15"). Plugin, merged into the fork's `integration/agent-connect` on 11-29: fork #17 (the agent records the open rooms Keyring offers, RM1, inferred; 11:31 PST), #18 (the agent writes its own room records, RM2, inferred; 12:08 PST), #19 (the host lookup held to D52's bounds; 12:48 PST), #20 (a kept room offer, the registry replaced whole; 13:06 PST), #21 (the room registry belongs to the current pairing; 13:32 PST), #24 (RM3's pure half: the mention match and the owner gate on the host-recorded author; 14:49 PST), #25 (RM3's reader, from each room's host within D52's bounds; 14:56 PST), #26 (review follow-ups to #23, #24 and #25; 15:29 PST). Open: fork #27 (one pass over the offered rooms keeps the owner's mentions in the inbox, fenced as room messages; opened 15:35 PST) | #19 to #21 are follow-ups to RM1 and RM2 (inferred). #24, #25 and #27 say in their bodies that they are RM3 (#27 its last pure part, which nothing calls yet). RM4 to RM6 have no fork PR yet; RM4 sends the mention report whose vector #1176 adds (merged, under 7.14). |
| 7.16 | Step 12: delete memory | Brendan's side (backlog 1 calls it "Brendan's 7.16"; the 11-28 agreement doesn't name it) | in a PR (open) | Merged: #1090 (logic), #1112 (U4 views); wired in #1103 (fb-5); routed in #1122 (R1). Open: #1214 (7.16-E, "Your memories" reachable from the agent details and My VTA; draft, opened 11-29 14:13 PST) | Behind the developer switch. Backlog 4's part 1 (7.16-E) found that nothing on the tip navigates to the memories list, so the step has an open part again. That brief holds the part until 7.16's owner and entrances are decided. |
| 7.17 | Step 13: P1 lab validation | Brendan's side | not started | none | This is the P1 exit. The P1 lab run sheet is in docs #1175 (open, draft). Docs #1218 (P1-RUN-0, the run companion with the CI rows; open, draft) records no lab run. |
| 7.23 | Step 19: give a credential to an agent's memory | Brendan's side | in a PR (open) | Merged: #1186 (K23-b, the credential envelope; 11-29 11:13 PST). Open: #1183 (U23-0 to U23-c, the credential screens as views, draft), #1193 (K23-a and K23-c to K23-f against `did:key` fakes, draft, stacked on #1186's branch), #1208 (K23-a, the VTA client's memory and credential calls, draft; its base on GitHub is `main`), #1215 (K23-c, the give flow, draft, stacked on #1208's branch) | All are built to the 7.23 brief in docs #1175 (open, draft), which Keyring's review lane cleared (11-29 08:22 PST). #1186 is a shared seam: the plugin's C23-a reads its vector `credential-envelope.json`; its last review before it merged was "CLEARED" (10:37 PST). #1183's latest review is "SEAM WATCH" (08:54 PST) and #1193's "SEAM WATCH" (01:08 PST), not clearances, as both are drafts. #1208 and #1215 have no review yet. Test #1209 (K23-0 recorded in ref-25, with (r) on the `did:key` control; 13:24 PST). |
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
| 7.27 | P0 | P0 HCP increment, the demo | Brendan's side | in a PR (open) | Merged: #1091 (C0), #1093 (C1 to C3, C6; docs #1104 say C1 landed inside it), #1125 (revoke notice by grant, backlog 2 track 5). Open: #1138, #1139, #1140 (U1, U2, U3 views, drafts; they replace #1109, #1110, #1111, all closed; they were opened as a stack, #1139 on #1138's branch and #1140 on #1139's, and GitHub now shows `main` as #1139's and #1140's base), #1130 (HCP §5.1 consent effects, the revoke notice and the reconcile, aligned with VTI's `hcp.md`), #1206 (HCP-R, the HCP routes so the demo can be driven, draft, stacked on #1140's branch) | Tests: #1100 (HCP rung part 2), #1170 (C7's P0 part, the HCP jest). C8 is the design work: the plan says it is "drawn on the canvas, not as kit mockups" (the plan's Overview, "The canvas, the grant model (D42) and the HCP lane"), and frames 50 to 55 are on the tip under `agent-connect-plan/canvas/` (from #1030). Demo `agent-connect-p0-hcp`: not run. #1130's latest review: "NOT CLEARED" (11-29 13:00 PST). #1138 to #1140: "OUT OF SCOPE" for the review lane, as Brendan's side's area. #1206 has no review yet. |
| 7.28 | P0 | HCP grant model on the base path (C9) | Keyring | merged to feat | #1099 (fb-4, "Keep it connected", built but not offered), #1192 (its sheet, as a view, 11-28 23:28 PST), #1197 (7.28(b): offered, through the sheet and one biometric, 11-29 00:14 PST) | The lab came first, as the plan says: d3 measured on VTA 0.87.2 that `acl/update` removes `expiresAt` and the entry still signs in, so `KEEP_CONNECTED_MEASURED` is now true (#1197). The Approve copy "For 4 hours, until <time>." is in the code (`ApproveUntil` in `en.json`). Test #1195 (a second press while the check is pending asks nothing more). |
| 7.29 | P1 | P1 HCP increment | Brendan's side | in a PR (open) | Merged: #1105 (C4, "What my agent saw") and its fix #1171 (an abandoned revoke notice), #1106 (C5, "Answers on"), #1108 (C10, the access-token seam only). Open: #1210 (HCP-V, C4's and C5's views, unreachable; draft, stacked on #1139's branch, no review yet) | Tests: #1170 (C7's P1 part, the HCP jest). No PR for C11, C12 or C13, the plugin's B5 and B7 to B9, or D5. Docs #1107. |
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
- **Changes since the 10:45 PST snapshot.** No step moved to "merged to feat". Two moved back to "in a PR (open)"
  because a new part of theirs opened: 7.16 (#1214, 7.16-E) and 7.29 (#1210, HCP-V). 7.6 is "merged on the fork"
  again: fork #22, #23 and #26 opened and merged after 10:45 PST, the last at 15:29. 7.15 moved from "partly merged"
  to "in a PR (open)" (fork #17 to #26 merged, #27 open). So P0 stays at 79% and P1 falls from 13% to 0%, while more
  of each step's work is merged than before.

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
| 11-29, to 15:45 | 1: 7.28 (#1197) | 2: 7.6 (fork #26), 7.28 (#1197) |
| Total | 9 | 11 |

7.6 and 7.9 have no merged PR whose title names their step number, so rule (a) cannot date them. 7.6 is dated by
its fork PRs: the 10:45 PST snapshot dated it 11-28 (fork #15), and its last fork PR is now #26 (11-29 15:29 PST).
7.16, counted on 11-27 in that snapshot, is open again and is no longer counted.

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
  - #1216: D56, room events on a room-only session, which is how D55 is held (15:20 PST; 7.15).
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
  - #1209: K23-0 recorded in ref-25, with (r) on the `did:key` control (11-29 13:24 PST; 7.23).
- **Fixes and cross-cutting features:**
  - #1083: the release gate reads live code;
  - #1118: a settled send in trust-tasks, the base for fb-C1 and fb-P1a;
  - #1131: agent connect and its rooms tier absent from store builds (Alberto's decision of 11-28);
  - #1194: a listed entry whose own expiry has passed is not live, and nothing acts on it (VTA 0.87.2 keeps such an
    entry listed), and its follow-up #1196: Restore and Try again send nothing for it (7.3, 7.5 and 7.10).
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
- #1219: a fix, draft, `_many` for six ConnectedAgents count plurals in fr and pt-br (a follow-up to #1200's review).

## Gaps and things not confirmed

- **The plugin:** the fork's PRs were read live, but which fork PR carries which part (P1 to P6) comes from their
  titles. Fork #15's, #22's and #23's mapping to 7.6 is inferred, and so is #17's to RM1, #18's to RM2 and #19 to #21's
  to their follow-ups. #24, #25 and #27 name RM3 in their bodies. RM4 to RM6 and 7.24 have no fork PR.
- **Tracks outside this repository:** HCP tracks A, B and D were not checked.
- **Missing PRs for named work:** no PR found for RM4 to RM6, or HCP C11 to C13. HCP C8 is the canvas frames 50 to
  55, which are on the tip (see 7.27).
- **7.12:** Keyring's partial proof on the Fig lab VTA is from its 11-28 corrections; no PR in this repository records
  it yet.
- **Items whose brief names no step:** fb-P1a, fb-P1b, fb-P1h, fb-2, fb-5, fb-W1 and R4. Their step mapping is marked
  "inferred". So are #1143, #1161, #1173, #1174, #1179, #1180 and #1191, which no brief names.
- **Stacked and retargeted PRs:** #1193 is stacked on #1186's branch, which has merged; #1215 on #1208's; #1206 on
  #1140's; #1210 on #1139's. #1139, #1140 and #1208 show `main` as their base on GitHub, not `feat/agent-connect`.
- **R4** (the developer switches, #1158) is a release-gate item for 7.7 and 7.9 together. It is listed under 7.9
  because #1158 also carries R3.
- **On `main`, not yet in `feat/agent-connect`:** #1189 (VTI-Q49: an agent cannot learn the granter of its own ACL
  entry), #1198 (VTI-45 reported upstream) and #1213 (VTI-Q51, a delegate room watch or read; 11-29 13:59 PST), all
  docs. They reach the feature branch with the next merge of main.
  #1154 and #1163 arrived through #1190.
