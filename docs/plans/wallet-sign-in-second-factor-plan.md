# Wallet sign-in second factor — Keyring approves, the community checks a passkey

**Status:** Draft. Nothing built. Checked against code at the §1.3 baseline on 2026-12-03; the community-side design is a VTI design note, not yet proposed upstream (§10.2); awaiting Brendan's review. Review index in §12.
<!-- plan-format: tiers -->
**Roadmap epic:** none
**Scope:** Keyring's part of a sign-in to a VTC's member portal or operator console from an ordinary browser, with no browser extension, where the community may require a passkey it verifies itself as a second factor. The community-side design is VTI's design note `docs/05-design-notes/wallet-sign-in-second-factor.md` (this plan's §10.2).
**Companions:** [`wallet-sign-in-second-factor-plan/`](./wallet-sign-in-second-factor-plan/) — review index in §12
**Parent / related:** [openvtc-integration-plan.md](./openvtc-integration-plan.md) (Trust Tasks, the VTA); [agent-connect-plan.md](./agent-connect-plan.md) (also moves to the `auth/oob` 0.4 set, for `deviceEnrol`); VTI design note `docs/05-design-notes/wallet-sign-in-second-factor.md` (VTI branch `docs/wallet-sign-in-second-factor`, not yet a PR)

## Overview
<!-- plan-part: human -->

> **Human part: for people deciding and reviewing.** What this is, what a person
> sees, how we'll know it works, and what is needed from whom. It adds nothing: the
> numbered precision part below is authoritative, and if the two disagree, the
> precision part wins and this part is the bug.

A member opens their community's website in an ordinary browser, scans the sign-in code with Keyring, types the number the page shows, and approves on the phone. The phone now says which part of the website the sign-in opens: "Member portal" or "Operator console". Where the community asks for more, the page then asks for a passkey the community checks itself, and until that passkey is confirmed the browser can do nothing but confirm it, read where it stands, or sign out. No browser extension is involved (§1.1, §3.1, §3.3).

```mermaid
flowchart LR
    A["Website shows a sign-in code"] --> B["Keyring: type the number shown on the website"]
    B --> C["Keyring: Sign in this browser?<br/>Signing in to: Member portal or Operator console"]
    C -->|Approve| D["Website: Continue as …?"]
    D -->|"rule: passkey"| E["Website: Confirm with your passkey"]
    D -->|"rule: none"| F["Signed in"]
    E -->|confirmed| F
    E -->|"no passkey here"| G["Website names the fix:<br/>ask an administrator"]
```
The sign-in: Keyring's part ends at "Approve"; the passkey step happens in the browser, only when the community's rule asks for it, and is VTI's design (§2.3, §3.3, §6).

An administrator also needs a console signing key before the console lets them change anything, and today a browser
without the extension cannot get one unless it holds their passkey. Keyring stands in, in two steps. **First:** the
console's sign-in code also asks for this browser's signing key; after the number and "Approve", Keyring shows the key's
fingerprint, "Operator console", the community and the date it ends, and the person chooses "Allow signing". The
recommendation is to ask on the console's first sign-in in a browser with no key and no extension, which costs one
screen and one tap; asked later from "Set up signing", it is a second full sign-in (§5.2, §6.6). That is only the
wallet's say-so, so it is offered only where the community has not turned on its rule for administrators, which is the
default; under the rule the console offers the approver route instead (§1.1, §3.5, §3.6, §6.5).

```mermaid
flowchart LR
    A["Console: Set up signing, shows a sign-in code and a key fingerprint"] --> B["Keyring: type the number shown on the website"]
    B --> C["Keyring: Sign in this browser?<br/>Signing in to: Operator console"]
    C -->|Approve| D["Keyring: Let this browser sign for you?<br/>Signing key, Allowed, Until"]
    D -->|"Allow signing"| E["Signed in, and this browser can sign until the date shown"]
    D -->|"Sign in without it"| F["Signed in, no signing key"]
```
Setting up console signing in the sign-in (B): carrying the key's terms and the answer inside the sign-in is a change proposed to VTI; until it lands, signing is set up with a passkey or the extension, as today (§3.5, §6.6).

**Second**, for communities that turn the rule on: another administrator (or the operator) enrols the person's phone
as their step-up approver with a separate key, the console shows a code, Keyring shows what is being approved and for
which community, and the person approves with their fingerprint or face. The console already shows that code for
protected actions sent through its usual signing path (VTI #3017), so once a browser holds a console key and Keyring
is enrolled as approver, Keyring should be able to approve those actions with no VTI change (not yet run, 7.4A). Setting up signing this way needs two VTI changes: the community must offer the code for it, and a
person who holds an approver must be able to use it, or a step-up passkey, there. Today holding one shuts out their
console passkey and no code is offered for set-up; after the change the console passkey stays refused for them
(§1.1, §2.10, §2.11, §3.2, §6.4).

```mermaid
flowchart LR
    A["Another administrator invites this phone as approver"] --> B["Keyring: Use this phone to approve requests?"]
    B -->|Enrol| C["Console: Set up signing, shows a code"]
    C --> D["Keyring: Approve this in the community?<br/>Request: Set up console signing in a browser"]
    D -->|Approve| E["Console: signing set up"]
    D -->|Decline| F["Nothing approved"]
```
Setting up console signing with Keyring as approver (A): a code for set-up and the community accepting the answer are changes proposed to VTI (the console shows codes for other actions already), and no wallet has yet enrolled itself as an approver; the lab tests that first (§2.11, §3.2, §6.4, 7.4A).

![Screens 1–5: 1. Review, member portal; 2. Review, operator console; 3. Not signed in, unknown audience; 4. Approve a community's request; 5. Let this browser sign for you](./wallet-sign-in-second-factor-plan/mockups/sheet.png)

Keyring's review step gains a "Signing in to" row, plus one line for the operator console; a sign-in for a part of the website Keyring doesn't know is refused; a new screen approves a community's request as the person's step-up approver; and a new step of the sign-in allows the browser's signing key (§6.1, §6.2, §6.4, §6.5).
Sources (SVG, generated from [`mockups.ts`](./wallet-sign-in-second-factor-plan/mockups/mockups.ts)):
[1 Review, member](./wallet-sign-in-second-factor-plan/mockups/01-review-member.svg) ·
[2 Review, admin](./wallet-sign-in-second-factor-plan/mockups/02-review-admin.svg) ·
[3 Unknown audience](./wallet-sign-in-second-factor-plan/mockups/03-unknown-audience.svg) ·
[4 Approver request](./wallet-sign-in-second-factor-plan/mockups/04-approver-request.svg) ·
[5 Console key](./wallet-sign-in-second-factor-plan/mockups/05-console-key.svg)

Assumed in these mockups: the header title of screens 1 to 3 and 5 is a `<title>` stand-in, because the screen's own title is the app's string ("Sign in") and the mockup kit has no token for it yet. "https://vtc.example", "Example Community" and "Ada" are sample data; the grey bars stand for the browser facts the screen already shows. Not drawn: the approver's loading state and results, its enrolment errors and the "Enrol as approver" screen, and the console-key refusal and result, whose copy is in §6.4 and §6.5 but which add no new layout; screen 5 shows no "Replaces" row because its sample replaces no key; the website's own pages, which are VTI's (§6.3, §6.4).

The community, not the member's agent, decides whether a passkey is needed, per part of the website, and checks the passkey on its own website. The sign-in messages between phone and community do not change for the second
factor; B adds `ext` members to them. The plan proves a second factor on top of a wallet approval; it does not make a browser passkey a second device of the member's agent. **It does not claim that an administrator can set up console signing without the extension until VTI accepts a route for it**: the sign-in that carries the key (VTI-Q63) or the approver path (VTI-Q60, with VTI-Q62). Until then Keyring's approver answers only the step-ups VTI already hands off. For the first route, the lab claims only that the wallet-signed authorization is accepted; once the community's administrator rule is on, the sign-in no longer offers it (§1.2, §3.2, §3.6, §5.1).

**How it works underneath.** Keyring reads the audience the community already signs into the documents the phone verifies, so the phone needs no change at the member's agent (the VTA). As approver, Keyring reads a step-up link, fetches the request and the operation from the community, recomputes the binding between them, and answers with a statement signed by a separate approver key. For the console key, Keyring reads the key's terms only
from the community-signed second step of a sign-in the person is attending, and the member's VTA signs the
authorization the console then sends. Everything on the community's side (the passkey step, the rule, the lower starting level, the check on every request, the passkey allowance, console keys and the approver path for them) is written up for VTI in its own design note, which this plan hands upstream and then proves in our lab with the phone (§3.2, §3.3, §7.2, §7.3, §10.2).

```mermaid
sequenceDiagram
    participant B as Browser
    participant K as Keyring
    participant V as Member's VTA
    participant C as VTC
    B->>C: auth/oob/request with audience
    K->>C: claim
    C-->>K: step 1, signed, admin audience in ext
    K->>V: sign identify
    K->>C: prove
    C-->>K: step 2, signed, repeats step 1's ext
    Note over K: shows "Signing in to"
    K->>V: sign grant through vault/sign-trust-task
    K->>C: respond with grant
    B->>C: redeem
    C-->>B: session at aal1 when the rule needs a passkey
    B->>C: second-factor start and finish with passkey
    C-->>B: session raised to aal2, every route open
```
The sign-in ceremony: Keyring's new part is the audience on the phone; the lower starting level, the passkey step and the gate are the VTI note's; the `auth/oob` messages are unchanged (§2.1, §3.1, §3.3).

```mermaid
sequenceDiagram
    participant B as Console in a browser
    participant K as Keyring
    participant V as Member's VTA
    participant C as VTC
    B->>C: a signed console act
    C-->>B: step-up needed, with a hand-off link
    Note over B: shows the link as a QR code, VTI 3017
    K->>C: auth/step-up/requests/show
    C-->>K: signed approve-request and the operation
    Note over K: recomputes boundTo, shows the request
    Note over K: approver key signs the attest statement
    K->>V: sign approve-response as the person
    K->>C: approve-response with approverSigned
    B->>C: the same document again, after continue
    C-->>B: done
```
Keyring as approver: Keyring reaches the request only through the link the console shows, and its approver key is separate from the person's own. Expected to work today for console acts sent through `postSignedWithStepUp` once the browser holds a console key (not yet run, 7.4A); for setting up signing the community must first offer the link (§2.11, §3.2).

```mermaid
sequenceDiagram
    participant B as Console in a browser
    participant K as Keyring
    participant V as Member's VTA
    participant C as VTC
    B->>C: auth/oob/request, admin audience, console-key terms in ext
    K->>C: claim, then prove after the match number
    C-->>K: step 2, signed, repeats the terms
    Note over K: shows the key, then Allow signing
    K->>V: sign the grant and authorize/0.1 as the person
    K->>C: respond with the unchanged grant, authorization in respond's ext
    B->>C: redeem
    C-->>B: session, authorization in ext
    Note over B: checks the subject is the one it recorded
    B->>C: auth/signing-key/enroll with the authorization
```
B, the console key in the sign-in: the terms travel in community-signed documents, the grant is unchanged, and the authorization, valid for minutes, goes back only to the browser that redeems this sign-in; the `ext` members are proposals to VTI (§3.5, VTI-Q63).

**How we'll know it works**

| Claim | Proved by | Runs where | Status |
|---|---|---|---|
| Keyring shows the audience and refuses an unknown or changed one | jest, `oobSignIn.test.ts`, `oobSignInAgent.test.ts`, `SignInScreen.test.tsx` (§7.1, §8.1) | CI | Planned |
| Keyring shows a console key's terms only from a signed sign-in, refuses terms it can't allow, and signs exactly them | jest, `oobSignInAgent.test.ts`, `SignInScreen.test.tsx` (7.4B, §8.1) | CI | Planned |
| Keyring reads a step-up link, checks the binding, and answers as approver | jest, `approverStepUp.test.ts`, `ApproverStepUpScreen.test.tsx`, `approverEnrol.test.ts`, `triggerLink.test.ts` (7.4A, §8.1) | CI | Planned |
| The community side (gate, passkey step, allowance, console keys, approver path) behaves as designed | VTI's own tests, listed in the VTI note (§8.2) | VTI CI | Planned upstream |
| End to end on a community we control, with the phone, the rule off, on, and with an allowance | `e2e/run-signin-member.mjs --second-factor`, software passkey (§7.3, §8.3) | Lab | Not run |
| The wallet-signed authorization is accepted with the admin rule off; with it on, the sign-in carries no key terms and the extension's authorization is refused | By hand, emulator or phone, on a VTC carrying the change (7.4B, §8.3) | Lab, by hand | Not run |
| Keyring enrols itself as approver by redeeming an invite | By hand on today's VTC (7.4A, §8.3) | Lab, by hand | Not run; the VTC side needs no extension, by reading (§3.2) |
| Keyring approves a console act from the console's code, no extension | By hand on today's VTC and console, VTI #3017 (7.4A, §8.3) | Lab, by hand | Not run |
| Console signing set up with Keyring as approver, no extension | By hand, emulator or phone (7.4A, §8.3) | Lab, by hand | Not run |
| Console sign-in with the phone, then the console passkey | By hand with a virtual authenticator (§7.5, §8.3) | Lab, by hand | Not run |
| Real platform passkeys and security keys | By hand in Chrome (§8.3) | Lab, by hand | Not run |
| Device attestation from Keyring | Physical phones only; emulators cannot attest (§7.8) | Phones | Not run |
| The Farm behaves the same | Nothing yet; only once its VTC carries the change (§8.3) | Farm | Not covered |

**Where it stands:** Draft; nothing built. The VTI design note is open as a draft PR to VTI (#3019, 2026-12-03), from Brendan's own fork. The upstream questions are VTI-Q53 to VTI-Q60 and VTI-Q62 to VTI-Q64, carried as the note's open questions (VTI-Q56 as its VTA step-2 section; VTI-Q64, the host of the console's "Open it in your wallet" link, which does not open Keyring today, so the person scans the code); and VTI-Q61, outside the note, whether the member's VTA signs Keyring's step-up answer, invite redemption and key authorization as the person, answered yes by reading, with the lab run still to do as confirmation. Also settled by reading: the person sees one biometric prompt for an answer or a console-key authorization unless the member's VTA enforces a step-up rule on the signing call (then Keyring's step-up card comes first) or a consent rule (then the call is refused); an invite is tied to its community by the origins in the community's DID document, and refused when none matches; and Keyring could list and revoke the console keys it allowed, which stays deferred (§2.11, §3.2, §3.5, §7.2, §10, §11).

**Open decisions**

| Question | Recommendation | Who decides | By when, or what it blocks |
|---|---|---|---|
| Where does the first rule live? | In the community's configuration now, a consent-gated policy later: small and testable alone, though a configuration change is not consent-gated (§5.2) | Brendan, then VTI maintainers | Blocks 7.3 |
| How does someone get a first passkey once the rule is on? | An administrator's one-time allowance (portal) or invite (console), and passkeys bound before the rule still count, with the gap recorded by VTI; the alternative makes every member re-bind once (§5.2, VTI-Q55) | Brendan with VTI maintainers | Blocks 7.3's allowance leg, 7.5 |
| Which sign-in message versions to target? | The 0.3 set VTI deploys; move to 0.4 with the agent-connect work (§5.2) | Brendan | Blocks nothing here |
| The console in P1 or not? | P1, after B and then A, conditional on VTI's answers on the sign-in transport and the approver path (§5.2, VTI-Q63, VTI-Q60) | Brendan | Blocks 7.5 |
| How long may a key Keyring allows last? | At most 14 days, refused beyond that, with the console proposing the same; the alternative is the community's 30 days with revocation as the only limit (§5.2) | Brendan | Blocks 7.4B |
| How do B's terms reach the phone? | Inside an operator-console sign-in, the only route with a community-signed binding to a ceremony the person attends and a way back to the browser (§5.2, R7, VTI-Q63) | Brendan | Blocks 7.4B |
| When does the console ask for the key? | On the console's first sign-in when the browser has no key and no extension (one screen, one tap); from "Set up signing" otherwise, a second full sign-in (§5.2, §6.6) | Brendan | Blocks 7.4B |
| One approver key per community? | Yes: no correlation between communities, and a revoked key cannot be reused anyway (§5.2) | Brendan | Blocks 7.4A |

**Decisions made**

| Decision | Who | When | Why |
|---|---|---|---|
| Keyring answers console-key enrolment as a step-up approver | Brendan | 2026-12-03 | An approver bound by another administrator or the operator is evidence independent of the wallet, so it still works under the admin rule (§5.1 R6, §5.3) |
| B first, then A, for the console | Brendan | 2026-12-03 | B needs no change to enrolment and serves communities with the rule off, the default; A needs two VTI changes and is the route under the rule (§5.1 R6, §5.3) |
| The VTI note is staged on Brendan's own fork for internal review before the PR to VTI. Changed the same day: Brendan pushed the fork branch and opened it as a draft PR (#3019) after the review passes | Brendan | 2026-12-03 | The repository's convention for upstream contributions (§5.3, §7.2); the draft state keeps it from merging before maintainers have read it |

**Not doing:** no change to the sign-in messages for the second factor (B adds `ext` members); no second factor held by the member's agent; no change to the browser extension; no self-service approver enrolment in Keyring; no console-key terms signed from anything but a signed sign-in; no community-side design in this plan (it is the VTI note's) (§1.2, §3.2, §3.5).

---

<!-- plan-part: precision -->

> **Precision part: for implementers and agents.** Complete, exact and normative:
> implement from this part. Sections are numbered, and a bare `§n` means this
> plan's section n.

## 1. Scope, non-goals and baseline

### 1.1 Scope

1. Keyring names the part of the community's website a sign-in opens ("Member portal" or "Operator console") on the
   phone, from the community-signed documents it already verifies (§3.1).
2. Console signing for an administrator with Keyring and no browser extension, in two P1 steps, in this order:
   - **B, first:** Keyring signs `auth/signing-key/authorize/0.1` terms for this browser's console key, carried inside
     an operator-console sign-in the person is attending (§3.5, 7.4B). `enroll/0.2` accepts it today in place of a
     passkey; the transport needs a VTC change (VTI-Q63). It serves communities whose admin rule is `"none"` (the
     default); under the admin rule the VTC does not offer it (step 1 and step 2 carry no terms), because it is
     wallet-only evidence (VTI-APV-016, §3.6).
   - **A, second:** Keyring as the administrator's step-up approver, answering an operation-bound step-up with
     `approverSigned` evidence from a hand-off link (§3.2, 7.4A), for communities that turn the admin rule on. It needs
     VTI to offer the approver path for console-key enrolment (VTI-Q60) and to accept there the approver or a step-up
     passkey from a person who holds one (VTI-Q62); their console passkey stays refused.
3. Handing the community-side design to VTI as a design note in VTI's own format, and keeping the dependency contract
   between it and Keyring (§3.3, §10.2).
4. Proving the whole sign-in, phone included, on our lab stack once the community side exists (§7.3, §7.5).
5. Keyring's parts of the later hardening (P2): passing step 2 to the VTA, a decline grant, device attestation, and
   UV-key re-enrolment under current-factor proof (§3.4).

### 1.2 Non-goals and non-claims

- **No change to the `auth/oob` messages for the second factor.** The audience stays a VTI extension member (§5.1,
  R4). B adds proposed `ext` members to the request, step 1, step 2, `respond` and the redeem answer (§3.5); it adds no
  document, version or grant member.
- **No second VTA-held factor.** A browser passkey is a credential at the community, not a VTA device (§5.1, R3).
- **Keyring does not take part in the second factor.** Its role ends at the `respond` answer `approved`
  (`oobSignInAgent.ts:567-571`); the passkey ceremony runs in the browser on the community's origin (§2.4).
- **The community-side design is not in this plan.** The rule, session minting, the member second-factor routes, the
  gate, the console's second factor and console keys, the policy purpose, specification text, the VTA's P2 changes
  and device-bound administrator passkeys are VTI's design note (§10.2). This plan restates only the contract Keyring
  and its lab proof depend on (§3.3).
- **The browser extension is not changed.** It already shows the audience (§2.5).
- **This plan does not claim the console is usable after an extension-free wallet sign-in** until VTI accepts a
  route for it: the sign-in that carries B's authorization (VTI-Q63, §3.5) or the approver path for console-key
  enrolment (VTI-Q60, §3.2). Today neither exists, and A does not cover console-key enrolment (§2.10).
- **B's lab proof claims only that the wallet-signed authorization is accepted.** It claims no factor beyond the
  wallet's: `verify_authorization` carries and checks no user-verification or factor evidence (§2.10).

### 1.3 Baseline

| Repository | Commit read | Note |
|---|---|---|
| keyring-wallet | `7c0756187` (`origin/main` `11ccf236c` + CODEOWNERS) | working tree, branch `docs/wallet-sign-in-second-factor-plan` |
| verifiable-trust-infrastructure (VTI) | `origin/main` `45acd345d` (2026-12-03): `837dd4c61` plus #3014 (dependencies, test harnesses and two `pnm-cli` files nothing here cites), #3016 (`vta-service/src/routes/auth.rs` only, the VTA's passkey login, §2.6) and #3017 (the console's phone hand-off: `vtc-service/admin-ui/src/` `lib/bound-step-up.ts`, `lib/signed-act.ts`, `components/StepUpHandoff.tsx`, `pages/SetupSigning.tsx`, their tests, the console's access guide, the service's agent guide and a census test; this plan's §2.11). No VTC Rust source changed, so every `vtc-service/src` line cited at `837dd4c61` holds. `837dd4c61` differs from the earlier reading `38cc398b6` (`5ba0b979e` plus #3013, which changes only `admin-ui/src/pages/SetupSigning.tsx` and its test) only in `vta-sdk` files nothing here cites | the VTI note is measured at `45acd345d`, as are §2.10, §2.11, §3.5, §3.6 and the console-key and approver facts in §3.2; the rest of §2 was read at `38cc398b6`. Keyring's pin `97fda9813` (`vta-service-v0.84.0`, what the Farm runs) differs only in lines unrelated to these files' sign-in and session code |
| dtgwg-vti-spec | `origin/main` `1704728` | requirement texts in §4 |
| dtgwg-trust-tasks-tf | `origin/main` `122ebe23a` | `specs/auth/oob/` |
| vta-browser-plugin | `origin/main` `8d7d9bd`, read in `/srv/dev/code/seas/vta-browser-plugin` | prior art for the audience. The `external/vta-browser-plugin` clone is checked out at `43e2cc7`, which predates `packages/core/src/vtc/oob-sign-in.ts`; its pin (`bf92427`) has the file, but its lines were not compared with `8d7d9bd`. The approver-key store (§3.2) was read with `git show` at the pin `bf92427` and at `origin/main` `de43213`; the working tree at `43e2cc7` is behind its pin, so `setup-external.mjs` is rerun before anyone reads it |

Every `file:line` is at these commits. VTI paths are relative to the VTI repository root; Keyring paths under
`packages/core/src/modules/trust-tasks/` are written from that folder (`module/…`, `screens/…`, `__tests__/…`).
Upstream source was read by commit (`git show <commit>:<path>`) in sibling clones under `/srv/dev/code/seas/`, not in
the pinned `external/` clones the repository `CLAUDE.md` ("OpenVTC/TSP upstream clones") asks for: VTI, dtgwg-vti-spec,
dtgwg-trust-tasks-tf and vta-browser-plugin each at the commit in the table. dtgwg-vti-spec has no `external/` clone.
The pins were not advanced for this plan: `scripts/openvtc/PINS.json` holds VTI at `97fda9813`, dtgwg-trust-tasks-tf
at `2a66a0351` and vta-browser-plugin at `bf92427`; the `external/dtgwg-trust-tasks-tf` clone is checked out at
`bdae1cf9`, behind its pin, and has no `specs/auth/oob/`.
The commits are named so every citation can be reproduced. A step that builds on an upstream line re-reads it at the
pin current when the step starts, or advances the pin first (`scripts/openvtc/README.md`).

## 2. Current state

### 2.1 How a wallet sign-in runs today

1. The browser shows a trigger link (`auth/oob/request`), whose `ext["org.openvtc.session"].audience` is `"member"`
   (default when absent) or `"admin"` (`vtc-service/src/member_portal/oob.rs:58-112`, `SessionAudience::from_ext`
   at :84; the SPA sets it in `vtc-service/admin-ui/src/members/oob.ts:289`, and `pages/Login.tsx:396` passes
   `audience="admin"`).
2. Keyring reads the link (`module/triggerLink.ts` `readTrigger`), checks its own membership records, resolves the
   VTC DID and claims (`module/oobSignIn.ts` `claimSignIn` :542) with a throwaway Ed25519 `did:key` `K_a` (:356),
   claim 0.2 then 0.1 (:567-584). It checks step 1 in `answerProblem` (:501-531; not exported; it returns a reason
   string and `claimSignIn` throws `badAnswer`, :595). **It never reads `ext`.** For the `admin` audience the VTC puts
   the audience in step 1's **payload** `ext` (`vti-oob-server/src/tasks.rs:629-635`; the request's at :461) and
   builds step 2 from step 1 as stored (:827-829). A `member` sign-in carries no `ext` at all (:630-631).
3. The person types the two-digit number. The VTA signs `identify/0.1` as the persona through
   `vault/sign-trust-task/0.2` (`module/oobSignInAgent.ts` `identifyAndProve` :376, `signedByAgent` :279); Keyring
   sends `prove` 0.3 (stepping down to 0.2, 0.1) under `K_a` and receives step 2.
4. Keyring checks step 2 in `step2Problem` (:330-363): the VTC's `assertionMethod` proof, thread, recipient, step 1's
   `requestId/service/origin/purpose` repeated, deadline, `sessionKey`, `identifiedAs`, `signingScope`. It does not
   compare `ext`.
5. The review screen (`screens/SignIn.tsx` :685-750) shows Website (the portal origin), community, "Signing in as",
   the reported browser facts and the signing scope. **It does not show the audience**: a console sign-in and a portal
   sign-in look the same.
6. "Approve" builds the grant (`approveSignIn` :469; `contextDigest` = digest of the whole of step 2, :478-496), signs
   a `task-consent/decision/0.2` with the phone's UV key, and asks the VTA to sign the grant through
   `vault/sign-trust-task` with `ext["org.openvtc.uv-consent"]` (:500-525). Step 2 itself is not sent to the VTA
   (`module/VtaClient.ts:2231-2249` carries `entryId`, `unsignedEnvelope`, `ext`).
7. The VTA's gate (`oob_sign_in::authorize`, `vta-service/src/operations/vault/oob_sign_in.rs:520`) reads only the
   grant payload. It does not receive step 2, so it cannot check `contextDigest` against it.
8. Keyring sends `respond` under `K_a` (:548). The browser then calls `redeem`.
9. "Decline", "Cancel" and leaving the screen send `auth/oob/cancel/0.1` signed by `K_a` (`cancelSignIn`,
   `oobSignIn.ts:615-624`), because the VTA cannot sign a declining grant (§2.6).

### 2.2 What the community does after `respond`

`redeem` mints an `aal2` session for either audience today, and no VTC route checks a session's level. The full
account (mint sites, passkey keyspaces, the console's existing step-up, the missing member step-up, console keys,
the policy engine, webauthn-rs) is the VTI note's "Where things stand" section, measured at `38cc398b6`; it is not
repeated here (§10.2).

### 2.3 Where the second factor lives

In the browser, on the VTC's origin, against a credential the VTC holds: no Keyring code is involved. The portal and
the console share one origin and one SPA (`vtc-service/admin-ui`), with separate cookies, keyspaces and token
audiences (`oob_tasks.rs:355-360`; `member_portal/mod.rs:15-28`, the module's own account of the `VTC-member`
token audience, the `member_sessions` and `member_passkeys` keyspaces and the `/v1/member` cookies; constants at
:47-50).

### 2.4 Keyring after `respond`

No Keyring code sends or reads `redeem`; the browser does. Keyring's part ends when `respond` answers `approved`
(`oobSignInAgent.ts:556-571`).

### 2.5 The browser extension (prior art)

`vta-browser-plugin` `packages/core/src/vtc/oob-sign-in.ts` reads `OOB_SESSION_EXT = "org.openvtc.session"` with
`sessionAudienceOf` (:81-102), refuses an unknown audience in step 1 (:664), requires step 2's audience to equal step
1's (:699), and says "Operator console" (`packages/extension/src/sign-in-view.tsx:1028`, also :63). Its
`sessionAudienceOf` returns `undefined` for an `org.openvtc.session` member with no `audience` (`oob-sign-in.ts:101`),
and the VTC refuses that request (`member_portal/oob.rs:94-96`). It does not pass step 2 to the VTA and does nothing
about a second factor.

### 2.6 VTA facts Keyring's P2 steps meet

- **UV-key replacement.** `heartbeat_device_checked` (`vta-service/src/operations/device.rs:278-408`) asks for proof
  by the current UV key only for `vtaPin` (:344-357); VTI documents the gap in
  `docs/02-vta/wallet-sign-in-uv-keys.md:201-208`. Keyring's re-enrolment after a lost UV key
  (`oobSignInAgent.ts` `enrolUvKey`, :666-688) relies on that today.
- **Audience in the VTA's own prompt.** `RemoteAsk` (`oob_sign_in.rs:431-441`) carries origin, device, persona and
  expiry, and `sign_in_summary` (`trust_tasks/vault.rs:1889-1896`) names origin, device and expiry; neither names the
  audience, and the VTA never receives step 2. This is
  the prompt the extension's remote approval shows, not Keyring's own screen.
- **Decline.** `GrantFields` has no `decision` (:151-180) and `authorize` always requires an `Approve` UV decision
  (:596-614, :847); the VTC accepts a decline (`vti-oob-server/src/tasks.rs:1003-1006`, :1117-1119).
- **Attestation.** The VTA stores `attestation` unverified (`vta-sdk/src/protocols/device_management.rs:170-189`).
- **VTA passkey login (VTI-SES-007, #3016, `67bf10146`, in `45acd345d`).** `POST /auth/passkey-login/start` now
  answers every DID of an allowed method with a challenge while the WebAuthn service is on (403 otherwise,
  `vta-service/src/routes/auth.rs:66`, :74-88) and stores a session only for an enrolled one, and `finish` answers every refusal before the
  assertion verifies with one message, "authentication failed" (`vta-service/src/routes/auth.rs`). Nothing in this
  plan uses the VTA's passkey login: the portal second factor is a VTC ceremony on the member's authenticated session
  (the VTI note's §4.3 there), whose `no_second_factor` answer reaches only that member, so it is no unauthenticated
  enrolment oracle. 7.3's lab proof does not touch the changed route.

### 2.7 Specification versions

On dtgwg-trust-tasks-tf `122ebe23a`, `specs/auth/oob/` holds: cancel 0.1; claim 0.1–0.3; identify 0.1–0.2; prove
0.1–0.4; grant 0.1–0.4; respond 0.1–0.4; redeem 0.1–0.3; request 0.1–0.3; `_shared` 0.1–0.2. Every newest version
came from `deviceEnrol` (tf #1386, merged 2026-11-26). No document has an audience member: `Service` is `{did, name}`
with `additionalProperties: false` and `OobPurpose` is closed `login|deviceEnrol`. VTI's VTA signs only
`identify/0.1` and `grant/0.3` (`oob_sign_in.rs:304`). Keyring speaks claim 0.2→0.1, identify 0.1,
prove/grant/respond 0.3→0.2→0.1, cancel 0.1 (`oobSignIn.ts:37-60`).

### 2.8 Existing tests

- Keyring (`__tests__/`): `oobSignIn.test.ts` (15 cases), `oobSignInAgent.test.ts` (47), `farmSignIn.test.ts` (18),
  `SignInScreen.test.tsx` (64), `signInFirstFrame`, `signInIdentities`, `signInScanNavigation`,
  `signInStepsCommunity`. e2e: `e2e/run-signin-member.mjs` (Android emulator against a real VTC, browser half
  `e2e/openvtc/signinPortal.js`; asserts approved, member DID, `amr` has `uv`), `e2e/run-signin-unjoined.mjs`, gate
  legs `e2e/gate/legs/signin.sh`, `signin-ios.sh`.
- `/srv/dev/scratch/2026-11-19-bam-signin-report.md`: against a prebuilt VTI VTC every run stopped at the claim (an
  `http` public-URL host problem), so that report proves nothing past the claim; the lab proof is the gate's sign-in
  leg.

### 2.9 Keyring's step-up answers today

`module/stepUp.ts` answers only step-ups issued by the person's own VTA on the phone's own session: `stepUpRequestOf`
(:149-194) turns down a request bound to one operation (`boundTo` with no `sessionId`, :169, reason `boundStepUp`,
:131), one not from the linked agent (:172), and one whose `accepts` lacks `didSigned` (:178-179).
`approveResponsePayload` (:204-216) always sends `evidence: { kind: 'didSigned' }`. Its only caller is `VtaClient.ts`
(:1679, :1855-1878). The consent prompt is `screens/StepUpAskHost.tsx`, above the tabs. No Keyring code reads a
step-up hand-off link, calls `auth/step-up/requests/show/0.1`, holds a step-up approver key or sends
`approverSigned`. Keyring's trigger-link reader (`module/triggerLink.ts` `KEYRING_TRIGGER_CONFIG`, :141-167) knows
the `sign-in` and `vta-claim` flows only.

### 2.10 Console-key enrolment today

Read at VTI `837dd4c61` and re-read at `45acd345d` (unchanged). A console key is a delegation "console key `K` may act as admin DID `D`" with the `console`
scope and no role of its own (`vtc-service/src/acl/console_key.rs:1-40`); the identity's ACL row is read fresh on
every document, and the key does not depend on the session (`admin_signer` never consults `sessions_ks`, :42-43). It
lasts the requested `expiresAt` or, when none is requested, 30 days (`capped_expiry`, :354-359, `MAX_LIFETIME_DAYS`
:86); an identity holds at most 5 (`MAX_ACTIVE_PER_IDENTITY`, :91). The console's own enrolment sends no `expiresAt`,
so a console key lasts 30 days (`admin-ui/src/lib/console-keys-api.ts:242-258`), and the console offers renewal in its
last 5 days (`RENEW_WITHIN_MS`, :55).

`auth/signing-key/enroll/0.2` takes one of two kinds of evidence:

1. **A passkey step-up** (`request_for_enrolment`, `acl/bound_step_up.rs:706-779`). It accepts `webauthn` only: "listing
   the identity's step-up approvers would be exactly the oracle this request is built not to be" (:716-718); it lists
   no approvers (:759) and mints no hand-off (:769), and `approve_with_statement` refuses an approver statement for it
   (:1220-1225). **So A does not cover console-key enrolment today.** The request offers every registered console
   passkey (`get_all_passkeys`, :734), never a step-up passkey; and `approve()` refuses a session passkey from a subject
   who `holds_dedicated_factor` (a live approver or a step-up passkey, :496-505) with
   `AssertionInvalid("credentialNotAccepted")` (:1127-1134). **So once a person holds an approver or a step-up
   passkey, the passkey route to console signing is closed**, and only an authorization remains. This was read, not
   run: VTI's enrolment tests (`vtc-service/tests/it/signed_step_up.rs:932-1442`) never bind an approver or a step-up
   passkey first. Whether it is intended is not shown in code or docs: the comment at :1121-1126, above the check
   (:1127-1134), calls it unreachable through this door, reasoning from `factors_of` (:475-494), which the enrolment path does not use; the
   factor rule's stated purpose (:466-474) is step-up. VTI-Q62 asks.
2. **An authorization**: `authorize/0.1` terms signed by the identity, carried as `authorization`
   (`trust_tasks/signing_key_tasks.rs` `handle_enroll` :229-506, `verify_authorization` :516-581). The VTC checks its
   type (:533); `issuer == identityDid` (:538); its own freshness window and recipient (this VTC's DID), unexpired
   (:543-556); that its payload equals the enrolment's payload without `authorization`, as RFC 8785 canonical JSON of
   both as received (:557-566), so `signingKeyDid`, `identityDid`, `scope`, `expiresAt`, `deviceLabel` and `replaces`
   all match; a proof by the identity over the document as received (:568-573), not by a delegated console key
   (:575-579); and single use by `id` ("already been used", :397-416). The enrolment itself is signed by the new key
   (:248-257), rate-limited (10 per identity, 5 per key, 120 overall per 10 minutes, :92-98), needs administrator
   standing (:335-349) and respects the cap (:375-396). **No user-verification or factor evidence is carried or
   checked.** Today the console makes one only through the extension, in the same browser
   (`admin-ui/src/lib/wallet.ts:381-399`, `console-keys-api.ts:262-272`), and `cnm access authorize-key` writes one to a
   file for the key's holder (`cnm-cli/src/access.rs:260-300`); an authorization for another key is usable for 1 hour
   (`AUTHORIZATION_VALID_MS`, `console-keys-api.ts:310`).

The `auth/oob` sign-in already gives a phone-to-browser channel the person attends: a two-digit match number
(`vti-oob-server/src/util.rs:22-25`), and a VTC-signed step 2 that names the browser's key as `sessionKey` and the
requester's browser, OS, location and `sameNetwork` (`vti-oob-server/src/tasks.rs:837-846`). The redeem answer carries
an `ext` (the audience, :1459-1463), but nothing passes anything from the grant to `redeem` today. The sign-in's
`signingScope` is not a console key: the console offers none (`trust_tasks/oob_tasks.rs:286-291`), and it is a
session-bound browser-key delegation (`member_portal/delegation.rs`).

### 2.11 The console's phone hand-off (VTI #3017)

Since VTI `45acd345d` (#3017) the console shows a step-up hand-off for a phone wallet. For every act it sends through
`postSignedWithStepUp` (`vtc-service/admin-ui/src/lib/signed-act.ts:93`), when the request neither accepts `webauthn`
with options nor names an approver the extension can answer (`answerableAtAll`, :107; `lib/bound-step-up.ts:232-263`)
and the refusal carries
`details.stepUpHandoff` (minted only for a subject with a live approver, `acl/bound_step_up.rs:607-625`), the
confirmation shows the `step-up` link as a QR code and an "Open it in your wallet" link
(`admin-ui/src/components/StepUpHandoff.tsx`, title "Approve in your wallet", button "I've approved it — continue",
`signed-act.ts:60-69`). The link is
`https://link.trustoverip.org/t#_from=<community DID>&_id=<handle>&_exp=<epoch seconds>&_type=/vti/flow/step-up/0.1`:
`&`, `=`, `#` and `%` of the DID percent-encoded, the handle 22 to 86 base64url characters, `_exp` the hand-off's
expiry capped at 300 s from now, and `_type` in the path form resolved against the link's host
(`admin-ui/src/lib/bound-step-up.ts:148-154`, :186-216, byte for byte as `vtc-client/src/step_up.rs:50-76`). "Continue" sends the
identical document again; a re-send that finds no approval is refused with a fresh step-up and hand-off and the console
shows the new code (`handOffToWallet`, `signed-act.ts:127-145`). The console never answers on this path.

What it does not cover:

- **Console-key enrolment.** `enrolThisBrowser` sends the enrolment through `postSignedWithStepUp`
  (`admin-ui/src/lib/console-keys-api.ts:275`), but `request_for_enrolment` mints no hand-off (§2.10), so the console
  falls back to its guidance. The setup page's new sentence, "If you signed in with your wallet and your step-up
  approver is in your wallet app, the confirmation shows a code to scan with it instead"
  (`admin-ui/src/pages/SetupSigning.tsx:106-108`), does not hold for enrolment today, and #3017's test of the path
  (`admin-ui/src/lib/signed-act.test.ts`) uses an `enroll/0.2` refusal with `approverSigned` and a hand-off that the
  VTC does not send. **So an administrator whose only factor is an approver on a phone, with no extension and no
  passkey, still cannot set up console signing; they can take every other `postSignedWithStepUp` act from the phone
  once a console key exists in that browser** (enrolled earlier, or authorized by the extension or
  `cnm access authorize-key`).
- The git-namespace screens (`admin-ui/src/plugins/repos/actions.ts`) and the step-up passkey screens run their own
  step-up flows and show no hand-off (#3017's commit message).
- Enrolling an approver: "Enrolling a phone approver still needs the wallet to redeem the invitation itself" (#3017's
  commit message; §3.2).
- A request that accepts `webauthn` with options takes the passkey path, not the code, whatever the browser holds.
- **Tapping "Open it in your wallet" on the phone does not open Keyring.** Keyring's app links cover two hosts only:
  iOS `applinks:wallet.asml.berkmancenter.org` and `applinks:witness.asml.berkmancenter.org`
  (`app/ios/AriesBifold/AriesBifold.entitlements:5-11`); Android verified `https` filters for
  `wallet.asml.berkmancenter.org` (`/invite`, `/i/`) and `witness.asml.berkmancenter.org` (`/connect`)
  (`app/android/app/src/main/AndroidManifest.xml:79-93`), and the schemes `didcomm`, `keyring`, `did`,
  `vetting-ticket`, `openid-credential-offer` and `web+interaction` (:50-77; iOS registers the same six schemes,
  `Info.plist:23-56`). Neither names
  `link.trustoverip.org`. That host also had no DNS record when looked up from this machine on 2026-12-03, so it
  serves no association file that could name Keyring, and a tap opens a browser on a host that does not resolve.
  Keyring cannot fix this alone: an app link for a host needs that host to publish the app's identifiers (VTI-Q64).
  Were the link to reach Keyring (scanned, pasted, or by the `keyring:` alias scheme, `module/triggerLink.ts:144`),
  today it is claimed as a trigger link (`module/vtiLinks.ts:131`), and the reader refuses its `_type` as
  `unknown-flow` (`module/triggerLink.ts:556-564`), whose words ask the person to update the app (:203): the routed
  trigger flows are `sign-in/0.1` and `vta-claim/0.1`, plus `shared-connect` behind its switch (:141-176;
  `vtiLinks.ts:708-721` opens `SignIn`, `VtaClaim` or `SharedConnect`). So the console's code is read with Keyring's
  scanner; 7.4A adds the `step-up` flow and its route.

## 3. Design

### 3.1 The audience on the phone (Keyring)

- **Parse.** A new pure function `signInAudienceOf(ext: unknown): 'member' | 'admin' | undefined` in
  `module/oobSignIn.ts`, matching the extension's `sessionAudienceOf` and the VTC's `SessionAudience::from_ext`:
  - `ext` absent or `null`, or `ext["org.openvtc.session"]` absent → `'member'` (every member sign-in, and older
    VTCs);
  - `ext` present but not an object → `undefined` (as the extension, `oob-sign-in.ts:94-97`);
  - `org.openvtc.session` an object with `audience === 'member'` → `'member'`, `'admin'` → `'admin'`;
  - anything else → `undefined`: `org.openvtc.session` present with no `audience`, another string, a non-string, or
    `org.openvtc.session` not an object (the VTC itself refuses a request whose member has no `audience`,
    `member_portal/oob.rs:94-96`).
- **Where it is read.** The **payload** `ext` of each document (`answer.payload.ext`), where the VTC puts it
  (`vti-oob-server/src/tasks.rs:633-635`), not an envelope member.
- **Step 1.** `claimSignIn` (:542), after `answerProblem` passes, checks `signInAudienceOf(step1.payload.ext)`; when it
  is `undefined` it sends `cancelSignIn` (best effort, as for other refusals) and throws the new failure
  `unknownAudience`. (`answerProblem` is not exported and only returns a reason string that becomes `badAnswer`, :595,
  so the new failure needs its own check.) `ClaimedSignIn.audience` (type at :424) carries the result.
- **Step 2.** `step2Problem` (`oobSignInAgent.ts:330`) returns a reason (so `badAnswer`) when step 2's audience
  differs from `claimed.audience` (an unknown step-2 audience also differs). `identifyAndProve` copies it to
  `ProvedSignIn.audience` (type at :147).
- **Binding.** Both documents carry the VTC's `assertionMethod` proof, which Keyring already verifies, and step 2 is
  bound into the grant by `contextDigest` (the digest of the whole of step 2, `ext` included), which the VTC checks at
  `respond`. So the audience the phone shows is the one the session will be minted for. No VTA change is needed.
- **Show.** §6. `farmSignIn.ts` has its own claim path and does not use `answerProblem`; it is not changed (the Farm
  sign-in targets a VTA, not a VTC portal).

### 3.2 Keyring as an administrator's step-up approver (A, P1, after §3.5)

**Conditional:** the VTC accepts `approverSigned` for console-key enrolment and offers a hand-off for it only once
VTI adopts the VTI note's item 4 of §4.5 there (VTI-Q60). Today `request_for_enrolment` accepts a passkey only and mints no
hand-off, by design (VTI `vtc-service/src/acl/bound_step_up.rs:712-718`, :769, :1220-1225; §2.10), so A does not cover
console-key enrolment today. Because binding an approver also closes the passkey route to console signing (§2.10),
the same item of the note proposes that an enrolment request accept that person's approver **or** a step-up passkey;
a console (session) passkey of someone who holds a dedicated factor stays refused (`credentialNotAccepted`). The
request then lists every step-up passkey credential id to any requester, which reveals the community's step-up passkey
ids and their count, though not whose they are: a limit the note accepts (VTI-Q62). Keyring's half is built against the approver step-up that VTI has
implemented (`docs/05-design-notes/vtc-approver-step-up.md`) and is useful today for any operation-bound step-up a VTC
hands off: since VTI #3017 the console shows those hand-offs as a code (§2.11), so an administrator who already holds a
console key in a browser with no extension can approve every `postSignedWithStepUp` act from Keyring with no VTI
change. What A does not yet give is setting up console signing (§2.11).

- **The approver key.** Keyring generates and holds a separate Ed25519 `did:key` per community, never the Keyring
  identity: `check_distinct` (`acl/approver.rs:282-315`) accepts an Ed25519 `did:key` only (:287-289) and refuses the
  subject's own DID (:290), any console signing key (:293-298), a DID with an ACL row (:299-304) and any verification
  method of the subject's DID document (:305-312). It is held in Keyring's secure storage behind biometrics, as the UV
  key is (`module/uvKey.ts`), keyed by (community DID, subject DID), and never leaves the phone. One key per community
  is Keyring's choice, as it is the extension's (`packages/core/src/store/step-up-approver.ts:18-26`, read at the pin
  `bf92427` and at `de43213`), so two communities cannot correlate the person by it; the server does not require it.
- **Limits the person meets.** At most 5 live approvers per person per community (`MAX_PER_SUBJECT`,
  `acl/approver.rs:57`; a replacement is allowed at the cap, :346-357). A revoked approver is a tombstone and can never
  be bound again, to anyone ("an approver DID is bound to one subject, once", :31-33; `AlreadyBound`, :320). So
  Keyring never reuses a key: a lost or replaced phone means a new key and a new bind, with a new invite and claim code
  (§6.6), and Keyring deletes its local key when the person removes the community or the bind fails.
- **Enrolment.** Only by another administrator's invite (R2, `auth/step-up/approver/invite/0.2`) or the operator's
  offline invite (R4, `vtc admin enrol-approver`, `vtc-service/src/main.rs:457`). Both, and the new-administrator
  invite, mint **the same invite** through one minter, `mint_invite` (`step_up_approver.rs:435-486`), called from
  `issue_invite` (:502, R2), `invite_new_administrator` (:555) and `mint_offline_invite` (:619, R4), which still needs
  `redeem/start` and `redeem/finish`: they are sources of the invite, not a way round redeeming it. The invite is a console web URL,
  `{public_url}/admin/enrol-approver#token=…` (`vtc-service/src/step_up_approver.rs:79-80`, :475-478), plus a claim
  code the administrator passes on separately. The console shows both as text, with no QR code, and tells the
  administrator to send them by different channels (`admin-ui/src/plugins/members/StepUpApprovers.tsx:170-181`). A tap
  on the link on the phone opens the console's web page, which needs the extension, not Keyring: Keyring claims no VTC
  host (§2.11's app-link list). So Keyring takes the URL **by paste** (or by its scanner, if someone shows it as a QR
  code), recognised by its path `/admin/enrol-approver` and a fragment `token=sua_…`, a new link kind in
  `module/vtiLinks.ts` `keyringAgentLinkKind` (today such a URL is none of Keyring's kinds). **Which community, and
  where to send.** The invite URL is built on the VTC's configured `public_url` with a fixed path
  (`step_up_approver.rs:475-478`, `ENROL_PATH` :80), whatever the console's own mount or host. The `vtc-host`
  template writes the community's `TrustTaskHTTPS` (`{URL}{TRUST_TASKS_BASE}`), `SignInPortal`
  (`{URL}{SIGN_IN_PORTAL_PATH}`) and `VTCRest` (`{URL}{REST_PATH}`) entries from one `URL`
  (`vta-sdk/templates/vtc-host.json:89-105`), and the setup wizard (whose inputs `vtc setup --from` builds the same way, `vtc-service/src/setup/from_toml.rs:255`,
  as the lab stack does, `scripts/openvtc/local-vti-stack/up.sh:537`) passes `public_url` as that `URL` (`vtc-service/src/setup/wizard.rs:518-522`,
  :1904-1910). The VTC checks its published `TrustTaskHTTPS` and `SignInPortal` against `public_url` at startup and
  warns on a mismatch, but not `VTCRest` (`vtc-service/src/did_self_check.rs:1-18`, :124-140). So Keyring matches the
  URL's origin to the origins of the `TrustTaskHTTPS`, `SignInPortal` and `VTCRest` entries in the DID document of each
  community in its membership records (the record holds the community and persona DIDs,
  `module/VtiCommunityStore.ts:46-56`; the document is resolved as `manifestOverRest` does, `module/vtiAgent.ts:2678`),
  and the community is the one whose entries match. It posts both redeem tasks to that community's
  `TrustTaskHTTPS` base plus `/trust-tasks`, as the sign-in does (`module/oobSignIn.ts:116`, `tasksUrl` :439), or, where the document has
  none, to `vtcRestUrl(VTCRest, 'trust-tasks')` (`module/vtiAgent.ts:3139-3141`), and never to the pasted URL's host;
  it stops if `redeem/start`'s `audience` is not that community's DID (`step_up_approver.rs:666`, :753-758).
  **Assumption:** the community's DID document carries its `TrustTaskHTTPS`, `SignInPortal` or `VTCRest` entries on
  the VTC's `public_url`, as every community set up by the wizard does; they differ only when an operator changes `public_url` without republishing the DID document, or the
  DID was minted from another template. **Fallback, same tier:** an invite whose origin matches no community's entries
  is refused with the copy in §6.4 and nothing is sent; the administrator redeems it in the console with the
  extension, as today. The lab leg confirms this; it is not the only evidence. It then asks for the claim code, then
  sends `auth/step-up/approver/redeem/start/0.1` and `/finish/0.1` signed by
  the subject's own DID (`trust_tasks/step_up_approver_tasks.rs:11-17`; `redeem_start`, `step_up_approver.rs:647-760`,
  `redeem_finish`, :766-895); the approver key's proof of possession is an attest statement with `purpose: "enrol"`
  and `boundTo` = the start's `enrollmentId`, over the start's challenge (:818), and `redeem/finish` carries the
  `approverDid` (:781). `redeem/start` is signed by the subject's own DID (a console key is refused, :660-662), names the invite by its token (`sua_…`), and checks
  the signer is the invited subject before the claim code (:693-696); the fifth wrong code voids the invite (:71,
  :697-733); the ceremony then lasts 300 s, capped by the invite's expiry (:74, :740); invites last 900 s by default,
  24 h at most (:76-78). **What the VTC needs, read, not run:** nothing that only the extension has. Both tasks arrive
  at `POST /trust-tasks`, the VTC's signed-document endpoint, which needs no session: the document's proof names the
  signer (`vtc-service/src/routes/mod.rs:1176-1184`); `redeem/start` needs the token, the claim code and a proof by
  the invited subject's own DID (:693-696, a console key refused at :660-662) and answers `enrollmentId`, `challenge`,
  `audience` and `expiresAt` (:753-758); `redeem/finish` needs, before that expiry, `enrollmentId`, `approverDid`, an
  optional `label` and the statement, proved by the same subject (:798; the statement at :823), and the statement must be an
  `auth/step-up/approver/attest/0.1` document whose `issuer` is that Ed25519 `did:key`, equal to `approverDid` and not
  the subject, with a fresh `id` (single use) and an `issuedAt` within VTI's acceptance window, proved by it for
  `authentication`, with `recipient` and `audience` the VTC DID, `purpose: "enrol"`, `subject`, the start's
  `challenge`, `boundTo` = `enrollmentId`, and `issuedAt` within the ceremony's lifetime (60 s skew)
  (`acl/approver.rs:528-620`); then `check_distinct` (above). The admin-ui page does the same through the extension
  (`admin-ui/src/lib/step-up-approvers.ts:229-260`: `walletSigned` asks the extension to sign as the subject through
  `window.vtaWallet.signTrustTask`, `lib/wallet.ts:381-396`; the statement comes from the extension's own approver
  key). The member's VTA signs both tasks as the persona through `vault/sign-trust-task` for
  `authentication` (VTI-Q61, answered by reading below). **What Keyring has:** `VtaClient.signTrustTask`
  (`module/VtaClient.ts:2231`), which the sign-in already uses to have the VTA sign as the persona
  (`module/oobSignInAgent.ts:279-320`); an Ed25519 `did:key` behind biometrics and a signer that puts a Data Integrity
  proof on a document from it (`module/uvKey.ts:70-78`, :131; `signWithSigner`, `module/oobSignIn.ts:344`, which the
  UV decision uses, `oobSignInAgent.ts:503-518`); and the `VTCRest` lookup and REST post pattern of `manifestOverRest` (`module/vtiAgent.ts:2678-2740`, an unsigned
  manifest read). **What Keyring lacks, all in 7.4A:** a store of approver keys
  keyed by (community DID, subject DID), as `uvKey.ts` is for its one key under fixed service names; the attest
  statement builder (`authentication`, as above); a post of a signed document to the VTC's `/trust-tasks`; the redeem client and its 300 s ceremony; the invite link kind
  and the Enrol screen (§6.4). No VTC or VTA change is needed. 7.4A's lab step runs it; until it passes, the fallback
  is the person redeeming in a browser with the extension instead, which binds the extension's key, not Keyring's,
  or staying on B or a passkey. Keyring offers no self-service enrolment (R3).
  Under the community's admin rule only an approver bound by the install claim (R1), another administrator's invite
  (R2) or the operator's offline invite (R4) counts: a stricter
  choice of the community, since VTI-APV-016 also accepts "a factor the subject already holds" (the binding records
  `enrolledVia`, `step_up_approver.rs:21-26`).
- **Reading a step-up link.** A new trigger flow `step-up` in `KEYRING_TRIGGER_CONFIG`, `typeBase`
  `https://link.trustoverip.org/vti/flow/step-up/0.1` (`spec/07a-links.md:578`), for the VTC's hand-off link
  (VTI-LNK-125: `_exp` required, at most 300 s). The console's link is
  `https://link.trustoverip.org/t#_from=<community DID>&_id=<handle>&_exp=<epoch seconds>&_type=/vti/flow/step-up/0.1`
  (§2.11): `_type` is the path form, which `module/triggerLink.ts` already resolves against the link's host (:424-430);
  `_from` is the community DID with `&`, `=`, `#` and `%` percent-encoded; `_id` is the handle (22 to 86 base64url
  characters); `_exp` is epoch seconds. The `step-up` flow sets `maxLifetimeSeconds: 300`, so the reader refuses a
  link whose `_exp` is past, or beyond 300 s plus its 60 s skew allowance (`module/triggerLink.ts:79-80`, :579-580),
  before any request. **Transport:** Keyring sends `requests/show/0.1` and later `approve-response/0.7` as signed
  Trust Task documents by `POST {endpoint}/v1/trust-tasks`, the VTC's signed-document endpoint
  (`vtc-service/src/routes/mod.rs:1176-1184`; `requests/show` has no REST route of its own, #3017's census test),
  where `{endpoint}` is the VTC endpoint in Keyring's membership record for the community the link's `_from` names;
  a `_from` with no such record stops with `not-in-records` (VTI-LNK-128). Keyring reaches the link by its own scanner
  (or a paste); `module/vtiLinks.ts` routes a `step-up` trigger link to `screens/ApproverStepUp.tsx` beside the
  `SignIn`, `VtaClaim` and `SharedConnect` routes (:708-721), so the same route serves a `keyring:` alias link. The
  console's "Open it in your wallet" link (`StepUpHandoff.tsx`) does not open Keyring when tapped (§2.11, VTI-Q64), and
  Keyring adds no app link for `link.trustoverip.org`. Keyring acts only for a community in its membership records
  (VTI-LNK-128), calls `auth/step-up/requests/show/0.1` with a throwaway key and the link's thread as
  `parentThreadId` (VTI-LNK-129, `spec/07a-links.md`; the handler is `step_up_handoff_tasks.rs:47`, its response
  :88-117), and stops with `step-up-gone` on an
  unanswerable handle. For an enrolment request Keyring does not expect its own approver DID in `approvers`: the VTI
  note proposes that list absent there.
- **Checking it** (VTI-LNK-130): the returned `approve-request/0.5` is verified as a Trust Task document signed by the
  community, addressed to the subject, which must be an identity Keyring holds for that community; `boundTo` is
  recomputed as `wire_digest` does (`acl/bound_step_up.rs:134`, domain tag `b"vtc/step-up/v1\0"`, with its NUL byte,
  at :105; `vti-common/src/task_consent/mod.rs:115-132`): SHA-256 over the tag, the 8-byte big-endian length and UTF-8
  bytes of the operation's type URI, the 8-byte big-endian length and bytes of its JCS payload, then the challenge's
  UTF-8 bytes with no length prefix; the result is the multihash `0x12 0x20` + digest, base58btc multibase (`z…`). A
  mismatch stops with `binding-mismatch`.
- **Showing it** (VTI-LNK-130 asks for the service's reason and the operation as returned): the screen in §6.4 names
  the community, the request's `reason`, the operation (for `auth/signing-key/enroll`, "Set up console signing in a
  browser", with its terms: `signingKeyDid`, `scope`, `expiresAt`, `deviceLabel`, `replaces`) and the identity. For an
  enrolment it also shows the key's fingerprint as in §3.5 and the line "Approve only if you started setting up
  signing just now, on a screen showing this signing key." (§6.4): an enrolment code is not bound to the page that shows it,
  and anyone can request an enrolment of their own key naming the person (item 4 of the VTI note's §4.5 there,
  "Not bound to the page's origin"). The fingerprint catches a mix-up, not a phishing page, which shows its own key's
  matching fingerprint; the VTI note therefore proposes that the VTC mint an enrolment hand-off only for an enrolment
  carrying an authenticated admin session for the identity. Everything shown comes from the `requests/show` answer,
  never from the link.
- **Answering** (VTI-LNK-131): after biometrics, the approver key signs `auth/step-up/approver/attest/0.1` with
  payload `purpose: "stepUp"`, `subject`, `audience` (the community DID), `challenge` and `boundTo`, and envelope
  `issuer` = the approver `did:key`, `recipient` = `audience`, a fresh `id`, `issuedAt`, `expiresAt`, and a proof with
  `proofPurpose: "authentication"` (tf `specs/auth/step-up/approver/attest/0.1/spec.md:89-90`). Keyring sends it as
  `evidence: { kind: "approverSigned", statement }` in `auth/step-up/approve-response/0.7` with `subject`,
  `challenge`, `decision: "approved"` and no `sessionId`, signed as the subject through the member's VTA
  (`vault/sign-trust-task`, the path `identify/0.1` takes, §2.1), with `VtaClient.signTrustTask` and the persona's
  vault entry as the sign-in uses them, and checked on return as `signedByAgent` checks the grant
  (`module/oobSignInAgent.ts:279-320`: the same document, JCS-equal, plus the persona's proof for
  `assertionMethod`). Read, not run (VTI-Q61): tf `approve-response/0.7` producer item 5b requires `issuer` and
  `payload.subject` to be the subject and a proof "with a verification method in the **subject's own** DID document,
  listed under its `assertionMethod` relationship", and forbids the approver's own key there; the VTA signs a
  `vault/sign-trust-task` envelope as the entry's principal, refusing an `issuer` that is not that DID
  (`vta-service/src/operations/vault/sign_trust_task.rs:136-146`), for the purpose its type decides, never the
  caller (:118-130): `assertionMethod` for a registry type whose slug is in `ATTESTATION_SLUGS`, which lists
  `auth/step-up/approve-response` (`vta-sdk/src/trust_task_proof/purpose.rs:122-150`), with the persona's
  `assertionMethod` key (`sign_trust_task.rs:166-182`); and the VTC holds an approve-response's proof to
  `assertionMethod` by a key the signer lists there (`vtc-service/src/trust_tasks/helpers.rs:203-224`) and its signer
  to `payload.subject` (`trust_tasks/step_up_response_tasks.rs:63-72`). The call meets the same gates as the
  sign-in's calls: the device's `SignTrustTask` capability, the entry's context and the VTA's step-up policy for this
  task (`vta-service/src/trust_tasks/vault.rs:1986-2031`); Keyring sends it, as the sign-in does, without waiting for
  consent (`module/VtaClient.ts:2242-2244`). The person's gesture is Keyring's own: the biometric prompt that
  releases the approver key. **What the VTA asks on top, read in its code:** its step-up policy is a rule in its policy
  store, read by one gate before every task, and only when `[policy] enforcement` is on
  (`vta-service/src/trust_tasks/policy_gate.rs:226-229`); enforcement is off by default
  (`vta-config/src/lib.rs:673-682`), and the boot-installed baseline allows every task
  (`vta-policy/policies/default.rego`), so with the defaults the VTA asks nothing and the person sees one biometric
  prompt. Only an operator rule returning `requireStepUp` for `vault/sign-trust-task`, with enforcement on, asks more:
  a session not yet at `aal2` is refused with `auth:step_up_required` and a step-up request addressed to the phone
  itself (`policy_gate.rs:274-283`; `trust_tasks/step_up.rs:1402-1450`). Keyring already answers that inline: its
  step-up card shows the VTA's reason, then the owner check runs, and the task is re-sent
  (`module/VtaClient.ts:1678-1683`; `module/vtaAgent.ts:3538-3568`). The session then stays at `aal2` for 15 minutes
  (`step_up.rs:643`), so the following calls on that VTA session in that window ask nothing more. A `requireConsent` rule on the task
  refuses Keyring's call at once, since it does not wait for consent. **Assumption:** the member's VTA runs without a
  step-up or consent rule on `vault/sign-trust-task` (the default, and the lab's: `up.sh:455-465` turns enforcement on
  for alice and bob, and the only rule written there is the approver rung's consent rule for `keys/export-secret`,
  `approver-setup.sh:19`); the person sees Keyring's one biometric prompt. **Fallback, same tier:** under a step-up
  rule, the step-up card and owner check come first, at most once per 15 minutes on one VTA session, within the time the community's
  request allows; under a consent rule the call is refused at once, no answer is sent, and the console's passkey or
  extension route remains. So
  Keyring needs no new VTA call and no VTA change for it. The
  approver key signs only the embedded statement, never the answer.
  "Decline" sends nothing, and the step-up expires unanswered (VTI-LNK-131).
- **Code.** A new `module/approverStepUp.ts` (reading, checking, answering), beside `stepUp.ts`, whose
  `stepUpRequestOf` keeps refusing `boundStepUp` on the agent path: a bound step-up arrives only through a hand-off
  link, never as a refusal of the phone's own task.

A ships after B (§3.5): B needs no change to `enroll` or `authorize`, while A needs VTI-Q60 and VTI-Q62 (so that a
person who holds an approver can use it there). A is the route that still works under the admin rule, because an
approver bound by the install claim, another administrator or the operator is evidence independent of the wallet
(§3.6). VTI #3017 does not change this order: it makes A useful for every other act today, but binding Keyring's
approver closes the passkey route to setting up and renewing console signing (§2.10), so a person who relies on A
before VTI-Q60 and VTI-Q62 needs B (or the extension) for the console key itself. B first gives the console key; A
then answers that browser's later step-ups by code.

### 3.3 The contract with the VTI note

Keyring's code does not depend on the community side: 7.1 ships whether or not VTI builds anything. Keyring's **lab
proof** (§7.3, §7.5) depends on these parts of the VTI note, by the names the note proposes (each name is a
proposal there, and the lab leg follows whatever VTI merges):

- With `[auth.second_factor] member = "passkey"` in the VTC configuration, `redeem` mints a member session at
  `acr = "aal1"` and stores `required_assurance = "aal2"` on it; with `"none"`, as today.
- `GET /v1/member/me` reports the session row's `acr` and `required_assurance`.
- `POST /v1/member/passkeys/second-factor/start` and `/finish` run a WebAuthn assertion over the member's portal passkeys
  (`user_verification: required`) and raise the row to `aal2`; a member with no portal passkey gets
  `403 {"error":"no_second_factor",…}`.
- Every other member route answers `403 {"error":"second_factor_required","requiredAcr":"aal2"}` below the rule,
  passkey registration included.
- Console (P1): under `admin = "passkey"` the existing `purpose: stepUp` ceremony raises the session; console-key
  enrolment by any wallet authorization (the extension's included) answers `secondFactorRequired` at enrol.
- Console key in the sign-in (P1, B, the VTI note's §4.9 there): an `admin`-audience `auth/oob/request` may carry
  the console key's terms in `ext["org.openvtc.session"].consoleKey`; the VTC repeats them in the payload `ext` of
  step 1 and step 2 (signed). It takes Keyring's `authorize/0.1` from the `respond` payload's
  `ext["org.openvtc.session"].authorization` (respond 0.3 has an `ext`; grant 0.3 is closed, "additionalProperties
  false", and signed by the VTA, so the grant is unchanged and the VTA does not carry it), holds it without acting on
  it, and returns it only in the `redeem` answer's `ext["org.openvtc.session"].authorization` to the browser that
  redeems that sign-in; the console then embeds it in its `enroll/0.2`. The VTC refuses at `respond` an authorization
  whose `expiresAt` is more than five minutes after the sign-in's decision deadline, and refuses at request time, with
  a declared refusal, a `consoleKey` whose `expiresAt` is beyond `MAX_LIFETIME_DAYS` (it does not cap it). Under
  `admin = "passkey"` it never puts `consoleKey` in step 1 or step 2. The console shows the key's fingerprint as
  Keyring computes it (§3.5), proposes an explicit `expiresAt` at most 14 days ahead (§5.2 decision 5), and, when the
  sign-in was started from "Set up signing" in a console already signed in, records its current subject first and,
  on a mismatch after `redeem`, does not enrol, signs out and says why. Member names are proposals (VTI-Q63).
- Approver (P1, A, the VTI note's item 4 of §4.5 there): every console-key enrolment request offers `approverSigned`
  and the step-up passkeys besides the console passkeys, and carries a hand-off handle; to a person who holds a
  dedicated factor it accepts that approver or a step-up passkey, never their console passkey (VTI-Q62); the console
  shows the code with #3017's hand-off message, beside "Use a passkey instead" and the key's fingerprint (VTI #3017
  shows a code only when the request accepts no `webauthn` with options, which an enrolment request never meets in a
  community with a passkey; in one with none, the request accepts only `approverSigned` and #3017 shows the code
  unchanged); the hand-off is minted only for an enrolment carrying an authenticated admin session for the identity;
  the console offers the extension's approver when `approvers` is absent (`lib/bound-step-up.ts:239-245` needs it
  listed today); an `approverSigned` answer from an approver bound by the
  install claim (R1), an invite (R2) or offline (R4) enrols the key, and under `admin = "passkey"` a self-service one
  answers `secondFactorRequired`.
- Portal allowance (P0, the VTI note's §4.3 there): an administrator's one-time allowance lets a member below the rule
  register a first portal passkey; the lab issues one with the Trust Task `vtc/member/passkey-allowance/issue/0.1`.
- The page after "Continue as …?" (`admin-ui/src/members/WalletSignIn.tsx`) runs the passkey step itself.

A change to any of these upstream changes §7.3's assertions, not Keyring's app code.

### 3.4 Keyring's P2 parts

- **Step 2 to the VTA** (VTI-Q56, the VTI note's VTA step-2 section): `approveSignIn` and `VtaClient.ts`
  `signTrustTask` pass step 2 in `vault/sign-trust-task`'s `ext` (member name a proposal: `org.openvtc.oob-step2`),
  so the VTA can check `contextDigest` and name the audience in its own prompt. **Conditional:** sent only to a VTA
  release that accepts the member; how the phone learns that is part of VTI-Q56 (§11).
- **Decline grant** (VTI-Q57): "Decline" sends a decline grant and `respond`, falling back to `cancelSignIn` when the
  VTA refuses (grant 0.3: "A decline still names the context it declines, and needs no user verification.").
- **Device attestation** (VTI-Q59): `vtaDevices.ts` `registerThisDevice` (:264-283) sends `attestation` with App
  Attest (iOS) or Play Integrity (Android) from `packages/react-native-attestation` (`getHardwareKeyAttestation` :217
  and siblings, today used only by `packages/core/src/hardware-signing/evidence.ts` for VRC evidence). The UV key is
  Ed25519 behind biometrics (`uvKey.ts:7-12`) and cannot be key-attested. Useful only once the VTA verifies it.
- **UV-key re-enrolment** (VTI-Q58): if the VTA requires proof by the current UV key for every kind, `enrolUvKey`
  (:666-688) follows the operator path the VTA defines for a lost key; its copy is defined with that path.

### 3.5 Keyring authorizes this browser's console key, inside the sign-in (B, P1, first)

**Conditional on the transport:** `enroll/0.2` accepts an identity-signed `authorize/0.1` today (§2.10), so B needs
no change to `enroll` or `authorize`. Carrying the terms to the phone and the authorization back to the browser
inside the sign-in needs a VTC and console change and an `ext` member (the VTI note's §4.9 there, VTI-Q63). It also
raises a specification question: tf `authorize/0.1` producer item 4 says "**MUST NOT** send the document on its own.
It is embedded in the enrolment." and consumer item 1 "**MUST NOT** act on an `authorize` document received on its
own" (dtgwg-trust-tasks-tf `122ebe23a`, `specs/auth/signing-key/authorize/0.1/spec.md:72`, :76). Our reading is that
these govern sending it to the VTC as a task, not carrying it from the signer to the enrolling party, which the
console and `cnm access authorize-key` already do (§2.10); here the VTC holds it without acting on it, so VTI-Q63 asks
whether that reading holds. Until VTI answers, this section is a design proposal.

- **Who signs.** The member's VTA, as the identity, through `vault/sign-trust-task` (the path `identify/0.1` takes,
  §2.1), with `VtaClient.signTrustTask` as for the step-up answer (§3.2). The VTA signs it as the entry's principal
  (`issuer` must be that DID) for `authentication`, the purpose its type decides, since
  `auth/signing-key/authorize` is not in `ATTESTATION_SLUGS` (`vta-sdk/src/trust_task_proof/purpose.rs:122-150`;
  `vta-service/src/operations/vault/sign_trust_task.rs:118-146`); the VTC verifies its proof as an ordinary document's
  (`vtc-service/src/trust_tasks/signing_key_tasks.rs` `verify_authorization` :516-581, through
  `trust_tasks/helpers.rs:195-201`), so `signedByAgent`'s check on return is for `authentication` here. Read, not run
  (VTI-Q61). The VTC checks the proof is the identity's, not a console key's (§2.10).
- **When the console asks** (§5.2 decision 7). Recommended: on the console's **first** wallet sign-in when the browser
  holds no console key and has no extension, the console puts the terms in that sign-in's request, so the person
  meets one extra screen and one tap (§6.6). Otherwise, from "Set up signing" in a console already signed in, which
  is a second full sign-in; the console then records its current session subject before starting.
- **The flow** (recommended transport, the VTI note's §4.9 there):
  1. The console generates its non-extractable key as today (`enrolThisBrowser`), then starts an `admin`-audience
     sign-in whose request carries the terms in `ext["org.openvtc.session"].consoleKey` (a proposal):
     `signingKeyDid`, `scope: "console"`, `expiresAt` (the console proposes at most 14 days ahead), and `deviceLabel`
     and `replaces` when set. The console shows the sign-in code and, beside it, the key's fingerprint. Under
     `admin = "passkey"` the VTC never puts `consoleKey` in step 1 or step 2, so Keyring shows no console-key step and
     signs nothing; the console offers the approver route (§3.2) instead.
  2. Keyring claims; the browser shows the match number and the person types it into Keyring, which sends it in
     `identify`; the VTC compares it (`vti-oob-server/src/tasks.rs:779`). Step 2 carries no number. Keyring checks step
     1 and step 2 as in §3.1. It reads the terms from step 2's payload `ext` only (VTC-signed and bound into the grant
     by `contextDigest`), requires them to equal step 1's, and requires the audience `admin`. Terms anywhere else (a
     bare QR code, a link, a paste) are refused: Keyring signs console-key terms only inside a VTC-signed sign-in the
     person is attending.
  3. After the sign-in review, Keyring shows the console-key screen (§6.5). On "Allow signing", after biometrics, it
     asks the VTA to sign `authorize/0.1`: `issuer` and `payload.identityDid` = step 2's `identifiedAs`, `recipient` =
     the VTC DID, `payload` = the terms plus `identityDid`, exactly the members the console will enrol (tf producer
     item 2), a fresh `id`, and `expiresAt` no later than five minutes after the sign-in's decision deadline (step 1's
     `decisionClosesAt`, 120 s from the claim, `DECISION_WINDOW_SECS`, `vti-oob-server/src/record.rs:31-32`); the VTC
     refuses a longer one at `respond`. It is not the console's one hour (`AUTHORIZATION_VALID_MS`), which is for
     authorizing another key.
  4. Keyring sends `respond` with the grant unchanged and the authorization in the `respond` payload's
     `ext["org.openvtc.session"].authorization` (a proposal; grant 0.3 is closed and signed by the VTA, so the VTA does
     not carry it); "Sign in without it" sends `respond` without it. The VTC returns the authorization in the `redeem`
     answer's `ext["org.openvtc.session"].authorization`. When the console recorded a subject before starting and the
     redeemed session's subject differs, it does not enrol, signs out, and says why (VTI's copy). Otherwise it builds
     `enroll/0.2` from the same terms plus `identityDid`, embeds the authorization, and stores the key once enrolled,
     as today.
- **Keyring's checks on the terms**, each refusing with `badConsoleKey` (§6.5) and sending the sign-in on without the
  authorization only if the person chooses "Sign in without it": `signingKeyDid` is an Ed25519 `did:key` and not the
  identity, nor the `sessionKey` of step 2; `scope` is exactly `"console"`; `expiresAt` is present, in the future and
  at most 14 days ahead (§5.2 decision 5, which the console's proposal matches, so a well-behaved console never meets
  `badConsoleKey`); `replaces`, when present, is a `did:key`; no other members. A `consoleKey` beyond
  `MAX_LIFETIME_DAYS` never reaches Keyring: the VTC refuses it when the request is made.
- **Fingerprint.** The last 8 characters of the `did:key`'s multibase value, in two groups of four (for example
  `Q4tT 9xKe`); the console shows the same (the VTI note's §4.9 there). Keyring shows the replaced key's fingerprint
  too. It detects a mismatch between the page the person attends and step 2's terms. It is not a defence against a
  relayed sign-in: a hostile page relaying the ceremony shows the matching fingerprint (8 base58 characters, about 46
  bits). Against a relay the measures are the requester facts step 2 puts on the review, the 14-day cap and
  revocation (§9.4).
- **What Keyring keeps.** A local record of each authorization it signed: community, fingerprint, label, expiry and
  when. The result screen and that record tell the person where to revoke ("Signing keys" in the console). Reading
  the community's signing-key list from the phone is deferred (§6.5, §11), though nothing on either side stops it:
  the VTC answers `auth/signing-key/list/0.1` for any signer that holds a live ACL row there, or is an active console
  key of one, with that identity's delegations only (`vtc-service/src/trust_tasks/signing_key_tasks.rs:184-199`,
  :646-675): `signingKeys` (at most 256), each with `signingKeyDid`, `identityDid`, `scope`, `createdAt`, `expiresAt`, `active`,
  and `deviceLabel`, `lastUsedAt` and `revokedAt` when set (:149-170), revoked and expired keys included (tf
  `auth/signing-key/list/0.1` consumer items 1-3). It accepts `auth/signing-key/revoke/0.1` (`signingKeyDid`) from
  the identity the key acts for or any active console key of it, from the key itself, or from an administrator holding `vtc.sessions.revoke` whose
  entry covers the identity's, and tells anyone else `notFound` (:679-745). Both are ordinary documents, signed for
  `authentication` (neither slug is in `ATTESTATION_SLUGS`, `vta-sdk/src/trust_task_proof/purpose.rs:122-150`),
  posted to `POST /trust-tasks` with no session (`vtc-service/src/routes/mod.rs:1176-1184`), as the console sends
  them with its own key (`admin-ui/src/lib/console-keys-api.ts:96-100`, :284-296). Keyring can send both with what
  it has: the persona signs them through `VtaClient.signTrustTask`, the call 7.4B already makes, and Keyring posts
  them as §3.2 posts the redeem tasks. The preferred design when this is taken up is in §11 question 3.

**Same-tier fallback, without the VTC change (VTI-Q63 unanswered):** B is not offered in a browser without the
extension, and console signing is set up as today, with a passkey in that browser or the extension. There is no
route with no VTI change at all: the console code that would show the terms and take the authorization back is VTI's
`admin-ui`. The cheapest change there that needs no VTC or specification change is the console showing the terms as a
code, Keyring showing its signed authorization as a code, and the console reading it with the computer's camera; it
loses the attended binding (step 2), so the person must compare the fingerprint by eye, and it needs a camera and two
scans. It is recorded as rejected in R7, not as the fallback.

### 3.6 Which route works, by admin rule

"Today" is VTI `45acd345d`; "proposed" is the VTI note's design. The table is for setting up (or renewing) a console
key. For every other bound-step-up act from a browser that already holds one, an approver answers today, from the
extension or, since VTI #3017, from Keyring by the console's code (§2.11). Wallet-only evidence (an authorization, by the
extension or by B) is refused under the admin rule (VTI-APV-016: a factor is bound "only on evidence independent of
the subject's signing keys"); B is not even offered then, because the VTC puts no terms in the sign-in (§3.5).

| Person holds | Admin rule | Console passkey in this browser | Step-up passkey | Extension authorization | B | A |
|---|---|---|---|---|---|---|
| no approver, no step-up passkey | `"none"` (today) | works | none held | works | server accepts; transport is VTI-Q63 | not offered for enrolment |
| an approver or a step-up passkey | `"none"` (today) | refused, `credentialNotAccepted` | not offered for enrolment | works | server accepts; transport is VTI-Q63 | not offered for enrolment |
| none of these | `"none"` (proposed) | works | none held | works | works | not offered (nothing to answer with) |
| an approver or a step-up passkey | `"none"` (proposed) | refused, `credentialNotAccepted` | works if VTI-Q62 is accepted | works | works | works if VTI-Q60 and VTI-Q62 are accepted |
| neither | `"passkey"` (proposed) | works | none held | refused, `secondFactorRequired` | not offered (no terms in step 1 or step 2) | not offered (nothing to answer with) |
| an approver or a step-up passkey | `"passkey"` (proposed) | refused, `credentialNotAccepted` | works if VTI-Q62 is accepted | refused, `secondFactorRequired` | not offered (no terms in step 1 or step 2) | works if bound by the install claim, an invite or offline |

## 4. Constraints (cited)

All from dtgwg-vti-spec at `1704728`, unless named otherwise. The community-side requirements (VTI-SES-020,
VTI-SES-032, VTI-SES-033, VTI-APV-016, VTI-VTC-022) are quoted and applied in the VTI note.

- **Grant 0.3** (dtgwg-trust-tasks-tf `specs/auth/oob/grant/0.3`): "A decline still names the context it declines,
  and needs no user verification." (§3.4)
- **VTI-APV-016** (`spec/03b-approvals.md:117`): "A node MUST bind a re-authentication factor to a subject only on
  evidence independent of the subject's signing keys …". It is why a first passkey under a rule needs an
  administrator's allowance (VTI-Q55) and why UV-key replacement may need the current factor (§3.4).
- **VTI contribution rules** (VTI `CONTRIBUTING.md` at `38cc398b6`): every new remote operation is a Trust Task
  (`CONTRIBUTING.md:140`); DCO sign-off on every commit; PR against `main`;
  conventional-commit PR title; no `version =` edits; cite requirement identifiers; record divergence in Appendix F.
- **VTI-LNK-130** (`spec/07a-links.md:818`): the reader of a step-up link "MUST recompute the binding from the
  returned operation and the request's challenge as VTI-APV-015 computes it, and MUST stop with `binding-mismatch`
  … when the result differs from the request's." (§3.2)
- **VTI-LNK-131** (`spec/07a-links.md:830`): the answer is gathered with user verification and sent as the subject,
  signed by the subject's key. (§3.2)
- **`auth/signing-key/enroll/0.2`** item 5 (dtgwg-trust-tasks-tf `specs/auth/signing-key/enroll/0.2/spec.md:160`): a
  request for evidence about an enrolment whose standing is not yet checked "**MUST NOT** cause any prompt to be
  delivered to the identity's registered devices, wallet or other channels." Keyring therefore answers only a link the
  person scans from the console; it never polls or receives step-ups pushed by a community (§3.2).
- **`auth/signing-key/authorize/0.1`** (dtgwg-trust-tasks-tf `122ebe23a`, `specs/auth/signing-key/authorize/0.1/spec.md`
  :67-79). Producer item 3: "**MUST** obtain the identity holder's agreement before signing, and **SHOULD** show them
  the key, label, scope, expiry and any key being replaced — the terms the signature binds. An agent that signs these
  without asking hands every page that can reach it the ability to plant a durable signing key." (§3.5, §6.5).
  Producer item 2: the payload is "exactly the payload of the enrolment it authorizes". Producer item 4 and consumer
  item 1 are quoted in §3.5 (VTI-Q63). Consumer item 4: "Any difference — another key, another identity, a wider
  scope, a later expiry, a different key to replace — **MUST** be refused."
- **AMR values.** RFC 8176's IANA registry does not contain `did`, `oob`, `uv` or `passkey`; VTI's values are private
  ones. The lab leg asserts VTI's values, not RFC 8176 ones.

## 5. Decisions and rejected alternatives

### 5.1 Standing rationale

- **R1. No VTA-side sign-in policy.** A VTA setting would make the community's requirement an operator choice of the
  member's agent; the community could not enforce it.
- **R2. No `ext` requirement in `auth/oob`.** A receiver may ignore `ext` and the grant cannot attest a second factor,
  so it does not fail closed.
- **R3. No `prove/0.4` + `grant/0.4` assurance attestation now.** It is only the member's agent's word: the VTA never
  sees step 2 (§2.6) and the device writes the grant. Verifying the second factor at the community removes the need.
- **R4. The audience stays VTI's extension member** `ext["org.openvtc.session"].audience`. A spec member needs
  `_shared` 0.3 and new versions over the 0.4 set, and `OobPurpose` is closed. The phone gets the audience from
  VTC-signed documents without it (§3.1).
- **R5. The community-side design is VTI's document, not this plan's.** VTI's `CONTRIBUTING.md` makes its
  specification and its own review the authority for sessions and authentication, and a VTI maintainer reads VTI's
  design notes, not Keyring plans. Keeping two copies would drift; this plan keeps only the contract (§3.3).
- **R6. Both routes, B before A.** B (Keyring signs `authorize/0.1` terms, §3.5) needs no change to `enroll` or
  `authorize` and serves every community whose admin rule is `"none"`, the default; it is wallet-only evidence, so
  under the admin rule the VTC does not offer it (VTI-APV-016, §3.6), and Keyring does not present it as more. A
  (Keyring as an approver bound by the install claim, another administrator or the operator, §3.2) is evidence independent of the wallet, so it is the
  route under the admin rule; it needs VTI-Q60 and VTI-Q62. Shipping A alone would leave every community with the rule
  off waiting on two VTI changes, and binding an approver today closes that person's passkey route (§2.10).
- **R7. B's terms travel inside the sign-in, not on their own.** Anyone can render `authorize/0.1` terms naming their
  own key: the terms are whatever the asking page puts there (§2.10). Inside an `admin`-audience sign-in they are
  VTC-signed in step 2, the person has typed the match number on the page that shows them, step 2 names the requesting
  browser, and the authorization goes back only to the browser that redeems that sign-in. Rejected transports:
  - *A separate code with no return channel*: the console cannot get the authorization back without a relay.
  - *The console reads a code from the phone with the computer's camera* (also the cheapest console-only change, §3.5):
    no VTC-signed binding, so a page that shows terms naming an attacker's key looks the same; the person must compare
    a fingerprint by eye; it needs a camera, camera permission and two scans; a 1 KB signed document makes a dense code.
  - *Paste or share from the phone*: needs a clipboard shared between phone and computer (only within one vendor's
    devices) or a message to oneself, and the same missing binding.
  - *A VTC relay endpoint for the authorization*: a new endpoint holding identity-signed documents, with its own
    abuse and lifetime rules, and still no binding to an attended ceremony unless it is tied to a sign-in, which is the
    recommended design.
  - *The sign-in's `signingScope`*: the console offers none, and it is a session-bound browser key, not a 30-day
    console key (§2.10).

The rejected alternatives on the community side (a session-level gate alone for the console, the operation-bound
assertion as a session factor, the 15-minute window as the session's life, a per-request rule) are recorded in the
VTI note's "Alternatives considered".

### 5.2 Open decisions

Each has a recommendation first; the Overview's table mirrors this.

1. **Where the first rule lives.** Recommendation: VTC configuration, a policy purpose later (the VTI note's Q2).
   Pro: small, testable alone. Con: a configuration change is not consent-gated. Who: Brendan, then VTI maintainers.
   Blocks 7.3.
2. **Evidence for a first passkey under a rule.** Recommendation: an administrator-issued one-time allowance (portal,
   the VTI note's §4.3 there) or invite (console), and accept portal passkeys bound before the rule with an Appendix F entry
   (VTI-Q55). Pro: meets VTI-APV-016 for every new binding, and nobody is locked out. Con: administrator work per new
   member; pre-rule passkeys rest on a session's evidence. Alternative: every member re-binds once with an allowance.
   Who: Brendan with VTI maintainers. Blocks 7.3's allowance leg, 7.5.
3. **Which `auth/oob` versions to target.** Recommendation: the 0.3 set VTI deploys; move to 0.4 with agent-connect's
   `deviceEnrol` work. Pro: nothing here needs 0.4. Con: two moves to test. Who: Brendan. Blocks nothing here.
4. **The console in P1 or not.** Recommendation: P1, after B (7.4B) and A (7.4A), conditional on VTI-Q63 for B and
   VTI-Q60 for A. Who: Brendan. Blocks 7.5.
5. **How long a key Keyring allows may last.** Recommendation: Keyring refuses B's terms without an explicit
   `expiresAt` or more than 14 days ahead, and the console proposes at most 14 days for a key enrolled this way (§3.5),
   because the gap between a session and up to 30 days of signing that ignores the session is what a relayed sign-in
   would win. Pro: bounds a relay's gain and a forgotten key. Con: a key needs renewing about every 9 days, since the
   console offers renewal in a key's last 5 days (§2.10), and each renewal is one more sign-in with "Allow signing".
   Alternative: the community's 30 days, leaving revocation as the only limit. Who: Brendan. Blocks 7.4B.
6. **How B's terms reach the phone.** Recommendation: inside an `admin`-audience `auth/oob` sign-in (R7, §3.5), a
   design proposal until VTI answers VTI-Q63. Pro: the only option with a VTC-signed binding to a ceremony the person
   attends and a way back to the browser. Con: needs a VTC and console change and VTI's reading of tf `authorize/0.1`
   producer item 4. Alternatives and why each fails: R7. Who: Brendan. Blocks 7.4B.
7. **When the console asks for the key.** Recommendation: on the console's first wallet sign-in when the browser has
   no console key and no extension; from "Set up signing" otherwise (§3.5). Pro: the first sign-in costs one screen
   and one tap, where "Set up signing" is a second full sign-in (§6.6). Con: the person meets the key question while
   signing in, before they have asked to change anything, and can skip it ("Sign in without it"); the "Set up signing"
   route needs the console's subject check (§3.5). Who: Brendan. Blocks 7.4B.
8. **One approver key per community.** Recommendation: one key per community, in Keyring's secure storage behind
   biometrics, never reused (§3.2). Pro: two communities cannot correlate the person by it, as the extension also
   chose; a revoked key cannot be bound again anyway. Con: one key and one invite per community. Alternative: one key
   for all communities. Who: Brendan. Blocks 7.4A.

### 5.3 Decisions made

1. **Keyring answers console-key enrolment as a step-up approver (`approverSigned`)** (A, §3.2). Brendan,
   2026-12-03. Kept, and now second in order (decision 3).
2. **The VTI note is staged on Brendan's own fork for internal review before the PR to VTI** (7.2). Changed 2026-12-03: after the review passes, Brendan opened it as a draft PR (#3019). Brendan,
   2026-12-03.
3. **B first, then A, for the console** (R6, §3.5, 7.4B then 7.4A). Brendan endorsed the direction, 2026-12-03; the
   step detail is open in §5.2 (decisions 5 to 8). B is wallet-only and not offered under the admin rule.

## 6. UX: screens, states, copy, accessibility

### 6.1 Keyring sign-in review (existing screen, changed)

- Where: `screens/SignIn.tsx`, `Screens.SignIn` in `MyAgentStack` (`navigators/MyAgentStack.tsx:220`), a stack in the
  My Agent tab; header title is the app's `Screens.SignIn` ("Sign in"). Main action unchanged: "Approve"; secondary
  "Decline".
- New row, directly under "Website" (`SignIn.Website`), testID `SignInIds.audience` (new, in `screens/SignIn.ids.ts`):
  label "Signing in to" (`SignIn.AudienceLabel`); value "Member portal" (`SignIn.Audience.member`) or "Operator
  console" (`SignIn.Audience.admin`).
- For `admin` only, a line under the rows (`SignIn.AudienceAdminNote`): "This browser will be able to administer this
  community as you."
- The number step (`SignIn.NumberTitle`, "Type the number shown on the website") gains no row: the audience is known
  after the claim but the number step stays as it is, to keep one place where it is shown.
- Accessibility: the row is read as "Signing in to, Operator console"; the admin note follows it in reading order.

### 6.2 Keyring failure

- `unknownAudience` (new `SignInFailure`, `SIGN_IN_FAILURE_MESSAGES` in `oobSignIn.ts`): "This community asked to sign
  you in to a part of its website Keyring doesn't know, so nothing was signed in." Shown on the existing result step
  ("Not signed in", `SignIn.NotSignedIn`) with "Done" (`SignIn.Done`).
- A step-2 audience that differs from step 1 uses the existing `badAnswer` copy: "The community's answer couldn't be
  checked, so nothing was signed in."

### 6.3 VTC pages

The website's pages (the passkey step, the "no passkey here" fix, a failed ceremony) are VTI's, with copy proposed in
the VTI note's pages section; they are not Keyring copy and are not drawn here.

### 6.4 Keyring as step-up approver (new screens, P1)

- **Approve a community's request** (`screens/ApproverStepUp.tsx`), opened from a scanned step-up link, in the My
  Agent stack beside `Screens.SignIn` (so the My Agent tab is active). Header title "Approve a request"
  (`ApproverStepUp.Title`). Heading "Approve this in Example Community?" (`ApproverStepUp.Heading`, the community's
  name from Keyring's records). Rows, each a label then a value: "Community" (the name), "Request" (the operation;
  for `auth/signing-key/enroll`, "Set up console signing in a browser", `ApproverStepUp.Operation.enrollSigningKey`;
  for any other type, "Approve: " and the type's short name, `ApproverStepUp.Operation.other`), "Reason" (the
  request's `reason`, as the community sent it), "Details" (for an enrolment: "New signing key", "Allowed", "Until",
  "Device", "Replaces", from the operation's `signingKeyDid`, `scope`, `expiresAt`, `deviceLabel`, `replaces`; for
  another type, the operation's payload as returned; an enrolment's "New signing key" is the key's fingerprint as §3.5
  computes it, the form the console shows beside its code), "As" (the identity's name in Keyring). For an enrolment
  only, under the rows: "Approve only if you started setting up signing just now, on a screen showing this signing
  key." (`ApproverStepUp.EnrolWarning`): an enrolment code is not bound to the page that shows it (§3.2). Main action "Approve"
  (asks for biometrics, then sends), secondary "Decline" (sends nothing). testIDs in `screens/ApproverStepUp.ids.ts`:
  `community`, `operation`, `reason`, `details`, `identity`, `approve`, `decline`.
- **Loading**, while `requests/show` runs: the heading "Checking the request…" and a spinner, no actions but the
  header's back.
- **Results** on the same screen, with "Done" (failures map to VTI-LNK-128 to VTI-LNK-130's stop codes:
  `unknownCommunity` = `not-in-records`, `notTheSubject` = `not-the-subject`, `bindingMismatch` = `binding-mismatch`,
  `stepUpGone` = `step-up-gone`): approved, "Approved. You can go back to the browser."; declined,
  "Declined. Nothing was approved."; `stepUpGone`, "This request has expired or was already answered. Start again in the
  browser."; `notTheSubject`, "This request is for an identity Keyring doesn't hold in this community, so nothing was
  approved."; `bindingMismatch` or a bad signature, "This request couldn't be checked, so nothing was approved.";
  `unknownCommunity`, "Keyring doesn't know this community, so nothing was approved."
- **Enrol as approver** (`screens/ApproverEnrol.tsx`), opened from a pasted (or scanned) approver invite link, same stack. Heading
  "Use this phone to approve requests in Example Community?"; body "Another administrator invited you. Keyring will
  ask for your fingerprint or face before each approval."; a field for the claim code, "Claim code"; main action
  "Enrol", secondary "Not now". Result: "This phone now approves requests for you in Example Community."
- Accessibility: rows are read as "label, value"; the result is announced when it appears.
- **Enrolment errors** on the Enrol screen's result, each with "Done": a wrong claim code, "That claim code is wrong.
  After 5 wrong codes the invite stops working." (the field stays, for another try); an expired or voided invite,
  "This invite has expired or was used up. Ask an administrator for a new one."; at the limit, "You already have 5
  approvers in this community. Remove one in the console, then ask for a new invite."; the community refusing the
  redeem from Keyring, "This community didn't accept the enrolment from Keyring. An administrator can enrol you in a
  browser with the extension, or you can keep using a passkey."; an invite whose address matches no community Keyring
  belongs to (§3.2), shown before the claim code is asked for and with nothing sent, "This invite isn't from a
  community Keyring knows, so nothing was sent. An administrator can enrol you in a browser with the extension."
- **A refused answer** (`approverRevoked`, when the community refuses the approver key): "This phone is no longer an
  approver in Example Community. Ask an administrator for a new invite."

### 6.5 Keyring allows a console signing key (B, new step of the sign-in screen, P1)

- Where: a step of `screens/SignIn.tsx` (`Screens.SignIn`, My Agent tab's stack), shown after "Approve" on the review
  step (§6.1), only when the audience is `admin` and step 2 carries console-key terms (§3.5). Header title the app's
  "Sign in". It differs from the review: it is about a key that outlives the session.
- Heading "Let this browser sign for you?" (`SignIn.ConsoleKey.Heading`). Rows, label then value: "Community" (the
  name); "Signing key" (the fingerprint, §3.5); "Allowed" "Operator console" (scope `console`,
  `SignIn.ConsoleKey.ScopeConsole`); "Until" (`expiresAt`, local date and time); "Device" (`deviceLabel`, row absent
  when the terms have none); "Replaces" (that key's fingerprint, row absent when none). Then the note
  (`SignIn.ConsoleKey.Note`): "Check that the website shows the same signing key. This browser will be able to sign
  changes to this community as you until then, even after you sign out."
- Main action "Allow signing" (`SignIn.ConsoleKey.Allow`; biometrics, then the grant and the authorization are signed
  and sent); secondary "Sign in without it" (`SignIn.ConsoleKey.Skip`; the grant alone). Leaving the screen cancels
  the sign-in, as on the review step.
- `badConsoleKey` (terms Keyring refuses, §3.5): the heading "Keyring can't allow this signing key" and the body "It
  lasts longer than 14 days, or its terms are not ones Keyring accepts. You can still sign in without it."; main
  action "Sign in without it", secondary "Decline".
- Result, on the existing result step with "Done": "Signed in. This browser can sign for you until {date}. To stop
  it sooner, revoke it in the console under Signing keys." (`SignIn.ConsoleKey.Done`). The console reports whether
  the key was enrolled, and its copy is VTI's. Under the admin rule this step never appears: the VTC puts no terms in
  step 1 or step 2, and the console offers the approver route (§3.5, §3.6).
- The match number is typed at the existing number step, before the review (§6.1); this step shows no number.
- Lapse: the sign-in's decision window (120 s from the claim, §3.5) is shared by `prove`, `respond` and `redeem`, so
  time spent on this step counts against it. A sign-in left past it ends on the existing result step with the existing
  `expired` copy, "This code has expired. Get a new one.", and "Done"; an authorization already signed is never
  returned to the browser and expires within five minutes of the deadline.
- testIDs in `screens/SignIn.ids.ts`: `consoleKeyFingerprint`, `consoleKeyScope`, `consoleKeyUntil`,
  `consoleKeyDevice`, `consoleKeyReplaces`, `consoleKeyAllow`, `consoleKeySkip`.
- Accessibility: the fingerprint is read character by character (its accessibility label spaces the characters);
  the note follows the rows in reading order; the result is announced.
- Cost: on the console's first sign-in, one more screen and one more tap than a console sign-in; from "Set up signing",
  a whole second sign-in as well (§6.6). One biometric prompt, Keyring's, on "Allow signing", covers the grant and the
  authorization: the VTA asks nothing of its own under its default configuration, and under an operator's step-up rule
  for `vault/sign-trust-task` it asks at most once per 15 minutes on one VTA session, through Keyring's existing step-up card (§3.2,
  "What the VTA asks on top"; §11 question 2).

### 6.6 The flows a person goes through

| Flow | What the person does and sees | Steps beyond today's sign-in |
|---|---|---|
| B, at the console's first sign-in (recommended, rule `"none"`, browser with no console key and no extension) | The console's sign-in code shows a key fingerprint beside it; scan with Keyring; type the number; review shows "Operator console", Approve; "Let this browser sign for you?" shows the same fingerprint, "Allow signing", biometrics (possibly twice, §11); "Signed in. This browser can sign for you until …"; the console stores the key | 1 screen, 1 tap |
| B, from "Set up signing" (rule `"none"`, already signed in) | A second full sign-in: "Set up signing" shows a sign-in code and a key fingerprint; scan; type the number; review, Approve; "Let this browser sign for you?", "Allow signing", biometrics (possibly twice, §11); the result. If the person signs in as another identity than the console's, the console does not enrol, signs out and says why | a whole sign-in, plus 1 screen, 1 tap |
| B, refusals | Terms Keyring refuses: `badConsoleKey`, sign in without it. A sign-in left past its 120 s decision window: the existing `expired` copy, "This code has expired. Get a new one." The authorization reused, or past its five minutes after the deadline: the console's refusal, start again (Keyring sends nothing more). Under the admin rule: no console-key step is shown, and the console offers the approver route | none |
| A, first-time setup | Another administrator (or the operator) sends the invite link and, separately, the claim code; copy the link and paste it in Keyring (a tap opens the console's web page, §3.2); "Use this phone to approve requests in Example Community?"; type the code; "Enrol", biometrics; "This phone now approves requests for you in Example Community." | new: 1 paste, 1 code, 1 tap |
| A, setting up signing | Console "Set up signing" shows a step-up code; scan; "Approve this in Example Community?" with the key's terms; Approve, biometrics; "Approved. You can go back to the browser." | 1 scan, 1 tap |
| Lost or replaced phone | The new phone has no approver key. Ask an administrator to revoke the old approver and send a new invite (a revoked key can never be bound again, and the old one counts against the 5 until revoked). Console keys live in the browsers that hold them, not on the phone, so there is nothing to revoke for them; the risk is a lost unlocked phone approving new sign-ins or keys, as for sign-in today | new invite and claim code |
| Revoked approver | Keyring's answer is refused: "This phone is no longer an approver in Example Community. Ask an administrator for a new invite." | none |

## 7. Steps and acceptance criteria

### 7.0 Tiers, lanes and order

| Tier | Exit criterion | Demo or test |
|---|---|---|
| P0 | Keyring shows "Member portal" or "Operator console" and refuses an unknown or changed audience (7.1's tests pass). Against a lab VTC carrying the note's P0, the 7.3 leg passes with its assertions: with the rule `"none"` the session is `aal2` and a portal route answers `200`, as today; with `member = "passkey"` a member who approves on Keyring is `aal1` until their portal passkey raises the session to `aal2`, a portal route answers `403 second_factor_required` in between, passkey registration answers `403` below the rule, and a member with no passkey registers with an allowance and is raised. Without such a VTC, P0 is 7.1 alone (7.2, 7.3 fallbacks) | Keyring jest (§8.1); lab run of `e2e/run-signin-member.mjs --second-factor` (§8.3) |
| P1 | First (7.4B): with the admin rule `"none"`, an administrator with Keyring and no extension signs in to the console and allows this browser's key on the phone, and the wallet-signed authorization is accepted. Then (7.4A): an administrator enrolled as a step-up approver on Keyring having enrolled a console key before binding Keyring (binding closes the passkey route) and after Keyring's own invite redemption passes, approves a console act by scanning the console's step-up code (today's console, VTI #3017), and, once VTI accepts the enrolment hand-off, sets up console signing the same way; then, under `admin = "passkey"`, signs in with Keyring and completes the console passkey step; the sign-in carries no console-key terms, so Keyring shows no console-key step, and the extension's authorization answers `secondFactorRequired`. Without VTI's changes, P1 is 7.4B's and 7.4A's fallbacks: Keyring code behind a flag, and console signing as today | Keyring jest (§8.1); lab runs by hand with a virtual authenticator (§8.3) |
| P2 | Keyring passes step 2 to a VTA that accepts it, declines with a grant, offers device attestation, and re-enrols a lost UV key by the VTA's path | Keyring jest (§8.1); lab decline run; physical-phone attestation |

| Lane | Owner | Steps |
|---|---|---|
| Keyring app | Brendan to assign | 7.1, 7.4B, 7.4A, 7.6, 7.7, 7.8, 7.9 |
| Upstream | Brendan | 7.2 |
| Test and lab | Brendan to assign | 7.3, 7.5 |

```mermaid
flowchart LR
    S1["7.1 Keyring shows audience P0"]
    S2["7.2 Propose the VTI note P0"]
    U["VTI builds the note's P0 (upstream)"]
    S3["7.3 Lab proof, portal P0"]
    S4B["7.4B Keyring allows a console key P1"]
    S4["7.4A Keyring as step-up approver P1"]
    S5["7.5 Lab proof, console P1"]
    S6["7.6 Step 2 to the VTA P2"]
    S7["7.7 Decline grant P2"]
    S8["7.8 Device attestation P2"]
    S9["7.9 UV-key re-enrolment P2"]
    U1["VTI builds the note's P1 (upstream)"]
    S2 --> U --> S3
    S1 --> S3
    S3 --> S5
    S4B --> S4
    S4 --> S5
    S1 --> S4B
    S1 --> S6
    S1 --> S7
    S2 --> U1 --> S5
    U1 -. "lab acceptance" .-> S4B
    U1 -. "enrolment acceptance" .-> S4
    linkStyle 0,1 stroke-width:4px
```
Critical path: 7.2 → VTI's P0 → 7.3 (thick). 7.1 runs in parallel with it; 7.4B builds on 7.1's audience check, and
7.4A follows 7.4B; their code and jest tests need nothing upstream. 7.4B's lab acceptance needs VTI's P1 (dotted);
7.4A's lab step for other operations runs on today's VTC and console (VTI #3017, §2.11), and only its enrolment half
needs VTI's P1;
7.5 needs 7.3, 7.4A and VTI's P1 (the console's second factor, B's transport and the approver path, VTI-Q54,
VTI-Q63, VTI-Q60, VTI-Q62);
7.6 to 7.9 depend on VTI's answers to VTI-Q56 to VTI-Q59 (§10.1), not on each other.

| PR n of N | Step | Tier | Base | Can start after |
|---|---|---|---|---|
| 1 of 10 | 7.1 | P0 | feat/wallet-sign-in-second-factor (keyring-wallet) | none |
| 2 of 10 | 7.2 | P0 | VTI `main` (staged on Brendan's fork first) | none |
| 3 of 10 | 7.3 | P0 | PR 1 | PR 1, PR 2 |
| 4 of 10 | 7.4B | P1 | PR 1 | PR 1 |
| 5 of 10 | 7.4A | P1 | PR 4 | PR 4 |
| 6 of 10 | 7.5 | P1 | PR 3 | PR 3, PR 5 |
| 7 of 10 | 7.6 | P2 | PR 1 | PR 1 |
| 8 of 10 | 7.7 | P2 | PR 1 | PR 1 |
| 9 of 10 | 7.8 | P2 | feat/wallet-sign-in-second-factor | none |
| 10 of 10 | 7.9 | P2 | feat/wallet-sign-in-second-factor | none |

Keyring's PRs 1 and 3 to 10 are the stack on `feat/wallet-sign-in-second-factor`. PR 2 targets VTI `main`, as VTI's
`CONTRIBUTING.md` asks; the VTC and VTA implementation PRs that follow it are VTI's, ordered in the VTI note's "Order
of work", and are not rows here.

### 7.1 Keyring names the audience (P0)

**Owner:** Brendan to assign

Changes: §3.1 and §6.1–§6.2 in `module/oobSignIn.ts` (`signInAudienceOf`, the new check in `claimSignIn`,
`ClaimedSignIn.audience`, `SignInFailure` `unknownAudience` and its message), `module/oobSignInAgent.ts`
(`step2Problem`, `identifyAndProve`, `ProvedSignIn.audience`), `screens/SignIn.tsx` (row and admin note),
`screens/SignIn.ids.ts` (`audience`), and the strings in `packages/core/src/localization/en/en.json`,
`fr/fr.json` and `pt-br/pt-br.json`, translated like the existing `SignIn` keys there (each locale already carries
`SignIn.NumberTitle` in its own language).

Tests first (each fails before the change):

- `__tests__/oobSignIn.test.ts`: `signInAudienceOf` table (absent ext → member; `ext: null` → member; `ext: "x"` →
  undefined; `org.openvtc.session` absent → member;
  `member`; `admin`; `"Admin"`; `1`; `org.openvtc.session: "admin"` → undefined; `org.openvtc.session: {}` (no
  `audience`) → undefined); a claim whose step 1 says `audience: "root"` fails `unknownAudience`; `audience: "admin"`
  yields `claimed.audience === 'admin'`; a current-shape member step 1 (no `ext`) yields `'member'`.
- `__tests__/oobSignInAgent.test.ts`: step 2 `admin` after step 1 `member` → `badAnswer`; step 2 absent after step 1
  absent → passes with `member`; the grant's `contextDigest` still covers step 2's `ext` (digest changes when `ext`
  changes).
- `__tests__/SignInScreen.test.tsx`: review shows "Operator console" and the admin note for `admin`, "Member portal"
  and no note for `member`; `unknownAudience` shows its copy with "Done".

Acceptance: those tests pass; `yarn lint`, `yarn prettier`, `yarn typecheck` pass at the root; existing sign-in suites
pass unchanged.

### 7.2 Propose the VTI design note upstream (P0)

**Owner:** Brendan

Changes: none in Keyring. The VTI branch `docs/wallet-sign-in-second-factor` (the note plus its `docs/README.md`
entry, in the worktree named in §10.2):

1. Staged on Brendan's own fork of VTI for internal review, with the PR-candidate record beside it (the change, why it
   helps the community, and evidence it breaks nothing), as the openvtc-workspace skill's "Contributing upstream" asks.
2. After that review: rebase on the then-current `origin/main`, re-check the note's `file:line` citations, run
   `python3 scripts/check-docs.py`, and open a PR against VTI `main` with VTI's PR template (What and why;
   Requirements: VTI-SES-020, VTI-SES-032, VTI-SES-033, VTI-APV-016, VTI-VTC-022, VTI-LNK-125 to VTI-LNK-131, and the
   tf texts `auth/signing-key/enroll/0.2`, `auth/signing-key/authorize/0.1` and `auth/step-up/approve-request/0.5`;
   Backport: none).

Acceptance: the PR is open, squashed to one commit titled `docs(vtc): propose a passkey second factor after a wallet
sign-in` (a conventional commit), signed and signed off, and its number is written into this plan's header, §10.2
and the VTI-Q53 to VTI-Q63 rows of `docs/VTI_UPSTREAM_FINDINGS.md`. The PR is opened from a fork owned by Brendan's
personal account (never an organisation-owned fork) with "Allow edits by maintainers" on, the `gh pr create` default
(no `--no-maintainer-edit`), and `gh pr view <n> --json maintainerCanModify` returns `true`; the VTI maintainer
often pushes review fixes onto a contributor's branch, so later pushes fetch and rebase onto those commits rather
than force-pushing over them.

**Fallback:** if VTI declines the note or a part of it (VTI-Q53, VTI-Q54), P0 is 7.1 alone, which works on its own:
the phone names the audience.

### 7.3 Lab proof, portal (P0)

**Owner:** Brendan to assign

Changes in keyring-wallet: `e2e/openvtc/signinPortal.js` gains a software WebAuthn authenticator (ES256, UV flag set)
to register a portal passkey and to answer the second-factor ceremony after `redeem` (§3.3);
`e2e/run-signin-member.mjs` gains a `--second-factor` leg in three phases:

1. **Rule off.** The lab VTC starts with `[auth.second_factor] member = "none"`. The leg signs in, asserts approved,
   Keyring's review showed "Member portal" (testID `SignInIds.audience`), `GET /v1/member/me` reports `acr = "aal2"`, a
   portal route answers `200`, and registers the member's portal passkey.
2. **Rule on.** The leg writes `member = "passkey"` under `[auth.second_factor]` in the lab VTC's configuration
   (`$STACK_DIR/vtc/config.toml`) and runs `scripts/openvtc/local-vti-stack/restart.sh vtc`, which restarts the VTC
   keeping its configuration, DIDs and store. It signs in again and asserts: the session is `aal1` before and `aal2` after the passkey step; a portal
   route answers `403 second_factor_required` between the two; passkey registration answers `403` below the rule.
3. **Allowance.** With the rule on, a second member with no passkey is refused with `no_second_factor`; the leg, as
   the lab's founding administrator, issues a passkey allowance (§3.3), answering the issue's own bound step-up with
   that administrator's console passkey held by the same software authenticator (registered from the install claim
   when the lab is stood up); the member registers with the allowance and is raised.

An `admin`-audience request shows "Operator console" on the phone (approve and stop before the console step).

Acceptance: the leg passes on the lab stack (`scripts/openvtc/local-vti-stack/`) built from VTI `main` with the
note's P0 merged; the run, the VTI commit and any deviation are recorded in this plan's next dated companion. Not
run on the Farm until the Farm's VTC carries the change.

**Fallback:** if the note's P0 (VTI-Q53, VTI-Q54, VTI-Q55) is not merged upstream, the leg runs against a lab VTC
built from an upstream PR branch that implements it, declared as a fixture deviation in the same commit as the run's
record; if no such branch exists, P0 is 7.1 alone and this leg waits.

### 7.4B Keyring allows this browser's console key in the sign-in (P1)

**Owner:** Brendan to assign

Changes: §3.5 and §6.5–§6.6. In `module/oobSignIn.ts` and `module/oobSignInAgent.ts`: read the console-key terms
from step 2's payload `ext` (`consoleKeyTermsOf`, a pure function), require step 1's to equal them and the audience
`admin`, check them (`badConsoleKey`), compute the fingerprint, and on "Allow signing" have the VTA sign
`authorize/0.1` and carry it in the `respond` payload's `ext["org.openvtc.session"].authorization`, leaving the grant
unchanged; `screens/SignIn.tsx` gains the console-key step; a local record of
signed authorizations beside the sign-in history; strings in the three locales as in 7.1.

Tests first (each fails before the change):

- `__tests__/oobSignInAgent.test.ts`: terms in step 2 and not step 1, or differing, → `badAnswer`; terms with a
  `member` audience → `badAnswer`; `scope` other than `"console"`, no `expiresAt`, `expiresAt` in the past or more than
  14 days ahead, `signingKeyDid` equal to the identity or to step 2's `sessionKey`, a non-`did:key` `signingKeyDid` or
  `replaces`, or an extra member → `badConsoleKey`; the signed request to the VTA has `issuer` and `identityDid` =
  `identifiedAs`, `recipient` = the VTC DID, `payload` = the terms plus `identityDid` and nothing else (compared as
  RFC 8785 JSON with the console's enrolment terms built from the same input), a fresh `id` and an `expiresAt` no
  later than five minutes after step 1's `decisionClosesAt`; the authorization travels in the `respond` payload's
  `ext["org.openvtc.session"].authorization` and the grant sent to the VTA is byte-identical with and without it;
  "Sign in without it" sends `respond` with no authorization; terms never read from a trigger link or any other source
  than step 2 (a link carrying a terms-shaped member is ignored); step 1 and step 2 with no `consoleKey` (as under
  the admin rule) show no console-key step and sign nothing beyond the grant.
- `__tests__/SignInScreen.test.tsx`: the console-key step shows each row from §6.5 (and omits "Device" and
  "Replaces" when absent), the fingerprint matches a fixed vector, "Allow signing" asks for biometrics before
  signing, "Sign in without it" signs the grant only, `badConsoleKey` shows its copy and actions, the result names
  the expiry and "Signing keys".

Acceptance: those tests pass; root `yarn lint`, `yarn prettier`, `yarn typecheck`; on a lab VTC carrying the VTI note's
§4.9 there, with the admin rule `"none"`, a console in a browser with no extension signs in with Keyring, the person
allows the key, and the wallet-signed authorization is accepted (the console holds an enrolled key), both on the
console's first sign-in and from "Set up signing"; an authorization whose `expiresAt` is more than five minutes after
the decision deadline (signed by a test harness, not by Keyring) is refused at `respond`; started from "Set up
signing" in a console signed in as another identity, the console does not enrol, signs out and says why. With
`admin = "passkey"`: step 1 and step 2 carry no `consoleKey`, Keyring shows no console-key step, the console offers
the approver code, and the extension's authorization answers `secondFactorRequired`. The run and the VTI commit are
recorded in a dated companion. This claims only that the authorization is accepted. The lab legs need VTI's P1
(§7.0 graph).

**Fallback:** until VTI answers VTI-Q63, the code ships behind a developer flag, Keyring treats any console-key
terms as absent (the sign-in proceeds as 7.1's), and console signing is set up as today: with a passkey in that
browser or the extension (§3.5). So until VTI-Q63 is accepted, an administrator with no extension and no passkey in
that browser gets no console key in P1. VTI-Q61 is answered by reading (the VTA signs `authorize/0.1` as the identity, §3.5); this step's lab leg is its run.

### 7.4A Keyring as an administrator's step-up approver (P1)

**Owner:** Brendan to assign

Changes: §3.2 and §6.4. New `module/approverStepUp.ts` (`readStepUpLink`, `checkStepUpRequest` with the `boundTo`
recomputation, `approverStatement`, `approveResponseWithApprover`), the approver key store beside `module/uvKey.ts`,
the `step-up` flow in `module/triggerLink.ts` `KEYRING_TRIGGER_CONFIG` and its route in `module/vtiLinks.ts`
(`routeKeyringAgentLink`'s `triggerLink` case, beside `SignIn`, :708-721) with its `MyAgentDestination` and the
mapping in `navigators/TabStack.tsx` `myAgentLinkParams` (:231-247), the approver-invite link kind in
`keyringAgentLinkKind` (§3.2), invite redemption
(`auth/step-up/approver/redeem/start/0.1`, `/finish/0.1`), the screens in §6.4 (`screens/ApproverStepUp.tsx`,
`screens/ApproverEnrol.tsx`, names a proposal) in the My Agent stack beside `Screens.SignIn`, and the strings in the
three locales as in 7.1. `module/stepUp.ts` is unchanged: its agent path still answers `boundStepUp` (§2.9).

Tests first:

- `__tests__/approverStepUp.test.ts`: `boundTo` matches a vector computed by VTI's `wire_digest` for a fixed type,
  payload and challenge (taken from VTI's own `bound_step_up.rs` tests, or produced once from it and recorded with its
  commit); a request for an unknown community, another subject, a bad community signature, an expired link or a
  `boundTo` mismatch is refused before anything is shown; the statement carries `purpose`, `subject`, `audience`,
  `challenge`, `boundTo` and is signed by the approver key; the answer is `approve-response/0.7` with
  `evidence.kind === "approverSigned"`, `decision: "approved"` and no `sessionId`; Decline sends no document;
  `requests/show` answering `notFound` yields `stepUpGone`; the answer is sent to `signTrustTask` with the persona's
  vault entry and `issuer` = the subject, and one returned with a proof not the persona's for `assertionMethod`, or a
  changed document, is not sent.
- `__tests__/triggerLink.test.ts`: the `step-up` flow is read from the link the console builds (§2.11), with the
  fixture of VTI's `admin-ui/src/lib/bound-step-up.test.ts` and `components/StepUpHandoff.test.tsx` at `45acd345d`
  (`https://link.trustoverip.org/t#_from=did:webvh:Qm1:vtc.example.com&_id=Hk2pQ9xV4mT7rW1sZ8yN3A&_exp=1791461000&_type=/vti/flow/step-up/0.1`):
  the path-form `_type` resolves against the link's host, a `_from` with `%23`/`%25`/`%26`/`%3D` decodes once, and
  `_id` is taken as the handle; `_exp` in the past, or beyond 300 s plus the reader's 60 s skew, is refused; a handle shorter than 22 or
  longer than 86 characters, or outside base64url, is refused. In `__tests__/keyringLinkOpen.test.ts`, a `step-up`
  link arriving as a deep link (`keyring://link.trustoverip.org/t#…`, the alias scheme) opens `ApproverStepUp`, where today it is refused as
  `unknown-flow`.
- `__tests__/ApproverStepUpScreen.test.tsx`: the loading state, then the community, the reason, the operation, its
  details and the identity; for an enrolment, the key's fingerprint as "New signing key" and the line
  `ApproverStepUp.EnrolWarning`, absent for any other operation; Approve asks for biometrics before signing; Decline sends nothing and shows its copy; each
  failure shows its copy.
- `__tests__/approverEnrol.test.ts`: a `https://<VTC>/admin/enrol-approver#token=sua_…` URL is claimed by
  `keyringAgentLinkKind` and opens the Enrol screen, from paste and from the scanner; an invite URL whose origin matches
  none of a known community's `TrustTaskHTTPS`, `SignInPortal` or `VTCRest` origins is refused with nothing sent; the
  redeem tasks go to the matched community's `TrustTaskHTTPS` base (or `VTCRest` when it has none), never to the
  pasted host, and a `redeem/start` whose `audience` is not that community's DID stops the enrolment; the statement is signed by the approver key for
  `authentication`, with `issuer` the approver `did:key` equal to `approverDid`, never the persona, and a fresh `id`
  and `issuedAt` on each attempt; redeem
  start/finish carry the token, the claim code and the `purpose: "enrol"` attest statement over the start challenge
  with `boundTo` = the start's `enrollmentId`, finish carries the `approverDid`, both signed as the subject; the approver key is never the persona's; a new key is generated for each invite and never
  reused after a failed bind or a removal; each error in §6.4 maps from its VTC refusal (wrong code, voided invite, the
  limit of 5, a refused redeem).

Acceptance: those tests pass; root `yarn lint`, `yarn prettier`, `yarn typecheck`; on a lab VTC carrying item 4 of the VTI note's
§4.5 there, an administrator invited by another administrator enrols Keyring as approver, then (with VTI-Q62 accepted) enrols a
console key with a step-up passkey while their console passkey is still refused with `credentialNotAccepted`, and
opens the console in a browser with no extension, scans the setup code and gets a console key (recorded in a dated companion with the VTI
commit). Lab step, before that one and on today's VTC: Keyring redeems an invite itself, sending `redeem/start` and
`redeem/finish` signed as the identity through the VTA, once with an invite from another administrator (R2) and once
from `vtc admin enrol-approver` (R4); then a wrong claim code, an expired invite and a sixth approver are refused with
§6.4's copy, and an invite URL whose origin matches no membership is refused before the claim code with §6.4's copy
and no request sent. Recorded in the same dated companion; until it passes, the first enrolment is unverified, and the fallback
is the person redeeming in a browser with the extension (which binds the extension's key, not Keyring's) or staying
on B or a passkey. Lab step on today's VTC and console (VTI `45acd345d` or later, no harness): an administrator who
already holds a console key in a browser with no extension, and whose only step-up factor is Keyring's approver,
removes a member (or deletes a board) in the console; the confirmation "Approve in your wallet" shows the code;
Keyring scans it, shows the community, the reason and the operation from `requests/show`, and after biometrics
answers; "I've approved it — continue" completes the act. Also: "continue" pressed before approving shows a fresh
code with "The community hasn't received your approval yet"; scanning a code a second time ends in `step-up-gone`
(the handle was spent by the first read); an expired code is refused by Keyring before any request; and on "Set up
signing" in that browser no code is shown (today's enrolment, §2.11).

**Fallback:** until VTI accepts item 4 of the VTI note's §4.5 there (VTI-Q60), the same code answers any
operation-bound step-up a VTC hands off today (`acl/bound_step_up.rs:607` mints a hand-off for a subject with an
approver), and the console shows those hand-offs as a code since VTI #3017 (§2.11), so the lab step above needs no
harness. Console signing setup, and its renewal, still need the extension, `cnm access authorize-key` or B (7.4B):
a person who binds Keyring's approver loses the passkey route to it (§2.10). VTI-Q61 is answered by reading (the VTA
signs the answer and both redeem tasks as the persona, §3.2); until this step's lab legs pass, the code ships behind a
developer flag and P1 is 7.5 with a console passkey.

### 7.5 Lab proof, console (P1)

**Owner:** Brendan to assign

Changes: by hand on the lab stack with a Chrome virtual authenticator, the lab VTC set to `admin = "passkey"` and
restarted as in 7.3: a wallet administrator who holds a console passkey (from the install claim, or the invite if VTI-Q55 is
accepted) signs in with Keyring, sees "Operator console" on the phone, then completes the console passkey step;
console routes answer `second_factor_required` before it; the sign-in carries no console-key terms, so Keyring shows
no console-key step (7.4B), and the extension's authorization answers `secondFactorRequired`; an approver bound by the
install claim, an invite (7.4A) or offline still enrols a console key, and a self-service approver answers
`secondFactorRequired`; with VTI-Q62 accepted, an administrator who holds an approver also enrols one with a step-up
passkey, while their console passkey is refused with `credentialNotAccepted`.

Acceptance: the run and the VTI commit are recorded in a dated companion, with screenshots under
`docs/gate-evidence/`.

**Fallback:** without VTI-Q54's console half or VTI-Q60's answer, P1 is 7.4B (or its fallback) and 7.4A against today's hand-offs plus 7.3's
admin-audience check (the phone shows "Operator console" and the run stops before the console step).

### 7.6 Keyring passes step 2 to the VTA (P2)

**Owner:** Brendan to assign

Changes: §3.4 "Step 2 to the VTA" in `oobSignInAgent.ts` `approveSignIn` and `VtaClient.ts` `signTrustTask`.

Tests first: jest, the ext member carries step 2 when the VTA accepts it and is absent otherwise; the grant is signed
either way.

Acceptance: those tests pass; on a lab run against a VTA that verifies step 2, the extension's remote-approval prompt
names the audience.

**Fallback:** not sent (VTI-Q56); Keyring's own screen already names the audience (7.1).

### 7.7 Decline grant (P2)

**Owner:** Brendan to assign

Changes: §3.4 "Decline grant": `oobSignInAgent.ts` gains `declineSignIn`, `module/signInSteps.ts` a `decline` step,
`screens/SignIn.tsx` `onDecline` (:336) routes to it with `cancelSignIn` as the fallback.

Tests first: jest, decline sends a decline grant and `respond`, and on a VTA refusal sends `cancel`.

Acceptance: those tests pass; a lab run against a VTA that signs declines shows the browser told "declined".

**Fallback:** `auth/oob/cancel/0.1` as today (VTI-Q57).

### 7.8 Keyring device attestation (P2)

**Owner:** Brendan to assign

Changes: §3.4 "Device attestation" in `module/vtaDevices.ts` `registerThisDevice`.

Tests: jest with the attestation module mocked: register carries `attestation` of the platform's kind; a failure to
attest registers without it (no regression). Device runs only: real App Attest and Play Integrity tokens (emulators
and simulators cannot attest).

Acceptance: jest passes; a physical-phone register on the lab shows the stored attestation; claims nothing until the
VTA verifies it.

**Fallback:** register without attestation, as today (VTI-Q59).

### 7.9 UV-key re-enrolment under current-factor proof (P2)

**Owner:** Brendan to assign

Changes: §3.4 "UV-key re-enrolment" in `oobSignInAgent.ts` `enrolUvKey`, once VTI defines the operator path.

Tests first: jest, a heartbeat that replaces the UV key and is refused for lack of current-factor proof surfaces the
operator path; the "re-enrolling a lost UV key" tests cover both the old and the new VTA behaviour.

Acceptance: those tests pass; a lab run re-enrols a lost UV key by the operator path.

**Fallback:** re-enrol as today, which works while the VTA accepts a replacement on the transport key (VTI-Q58).

## 8. Testing

### 8.1 Keyring

- Where: `packages/core/src/modules/trust-tasks/__tests__/` (`oobSignIn.test.ts`, `oobSignInAgent.test.ts`,
  `SignInScreen.test.tsx`); P2: `vtaDevices` tests and the re-enrolment tests beside them.
- Command (after the memory and CPU checks in §8.4):
  `cd packages/core && umask 002 && TZ=GMT nice -n 10 yarn jest src/modules/trust-tasks/__tests__/oobSignIn.test.ts src/modules/trust-tasks/__tests__/oobSignInAgent.test.ts src/modules/trust-tasks/__tests__/SignInScreen.test.tsx`;
  root `yarn lint`, `yarn prettier`, `yarn typecheck` under `nice -n 10`.
- P1: B's cases in `oobSignInAgent.test.ts` and `SignInScreen.test.tsx` (7.4B); `approverStepUp.test.ts`,
  `ApproverStepUpScreen.test.tsx`, `approverEnrol.test.ts`, `triggerLink.test.ts` (7.4A).
- Negative cases: unknown audience, mismatched audience, non-object `org.openvtc.session`, absent `ext` (every member
  sign-in); for B, every `badConsoleKey` case and terms from anywhere but step 2; for the approver, every refusal in
  7.4A's tests.
- CI: Code Quality on the PR.

### 8.2 VTI

The community-side tests, their negative cases and the requirement each test name cites are listed in the VTI note's
"Tests" section and run in VTI's CI. This plan claims nothing on the strength of them until they are merged.

### 8.3 Lab and field

- Lab (`vti-lab-and-field` skill): the refusal paths (403 below the rule, no passkey registration below it) need a
  community we control, so they are lab-only. Run with `e2e/run-signin-member.mjs --second-factor` (7.3) against the
  local stack built from VTI `main` with the merged change, or from an upstream PR branch declared as a fixture
  deviation in the same commit as the run's record.
- The browser half's passkey is a software authenticator: it proves the protocol, not a platform authenticator's UV
  or a synced passkey's flags. Hardware security keys and platform passkeys are a by-hand check in Chrome (lab). The
  console-key sign-in (7.4B), the approver enrolment, a console act approved from the console's code (on today's VTC
  and console, VTI #3017) and console signing setup (7.4A), and the console (7.5) are by hand, on an emulator or a phone:
  no hardware attestation is involved, so an emulator proves them.
- Field: the Farm, once its VTC image carries the change; until then nothing is claimed about the Farm. Check the
  console's image versions first.
- Physical phones: only 7.8's attestation needs them; the audience row and the decline do not.

### 8.4 Heavy commands and resource rules (shared host)

Before any full `yarn` run or a lab stack build: `free -h`, `uptime` against `nproc`,
`ps -eo user,ni,pcpu,comm --sort=-pcpu | head`, and `bun /srv/dev/code/bam/vartmp-tidy/src/cli.ts check` (fails under
20 GiB free); wait and re-check on strain. Run under `umask 002` and `nice -n 10`. A lab VTC built from an upstream
branch follows the lab cargo-build limits (`systemd-run --user --scope -p MemoryMax=10G`, `CARGO_BUILD_JOBS=3`,
`nice -n 10 ionice -c3`, a `/var/tmp/<user>-<topic>-<date>` target with a `.keep-until`), removed at the end of the
task.

## 9. Security, privacy, migration and rollout

### 9.1 Security

- **The audience the phone shows is the one the session is minted for**: it is read from VTC-signed step 1 and step
  2, and step 2 is bound into the grant by `contextDigest` (§3.1).
- **Factor two is verified by the community** on its own origin, so a hostile or old wallet or VTA cannot downgrade
  it; its threats (registration below the rule, existing console keys, synced passkeys) are the VTI note's
  "Security considerations".
- **The approver** is a separate key from the persona's, held behind biometrics, and counts only when the install
  claim, another administrator's invite or the operator's offline invite bound it; Keyring shows the community and the operation before it signs, and checks
  that the request is bound to that operation (§3.2).
- **B is wallet-only evidence.** It proves the wallet signed the terms, nothing more; under the admin rule the VTC
  does not offer it (§3.6). It plants a key that lasts up to its `expiresAt` and ignores the session (§2.10), so
  Keyring signs terms only from a VTC-signed sign-in the person attends, shows them first (tf `authorize/0.1`
  producer item 3), and caps their life (§5.2 decision 5); the authorization itself is valid only until five minutes
  after the sign-in's decision deadline. Threats and measures per step are in §9.4.
- **Same device**: the browser passkey is on the machine showing the page; the phone is a separate device. That is
  why the passkey is the second factor, not the only one.
- **Privacy**: no new data leaves the phone; the audience is read from documents the phone already receives. In P2,
  step 2 goes to the member's own VTA (§3.4).

### 9.2 Migration and compatibility

- Old Keyring builds show no audience and still sign in; the second factor is the browser's, so it applies to old
  builds equally.
- A sign-in with no `org.openvtc.session` (every member sign-in, and older VTCs): Keyring reads `member`, as the
  extension does.
- `auth/oob` versions do not change.
- P2's step-2 member is sent only to a VTA that accepts it (§3.4).
- **B on a VTC without the VTI note's §4.9 there:** no request carries terms, so Keyring never shows the console-key step. An old
  Keyring on a VTC with the change ignores the terms (it does not read `ext` for them) and signs in without a key; the
  console then falls back to a passkey or the extension, and says so (VTI's copy).
- **A on a VTC without item 4 of the VTI note's §4.5 there:** the console shows no code for enrolment (the request
  carries no hand-off); Keyring's approver answers other bound step-ups, whose codes the console shows from VTI
  `45acd345d` (#3017). On a console before #3017 no code is shown at all, and A is unreachable from the console.
- **An older Keyring** that scans a step-up code gets `unknown-flow`, which it answers `update`
  (`module/triggerLink.ts:203`); nothing is sent.

### 9.3 Rollout and rollback

- Keyring: 7.1 ships in a store or OTA build per `tier.mjs`; rollback is a revert.
- Community side: rollout and rollback are the VTI note's (a community sets the rule to `"none"`).
- B and A ship behind developer flags until their VTI answers (7.4B, 7.4A); turning a flag off hides the step and
  leaves console keys already enrolled in place, to expire or be revoked in the console. Rolling back Keyring does not
  revoke an approver: the person or another administrator revokes it in the console.

### 9.4 Threats and measures for B and A

Each row: what could go wrong, what Keyring does (a test-first criterion where it is Keyring's, in 7.4B or 7.4A), what
the person does and sees, and the limit that remains. Facts at VTI `45acd345d` (§2.10, §2.11, §3.2).

| Threat | Measure | What the person does and sees | Limit left |
|---|---|---|---|
| A page renders terms naming an attacker's key (phishing) | Terms read only from VTC-signed step 2 of an attended `admin` sign-in, equal to step 1's (7.4B tests); the fingerprint shown on the phone and the console detects a mismatch between the attended page and step 2's terms | Compares the fingerprint with the console's; no extra tap | The fingerprint is no defence against a real-time relay of the whole sign-in by a hostile page, which shows the matching fingerprint (about 46 bits). The relay is the sign-in's own risk; against it, step 2's browser, OS, location and `sameNetwork` are on the review, as today, the key's life is capped at 14 days, and the key can be revoked. B extends what such a relay wins from a session to the key's life |
| Replay of an authorization | Single use by `id` at the VTC (`signing_key_tasks.rs:397-416`); Keyring signs a fresh `id` with an `expiresAt` no later than five minutes after the decision deadline, and the VTC refuses a longer one at `respond` (7.4B test and lab) | Nothing; a reused one fails in the console, start again | None beyond those five minutes |
| An expired or duplicated code or link | Sign-in codes expire as today; approver ceremonies 300 s and invites 900 s by default (`step_up_approver.rs:74-78`); step-up links at most 300 s (VTI-LNK-125, 7.4A test) | The expired copy (§6.4, §6.5), start again | A second scan of a live sign-in code is refused by the claim, as today |
| A long-lived console key nobody remembers | Cap at 14 days (§5.2 decision 5); a local record; the result names "Signing keys" in the console | Reads the expiry before allowing; revokes in the console | Keyring cannot list or revoke the key itself in P1 (§11) |
| Wider terms than shown | Exact-match terms at the VTC (`signing_key_tasks.rs:557-566`); Keyring signs only the members it shows (7.4B test) | Nothing | None |
| Lost or replaced phone | Approver key never leaves the phone and is never reused; a new phone needs a new invite. Console keys live in the browsers that hold them, so there is nothing to revoke for them | Asks an administrator to revoke the old approver and send a new invite (§6.6) | The risk is a lost unlocked phone approving new sign-ins or keys (it needs biometrics), the existing sign-in risk; until revoked, its approver also counts against the 5 |
| A revoked approver key | Burned at the VTC (`acl/approver.rs:31-33`, :320); Keyring deletes its key on a refused answer and shows `approverRevoked` (7.4A test) | Asks for a new invite | None |
| The 5-approver limit | Keyring keeps one key per community and maps the refusal to §6.4's copy (7.4A test) | Removes one in the console, then a new invite | Each phone change spends one of 5 until the old one is revoked |
| Binding an approver closes the passkey route (§2.10) | Keyring does not prompt approver enrolment; VTI-Q62 asks that the approver or a step-up passkey be accepted there; the console passkey stays refused even then | An administrator who prefers their console passkey keeps it by not enrolling Keyring; after VTI-Q62 they enrol with the approver or a step-up passkey | Until then, after enrolling, console signing is by A (once VTI-Q60 lands), B or the extension |
| The admin rule on: B not offered | Under `admin = "passkey"` the VTC puts no `consoleKey` in step 1 or step 2, so Keyring shows no console-key step (7.4B test); the console offers the approver code; the extension's authorization answers `secondFactorRequired` (7.4B lab, 7.5) | Uses A, or a passkey | None: wallet-only evidence is never asked for under the rule |
| A step-up code shown on a page Keyring cannot see (any page can show one) | Keyring shows only what `requests/show` returns, VTC-signed and addressed to the person's identity, recomputes `boundTo`, and acts only for a community in its records (7.4A tests); for an enrolment it shows the key's fingerprint and asks the person to match it (§3.2) | Reads the operation on the phone, and for an enrolment compares the fingerprint, before biometrics | For other operations a code needs a key the person delegated. An enrolment code is minted only with the person's admin session (the VTI note's proposal); the fingerprint catches a mix-up but not a page that relays the person's own sign-in and shows its own key, the relay limit B also has (§9.4 first row) |
| A code photographed or scanned twice | The handle is spent on the first read (VTI `trust_tasks/step_up_handoff_tasks.rs:18-21`); `_exp` at most 300 s (7.4A tests) | A second scan shows "step-up gone"; the console's "continue" shows a fresh code | A reader that scans first spends the handle, and the person sees "gone" and uses the fresh code; it cannot approve, since the answer must be signed as the person and by their approver |
| "Continue" pressed before approving | The VTC refuses with a fresh hand-off and the console shows a new code (§2.11) | Scans the new code | For enrolment, each re-send counts against 5 per key in 10 minutes (`signing_key_tasks.rs:92-98`); the VTI note proposes that a re-send matching a pending request get the same request and challenge, uncounted, with at most one live handle, so the limit still bounds what a stranger can park |
| A console key expires while the approver is the only factor | Keyring does not prompt approver enrolment; the console's renewal is an enrolment (§2.10, §2.11) | Renews with B (7.4B), the extension or `cnm access authorize-key` | Until VTI-Q60 and VTI-Q62, renewal cannot use the approver or a passkey |
| Partial rollout: an old VTC, an old Keyring | §9.2 | The console falls back to a passkey or the extension | None |
| First approver enrolment by Keyring fails | 7.4A's lab step first; fallback in §3.2 | Enrols in a browser with the extension, or stays on B or a passkey | The extension's key is then the approver, not Keyring |
| A member's first passkey under the member rule | Unchanged: the administrator's one-time allowance (§3.3, VTI-Q55) | As today in the plan | Not part of B or A |

## 10. Upstream asks and blocked on whom

### 10.1 Asks

| Ask | Id | Blocks (step, tier) | Fallback meanwhile |
|---|---|---|---|
| A member-portal passkey second factor for a wallet sign-in session | VTI-Q53 | 7.3, P0 | P0 is the audience on the phone (7.1) |
| A community-set sign-in assurance: `aal1` wallet sessions under a rule, a per-request gate, console-key enrolment gated by it, the rule as a policy purpose | VTI-Q54 | 7.3, P0; 7.5, P1 | Lab-only VTC from an upstream PR branch, declared as a fixture deviation |
| Independent evidence for a first passkey under a rule: an administrator's one-time allowance (portal) or invite (console), and how passkeys bound before the rule count | VTI-Q55 | 7.3, P0; 7.5, P1 | Only members with a passkey registered before the rule; console from the install claim or emergency bootstrap |
| The VTA verifies step 2 against `contextDigest` and names the audience in its prompt | VTI-Q56 | 7.6, P2 | Keyring's own screen names it (7.1) |
| The VTA signs a decline grant without user verification; `sessionEndsAt` on a `login` decline under grant 0.4 | VTI-Q57 | 7.7, P2 | `auth/oob/cancel/0.1` |
| Current-factor proof for every UV key kind at heartbeat, operator evidence for a first enrolment | VTI-Q58 | 7.9, P2 | Re-enrol as today |
| VTA verification of device attestation, and an Android Key Attestation kind | VTI-Q59 | 7.8, P2 | Register without attestation |
| A wallet step-up approver as evidence for console-key enrolment, offered on every enrolment request with a hand-off that the console shows with VTI #3017's code beside the passkey option, so an administrator with only a wallet and no extension can set up console signing | VTI-Q60 | 7.4A, 7.5, P1 | Keyring answers today's hand-offs (other bound operations); console signing by B (7.4B), the extension or a passkey |
| Holding an approver or a step-up passkey closes the console-passkey route to console-key enrolment (`credentialNotAccepted`); is that intended, and could an enrolment request accept that approver or a step-up passkey (the console passkey staying refused), revealing nothing per identity? | VTI-Q62 | 7.4A, 7.5, P1 | Keyring does not urge approver enrolment on an administrator who sets up signing with a passkey; B or the extension still works under the rule `"none"` |
| Carry a console key's `authorize/0.1` inside an `admin`-audience `auth/oob` sign-in: terms in the request's and steps' `ext`, the authorization taken in `respond`'s `ext` (the grant unchanged), valid until five minutes after the decision deadline, held without acting on it and returned at `redeem`; and does tf `authorize/0.1` producer item 4 and consumer item 1 allow it? | VTI-Q63 | 7.4B, 7.5, P1 | 7.4B behind a flag; console signing with a passkey in that browser or the extension |
| The member's VTA signs, as the persona through `vault/sign-trust-task`, the documents Keyring asks it to: `auth/step-up/approve-response/0.7` (for `assertionMethod`), `auth/step-up/approver/redeem/start/0.1` and `/finish/0.1`, and `auth/signing-key/authorize/0.1` (for `authentication`). Answered yes by reading (§3.2, §3.5), including what the VTA asks on top: nothing under its default policy configuration, Keyring's existing step-up card under an operator's step-up rule; nothing to ask upstream unless the lab run disagrees | VTI-Q61 | 7.4A, 7.4B lab legs, P1 | 7.4A and 7.4B behind developer flags until their lab legs pass; P1 is 7.5 with a console passkey |
| The console's "Open it in your wallet" link names `link.trustoverip.org`, which had no DNS record on 2026-12-03 and so can serve no app-link association: who serves that host and its association files, or should the console offer a link a wallet can claim? | VTI-Q64 | none (tapping the link, a convenience in 7.4A, P1) | Keyring's scanner reads the console's code (§2.11) |

### 10.2 The VTI design note

- **Where:** VTI repository, `docs/05-design-notes/wallet-sign-in-second-factor.md`, indexed in `docs/README.md`
  Part V. The branch `docs/wallet-sign-in-second-factor` for Brendan's fork (local, one signed, signed-off commit,
  `docs(vtc): propose a passkey second factor after a wallet sign-in`, whose hash changes on each amend, so none is
  written here) on `origin/main` `45acd345d`, where the note is measured; pushed to Brendan's fork and opened as a
  draft PR (7.2).
- **PR:** [OpenVTC/verifiable-trust-infrastructure#3019](https://github.com/OpenVTC/verifiable-trust-infrastructure/pull/3019), a draft
  with maintainer edits on, opened 2026-12-03.
- **What it holds:** the community-side current state, the cited requirements, the alternatives considered, the
  design (session assurance, the configuration rule, the member second-factor routes and the passkey allowance, the
  gate, the console's second factor and console keys, a wallet approver for console-key enrolment, the pages, the
  policy purpose, the mint sites, and a console-key authorization carried in an admin sign-in, the note's §4.9 there), the VTA
  hardening Keyring's P2 meets, the device-bound administrator passkeys, specification text and Appendix F entries,
  security considerations, rollout, tests, open questions (Q9 on the approver or step-up passkey at enrolment, Q10 on
  the sign-in carriage among them) and order of work.
- **How Keyring's asks map to the note's questions:**

| Keyring id | The note's question or section |
|---|---|
| VTI-Q53 | Q1 |
| VTI-Q54 | Q2 |
| VTI-Q55 | Q3 |
| VTI-Q56 | its VTA step-2 section (no separate question) |
| VTI-Q57 | Q5 |
| VTI-Q58 | Q4 |
| VTI-Q59 | Q6 |
| VTI-Q60 | Q8 |
| VTI-Q61 | none: a question for the VTA, outside the note, answered by reading |
| VTI-Q62 | Q9 (the note's §1.5 there, and item 4 of §4.5 there) |
| VTI-Q63 | Q10 (the note's §4.9 there) |
| VTI-Q64 | Q11 (the note's §1.3 there) |

  The note's Q7 (the console routes a below-rule administrator session may still reach) has no Keyring id: it is
  VTI's to settle and blocks nothing here.

### 10.3 Blocked on people and decisions

- Open decisions in §5.2: Brendan.
- VTI maintainers' answers to VTI-Q53 to VTI-Q63, once the note is proposed.

## 11. Open questions

1. How a phone learns that its VTA accepts step 2 in `vault/sign-trust-task` (a version, a capability, or a refusal
   it can recover from), for §3.4. Owner: answered with VTI-Q56.
2. Whether one biometric prompt can cover both the grant and B's authorization, or the VTA's `vault/sign-trust-task`
   gate asks again (§6.5). Settled by reading (§3.2, "What the VTA asks on top"): the VTA asks nothing of its own
   unless its operator has turned policy enforcement on and added a step-up rule for that task; then Keyring's
   existing step-up card and owner check run once, and that VTA session stays raised for 15 minutes. Assumption: the
   default (one prompt); fallback: that card, at most once per 15 minutes on one VTA session. 7.4B's lab leg confirms it. Nothing is
   asked of VTI. Owner: none left.
3. Whether Keyring can read the community's signing-key list as the identity (an identity-signed
   `auth/signing-key/list/0.1` through the VTA), to show and offer to revoke the console keys it allowed. Settled by
   reading: yes (§3.5, "What Keyring keeps"): the VTC answers a list signed by the identity with that identity's keys,
   and accepts a revocation signed by the identity, and Keyring can sign both through the VTA call 7.4B already makes.
   Recommendation: still defer building it, because P1 keeps a local record and names where to revoke (§3.5); the
   trigger to revisit is the first report of a forgotten console key. The preferred design then is a "Console keys"
   list in the community's details: a list request when it opens, each key shown by its fingerprint (§3.5), label,
   expiry and last use, and a "Revoke" action that sends `revoke/0.1` for that key after Keyring's biometric prompt,
   then lists again; it would be a P2 step with no upstream ask. Owner: Brendan, to schedule it or not.
4. How a tap on the console's "Open it in your wallet" link (`https://link.trustoverip.org/t#…`, VTI #3017) could
   open Keyring. Settled for today: it does not (§2.11): Keyring's app links name only its own hosts, and
   `link.trustoverip.org` had no DNS record on 2026-12-03, so it can serve no association file. Recommendation: rely on
   Keyring's scanner (the console shows the code first) and add an app link only if VTI-Q64's answer gives a host that
   publishes Keyring's identifiers. Owner: Brendan to assign, with VTI-Q64.

## 12. Reviews

| Rev | Companion |
|---|---|
| 1 | [`2026-12-03-bam.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam.md): the check of the 2026-11-18 design note against code, and the corrections this plan carries |
| 2 | [`2026-12-03-bam-2.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-2.md): the split of the community-side design into a VTI design note |
| 3 | [`2026-12-03-bam-3.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-3.md): Keyring as step-up approver, and the review of the split applied |
| 4 | [`2026-12-03-bam-4.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-4.md): the best-practice review of the plan and the VTI note, and the fixes Brendan agreed |
| 5 | [`2026-12-03-bam-5.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-5.md): the verification of six findings on the approver and console-key routes, B first then A, the hardening of both, and the 28 findings of an independent review applied |
| 6 | [`2026-12-03-bam-6.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-6.md): VTI #3017 (the console's phone hand-off) and #3016 read against the plan, what A now does today, and the hardening of the code path |
| 7 | [`2026-12-03-bam-7.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-7.md): three open claims settled by reading (VTI-Q61, a wallet redeeming an approver invite, the hand-off link's tap path), and VTI-Q64 |
| 8 | [`2026-12-03-bam-8.md`](./wallet-sign-in-second-factor-plan/2026-12-03-bam-8.md): three more claims settled by reading (what the VTA asks on top of Keyring's prompt, which community an invite belongs to and where to send it, and the signing-key list and revocation), with the assumptions and fallbacks adopted |
