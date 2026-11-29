# Agent connect: next parts for Brendan's side (draft, 2026-11-29)

> **Coordinator's notes before you start (2026-11-29).**
> - **Part 1 (7.16-E) is held.** Who owns 7.16 and where its entrances go are open decisions (see "Decisions
>   needed"); please don't start it until they're decided.
> - **Parts 3, 4, 12 and 13 need our lab lane.** The lab and the ref-25 rung are run on our side; ask in the team
>   group first so the runs and the scripts are planned together.
> - **Part 7 touches our chat files** (`chat/control.ts`, `messageRows.ts`). Tell us before it opens so the change
>   is agreed as a seam.
> - Our review lane's `CLEARED at <head>` on a ready PR covers the shared seam files and the mechanical checks only.

Fourteen PR-sized parts in Brendan's side's area (HCP, P1 from fb-P1c on, 7.17 and 7.23), ordered by dependency
and then value. None repeats an open or merged PR. Each starts from the feature tip or from a named open PR.

**What was read**

- **Feature branch:** `feat/agent-connect` at `fc11a6e9f` (#1203, the last merge).
- **Plan:** `docs/plans/agent-connect-plan.md` at that tip. "Plan :N" below is a line in that file.
- **Briefs:**
  - backlog 2: `docs/agent-connect-backlog-2` at `9e26d6ed8`;
  - backlog 3: `docs/agent-connect-backlog-3` at `7db740218`;
  - 7.23: on #1175's head, `8922ca225`;
  - backlog 1, for HCP parts 3 to 5 and U1 to U5: `docs/agent-connect-backlog-1`.
- **Status files:**
  - the ledger: #1178's head, `635f53bd0`, as of 10:45 PST;
  - the P1 lab sheet: #1175's head, `8922ca225`.
- **HCP companion:** `agent-connect-plan/2026-11-25-bam.md` at the tip.
- **Pull requests:** the open PRs into feat and the last day's merges, read at 20:20Z. The plugin fork's PR list was
  read at the same time.

**Seam files.** The named seam files are `services.ts`, the release gate (`releaseGate.test.ts`), the
`components.test.tsx` reachability list, `vectors/`, `hcp/types.ts` and `ConnectedAgentsProvider.tsx`. Other files
our side also writes are named in each part.

**Out of scope here: the plugin.** It is our side's (the fork `albertoleon7794/vta-agent-memory`). That covers
RM3 to RM6 and C23-a. The parts below say where they wait on it.

---

## The parts

### 1. 7.16-E: make "Your memories" reachable

- **Implements:** plan §7.16. The text says: "A memories list in the agent details and Settings" (Plan :1397).
  Backlog 2's R1 says it is "reached from AgentDetails' memories group and, after R2, from 'My VTA'; R1 only
  registers it" (backlog 2 :545).
- **Scope:**
  - `Screens.AgentMemories` is registered in `MyAgentStack.tsx`, but nothing on the tip navigates to it. So the
    memories list, the delete preview and `DeleteMemorySheet` can't be opened.
  - Add the two entrances the plan names: the agent's details, and Settings' "My VTA". Each sits behind the agent
    connect switch.
  - The screen catalogue entries that are marked as having no route should be removed once the route exists, not
    pointed somewhere else.
- **Depends on:** the feat tip.
  - It overlaps #1204 (T3) and #1183 (U23-a) in `AgentDetailsScreen.tsx`. Whichever lands second merges.
- **Seam files:**
  - the `components.test.tsx` reachability list;
  - the agent screens' catalogue files under `e2e/lib/`, which our 7.11 walk also reads.
- **Lab, VTI-45 or a decision:**
  - No lab for the code. It unblocks lab sheet row L15.
  - The ledger lists 7.16's owner as Brendan's side, but the 11-28 agreement doesn't name it (see "Decisions
    needed").

### 2. K23-a: the VTA client's memory and credential calls (7.23)

- **Implements:** 7.23 brief, "K23-a: the VTA client" (brief :370).
- **Scope:**
  - `VTA_TASK` gains `memoryPut03`, `memoryGet02`, `memoryDelete03` and `credentialsPresent01`, each pinned to its
    version.
  - Four methods: `memoryPut`, `memoryGet`, `memoryDelete` and `presentCredential`. A refusal keeps its VTA code and
    `details`. A VTA that answers only `unsupportedVersion` is a refusal; the call never steps down to an older
    version.
  - Keyring's own `put` names no `purpose`.
- **Depends on:** the feat tip. The brief was cleared by Keyring's review lane on 11-29 at 08:22 PST, per the ledger.
  None of the four methods is on the tip yet.
- **Seam files:** none of the named ones. It writes `modules/trust-tasks/module/VtaClient.ts`, which our P0 code also
  calls, so Keyring's review lane should see it.
- **Lab, VTI-45 or a decision:** no lab. The fakes answer as K23-0 measured.

### 3. L-ROOMS: a lab script for rooms at named tiers and their `agents` member (7.17)

- **Implements:** the P1 lab sheet's "Lab setup", "Community and rooms" (sheet :58-70). The sheet says: "No script in
  this repository creates a room at a named tier or writes the `agents` member" (also "What blocks the exit today",
  item 8, sheet :521). Plan §7.17 (Plan :1405).
- **Scope:**
  - One script beside `scripts/openvtc/local-vti-stack/community-setup.sh` that creates, in the lab community:
    - an `open` room with `agents: allowed`;
    - an `attributed` room with `allowed`, for the `tierNotSupported` refusal;
    - a `private` room;
    - a `notAllowed` room;
    - a room with no setting.
  - It records each room's id and tier.
  - Lab only; it writes nothing outside the lab.
- **Depends on:** the feat tip.
- **Seam files:** none. It adds to our lab tooling under `scripts/openvtc/local-vti-stack/`.
- **Lab, VTI-45 or a decision:**
  - **Needs our lab** (the lab VTC and community).
  - Rows L1 to L4, L13 and L14 need these rooms. Rows L5 to L8 and L10 run in them.

### 4. K23-0-R: record K23-0 in the rung, and measure (r) on the `did:key` control (7.23)

- **Implements:** 7.23 brief, "K23-0: the results, as measured" and "Still to measure" (brief :345-368). The brief
  says: "The commands and recordings go into the rung's README ... with K23-0's PR" (brief :349). The rung's README
  on the tip still lists (r) and (s) as "Not measured yet".
- **Scope:**
  - Add K23-0's 11-28 results to `tsp-reference/ref-25-agent-pairing/`, each with its command: (s) the entry,
    (t) and its positive control, the one-claim `wouldOverDisclose`, and the `application` control.
  - Run (r) on the `did:key` control. The brief says it may run there before VTI-45 is fixed. Record whether the
    VTA's consent record exists, or record "made, not listable".
- **Depends on:** the feat tip.
- **Seam files:** none. It writes the rung under `tsp-reference/`, which our side keeps.
- **Lab, VTI-45 or a decision:**
  - **Needs our lab**, at vta 0.87.2 (Fig). Our lab lane ran the 11-28 cases.
  - The community-card case (t) and the SD-JWT-VC case (s) wait on the VTI-45 fix (VTI #2896) and on an issuer.
  - Supports lab sheet row L16.

### 5. HCP-R: the HCP routes (R1's HCP half), so the P0 HCP demo can be driven (7.27)

- **Implements:**
  - backlog 2, R1. "Decided here: when `isHcpEnabled()`, this screen draws `HcpAgentListView` over
    `useHcpConnections()` instead, and Connect opens the scanner, whose HCP link goes to HcpConnect" (backlog 2
    :516-517).
  - backlog 2, `HcpConnectScreen` (backlog 2 :541).
  - plan §7.27 (Plan :1490).
  - The tip's `AiAgentsScreen.tsx:10` says the HCP list is "not here yet".
- **Scope:**
  - `Screens.HcpConnect` and its params, and `HcpConnectScreen` (`HcpConnectFlowView` over `useHcpApproveFlow()`,
    with the same biometric `confirm`).
  - `AiAgentsScreen` draws the HCP list with HCP on.
  - With HCP off, the base list is unchanged. A test covers it, with a control.
- **Depends on:** #1138, then #1139, then #1140 (U1 to U3, the HCP views, open drafts in a stack). The reconcile they
  need, `reconcileHcpApprovals` in `services.reconcile`, is already on the tip.
- **Seam files:**
  - the `components.test.tsx` reachability list (the HCP lines of backlog 2 :460-461);
  - the release gate must pass unchanged;
  - `navigators/MyAgentStack.tsx` and `types/navigators.ts`.
- **Lab, VTI-45 or a decision:**
  - No lab for the code.
  - The live demo needs VTI's V0 (track A, outside this repository) and the demo environment (part 13).

### 6. K23-c: the give flow (7.23)

- **Implements:** 7.23 brief, "K23-c: the give flow" (brief :427).
- **Scope:**
  - Before sending, it checks that the agent is `active` and that the memory is in `memoryContexts`.
  - It writes an intent record first, then reads `act`, presents, builds the envelope with #1186's `envelope.ts`,
    and `put`s it under `credential/<id>`. Then it reads `act` again and compares.
  - It keeps a local `givenStore` record holding a digest and no claim values.
  - Refusals map as the brief's table says. `unreachable` keeps the intent, and a retry uses a new nonce.
- **Depends on:** part 2 (K23-a). K23-b is merged (#1186).
- **Seam files:** `services.ts` (the give port).
- **Lab, VTI-45 or a decision:**
  - No lab.
  - Under ruling 1's interim, a persona-subject credential is `malformedRequest`. The fake answers as the lab
    measured.
  - A real give waits on ruling 1 (see "Decisions needed").

### 7. K23-d: the reconcile, and telling the agent (7.23)

- **Implements:** 7.23 brief, "K23-d: the reconcile and telling the agent" (brief :477).
- **Scope:**
  - One step in `reconcileOnce`, switch on only, reads each given credential's vault status.
  - When a credential is revoked or expired, it writes ruling 4's marker envelope and sends one chat line through a
    new `sendCredentialRemoved` (ruling 5's interim, intent first).
  - A changed item is flagged and never overwritten.
  - Each step can be re-run. A revoked agent gets no message.
- **Depends on:** part 6.
- **Seam files:**
  - `services.ts` (the reconcile);
  - `chat/control.ts` and `chat/messageRows.ts`, which are in our chat chain, so Keyring's review lane should see
    them;
  - the findings-file entry that ruling 6 names.
- **Lab, VTI-45 or a decision:** no lab. It builds rulings 4, 5 and 6's interims.

### 8. K23-e: the credential hooks (7.23)

- **Implements:** 7.23 brief, "K23-e: the hooks" (brief :504) and "The seam" (brief :266).
- **Scope:**
  - The six hooks are `useGivableCredential`, `useGiveTargets`, `useGivableCredentials`, `useCredentialFields`,
    `useGiveCredential` and `useMemoryCredentials`.
  - Each gates on `isAgentRoomsEnabled()`, which is ruling 9's interim.
  - `useGivableCredential` uses the narrowed rule as one named function: a subject that is not a `did:key` gives
    `reason: 'subject'`. It reads cached vault state, with no network call while a screen draws.
- **Depends on:** parts 6 and 7.
- **Seam files:** `ConnectedAgentsProvider.tsx`, which exposes the ports.
- **Lab, VTI-45 or a decision:** no lab. Widening the rule later waits on ruling 1.

### 9. K23-f: the release gate's credential conditions (7.23)

- **Implements:** 7.23 brief, "K23-f: the release gate's conditions" (brief :522).
- **Scope:** two conditions, each with a control.
  - No file under `connected-agents/credentials/` sends an `acl/` task, read from the live code.
  - No credential string in the three locale files says "encrypted", "private" or "no trace".
- **Depends on:** part 8.
- **Seam files:** the release gate (`releaseGate.test.ts`, this part only).
- **Lab, VTI-45 or a decision:** none.

### 10. U23-W: wire the credential screens (7.23)

- **Implements:**
  - 7.23 brief, the "Files each part writes" table (brief :539-546);
  - #1183's own "Stopped, and why" section, which leaves the wiring for after K23-e. It names the card screens'
    callers, `AgentDetailsScreen`'s `onAddCredential`, `MyAgentStack`'s two routes, the memory view's route and the
    Give route with `askBiometric` and `useGiveCredential`.
- **Scope:**
  - Mount #1183's views over the K23-e hooks.
  - Under ruling 1's interim the "Give to an agent" row sits on the community card screens. No card is givable
    today, so the row stays absent in the app.
  - With the switch off, the app is as on the tip, tested with a control.
- **Depends on:** #1183 (the U23 views, an open draft), and parts 8 and 9. Part 9 lands first, so the gate guards it.
- **Seam files:**
  - the `components.test.tsx` reachability list;
  - the release gate (it must pass);
  - `navigators/MyAgentStack.tsx` and `testids.json`.
- **Lab, VTI-45 or a decision:**
  - The code needs no lab.
  - Row L16 and the demo `agent-connect-p1-credential` need ruling 1 answered and a physical phone. #1183 also raises
    two copy questions (see "Decisions needed").

### 11. HCP-V: "What my agent saw" and the HCP "Answers on" row, as views (7.29, C4 and C5)

- **Implements:**
  - plan §7.29, C4 and C5 (Plan :1506), and §6 "HCP lane screens" (Plan :1061);
  - canvas frame `53-hcp-what-it-saw.png`;
  - backlog 1, part 3 (C4, :473) and part 4 (C5, :562). Their logic and view models merged in #1105, #1106 and
    #1107.
  - Backlog 1's U2 left "What it saw" `frameOnly` as P1 (backlog 1 :889). No React view exists for either.
- **Scope:**
  - A "What <name> saw" screen view over `hcpWhatItSawView`.
  - The HCP agent's "Answers on" row over `answersOn/view.ts`. Off is final in P1, so turning off asks first and the
    row then shows locked.
  - Both stay unreachable, behind the HCP flag, with catalogue states.
- **Depends on:** #1139 (the HCP list that "What it saw" opens from).
- **Seam files:**
  - `hcp/types.ts` only if a view type is added;
  - no reachability list change while they are unreachable.
- **Lab, VTI-45 or a decision:**
  - No lab for the views.
  - The live rows L21 and L22 need VTI's V1 and the plugin's B8.

### 12. P1-WALK: the P1 states in the walk, for row L19 (7.17)

- **Implements:** plan §7.17, "the screens of §6 marked P1 walked and screenshotted as step 10a does" (Plan :1405).
  The lab sheet's row L19 lists "P1 states in the walk script" as missing (sheet :454-470).
- **Scope:**
  - Add the P1 screens (canvas frames 12 to 16, 23, 31 to 40 and 57) as states in the screen catalogue.
  - Add them to the walk script's routes, now that #1204 wires the views and #1177 turns the P1 switch on in a Test
    build.
  - Each state names its frame and kit mockup.
  - The script is written but not run in this part.
- **Depends on:** #1204 (T1 to T4 wired, open) and #1177 (B3-Z, open, with its release-gate failure fixed).
- **Seam files:**
  - none of the named ones;
  - it writes `e2e/run-agent-connect-walk.js` and `e2e/lib/agent-connect-screens.*.json`, which our 7.11 walk also
    uses, so Keyring's review lane should see it.
- **Lab, VTI-45 or a decision:** running it is row L19 and **needs our lab** (a lab community with a persona, the lab
  VTA).

### 13. HCP-D4: the P0 HCP demo runbook (7.27)

- **Implements:** plan §7.27's work package D4 (Plan :1490). The companion's track D row reads "D4: A runbook for the
  script in finding 6" (companion :276). The plan's acceptance is the demo script, steps 1 to 4 and 7, on the lab and
  a physical phone. No runbook for `agent-connect-p0-hcp` is on the tip.
- **Scope:**
  - A runbook for finding 6's script: the demo environment (D1 to D3), the two switches, the phone in the
    foreground at approval, each step's expected screen, and what to record.
  - The flags-off check, with P0's run unchanged.
  - Rehearsals are human work, for Brendan and Alberto.
- **Depends on:** #1130 (HCP aligned with VTI's `hcp.md`, open, not cleared) and part 5 (HCP-R).
- **Seam files:** none (docs).
- **Lab, VTI-45 or a decision:**
  - **Needs our lab** for D3 (a VTA built with the `hcp` feature, and the agent CLI's mediator account).
  - The live run waits on VTI's V0 (track A). This repository doesn't track V0.

### 14. P1-RUN-0: the 7.17 run companion, starting with the CI rows (7.17)

- **Implements:** the P1 lab sheet's CI rows L11 and L12, and the CI parts of L13 and L15 (sheet :328-396), plus
  §7.17's evidence rule.
- **Scope:**
  - Start the dated run companion the sheet asks for.
  - Record the CI rows on the tip's green jest run:
    - L11 (the Agents section without the community list);
    - L12 (the agent sheet's owner from the VDC);
    - L13's "no 'instant'" copy test;
    - L15's jest.
  - Record L18's gate as still closed (fr and pt-br PROPOSED).
  - Every lab row stays "Not run".
- **Depends on:** the feat tip. Row L12's verified half needs #1204's T4.
- **Seam files:** none (docs).
- **Lab, VTI-45 or a decision:** none for the CI rows.

---

## Decisions needed (not parts)

1. **7.23 ruling 1: which credentials can be given** (the plan owner's; brief :175-202). Today nothing Keyring keeps
   can be given. At vta 0.87.2 a present whose subject is a persona is refused (VTI-45, VTI #2896), and every
   community card has a persona subject. There are two routes:
   - VTI-45 fixed upstream, which makes option (a) hold;
   - option (b), where Keyring presents a Credo-held credential itself and makes D36's consent record.

   Ruling 1 blocks:
   - every real give;
   - frame 41's placement;
   - lab sheet row L16;
   - the demo `agent-connect-p1-credential`.
2. **7.23 ruling 3: the plan text for flow step (3) and its fallback** (brief :208-212). The edit waits on (r) being
   measured (part 4).
3. **#1183's two copy questions:**
   - `CredentialAgentNotActive`. The brief says "extend it", but §6 gives an expired agent "Connect again" and
     "Remove".
   - The chat line's mark. #1183 uses a key, not frame 47's padlock, and asks Alberto to confirm.
4. **C10, memories on HCP** (Plan :1506; §11 Q9, Plan :1638). It needs:
   - §11 Q9: whether P0's memories move into `vta-hcp`, stay apart, or HCP becomes the memory store;
   - a VTI answer on giving Keyring a Management Client access token. At the suite pin, `entries/get`, `withdraw` and
     `revise` all require one. Only the seam is merged (#1108).

   It blocks lab row L23 and HCP Delete memory.
5. **C11 and C12: rooms with onward sharing, and one connect path on HCP** (Plan :1506; §11 Q10 and Q11).
   - The HCP lane's agent has no ACL entry (companion conflict C12: "The demo agent has no ACL entry, VDC or chat"),
     so it can't be added to a room until C12 settles Q10 and Q11. Q10 is how the HCP grant fits `deviceEnrol`. Q11
     is whether one agent identity may hold both an ACL entry and an HCP grant.
   - §11 recommends two identities for Q11, but nothing is decided.
   - It blocks lab rows L20 and L24, and C13.
6. **Who builds the HCP plugin packages B5 and B7 to B9** (Plan :1506). They live in `vta-agent-memory` behind the
   `hcp` flag. The 11-28 split gives HCP to Brendan's side and the plugin to ours. It blocks lab rows L21, L22 and
   L24.
7. **"Answers other people" On, with the plugin's hook as the only control** (backlog 3, Section C ruling 3, :1500;
   question B3). It is Brendan's to give. RM5 (ours) waits on it, and so does lab row L8.
8. **7.16's owner.** The ledger gives it to Brendan's side but notes that the 11-28 agreement doesn't name it.
   Confirm it before part 1.
9. **Backlog 3's other open questions, each built on its interim:**
   - B6: knowing a setting took effect;
   - B7: removing an agent from one room;
   - B8: the room offer's newest-wins rule;
   - B9: which persona is the owner in a room;
   - B10: a nudge over chat;
   - B11: where a community says whether agents are welcome;
   - B12: the two new release-gate conditions.

   None blocks a part above.

## Needs from our side

These are not parts for Brendan's side. They are listed so the backlog can be lined up.

- **Plugin, for the 7.17 rows:**
  - RM3, the mention match and owner gate: rows L5, L6 and L9;
  - RM4, the fixed reply and its gate: rows L7 and L18;
  - RM5, "Answers other people" On: row L8, which waits on decision 7;
  - RM6, the profile record: row L10;
  - C23-a, the credential item: row L16;
  - fork #19, which is open.
- **Measurements in step 7.1's rung that 7.17 needs:** 0.1(m), (g), (n) and the room part of (e) (sheet "What
  blocks", item 7).
- **7.12, the P0 exit run.** P1's lab rows build on it.

## Already done, but still marked open in the docs

**In the ledger (#1178, as of 10:45 PST):**

- **#1186 (K23-b):** listed as open; it merged at 11:13 PST.
- **7.15, "Plugin RM1 to RM6: no PR on the fork":** fork #17 (the agent records the open rooms Keyring offers, so
  RM1, inferred) and #18 (the agent writes its own room records, so RM2, inferred) have merged. Fork #19 is open.
- **7.27, "C8: no PR identified":** the plan says C8 is "drawn on the canvas, not as kit mockups" (Plan :100), and
  frames 50 to 55 are on the tip.
- **#1203 (D52):** merged after the ledger was written.

**In the P1 lab sheet (#1175, read against `751580918`):**

- **#1167 and #1174, listed as open:** #1167 was re-created as #1199, which has merged, and #1174 has merged too.
  This touches rows L1 to L4, L6, L10 to L12, L18 and "What blocks" item 3.
- **#1168 and #1164, listed as open:** both have merged.
- **The plugin fork:** the sheet lists 13 open PRs and none merged. In fact #1 to #18 have merged and #19 is open.
  L9's #3, #6 and #11 are merged.
- **RM1 and RM2, "no pull request":** both have merged (fork #17, #18).
- **Ruling B2 and T5, "held":** #1176 merged with B2 as option (a), the structured mention report, and T5's line.
  This touches rows L7 and L8 and "What blocks" item 6.
- **"B3-Z has no pull request" and "the wiring has no pull request":** #1177 and #1204 are open for them.
- **L16, "7.23 ... no code":** K23-b has merged (#1186), and the U23 views are open in #1183.
- **The header note that §3.6 and §3.3 still say otherwise:** #1202, open, aligns the plan.

**Elsewhere:**

- **Backlog 3** (`7db740218`) still lists B1, §11 Q7(a), as open. Alberto decided it as D51 (Plan §11 Q7). The brief
  also lists B2 and T5 as held, but they are done in #1176.
- **#1132 is still open as a draft,** though #1169 replaced and merged it (the ledger says so). It can be closed as
  superseded.
- **The plan says HCP categories have no plain-language labels yet** (Plan :1064: "none exist yet"). In fact
  `hcp/whatItSaw/labels.ts` (from #1105) holds a PROPOSED label for every HCP 4.5 category. fr and pt-br await their
  readers.
