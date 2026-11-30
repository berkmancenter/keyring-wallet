# Agent connect: backlog 7, more parts for Brendan's side (draft, 2026-11-30)

> **Before you start.**
> - **Six of the eleven parts are based on the feat tip** (parts 1 to 6). They need no open PR to merge first. Parts 7 to
>   11 each name the PR they wait on, and they open only once it lands.
> - **Part 4 adds a test beside `services.ts` and `ConnectedAgentsRoot.tsx`, and part 3 edits `services.test.ts`.** Neither
>   edits either source file. No part edits the release gate, `components.test.tsx`, `vectors/` or `hcp/types.ts`. Tell us
>   before part 7 opens: it edits `rooms/hooks.ts` after #1245.
> - **No part pushes to #1130.** It is cleared at its head, and a push would end that clearance. The HCP parts (5 and 6)
>   are documents read against upstream, so they don't touch `hcp/`.
> - **No part touches OUR CHAT FILES** (`chat/control.ts`, `chat/envelope.ts`, `chat/messageRows.ts`,
>   `chat/useAgentChat.ts`).

Eleven PR-sized parts, each about 30 to 60 minutes of worker time, about 7 to 9 hours in all. All are in Brendan's side's
area (HCP, P1 from fb-P1c on, 7.16, 7.17 and 7.23). None needs our lab, a VTI-45 fix (VTI #2896) or an undecided ruling.
None repeats an open PR or a part of backlogs 4 to 6.

**What was read**

- **Feature branch:** `feat/agent-connect` at `2741738c6` (#1208 merged; #1204 merged as `bdf797191`).
- **Backlog 6:** `docs/briefs/2026-11-30-agent-connect-backlog-6.md` on `docs/agent-connect-backlog-6` (#1238,
  `78409af17`).
- **Plan:** `docs/plans/agent-connect-plan.md` at the tip. "Plan §N" is a section of that file.
- **P1 lab sheet and its acceptance map:** #1175 at `b8f4c8210`. Its "How 7.13, 7.14 and 7.16's acceptance is pinned"
  section (backlog 6 part 3) and "The 'none's" list are the source of parts 1 to 3 and 7.
- **P1 run companion:** `agent-connect-plan/2026-11-29-bam-2.md` at the tip (run 0), including its "NEXT".
- **VTI, for the HCP parts:** `external/verifiable-trust-infrastructure`, read with `git show <commit>:<path>` at #2877's
  merge commit `0a749f27f`, the same commit the plan's rev 23 cites. The HCP V0 merges before it are #2864 (A8), #2867
  (A3), #2871 (A5), #2874 (A9) and #2875. The HCP docs pin is `0cc18df23` (`scripts/openvtc/PINS.json`). Don't move
  `PINS.json`: moving it is #1146, which is ours.
- **Open PRs, at their heads:** #1245 `60fa2c51c`, #1244 `64c1e8b3e`, #1243 `dc8e41dee`, #1242 `82ce8b4fe`, #1241
  `86ad46469`, #1240 `f73a511b9`, #1239 `d8ae46c4b`, #1237 `1b2bc2ac3`, #1236 `680597eeb`, #1235 `a2083e80f`, #1233
  `7d1e7301a`, #1232 `c36476a99`, #1230 `c7d2da28b`, #1228 `5c9b7d5f0`, #1224 `0b83d7318`, #1222 `3dd5ea361`, #1215
  `43e22f801`, #1214 `d96051822`, #1210 `1819d655e`, #1206 `e5e911f89`, #1183 `bcff5be47`, #1175 `b8f4c8210`, #1140
  `aa46f1bc7`, #1139 `eb0b69882`, #1138 `85a2e8ad9`, #1130 `bf50ee581`.
- **Each open PR's own "Decisions", "Open questions", "Not covered" and "Stopped" sections,** and our formal reviews'
  non-blocking points on #1204, #1130, #1214 and #1233. Each point is either a part below or listed under "Not
  included" with its reason.

**Seam files.** The named seam files are `services.ts`, `ConnectedAgentsRoot.tsx`, the release gate
(`releaseGate.test.ts`), the `components.test.tsx` reachability list, the testID manifests (`packages/core/testids.json`
and `e2e/lib/testids.json`), `vectors/` and `hcp/types.ts`. Each part says which of them it touches. No part touches
**OUR CHAT FILES**.

**Every part's tests** come with a CONTROL (the case that must still pass) and a mutation that turns the new test red.
Name the mutation in the PR body, say that it was applied (grep the file after the edit), and say that it was reverted. A
mutation that leaves the test green means the test doesn't watch what it claims, and the part isn't done.

**Tier rule for every P1 part:** P1 code and screens sit behind `isAgentRoomsEnabled()` ("Agents in rooms (P1)"), whose
default is `false`. No P1 screen or entrance may be reachable with only `isAgentConnectEnabled()` on, and none in a store
build. A part that adds a P1 surface has a test with P0 on and P1 off, and nothing is drawn.

---

## The parts, in dependency order

### 1. ACC-NS: "Keyring never signs as the agent" (7.14, clause 9)

- **Source:** #1175's "none" 3. Plan §7.14: "the plugin, which holds the agent's key, writes the record: 7.15; Keyring
  never signs as the agent". No test pins it.
- **Scope:**
  - Add a static test, in the style of the release gate's import walk but in its own file under
    `connected-agents/rooms/__tests__/`. It shows that no non-test file under `connected-agents/` makes a signature or
    a proof whose signer or verification method is the agent's DID or key.
  - Read what `delegationRecord.ts` and the rooms hooks import and call. The rule: every signing call in the module signs
    as the owner's persona or the phone, and none takes the agent's DID or key as its signer. If signing calls can't be
    told apart statically, pin the narrower claim and say so in the PR body: `delegationRecord.ts` and `rooms/` import no
    signer at all.
  - Tests:
    - the real tree passes (control);
    - a fixture file that calls the signer with the agent's DID fails, naming the file;
    - a test file under `__tests__` doesn't count.
  - **Mutation:** add a signer import to a copy of `delegationRecord.ts` in the fixture tree, and the test goes red.
- **Base:** the feat tip.
- **Seam files:** none. It reads source files; it doesn't edit the release gate.
- **Tier:** test only; nothing is drawn.

### 2. ACC-DR: the delegation refusals of `vectors/vdc.json` through `verifyDelegationRecord` (7.14, clause 11)

- **Source:** #1175's "none" 4. Two things aren't run through `verifyDelegationRecord`: an acceptance with no proof at
  all, and the §7 step 4 grant refusals.
- **Scope:**
  - A test reads `vectors/vdc.json`'s `refuse` cases (seven at the tip) and builds a delegation record from each one's
    grant and acceptance. It checks that `verifyDelegationRecord` refuses it, where the vector's rule refuses it. The
    cases are another agent's grant, a grant over 7 days, a grant carrying `accepts`, a grant altered after signing, an
    acceptance of another grant, and the two-defect order case.
  - Add the case of an acceptance with no proof. If the vectors have no such case, build it in the test. Don't edit
    `vectors/`.
  - **"A grant issued by another persona than the owner's" is a plan question,** not a test to write either way. At the
    tip it is accepted and credited to that persona (#1175). Pin today's behaviour with a test named for it, and list
    the question in the PR body for the plan owners. Don't change the code.
  - **Control:** the vectors' good pair verifies.
  - **Mutation:** removing the `accepts` digest check in `delegationRecord.ts` turns the "acceptance of another grant"
    case red.
- **Base:** the feat tip.
- **Seam files:** it reads `vectors/vdc.json` and doesn't edit it.
- **Tier:** test only.

### 3. ACC-MEM: a memory is deleted with no room (7.16, clause 4)

- **Source:** #1175's "none" 7. Plan §7.16 says "stand-alone: it needs no wipe and no room". `services.test.ts` turns the
  rooms switch on for every test (`setAgentRoomsEnabled(true)` at lines 75 and 337), so no test deletes a memory with
  no rooms service and no room record.
- **Scope:**
  - In `services.test.ts`, add a `describe` that leaves no rooms service registered and no room record present. It runs
    the delete path: count, bound agents named, confirmation, then `force`. The delete completes and names the bound
    agents.
  - **Control:** the same delete with the rooms service present gives the same answer.
  - **Mutation:** make the delete read a room (for example require the rooms service) and the new test goes red.
  - Change no source. The switch question is part 3's subject only as far as the service goes: the UI entrances are
    #1214's and stay behind the P1 switch.
- **Base:** the feat tip.
- **Seam files:** `services.test.ts` (the test beside `services.ts`). `services.ts` itself is not edited.
- **Tier:** test only.

### 4. P1-HCP-OFF: with the HCP switch off, P1 is unchanged (7.17 L25's CI half, 7.29)

- **Source:**
  - Plan §7.17: "with the flags off, the P1 run is unchanged".
  - §7.29: "with the flags off P1 is unchanged".
  - The run companion's L25 reads "HCP flags off: the P1 run unchanged | Lab | not run". It has no CI half today.
- **Scope:**
  - A new test file outside `hcp/` (for example `connected-agents/__tests__/p1HcpOff.test.tsx`). With P0 and P1 on and
    `isHcpEnabled()` off, it shows two things:
    - the P1 surfaces draw no HCP row, route or line: the agent list, the agent details with its P1 lines, and room
      info's agents section;
    - nothing under `hcp/` is read or polled through `services.ts` or `ConnectedAgentsRoot.tsx` (reconcile, notice poll,
      approvals).
  - Use the testIDs and the services' fakes the existing suites use. Name every HCP testID the test looks for, so
    #1237's new ones can be added to its list when that lands.
  - **Control:** with `isHcpEnabled()` on, at least one HCP read or row appears, so the test can see HCP at all.
  - **Mutation:** dropping the `isHcpEnabled()` check where `ConnectedAgentsRoot.tsx` (or `services.ts`) starts the HCP
    reconcile turns the test red. Apply it in the worktree only.
  - Record nothing in the run companion here. Part 11 (LEDGER-4) and the next run companion take the result.
- **Base:** the feat tip. #1237 (draft, on #1130) wires the HCP screens. Whichever lands second extends the other's
  list of HCP testIDs.
- **Seam files:** none edited. It reads `services.ts` and `ConnectedAgentsRoot.tsx` through their tests' fakes.
- **Tier:** test only.

### 5. HCP-UP-A: #1130's assumptions A1 to A9 against the merged VTI V0 (7.27)

- **Source:** #1130, "Assumptions (A1 confirmed by the VTA maintainer; the rest pending VTA/HCP confirmation)" and
  "Open with the VTA side (TODO(vti) in the code)". VTI has since merged its V0: #2864, #2867, #2871, #2874, #2875 and
  #2877.
- **Scope:**
  - A dated companion of the plan: **`2026-11-30-bam-2.md`, §12 row 30**, reserved for parts 5 and 6 in our companion
    registry. If #1233's row 29 hasn't merged when this opens, keep row 30 anyway and let the rows land in either order.
  - For each of A1 to A9, quote the assumption whole and give what VTI's code says at `0a749f27f`, read with
    `git show 0a749f27f:<path>` in `external/verifiable-trust-infrastructure`. Mark each one **confirmed**,
    **contradicted** or **not settled by the code**, with the file and line. Where the docs pin `0cc18df23`'s `hcp.md`
    differs from `0a749f27f`'s on a point A1 to A9 rest on, quote both.
  - **The two TODO(vti) items:**
    - Does `grant.issued`'s event carry the held request's `threadId`? Read `vta-hcp/src/events.rs`'s `HcpEvent`.
    - How does a purpose choice travel?

    Answer each from the code. If `grant.issued` still carries no `threadId`, the TODO stays an ask of VTI. Writing that
    ask upstream needs Alberto's yes, so don't post it; list it for us.
  - Change no code and no plan text other than the §12 row. A contradicted assumption becomes a candidate part in the PR
    body.
- **Base:** the feat tip (docs only, so it doesn't wait on #1130).
- **Seam files:** none (docs).
- **Tier:** not applicable.

### 6. HCP-UP-Q: Q11 and Q12 read against the merged VTI V0 (7.29)

- **Source:** plan §11.
  - **Q11:** may one agent identity hold both an ACL entry and an HCP grant? At the pin, "a sender with an entry is
    admitted on that standing first".
  - **Q12:** where does the agent's side keep the HCP access token out of the model and resubmit a held grant request?
  - Both are open, and C12 (step 7.29) needs Q11's answer.
- **Scope:**
  - In the same companion as part 5 (one companion, one §12 row; if part 5 has merged, a second section of its own
    companion), give what VTI's code says at `0a749f27f`.
    - For Q11: how a sender is admitted when it has both an entry and a grant.
    - For Q12: what the resubmission keys on. `vta-hcp/src/model.rs` names "The (`threadId`, `issuer`) the grant was issued
      on, for a resubmission".
  - Quote the code, with its file and line. Recommend nothing that changes the plan's text. The questions stay open for
    their owners (Q11's and Q12's rows), and the evidence goes beside them.
- **Base:** part 5's branch (same companion), or the feat tip if part 5 has merged.
- **Seam files:** none (docs).
- **Tier:** not applicable.

### 7. OWN-VDC: an own agent's owner is named from the stored VDC's issuer (7.14, clause 8)

- **Source:** #1175's "none" 2. Plan §7.14: "the sheet names the owner from the VDC". At the tip, `rooms/hooks.ts` names
  an own agent's owner from the record's `ownerPersonaDid`, not from the stored VDC's issuer.
- **Scope:**
  - For an own agent, the agent sheet's owner name comes from the stored VDC's `issuer` (the persona DID), resolved to
    the persona's name as the sheet resolves it today.
  - Where the record has no stored VDC, or the issuer doesn't match the record's `ownerPersonaDid`, keep today's answer
    from `ownerPersonaDid` and say "decided here" in the PR body. Add no new copy.
  - Tests:
    - the sheet names the issuer's persona when the VDC and the record agree (control);
    - a VDC issued by a second persona names that persona, or, if the PR decides to keep the record's, the test pins
      that decision by name;
    - with P1 off, nothing is read.
  - **Mutation:** reading `ownerPersonaDid` again in place of the issuer turns the agreeing case red only if the two
    differ in the fixture. So build the fixture with two personas.
- **Depends on:** #1230 and #1245 landed. Both edit `rooms/hooks.ts`, and #1245 adds the delegation reads. Open it after
  #1245 lands; tell us first.
- **Seam files:** none expected. If the VDC read goes through `services.ts`, name it and keep it in #1245's block.
- **Tier:** P1, behind `isAgentRoomsEnabled()`; the existing sheet's gating is unchanged.

### 8. P1-ACC-2: the acceptance map re-read after #1245 and part 7 (7.17)

- **Source:** #1175's "How 7.13, 7.14 and 7.16's acceptance is pinned" marks 7 clauses "Partial" and lists 7 "none"s at
  `bdf797191`. #1175's own P1-ACC-F, #1245 (DLG-P, DLG-N, DLG-L), and parts 1 to 3 and 7 of this backlog each close one.
- **Scope:**
  - Re-read each "Partial" and "none" at the tip once those have merged. Give each closed one its test (file and
    `describe` › test name), and name the tip it was read at.
  - Build nothing; a clause still open stays "none" with its reason.
- **Depends on:** #1175 merged (same file), and whichever of #1245 and parts 1 to 3 and 7 have merged. Record the ones
  that haven't as still open.
- **Seam files:** none (docs).
- **Tier:** not applicable.

### 9. MEM-WALK: the 7.16 states in the walk (7.17 L19, 7.16)

- **Source:**
  - #1242, "Not reached": "the 7.16 delete states. Nothing opens `AgentMemories` yet, and 7.16-E is on hold."
  - #1214, "No walk routes yet". A route for the list via My VTA would be `settings` → `MyVtaRow` →
    `AgentHomeMemories`, with the P1 switch on, and the delete states also need a memory on the lab VTA.
- **Scope:**
  - In `e2e/lib/agent-connect-screens.*.json` and `agentConnectWalk.mjs`, under `WALK_P1=1` only, route frame 57's
    states:
    - the list from My VTA (`AgentHomeMemories`);
    - the list from the agent details (`AgentDetailsYourMemories`);
    - the delete preview, stopped at the confirmation and never confirmed (the walk changes nothing, as #1242 says).
  - List what each route assumes (`P1_GIVEN`): a memory on the lab VTA, a bound agent.
  - Without `WALK_P1=1`, the 7.11 walk is unchanged; #1242's test for that still passes.
  - **Control:** that test. **Mutation:** a route that confirms the delete fails #1242's "no route changes anything"
    test.
- **Depends on:** #1214 and #1242 merged. #1214 waits on its merge commit's message (review 6108030297).
- **Seam files:** the walk files, which the 7.11 walk also uses, so our UI lane should see it, as with #1242. No testID
  is added: both ids are #1214's.
- **Tier:** P1 states only, under `WALK_P1=1`.

### 10. U23-CAT: the credential screens in the screen catalogue (7.23, 7.17 L19)

- **Source:** #1183, "Not done": "no screen-catalogue entries (`e2e/lib/agent-connect-screens.*.json`) for the emulator
  walk; the brief's U23 lists do not include them."
- **Scope:**
  - Add catalogue states for frames 41 to 47 (the give flow, the memory's credential view, the chat line), each naming
    its frame and kit mockup 24 to 26, or a `noKit` reason as #1242 does.
  - Mark each state "not reached", with the reason, until the U23 wiring (backlog 5 parts 9 to 12) makes it reachable.
    Add no route.
  - **Control:** #1242's frame-coverage test, extended to frames 41 to 47. **Mutation:** dropping one state turns it red.
- **Depends on:** #1183 and #1242 merged.
- **Seam files:** the catalogue files (as part 9). No testID added.
- **Tier:** P1 states only.

### 11. LEDGER-4: the ledger after today's merges (all steps)

- **Source:** #1241 (LEDGER-3) stamps the ledger at "11-29 21:45 PST". Since then:
  - #1204 and #1208 have merged.
  - #1215 is under review.
  - #1214 and #1233 have been re-reviewed.
  - #1239 to #1245 have opened.
- **Scope:**
  - Re-stamp it as LEDGER-3 did. Re-read every row from GitHub as of the stamp, Keyring's rows included.
  - Update the states, the Summary, the per-day table and "Gaps".
  - Add L25's CI half if part 4 has merged.
  - Change no rule of the ledger.
- **Depends on:** #1241 merged (same file).
- **Seam files:** none (docs).
- **Tier:** not applicable.

---

## Not included, and why

- **Backlog 6's parts not opened yet:**
  - part 9 (P1-RUN-1) is unblocked now that #1204 has merged (`bdf797191`);
  - part 10 (P1-RUN-2) waits on the K23 stack.

  Both are still backlog 6's, so they aren't repeated here.
- **Code under `hcp/`:**
  - #1130 is cleared and #1237 (draft) brings #1138 to #1206 together on it, so an HCP code part now would conflict
    with one or the other. Parts 5 and 6 read upstream instead.
  - Backlog 5's HCP-U1R and backlog 4's HCP-D4 stay held, as in backlog 6.
- **A Keyring change for `grant.issued`'s `threadId`.** At `0a749f27f`, `HcpEvent` (`vta-hcp/src/events.rs`) has no
  `threadId` member, so there is nothing for Keyring to match on yet. The ask of VTI is #1130's TODO(vti). Posting it
  needs Alberto's yes; part 5 records the evidence.
- **The U23 wiring** (backlog 5 parts 9 to 12): held on #1183, and on K23-e (#1224).
- **Questions that need a ruling before a part can be written:**
  - #1215's "Should the first write use `expectedVersion: 0`?";
  - #1215's item left with no local record after a lost put answer;
  - #1240's "the reconcile can't see revocation on vta 0.87.2" (a status-list read or a VTA change);
  - #1183's `CredentialAgentNotActive` brief/§6 disagreement and the key-or-padlock mark;
  - #1210's two copy questions;
  - #1232's corrupt `revokedAt`;
  - #1245's two open questions (read-only members and `recordFeaturesIn`'s `write`; the verified name with or
    without `https://`).

  We answer #1245's in its review. The rest wait for their owners.
- **The chat view's Keyring mark** (#1222, "Not covered"): `chat/useAgentChat.ts` is ours, so it's on our list.
- **"A grant issued by another persona"** (part 2): part 2 pins today's behaviour only. Whether to refuse it is the plan
  owners' call.
- **The developer switch's name.** "Agents in rooms (P1)" now also gates "Your memories" (#1214). Whether the row's label
  should change is a copy question for our UI lane and Alberto, so no part renames it.
- **Lab and plugin work:** every L row's lab half, the 7.17 run, track D's demo environment, B5 and B7 to B9 (who builds
  them is Alberto's call), and RM4 to RM6 (ours).
- **The VTI-45 fix PR** (VTI #2896) is already yours by Alberto's decision. We lab-test it, so it isn't repeated here.
- **Review points already done or carried:**
  - #1204's "`useMemberListAgents` runs every render" (safe, not blocking);
  - #1130's `ROW_ICONS` and citation notes (in #1130 and #1237);
  - #1214's canvas items (the UI lane's board);
  - #1233's §3.2 "Versions" wording and `ENVELOPE_VERSION` (in #1233; `chat/envelope.ts` is ours).

## Notes for the run (not parts)

- **Merge messages.**
  - A merge that conflicted is committed with its message written from a file (`git commit -S -F <file>`). The file ends
    with the `Signed-off-by:` line, and there is no `# Conflicts:` block after it.
  - `--no-edit` keeps git's `# Conflicts:` lines after the sign-off. The DCO check passes on that, but our review
    doesn't, because the queue's squash would carry those lines onto feat. That held #1202 and now #1214 (review
    6108030297).
  - Check before pushing: the last non-empty line of every commit's message is the sign-off, and there is exactly one.
- **Stacks after a squash.** A PR stacked on one that squash-merged conflicts when it retargets, wherever it changed the
  files the lower PR changed: #1230 against #1204, for example. Merge the feat tip into the branch, with the message rule
  above. We then retarget it and review it.
- **Parts 5 and 6 share one companion,** `2026-11-30-bam-2.md` at §12 row 30 (reserved; the next free one after it is
  ours). Read VTI only with
  `git show 0a749f27f:<path>` in `external/verifiable-trust-infrastructure`, and cite the commit and the blob.
- **Parts 7 and #1245 both edit `connected-agents/rooms/hooks.ts`.** Take #1245 first.
- **Parts 9 and 10 edit the walk's catalogue files.** Take part 9 first if both are open at once.
