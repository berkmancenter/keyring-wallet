# Witnessed admission — joining a community on witnessed relationships: the Keyring side

**Status:** Proposed. No product code is written. The plaintext path waits on VTI
steps 1 and 2 ([VTI #2869](https://github.com/OpenVTC/verifiable-trust-infrastructure/pull/2869));
the hidden-vetting variant waits on Q1 and Q2 (§10). A Phase 0 spike in the VTI
repository proved the hidden-vetting variant's central claim (§9).
**Scope:** what Keyring (the wallet and its witness server) builds so a community can
admit an applicant on relationships a trusted witness saw them form, on either of two
coexisting paths. The community's side of the plaintext path is VTI's.
**Companions:** [`witnessed-admission-plan/`](./witnessed-admission-plan/) — review index in §11.
**Related:** the community's side, in VTI #2869: the design note
`docs/05-design-notes/witnessed-admission.md` and its implementation plan
`docs/05-design-notes/witnessed-admission-plan.md` (cited below as "the VTI design
note" and "the VTI plan").

## Overview
<!-- plan-part: human -->

> **Human part: for people deciding and reviewing.** What this is, what a person
> sees, how we'll know it works, and what is needed from whom. It adds nothing: the
> numbered precision part below is authoritative, and if the two disagree, the
> precision part wins and this part is the bug.

A community can let people in automatically when they have met members of the
community, or other attendees of its event, in person, with a trusted witness there
to see it. Keyring already runs that witnessed exchange. What it cannot do yet is
use the exchange when the person asks to join (§1).

There are two ways to do it, and both are planned, because they suit different
communities (§3.1):

- **The plaintext path.** At the join, the person shows the community the
  relationship credential, the witness's credential for it, and the record of the
  witnessed session. It is the shorter route. The community learns who the person
  met, so it fits communities where that is not sensitive, such as a public event.
  VTI #2869 designs the community's side; this plan covers what Keyring adds: a
  picker that answers a credential requirement in the join flow, attaching the
  witnessed credentials and their evidence, and keeping one identifier across the
  witnessing and the join (§4.6–§4.8, steps A1–A4 in §7).
- **The hidden-vetting variant.** The person instead proves "*k* people a witness I
  trust saw me meet vouched for me" without saying who they are. It reuses the
  hidden vetting the wallet already drives, with the witness as helper, and needs
  more work on both sides (§2, §4.1–§4.5, Phases 0–8 in §7).

```mermaid
flowchart LR
  X[Witnessed exchange<br/>already shipped] --> P{Community's criterion}
  P -->|plaintext path<br/>VTI #2869| A[Wallet presents VRC + VWC<br/>+ outcome evidence]
  P -->|hidden-vetting variant| B[Wallet proves k witnessed<br/>attestations, attesters hidden]
  A --> J[Admitted automatically]
  B --> J
```

**What is needed from whom.** The plaintext path needs VTI steps 1 and 2 (evidence
on the join paths, binding to a presented relationship credential) and VTI decision
D1 (§5). The hidden-vetting variant needs the VTI maintainers to accept a criterion
that carries a witness's keys (Q1) and a green hidden-vetting baseline (Q2). Alberto
reviews the Keyring side before merge (Q8). How Keyring keeps one identifier without
giving up pairwise identifiers by default is open (Q9).

**How we will know it works.** For the plaintext path, a wallet joins a local
community with a listed witness on one witnessed relationship, and the community's
record shows the evidence was checked and not stored. For the hidden-vetting
variant, a two-phone run admits an applicant on two attesters, and the community's
record shows only tags (§7).

---

<!-- plan-part: precision -->

> **Precision part: for implementers and agents.** Complete, exact and normative:
> implement from this part. Sections are numbered, and a bare `§n` means this
> plan's section n.

## 1. Today, and what changes

References to Keyring code are to `packages/` at keyring-wallet `main` `0725fa612`.

### 1.1 What exists

| Piece | Where | State |
|---|---|---|
| Witnessed VRC exchange: session, BLE locality leg, VWC, witness-share | `packages/core/src/modules/trust-tasks/{ceremony,witnessCeremony}.ts`; `packages/witness-server` | Shipped. Failure is soft: "continuing unwitnessed" (`ceremony.ts:1484`) |
| BLE locality, hardware attestation evidence | [`locality-plan.md`](./locality-plan.md); [`docs/HARDWARE_ATTESTATION_FLOW.md`](../HARDWARE_ATTESTATION_FLOW.md) | Shipped; the iOS leg's remaining limits are in this plan's §10 |
| The join flow | `packages/core/src/modules/trust-tasks/screens/joinWays.ts`, `module/{vtiJoin,vtiAgent,joinManifest,joinSubmission}.ts` | Submits only an invitation as a join credential (`vtiJoin.ts:149`); a way that asks for a credential is marked `credentialNotYet` (`joinWays.ts:85-89`) and never suggested (`:194-198`) |
| Hidden vetting, applicant and vetter sides, as VTA `vta/pcs/*` tasks driven by the wallet | `packages/core/src/modules/trust-tasks/module/{hiddenVettingAdapter,hiddenVetterAdapter,hiddenVetterRounds,hiddenVetting}.ts`; [`keyring-on-the-vta-farm/community_vetting_subtask.md`](./keyring-on-the-vta-farm/community_vetting_subtask.md) | Implemented, unit-tested, with a device e2e leg (`e2e/gate/legs/hv.sh`). No recorded green run on current `main`; aimed at a Farm community, not the local lab |
| The community's side of both paths | VTI | Plaintext path: not built, designed in VTI #2869. Hidden vetting: the community is both helper and token issuer, with keys derived from its own signer (§5) |

### 1.2 What changes

**Plaintext path (VTI #2869, its step 5).** The wallet answers a credential criterion
in the join flow, presents the witnessed VRC and its VWC with the session's outcome
evidence, and joins under the DID that issued the VRC and opened the witness session
(§4.6–§4.8).

**Hidden-vetting variant.**

1. The witness issues the root credentials and the tokens, under the community's
   published parameters, instead of the community.
2. The person the applicant met is the attester: they spend a token the witness gave
   them, bound to the applicant, in an attestation for the applicant.
3. The community verifies against the **witness's** helper and token keys, published on
   the criterion.
4. BLE and hardware/biometric evidence are checked by the witness and recorded only as
   token labels (`/ble`, `/hw`); the community never sees certificates, locations or
   exact times.

---

## 2. Roles and protocol (hidden-vetting variant)

| Role | Who | What they do |
|---|---|---|
| Helper and token issuer | The witness | Holds one PCS issuer per community it serves. Issues a root credential to an attester once per device and epoch, and blind-signs tokens only at the end of a witnessed exchange that passed its checks |
| Attester | The person the applicant met (B) | Enrols with the witness, receives a token, and spends it in an attestation for the applicant |
| Applicant | A | Opens an application for the community **before** the exchange, obtains a token bound to their identity in the live session, hands it to B, receives and checks B's attestation, and later proves *k* of them to the community |
| Verifier | The community's VTC | Verifies against the witness's published keys; spends token serials; counts distinct attesters; applies the criterion |

The community string is the community's DID, and the witness's issuer is derived under
`"<community DID>#vetting-pcs"` and `"<community DID>#vetting-token"`
(`vti-vetting-pcs/src/scheme.rs`), so **the community must be chosen before the
exchange**. The applicant's proof audience is the same string.

### 2.1 Flow

0. **Setup.** The witness publishes `{helper key, token key, live root labels, live
   token labels}` per community. The community lists the witness's keys on a criterion
   (§5) and, separately, may list the witness among its trusted witnesses.
1. **Enrolment, once per device per epoch.** B's VTA sends a root request to the
   witness. The witness checks the hardware attestation and biometric flag, enforces
   one root per hardware key per label, and returns a root credential
   `vetter/<epoch>[/hw]`.
2. **Witnessed exchange.** As today: pairwise DIDs, BLE leg, hardware signatures. A also
   sends, inside the live session, a blinded commitment to their identity (§4.3). On
   terminal success, and only then, the witness blind-signs a token labelled
   `token/<day>[/ble][/hw]` for that commitment.
3. **Hand-off and attestation.** A unblinds the token and passes it to B over the
   pairwise channel (a new pairwise Trust Task, not BLE: the wallet has no phone-to-phone
   BLE data channel). B's VTA attests for A, spending the token, in the same session.
   A's VTA verifies B's attestation on receipt.
4. **Admission.** A's VTA proves "*n* attestations from *n* distinct attesters" and the
   wallet submits it in `extensions.witnessedRelationships` of the join request,
   beside where `hiddenVetting` sits. The community verifies, spends the serials in its
   ledger (namespaced per witness), counts distinct tags and emits ordinary vetting
   facts, so the Rego policy is unchanged.

### 2.2 What each party learns

| Party | Learns |
|---|---|
| The witness | Relationship DIDs, session times, locality observations, the attester's device (`id_B`) and the blinded commitments. It never sees token serials, the applicant's identity, or the final re-randomised signature |
| The community | Which witness; the epoch and day labels; the BLE/hardware flags; *k*; the applicant's identity (from the join); fresh per-applicant tags. Not who the attesters are, nor which session |
| The attester | The applicant's relationship DID, and the token they hold |
| A colluding witness and community | Only counts, label values and timing. There is no cryptographic link between the issuance record and the later serial, nonce and identity |

---

## 3. Why this shape — the two paths, and the rejected options

### 3.1 Presenting the witnessed VRC and VWC to the community: the plaintext path

The two paths coexist; they meet different criteria, and a community chooses by
whether it can accept learning who vouched for the applicant.

- **The plaintext path** is the shorter route. The community checks the VWC against
  its trusted witnesses, pairs it with the session's outcome evidence, and binds it
  to the VRC presented with the join. It discloses the counterparty to the community
  and requires one DID across the VRC's issuer, the witness session and the join.
  It fits communities where the relationship is not sensitive, such as a public event.
- **The hidden-vetting variant** (§2, §4.1–§4.5) is the privacy-preserving one. The
  community learns that *k* distinct attesters a trusted witness saw vouched for the
  applicant, and not who they are. It costs more: a witness-side issuer, applicant-bound
  tokens and a VTC change (§5).

Why a witnessed VRC cannot admit today, and the community's side of the fix, are
designed in VTI #2869 and not repeated here:

- the four gaps on the join paths: `witnessed-admission.md` §4;
- phase 1, one witnessed VRC admits (outcome evidence on the join paths, binding to a
  VRC presented with the join, one DID, the criterion): `witnessed-admission.md` §5;
- k of n distinct witnessed VRCs: `witnessed-admission.md` §6;
- the threats a community accepts on this path: `witnessed-admission.md` §8;
- the steps, decisions D1–D4 and their order: the VTI plan, `witnessed-admission-plan.md`
  in `docs/05-design-notes/` of the VTI repository.

Keyring's part of the plaintext path is in §4.6–§4.8 and steps A1–A4 (§7).

---

### 3.2 The witness as a PCS "vetter"

A PCS tag is deterministic per (attester key, applicant): `T = Tag(usk, H0(id))`
(`predicate-credential-system`, `types.rs:293-305`). "Distinct attesters" therefore means
distinct keys. With the witness as attester, every exchange it witnessed for the same
applicant produces the same tag and is rejected as a duplicate: *k* would count
witnesses, not people. A sub-key per counterparty makes it count, but then the witness
must see the applicant's identity, so a colluding witness and community link the
persona to the relationships.

### 3.3 A witness-enforced "the attestation was made live" receipt

Rejected: the token must exist before the attestation (it is bound into the attestation
context, `vetter.rs:410-422`, `meta.rs:34-36`), and every receipt variant is either
unverifiable (a hash the witness cannot check), linkable (anything over the serial or
metadata) or redundant (a blind receipt proves no more than the token). The attester
also chooses the attestation's validity dates (`verifier.rs:224`), so neither party can
bound when it was made. A hard gate before the session closes adds round trips through
the mediator to B's VTA mid-BLE-session and wastes the exchange if that VTA is slow.
Binding the token to the applicant (§4.3) removes the attacks a receipt was meant to stop.

### 3.4 Zero knowledge over the existing credentials

VTI contains no prover over Ed25519/JCS credentials (the only zero knowledge in VTI is
PCS: sigma protocols over Pointcheval–Sanders signatures on BLS12-381, no circuit). The
measured routes are not phone-feasible: a zkVM proof of one Ed25519 verify took 259–808 s
and about 9 GiB (RISC Zero) and ran out of memory at 20 GB (SP1); Longfellow's circuits
target ECDSA P-256. The measurements are in `zk-ed25519-bench` and `longfellow-bench`.
BBS+ (`bbs-2023`) has no pseudonyms or holder binding in VTI, so distinct counterparties
cannot be counted without linkable disclosures.

### 3.5 Other options ruled out

- **Deferred attestation.** An attestation days after the meeting is not a live record
  of it. Attestation happens in the exchange's session; a missed window means meeting
  again.
- **The witness holds the community's issuer secret, or the community runs an event.**
  The first breaks key custody; the second (`token/event/<id>`) makes the community the
  issuer, which defeats the witness's blindness.

---

## 4. Design

§4.1–§4.5 design the hidden-vetting variant; §4.6–§4.8 are Keyring's part of the
plaintext path.

### 4.1 Counting and thresholds

- A requirement names one or more acceptable witnesses, a count (1–3 in practice), and
  optional `proximity` and `deviceAuth` flags. A criterion holds one or more
  requirements, met **all-of** or **k-of-n**.
- Distinctness is by attester tag within one witness's proof. Across witnesses it relies
  on each attester deriving one PCS key per community; a person enrolled with two
  witnesses with different keys counts twice. This is accepted (§8).
- Flags are carried in labels. Token labels are opaque strings, so
  `token/<day>/ble` and `token/<day>/ble/hw` need no library change; root-class flags
  ride the period (`vetter/2026-11/hw`). The verifier only checks that a label is live,
  so "at least *k* of these must be hardware" is a **count over the statements' token
  labels** in a wrapper, not an allow-list (an allow-list rejects the whole proof if one
  label is missing).

### 4.2 Coarse time

Three moments exist: the exchange (fine-grained, seconds, kept by the witness), the
attestation (B's VTA), and the presentation (the join). The community sees only the
epoch label (about 30 days), the day label on the token, and the join time it observes
itself. Token validity bounds when tokens are *issued*, not when attestations are made;
that is acceptable once tokens are bound to the applicant (§4.3). A finer timestamp would
shrink the anonymity set and help a colluding witness and community match a join to a
session log, so none is offered.

### 4.3 Binding the token to the applicant

A picks a random `r` and sets the token's serial `s = H("tok-bind", community, id_A, r)`
reduced to the field. A sends the witness a commitment `C = g^ρ · Y1^s` and an opening
proof; the witness blind-signs it through the unchanged issuer; A unblinds and
re-randomises. The community recomputes `s` from the applicant's identity and `r` and
rejects a mismatch (`token-binding-mismatch`). The commitment is perfectly hiding, so the
witness learns neither `s`, `r` nor `id_A`.

This closes a counterparty spending a token for a stranger. It does not stop the
applicant binding tokens to a sybil identity (the witness cannot know which identity is
real), and it moves issuance accounting from per attester to per (applicant, session).
The spike showed it works **in the wrapper crate, with no change to PCS** (BAM-04 Part D).

### 4.4 Proximity and device checks

The witness observes proximity over BLE and checks hardware attestation and the biometric
flag exactly as it does for the witnessed VRC (`WitnessTaskSessions.ts` `handleSubmit`:
party-holder check, locality `observation`/`confirmed`, `requiredExt`). It issues a
flagged token only after the corresponding check passes. The certificate chain never
leaves the witness. **Decision:** the witness's in-code proximity standards are trusted;
no distance bounding is attempted, and a relay attacker who passes them passes this
design too.

### 4.5 What the community can and cannot audit

The community cannot see whether an exchange occurred. It trusts the witness, which is
the authority decision VTI separates from verification ("verification is not authority",
VTI considerations, VTI-CMP-030). A community that needs to see the counterparty and
the witnessed session uses the plaintext path instead (§3.1); the two coexist.

### 4.6 Plaintext path: answering a credential criterion in the join flow

Today the join flow cannot present a held credential: `vtiJoin.ts` submits only an
invitation (`:149`), and `joinWays.ts` marks a way that asks for a credential as
`credentialNotYet` (`:85-89`) and leaves it out of the suggested ways (`:194-198`).

- **A credential picker.** For a way whose `requires.credentials` names types
  (`joinWays.ts:149-150`; the types come from the criterion's DCQL query,
  `joinManifest.ts:254-260`), the wallet lists the held credentials that match and lets
  the person choose. A way with at least one match is usable and can be suggested; the
  `credentialNotYet` flag remains for a way nothing held matches.
- **A witnessed-relationship entry.** For a criterion that asks for a
  `witnessed/1` statement (`witnessed-admission.md` §5.4, VTI #2869), each choice is one
  witnessed relationship: the VWC, the VRC its digest names, and the retained outcome
  evidence. Only relationships with all three are offered.
- **Disclosure before sending.** The picker says, per choice, that the community will
  see the counterparty named in the VRC and the witness that saw the exchange. Nothing
  is sent until the person confirms.
- **Where it lands.** `joinWays.ts` (the way's state and the suggestion rule),
  `vtiJoin.ts` (the credentials passed to submit), and `vtiAgent.ts` `apply` (`:3015`)
  and `supplement` (`:2816`).

### 4.7 Plaintext path: attaching the VRC, the VWC and the outcome evidence

- **In the presentation.** The VP carries both the VRC and its VWC. This follows the
  VTI plan's decision D1, option (a), which is recommended there and still open.
  *Conditional design:* if D1 settles on (b), a separate carrier, the VRC moves beside
  the evidence; if (c), the wallet publishes the edge before joining. Step A2 waits on D1.
- **The evidence.** `extensions.outcomeEvidence` on `vtc/join-requests/submit/0.3` and
  `supplement/0.1`: an array of 1 to 16 `{ "session", "outcome" }` entries in the shape
  `vta/witness/accept/0.2` returns (VTI plan, decision D2). The wallet already retains the
  witness's `submit#response` as outcome evidence (`ceremony.ts:816-826`); it must also
  keep the session document it sent, paired with the VWC, so an entry can be rebuilt at
  join time.
- **Size.** The community caps `extensions` at 16 KiB. The wallet measures the
  serialised extensions before submitting and refuses with a clear message rather than
  dropping entries.
- **The VTC-initiated present path** needs `credential-exchange/present/0.2` (VTI plan,
  step 3). The wallet answers it once that version is published; until then the
  plaintext path uses submit and supplement only.

### 4.8 One DID across the witnessing and the join

The community requires the VRC's issuer, the VWC's subject, the witness session's opener
and the applicant to be one DID (`witnessed-admission.md` §5.3, VTI #2869). Keyring does
not meet that today: it issues each VRC under a `did:peer:0` minted for one counterparty
(`packages/core/src/modules/vrc/vrc-manager.ts` `getOrCreateRelationshipDid`,
`:569-623`; used by the ceremony at `ceremony.ts:488` and `:1253`), and joins under the
community persona, whose DID must match any invitation (`vtiJoin.ts:104`).

- **Proposed:** an exchange the person marks, before it starts, as "for joining
  <community>" issues the VRC and opens the witness session under that community's
  persona DID. Every other exchange keeps a pairwise DID. The wallet says, at that
  choice, that the counterparty and the witness will see the persona's DID.
- **Rejected: joining under the relationship DID.** The applicant would be a different
  identity for each counterparty and could not hold the community's membership on its
  persona.
- **Not Keyring's:** linking a relationship DID to an applicant DID at the VTC is out of
  scope for phase 1 on the VTI side.
- **Conditional:** this choice is not decided (Q9). The privacy cost it carries is the
  reason the hidden-vetting variant exists; the hidden-vetting variant does not need it,
  because the applicant's identity enters only through the bound token (§4.3).

---

## 5. What changes outside keyring-wallet

| Path | Component | Change | Needed for |
|---|---|---|---|
| Plaintext | **VTC** and the Trust Task registry | Designed in VTI #2869: the steps, their checks and decisions D1–D4 are in the VTI plan. Keyring needs its steps 1 (outcome evidence on submit and supplement) and 2 (binding to a presented VRC, after D1); the present path needs its step 3 | Steps A2–A4 |
| Hidden vetting | **VTC** (VTI `vtc-service`) | **Required, and not part of VTI #2869.** A hidden-vetting criterion must carry externally supplied helper and token keys: today the VTC derives them from its own signer and refuses a criterion whose keys differ (`vetting/pcs_issue.rs`, `routes/vetting_hidden.rs`). Also: community-side issuance off for such a criterion, the spent-serial ledger namespaced per witness, and a check that the submission's `join_did` equals the authenticated applicant. Feature `vetting-pcs`. The evidence is in BAM-04 Part B.8 | Phase 2 onward |
| Hidden vetting | **VTA** (VTI `vta-service`) | Not needed for the MVP (the wallet relays; parameters arrive per payload). Needed for applicant-bound tokens: an applicant-side token wallet and single-use token export and import tasks, with spec bundles | Phase 4 |
| Hidden vetting | **`vti-vetting-pcs`** (VTI crate) | Bound-token helpers, a flag-aware count wrapper, a multi-helper verify wrapper with cross-proof tag dedupe, and a persistent spent ledger. **Conditional:** dropping `requirements_digest` from `StatementMeta` so a criteria edit does not void collected attestations; this changes existing hidden vetting and needs the VTI maintainers' agreement | Phases 1, 4, 5 |
| Hidden vetting | **PCS core** (`predicate-credential-system` 0.1.0) | None | — |
| Hidden vetting | **Spec** (Trust Tasks, VTI) | None for the MVP: the proof travels in `extensions`. A typed member and a `witness/pcs/*` profile follow | Phase 8 |

---

## 6. Where the change lands in this repository

Paths are under `packages/`; line numbers are at keyring-wallet `main` `0725fa612`.

**Plaintext path**

- **Join flow:** the picker and the way's state in
  `core/src/modules/trust-tasks/screens/joinWays.ts`; the credentials and
  `extensions.outcomeEvidence` in `module/vtiJoin.ts` and `module/vtiAgent.ts`
  (`apply` `:3015`, `supplement` `:2816`); a `witnessed/1` query recognised in
  `module/joinManifest.ts`.
- **Evidence retention:** the session document kept with the VWC and the retained
  `submit#response`, in `core/src/modules/trust-tasks/{ceremony,witnessCeremony}.ts`
  (inbound witness responses, `ceremony.ts:816-826`; `runWitnessSession`,
  `witnessCeremony.ts:297`).
- **The persona-scoped exchange:** the DID choice in
  `core/src/modules/vrc/vrc-manager.ts` (`getOrCreateRelationshipDid`, `:569-623`) and its
  callers in `ceremony.ts` (`:488`, `:1253`).

**Hidden-vetting variant**

- **Witness** (`witness-server/src/trustTasks/WitnessTaskSessions.ts`): a
  `witness/pcs/root` and `witness/pcs/token` pair registered beside `witness/session`
  (`register()` `:207`; the `handleDocument` dispatch `:279-295`; `handleDiscovery`
  `supportedTypes` `:373-379`). The token is issued from the `submit` handler after the
  locality check and before `buildVwcJson`. Per-session, per-pair and per-epoch counters
  need persistence (`sessions` is an in-memory map, `:199`).
- **Witness PCS issuer:** a small **Rust sidecar** called through the `WitnessTaskHost`
  interface (`:159`). Native speed, the issuer secret stays out of the Node process,
  and blind signing is serialised by one process. WASM or a Rust `vti-witness` can
  replace it later.
- **Wallet ceremony** (`core/src/modules/trust-tasks/{ceremony,witnessCeremony}.ts`): a
  token request beside `runWitnessSession`, reusing `awaitWitnessResponse`
  (`witnessCeremony.ts:237`) and `resolveWitnessResponse` (`:227`) and extending the
  inbound branch (`ceremony.ts:816-826`); a pairwise hand-off task (A to B) and an
  attestation-return task, registered with `registerTrustTask` and advertised in
  `SUPPORTED_TASK_TYPES` (`ceremony.ts:218-223`). These steps are **mandatory**, so they
  cannot reuse the existing soft-fail.
- **Attestation in the session:** a direct `pcsAttest` from the inbound hand-off handler
  on B's side, not the vetter desk and ticket path (`hiddenVetterAdapter.attest`), inside
  a bounded window.
- **Join:** `extensions.witnessedRelationships` beside `hiddenVetting` in `vtiAgent.ts`
  (`apply` `:3015`, the hidden-vetting extension `:3030-3079`), and a new criterion kind
  in `joinManifest.ts` (`HIDDEN_VETTING_EXT` `:191`), `screens/joinWays.ts` and
  `joinSubmission.ts` (the join needs, `:23-40`).
- **VTA client:** `module/VtaClient.ts` `pcsRootRequest` (`:3299`), `pcsTokensRequest`
  (`:3331`) and `pcsAttest` (`:3357`) carry the new inputs in Phase 4.

---

## 7. Phases

Two tracks, independent of each other. Track A is the plaintext path; Track B is the
hidden-vetting variant. Effort figures in Track B are estimates from reading the code,
not measurements.

### Track A — the plaintext path

**A1. Answer a credential criterion.** The picker and the way's state (§4.6), for any
credential type a query names, without the witnessed entry.
*Acceptance.* Unit tests: a way asking for a held type is usable and suggested; one
asking for a type nothing held matches stays `credentialNotYet`; the submitted VP
carries exactly the chosen credentials; nothing is sent before the confirmation.

**A2. Attach the VRC, the VWC and the evidence** (§4.7). Waits on VTI step 1, and on
D1 for the VRC's place.
*Acceptance.* Unit tests: a witnessed relationship with its VRC, VWC and evidence
produces a VP with both credentials and an `extensions.outcomeEvidence` entry in the
`vta/witness/accept/0.2` shape; one missing any of the three is not offered; an
over-cap submission is refused with its message.

**A3. One DID** (§4.8). Waits on Q9.
*Acceptance.* Unit tests: a "for joining" exchange issues the VRC and opens the witness
session under the persona's DID; an ordinary exchange still uses a pairwise DID; the
disclosure is shown before the exchange starts.

**A4. End to end.** Waits on VTI steps 1 and 2.
*Acceptance.* A wallet joins a local VTC that lists the witness, on one witnessed
relationship, under an automatic `witnessed/1` criterion; the same join without the
evidence is not admitted; the community's stored request carries no evidence.

### Track B — the hidden-vetting variant

#### Phase 0 — Baselines and agreements (no product code) — ~1 week

1. Record a green `hv` leg (`e2e/gate/legs/hv.sh`) against a Farm community on current
   `main`, or script a PCS-enabled community in `scripts/openvtc/local-vti-stack`
   (build with `vetting-pcs`, publish a hidden criterion, set a vetter grant). Unconfigured,
   every `hv` row reports SKIP.
2. Agree the VTC change (§5) and the conditional `StatementMeta` change with the VTI
   maintainers, and tell the PCS crate's owner: the README says "not on crates.io"
   although it is published; ask for an organisation-level owner and a versioning policy.
3. Push the spike (`vti-vetting-pcs/tests/witness_helper_spike.rs`) to a branch where it
   survives, and re-verify the VTI citations in this plan at the pins.

*Acceptance.* A dated result (pass or the exact failure) for the `hv` leg on `main`;
written agreement or an explicit "no" from the VTI maintainers on the VTC change; the
spike is on a pushed branch and its 15 tests pass from a clean checkout.

#### Phase 1 — The witness issues roots and tokens — ~2–3 weeks

Sidecar issuer per community; `witness/pcs/root` and `witness/pcs/token`; the hardware and
BLE checks gating issuance; a **durable, idempotent** drip record: a fresh session
pseudonym as `member` with `tick = 0`, a stored `(member, label, tick)` row written
atomically with signing, and the original answer returned on a retry (the library's
in-memory served set is lost on restart, and a lost response otherwise burns the tick
permanently, `token.rs:319-325`); one root per hardware key per label; caps per
(applicant, session), per pair and per epoch; published parameters; deletion of device
records at epoch end.

*Acceptance.* Tokens are issued only after a passing session; a replayed session issues
none; a restart mid-issuance returns the same answer; a second root for the same hardware
key and label is refused; the published parameters verify an issued token in a Rust test
against the community's verifier type.

#### Phase 2 — The VTC accepts the witness's keys — external

The hidden-vetting VTC change in §5, plus the `join_did` check. Not part of VTI #2869.

*Acceptance.* A criterion published with a witness's keys admits an applicant with *n*
distinct attesters in a VTC integration test; a derived-key criterion behaves exactly as
before; a criterion naming the wrong witness's keys rejects.

#### Phase 3 — The wallet: attester draws tokens (MVP, no applicant binding) — ~3–4 weeks

Enrolment with the witness; the token returned in the live session; B's in-session
attestation; A's verification; the join criterion kind and `extensions` submission. The
applicant's VTA grant must be `admin` or `initiator` to derive the `pcs-applicant`
capability (VTA 0.60).

*Acceptance.* A two-phone run in which two attesters admit an applicant to a community
configured in Phase 2; the community's record shows only tags; the unit tests of §6 pass;
a failed witnessed step stops the exchange rather than continuing unwitnessed.
Token redirection remains possible in this phase and is recorded as a residual (§8).

#### Phase 4 — Tokens bound to the applicant — ~2.5–3 weeks, external (VTA)

The applicant's token wallet in the VTA, single-use export and import, the crate helpers,
the community's binding check, and the wallet request in the live session.

*Conditional design.* This phase depends on the VTA maintainers accepting the new tasks.
The alternative, proving on the phone (`@bifold/react-native-pcs`, parked), keeps the work
here but needs native arkworks in React Native and is the heaviest option.

*Acceptance.* A bound token spent for another applicant is rejected without being spent;
an honest three-attester run counts three; both are tests in the VTI repository and a
two-phone run.

#### Phase 5 — BLE and hardware/biometric flags — ~1–2 weeks

Flag-bearing labels, the flag-aware count, criterion fields, and the wallet's disclosure
of what each flag asks the witness to check.

*Acceptance.* A requirement for BLE counts only `/ble` tokens; "at least 2 of 3 hardware"
counts by label; an iOS and an Android run both obtain flagged tokens.

#### Phase 6 — Several witnesses and thresholds — ~1–2 weeks

A criterion with several requirements, each naming witnesses, met all-of or k-of-n, one
proof per witness key and cross-proof tag dedupe. (Counting *k* of *n* on the plaintext
path is the VTC's, `witnessed-admission.md` §6 in VTI #2869.)

*Acceptance.* A 2-of-3 requirement across two witnesses admits and denies in the cases the
criterion states; an attester who holds roots with two witnesses and the same key counts
once.

#### Phase 7 — Review and production gate — external

An external cryptographic review of PCS and of this plan's wrappers. Until then the feature
stays behind its flag, as a pilot.

*Acceptance.* A written review with no unresolved high findings, owned by Brendan (§10 Q7).

#### Phase 8 — Specification

A witness-PCS Trust Task profile and a typed member in submit/supplement 0.4, with a
composition note that the helper is the party that evaluated completion (VTI-CMP-022) and
that VTI-CMP-023 does not apply because no `taskContext` credential is presented.

*Acceptance.* The profile is published upstream or recorded as declined.

**Order and parallelism.** Track A runs beside Track B. In Track A, A1 needs nothing;
A2 and A4 wait on VTI; A3 waits on Q9. In Track B: Phase 0, then Phases 1, 2 in
parallel, then 3, 4, then 5, 6. Phase 3 is the first end-to-end proof of the variant.
Total for the variant's single-witness MVP (0–3): about 7–10 weeks of engineering; the
full scope about 13–20.

---

## 8. Security model: what is not closed

**Plaintext path.** The threats a community accepts are listed in VTI #2869,
`witnessed-admission.md` §8. On the wallet side, the person discloses the counterparty
and the witness to the community, and with a persona-scoped exchange the counterparty
and the witness see the persona's DID. The wallet states both before anything is sent.
See this plan's §4.6 and §4.8.

**Hidden-vetting variant.** The full table (18 rows) is in BAM-04 Part E. The standing
residuals:

- **Attester substitution.** A token is a bearer object and the community counts distinct
  attester *tags*, not people in the room. An attester can hand their token to an enrolled
  colluder who attests for the applicant. Closing it needs the token bound to the
  attester's PCS key, a change in PCS itself (~3–5 weeks plus review, on unaudited
  cryptography). **Decision:** document it. An attacker still needs *k* hardware-enrolled
  devices and *k* real sessions involving the applicant.
- **Late or backdated attestation.** Only the day label's liveness at submission bounds
  it.
- **Sybil rings.** *k*+1 phones defeat any *k*. Caps and one-root-per-hardware-key raise
  the cost; a reinstall resets a hardware key.
- **Compromised or dishonest witness.** It can mint tokens for non-events and the
  community cannot audit it. Mitigation is the choice of trusted witness and key custody
  (see [`encrypted-key-custody-plan.md`](./encrypted-key-custody-plan.md), whose first
  candidate is the witness's VWC issuer key): rotating the issuer secret invalidates every
  root it issued.
- **Borrowed identity.** A holder of a PCS key can prove under another persona's
  challenge. Inherent to anonymous credentials; mitigated by hardware-key uniqueness.
- **The witness sees mint-time records.** A fresh pseudonym per exchange keeps them
  unlinkable to each other; the witness can still link its own records. BLS12-381 is not
  post-quantum, so drop device-to-identity records each epoch.
- **Small anonymity sets.** Labels are limited to the epoch, the day and the two flags.
- **Operator separation** (VTI-Q26 / upstream findings): hiding fails if the attester's
  VTA operator is the community's operator.

---

## 9. What the spike proved

In the VTI repository at `098be289`, on branch `spike/pcs-witness-helper`
(`vti-vetting-pcs/tests/witness_helper_spike.rs`; 15 tests, all pass offline; no source
change): a witness-derived issuer under a community's parameters issues roots and tokens;
three attesters give a verifier built with **the witness's** keys, not the community's, a
proof of three distinct attesters; a repeated attester, another witness's keys, a replayed
serial and a closed label are rejected; token redirection was possible and is closed for
bound tokens; a backdated attestation still counts; a closed day label gives `no-token`.
Re-run: `cargo test --offline -p vti-vetting-pcs --features harness --test
witness_helper_spike` (first build about 3 minutes).

The spike did **not** prove anything about the wallet, the VTA hand-off, the sidecar, the
VTC publish path (§5), or the network behaviour of a live session.

---

## 10. Open questions

1. **VTC change for the hidden-vetting variant.** Will the VTI maintainers accept
   externally supplied keys on a hidden-vetting criterion, and the `StatementMeta`
   change? (Brendan with the VTI maintainers; blocks Phase 2.)
2. **Hidden-vetting baseline.** Is `hv` green on `main`? (Phase 0; the Farm.)
3. **Applicant role.** The applicant's VTA grant must be `admin` or `initiator` for
   `pcs-applicant`; is that acceptable for ordinary applicants?
4. **Epoch and caps.** An epoch of about 30 days, day-labelled tokens, and the caps in
   Phase 1 are starting points. Set them with the first community.
5. **Sidecar hosting and custody.** Where the sidecar runs and how its issuer secret is
   held, and how this meets the key custody plan.
6. **iOS foreground limits.** A backgrounded iPhone hides the BLE UUID from the witness; the
   RTT bound is provisional (`locality-plan.md`, companion `2026-09-13-al.md`). Review
   the iOS peripheral README, which still says "type-checked only".
7. **Cryptographic review.** Who commissions it, and what blocks production without it.
8. **Reviewer.** Keyring-wallet changes and this plan are reviewed by Alberto (AL) before
   merge.
9. **One DID on the plaintext path.** Is the persona-scoped exchange of §4.8 the way
   Keyring meets the one-DID rule, and is the disclosure wording enough? Not decided;
   Brendan and Alberto. Blocks step A3.
10. **Where the VRC travels.** The VTI plan's decision D1 is open; step A2's carriage
    follows it (§4.7). Decided on the VTI side, in VTI #2869.

---

## 11. History and reviews

Each revision of this plan, and the dated companion that explains it.

| Date | Companion | What drove the revision |
|---|---|---|
| 2026-11-04 | [`2026-11-04-bam.md`](./witnessed-admission-plan/2026-11-04-bam.md) | The first plan. Decisions D1–D10; findings by round; positions superseded in the investigation; the spike; the full threat table; what is still unverified |
| 2026-11-28 | [`2026-11-28-bam.md`](./witnessed-admission-plan/2026-11-28-bam.md) | The community's side of the plaintext path moved to VTI #2869; the two paths coexist; the plan keeps the Keyring side and moves to the two-part format; Keyring references re-checked against `main` |

---

## 12. Scope and non-goals

- **Two paths, both Keyring's to support.** The plaintext path presents a VRC and its
  VWC to the community (§3.1, §4.6–§4.8); the hidden-vetting variant does not (§2,
  §4.1–§4.5). The community's side of the plaintext path is not planned here.
- **The hidden-vetting variant makes no claim a third party can audit.** The community
  sees that a witness it trusts issued tokens, not the sessions behind them (§4.5). That
  is the price of not naming counterparties.
- **Neither path makes proximity a cryptographic claim.** The witness enforces its
  proximity standards in code and the community trusts that enforcement (§4.4). No
  distance bounding is attempted.
- **No zero knowledge over existing Ed25519/JCS credentials.** No such prover exists in
  VTI and the measured routes are far too slow for a phone (§3.4).
