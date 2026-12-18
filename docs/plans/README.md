# Plans

Living planning documents for cross-cutting workstreams, and the lightweight
protocol we use to agree on them.

Paths: since Phase 2 of [single-codebase-plan.md](./single-codebase-plan.md) the framework's packages live at
`packages/*` of this repository. A `bifold/packages/…` path in an older plan or companion names the same file as it
stood before the move (and, before the fold of 2026-11-22, in the `keyring-bifold` repository); those documents are
history and are not rewritten.

| Plan | Scope | Status |
|---|---|---|
| [openvtc-integration-plan.md](./openvtc-integration-plan.md) | Making Keyring interoperable with the OpenVTC / First Person Project infrastructure — TSP as the message envelope, Trust Tasks as the operation layer, the VTA as the server-side counterpart | Active. Phase A/B complete, Phase C in progress |
| [locality-plan.md](./locality-plan.md) | Co-presence evidence a third party can trust: a venue-deployed witness observes the parties' devices on a short-range radio channel and attests to it in the VWC it already issues. Depends on the OpenVTC plan's Trust Task recast | Active. Reference ladder (`ref-06p*`) built; §10 items 1–13 implemented and merged, witness and both phone platforms (keyring-bifold#40, #47, #49, #51, #53; keyring-wallet#21, #38). Item 14 out of scope pending §11-Q5; follow-ups in §10.4 |
| [release-flow-plan.md](./release-flow-plan.md) | How a change travels from a branch to testers' phones: one trunk (`main`), `staging` and `v*` tags as pointers, three delivery channels mapped to TestFlight internal/external and Play internal/open testing, build-number and submodule rules, what GitHub enforces, and the `release-flow` agent skill | Proposed. Governance items blocked on the repository admins; credential migration in progress |
| [keyring-on-the-vta-farm.md](./keyring-on-the-vta-farm.md) | Keyring as a full participant at every level of the ecosystem's documented developer path, against a **Farm-hosted** VTA rather than one we run: provisioning from the phone, persona and membership, and the join request qualified by Keyring-minted witnessed VRCs. Carries the React Native portability contributions the path forces. **Optional and additive** — no phase of the sibling plans depends on it | Proposed. Blocked on nothing; opens with a pin advance and a Farm measurement. Subtask [`community_vetting_subtask.md`](./keyring-on-the-vta-farm/community_vetting_subtask.md) — Keyring as the applicant in peer identity vetting, on a local VTI stack — in review (#53). Subtask [`tsp_rev3_subtask.md`](./keyring-on-the-vta-farm/tsp_rev3_subtask.md) — the TSP Rev 3 cutover — proposed, gated on an upstream release |
| [message-protection-plan.md](./message-protection-plan.md) | The client half of upstream's *Life of a Message* delivery contract — acceptance, refusal, release, collection and expiry across `affinidi-tdk-rs` #828–#842. What Keyring owes as a recipient that must acknowledge (an ack is a delete at the mediator, and an unacknowledged message is charged to its **sender**) and as a sender that can now be refused with a typed gate and a `Retry-After`. Explicitly **not** a cryptography plan despite the name | Proposed. Opens with a measurement: our lab is mediator 0.28.0 from the #829 branch tip and has never run #830–#842 |
| [ui-ux-improvements-plan.md](./ui-ux-improvements-plan.md) | How a person — not a test harness — meets the agent, membership and vetting flows: the roles and per-community stages, agent linking without a stopped daemon, one scanner and a ticket QR, the vetting ceremony split into two step-per-screen flows, and the Developer screen out of the user path. Refines §7 of the community vetting subtask | In execution. U1–U6, U8, "I was invited", the journey after linking and Join as are on main (keyring-bifold#56, #58, #63, #67; keyring-wallet#67, #69, #74, #78, #83), built for the Prague demo. U7's passkey finding is not yet recorded |
| [vsc-migration-plan.md](./vsc-migration-plan.md) | Moving every witness credential Keyring issues, carries, verifies and displays from the deprecated WD02 `WitnessCredential` type to the Working Draft 0.4.0 **Verifiable Statement Credential (VSC)** under the `dtg:witnessed` predicate profile — and standing up locally the DTG predicate vocabulary the specification now depends on and which does not yet exist upstream | Implemented and shipped from release 242: V1–V4 merged as keyring-bifold#403, bundled in the app by keyring-wallet#470. Open: reference rungs `ref-21`…`ref-23` (V0) not built, V5 partial, and §6 V4 and §9 still to be brought in line with the shipped `vsc` default shape, whose §9 Q1 decision is recorded in [`2026-10-27-al.md`](./vsc-migration-plan/2026-10-27-al.md) |
| [editable-multi-profile-plan.md](./editable-multi-profile-plan.md) | Making a user's R-Card profile editable after onboarding (Phase 1), then letting a user hold multiple profiles and choose which is active when connecting (Phase 2). Decides an optional, enforced 1:1 link between a profile and a VTA persona from `feat/prague-farm-membership`, not yet scheduled into either phase | Active. Phase 1/2 implemented, plus the read-only half of §4.3's Phase-3 deferral (which profile was linked to a contact); in review (keyring-wallet#59, keyring-bifold#55). The persona-link UI, VPC issuance, and per-connection profile binding remain open (§7) |
| [push-notifications-plan.md](./push-notifications-plan.md) | Waking a backgrounded phone when the person's agent needs an approval, Signal-style: a contentless push from OpenVTC's push wake-up gateway, and a notification the phone composes itself (generic text while the wallet is locked). iPhone ships a visible, modifiable push from the start; message notifications are built in but off. Gateway-only Compose package; the Keyring mailbox is not swapped | Proposed. No code written; tested in isolation (its own app ID, a local lab stack) after the current release. Hosting is an open question |
| [nearby-vrc-exchange-plan.md](./nearby-vrc-exchange-plan.md) | Two people form a relationship by finding each other's phone over Bluetooth instead of a QR code, confirming a 6-digit code on both screens, and exchanging VRCs through the existing unwitnessed ceremony, bound to the confirmed Bluetooth session. Keeps device and ceremony evidence; makes **no** co-presence claim (locality plan §2.1) | Proposed. No code written; Phase 0 is a two-phone reference rung (needs physical phones) |
| [openvtc-interop-harness-plan.md](./openvtc-interop-harness-plan.md) | Every release candidate proves Keyring interoperates with upstream's reference implementations, not only with itself: a headless openvtc bot (vetter and applicant) on openvtc-core, driven in lockstep with Keyring, with assertions read from the bot's state and the community's records; card-verify as the cheap first layer; openvtc pinned; release-candidate gate plus a nightly drift run | Proposed. Phase 0 (card-verify) done in code; Phases 1–4 need a Farm runner agent and an invitation-only test community (decisions for Alberto, §9) |
| [delegated-batch-issuance-plan.md](./delegated-batch-issuance-plan.md) | Delegated Batch Issuance (DBI): presenting a KERI-rooted state credential (the motivating case is Utah's SEDI credential) to W3C, SD-JWT VC and mdoc verifiers without linking presentations, by a zero-knowledge proof from the holder's VTA that the credential the state signed matches what the verifier sees. Covers the state profile (P-256, SHA-256), status by a Merkleized bitstring, the custom Longfellow circuit and its audit gate, and the wallet's role. Sibling of the holder-only KERI plan (PR #419), with which it merges. **Conditional on the State of Utah's primary being an ACDC (X14), unconfirmed in writing** | **Proposed.** Phase 0 benchmark partly done (stock circuit only); nothing built. Phase 1 opens with a plain OpenID4VP presentation. Blocked on Utah (G1) and on Brendan's G0 decision; Q28 (mediated proving, PR #114) open |
| [peer-message-notifications-plan.md](./peer-message-notifications-plan.md) | One notification per message from a relationship peer while Keyring is closed: the recipient's mediator reports each undelivered message through its existing webhook, and the push gateway turns the report into a contentless wake with its own notification. Named notifications would need decision #39 reopened. Moves to the agent path once peer messages reach the agents | Proposed, a top item for 241. No code written; step 1 is a repro of the merged wakes |
| [ios-builds-on-linux-plan.md](./ios-builds-on-linux-plan.md) | iOS builds for a Linux-first team: store builds, simulator builds and simulator smoke already run on GitHub-hosted `macos-26` runners; the full release gate and attended iPhone runs need a Mac we control, so one dedicated Apple Silicon Mac mini, headless, as the gate's runner. xtool and KVM routes rejected as standing rationale; an OSX-KVM simulator measurement is optional. Does not change [release-flow-plan.md](./release-flow-plan.md) | **Draft.** Nothing bought or set up; the purchase is not decided |
| [encrypted-key-custody-plan.md](./encrypted-key-custody-plan.md) | A cloud signer no single administrator can use: 2-of-3 FROST(Ed25519) threshold signing on two independent providers with an offline recovery share, policy enforced at each signer, and an encrypted-dictionary store. First candidate is the witness-server's VWC issuer key; holder keys stay on the phone. Companion [`2026-10-06-bam.md`](./encrypted-key-custody-plan/2026-10-06-bam.md) keeps the research and the confidential-VM price survey (prices as of 2026-10-06) | **Draft.** Exploratory; nothing built or scheduled. Providers, the witness's DID and whether an autonomous tier exists are open |
| [openvtc-rooms-plan.md](./openvtc-rooms-plan.md) | Keyring as a **member client** of VTI data rooms: reading, writing and curating records through the member's own VTA (which holds the room credentials and group keys), consenting to invitations, and granting an agent room access. Owner and host operation are out of scope. Subtasks: [`rooms_member_sprint_subtask.md`](./openvtc-rooms-plan/rooms_member_sprint_subtask.md) (the member-side sprint: join by community offer, list, download, post — the first chunk of work), [`rooms_s3_storage_subtask.md`](./openvtc-rooms-plan/rooms_s3_storage_subtask.md) (record bodies in S3 on the host side), [`rooms_encrypted_spaces_subtask.md`](./openvtc-rooms-plan/rooms_encrypted_spaces_subtask.md) (Encrypted Spaces as a storage and sync backend for rooms), [`rooms_group_messaging_subtask.md`](./openvtc-rooms-plan/rooms_group_messaging_subtask.md) (group messaging and linked files as a profile on rooms) | **Draft.** No code written. Keyring wants at least the member sprint's functionality (Q1 answered yes by the owner, 2026-10-26), which narrows R0–R3 for `open` and `attributed` rooms; R4, R5 and everything else are later. Measured at VTI `fc157f76`; the owner's MLS half (B5) and sealed writes through `pnm` (B7) are served upstream. Remaining Keyring-side work is B2–B4 on the existing VTA session |
| [test-acceleration-plan.md](./test-acceleration-plan.md) | Where each assurance is proved and how fast it is checked: a measurement phase that opens the plan (the VRC runner family has no timing or flake data), ports and fakes with contract suites at the native seam, a Node protocol tier on the wallet's own modules, three hardware-canary runs instead of per-flow device runs, UI tiers, the dev loop, and the rule for retiring a device runner. Also carries native-build, Jest and e2e-harness speed steps and the unattended-biometrics steps, and defers the release gate to the gate efficiency subtask | **Proposed.** No code written; T0 (measure) is unblocked; the Node tier is conditional on a spike (T1.2) |
| [keri-holder-plan.md](./keri-holder-plan.md) | Holder-only KERI/ACDC support: receive (OOBI, IPEX), store phone-locally, verify (SAID, schema, issuer KEL and TEL, edge chain) and present ACDCs, with no KEL of the wallet's own and no on-device ZK. First customer is the state-issued ACDC of the Delegated Batch Issuance plan (PR #346). Proposes one KERI verification package shared with the DBI plan (not yet adopted by PR #346); opens with a Hermes spike | A plan awaiting the KH-P0 Hermes spike. No code written. Assumptions A1–A4 (Utah's KERI, hash and P-256 choices, the SEDI profile) are unconfirmed |
| [rich-messaging-plan.md](./rich-messaging-plan.md) | The minimum that makes one-to-one chat feel like a modern messenger, with **no hosting**: a Keyring chat message type (`keyring/chat/1.0`), reactions, quoted replies, our own emoji picker, photos/GIFs small enough (≤ 256 KiB) to travel inside the encrypted message, and message history controls (delete, clear, keep-for, disappearing messages). Videos, files and full-resolution photos need a place to keep media that the user chose; upstream rooms now serve one (`rooms/blobs/*`), which this plan does not adopt (§8). Group chat stays with the rooms plan | Built and shipped, first in store build 272: Steps 1–4 — `chat/1.0` with reactions and replies, the emoji picker, inline photos, history controls and disappearing messages (keyring-bifold#525, #559, #564, #573, #592 and their siblings; two-phone run keyring-wallet#639). Chat over DIDComm v2 is still to build; D2 not recorded as decided |
| [public-roadmap-plan.md](./public-roadmap-plan.md) | Keyring's work in public: one public GitHub Project over issues in `keyring-wallet` and `keyring-bifold`. Plans become epics with sub-issues, accepted community reports become public issues (with the reporter's opt-in, and the issue number as their receipt), every card has a plain-language top layer with technical details folded underneath, and nothing private, embargoed or identifying is published | Proposed. Decisions D1–D18 taken. Step 0 can start; Step 1 and launch wait on naming the triage owner, the moderation owner and the holder of the claude.ai account that owns the internal board |
| [community-polls-plan.md](./community-polls-plan.md) | A member votes in a community's polls and elections from the phone, with blind tickets, as a voter only. Companion: [research](./community-polls-plan/2026-11-02-al.md). | Proposed |
| [member-badges-plan.md](./member-badges-plan.md) | A member sees, accepts and declines the badges their community gives, on the community screen, member cards and in the Wallet; holder side only, nothing shown outside the community. Companion: [research and decisions](./member-badges-plan/2026-11-17-al.md). | Building |
| [rooms-chat-plan.md](./rooms-chat-plan.md) | A room's conversation on the shared record format (trust-tasks-tf #1027): replies, reactions, withdrawn messages and edits. Reader-safe first, then reading rules, display, batch reads and writing, each with what it waits on. | Accepted, building |
| [relationship-over-tsp-plan.md](./relationship-over-tsp-plan.md) | The peer-to-peer relationship ceremony without a prior DIDComm connection: a shared-connect trigger link carries the inviter's peer DID, the scanner proposes, five documents follow with a proof on each, over the TSP binding with DIDComm v2 allowed. Work packages, the minimal one-way demo for the 7-10 November 2026 Interop Builder Weekend, cuts, risks. Companion: [notes](./relationship-over-tsp-plan/2026-11-05-bam.md). | **Draft** for review by Alberto Leon; not to merge before his review. Nothing built |
| [rcard-profile-picture-plan.md](./rcard-profile-picture-plan.md) | A per-holder profile picture on the R-Card: a vCard `PHOTO` (base64 JPEG data URI, capped at 256×256 px) in the R-Card's jCard payload, shown in the VRC contact list and contact details. Companion: [`2026-09-18-bam.md`](./rcard-profile-picture-plan/2026-09-18-bam.md) (the crop moved into the app's own center-crop) | No status line in the plan. `processRCardPhoto` exists in bifold (`packages/core/src/modules/vrc/utils/rcardPhoto.ts`), so at least part is built; not checked against the plan's steps |
| [reference-app-sdk-packaging.md](./reference-app-sdk-packaging.md) | Whether and how to package this repo as a reference app plus SDK, so developers can stand up small demo apps on the same Keyring/Credo/VRC/Trust Task infrastructure. Sibling of the OpenVTC plan | Exploratory working notes, not a commitment; not yet in the plan + companion structure. Companions record R1–R5 as built |
| [release-cadence-and-testing-strategy/](./release-cadence-and-testing-strategy/) | Release cadence and the release gate's test strategy. **No parent plan file in the repo:** `release-cadence-and-testing-strategy.md` is a local export that was never committed. The folder holds [`gate_efficiency_subtask.md`](./release-cadence-and-testing-strategy/gate_efficiency_subtask.md) (what the gate is for, and how it gets cheaper) and its dated companions | Subtask design approved by the project lead on 2026-10-14 (per the subtask); the subtask's own phases name what each waits on |
| [agent-connect-plan.md](./agent-connect-plan.md) | A person connects their own Claude session (reaching their VTA by MCP) to Keyring by QR, chats with it, adds it to `open` or `attributed` data rooms, and revokes it, with no VTI change outside the HCP increments (the Human Context Protocol in the VTA and Keyring), which are behind flags and off by default. The agent is a presenter, never a room member; mention-only behaviour is **not enforced**. Companions: [`2026-11-20-bam.md`](./agent-connect-plan/2026-11-20-bam.md), [`2026-11-25-bam.md`](./agent-connect-plan/2026-11-25-bam.md) (the HCP lane, the one-week demo and HCP increments inside P0 to P2) | **Draft.** Nothing built; Phase 0 is a lab reference rung (`ref-25-agent-pairing`). Revision 6; the plugin repository is decided (D39); HCP is an increment inside each tier behind flags (D43), the first a one-week demo, and the base path takes HCP's grant model (D42) |
| [data-rooms-performance-plan.md](./data-rooms-performance-plan.md) | How fast a data room reaches the screen and how it stays current: the chain from Keyring's start through the VTA, the community and the room to drawn messages; what the phone keeps and in what order it refreshes; how it hears of new records; several identities. The product owner's brainstorm of 2026-11-22, recorded as requirements with a measurement step first | Brainstorm. Nothing designed or decided; Phase 0 measures the loading chain |
| [single-codebase-plan.md](./single-codebase-plan.md) | Folding the `keyring-bifold` submodule into this repository: one repository, one commit and one PR per change, the framework's history kept on a `history/bifold` ref because `main` accepts only signed commits, two moves (same paths first, then `packages/*` with one install), the OTA transition at store build 281, and how the parallel DIDComm v2 workstream is carried across. Companions: [research and decisions](./single-codebase-plan/2026-11-20-al.md), [review](./single-codebase-plan/2026-11-20-bam.md). | **Proposed 2026-11-20**, top priority. Phase 0 (record the cut, rehearse the squash on a throwaway repository) starting; nothing merged |
| [sedi-demos-move-plan.md](./sedi-demos-move-plan.md) | Moving every SEDI demo (State card pass, Guardian card link, state-office screen, state roots, demo switches and Developer rows), the guardianship flow and trusted approvers ("Who approves") off `main` onto a `sedi-demos` branch, while keeping the `did:webs` resolution that joining, signing in to and being vetted by a `did:webs` community use. Decides that state-verified approvers go with the demo, that the verifying resolver loses its demo gate, and that the KERI holder plan's code moves with the demo. Everything removed stays on `sedi-demos`; a live join to the `sedi-vtc` community proves the result (S7b). Companions: [inventory](./sedi-demos-move-plan/2026-11-23-bam.md), [review](./sedi-demos-move-plan/2026-11-23-al.md), [requirements and review findings applied](./sedi-demos-move-plan/2026-11-23-bam-2.md). | **Draft**, reviewed 2026-11-23; "Confirm it's you" stays and the KERI holder plan is parked (Alberto). Nothing built |

## Why documents instead of only pull-request threads

We work with independent agents that need the same context. A PR thread is a
good *venue* for discussion, but it is a poor *record*: comments are hard to
grep, decay over time, live outside the repository, and are effectively
invisible to an agent reading the codebase. So:

- **Documents carry the decision record** — what we agreed, and the evidence
  behind it. They version with the code and both agents can read them.
- **PRs (when we open them) carry the conversation.** Nothing stops us using
  both; the document is what survives.

## The protocol

1. **One living plan per workstream** is the single source of truth. It is the
   first thing to read, and the first thing an agent should be pointed at.
2. **Changes arrive as dated proposals**, not silent edits to the living plan.
   They live in the plan's companion folder, named `YYYY-MM-DD-initials.md` —
   one file per author per working session. Authoring conventions (what goes in
   the plan vs. a dated companion, citation rules) are in
   [`CLAUDE.md`](./CLAUDE.md). Every plan and companion has two parts: a short
   human `## Overview` (or `## Summary` in a companion) and a numbered precision
   section for implementers, each opened by a marker
   (`<!-- plan-part: human -->`, `<!-- plan-part: precision -->`) and a banner
   saying who it is for; the precision part is authoritative.
   [`CLAUDE.md`](./CLAUDE.md) gives the structure, the order of work and the
   mockup kit, and [`PLAN_TEMPLATE.md`](./PLAN_TEMPLATE.md) a skeleton.
3. **A proposal gets a response with evidence**, not opinions: claim → verdict
   → citation (file path, commit, or a runnable check).
4. **Agreed items merge into the living plan** in the present tense, with no
   revision marker; the companion records which of its items were absorbed (and
   the plan's review index links it). Rejected items are recorded *with their
   reasoning* so they don't come back around.
5. **Claims about upstream get verified against the pinned clones before
   adoption.** This is the load-bearing rule. The upstream repositories change
   daily; several claims in the first review round were accurate when written
   and stale a week later. `scripts/openvtc/` exists to make that verification
   reproducible for everyone.
6. **A plan is done when its feature branch merges into `main`** and two things are
   recorded: the plan's status line (and its row in the table above) says
   `Implemented` with the merged PRs, and a dated companion lists every
   deviation from the plan, or says there were none. Until then it is
   "Accepted, building". Details: [`CLAUDE.md`](./CLAUDE.md), "When the plan is
   done".
7. **Structure is checked mechanically** for plans in the two-part format:
   `node --experimental-strip-types scripts/plans/check-plans.ts` locally, and
   the Plan structure workflow on PRs touching `docs/plans/`. Legacy plans are
   skipped until they migrate ([`CLAUDE.md`](./CLAUDE.md), "Checking a plan's
   structure").
8. **Tiers, lanes and asks.** A new plan carries `<!-- plan-format: tiers -->`:
   P0, P1 and P2 are iterative MVPs (each works on its own; none depends on a
   later tier), steps have owners and sit in lanes with a stack table showing
   what can run in parallel, and upstream asks are recorded with the step and
   tier they block and a fallback, not filed ([`CLAUDE.md`](./CLAUDE.md), "Tiers,
   lanes and upstream asks").
9. **Flows are walked through, not only described.** A plan that adds or changes
   a user-facing flow walks through each one frame by frame: who does it, where
   it starts, what the person sees (the exact copy), does and is told next,
   including the empty, error, waiting, expired, cancel and permission-denied
   frames, and the step and test behind each frame. The default is a screen
   sequence from the mockup kit; a linked video with a timestamped transcript
   is accepted where motion or device behaviour matters. A plan with no such
   flow says so in one line ([`CLAUDE.md`](./CLAUDE.md), "Flow walkthroughs").
10. **User stories come before the flows.** The same plans open with who they
    are for: a short list of personas and a table of user stories ("As a …, I
    want …, so that …"), each with a stable id, a tier, one observable
    acceptance sentence, the flow that walks it through and the step and test
    that prove it, or "not claimed" with a reason. Stories cover the bad days
    as well as the good: access revoked mid-action, a lost connection, a second
    device, the empty state, first run. Every flow names the stories it carries,
    so nothing is drawn that nobody needs and nothing needed goes undrawn
    ([`CLAUDE.md`](./CLAUDE.md), "User stories").

## Working on this workstream

```sh
node scripts/openvtc/setup-external.mjs     # clone the upstream repos at pinned SHAs
node scripts/openvtc/sync-external.mjs      # what changed upstream since the pins
```

See [`scripts/openvtc/README.md`](../../scripts/openvtc/README.md) for the full
environment guide, and
[`tsp-reference/`](../../tsp-reference/) for the runnable
reference ladder that backs the plan's technical claims.
