# Agent connect: five tracks for Brendan's side (2026-11-30)

> **Before you start.**
> - **This brief stands alone and governs.** It restates everything in the message posted to the team group on
>   2026-11-30 at 23:06Z, and adds file paths and acceptance. Where a worker has only this file, this file is the
>   instruction.
> - **Five tracks, one PR per track, each based on `feat/agent-connect`.** Alberto approved sending all five on
>   2026-11-30.
> - **Tonight's run is tracks 1, 3 and 4.** Brendan's side said so on 2026-11-30 (*reported*). Tracks 2 and 5, and
>   plan §11 Q13, are Brendan's own HCP work, which he answers himself: they are written here for him, not for an
>   unattended worker.
> - **Stay out of the files listed under "Files to stay out of" tonight;** our lanes are in them.
> - **Each fact below is labelled:** *measured* (our lab ran it), *read* (read in source at a named commit, not
>   run) or *reported* (another party said it). Nothing here is measured unless it says so.
> - **If a track meets something this brief does not cover:** stop that piece, say what was met in the PR, and
>   carry on with the rest.

**What was read**

- **Feature branch:** `feat/agent-connect` at `32986487c` (our #1281 is merged there: `scripts/openvtc/PINS.json`
  and `e2e/lab-agent-connect/lab.config.json` pin the plugin at `9cf334713`). Keyring paths are under
  `packages/core/src/modules/` unless they say otherwise.
- **Plan:** `docs/plans/agent-connect-plan.md` at that tip. "Plan §N" is a section of that file.
- **The plugin:** Keyring's fork of `vta-agent-memory`, branch `integration/agent-connect`, at `9cf334713`.
- **Open PRs named here, at their heads when this was written:** #1183 `bcff5be47`, #1242 `82ce8b4fe`, #1237
  `6a1da0604`, #1276 (open).

**Every track's tests** come with a CONTROL (the case that must still pass) and a mutation that turns the new test
red. Name the mutation in the PR body, say that it was applied, and say that it was reverted.

---

## The tracks

### 1. K23-R: a credential revoked at its issuer reads as revoked before it can be given (7.23; tonight)

- **The rule:** a credential revoked at its issuer must read as revoked before it can be given to an agent.
- **What it is** (two decisions by Alberto on 2026-11-30): **Keyring itself reads the issuer's status list, on the
  phone, before a give**, the way `trust-tasks/module/vtiDeliveredCheck.ts` already checks a delivered credential.
  The VTA cannot tell a client a held credential's status.
- **Why the VTA cannot be asked** (*read* at vta 0.87.2, `bf35b6787`):
  - `vault/credentials/query/0.1` never lists a revoked or expired credential, whatever the filter
    (`vta-vault/src/query.rs:337-343`, `:402-407`; our own `credentials/reconcile.ts:45-48` says the same). So a
    revoked credential is **absent** from the query, never labelled `revoked`;
  - the present's refusal `notPresentable` is already handled and tested at the base
    (`credentials/__tests__/give.test.ts:483-495`); `give.ts:286-300` has no status check before the present.
- **Where:** `connected-agents/credentials/` (`give.ts` and its tests). `give.ts` already keeps the credential's
  status member among its facts: `credentialStatus` for a W3C credential (`give.ts:456`), the `status` claim for an
  SD-JWT (`give.ts:479`).
- **Scope:** before a give, read the issuer's status list for that credential, on the phone.
  - Revoked there: the give is refused, with nothing presented and nothing written to a memory.
  - **A status list that cannot be reached**, by his three rules:
    1. the agent's existing copy is kept;
    2. the person sees "Couldn't check whether it was revoked";
    3. a NEW give is refused until the list reads.
- **Copy:** that one string is decided, and it is the only user-facing text written in this track. Write no other
  copy; any other refusal is a fact (a code) for the view to word.
- **The fake VTA** leaves a revoked credential absent from the query. It never answers `status: revoked`.
- **Acceptance:**
  - a credential revoked at its issuer's status list is refused at the give, with nothing presented and nothing
    written;
  - control: the same credential, not revoked, is given;
  - a status list that cannot be reached: a new give is refused, the person's line is the string above, and a copy
    the agent already has is kept;
  - control: once the list reads and the credential is not revoked, the give goes through;
  - the fake VTA's query does not list the revoked credential.
- **Also in this track** (from #1284's cleared review): the stored record types `GIVEN_RECORD_TYPE` and
  `GIVE_INTENT_RECORD_TYPE` (`credentials/givenStore.ts:21`, `:24`) are asserted only through the code's own
  constants. Add two expect lines with the literal strings, `'keyring/credential-given'` and
  `'keyring/credential-give'`.
- **Afterwards, ours:** our lab measures it on a real VTA.
- **Held until then:** giving credentials to an agent stays out of store builds until the lab confirms that
  revocation is detected. Don't change that in this track.

### 2. The HCP path against a real VTA (7.27, 7.29; Brendan's own)

Our lab's first real pairings on 2026-11-30 found three things our fakes had hidden. All three are about the
agent's **ACL entry** at the VTA, on the base path (`connected-agents/pairing.ts`), and our side is fixing them
there. "Entry" in this track means that ACL entry, not an HCP context entry.

- **(a) An ACL entry with no capabilities is refused** (*measured* on a real VTA). **Decided on 2026-11-30, being
  built in our pairing PR, not yet on feat:** a no-memory agent's entry will list `memory-read` on its own empty
  context. At the base, `pairing.ts:342` still sends `{ scope: 'none' }`, and plan §3.3 still says none.
- **(b) The VTA stores an ACL entry's expiry in whole seconds** (*measured* on a real VTA), so comparing the listed
  expiry with a millisecond value never matches.
- **(c) After `acl/swap-key` the entry can no longer be found by the temporary key, or by a device id the phone
  never saw** (*read*, plus a *measured* lab stall: the phone stayed on "Connecting…").

- **First, establish whether each can arise on the HCP path at all.** By our search at the base, non-test code in
  `connected-agents/hcp/` sends no `acl/` task, names no capabilities, no device id and no extend (*read*, by
  search, not run). If that holds, "cannot arise here" is the honest answer for all three.
- **Scope:** inside `connected-agents/hcp/` and its own fakes only. If a fix needs a file outside it, name it in
  the PR and leave it until our pairing PR lands.
- **Acceptance, for each of (a), (b) and (c):**
  - the PR records whether it can arise on the HCP path, with the code that shows it;
  - **only where it can:** a test in `hcp/` with a control and a mutation, and the `hcp/` fake made to answer as the
    VTA does (refusing, truncating to whole seconds, or no longer finding the entry);
  - where it cannot: no change is asked for;
  - nothing outside `connected-agents/hcp/` changes.

### 3. The lab driver at the new plugin pin (7.12, 7.17; tonight)

The plugin pin is `9cf334713` (on feat since our #1281). This touches the same folder as your #1276, so land or
rebase as suits you.

- **(a) `--granter-did`.**
  - **Today:** `e2e/run-agent-connect-pair.mjs:88` runs `pair` with only `--vta-did`. At the pinned commit pairing
    completes and the agent registers, but no granter is recorded, so the plugin refuses every introduction from
    the phone and the chat never starts (*read* in the fork: `src/connect/owner.rs:5-11`,
    `src/connect/introduction.rs:123-134`).
  - **What to pass:** the phone's own administrator DID at the VTA. It is the DID that will grant the agent's
    entry: in the lab's pairing, the entry's `createdBy` and `delegatedBy` were both that DID (*measured*).
  - **Where the driver reads it, before `pair` starts** (the agent's entry does not exist yet): from the lab's own
    VTA, `device/list`, as the lab's administrator.
    - **Route, and only this one:** the lab VTA at its loopback URL, through ref-25's client, as
      `e2e/lab-agent-connect/lib/grant.mjs:46-57` signs in and calls (it is loopback-only by `:40-41`, and is called
      at `lib/legRun.mjs:64`). `device/list` is recorded at 0.3 in `tsp-reference/ref-25-agent-pairing/README.md:265`.
      **Never through `pnm`:** `e2e/run-vta-approvals.js:165` lists devices with `pnm` against whichever VTA `pnm`
      is configured for, and that is not this lab's.
    - **Place:** the driver's own environment (`e2e/run-agent-connect-pair.mjs:14-16`) has no VTA address and no
      administrator seed, and no lab code lists devices today. So read it where the leg already holds both, beside
      the grant in `lib/legRun.mjs`, and hand the driver the value.
    - **Which row:** the phone's own device has `consumerKind` `companion` (our lab's reader printed that member as
      `kind`) and `formFactor` `mobile`, and its `consumerDid` is the value (*measured* on our lab, one phone linked). The agent's device, once it exists,
      is `consumerKind` `service` with `serviceKind` `aiAgent`.
    - **Stop rule:** `device/list` includes disabled and wiped bindings (`trust-tasks/module/vtaDevices.ts:117`).
      Exactly one enabled companion, mobile row: use it. None, or more than one: stop, pass nothing, and say so in
      the run.
    - **Not the `acl/list` label:** this leg grants the phone's entry as "Keyring (lab leg)" (`grant.mjs:21`), so a
      search for another label finds nothing here.
  - **Check after Approve:** read the agent's new entry and compare its `createdBy` with the value passed. They
    must be the same string; if not, the run fails and says both (shortened).
  - **Its form:** on a real lab it is a `did:peer` (method 2), about a thousand characters, not a `did:key`
    (*measured*). The plugin compares the whole string, so pass it exactly as the VTA gives it. It stayed the same
    across two pairings on one phone and VTA (*measured*); a re-link of the phone would change it (*not measured*).
  - **Lines that must change with it:** `e2e/lab-agent-connect/lib/pair.test.mjs:216` pins the command as exactly
    `["pair", "--vta-did", VTA_DID]`, and `e2e/lab-agent-connect/README.md:79` (step 2) says "No other flag is
    passed".
  - **Declared as a deviation, in two places:** a paragraph in `e2e/lab-agent-connect/README.md` beside "The link's
    grant" (`:95`), and a member in the run's `pair-result.json` (written at `run-agent-connect-pair.mjs:225`), for
    example `granterDeclared: true` with the DID shortened. Never the whole DID in a committed file, and shortened too
    in the driver's `LAB-PAIR` line and in the kept terminal text (`pair-terminal.txt`), where the plugin prints the
    granter whole.
  - **Not known:** whether the plugin then accepts an introduction signed by a `did:peer` granter. The check verifies
    the proof with `TrustTaskVmResolver::did_key_only()` (`src/connect/introduction.rs:123-134`), which at
    `vta-sdk` 0.94.0 resolves `did:peer` without the network (*read*, not run). The lab's run did not reach an
    introduction. If the chat does not start, record the plugin's refusal code in the run; don't work around it.
- **(b) The new printed lines.** After "Approved" the plugin prints (*measured*, the lab's terminal, DIDs
  shortened here):

  ```
  Approved. This agent now signs in as did:key:z6Mk…
  (the temporary DID above no longer authenticates).
    granter     did:peer:2.Vz6Mk… (declared by hand)

  This agent is registered with your VTA as an AI agent.
    memory      keyring-memory-… (0 on its first page)
    config      <the pairing home>/config.json
  ```

  - One `memory` line is printed per memory.
  - On a re-pair the fifth line reads "This agent is already registered with your VTA as an AI agent." (*read*,
    fork `src/main.rs:1472-1479`).
  - Teach `e2e/lab-agent-connect/lib/pairOutput.mjs` (its header lists the lines it knows, `:5-13`) and the README's
    step 5 about them.
- **(c) The number line.** `pairOutput.mjs:28` (`NUMBER_LINE`) reads any line that names a number. A memory named
  `my-number-notes` with 12 items prints `memory      my-number-notes (12 on its first page)`, and "12" is taken
  as the pairing number (*read*: two digits pass its check).
- **(d) The pin comparison: nothing to build here.** `pair.test.mjs:143` compares `lab.config.json`'s commit with
  `PINS.json`'s sha by `startsWith`, so only `PINS.json`'s 9 characters are held. The base already refuses a
  `lab.config.json` commit that is not 40 hex (`lib/config.mjs:10`, `:27`; asserted at `pair.test.mjs:139`), so there
  is no new test to write in this folder. The one real gap is `PINS.json`'s short sha, and lengthening it is ours.
- **Acceptance:**
  - the leg reads the phone's administrator DID from the lab VTA's `device/list` before `pair`, by the route above,
    and the driver passes it as `--granter-did`; the README and `pair-result.json` declare it;
  - with no enabled companion row, or more than one, the run stops and passes nothing (a test, with the one-row
    control);
  - after Approve the entry's `createdBy` equals the value passed, or the run fails;
  - the granter is shortened wherever the run keeps or prints it;
  - `pair.test.mjs:216` and README step 2 match the new command;
  - `pairOutput.mjs` reads the output above (both forms of the registered line), with a test on that text and a
    control on the old output;
  - a memory named with "number" is not read as the pairing number, with a control (a real number line still is);
  - the hard line of the README stands: nothing skips or pre-fills the number or skips the biometric.

### 4. #1183 and #1242: out of draft (tonight)

Both are drafts, and both conflict with `feat/agent-connect` today.

- **Scope:** merge `feat/agent-connect` into each, mark each ready, and our review lane takes it at that head. We
  only seam-watch drafts.
- **Acceptance:** each is ready for review, mergeable, with its checks green at the head after the merge.

### 5. #1237 and plan §11 Q13 (Brendan's own)

- **#1237:** finish the HCP screens PR with the pairing of plan §11 Q10: "decided by Brendan on 2026-11-30 (option
  A), as his side reports; his confirmation with VTI pending". On the HCP path the agent pairs by HCP's own
  `grants/request` QR and four-digit match number.
- **Q13 is Brendan's to answer.** C12 in step 7.29 was written as merging the two connect paths, and option A
  keeps both pairings: what does C12 build now, and what is its acceptance? A worker does not decide this. It
  writes the answer down only once Brendan has given it, attributed to him and dated.
- **Acceptance:**
  - #1237 is ready for review with option A's pairing;
  - Q13's answer is recorded as Brendan's own, with its date, in the plan (a `docs(plans)` change with its
    companion) or in the PR that builds C12.

---

## Still owed from Brendan's side (no track needed)

- The second list of earlier merged PRs, for the landing's description.
- The agent client's draft PR.

## Files to stay out of tonight

Our lanes are in them:

- `packages/core/src/modules/connected-agents/pairing.ts`, `packages/core/src/modules/trust-tasks/module/VtaClient.ts`,
  `packages/core/src/modules/connected-agents/carriage.ts` (and `packages/trust-tasks/src/carriage.ts`, the other
  file of that name), and their fakes;
- `packages/core/src/modules/connected-agents/ConnectedAgentsProvider.tsx`;
- the ConnectFailure screen: `packages/core/src/modules/connected-agents/screens/ConnectFailureView.tsx` and
  `packages/core/src/screens/agents/ConnectAgentScreen.tsx`;
- the Developer screen (`app/src/screens/Developer.tsx`) and its tests
  (`app/src/screens/__tests__/developerAgentConnect.test.tsx`, `developerAgentRooms.test.tsx`), and the
  agent-connect build-flag files
  (`packages/core/src/modules/connected-agents/agentConnectBuild.ts` and its tests);
- the My devices list: `packages/core/src/modules/trust-tasks/screens/VtaDevices.tsx`, `DevicesCard.tsx`,
  `DeviceRow.tsx`, `DeviceNamePrompt.tsx` and `deviceWords.ts` there,
  `packages/core/src/modules/trust-tasks/module/vtaDevices.ts`, and the devices tests under
  `packages/core/src/modules/trust-tasks/__tests__/`;
- the "also open" notice: `packages/core/src/modules/trust-tasks/screens/SiblingNotice.tsx`, `SiblingNoticeHost.tsx`
  and `packages/core/src/modules/trust-tasks/module/vtaPresence.ts`;
- plan §3.3 and §11 Q7.

## Reviews under way

#1243, #1276, #1280, #1282, #1283 and #1284 were with our reviewers when this was written. The verdicts land on
each PR.
