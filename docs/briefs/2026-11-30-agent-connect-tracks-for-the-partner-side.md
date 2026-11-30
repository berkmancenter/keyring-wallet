# Agent connect: five tracks for Brendan's side (2026-11-30)

> **Before you start.**
> - **Five tracks, one PR per track, each based on `feat/agent-connect`.** All are in Brendan's side's area. Alberto
>   approved sending all five on 2026-11-30.
> - **This brief says the same as the message posted to the team group at 23:06Z on 2026-11-30**, with file paths
>   and acceptance added. If the two differ, say so in the PR and follow the message.
> - **Stay out of these tonight; our lanes are in them:** `connected-agents/pairing.ts`, `VtaClient.ts`,
>   `carriage.ts` and their fakes; `ConnectedAgentsProvider.tsx`; the ConnectFailure screen; the Developer screen and
>   the agent-connect build-flag files; the My devices list; and plan §3.3 and §11 Q7. The paths are under "Files to
>   stay out of" below.
> - **Each fact below is labelled:** *measured* (our lab ran it), *read* (read in source at a named commit, not
>   run) or *reported* (another party said it). Nothing here is measured unless it says so.

**What was read**

- **Feature branch:** `feat/agent-connect` at `58f9def92`. Keyring paths are under `packages/core/src/modules/`
  unless they say otherwise.
- **Plan:** `docs/plans/agent-connect-plan.md` at that tip. "Plan §N" is a section of that file.
- **The plugin:** Keyring's fork of `vta-agent-memory`, branch `integration/agent-connect`, at `9cf334713`, the
  commit our #1281 pins.
- **Open PRs named here, at their heads when this was written:** #1183 `bcff5be47`, #1242 `82ce8b4fe`, #1237
  `6a1da0604`, #1276 (open), #1281 `3ad3a16d5` (cleared, in the merge queue).

**Every track's tests** come with a CONTROL (the case that must still pass) and a mutation that turns the new test
red. Name the mutation in the PR body, say that it was applied, and say that it was reverted.

---

## The tracks

### 1. K23-R: a credential revoked at its issuer reads as revoked before it can be given (7.23)

- **The rule:** a credential revoked at its issuer must read as revoked before it can be given to an agent.
- **Where:** `connected-agents/credentials/` (`give.ts`, `reconcile.ts`, their tests). `give.ts` takes the
  credential's facts, its status among them, from the vault before it presents.
- **What the VTA answers** (*read* at vta 0.87.2, `bf35b6787`, in `docs/briefs/2026-11-29-agent-connect-7.23.md`,
  facts 3 and 6):
  - `vault/credentials/query/0.1` answers descriptors with `status` one of `valid`, `expired`, `revoked`, `unknown`,
    and `lifecycle` `active`, `archived` or `deleted`;
  - `vault/credentials/present/0.1` refuses a credential not usable now as `notPresentable`.
- **Scope:** tests against a fake that answers as a real VTA 0.87.2 does, for a credential the issuer revoked:
  the give is refused before anything is presented or written to a memory, and the view has a fact to word it with.
- **Acceptance:**
  - a revoked credential is refused at the give, with nothing presented and nothing written;
  - control: the same credential, valid, is given;
  - the fake's answers are the 0.87.2 shapes above, and the PR says which answer the refusal rests on.
- **Not known here:** how and when the VTA's vault learns of a revocation at the issuer is *not measured*. Our lab
  measures it afterwards.
- **Held until then:** giving credentials to an agent stays out of store builds until the lab confirms that
  revocation is detected. Don't change that in this track.

### 2. The HCP path against a real VTA (7.27, 7.29)

Our lab's first real pairings on 2026-11-30 found three things our fakes had hidden. All three are on the base
path, and our side is fixing them there (*measured* on our local lab VTA, on the base path only):

- **(a)** the VTA refuses an entry with no capabilities at all, so a no-memory agent's entry lists `memory-read`
  on its own empty context;
- **(b)** the VTA stores an entry's expiry in whole seconds, so comparing the listed expiry with a millisecond
  value never matches;
- **(c)** after the agent swaps its temporary key for its long-lived one, the entry can no longer be found by the
  temporary key, or by a device id the phone never saw.

- **Scope:** check the HCP path's own grant, read-back, extend and lookup code for the same three, inside
  `connected-agents/hcp/` and your own fakes only. Make those fakes truncate, reorder and refuse the way the VTA
  does.
- **Not checked by us:** whether the HCP path has any of the three is *not read and not measured* on our side.
- **Shared files:** if a fix needs a file outside `connected-agents/hcp/`, name it in the PR and leave it until our
  pairing PR lands.
- **Acceptance:**
  - for each of (a), (b) and (c): either a test in `hcp/` showing the HCP path handles it, with a control and a
    mutation, or a sentence in the PR saying why it cannot arise there, with the code it rests on;
  - the `hcp/` fakes refuse an entry with no capabilities, answer an expiry in whole seconds, and no longer find an
    entry by a key it has swapped away;
  - nothing outside `connected-agents/hcp/` changes.

### 3. The lab driver at the new plugin pin (7.12, 7.17)

Our #1281 moves the plugin pin to `9cf334713`. This touches the same folder as your #1276, so land or rebase as
suits you.

- **(a) `--granter-did`.** `e2e/run-agent-connect-pair.mjs:88` passes only `--vta-did`. At the new commit pairing
  completes, but no granter is recorded, so every introduction from the phone is refused and the chat never starts
  (*read* in the fork, `src/connect/owner.rs:5-11` and `src/connect/introduction.rs`; the lab's run with a granter
  paired, *measured*, and did not reach an introduction). Pass `--granter-did` as a declared deviation.
- **(b) The granter's form.** On a real lab the granter is the entry's `createdBy`, a `did:peer` (method 2), not a
  `did:key` (*measured* 2026-11-30: the entry's `createdBy` and `delegatedBy` were both the phone's `did:peer:2`).
  The plugin compares the whole string, so pass it exactly as the entry gives it.
- **(c) The new printed lines.** After "Approved" the plugin now prints (*measured*, the lab's terminal, the long
  DID shortened here):

  ```
  Approved. This agent now signs in as did:key:z6Mk…
  (the temporary DID above no longer authenticates).
    granter     did:peer:2.Vz6Mk… (declared by hand)

  This agent is registered with your VTA as an AI agent.
    memory      keyring-memory-… (0 on its first page)
    config      <the pairing home>/config.json
  ```

  One `memory` line is printed per memory. Teach `e2e/lab-agent-connect/lib/pairOutput.mjs` (its header lists the
  lines it knows, `:5-13`) and `e2e/lab-agent-connect/README.md`'s step 5 about them.
- **(d) The pin comparison.** `e2e/lab-agent-connect/lib/pair.test.mjs:143` compares the two pins with `startsWith`,
  so only the 9 characters of `PINS.json`'s short sha are held. Hold the whole commit.
- **(e) The number line.** `pairOutput.mjs:28` (`NUMBER_LINE`) would read `memory <name> (N on its first page)` as
  a number if a memory's name contained "number".
- **Acceptance:**
  - the driver passes `--granter-did`, and the run records it as a declared deviation;
  - `pairOutput.mjs` reads the output above, with a test on that text, and a control on the old output;
  - a memory named with "number" is not read as the pairing number, with a control (a real number line still is);
  - a pin differing after its ninth character fails the pin test;
  - the hard line of the README stands: nothing skips or pre-fills the number or skips the biometric.

### 4. #1183 and #1242: out of draft

This answers the question about them. Both are drafts and both conflict with `feat/agent-connect` today.

- **Scope:** merge `feat/agent-connect` into each, mark each ready, and our review lane takes it at that head. We
  only seam-watch drafts.
- **Acceptance:** each is ready for review, mergeable, with its checks green at the head after the merge.

### 5. #1237 and plan §11 Q13

- **#1237:** finish the HCP screens PR with the pairing Brendan chose (plan §11 Q10, option A, *reported*: on the
  HCP path the agent pairs by HCP's own `grants/request` QR and four-digit match number).
- **Q13:** answer the plan's §11 Q13 (in our #1278, merged). C12 in step 7.29 was written as merging the two
  connect paths, and option A keeps both pairings. What does C12 build now, and what is its acceptance?
- **Acceptance:**
  - #1237 is ready for review with option A's pairing;
  - Q13 has an answer in the plan (a `docs(plans)` change, with its companion), or in the PR that builds C12.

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
- the ConnectFailure screen (`packages/core/src/modules/connected-agents/screens/ConnectFailureView.tsx` and its
  screen);
- the Developer screen (`app/src/screens/Developer.tsx`) and the agent-connect build-flag files
  (`packages/core/src/modules/connected-agents/agentConnectBuild.ts` and its tests);
- the My devices list;
- plan §3.3 and §11 Q7.

## Reviews under way

#1243, #1276, #1280, #1282, #1283 and #1284 were with our reviewers when this was written. The verdicts land on
each PR.
