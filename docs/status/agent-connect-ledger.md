# Agent connect: plan ledger

Each step of [`docs/plans/agent-connect-plan.md`](../plans/agent-connect-plan.md) (§7) with its owner, its state and
the pull requests that carry it. Kept by hand: it is a snapshot, not a live view.

**As of 2026-11-29, about 10:45 PST.** All times are Pacific (PST, UTC-8). First drafted 2026-11-28 at 08:25 PST;
Keyring's corrections of 17:15 PST applied; every row then refreshed from GitHub at 18:20 PST. Keyring's review of
this ledger (18:35 PST) corrected its rows, and those rows, the merges and the open PRs' reviews were read again at
18:50 PST. Keyring's review of 11-29 (10:37 PST) found its rows stale, so every row, the merges, the open PRs and
the plugin fork were read again from GitHub at 10:40 to 10:45 PST on 11-29.

## Sources

- **Plan:** `docs/plans/agent-connect-plan.md` on `feat/agent-connect`, revision 6: 30 steps (7.1 to 7.30) in three
  tiers. #1188 (11-28 23:27 PST) recorded decisions D49 to D51 in it without changing the step list. The newest
  `docs/agent-connect-plan*` branch, `docs/agent-connect-plan-hcp` (last commit 11-25 18:03 PST), has the same step
  list.
- **Briefs** (map work items to steps):
  - backlog 1: `docs/agent-connect-backlog-1` (fb-1 to fb-5, HCP parts 1 to 5, U1 to U5);
  - backlog 2: `docs/agent-connect-backlog-2` (fb-W1, fb-C1 to fb-C5, R1 to R5, plugin P1 to P6);
  - backlog 3: `docs/agent-connect-backlog-3` at `7db740218` (fb-P1a to fb-P1h, B3-0, B3-Z, T1 to T5, RM1 to RM6).
- **Merged:** pull requests merged into `feat/agent-connect`, from GitHub. The tip is `5dd2c9f04` (#1176), merged
  11-29 10:38 PST. Since 11-28 18:21 PST the merge queue squashes each PR onto the tip (see #1172 below).
- **Open PRs:** read live on 11-28 (18:10 to 18:20 and 18:50 PST) and again on 11-29 (10:40 to 10:45 PST), with
  their latest formal review. No open PR has a GitHub review decision; the review lane's verdicts are in its review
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
| in a PR (open) | At least one PR for the step is open. Some parts may already be merged. |
| merged to feat | Every part of the step that a brief or a PR title names has merged into `feat/agent-connect`. |
| verified | The plan or a merged PR says a phase-end check passed. **No step qualifies.** No P0 or P1 exit run (7.12, 7.17) has merged. |
| partly merged | **Added for this ledger.** Some of the step's work packages are merged, the rest have no PR, and none is open. It is counted as not merged. |
| merged on the fork | **Added for this ledger, for 7.6 only.** Every PR for the step on the plugin fork has merged into the fork's `integration/agent-connect`, and none is open. The plugin is not in this repository, so this stands in for "merged to feat" and is counted as merged. |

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
| 7.6 | Step 10: plugin, pairing and chat | Keyring | merged on the fork | Fork PRs, not in this repository. All 16 have merged into the fork's `integration/agent-connect` (11-28, 18:07 to 23:20 PST), and none is open: fork #1 (pair registers the agent and proves every memory), #2 (pair refuses a VTA with no mediator), #3 (accept the introduction only from the entry's granter), #4 (the core of the agent's mediator session), #5 (P1, signed envelope, 18:20 PST), #6 (P2, inbox, 18:21 PST), #9 (P3, VDC grant check, 18:27 PST), #10 (P4, `deviceEnrol`, 18:35 PST), #7 (serve owns the mediator session, 19:00 PST), #12 (P6, inbox and status, 19:01 PST), #11 (P5, channel, 19:30 PST), #13 (serve rebuilds a dead session, 19:32 PST), #14 (serve's reconnect loop moves into `connect::owner`, 19:58 PST), #15 (the owner answers Keyring's VDC grant over the chat, D49 and D50, 23:05 PST, inferred) | Fork #8 (a fake Keyring and mediator, and a lab tool for 7.12, 19:01 PST) and #16 (the owner's and the acceptance's signer checks, 23:20 PST) are test PRs. Docs #1066. Shared control-message vectors #1074. The plugin's RM parts (7.15) and 7.24 have no fork PR. |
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
| 7.13 | Step 7: add an agent to a room | Keyring (fb-P1a, fb-P1b); Brendan's side (fb-P1c on, T1, T2, B3-Z) | in a PR (open) | Merged: #1123 (B3-0, the P1 words and the rooms switch), #1124 (B3-0b room words, inferred), #1149 (fb-P1a, with fb-C1; inferred to 7.13: the brief gives no step), #1155 (fb-P1b, inferred likewise), #1133 (T1 views), #1166 (T2 views, 7.13 and 7.14), #1174 (the listed key scope in `VtaClient`, the seam fb-P1c needs, 11-28 19:03 PST, inferred) and its follow-up #1180 (a key scope to write is checked at run time, 19:57 PST), #1199 (fb-P1c, and fb-P1h, inferred; 11-29 10:27 PST). Open: #1177 (B3-Z, the developer switch row "Agents in rooms (P1)") | B3-0 and B3-Z are shared by 7.13 and 7.14. #1199 supersedes #1167: the same tree, re-created so every commit is signed off. #1167 was closed unmerged (11-29 08:41 PST); #1199's latest review is "CLEARED" (08:41 PST). #1177's latest review is "NOT CLEARED" (11-29 10:38 PST): onto the tip after #1199 it merges cleanly, but the merged tree fails the release gate. |
| 7.14 | Step 8: mentions, mark, member list, agent sheet, "Answers other people" | Brendan's side | in a PR (open) | Merged: #1169 (fb-P1f, with fb-P1g), #1166 (T2 views), #1137 (T3 views), #1165 (T4 views), #1199 (fb-P1d, fb-P1e; 11-29 10:27 PST), #1176 (B2 = (a), the mention report message, and T5, its line in the agent chat; 11-29 10:38 PST). Open: #1177 (B3-Z) | #1169 replaces #1132, which is still open as a draft ("NOT CLEARED", 11-27 21:38 PST). #1176 was a shared seam: its vector is the contract the plugin's RM4 sends to. Keyring's review lane cleared it (11-28 18:33 PST) before it merged. |
| 7.15 | Step 10b: plugin, rooms, mentions and "Answers other people" | Brendan's side | partly merged | Merged: #1169 (fb-P1g, "Keyring's side of 7.15"). Plugin RM1 to RM6: no PR on the fork | RM4 sends the mention report whose vector #1176 adds (merged, under 7.14). The plugin's RM parts follow its P1 to P6 (7.6). |
| 7.16 | Step 12: delete memory | Brendan's side (backlog 1 calls it "Brendan's 7.16"; the 11-28 agreement doesn't name it) | merged to feat | #1090 (logic), #1112 (U4 views); wired in #1103 (fb-5); routed in #1122 (R1) | Behind the developer switch. |
| 7.17 | Step 13: P1 lab validation | Brendan's side | not started | none | This is the P1 exit. The P1 lab run sheet is in docs #1175 (open, draft). |
| 7.23 | Step 19: give a credential to an agent's memory | Brendan's side | in a PR (open) | Open: #1186 (K23-b, the credential envelope), #1183 (U23-0 to U23-c, the credential screens as views, draft) | Both are built to the 7.23 brief in docs #1175 (open, draft), which Keyring's review lane cleared (11-29 08:22 PST). #1186 is a shared seam: the plugin's C23-a reads its vector `credential-envelope.json`. Its latest review is "CLEARED" (11-29 10:37 PST). #1183's is "SEAM WATCH" (11-29 08:54 PST), not a clearance, as it is a draft. |
| 7.24 | Step 20: a second agent host passes the conformance suite | Keyring, with the plugin | not started | none | This is plugin work. |
| 7.29 | Step 25: P1 HCP increment | Brendan's side | partly merged | See the HCP table | |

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
| 7.27 | P0 | P0 HCP increment, the demo | Brendan's side | in a PR (open) | Merged: #1091 (C0), #1093 (C1 to C3, C6; docs #1104 say C1 landed inside it), #1125 (revoke notice by grant, backlog 2 track 5). Open: #1138, #1139, #1140 (U1, U2, U3 views, drafts; they replace #1109, #1110, #1111, all closed; #1139 is stacked on #1138's branch and #1140 on #1139's), #1130 (HCP §5.1 consent effects, the revoke notice and the reconcile, aligned with VTI's `hcp.md`) | Tests: #1100 (HCP rung part 2), #1170 (C7's P0 part, the HCP jest). C8: no PR identified. Demo `agent-connect-p0-hcp`: not run. #1130's latest review: "NOT CLEARED" (11-28 07:47 PST). #1138 to #1140: "OUT OF SCOPE" for the review lane, as Brendan's side's area. |
| 7.28 | P0 | HCP grant model on the base path (C9) | Keyring | merged to feat | #1099 (fb-4, "Keep it connected", built but not offered), #1192 (its sheet, as a view, 11-28 23:28 PST), #1197 (7.28(b): offered, through the sheet and one biometric, 11-29 00:14 PST) | The lab came first, as the plan says: d3 measured on VTA 0.87.2 that `acl/update` removes `expiresAt` and the entry still signs in, so `KEEP_CONNECTED_MEASURED` is now true (#1197). The Approve copy "For 4 hours, until <time>." is in the code (`ApproveUntil` in `en.json`). Test #1195 (a second press while the check is pending asks nothing more). |
| 7.29 | P1 | P1 HCP increment | Brendan's side | partly merged | #1105 (C4, "What my agent saw") and its fix #1171 (an abandoned revoke notice), #1106 (C5, "Answers on"), #1108 (C10, the access-token seam only) | Tests: #1170 (C7's P1 part, the HCP jest). No PR for C11, C12 or C13, the plugin's B5 and B7 to B9, or D5. Docs #1107. |
| 7.30 | P2 | P2 HCP increment | to be decided | not started | none | |

---

## Summary

### Steps per state

| Tier (plan's) | Steps | not started | in a PR (open) | partly merged | merged to feat | verified | % merged |
|---|---|---|---|---|---|---|---|
| P0, all (7.1 to 7.12, 7.27, 7.28) | 14 | 1 | 1 | 1 | 11 | 0 | **79%** |
| P0, without the HCP increments | 12 | 1 | 0 | 1 | 10 | 0 | 83% |
| P1, all (7.13 to 7.17, 7.23, 7.24, 7.29) | 8 | 2 | 3 | 2 | 1 | 0 | **13%** |
| P1, without the HCP increment | 7 | 2 | 3 | 1 | 1 | 0 | 14% |
| P2, all (7.18 to 7.22, 7.25, 7.26, 7.30) | 8 | 8 | 0 | 0 | 0 | 0 | **0%** |
| HCP increments only (7.27 to 7.30) | 4 | 1 | 1 | 1 | 1 | 0 | **25%** |

- "% merged" counts only steps in "merged to feat" (or "verified"). Partly merged steps count as not merged. 7.6
  ("merged on the fork") is counted under "merged to feat".
- The P0 open step is 7.27. 7.11 is partly merged: four of the walk's six states are not reached yet. The P0 step
  not started is 7.12, the exit.

### Steps merged per day (PST)

A step counts on the day of the PR that completes it. Two rules give different days, so both are shown:

- **(a) Titled:** the last merged PR whose title names the step number.
- **(b) Last mapped:** the last merged non-test, non-docs PR mapped to the step, including inferred follow-ons and the
  wiring and routing PRs.

| Day (PST) | (a) Titled | (b) Last mapped |
|---|---|---|
| 11-25 | 0 (the plan itself, #958) | 0 |
| 11-26 | 6: 7.1, 7.2, 7.3, 7.4, 7.5, 7.10 | 4: 7.1, 7.2, 7.4, 7.5 |
| 11-27 | 3: 7.7 (#1082), 7.8 (#1122), 7.16 (#1112) | 2: 7.3 (#1098), 7.16 (#1122) |
| 11-28 | 0 | 5: 7.6 (fork #15), 7.7 (#1179), 7.8 (#1173), 7.9 (#1159), 7.10 (#1191) |
| 11-29, to 10:45 | 1: 7.28 (#1197) | 1: 7.28 (#1197) |
| Total | 10 | 12 |

7.6 and 7.9 have no merged PR whose title names their step number, so rule (a) cannot date them. 7.6 is dated by
its fork PRs.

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
  - #1188: decisions D49 to D51, the VDC grant over the chat and where the persona is resolved (7.6 and 7.9).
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
  - #1195: a second press on Keep it connected's sheet asks nothing more (7.28).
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

## Gaps and things not confirmed

- **The plugin:** the fork's PRs were read live, but which fork PR carries which part (P1 to P6) comes from their
  titles, and fork #15's mapping to 7.6 is inferred. RM1 to RM6 and 7.24 have no fork PR.
- **Tracks outside this repository:** HCP tracks A, B and D were not checked.
- **Missing PRs for named work:** no PR found for RM1 to RM6, or HCP C8 and C11 to C13.
- **7.12:** Keyring's partial proof on the Fig lab VTA is from its 11-28 corrections; no PR in this repository records
  it yet.
- **Items whose brief names no step:** fb-P1a, fb-P1b, fb-P1h, fb-2, fb-5, fb-W1 and R4. Their step mapping is marked
  "inferred". So are #1143, #1161, #1173, #1174, #1179, #1180 and #1191, which no brief names.
- **R4** (the developer switches, #1158) is a release-gate item for 7.7 and 7.9 together. It is listed under 7.9
  because #1158 also carries R3.
- **On `main`, not yet in `feat/agent-connect`:** #1189 (VTI-Q49: an agent cannot learn the granter of its own ACL
  entry) and #1198 (VTI-45 reported upstream), both docs. They reach the feature branch with the next merge of main.
  #1154 and #1163 arrived through #1190.
