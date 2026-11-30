# Agent connect: backlog 5, more parts for Brendan's side (draft, 2026-11-30)

> **Coordinator's notes before you start (2026-11-30).**
> - **Part 6 (K23-c-S) first among the K23 parts:** the subject check before present was lost in the replacement stack;
>   please restore it before the give flow is wired.
> - **Part 5 (HCP-DET):** check what #1206's decision 5 says about a details route before building; if it rules a
>   route out, that's a decision to reopen, not a part.
> - **Part 8 (GATE-CI) and part 12 (U23-W4)** touch shared files (the release gate; our `chat/useAgentChat.ts`).
>   Tell us before they open, as with part 7 of backlog 4.
> - Our review lane's `CLEARED at <head>` on a ready PR covers the shared seam files and the mechanical checks only.

Twelve PR-sized parts for an overnight run, each about 30 to 60 minutes of worker time, all in Brendan's side's area
(HCP, P1 from fb-P1c on, 7.16, 7.17 and 7.23). None needs our lab, a VTI-45 fix (VTI #2896) or an undecided ruling.
None repeats an open PR or a backlog 4 part, except that parts 9 to 12 split backlog 4's part 10 (U23-W) into four
smaller PRs, now that the seam it needs is known.

**What was read**

- **Feature branch:** `feat/agent-connect` at `9ae8ba785`.
- **Backlog 4:** `docs/briefs/2026-11-29-agent-connect-backlog-4.md` on `docs/agent-connect-backlog-4` (#1205,
  `29a6d9256`).
- **Plan:** `docs/plans/agent-connect-plan.md` at the tip. "Plan :N" is a line in that file.
- **7.23 brief:** `docs/briefs/2026-11-29-agent-connect-7.23.md` on #1175's head `8922ca225`. "Brief :N" is a line in
  that file. The P1 lab sheet is read from the same head.
- **HCP companion:** `agent-connect-plan/2026-11-25-bam.md` at the tip.
- **Open PRs, at their heads:** #1208 `2dfeca49c`, #1215 `9f4115609`, #1222 `3dd5ea361`, #1224 `0b83d7318`, #1206
  `e5e911f89`, #1210 `1819d655e`, #1214 `1a3cc646a`, #1218, #1219, #1220, #1221, #1223, #1204 `ae5ce5d10`, #1183
  `bcff5be47`, #1130 `b60083a6f`, #1138 `85a2e8ad9`, #1140 `aa46f1bc7`.
- **Formal reviews** on #1130, #1167, #1175, #1176, #1177, #1178, #1183, #1186, #1193, #1199, #1200, #1201 and #1202.
  Every point marked non-blocking (or "not holding", "small", "for the author's judgement") was checked at the PR's
  current head or on feat. Most are already done: #1176's four in #1200, #1200's in #1219, #1186's four in that PR,
  #1175's in its later heads, #1178's in #1220, #1202's in #1221. The review points still open are parts 3, 4, 6 and 8.
  Parts 2, 5, 7 and 12 come from the open PRs' own "open question" and "stopped" sections.

**Seam files.** These are the named seam files: `services.ts`, the release gate (`releaseGate.test.ts`), the
`components.test.tsx` reachability list, `vectors/`, `hcp/types.ts` and `ConnectedAgentsProvider.tsx`. Each part says
which of them it touches. Parts that touch our chat files are marked **OUR CHAT FILES**. Our review lane should see
those before they open.

---

## The parts, in dependency order

### 1. LS-1: bring the P1 lab sheet up to date (7.17)

- **Source:** backlog 4, "Already done, but still marked open in the docs", "In the P1 lab sheet". #1218's companion
  notes the same stale lines but leaves the sheet alone.
- **Scope:**
  - Update `docs/status/agent-connect-p1-lab-sheet.md` (#1175) to the tip.
    - #1167 was re-created as #1199, and #1199 has merged. Rows L1 to L4, L6 and L10 to L12, and "Missing" at
      :158, :182, :204 and :225, still name #1167. #1174, #1168 and #1164 have merged too.
    - B3-Z is #1177 (merged), and the wiring is #1204 (open). The fork's PR list has changed (:16-17).
  - Change PR states and "Missing" lines only. Every row's result stays "Not run". The sheet's claims don't change.
- **Depends on:** #1175 (as a commit on it, or a follow-up once it merges).
- **Seam files:** none (docs).

### 2. IDN-L: `useAgentIdentity` says when it is still loading (7.14)

- **Source:** #1204, "Stop-and-say" item 6. While the hook loads it answers `'none'`, so an agent's identity sheet
  shows the person body for a moment. "A loading state would fix it."
- **Scope:**
  - `rooms/hooks.ts`: `useAgentIdentity` gains a loading value, separate from `'none'`.
  - `RoomIdentitySheet` draws neither body until the hook settles.
  - Tests:
    - while loading, neither the person body nor the agent body is drawn;
    - control: once it settles, the right body is drawn;
    - a post that isn't an agent's still settles as `'none'`.
- **Depends on:** #1204 (it wires the sheet to the hook).
- **Seam files:** none.

### 3. HCP-G: a stored time that can't be read ends the notice read as a failure, not a throw (7.27)

- **Source:** review 6095984761 on #1130, point 2 ("Neither of these is a blocker"). It is still open at
  `b60083a6f`.
  - `hcp/revoke.ts:299` builds `sinceApproval` with `new Date(Date.parse(...)).toISOString()`. That throws a
    `RangeError` when the stored time isn't a valid instant.
  - `:286` builds the `revokedAt` bound the same way.
- **Scope:**
  - Guard both lines the way `grantId.ts:78` already does (`Number.isNaN`). An unreadable time returns a failure, and
    the summary fallback then stands in, as for any answer the module can't read.
  - Tests: a corrupt `approvedAt` and a corrupt `revokedAt` each return a failure and never throw. Control: a valid
    time reads as before.
- **Depends on:** #1130 (on its head, or a commit to it before it is marked ready). #1130's own two failing checks
  (the ratchet's TS2339 in `c6Replay.test.ts`, and prettier on four files) are its own fix.
- **Seam files:** none (`hcp/types.ts` is not touched).

### 4. HCP-U1R: the HCP approve view keys its icons by kind and always draws "not signing in" (7.27)

- **Source:** reviews 6096119804 and 6096127799 on #1130 (the counterpart is review 6096118022 on #1109). The order
  is recorded on #1130: "#1130 lands first, and
  the re-created #1109 owns both reconciliations." #1138 is the re-created #1109. At `85a2e8ad9` it still has a
  position-indexed `ROW_ICONS` (`HcpApproveView.tsx:32`) and doesn't read `view.notSignIn`.
- **Scope:**
  - `ROW_ICONS` becomes a `Record<HcpEffectKind, string>`, covering every kind in `HCP_EFFECT_KINDS`.
  - `view.notSignIn` is drawn as Keyring's own line, outside the VTA's verbatim rows.
  - Meet the three checks the review set out:
    - a kind-to-icon test over all six kinds, which fails when a kind has no icon;
    - `notSignIn` drawn with no rows, and with a kind Keyring doesn't know;
    - no fixture still feeds the old five kinds, except where the pre-§5.1 record is deliberate, with a positive
      control.
- **Depends on:** #1130 merged into feat, then #1138 merges the tip.
- **Seam files:** `hcp/types.ts` is read, not changed.

### 5. HCP-DET: the HCP agent's details, with New memory and the revoke status line (7.27)

- **Source:**
  - Plan :1073-1075. These placements were decided by Brendan on 2026-11-25, for Alberto's review: "New memory opens
    from the agent's details, under 'What <name> remembers'". The after-revoke lines are "a status line on the agent's
    details and on its row in the agents list" (frames 51, 54 and 55).
  - #1206, decision 5: "A tap on an HCP card opens nothing. No HCP details route exists yet."
  - #1111/#1140: "Where the view opens from ... is left to the wiring."
  - Plan §7.27 (Plan :1502). In the demo, the person adds a `person-declared` memory.
- **Scope:**
  - An HCP agent details screen, behind `isHcpEnabled()`. It shows the status line from U2's notice lines, Revoke, and
    New memory under "What <name> remembers", opening #1140's `HcpNewMemoryView`.
  - A tap on an HCP card opens it. Done's "See details" in #1206 opens it in place of the list.
  - Use only existing copy keys. A missing string is a stop-and-say.
  - With HCP off, nothing changes, tested with a control.
  - The C4 and C5 rows ("What it saw", "Answers on") stay out (see "Not included").
- **Depends on:** #1206 (HCP-R) and #1140 (U3).
- **Seam files:**
  - the `components.test.tsx` reachability list (the new edges);
  - `navigators/MyAgentStack.tsx` and `testids.json`;
  - the release gate must pass unchanged.

### 6. K23-c-S: the give service checks the subject before it presents (7.23)

- **Source:** review 6101998993 on #1193, "One point, for before ready". It was fixed in #1193 (`ca9c9c5a8`), but the
  replacement stack didn't carry it. At #1224's head the subject rule lives only in `hooks.ts:118`. `give.ts` reads
  `CredentialFacts` (which has no subject) and then calls `presenter.present`. So "nothing presents a credential the
  vault refuses" is true of the views but not of the service.
- **Scope:**
  - `CredentialFacts` gains `subject`, read from the `get` 0.2 answer (`credentialSubject.id`, or an SD-JWT-VC's
    `sub`).
  - `giveCredential` refuses a subject that isn't a `did:key`, or that can't be read, as `malformedRequest`. It does
    this after the facts and before the nonce and the present. The intent is removed.
  - The hooks and the give share one exported rule.
  - Tests:
    - the persona-subject case asserts that no present is sent;
    - control: a `did:key` subject is given;
    - a mutation that drops the check turns those cases red.
- **Depends on:** #1224 (K23-e), which carries #1215's `give.ts`.
- **Seam files:** none. `services.ts` changes only if the facts port's shape does. If so, keep it in K23-c's block.

### 7. K23-d-Q: the reconcile reads status without an unfiltered vault query (7.23)

- **Source:**
  - #1224, "Open question": K23-d sends `vault/credentials/query/0.1` with an empty filter.
  - `vtiCardVault.ts:250` says the vault "answers only a filtered query, never a list of everything".
  - #1222's own comment (`services.ts:165`) says the query's per-id filter "was not read at source".
- **Scope:**
  - Read the query's filters at the pinned VTA clone in `external/` (`bf35b6787`, with `git show`). No lab is needed.
  - Change `descriptors` so it never sends an empty filter. Either:
    - read each given record's status by id with the pinned `vault/credentials/get/0.2`, which K23-c already uses and
      which answers `status`;
    - or use the filters `AGENT_CARD_QUERIES` uses.

    The PR says which, and why, from the source.
  - Tests: no reconcile sends an empty query (control: a given record still reads as revoked or expired).
- **Depends on:** #1222 (K23-d), through #1224.
- **Seam files:** `services.ts` (the vault read port, inside K23-d's block).

### 8. GATE-CI: the room conditions also read `app/container-imp.ts` (7.13 and 7.14)

- **Source:** reviews 6104229539 and 6104635543 on #1177, "Not blocking". `app/container-imp.ts` is outside the gate's
  scan (`packages/core/src` and `app/src`). Its `setAgentRoomsEnabled` call is safe only because it goes through the
  gated wrapper.
- **Scope:**
  - The room conditions' file set (`roomGate`) also reads `app/container-imp.ts`.
  - Test: B3-Z's reachability test still holds.
  - Control: a fixture `container-imp.ts` that calls the flag's setter directly, not through the wrapper, is caught.
  - The P0 conditions' file set is unchanged unless our side agrees.
- **Depends on:** the K23-f PR (not open yet), which also edits `releaseGate.test.ts`. This part lands after it.
- **Seam files:** the release gate (this part only). It is shared with our P0 conditions, so our review lane should see
  it.

### 9. U23-W1: "Add a credential" from the agent's details, and its pickers (7.23, frames 42 and 43)

- **Source:**
  - backlog 4, part 10;
  - #1183, "Stopped, and why";
  - Brief :544 and :563-571.
- **Scope:**
  - `AgentDetailsScreen` passes `onAddCredential` to #1183's `AgentDetailsView`, which draws it at :325.
  - `MyAgentStack` gains the two routes: `AddCredentialView` over `useGivableCredentials`, and the memory pick over
    `useGiveTargets`.
  - Under ruling 1's interim no card is givable, so the app shows "You have no credentials to give." Tests use the
    `did:key` fakes.
  - With the switch off, the app is as on the tip, tested with a control.
- **Depends on:** #1183 (U23 views), #1224 (K23-e) and the K23-f PR, so the gate guards it.
- **Seam files:**
  - the `components.test.tsx` reachability list;
  - the release gate must pass;
  - `MyAgentStack.tsx` and `testids.json`.
  - `AgentDetailsScreen.tsx` overlaps #1204 and #1214. Whichever lands second merges.

### 10. U23-W2: the Give route, with the biometric (7.23, frames 44 and 45)

- **Source:** #1183, "Stopped, and why" ("the Give route with `askBiometric` and `useGiveCredential`"); Brief :573-583.
- **Scope:**
  - A Give route: `GiveCredentialView` over `useCredentialFields`, then `ShareCredentialSheet`. "Share" calls
    `askBiometric` and then `useGiveCredential`.
  - Each `GiveOutcome` keeps its own line. `unreachable` offers "Try again".
  - Tests:
    - a declined or failed biometric check never calls `give` (control: a confirmed one calls it once, with the
      ticked claims and the purpose);
    - with the switch off, nothing is sent.
- **Depends on:** part 9, and part 6, so the service applies the subject rule too.
- **Seam files:** the `components.test.tsx` reachability list; `MyAgentStack.tsx`.

### 11. U23-W3: what a memory holds, from "What <name> remembers" (7.23, frame 46)

- **Source:** #1183, "Stopped, and why" ("the route for the memory view from 'What <name> remembers'"); Brief
  :585-590.
- **Scope:**
  - A route to `MemoryCredentialsView` over `useMemoryCredentials(memoryId)`, opened from the memory rows in the
    agent's details.
  - It reads once when it opens and again after a give, never on a timer.
  - Tests:
    - no item value appears in the tree (control: the fixture's values are in the hook's input);
    - with the switch off there is no entry.
- **Depends on:** #1183 and #1224. `AgentDetailsView.tsx` overlaps #1214, which adds "Your memories" to the same
  group. Whichever lands second merges.
- **Seam files:** the `components.test.tsx` reachability list; `MyAgentStack.tsx`.

### 12. U23-W4: Keyring's line in the agent chat (7.23, frame 47) — **OUR CHAT FILES**

- **Source:**
  - #1183's `AgentChatView` draws a message marked `fromKeyring` (`AgentChatView.tsx:43`).
  - #1222's `chat/messageRows.ts` gives `isKeyringLine(event)` and the list row's `lastByKeyring`.
  - Nothing on either PR joins the two. `AgentChatScreen.tsx:39-44` maps `useAgentChat`'s messages to
    `{ id, mine, text, at }` only.
- **Scope:**
  - `useAgentChat`'s message gains a Keyring-line flag from `isKeyringLine`.
  - `AgentChatScreen` passes it as `fromKeyring`, read only with the P1 switch on, as the view's doc says.
  - Tests:
    - a tagged sent event draws as Keyring's line (control: an untagged sent event draws as the owner's bubble);
    - with the switch off it draws as the owner's.
  - The Messages list row (`lastByKeyring` in `screens/Messages.tsx`) is P0's screen. Ask us before including it.
- **Depends on:** #1183 and #1222 (K23-d).
- **Seam files:** **OUR CHAT FILES**: `chat/useAgentChat.ts` (and `chat/messageRows.ts` if its export changes). Tell
  us before this opens, so the change is agreed as a seam.

---

## Not included, and why

- **Frame 41's "Give to an agent" row on the card screens.** Where it goes waits on ruling 1, and under the interim the
  row would stay absent anyway.
- **K23-c's open questions.**
  - Should the first write use `expectedVersion: 0`? That changes what the brief says (flow step 6), so it needs the
    brief's owner.
  - #1215 asks what happens to a landed envelope with no local record. That needs a call on what Keyring may do with
    an item it can't show it wrote.
- **#1204's other points.**
  - `offerRefused` has no words: a copy decision.
  - `AgentView` carrying `answersOthers`: `AgentView` is P0's shared type (`connected-agents/types.ts`, ours), so ask
    first.
- **Wiring #1210's views (C4 "What it saw", C5 "Answers on").**
  - Copy for frame 52's list-row link is an open question on #1210.
  - C5 working live needs VTI's V1.
  - Part 5 leaves room for them.
- **C10 to C13, B5 and B7 to B9, and D5.** These wait on §11 Q9 to Q11, on who builds the plugin packages (backlog 4,
  decisions 4 to 6), or on V1.
- **#1130's question whether "nothing disclosed" should need a positive signal.** It is a design question for the
  HCP owners, not a fix.
- **#1201's note on the first pairing's rotation check.** `pairing.ts` is P0 (ours), and the review left it to the
  author's judgement.
- **7.16 walk routes.** The walk table is the 7.11 walk's (ours), and backlog 4's P1-WALK already lists frame 57.
- **K23-0's "Still to measure", every L row, and HCP-D4's environment.** These need our lab.
- **Ruling 3's plan edit, and the "VTI-Q47 may name two things" note.** These need the plan owners' answer (Brief
  :621-636).
- **#1223's shellcheck and CI wiring for the lab-script tests.** This is our lab tooling.
- **#1183's two copy questions.** These are decisions (backlog 4, decision 3).

## Notes for the run (not parts)

- **Four open PRs show `main` as their base on GitHub:** #1208, #1222, #1139 and #1140. #1208's file list now carries
  main's whole difference from feat. Retarget each to its stack branch before it is marked ready.
- **#1193 is superseded** by the K23 stack (#1208, #1215, #1222, #1224), as #1222's body says. Close it once the stack
  is taken.
- **Parts 3 and 4 wait on #1130**, which is NOT CLEARED at `b60083a6f` only for its two failing required checks.
