# Agent connect step 7.23: give a credential to an agent's memory (a brief for review before any code)

Written 2026-11-29 for Keyring's review lane, to read once before any code is written. It is in the shape of backlog
3's brief: parts, the files each writes, bases, rulings needed, and tests with controls. Section A is the Keyring
core lane's, Section B the UI/UX lane's and Section C the plugin lane's. Every open point a part meets is decided in
the part ("Decided here", with the reason), except the rulings listed below, which name an interim that gets built
until they are answered. If a part meets something this brief does not cover: stop that piece, say what was met in
the PR, and carry on with the rest.

Read against `feat/agent-connect` at `751580918`. Sources: the plan's step 7.23 (`docs/plans/agent-connect-plan.md`
§7.23), and everything it cites: §3.15 ("Credential values", "The flow (step 7.23)", "Rules", "Memory is a text
store"), D36, D41 and D47 (§5), §6's "Give a credential" copy and Alberto's wording of 2026-11-25, step 0.1(r) and
(s) (§7.1), §10 item 25 (VTI-Q47, ledger AC-34), the Overview's P1 row for credentials, and canvas frames 41 to 47
(`agent-connect-plan/canvas/README.md`, canvas version 45). The VTA was read at vta 0.87.2, `bf35b6787` (VTI-Fig,
the build §2.6 says agent connect runs on and the Farm runs), in a local clone of `verifiable-trust-infrastructure`;
VTA paths below are in that repository at that commit. Keyring paths are under `packages/core/src/` unless they say
otherwise.

## What the VTA does today, read from source and measured (it changes the plan's flow)

These were read from source first. K23-0 then measured them on the lab: Keyring's lab lane, reported 2026-11-28, on
the lab VTA at vta 0.87.2, `bf35b6787` (the build read here). Each fact says what the lab found; "K23-0: the
results" below holds them all. Facts 3 and 7 are corrected by it: a credential whose subject is a persona cannot be
presented on this build (VTI-45), and that is every community card Keyring keeps in the vault.

1. **`vault/credentials/present/0.1` makes its own consent record.** The handler (`vta-service/src/trust_tasks/cred_vault.rs:497`)
   checks `CredentialPresent` (`:506`) and calls `present_to_audience` (`vta-service/src/operations/credential_exchange.rs:1561`),
   which creates the consent record itself, before the presentation exists, with the caller's `purpose`, the named
   claims, the audience, and a 5-minute validity (`credential_exchange.rs:1673-1686`, "Item 6: the record of the
   disclosure"). The plan's flow step (3) says Keyring "creates the consent record if a wire task exists for it": no
   separate call is needed. That answers 0.1(r) from source. The plan's fallback ("if no wire task creates the consent
   record ... the owner gives the credential by the fields the VTA can present") does not arise.
   *Measured (K23-0):* **not reached** as (r) was written, for a persona subject: the present was refused at the
   consent record's proof check (fact 3), so no presentation was made. And the consent list the VTA serves, `consent/list` 1.1, lists a bridge's grants, not the vault's
   disclosure records, so whether the record is listable stays **open**. Fact 1 stands as read from source.
2. **An unrestricted administrator holds `CredentialPresent`.** It is in the capabilities derived for `Role::Admin`
   and `Role::Initiator`, never `Role::Application` (`vti-common/src/acl/mod.rs:360-372`, `derived_capabilities_for_role` at `:531-608`). Keyring's
   administrator entry is written with no scopes by `grantAdmin` (§3.15). The rung records the lab's seeded
   administrator as "roles `admin`, no scopes, 27 capabilities" on every build it asked
   (`tsp-reference/ref-25-agent-pairing/README.md:245`); 27 is the size of the derived `Admin` set, which includes
   `CredentialPresent`, but the names were not recorded. Whether Keyring's own entry holds it is the open half of
   0.1(s).
   *Measured (K23-0), confirmed:* the administrator entry is `capabilities { scope: 'ceiling' }`, and `whoami` shows
   `credential-present`. An `application` entry is refused `CredentialPresent` under `listed` and under `ceiling`.
3. **Only credentials in the VTA's vault can be presented, in two formats, and today only with a `did:key` subject.**
   `present_named`
   (`credential_exchange.rs:1588-1718`) reads the credential from the vault (`vault::storage::get`), refuses any
   format but SD-JWT-VC and Data Integrity `eddsa-jcs-2022` (`formatUnsupported`), refuses one not usable now
   (`notPresentable`: revoked, suspended, outside its validity, archived or deleted), and needs a key for the
   credential's subject that the caller may use: a `did:key` in a context the caller acts in, or a persona the VTA
   holds (`:1643-1670`); anything short of that is `notFound`. A credential Keyring holds only in its own Credo wallet
   is not in the vault, so `present` cannot present it.
   *Corrected by K23-0:* `present` itself accepts a persona holder (`credential_exchange.rs:1656`,
   `resolve_persona_holder_keys`), but the consent record it makes (fact 1) is checked by the vault's consent proof
   check, which decodes the subject as a `did:key` only (`vta-vault/src/consent.rs:272`, `JwsKey::from_did_key`). A
   persona-subject Data Integrity credential is therefore refused `malformedRequest`, "consent dataSubject not a
   did:key". The positive control passed: the same administrator, the same claims and VC kind, with a `did:key`
   subject the VTA holds, presented, disclosing `givenName` and `memberOf`. Keyring records this as **VTI-45**. So on
   vta 0.87.2 only a vault credential whose subject is a `did:key` the VTA holds can be presented.
   *Also measured:* an SD-JWT-VC cannot be staged with `vault/credentials/receive` (it takes `ldp_vc` or `mso_mdoc`
   only); one reaches the vault only through credential exchange from an issuer. So (s)'s SD-JWT-VC present was not
   run.
4. **A credential that cannot disclose less is refused unless every claim is named.** Claims every presentation
   carries must all be named, or the answer is `wouldOverDisclose` with `details.undisclosed` (`:1631-1641`). For a
   Data Integrity credential that is every claim. Only an SD-JWT-VC's selectively disclosable claims can be left out.
   A claim the credential does not carry is `claimNotHeld` with `details.claims`.
   *Measured (K23-0), confirmed:* naming one claim on a Data Integrity credential gives `wouldOverDisclose {
   undisclosed: ['memberOf'] }`.
5. **The request and answer.** `{ id, audience, nonce, claims (1 to 64 names), purpose? (1 to 256 characters,
   "never sent to the verifier"), ext? }`, answered `{ presentation, disclosed }`, `disclosed` being the claim
   **names** (`vti-specs-core/trust-tasks/vault/credentials/present/0.1.bundle.json`). The claim values are inside
   the presentation; `disclosed` does not carry them.
6. **Status for the reconcile.** `vault/credentials/query/0.1` answers descriptors with `status` one of `valid`,
   `expired`, `revoked`, `unknown`, and `lifecycle` `active`, `archived` or `deleted` (its bundle's
   `CredentialDescriptor`). Keyring already calls it (`modules/trust-tasks/module/vtiCardVault.ts:53`, `VAULT_QUERY`).
7. **What Keyring already keeps in the vault.** `vtiCardVault.ts` pushes each community card the phone holds
   (membership, role and vetter-grant cards, `CardKind` at `:93`) into the VTA's vault with
   `vault/credentials/receive/0.1`, filed under the persona's context and keyed by the credential's own `id`
   (`keepCardsInAgent`, `:201`). The phone receives them at the persona's DID (the module's header), and they carry
   a Data Integrity proof.
   *Corrected by K23-0:* their subject is the persona, so on vta 0.87.2 `present` refuses every one of them
   (`malformedRequest`, VTI-45, fact 3), whatever their proof suite. **Today no community card can be given.** Once
   VTI-45 is fixed upstream they are the credentials `present` can serve, all claims at once (fact 4); a card with a
   proof set from two keys (the header's VTI-44 (e)) is then still K23-0's case (t) to re-run.
8. **A memory item.** `vta/memory/put/0.3` takes `contextId`, `key`, `value` (UTF-8 text, at most 65,536 bytes),
   `expectedVersion`, an optional `purpose` and `ext` (§3.15). Keyring has no client for `put`, `get` or `delete`
   today: `memories.ts` sends only `vta/memory/list/0.3` (`MEMORY_LIST_TASK`, `memories.ts:37`) through its `task`
   port.
9. **What Keyring has for `present` today: nothing that calls it.** The rung records `vault/credentials/present` 0.1
   as served on vta 0.79.0, 0.84.0 and 0.87.0 (`tsp-reference/ref-25-agent-pairing/README.md:242`) and lists (r) and (s) under "Not
   measured yet" (`:375`). In the app the task appears only as an approval rule's coverage, `shareCredential`
   (`modules/trust-tasks/module/trustedApprovers.ts:42`), so a VTA whose consent policy holds `present` asks Keyring's
   approver. `vault/credentials/receive`, `query` and `get` are called by `vtiCardVault.ts` and by the rooms module
   (`modules/rooms/real/wire.ts:65-70`).
10. **What Keyring holds on the phone.** AnonCreds and W3C exchange records (`screens/CredentialDetails.tsx`), and
   OpenID credentials: SD-JWT-VC, mdoc and W3C (`modules/openid/types.tsx:142-146`,
   `modules/openid/screens/OpenIDCredentialDetails.tsx`). These are Credo records on the phone, not in the vault.
   Neither details screen has an action menu: a new row would sit in the footer above `RecordRemove`
   (`CredentialDetails.tsx:485`, `OpenIDCredentialDetails.tsx:214`). The only selective disclosure in the app is
   verifier-driven OpenID4VP (`modules/openid/resolverProof.tsx`); the owner picking fields is new.

## Common rules (every part)

Backlog 2's and backlog 3's common rules hold unchanged:

- start from the feature tip, or as a track built on the named open PR;
- merge, never rebase, and every merge commit carries a sign-off: `git merge -S --signoff`;
- intent record first;
- no generic failure line;
- a refusal spends the action, the words and the control both;
- a repair names its caller;
- formal reviews with a machine-read first line;
- one sign-off per squash;
- nothing reaches `main`.

Two more, from backlog 3, and one new:

- **Every French and Portuguese string stays PROPOSED**, and the release gate stays closed until native readers have
  read them (Alberto, 11-28).
- **Every P1 hook and view gates on the P1 developer switch** (Alberto, 11-28), `isAgentRoomsEnabled()`
  (`connected-agents/agentRoomsFlag.ts`), off by default and off whenever agent connect is off. Ruling 9 asks whether
  credentials get a switch of their own; until then they use this one.
- **The agent's `act` is never written by any part of 7.23.** No part calls `acl/grant`, `acl/update`,
  `acl/revoke` or `acl/swap-key`. A test in K23-f reads the module's code for it, with a control.

## Order, as tracks

- **First: K23-0, the measurements** (0.1(r), (s) and a new (t), Section A). Run by Keyring's lab lane on
  2026-11-28 (results in K23-0 below). Its result differed from facts 3 and 7, which stopped K23-a to K23-e until
  this brief was corrected; this revision is that correction, and it holds once Keyring's review lane re-clears it.
  What K23-0 left open is re-run when its blocker clears (K23-0, "Still to measure").
- **Track A, logic (Section A):**
  - K23-a (the VTA client) and K23-b (the envelope, pure) in parallel;
  - then K23-c (the give flow), after both;
  - then K23-d (the reconcile and telling the agent), after K23-c;
  - then K23-e (the hooks), after K23-c and K23-d;
  - K23-f (the release gate's conditions) last.
- **Track B, screens (Section B):**
  - U23-0, the words, first;
  - then U23-a (the entry points and the pickers, frames 41 to 43) and U23-c (what a memory holds, frames 46 and 47)
    in parallel;
  - then U23-b (the Give screen and the approval, frames 44 and 45), after U23-a.
  The views are built against the result types of "The seam" below, with fakes, before the hooks exist, as backlog
  3's T parts were.
- **Track C, the plugin (Section C):** C23-a after K23-b merges (it reads the envelope vectors); C23-b waits on
  ruling 5.

### What can be built now, and what stays blocked until ruling 1 is answered

Today no credential Keyring keeps can be given (facts 3 and 7, VTI-45). The logic and the views can still be built
against fakes whose credential has a **`did:key` subject the VTA holds**: that is the case K23-0's positive control
measured, and the one a fixed VTI-45 or ruling 1's option (b) leaves standing. Fakes answer as the lab did.

| Part | Now, against `did:key` fakes | Blocked until ruling 1 is answered (VTI-45 fixed upstream, or option (b)) |
|---|---|---|
| K23-a | all of it | none |
| K23-b | all of it, `format` the two `present` serves | the formats option (b) would add, if it is chosen |
| K23-c | all of it, the presenter behind a port (`present` today) | a Credo presenter, under (b) |
| K23-d | the reconcile of vault-held credentials | the status of a Credo-held credential, under (b) |
| K23-e | five hooks; `useGivableCredential` with the narrowed rule of ruling 1's interim | widening that rule (persona subjects after VTI-45, or Credo-held under (b)) |
| K23-f | all of it | none |
| U23-0 | all of it | none |
| U23-a | frames 42 and 43 (the pickers, "Add a credential" on the agent's details) | frame 41's row: which screen it sits on depends on the answer (community card screens, or Credential Details) |
| U23-b, U23-c | all of it | none |
| C23-a | all of it, after K23-b | none |
| Lab | none | the P1 lab sheet's credential rows and the exit demo: there is no givable credential to give |

Each part built now says in its PR which column it is in. Nothing merged now offers "Give to an agent" on a real
credential: with the narrowed rule no credential Keyring files is givable, so the rows are absent.

## Rulings only Alberto or Brendan can give

"The plan owner" is Brendan. Each part that meets one builds the interim named here and says so in its PR.

1. **Which credentials can be given (plan owner). This now needs an answer before P1 can give anything.** The plan
   says "a credential held by Keyring or its VTA vault", and frame 41 puts "Give to an agent" on the wallet's
   Credential Details. `present` can serve only vault-held SD-JWT-VC and Data Integrity credentials whose subject key
   the VTA holds (fact 3), and on vta 0.87.2, K23-0 measured, only when that subject is a `did:key`: a persona
   subject is refused `malformedRequest` (VTI-45). Every community card Keyring keeps in the vault has a persona
   subject (fact 7), so **today no community card can be given**, and option (a) below gives nothing until VTI-45
   is fixed. The two routes to a givable credential are: **VTI-45 fixed upstream** (then (a) holds as written), or
   **option (b)**. Option (c) does not help: a Credo-held credential's subject key is not the VTA's (`notFound`),
   and one issued to a persona DID meets VTI-45. Options:
   - (a) P1 offers "Give to an agent" only on a credential the vault holds and can present: once VTI-45 is fixed,
     the community cards `vtiCardVault.ts` keeps there. Elsewhere the row is absent. Those cards are drawn on the community card
     screens (`modules/trust-tasks/screens/CommunityCardDetails.tsx`, `CommunityPassDetails.tsx`, with their
     `CardKeptRow`), not on the wallet's Credential Details that frame 41 draws, so under (a) the row moves there and
     the canvas note on frame 41 ("where it sits on this screen is assumed") is answered by the UI/UX lane.
   - (b) Also a Credo-held credential, with Keyring presenting it itself (Credo's SD-JWT or W3C presentation, the
     agent's DID as audience). That leaves the plan's "Keyring calls `vault/credentials/present`", and Keyring then
     makes the consent record of D36 on its own.
   - (c) Also a Credo-held credential, first pushed into the vault with `vault/credentials/receive/0.1`. Its subject
     key is in Credo, not the VTA, so `present` would still answer `notFound` (fact 3): this works only for a
     credential issued to a persona DID.
   Interim (corrected by K23-0): (a), narrowed to what vta 0.87.2 presents: givable only when the vault holds the
   credential, its format is one `present` serves, and its subject is a `did:key`. Whether the VTA holds that key is
   not known on the phone, so it is not part of the rule: an unheld key is `present`'s `notFound`, which K23-c's
   mapping already spends. No credential
   Keyring files meets that today, so in the app the row is absent everywhere; the parts are built and tested
   against `did:key` fakes ("What can be built now" above), and frame 41's placement waits. We still recommend (a)
   for P1, because it is the plan's route, with VTI-45 asked upstream as the thing P1's exit waits on; (b) is the
   route if P1 cannot wait for it, with its own consent record (D36). The ruling is the plan owner's.
2. **A credential with no selective disclosure (plan owner, then the UI/UX lane).** Frame 44 draws each field with
   its own tick. For a Data Integrity card every claim is disclosed or none (fact 4), and "Issuer" is not a subject
   claim at all. Options: (a) draw every row ticked and fixed, with a line saying the whole credential is shared;
   (b) do not offer such a credential. Interim: (a), the line as PROPOSED English (U23-0). The rows are the claims
   the VTA would disclose; "Issuer" is shown above the rows as the credential's issuer, not as a field to pick.
3. **The plan's flow step (3) and its fallback (plan owner).** Fact 1 says `present` makes the consent record
   itself. Options: (a) the plan says so and drops "if a wire task exists" and the fallback, once K23-0 measures it;
   (b) leave the plan as it is. Interim: (a) is built (no separate consent call); the plan edit is Brendan's.
   K23-0 did not reach (r) (fact 1), so the plan edit waits until (r) is measured.
4. **A revoked or expired credential's item: deleted or marked (plan owner).** The plan says "deletes or marks the
   item ("Revoked: removed from memory")", and frame 46 lists revoked items in a memory. Options: (a) overwrite the
   item with a marker envelope carrying no presentation and no claims; (b) delete it with `vta/memory/delete/0.3`
   and keep the marker on the phone only. Interim: (a). Reason: frame 46 reads from the memory, and the agent,
   reading the same key, learns it is gone rather than finding nothing.
5. **How the agent is told a credential was revoked (the other side's maintainer).** §6 words a chat line "sent by
   Keyring and marked so" (frame 47). Options: (a) an ordinary `keyring/chat/1.0` message from the owner's chat
   identity, carrying the §6 text, drawn on the phone with the Keyring mark; (b) a new control type
   `keyring/agent/credential-removed/1.0 { contextId, key, credentialName }`, version-1 vectors extended, which the
   plugin turns into its own line. Interim: (a), since it needs no change on the agent's side. Under (b), fb-C3's
   control plumbing carries it and the vectors file gains the type.
6. **The agent can overwrite a credential item (plan owner).** The agent holds `memory-write` on the memory, so it
   can rewrite `credential/<id>` with any text, and the VTA cannot stop a writer by key prefix. The presentation's
   signatures would not verify after an edit, but the disclosed-claims-only form (over 64 KiB) has no signature.
   Options: (a) Keyring keeps a digest of what it wrote and the reconcile shows a changed item; (b) nothing shown.
   Interim: (a), with a PROPOSED line (U23-0). The gap is recorded in the findings file in K23-d's PR (step 0.2's
   rule) as a candidate ask: a key prefix only an administrator may write.
7. **Words the plan does not cover (UI/UX lane, Alberto).** Built as PROPOSED English: a credential that expired
   ("Credential. Expired: removed from memory"); the whole-credential line of ruling 2; the changed item of ruling 6;
   the refusals of K23-c's mapping that the plan does not word (too large even as claims, not presentable, the VTA
   unreachable, and `malformedRequest`, VTI-45's refusal, worded as "This credential can't be given yet"); an agent
   whose entry has expired, which cannot take a credential until Extend.
8. **The purpose's two homes (plan owner).** The owner's "What it's for" text goes to `present`'s `purpose` (kept in
   the VTA's consent record, never sent to the verifier, fact 5). Should it also be in the envelope, so the agent
   knows what it was given for? Interim: yes, as `givenFor`. Reason: the agent is the one asked to use it for that.
9. **A switch for credentials (Alberto).** Options: (a) the P1 switch `isAgentRoomsEnabled()`, as backlog 3's
   rule says; (b) a separate `isAgentCredentialsEnabled()`. Interim: (a).
10. **Starting before 7.12 (plan owner).** §7.0's table has 7.23 start after PR 12 (step 7.12, the P0 lab
    validation), which has not run. Options: (a) build the parts now against fakes and merge them behind the switch,
    as backlog 3 did for P1 rooms; (b) wait. Interim: (a); K23-0 runs on the lab whenever it is up.

## The flow, as built

1. **Entry.** "Give to an agent" on a credential the vault can present (ruling 1), or "Add a credential" on an
   agent's details. Both are absent with the switch off.
2. **Choose.** The agent, then the memory: one of the agent's `memoryContexts` (`connected-agents/types.ts:71`), by
   name. Never the persona context a room added to `act`, and never the agent's own placeholder context (prefix
   `keyring-agent-`, `memories.ts:27`). An agent with no memory is shown and cannot be picked (§6). An agent not
   `active` is not offered (ruling 7 words the expired case).
3. **What to share.** The rows are the credential's subject claims with their values, read from the vault
   (`vault/credentials/get/0.2`, as `vtiCardVault.ts:60` asks it). Claims the VTA always discloses are drawn ticked and
   fixed (ruling 2). "What it's for" is required (§6).
4. **Approve.** The approval sheet names the agent, the fields, the purpose, the memory and the date (§6), and
   "Share" takes the phone's face or fingerprint check (`askBiometric`, `screens/agents/AgentDetailsScreen.tsx:89`).
   Declined or failed: nothing is sent.
5. **Present.** An intent record first, then `vault/credentials/present/0.1` with `id`, `audience` the agent's DID
   (`AgentConnection.agentDid`, as the last reconcile read it by `deviceId`), a fresh `nonce` (16 bytes from the
   phone's secure generator, base64url), `claims` the ticked names and `purpose` the owner's text.
6. **Write.** The envelope (K23-b) with `vta/memory/put/0.3` under `credential/<id>` in the chosen memory, with no
   `expectedVersion` on the first write. `<id>` is the vault credential's `id`, percent-encoded so the key has no `/`
   after the prefix. Then the intent is completed and a local record kept (K23-c).
7. **Reconcile.** At app start and when the details open: the vault's status of each given credential; revoked or
   expired, the item is marked (ruling 4) and the agent told (ruling 5); a changed item is flagged (ruling 6).

## The seam (hooks Section A builds, views Section B draws)

Every hook answers empty, `false` or `'none'` with the switch off, and each test file has that case, with switch on
as the control.

| Hook | Part | What it answers |
|---|---|---|
| `useGivableCredential(credentialId)` | K23-e | `{ givable: boolean; reason?: 'notInVault' \| 'format' \| 'notPresentable' \| 'subject' }`. Draws or hides frame 41's row. `subject`: the subject is not a `did:key` (ruling 1's interim) |
| `useGiveTargets()` | K23-e | `{ agents: { id, name, memories: { id, name }[], pickable: boolean }[] }`: `active` agents; `pickable` false with no memory |
| `useGivableCredentials()` | K23-e | `{ id, name, issuer }[]` for frame 43: the credentials `useGivableCredential` would allow |
| `useCredentialFields(credentialId)` | K23-e | `{ fields: { claim, label, value, fixed: boolean }[]; issuer; validUntil? }` |
| `useGiveCredential()` | K23-e | `{ give(input): Promise<GiveOutcome> }`, `input = { credentialId, agentId, memoryId, claims, purpose }`. The biometric is the view's, before `give` |
| `useMemoryCredentials(memoryId)` | K23-e | `{ items: { credentialId, name, state: 'valid' \| 'revoked' \| 'expired' \| 'changed', validUntil? }[]; otherCount?: number }`, newest first (frame 46) |

```ts
export type GiveOutcome =
  | { result: 'given'; key: string; storedAs: 'presentation' | 'claimsOnly' }
  | { result: 'refused'; code: 'notPresentable' | 'formatUnsupported' | 'claimNotHeld' | 'wouldOverDisclose'
      | 'notFound' | 'malformedRequest' | 'tooLarge' | 'notActive' | 'notBound' | 'keyTaken' }
  | { result: 'unreachable' }          // offered again; the intent stays
  | { result: 'heldForApproval' }      // the VTA's consent flow held a call (consentPendingOf), as memories.ts does
```

---

# Section A: Keyring core logic (K23-0 to K23-f)

## Files these parts write

| Part | Creates | Writes (existing) |
|---|---|---|
| K23-0 | the rung's 0.1(r), (s), (t) cases and their recordings, under `tsp-reference/ref-25-agent-pairing/` | the rung's README (its results table) |
| K23-a | none | `modules/trust-tasks/module/VtaClient.ts` (task ids and four methods), its test |
| K23-b | `connected-agents/credentials/envelope.ts`, `connected-agents/vectors/credential-envelope.json`, a test | none |
| K23-c | `connected-agents/credentials/give.ts`, `credentials/givenStore.ts`, a test each | `connected-agents/services.ts` (the give port), its test |
| K23-d | `connected-agents/credentials/reconcile.ts` and its test | `connected-agents/services.ts` (one step in `reconcileOnce`), `chat/control.ts` (one sender), `chat/messageRows.ts` (the Keyring mark), their tests, `docs/VTI_UPSTREAM_FINDINGS.md` (ruling 6's entry) |
| K23-e | `connected-agents/credentials/hooks.ts` and its test | `connected-agents/ConnectedAgentsProvider.tsx` (exposes the ports) |
| K23-f | none | `connected-agents/__tests__/releaseGate.test.ts` (this part only) |

No part writes `screens/`, `components/`, `navigators/`, a locale file or a testID. Those are the UI lane's. No part
touches `revoke.ts`, `entryRead.ts`, `hcp/**`, `chat/envelope.ts` or the control vectors (ruling 5's interim needs
none of them: `keyring/chat/1.0` is already an envelope type, `envelope.ts:44`).

## Bases

| Part | Start after | Why |
|---|---|---|
| K23-0 | the lab up with vta 0.87.2 (§2.6) | it measures facts 1 to 4. Run 2026-11-28; what is left re-runs when its blocker clears |
| K23-a | K23-0 and this brief re-cleared at its corrected head | its tests' fakes answer as the lab did |
| K23-b | none | pure |
| K23-c | K23-a, K23-b | it calls both |
| K23-d | K23-c | it reads K23-c's local records |
| K23-e | K23-c, K23-d | it wraps both |
| K23-f | K23-e | it names their functions |

## Rules for every part

Checks: the module's jest (`TZ=GMT yarn jest src/modules/connected-agents`, from `packages/core`), the trust-tasks
module's jest for K23-a, the ratchet unchanged from the tip's baseline, prettier and eslint on changed files. Each test
file has a `// control:` case, and the PR records each source change that turned a named test red (the mutation).

## K23-0: measure first (0.1(r), (s) and a new (t))

On the lab, in the rung that holds step 0.1's cases (`tsp-reference/ref-25-agent-pairing/`), recorded in its README:

- **(r)** A `vault/credentials/present/0.1` call from Keyring's administrator session, with no consent call before
  it, succeeds, and the VTA's consent record for it exists afterwards (listed by the consent list task the VTA
  serves, if one serves the vault's records; otherwise recorded as "made, not listable").
- **(s)** Keyring's administrator entry holds `CredentialPresent`: read the entry (`acl/list` 0.4) and record whether
  it has an explicit `capabilities` list. Then present a held SD-JWT-VC put in the vault for the lab, naming one
  selectively disclosable claim: record `disclosed`, the compact form's size in bytes, and that the key-binding JWT's
  `aud` is the audience sent.
- **(t)** Present a community card `vtiCardVault.ts` filed in the vault (Data Integrity, subject a persona): with one
  claim named, `wouldOverDisclose` and its `undisclosed`; with every claim named, the presentation and its size. A
  revoked or expired credential gives `notPresentable`.
- *Acceptance:* each recorded with the command that produced it. A result that differs from facts 1 to 4 stops
  K23-a to K23-e until this brief is corrected.
- Control: the same present from an `application` entry (an agent's) is refused for the capability.

### K23-0: the results, as measured

Measured by Keyring's lab lane, reported 2026-11-28, on the lab VTA at vta 0.87.2, `bf35b6787`. The two VTA source
lines the lab cites were read at that commit for this revision (`credential_exchange.rs:1656`, `consent.rs:272`).
The commands and recordings go into the rung's README (`tsp-reference/ref-25-agent-pairing/`) with K23-0's PR.

| Case | Result | Against the brief |
|---|---|---|
| (r) | Not reached for a persona subject: the present was refused at the consent proof check ((t)). `consent/list` 1.1 lists a bridge's grants, not the vault's disclosure records, so "listable or not" stays open | fact 1 unmeasured |
| (s), the entry | The administrator entry is `capabilities { scope: 'ceiling' }`; `whoami` shows `credential-present` | fact 2 confirmed |
| (s), the SD-JWT-VC | Not run: `vault/credentials/receive` stages only `ldp_vc` or `mso_mdoc`; an SD-JWT-VC reaches the vault only through credential exchange from an issuer | fact 3 (corrected: how one gets there) |
| (t) | A persona-subject Data Integrity credential: `malformedRequest`, "consent dataSubject not a did:key" (`vta-vault/src/consent.rs:272`); `present` itself accepts the persona holder (`credential_exchange.rs:1656`). Keyring's **VTI-45** | facts 3 and 7 **differ**: corrected above |
| (t), positive control | The same administrator, claims and VC kind, with a `did:key` subject the VTA holds: present ok, disclosing `givenName` and `memberOf` | the narrowed fact 3 |
| (t), one claim | Naming one claim on a Data Integrity credential: `wouldOverDisclose { undisclosed: ['memberOf'] }` | fact 4 confirmed |
| Control | An `application` entry is refused `CredentialPresent` under `listed` and under `ceiling` | fact 2 confirmed |

**Still to measure**, each re-run when its blocker clears and recorded the same way:

- (r) on the `did:key` control or, after VTI-45, a community card: that the record exists, by a task that lists the
  vault's disclosure records if the VTA serves one; else "made, not listable".
- (s)'s SD-JWT-VC present, once an issuer has issued one into the lab vault by credential exchange: `disclosed`, the
  size, and the key-binding JWT's `aud`.
- (t) on a community card after VTI-45 is fixed, including a card with a two-key proof set (fact 7), and a revoked or
  expired credential's `notPresentable` (not reported on 11-28).

## K23-a: the VTA client

- `VTA_TASK` (`modules/trust-tasks/module/VtaClient.ts:155-242`) gains `memoryPut03`, `memoryGet02`, `memoryDelete03` and
  `credentialsPresent01`, each the full task URI, version-pinned (§3.15, "Task versions the memory work uses").
- Four methods: `memoryPut({ contextId, key, value, expectedVersion? })` answering `{ version }`;
  `memoryGet({ contextId, key })` answering `{ value, version } | undefined`; `memoryDelete({ contextId, key })`; and
  `presentCredential({ id, audience, nonce, claims, purpose })` answering `{ presentation, disclosed }`.
- A refusal keeps its VTA code (`vault/credentials/present:wouldOverDisclose`, `vta/memory/put:valueTooLarge`, ...)
  and its `details`, so K23-c maps it. No generic failure.
- **Decided here:** Keyring's own `put` names no `purpose`. Reason: the owner's administrator writes; purposes bind
  reads by the agent's entry (§3.3), and a write naming one would record a use that did not happen.
- Tests, each with its control: each method sends its exact task URI and payload; a VTA answering only
  `unsupportedVersion` is a refusal, never a step down to an older version (control: the pinned version accepted);
  `wouldOverDisclose` keeps `details.undisclosed` (control: `claimNotHeld` keeps `details.claims`). Mutation: send
  `vta/memory/put/0.2`, and "the pinned URI" goes red.

## K23-b: the envelope (pure)

`credentials/envelope.ts` builds, measures and reads the JSON text envelope of §3.15 step (4):

```ts
export type CredentialEnvelope = {
  type: 'keyring/credential-copy'
  version: 1
  credentialId: string        // the vault credential's id
  name: string                // the credential's display name at the give (inert text)
  format: 'sd-jwt-vc' | 'eddsa-jcs-2022'
  issuer: string              // the issuer DID
  presentation?: string | Record<string, unknown>  // absent in the claims-only form
  claims: Record<string, unknown>                   // the disclosed claims, name to value
  validUntil?: string         // the credential's, ISO 8601
  status?: Record<string, unknown>                  // its status reference, as the credential carries it
  audience: string            // the agent DID it was presented to
  givenAt: string             // ISO 8601
  givenFor: string            // ruling 8
  revoked?: { at: string; reason: 'revoked' | 'expired' }  // ruling 4's marker: then no presentation, claims {}
}
```

- `buildEnvelope(input)` returns `{ text, storedAs }`. The size rule: the UTF-8 byte length of `text`, as
  `vta/memory/put/0.3` measures it (`ValueMeasure::Utf8Text`), at most 65,536. Over it, the envelope is rebuilt
  without `presentation` (`storedAs: 'claimsOnly'`, §3.15 step (4)); still over it, `{ tooLarge: true }`.
- `claims` are read from the presentation Keyring got back (the SD-JWT's disclosures, or the Data Integrity
  presentation's `credentialSubject`), limited to the names in `disclosed`. **Decided here:** values come from the
  presentation, never from the phone's own copy. Reason: the envelope then says exactly what the agent was shown.
- `readEnvelope(text)` accepts only `type` and `version` above and answers the item's state for frame 46.
- `markRevoked(envelope, at, reason)` returns ruling 4's marker: the same `credentialId`, `name`, `audience` and
  `givenAt`, with `presentation` absent, `claims` `{}`, and `revoked` set.
- The vectors file `vectors/credential-envelope.json` holds one full envelope, one claims-only, one marker and the
  sizes at the cap, for the plugin's tests (C23-a), generated independently of `envelope.ts` as #1074 did for the
  control vectors.
- Tests: an envelope of exactly 65,536 bytes is kept whole (control: 65,537 drops `presentation`); a multi-byte
  claim value is measured in bytes, not characters (control: the same count in ASCII); the claims-only form holds
  only the names in `disclosed` (control: a claim in the presentation not in `disclosed` is absent); the marker holds
  no claim value (control: the live envelope does). Mutation: measure `text.length`, and "a multi-byte value" goes
  red.

## K23-c: the give flow

`credentials/give.ts`, `giveCredential(ports, input): Promise<GiveOutcome>`:

1. **Checks before anything is sent.** The record is `active` (else `notActive`); `memoryId` is in its
   `memoryContexts`, not in its `pendingContexts` (a chosen memory the entry does not hold yet, `types.ts:76`) and
   not a `keyring-agent-` context (else `notBound`). Reason for the second: §3.15 writes only "into a memory already
   on the entry".
2. **Intent first.** An intent keyed `credential-give|<agentId>|<memoryId>|<credentialId>`, written to the keyed
   records before the present, holding the input. It is completed after the put answers.
3. **`act` read before.** The agent's entry is read by `deviceId` (`entryRead.ts`'s reader, called, not changed) and
   its `act` kept.
4. **Present**, with K23-a, as "The flow" step 5.
5. **Build** with K23-b; `tooLarge` is the refusal `tooLarge`, and nothing is written.
6. **Put** with K23-a. The key is read first (`memoryGet`). Absent: written with no `expectedVersion`. Present and
   Keyring's own (its digest is the local record's, or it is a marker for the same `credentialId`): overwritten with
   its `expectedVersion`, a re-give. Present and anything else: `refused`, code `keyTaken`, and the item is left.
   Reason: the agent can write that key too (ruling 6), and Keyring never overwrites what it did not write.
7. **`act` read after.** The entry is read again and its `act` compared with step 3's. A difference is not repaired
   here: it is logged and left to the existing drift reconcile (§3.15 item 5), which names its caller.
8. **The local record** (`credentials/givenStore.ts`, keyed records under `keyring/credential-given`): `{ agentId,
   memoryId, key, credentialId, name, givenAt, validUntil?, digest }`, `digest` being the SHA-256 of the value
   written. It is what frame 46 and the reconcile read; it holds no claim value.

**The mapping:**

| VTA or local answer | `GiveOutcome` | The intent |
|---|---|---|
| put answered | `given` | completed |
| `present:notPresentable`, `formatUnsupported`, `claimNotHeld`, `wouldOverDisclose`, `notFound`, `malformedRequest` | `refused` with that code | dropped (a refusal spends the action) |
| `put:valueTooLarge` (should not happen after K23-b's rule) | `refused`, `tooLarge` | dropped |
| the VTA unreachable, a timeout | `unreachable` | kept, offered again |
| a consent hold (`consentPendingOf`, as `services.ts` uses it) | `heldForApproval` | kept |

- **Decided here:** a present that succeeded and a put that then failed unreachable leave the intent with the
  presentation **not kept**; the retry presents again with a new nonce. Reason: Keyring keeps no copy of a
  presentation it did not deliver, and a presentation is cheap to make again.
- **The fake `present`** keys its answer on the credential's subject, as the lab measured (K23-0's (t)):
  `malformedRequest`, "consent dataSubject not a did:key", for a subject that is not a `did:key`, and `ok` for a
  `did:key` subject, the control. No fake answers `ok` whatever the subject, so no test gives a persona-subject
  credential through a fake that says yes.
- Tests, each with its control: a persona-subject credential is `refused`, `malformedRequest`, and nothing is put
  (control: a `did:key` subject is `given`); the envelope written holds only the ticked claims (control: one more
  ticked, one more present); `act` read before and after is equal and no `acl/*` task is sent (control: a fake
  whose second read differs logs the drift and still answers `given`); a memory outside `memoryContexts` sends
  nothing (control: one inside sends the present); each mapping row; a declined biometric is the view's and sends
  nothing (U23-b's test); an unreachable put keeps the intent and the retry uses a new nonce (control: a `given`
  completes it). Mutation: pass `record.contexts` in place of `memoryContexts`, and "a persona context is never
  offered" goes red.

## K23-d: the reconcile and telling the agent

`credentials/reconcile.ts`, `reconcileGivenCredentials(ports)`, called as one more `step` in `reconcileOnce`
(`services.ts:213`), after `readAgentEntries` and only with the switch on, and from the details' opening through the
same reconcile (one at a time, as `reconciling` already does).

- For each local record: the vault's descriptor by `vault/credentials/query/0.1`. `revoked`, or `expired` (or
  `validUntil` passed by the phone's clock), or `lifecycle` not `active`: write ruling 4's marker with `put`, the
  item's current `expectedVersion`; then tell the agent (ruling 5's interim: one chat message with §6's text, intent
  first, keyed `credential-removed|<agentId>|<key>`, resent by the chat's `resendPending`); then mark the local
  record. `unknown` changes nothing.
- The item's digest is checked with `memoryGet`. A different value, not Keyring's marker, is `changed` (ruling 6);
  nothing is overwritten. A credential that is revoked or expired is marked even when its item was changed: removing
  the content wins over keeping the agent's edit.
- The chat message goes through one new exported sender in `chat/control.ts`, `sendCredentialRemoved(agentId,
  text)`, over the existing intent path (`sendWithIntent`, `control.ts:549`, resent by `resendPending`, `:630`) as a `keyring/chat/1.0` envelope, and
  the row it leaves is marked as Keyring's in `chat/messageRows.ts`, which U23-c draws.
- It is **not atomic** (§3.15): each step is re-runnable, and a marker already written is not written again.
- An agent `revoked` or `expired` still gets its items marked (the memory outlives the entry); no chat message is
  sent to a revoked agent.
- The findings-file entry of ruling 6 is in this PR.
- Tests, each with its control: a revoked credential's item becomes the marker and one chat message is sent (control:
  `valid` writes nothing and sends nothing); a second reconcile sends no second message (control: a crash after the
  marker and before the message sends it once on the next run); a changed item is `changed` and not overwritten
  (control: the same value is `valid`); a revoked agent's items are marked and no message is sent (control: an active
  agent is told). Mutation: drop the intent, and "a crash between marker and message" goes red.

## K23-e: the hooks

`credentials/hooks.ts`: the six hooks of "The seam", over the ports `ConnectedAgentsProvider` exposes. Each gates on
`isAgentRoomsEnabled()` (ruling 9).

- `useGivableCredential` answers from the vault state `vtiCardVault.ts` already caches (`cardVaultStateOf`, `:119`),
  never a network call while the screen draws, with ruling 1's narrowed rule: a subject that is not a `did:key` is
  `{ givable: false, reason: 'subject' }`. The subject is the held credential's `subjectDid`, which the phone already
  keeps. Whether the VTA holds that key is not known locally and is not checked here: a `did:key` the VTA does not
  hold is answered `notFound` by `present`, which K23-c's mapping spends as a refusal. The rule is one named
  function, so a fixed VTI-45 or ruling 1's answer widens it in one place.
- `useMemoryCredentials` reads the local records and, once, the items, when the sheet opens (never on a timer, as the
  counts in §3.15 are).
- Tests: each hook's switch-off case answers empty (control: switch on); `useGiveTargets` leaves out an agent not
  `active` and marks one with no memory not pickable (control: one with a memory is pickable);
  `useGivableCredential` is `false` for a credential not in the vault, and `false` with `subject` for a vault
  credential with a persona subject (control: a vault credential with a `did:key` subject is `true`).

## K23-f: the release gate's conditions

`releaseGate.test.ts` gains two conditions, as fb-P1h did:

1. No file under `connected-agents/credentials/` sends an `acl/` task (read from live code, as #1083 made the gate
   read it). Control: a fixture file that does is caught.
2. No credential string in the three locale files says "encrypted", "private" or "no trace" (§3.15, §6 copy rules).
   Control: a fixture string that does is caught.

---

# Section B: the screens (U23-0 to U23-c)

The canvas is the design and the kit's 24 to 26 the words (D41). Frames: `41-credential-give.png`,
`42-credential-pick-agent.png`, `43-agent-add-credential.png`, `44-give-credential.png`, `45-share-credential.png`,
`46-memory-credentials.png`, `47-revoked-credential-chat.png`. Frames 48 and 49 are D47's P2 design and are not built.

## Files each part writes

| Part | Creates | Writes (existing) |
|---|---|---|
| U23-0 | none | the `ConnectedAgents` namespace of `localization/{en,fr,pt-br}/*.json`, `connected-agents/proposedCopy.ts` (ruling 7's words), `packages/core/testids.json` (regenerated with `yarn testids`) |
| U23-a | `connected-agents/screens/GiveCredentialPickView.tsx`, `AddCredentialView.tsx`, their tests | the card details screen ruling 1 names (one footer row), `connected-agents/screens/AgentDetailsView.tsx` (one row after "Change memories"), `screens/agents/AgentDetailsScreen.tsx` (wiring), `navigators/MyAgentStack.tsx` (two routes) |
| U23-b | `connected-agents/screens/GiveCredentialView.tsx`, `ShareCredentialSheet.tsx`, their tests | none |
| U23-c | `connected-agents/screens/MemoryCredentialsView.tsx` and its test | `connected-agents/screens/AgentChatView.tsx` (the Keyring-marked row) |

## U23-0: the words

The keys for §6's "Give a credential" copy and Alberto's five additions of 2026-11-25, in English, and in French and
Portuguese as PROPOSED, plus ruling 7's PROPOSED English. Names follow §6's pattern: `GiveToAnAgent`,
`GiveCredentialTitle`, `GiveCredentialBody`, `ShareTheseTitle`, `ShareTheseBody`, `SeesOnlyTheseFields`, `Share`,
`NotNow`, `CredentialValidUntil`, `CredentialRevokedRemoved`, `GivePickTitle`, `KeepItIn`, `CanUseOnlyMemories`,
`AgentHasNoMemory`, `AddACredential`, `PickCredentialFor`, `NoCredentialsToGive`, `WhatItsFor`, `WhatItsForHint`,
`MemoryCredentials`, `OtherThingsItRemembers`, `NoCredentialsInMemory`, `CredentialRevokedChat`; and the PROPOSED
`CredentialExpiredRemoved`, `WholeCredentialShared`, `CredentialChanged`, `CredentialTooLarge`,
`CredentialNotPresentable`, `CredentialCannotBeGivenYet`. The existing tests in
`connected-agents/__tests__/components.test.tsx` already hold the rule: the three files carry the same keys, and every `ConnectedAgents.*` string is either quoted in §6 or listed in
`PROPOSED_COPY` (`proposedCopy.ts`). So ruling 7's words go in `PROPOSED_COPY` with the ruling beside them. Tests: a
key missing from one language fails (control: present in all three); no string has a forbidden word (K23-f's second
condition).

## U23-a: the entry points and the pickers (frames 41 to 43)

- Frame 41: "Give to an agent" on the credential's details, only where `useGivableCredential` says `givable` (ruling
  1). Frame 43: "Add a credential" on the agent's details, opening the list of `useGivableCredentials`; with none, "You
  have no credentials to give."
- Frame 42: the agent, then "Keep it in" with the chosen agent's memories, and the helper; an agent with no memory is
  drawn and not pickable, with its line.
- Tests: the row is absent with `givable` false (control: present with true); an agent with no memory cannot be
  picked (control: one with a memory can); the switch off draws neither row (control: on).

## U23-b: what to share, and the approval (frames 44 and 45)

- Frame 44: the field rows from `useCredentialFields`, a `fixed` row ticked and not pressable, with the
  whole-credential line when every row is fixed (ruling 2); "What it's for", required; "Continue" off until it is
  filled and at least one claim is ticked.
- Frame 45: "Share these with "<agent>"?" with the one body of §6 (fields, purpose, memory, date) and "<agent> sees
  only these fields, as a copy."; "Share" calls `askBiometric` and then `give`; "Not now" closes and sends nothing.
- Each `GiveOutcome` has its own line (no generic failure); `unreachable` offers "Try again".
- Tests: "Continue" stays off with the purpose empty (control: filled); a declined or failed check never calls `give`
  (control: confirmed calls it once, with the ticked claims and the purpose); a fixed row cannot be unticked (control:
  a selectable row can).

## U23-c: what a memory holds, and the chat line (frames 46 and 47)

- Frame 46: from "What <name> remembers", the memory's title, "Credentials" with each item's line by state, newest
  first, and "Other things it remembers: <n>", a count only. A `changed` item has ruling 6's line.
- Frame 47: the agent chat draws ruling 5's message with the Keyring mark, not as the owner's bubble.
- Tests: a revoked item reads "Credential. Revoked: removed from memory" (control: a valid one reads its date); no
  item value is ever drawn (control: the fixture's claim values are absent from the tree).

---

# Section C: the plugin (C23-a, C23-b)

In `vta-agent-memory`'s `integration/agent-connect`, as backlog 3's track C.

- **C23-a: reading a credential item.** The plugin's guidance (§3.12) says `credential/` keys are given by the owner
  through Keyring: read them, use them only for what `givenFor` says, never write or delete them, and treat a marker
  (`revoked` set) as gone. A test reads the three envelopes of `vectors/credential-envelope.json`. This is behaviour,
  not enforcement (ruling 6).
- **C23-b: the removal notice.** Under ruling 5's interim nothing is needed: the notice is an owner chat message.
  Under (b), the plugin handles `keyring/agent/credential-removed/1.0`. Held on ruling 5.

---

## How 7.23's acceptance is met

| Acceptance (§7.23) | Where |
|---|---|
| The agent's `act` is unchanged before and after (read back) | K23-c steps 3 and 7 and its test; K23-f condition 1; lab (the P1 lab sheet) |
| Only the consented fields appear in the envelope | K23-b and K23-c tests; lab, reading the item back |
| A presentation over 64 KiB stores the disclosed claims only | K23-b's size tests |
| A revoked credential's item is deleted or marked and the agent is told in chat | K23-d (ruling 4's marker, ruling 5's message) |
| The agent cannot read a memory outside its set | the VTA's own check (§3.15); the lab case on the P1 lab sheet; K23-c never writes outside `memoryContexts` |
| The copy never says encrypted | K23-f condition 2 |
| The screens match canvas frames 41 to 47 and kit 24 to 26's words | U23-a to U23-c, walked on an emulator as step 10a does |
| Exit: the owner can give an agent a credential and it can use it (demo `agent-connect-p1-credential`) | the P1 lab sheet's credential rows, after every part merges |

## Noticed while reading (not part of 7.23's work)

- **"VTI-Q47" may name two things.** The agent-connect plan uses it for the typed credential value (§10 item 25,
  `docs/VTI_UPSTREAM_FINDINGS.md`, `docs/plans/agent-connect-plan/vti-asks.md` AC-34), and `docs/plans/peer-message-notifications-plan.md:21,50`
  cites a VTI-Q47 from "the VTI findings source (v2.13)" for a reading of `consent_request.rs`. Whether that is
  another register's number or a clash was not checked; the plans' owners should say which.
- **"VTI-45" names two things, from two registers.** This brief uses it as Keyring's register records K23-0's
  finding (a persona subject refused by the vault's consent proof check): it first appears in
  `docs/VTI_UPSTREAM_FINDINGS.md` at b788ecb34 (2026-11-28). `docs/plans/openvtc-rooms-plan.md:127` and
  `docs/plans/openvtc-rooms-plan/2026-10-13-bam.md:49` cite a VTI-45 for `room-host` verifying a request's proof
  over the document as received; that citation comes from a plan companion dated 2026-10-13, before Keyring's
  register had a VTI-45, so it is another register's number, not a clash in Keyring's (checked by the review lane's
  review 6101770731 on PR #1175, 2026-11-29). The brief's use is Keyring's.
- **The plan's flow step (3)** is ruling 3: if K23-0 confirms fact 1, §3.15's step (3), §7.23's fallback and step
  0.1(r)'s "if (r) shows no wire task" read differently. Those are plan edits for Brendan, not made here.

## Done means

Every part merged into `feat/agent-connect` behind the switch, with its tests and controls green; K23-0's results in
the rung's README, with its "Still to measure" cases run; ruling 1 answered and its route open (VTI-45 fixed
upstream, or option (b) built), the parts it blocks done; the other rulings answered or their interims named in each
PR; and the credential rows of the P1 lab sheet (`docs/status/agent-connect-p1-lab-sheet.md`) run on the lab.
