# Agent connect: backlog 6, more parts for Brendan's side (draft, 2026-11-30)

> **Before you start.**
> - **Part 4 (K23-f-R)** edits the release gate, and **parts 6 and 8 (DLG-P, DLG-L)** edit `services.ts` and the
>   rooms service. Tell us before they open, as with part 8 of backlog 5.
> - **None of these parts waits on #1130 or #1183.** None touches `hcp/`, the HCP view stack or the U23 views.
> - **No part touches our chat files** (`chat/control.ts`, `chat/messageRows.ts`, `chat/useAgentChat.ts`).

Eleven PR-sized parts, each about 30 to 60 minutes of worker time, about 8 to 9 hours in all. All are in Brendan's
side's area (HCP, P1 from fb-P1c on, 7.16, 7.17 and 7.23). None needs our lab, a VTI-45 fix (VTI #2896) or an
undecided ruling. None repeats an open PR or a part of backlog 4 or 5.

**What was read**

- **Feature branch:** `feat/agent-connect` at `eb2ce934e`.
- **Backlog 4:** `docs/briefs/2026-11-29-agent-connect-backlog-4.md` on `docs/agent-connect-backlog-4` (#1205,
  `29a6d9256`). **Backlog 5:** `docs/briefs/2026-11-30-agent-connect-backlog-5.md` on `docs/agent-connect-backlog-5`
  (#1226, `23099ea36`).
- **Plan:** `docs/plans/agent-connect-plan.md` at the tip. "Plan :N" is a line in that file.
- **7.23 brief and P1 lab sheet:** read on #1175's head `5aadd20ce`. "Brief :N" and "Sheet :N" are lines in those
  files.
- **Ledger:** `docs/status/agent-connect-ledger.md` at the tip ("as of 2026-11-29, about 15:45 PST").
- **P1 run companion:** `agent-connect-plan/2026-11-29-bam-2.md` at the tip (#1218, run 0).
- **Open PRs, at their heads:** #1236 `680597eeb`, #1235 `a2083e80f`, #1233 `280ab087d`, #1232 `c36476a99`, #1230
  `c7d2da28b`, #1228 `5c9b7d5f0`, #1224 `0b83d7318`, #1222 `3dd5ea361`, #1215 `9f4115609`, #1214 `1a3cc646a`, #1210
  `1819d655e`, #1208 `2dfeca49c`, #1206 `e5e911f89`, #1204 `ae5ce5d10`, #1193 `22608d3bb`, #1183 `bcff5be47`, #1175
  `5aadd20ce`, #1140 `aa46f1bc7`, #1139 `eb0b69882`, #1138 `85a2e8ad9`, #1130 `b60083a6f`. Also merged since
  backlog 5: #1218, #1219, #1220, #1221 and #1223.
- **Formal reviews** on #1233, #1223, #1218, #1219, #1220, #1221, #1186, #1183, #1193, #1199, #1200, #1201 and #1202.
  Every non-blocking point was checked at the PR's current head or on the tip. All are done except #1201's (P0,
  ours) and #1233's two, which belong in #1233 itself (see "Not included"). So the parts below come from the open PRs'
  own "left undone", "decided" and "cannot see" sections, the run companion's "NEXT", and stale lines in the docs.

**Seam files.** These are the named seam files: `services.ts`, the release gate (`releaseGate.test.ts`), the
`components.test.tsx` reachability list, `vectors/`, `hcp/types.ts` and `ConnectedAgentsProvider.tsx`. Each part says
which of them it touches. No part touches **OUR CHAT FILES**.

---

## The parts, in dependency order

### 1. LEDGER-3: the ledger at the feat tip (all steps)

- **Source:** the ledger's stamp is 11-29 15:45 PST. Since then, on its own rows:
  - 7.17 (:98): #1218 is now merged, not open, and #1223 (L-ROOMS) has merged.
  - 7.23 (:99): it lists #1183, #1193, #1208 and #1215 only. #1222, #1224, #1228 and #1236 are open now.
  - 7.14 (:95): #1230 is open now.
  - 7.13 (:94): #1233 (WO-67) is open now.
  - 7.27 (:125): #1232 and #1235 are open now.
  - "Gaps", "Stacked and retargeted PRs" (:263-264) doesn't name #1204's, #1222's or #1130's `main` base.
- **Scope:**
  - Re-stamp the ledger. Re-read every row from GitHub as of the stamp, as review 6105702878 asked, Keyring's rows
    included.
  - Update the states, the Summary, the per-day table and "Gaps". Change no rule of the ledger.
- **Depends on:** the feat tip.
- **Seam files:** none (docs).

### 2. LS-2: the P1 lab sheet after L-ROOMS and the K23 stack (7.17)

- **Source:** lines of the sheet that are stale at #1175's head `5aadd20ce` (LS-1 didn't cover them):
  - Sheet :72-73 and :529 say "No script in this repository creates a room at a named tier or writes the `agents`
    member." `scripts/openvtc/local-vti-stack/rooms-setup.sh` (#1223) now does this, with its two fixture deviations
    in its header.
  - Sheet :432-434 (L16) says "every part of the brief (K23-a to K23-f, U23-0 to U23-c, C23-a) and K23-0's PR" is
    missing. K23-b (#1186) and K23-0's record (#1209) have merged. K23-a, c, d, e, f and K23-c-S are open (#1208,
    #1215, #1222, #1224, #1228, #1236). U23 is #1183.
  - Sheet :526 says 7.23 has "no code".
- **Scope:**
  - Change PR states and "Missing" lines only. Name `rooms-setup.sh` and its two deviations where the sheet names the
    gap.
  - Its header says Keyring's `communitySetting` port answers "not stated" for every room today. State this on L1, as
    a fact about what the run will see.
  - Every row's result stays "Not run". The sheet's claims don't change.
- **Depends on:** #1175 (as a commit on it, or a follow-up once it merges).
- **Seam files:** none (docs).

### 3. P1-ACC: 7.13, 7.14 and 7.16's acceptance, clause by clause, against the tests (7.17)

- **Source:**
  - The 7.23 brief has "How 7.23's acceptance is met" (Brief :608-619). 7.13 (Plan :1388), 7.14 (Plan :1398) and
    7.16 (Plan :1416) have no such table.
  - Run 0 maps lab rows to suites (`2026-11-29-bam-2.md` :71-82), but not the plan's clauses to tests.
- **Scope:**
  - Add a section to the P1 lab sheet. List each acceptance clause of 7.13, 7.14 and 7.16, quoted whole. Give each
    one the test (file and test name) that pins it at the tip, or on #1204's head, marked "open". Where there is no
    test, write "none".
  - Build nothing. List each "none" in the PR body as a candidate part.
  - About 45 to 60 minutes: 7.14's clause list is long. If time runs short, do 7.13 and 7.16 first and say where it
    stopped.
- **Depends on:** part 2 (same file, so it follows it).
- **Seam files:** none (docs).

### 4. K23-f-R: credential condition 1 fails on an import form it cannot read (7.23)

- **Source:** #1228, "What it cannot see". Condition 1 doesn't see "an import through a package specifier or a path
  alias" or "a namespace import". A file under `credentials/` that reaches an `acl/` writer that way passes today.
- **Scope:**
  - Condition 1 fails, naming the file and the form, when a non-test file under `credentials/` imports the VTA layer
    (`trust-tasks/module/`, `services.ts`) as a namespace (`import * as`), or through a package specifier or path
    alias that resolves there. It fails rather than passing on a form it can't follow.
  - Computed calls and run-time writes stay unseen. The doc comment keeps saying so.
  - Tests:
    - the real tree passes (control);
    - a fixture of each new form fails;
    - a type-only namespace import, and a test file under `credentials/`, don't count.
- **Depends on:** #1228 (K23-f). If backlog 5's GATE-CI is open by then, whichever lands second merges.
- **Seam files:** the release gate. Our review lane should see it.

### 5. K23-d-W: the credential-removed lines held to their words (7.23)

- **Source:**
  - #1222, "Decisions", "Wording". The revoked line is §6's text (Plan :1045). The expired line is PROPOSED English
    (ruling 7, Brief :229). The agent reads them, so they aren't locale strings.
  - So `components.test.tsx`'s copy checks don't see them, and neither does #1228's condition 2 (#1228, "Decisions":
    "Credential copy written directly in code is not checked").
  - The texts are literals in `credentials/reconcile.ts:108-109` at #1222's head.
- **Scope:**
  - A test reads §6's revoked line from the plan and checks that `reconcile.ts` builds exactly that text, with the
    placeholders filled. Control: one changed word fails.
  - The expired line is marked as ruling 7's PROPOSED English beside the code, and a test lists it, so it is found
    when ruling 7 settles. If `PROPOSED_COPY` can't hold a text that isn't a locale key, keep the list in
    `credentials/` and don't change `PROPOSED_COPY`'s shape.
  - No wording changes.
- **Depends on:** #1222 (K23-d), on #1224 or later in the stack.
- **Seam files:** none. It reads the plan as `components.test.tsx` does, but doesn't edit that file.

### 6. DLG-P: the rooms port gives `memberDelegation` and `verifyVdc` (7.14)

- **Source:**
  - #1204, "Left undone", items 1 to 3. `useAgentIdentity` never answers `verified`, because no service gives the
    optional `MemberDelegationPort`.
  - Run 0's "NEXT" (`2026-11-29-bam-2.md` :191-192): "L12's verified half also needs a rooms service that reads the
    delegation record".
  - Plan §3.16, layer 2 (Plan :877).
- **Scope:**
  - `RoomAgentsPort` extends `MemberDelegationPort`.
  - `services.ts`'s rooms port gives:
    - `memberDelegation(roomId, authorDid)`: the author's `memberProfile` body, with `roomListsDelegation` from
      `recordFeaturesIn(roomId).listed`;
    - `verifyVdc`: `verifyDocumentProof` for `assertionMethod`, as `chat/control.ts:456` does.
  - If the rooms service has no read of one author's `memberProfile` body, add one beside its record reads
    (`rooms/real/`), or stop and say.
  - Tests, with the shared VDC vectors:
    - a verified pair through the real port answers `verified`;
    - control: a room that doesn't list `delegation` is not `verified`;
    - a record whose subject isn't the author is refused;
    - with the switch off, nothing is read.
  - No room's profile lists `delegation` yet (VTI-Q38, Sheet :531), so in the app nothing changes. Say so in the PR.
- **Depends on:** #1204 (T1 to T4 wired). It doesn't need #1230.
- **Seam files:** `services.ts` (the rooms port). It also touches `rooms/addToRoom.ts` (the port type) and, if a read
  is added, `rooms/real/agentRoomsService.ts`. That file is outside connected-agents, so our review lane should see it.

### 7. DLG-N: "Its identity" shows a verified agent name for a `did:webvh` author (7.14)

- **Source:**
  - #1204, "Left undone", item 4: `verifiedName` is never set, so a verified sheet says "No verified name".
  - Plan §3.16, layer 3 (Plan :878).
  - `verifiedAgentName` already exists (`trust-tasks/module/agentLabel.ts:72`, used by `VtaClient`).
- **Scope:**
  - For a `did:webvh` author, `delegatedIdentity` sets `verifiedName` from `verifiedAgentName`, through the port, so
    tests pass a fake fetch. A `did:key` gets none, and nothing is fetched.
  - The unverified variant gets it too only if `AgentIdentityBody` already draws it there. Otherwise leave it out and
    say so.
  - Tests:
    - a `did:webvh` with a name document that verifies shows the name;
    - control: one that doesn't verify shows "No verified name";
    - a `did:key` makes no fetch.
- **Depends on:** part 6, and #1230 (IDN-L), which also edits `rooms/hooks.ts`.
- **Seam files:** `services.ts` only if the resolver is a port member. If so, keep it in part 6's block.

### 8. DLG-L: the member list's Agents section lists another member's verified agent (7.14)

- **Source:**
  - #1204's hooks header: "`useMemberListAgents().others` stays empty: filling it needs a listing of the room's
    authors' profile records, which no service reads".
  - Plan :1398: "the member list's Agents section includes a verified other agent with the second caption and never
    on a claim alone".
- **Scope:**
  - The rooms port lists the room's authors' `memberProfile` bodies.
  - `useMemberListAgents` checks each with `verifyDelegationRecord` and puts only verified pairs in `others`.
  - Tests:
    - a verified other agent is listed with the second caption;
    - control: a record with no `delegation`, or one that fails the check, isn't listed;
    - an own agent isn't listed twice;
    - with the switch off, nothing is read.
- **Depends on:** part 6, and #1230 (same `rooms/hooks.ts`).
- **Seam files:** `services.ts` (the rooms port, in part 6's block); `rooms/real/agentRoomsService.ts` if the listing
  is added there.

### 9. P1-RUN-1: the CI rows after #1204 (7.17)

- **Source:** run 0's "NEXT" (`2026-11-29-bam-2.md` :190-192): "L11 and L12: re-read on the tip once #1204 merges,
  naming its run".
- **Scope:**
  - A dated run companion (run 1), with its §12 row taking the next free number at the tip, as #1218 did. It carries
    run 0's table forward.
  - Record L11, and L12's own half, from the CI run on the merged tip. Record L12's verified half if part 6 has
    merged, and otherwise mark it missing.
  - Lab rows stay "Not run".
- **Depends on:** #1204 merged (and part 6 for L12's verified half).
- **Seam files:** none (docs; the plan's §12 table only).

### 10. P1-RUN-2: L16's CI half after the K23 stack (7.17, 7.23)

- **Source:**
  - Brief :608-619, "How 7.23's acceptance is met". Six of its eight rows are CI.
  - Brief :637, "Done means". The sheet's L16 (Sheet :405).
- **Scope:**
  - Record the CI rows of 7.23's acceptance in the next run companion, from the merged tip's CI run:
    - `act` unchanged, with no `acl/` write;
    - only consented fields;
    - the 64 KiB rule;
    - the marker and the chat line;
    - nothing outside `memoryContexts`;
    - the copy never says "encrypted".
  - If part 9's companion isn't merged yet, it may share that companion.
  - L16 stays "Not run": the lab rows and ruling 1 remain.
- **Depends on:** #1208, #1215, #1222, #1224, #1228 and #1236 merged.
- **Seam files:** none (docs).

### 11. P1-ACC-F: one "none" from part 3, made a test (7.13, 7.14 or 7.16)

- **Source:** part 3's list of clauses with no test.
- **Scope:**
  - Take the first clause part 3 marks "none" that needs no lab and no new copy. Pin it with a test and its control,
    and a mutation that turns the test red.
  - If part 3 finds no such clause, this part is dropped. Write no code before then.
- **Depends on:** part 3.
- **Seam files:** none expected. If the clause sits in a seam file, name it and tell us first.

---

## Not included, and why

- **Anything under `hcp/` or on the HCP view stack** (#1138 → #1139 → #1140 → #1206 → #1235, and #1210). #1130 changes
  34 files under `hcp/` against the tip, most of its source files among them, and #1138 lands after it. So any HCP code part
  would wait on #1130 or conflict with it. Backlog 5's HCP-U1R and backlog 4's HCP-D4 are held for the same reason.
- **The U23 wiring** (backlog 5 parts 9 to 12): held on #1183.
- **Backlog 5's parts not opened yet** (K23-d-Q, part 7; GATE-CI, part 8): still backlog 5's, so not repeated here.
- **Where Keyring reads a room's agents setting.** `communitySetting` answers "not stated" for every room. Where a
  community says it is backlog 3's open question B11 (backlog 4, decision 9). Part 2 only records the fact.
- **"Mention it as" for another party's unverified agent** (#1204 item 7, from #1165). `deriveHandle` avoids the
  handles taken on the owner's phone. Nothing says which taken handles another member's phone would use to derive the
  same one, so that needs the plan owners' call.
- **#1233's two non-blocking points** (§3.2's "Versions" paragraph, and `ENVELOPE_VERSION` with no reader). #1233 is
  open and not cleared, so they fit there. `chat/envelope.ts` is ours.
- **#1236's note that no test fails on an inline rule with the same answers.** It is the author's own call, and small
  enough to fold into #1236.
- **Checking #1208's payload shapes against the VTA source.** The VTI pin on feat is still `97fda9813` (0.84.0).
  #1208 read the vta 0.87.2 bundles, and moving the pin is #1146 (ours, open).
- **Copy and design questions:** #1204's `offerRefused` words and `AgentView.answersOthers` (P0's type, ours); #1215's
  two open questions; #1210's two copy questions; #1235's "decided here" items, which are for its own review.
- **Lab and plugin work:** every L row's lab half, K23-0's "Still to measure", backlog 4's P1-WALK, C23-a and RM4 to
  RM6 (ours).
- **Review points already done:**
  - #1223's five, at its merged head;
  - #1186's four, and #1183's three;
  - #1193's two, carried into #1222 (`3dd5ea361`) and #1236;
  - #1200's plurals (#1219), #1202's citation (#1221), #1220's ledger corrections and #1218's row number.
  - #1201's rotation-check note is P0 (`pairing.ts`, ours).
- **7.16:** the count warning, the agents named and the forced delete are on the tip. What's left is #1214
  (7.16-E).

## Notes for the run (not parts)

- **Open PRs that show `main` as their base:** #1204, #1208, #1222, #1130, #1139 and #1140. Parts 6 to 8 stack on
  #1204, so retarget it to `feat/agent-connect` first.
- **#1193** is still an open draft, superseded by the K23 stack (#1222's body says so).
- **Parts 6 to 8 and #1230** all edit `connected-agents/rooms/hooks.ts`. Take #1230 first, then part 6.
