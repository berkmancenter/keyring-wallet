# Post-quantum cryptography — verify first, then sign as ourselves, then carry

**Status:** Draft. Nothing built. Tiers P0 to P2 (§7.0); Brendan decided §11 Q1 to Q5 on 2026-12-04, including Q4's refined carrier and the key-presence rule of Q5. Four upstream asks are recorded but not yet registered (§10).
<!-- plan-format: tiers -->
**Roadmap epic:** none yet.
**Scope:** Keyring verifies the post-quantum (ML-DSA-44) proofs the ecosystem already sends, keeps one register of every key type and cryptosuite it handles, then gives the wallet's own relationship DIDs a post-quantum signing key so the documents and credentials it signs to other wallets carry a post-quantum sibling proof, all additive to today's classical cryptography (this plan's §1).
**Companions:** [`post-quantum-plan/`](./post-quantum-plan/) — review index in §12
**Parent / related:** [`openvtc-integration-plan.md`](./openvtc-integration-plan.md) (its "PQ watch" after the reference ladder), [`../CRYPTO_SUITE_FOLLOWUP.md`](../CRYPTO_SUITE_FOLLOWUP.md) (the Data Integrity suite record), [`relationship-over-tsp-plan.md`](./relationship-over-tsp-plan.md) (TSP revision choice), [`encrypted-key-custody-plan.md`](./encrypted-key-custody-plan.md) (key custody)

## Overview
<!-- plan-part: human -->

> **Human part: for people deciding and reviewing.** What this is, what a person
> sees, how we'll know it works, and what is needed from whom. It adds nothing: the
> numbered precision part below is authoritative, and if the two disagree, the
> precision part wins and this part is the bug.

Communities in the ecosystem already sign some of what they send Keyring twice: once with today's signature and once with a signature designed to survive a future quantum computer. Keyring today checks only the first and ignores the second, so a forged or damaged second signature goes unnoticed. This plan makes Keyring check both. Then, when two people who both have the new setting on make a connection, their wallets sign the messages of that connection twice. A person sees nothing new: documents that verified before still verify, a document whose second signature is broken is refused with the error people already see for a bad signature, and a wallet without the setting is sent exactly what it gets today (§1.1, §3.3, §3.7, §6).

```mermaid
flowchart LR
    A["A community sends a document<br/>signed twice"] --> B["Keyring checks every signature<br/>it knows how to check"]
    B -->|"all pass"| C["Document accepted,<br/>as today"]
    B -->|"any fails"| D["Refused as an<br/>invalid proof"]
    E["Two wallets with the setting on<br/>make a new connection (P1)"] --> F["The messages of that connection<br/>carry two signatures, and<br/>the second one is required"]
    G["A wallet without the setting"] --> H["Gets one signature,<br/>as today"]
```
The only change a person can meet is that a tampered second signature is now refused; signing twice is new in P1, off by default, and only between two wallets that both have the setting on. (§3.3, §3.6, §3.7, §6)

**What people get, and when.** P0 gives integrity checking and readiness: Keyring checks the second signatures communities send, but a community's second signature does not yet make its documents quantum-safe, because the record that says which keys a community holds is itself signed only the classical way. P1 gives real protection against a future forger in one place: between two wallets that both have the setting on, every message of a new connection must carry a valid second signature, so a classical forgery is refused. The credentials those messages carry (the relationship credential, or VRC, and the relationship card, or R-Card) stay classical (§3.3, §9.1, §9.6).

The plan **claims no protection for messages already sent and no confidentiality in P0 or P1**: messages between wallets are encrypted the classical way, and someone who records them now could read them later. The route to that protection is hybrid post-quantum TLS on the servers we run, then relationship messages over post-quantum TSP in P2, once a peer supports it. Also not claimed: CNSA 2.0 compliance (the ecosystem uses ML-DSA-44, ML-DSA-65 and ML-KEM-768, not the NSA's ML-DSA-87 and ML-KEM-1024), hardware protection for post-quantum keys, or protection for connections made before P1, by shared connect, or with the setting off. Every post-quantum key here is a software key kept in the wallet's encrypted store and carried in its backup; while signing, it passes through the app's memory in a way today's keys do not. Nothing post-quantum is sent to a VTA (the person's agent service), which refuses double-signed task documents at the pinned version (§1.2, §3.5, §9.6).

**How it works underneath.** Post-quantum signing in the ecosystem is a *sibling proof*: the document's `proof` is an array holding an `eddsa-jcs-2022` proof and an `mldsa44-jcs-2024` proof, each computed over the document without any proofs. The verifier picks the checker from each proof's `cryptosuite`, each proof's key must be listed under the purpose the proof claims, and a did:peer:4 signer whose document lists an ML-DSA key must supply a verifying ML-DSA proof (the key-presence rule). A wallet creates its per-connection identity, the relationship DID, when the connection completes, before it knows what the other wallet supports, so that first DID is a classical did:peer:0. Inside the relationship exchange, a wallet with the setting on says so in its discovery answer; the proposing wallet then replaces its first DID with a did:peer:4 that lists an Ed25519 key and an ML-DSA-44 key, and the answering wallet does the same when it sees one in the proposal. The DID is written in its long form, so the witness and later verifiers can resolve it without a stored record. The ML-DSA-44 seed is a record in the wallet's Askar store. Post-quantum TSP (ML-KEM-768 with X25519, ML-DSA-65) is a codec proven on the specification's vectors, behind a flag, because no peer builds it yet (§2.3, §2.7, §3.3, §3.5, §3.7, §3.8).

```mermaid
flowchart LR
    DOC["Trust Task document"] --> PS{"proof is an array?"}
    PS -->|"no"| ONE["one proof:<br/>suite must be implemented"]
    PS -->|"yes"| SET["each proof by cryptosuite<br/>via the suite registry"]
    SET --> ED["eddsa-jcs-2022<br/>Ed25519"]
    SET --> ML["mldsa44-jcs-2024<br/>ML-DSA-44, new in P0"]
    SET --> UNK["suite not implemented:<br/>skipped beside a verifying proof"]
    ED --> PUR["key listed under<br/>the proof's purpose"]
    ML --> PUR
    ONE --> KP
    PUR --> POL["every implemented proof verifies,<br/>at least one does"]
    UNK --> POL
    POL --> KP{"did:peer:4 signer lists<br/>an ML-DSA key?"}
    KP -->|"yes"| REQ["ML-DSA proof required"]
    KP -->|"no"| OK["accepted"]
```
New in P0: the registry, the ML-DSA-44 checker, the purpose check, the skip rule (Brendan, 2026-12-04) and the key-presence rule (Brendan, 2026-12-04). (§3.2, §3.3, §11 Q1, §11 Q5)

```mermaid
sequenceDiagram
    participant A as Proposer wallet
    participant B as Responder wallet
    Note over A,B: connection completes
    A->>B: announcement, bootstrap did:peer:0
    B->>A: announcement, bootstrap did:peer:0
    A->>B: discovery query
    B->>A: discovery answer, propose entry with offeredExt pq-relationship
    Note over A: replaces its bootstrap DID with a did:peer:4 PQ relationship DID
    A->>B: propose, relationshipDid in long form
    Note over B: sees a PQ relationship DID, replaces its own
    B->>A: response, relationshipDid in long form
    A->>B: issue document, Ed25519 and ML-DSA-44 proofs
```
P1's exchange when both wallets have the setting on: the offeredExt entry, the two replacements and the two-proof documents are new; with either setting off, both keep the bootstrap did:peer:0 and one proof, as today. (§2.7, §3.6, §3.7)

**How we'll know it works**

| Claim | Proved by | Runs where | Status |
|---|---|---|---|
| A live community's two-signature status list verifies on both signatures | jest, real VTC fixture (§8.1) | CI | Planned |
| A tampered post-quantum signature, or a key not authorised for the proof's purpose, makes the document fail | jest, mutated fixtures (§7.3) | CI | Planned |
| Purpose checking does not break real VTA and community documents | jest on documents captured from the lab stack at the pinned VTI (§7.3) | Lab, then CI | Planned |
| A document stripped to its classical signature under a post-quantum relationship identity is refused | jest, key-presence tests (§7.3) | CI | Planned |
| Every key-type table in the code reads from one registry | jest, codec round-trips; grep guard (§7.1) | CI | Planned |
| ML-DSA-44 checking and signing are fast enough on a phone | timing probes on Hermes (§8.4) | Physical phones, by hand | Not run |
| The post-quantum seed survives export and import, is not held after lock, and never reaches a log | jest, store export and import, logging capture (§7.4) | CI | Planned |
| The exchange replaces both first DIDs in the real message order | jest, real handlers in order (§7.5) | CI | Planned |
| Two wallets with the setting on exchange double-signed documents, unwitnessed and witnessed; with it off on one side, nothing changes | jest plus two-emulator ceremonies (§7.6, §8.2) | CI and emulators | Planned |
| Post-quantum TSP opens the spec's own test vectors | jest, `direct-hpke-base-pq` vectors (§7.7) | CI | Planned |
| Post-quantum TSP works with a live peer | none possible yet: no peer builds it (§8.3) | Not covered | Blocked |
| A VTA accepts double-signed documents | none possible: the pinned VTA refuses them (§8.3) | Not covered | Blocked |
| Post-quantum keys are hardware-protected | not claimed (§9.2) | Not covered | Not claimed |

Emulators prove the protocol, the order and the sizes, not timing or hardware attestation (§8.2, §8.4).

**Where it stands:** a draft; nothing is built. P0 and P1 depend on no one outside Keyring; step 7.3 needs documents captured from our own lab stack. Live post-quantum TSP waits on an ecosystem peer that builds it, and post-quantum signatures toward a VTA wait on VTI (§7.3, §10, §11).

**Open decisions**

No question is open. Two decisions were confirmed by Brendan on 2026-12-04, after the second review's fixes:

| Question | Recommendation | Who decides | By when, or what it blocks |
|---|---|---|---|
| Is the carrier of Q4 (how a wallet says it supports this) an extension on the proposal's discovery entry, rather than a new entry in the list of supported tasks? | Yes: the query already returns that entry, older wallets still read it, and a new entry would never be returned by the existing filter (§3.7, §11 Q4) | Brendan | Decided 2026-12-04: yes. Was blocking step 7.5 (P1) |
| Must a did:peer:4 signer that lists a post-quantum key always supply a valid post-quantum signature? | Yes, for did:peer:4 only: without it the second signature protects nothing; for a community's DID it would add nothing and refuse valid documents (§3.3, §11 Q5) | Brendan | Decided 2026-12-04: yes. Built in step 7.3 (P0); the P1 protection claim rests on it |

**Decisions made**

| Decision | Who | When | Why |
|---|---|---|---|
| A sibling in a suite Keyring does not implement is skipped when another proof verifies; every implemented proof must verify | Brendan | 2026-12-04 | VTI does the same, and rejecting would break every community the day it adds a third suite (§11 Q1) |
| The wallet's own relationship DIDs carry the first post-quantum key, in P1; no witness, persona or lab-only producer first | Brendan | 2026-12-04 | It is the long-term design and covers what one wallet signs to another; a VTA refuses double-signed task documents and the witness has no identity of its own to add a key to (§11 Q2) |
| One random post-quantum seed per relationship, in the wallet's store and its backup | Brendan | 2026-12-04 | The same custody at rest, backup and failure scope as today's per-relationship keys, with no new format (§11 Q3) |
| Wallets signal support through the discovery exchange the ceremony already runs: additive, read before the new DID is made, ignored by older wallets; carrier refined to an `offeredExt` on the propose entry | Brendan (carrier confirmed 2026-12-04) | 2026-12-04 | No version bump, and the information arrives before the post-quantum DID is made (§3.7, §11 Q4) |
| The key-presence rule for did:peer:4 signers | Brendan (confirmed 2026-12-04) | 2026-12-04 | It is what makes the P1 signature a protection (§3.3, §11 Q5) |

**Not doing:** AnonCreds, DIDComm encryption, OpenID and SD-JWT post-quantum profiles, post-quantum signatures toward a VTA or through Credo's JSON-LD signer (the VRC, the R-Card, witness credentials, the older connection-credential offer), shared-connect relationships, did:webvh log signing, CNSA 2.0 parameter sets, hardware-held post-quantum keys, migrating existing connections, re-signing stored credentials (§1.2, §9.6).

---

<!-- plan-part: precision -->

> **Precision part: for implementers and agents.** Complete, exact and normative:
> implement from this part. Sections are numbered, and a bare `§n` means this
> plan's section n.

## 1. Scope, non-goals and baseline

### 1.1 Scope

1. **Verify (P0).** Keyring verifies `mldsa44-jcs-2024` Data Integrity proofs that arrive as siblings of `eddsa-jcs-2022` in a proof set on Trust Task documents, fails closed when such a proof is present and does not verify, binds every proof's key to the proof's purpose, requires a verifying ML-DSA proof from a did:peer:4 signer whose document lists an ML-DSA key under the proof's purpose (the key-presence rule, §3.3 item 8), decodes ML-DSA Multikeys (multicodec `0x1210`/`0x1211`/`0x1212`) and `u` or `z` proof values, and keeps every key type, KEM and cryptosuite it handles in one registry instead of the ad-hoc tables of §2.2. A crypto inventory document lists every place Keyring signs, verifies, encrypts or stores a key, and the TLS key exchange of every endpoint it talks to.
2. **Sign as ourselves (P1).** The wallet holds a persistent ML-DSA-44 seed per relationship in its Askar store (backed up and restored with the store). When both wallets of a Trust Task relationship exchange (the VRC ceremony) have the flag on, each replaces the bootstrap did:peer:0 it announced at connection time with a did:peer:4 relationship DID listing that ML-DSA-44 key beside the Ed25519 key (§3.7), and the Trust Task documents it signs under that DID (the issue leg, the witness share and submit, approvals) carry an `mldsa44-jcs-2024` sibling proof, behind a flag that is off by default. The credentials themselves (the VRC and R-Card, signed through Credo's JSON-LD signer) stay classical, and shared-connect relationships stay did:peer:0 (§1.2). The TSP codec can open, verify and pack the TSP post-quantum suite (hybrid KEM `0x647a`, ML-DSA-65), proven on the specification's own vectors, behind a flag that is off by default.
3. **Carry (P2).** The witness signs post-quantum siblings under an identity designed for it; a policy for long-lived credentials; the hardware P-256 binding as an `ecdsa-jcs-2019` sibling where the investigation of step 7.10 shows it fits; live post-quantum TSP with a peer once one exists.

### 1.2 Non-goals and non-claims

- **No protection for traffic already sent, and no confidentiality claim in P0 or P1.** Harvest-now-decrypt-later protection starts with the first post-quantum TSP message to a peer that publishes a hybrid key (§3.8, P2); nothing retroactive. Everything this plan leaves unprotected is listed in §9.6.
- **No PQ on the credentials of the ceremony.** The ceremony's VRC is signed by `agent.w3cCredentials.signCredential` with a JSON-LD proof type (`ceremony.ts:1389-1401`) and the R-Card through the same Credo path (`vrc-manager.ts:879-920`); both stay classical (the Credo JSON-LD bullet below). In P1 the post-quantum sibling is on the Trust Task documents that carry and accompany them (§3.6).
- **No PQ on shared-connect relationships in this plan.** The shared-connect path has no discovery exchange (no file under `packages/core/src/modules/trust-tasks/module/sharedConnect*.ts` mentions discovery) and so no capability carrier; its relationship DIDs stay did:peer:0 (§3.7). Its receiver learns to read proof sets (step 7.6) so a later capability carrier needs no receiver change.
- **No CNSA 2.0 claim.** CNSA 2.0 names ML-KEM-1024 and ML-DSA-87; the ecosystem uses ML-DSA-44 (Data Integrity; upstream has no Data Integrity suite for ML-DSA-65 or -87, and its signer fails on them, §2.3), ML-DSA-65 and ML-KEM-768 (TSP), and the W3C draft suites centre on ML-DSA-44. Keyring follows the ecosystem; the tension is recorded in §5. The NSA release of 2026-12-02 that prompted this plan is **unverified**: the primary page returned HTTP 403, details come from secondary coverage, that coverage conflicts on whether AI-aided cryptanalysis drove the timing, and officials reportedly said there is no immediate widespread threat. **Assumption:** its milestones (crypto-agility, inventory, a 2027-01-01 acquisition milestone) apply to national security systems, which Keyring is not. Reason: it is not readable at source. Fallback, same tier: the inventory (step 7.1) is what any such requirement asks for first, so P0 is unchanged either way.
- **No hardware-held post-quantum keys.** Secure Enclave and StrongBox keys are P-256 only in Keyring (`packages/core/src/hardware-signing/key.ts:8`, `:91`). Platform ML-DSA (Apple CryptoKit on iOS 26, Android 17 Keystore) is announced, but Secure Enclave residency, StrongBox support and attestation of such keys are unconfirmed; this plan does not use them (§9.2).
- **No post-quantum sibling on any document bound for a VTA.** The VTA's Trust Task intake reads `proof` as one object and refuses an array (§2.3); the wallet never adds a PQ sibling to a document signed by a persona, wallet, mailbox or join DID (§3.6, §10 PQ-ASK-4).
- **No PQ VRC or VWC through Credo's JSON-LD path.** The legacy DIDComm VRC offer (`eddsa-rdfc-2022` or `Ed25519Signature2018` through Credo issue-credential v2) and the witness's VWCs (mirrored through Credo jsonld) stay classical: Credo's JSON-LD signer has no ML-DSA suite and this plan adds no non-Credo signer for them (§2.2, §5).
- **Out of scope:** AnonCreds (CL signatures have no post-quantum replacement in scope here); DIDComm v1/v2 packing (hardcoded inside the patched `@credo-ts/didcomm`, this plan's §2.4); OpenID for VC holder proofs and SD-JWT VC / mdoc (no post-quantum profile found; the holder-proof allowlist stays `EdDSA`/`ES256`, `packages/core/src/modules/openid/offerResolve.tsx:178-182`, `:271`); post-quantum did:webvh log signing and post-quantum DID update keys (VTI keeps the log key Ed25519, this plan's §2.3; the task force's conventions allow `mldsa44`/`mldsa65` update keys, `specs/vta/_shared/0.3/CONVENTIONS.md:63`; fallback: Ed25519 logs, unchanged); PQ keys on the VTA-held persona (needs VTA ingress for proof sets first, PQ-ASK-4); migrating existing did:peer:0 relationship DIDs (they stay classical, this plan's §9.4); the mediator (no PQ found upstream); `mldsa44-rdfc-2024` and the RDF-canonicalised VRC path; SLH-DSA signing; re-signing stored credentials.
- **No new user-facing screen** in any tier (§6).

### 1.3 Baseline

- Keyring code read at `main` `11ccf236c`; `origin/main` has since moved to `219975e3c` (the later commits do not touch the code this plan cites, to be re-checked when 7.1 starts).
- Upstream, read at the pins in `scripts/openvtc/PINS.json` with `git show <pin>:<path>` (the working trees in `external/` are older than the pins): verifiable-trust-infrastructure `97fda9813` (vta-service 0.84.0), vta-browser-plugin `bf92427`, openvtc `2a4fa2b`, dtgwg-trust-tasks-tf `2a66a0351` (Trust Tasks framework "Version 1.0", "Working Draft 0.7.0"). affinidi-tdk-rs pin `7609754e` is **not present** in the clone; its citations are at `ea5af5025` (2026-09-23, older than the pin) and are marked so.
- Dependencies at baseline: `@credo-ts/*` `0.7.1-pr-2704-20260909134930` (patched), Askar `@openwallet-foundation/askar-shared` 0.6.0, `@noble/ciphers` 2.4.0, `@noble/curves` 2.0.1 and `@noble/hashes` 2.0.1 for the workspaces (§3.4 lists every copy in `yarn.lock`); `@noble/post-quantum` not installed. The latest published `@noble/post-quantum` is 0.7.1 (2026-08-27); its tarball was read (not run) for this plan: it exports `ml-dsa.js`, `ml-kem.js`, `slh-dsa.js`, `hybrid.js` (also `falcon.js`), and pins `@noble/ciphers`, `@noble/curves` and `@noble/hashes` at exactly `2.4.0` (its `package.json:11-13`).

### 1.4 Words

- **Sibling proof / proof set:** a `proof` member that is an array of independent Data Integrity proofs, each over the document with the whole `proof` member removed (W3C Data Integrity, "Proof Sets").
- **Seed key:** the 32-byte ML-DSA private seed (multicodec `0x131a`–`0x131c`); **expanded key:** the full FIPS 204 private key (2560 B for ML-DSA-44, 4032 B for ML-DSA-65).
- **Pure ML-DSA:** FIPS 204 `ML-DSA.Sign` with an empty context string, not HashML-DSA (prehash) and not `Sign_internal`; signature sizes are the same, so a wrong mode is invisible until a cross-implementation check.
- **PQ relationship DID:** a did:peer:4 relationship DID whose document lists an ML-DSA-44 `Multikey` under `assertionMethod` (§3.5), always written in its long form (§3.5). A **classical relationship DID** is today's did:peer:0. The **bootstrap DID** is the did:peer:0 a wallet creates and announces when a connection completes (§2.7).
- **PQ-capable peer:** a peer wallet that advertises the capability of §3.7 in its discovery answer, or whose relationship DID received in a propose is a PQ relationship DID.

## 2. Current state

### 2.1 Keyring has no post-quantum code

- No source file implements ML-DSA, ML-KEM, X-Wing or SLH-DSA. The only post-quantum references are the proof-set handling in `packages/trust-tasks/src/documentProof.ts:425-432` (comment) and tests (`packages/core/src/modules/trust-tasks/__tests__/proofSet.test.ts`, `communityCardDisplay.test.tsx:82`, `packages/core/__tests__/helpers/cardVault.ts:61-65`). `yarn.lock` holds only `@peculiar/asn1-x509-post-quantum` (ASN.1 types, a transitive dependency, no algorithms).
- **Credo** has no post-quantum key type. Its JWA signature list is closed: `HS256…HS512, RS256…RS512, ES256…ES512, PS256…PS512, EdDSA, Ed25519, ES256K` (`node_modules/@credo-ts/core/build/modules/kms/jwk/jwa.mjs:10-24`); its key types are `ec`, `oct`, `okp`, `rsa` (no `AKP`, the JOSE post-quantum key type). No file under `@credo-ts/core/build` mentions ML-DSA or `0x1210`.
- **Askar 0.6.0** key algorithms are AES, BLS12-381, ChaCha20, Ed25519, X25519, secp256k1, P-256, P-384 (`askar-shared/build/enums/KeyAlgorithm.d.ts:1-17`); no post-quantum.
- **KMS backends:** Ephemeral, Askar, SecureEnvironment, in that order, Ephemeral the default (`app/src/utils/bc-agent-modules.ts:92-105`). The Ephemeral backend (`packages/core/src/modules/trust-tasks/module/EphemeralKeyManagementService.ts`) wraps Credo's `AskarKeyManagementService` (`:76`) over an in-memory Askar store (`Store.provision({ uri: 'sqlite://:memory:' … })`, `:276-280`), claims only `vta-copy:` key ids (`vtaKeys.ts:115-118`; `:109-111`, `:136`), takes JWK imports only (`importKey`, `:141`), sends `createKey`, `deleteKey` and `randomBytes` to the wallet's Askar store (`:120-123`), is cleared on lock by `dropInMemoryKeys` (`:369-373`, called from `app/src/utils/agentShutdown.ts:10-17`), and refetches a dropped key through `setMissingKeyFetcher` (`:215`, `:222-231`, wired in `vtaKeys.ts:158-168`).

### 2.2 Where key types and suites are hardcoded

| Place | What is fixed | Cite |
|---|---|---|
| Trust Task document proofs, sign | `cryptosuite: 'eddsa-jcs-2022'`, `kms.sign({ algorithm: 'EdDSA' })`, `proof` a single object, default purpose `assertionMethod` | `packages/trust-tasks/src/documentProof.ts:233-305` (`:265`, `:269`, `:294-298`, `:302`) |
| Trust Task proofs, `verifyDocumentProof` | single proof: `eddsa-jcs-2022` only (`:452`), `z` proof values only (`:467`); proof set: filters to `eddsa-jcs-2022` (`:433-436`), requires ≥1 and all of them to verify (`:437-441`), **ignores every other sibling**, so a tampered `mldsa44-jcs-2024` proof is not noticed, and a set holding only ML-DSA is rejected (`:437`); `proof: []` returns `false` through the same filter; with no `requiredPurpose` and no id match it falls back to the controller's **first** key (`firstSigningVerificationMethod`, `:147-156`, used at `:492`) | `documentProof.ts:403-501` |
| Trust Task proofs, `verifyTrustTaskProof` (vta-sdk mirror) | **rejects any proof array**, `[]` included (`:546`, "not one Data Integrity proof"); suite ≠ `eddsa-jcs-2022` (`:549`); `z` only (`:554`); deliberately does **not** check that the key is listed under `proofPurpose` (`:532-534`), citing vta-sdk at VTI `ed672fff` (`:514-516`), a rationale stale at the pin (§2.3) | `documentProof.ts:538-589` |
| Trust Task JWT form, `signCompactJws` | header `alg: 'EdDSA'` and KMS `algorithm: 'EdDSA'` (ML-DSA keys sign no JWS upstream either, §2.3) | `documentProof.ts:372-389` (`:381`, `:386`) |
| Key bytes from a verification method | Credo `getPublicJwkFromVerificationMethod`, then `ed25519.verify` | `documentProof.ts:494-497`, `:574-583` |
| VTA key import | multicodec table `ed01`/`ec01`/`8026`/`8226` and a 34-byte length check | `packages/core/src/modules/trust-tasks/module/vtaKeys.ts:32-54` |
| did:key building | `0xed 0x01` prefix | `module/oobSignIn.ts:297-300`, `module/uvKey.ts:69-72` (the witness-server has no prefix literal, only `'z6Mk'` string checks at `WitnessService.ts:1043`, `:1110`) |
| Relationship DIDs | did:peer:0, one Ed25519 key in Askar, one per counterparty (`numAlgo: PeerDidNumAlgo.InceptionKeyWithoutDoc`, `createKey: { kty: 'OKP', crv: 'Ed25519' }`) | `packages/core/src/modules/vrc/vrc-manager.ts:569-622` (`:600-606`); map in `RelationshipDidRepository` |
| Relationship DID announcement | legacy basic message `vrc:relationshipDid:<did> vrc:rceVersion:6`, parsed by `/vrc:relationshipDid:(did:peer:[a-zA-Z0-9]+)/`, which truncates a did:peer:2 or long-form did:peer:4, sent at connection time before any discovery (§2.7); Trust Task path: `{ relationshipDid }` in `propose`/`#response` | `vrc-manager.ts:136`, `:155-160`, `:1510`; `trust-tasks/ceremony.ts:488`, `:634`, `:1253-1262` |
| Ceremony VRC | signed by Credo `w3cCredentials.signCredential` (`ClaimFormat.LdpVc`, proof type from `getVrcJsonLdProofOptions`, verification method `verificationMethod[0]` of the relationship DID), then carried in the `issue` Trust Task document signed by `signDocumentProof` | `trust-tasks/ceremony.ts:1389-1401`, `:1488-1498` |
| VRC JSON-LD proof (legacy DIDComm offer) | `eddsa-rdfc-2022` for DI-capable peers (RCE ≥ 3), else `Ed25519Signature2018`, through Credo issue-credential v2 jsonld | `vrc-manager.ts:499-501`, `:531-545`, `:817-829`; `services/EddsaRdfc2022DataIntegritySuite.ts:20-23` |
| Shared-connect VRC | `eddsa-jcs-2022` through `signDocumentProof(agent, credential, myRelationshipDid, { carryContext: true })`; the receiver's `proofOf` reads only `proof[0]`, so a set whose first proof is not JCS falls through to Credo's JSON-LD verify and fails | `module/sharedConnectCredential.ts:36-55` (`:44`), `:57-63`, `:77-78`; suite `sharedConnectDecisions.ts:36-42` |
| Witness Trust Task replies | signed with the **connection DID** (`signDocumentProof(this.host.agent, reply, myDid)`, `myDid = connection.did`), which Credo creates (did:peer:4 for DID exchange by default, did:peer:2 for DIDComm v2 OOB) | `packages/witness-server/src/trustTasks/WitnessTaskSessions.ts:216`, `:267`, `:301-303`; `WitnessService.ts:210`; Credo `DidCommConnectionsModuleConfig.mjs:37` |
| Witness VWC | issuer did:peer:0 (`WitnessService.ts:1021`, `:1153`) or the configured `issuerDid`/`issuerDidSeed`/`issuerKeyFile` (`config.ts:54-72`, preference at `WitnessService.ts:819-838`); proof mirrors the observed VRC (`eddsa-rdfc-2022` or `Ed25519Signature2018`) through Credo jsonld `offerCredential`; no `did.json` is served | `vrc-shared/src/dataIntegritySuite.ts:85-107`, `WitnessService.ts:2452-2466` |
| TSP HPKE | `KEM_ID 0x0020` DHKEM(X25519, HKDF-SHA256), `KDF_ID 0x0001`, `AEAD_ID 0x0003` ChaCha20Poly1305, 32-byte lengths | `packages/trust-tasks/src/tsp/hpke.ts:38-49` |
| TSP outer signature | indexed Ed25519, 64 B; decoding refuses anything else | `tsp/rev3.ts:12`, `:51`, `:427`, `:437` |
| TSP ports | `SigningKey`, `KeyAgreement.agree()` (raw DH), `ResolvedVidKeys` documented as 32-byte keys | `tsp/ports.ts:20-67`; implemented in `packages/credo-tsp-adapter/src/identity.ts:81-144` |
| OID4VC holder proof | `EdDSA`/`ES256` | `modules/openid/offerResolve.tsx:178-182`, `:271` |
| Hardware key | P-256 ECDSA | `hardware-signing/key.ts:8` |

### 2.3 What the ecosystem does (at the pins)

- **Data Integrity.** The VTC signs its own documents with a proof set: `eddsa-jcs-2022` (`#key-0`) plus `mldsa44-jcs-2024` (`#key-2`); ML-DSA-65 and -87 have no Data Integrity suite there and fail at signing (VTI `vtc-service/src/credentials/signer.rs:127-145`). The VTC host template lists Ed25519 `#key-0`, X25519 `#key-1`, ML-DSA-44 `#key-2` (in `assertionMethod` only), and the PQ slot falls back to Ed25519 on a VTA that cannot make ML-DSA keys (`vta-sdk/templates/vtc-host.json:35-41,54-83`). Our fixture is a real capture: `packages/core/src/modules/trust-tasks/__tests__/fixtures/vtc-status-list-proof-set.json` (vtc-service 0.11.58, 2026-09-21): an `mldsa44-jcs-2024` proof value of 3306 base58 characters (2420 B) and an ML-DSA-44 Multikey of 1796 characters (`z`, base58btc).
- **Where VTI accepts a proof set, and where it does not.** `verify_proof_set` (`vta-sdk/src/trust_task_proof/proof_set.rs`) is called by the vetting path (`vetting/mod.rs:148`), the VC paths of `vta-service/src/operations/witness.rs:1040` and `room_profile.rs:209`, `vta-vault/src/di_verify.rs:111`, `vtc-client/src/rooms/body.rs:309` and `vti-witness/src/presentation.rs:129,244,318`. **The VTA's Trust Task intake does not:** `verify.rs:278-288` (`split_received`) takes `obj.get("proof")` and `:294-295` deserialises it as one proof, mapping an array to `DiProofError::NotDataIntegrity`. Every VTA ingress goes through that verifier (`vta-mobile-core/src/session.rs:514`, a test docstring: "the verifier every VTA ingress uses (`verify_trust_task_proof_value`)"), including `trust_tasks/received.rs:67,188,203`, `trust_tasks/auth.rs:173`, `trust_tasks/mod.rs:1370`, `operations/witness.rs:789`, `operations/outbound.rs:1274`, the PCS trustee and voter paths, and in vta-sdk `agent_session.rs:244`, `notifications.rs:300`, `task_consent.rs:197`, `client/mod.rs:2450`. So a VTA refuses a Trust Task document that carries a PQ sibling (§10 PQ-ASK-4).
- **Purpose binding upstream.** At the pin `verify_trust_task_proof_with` goes through `verify_core`, which binds the key to the declared purpose: "VTI-KEY-022: the key must be one the signer authorised for the purpose the proof declares, not merely a key its DID document lists." (`verify.rs:332-334`, `PurposeBound::for_proof`). A key not listed under the purpose fails as `VerifyFailed` (`:59-60`); `WrongPurpose` (`:68-72`) is only the approval path's "declares a purpose other than the one this document needs" (`:362`).
- **Proof sets upstream.** VTI applies `RequireAll`, "at least one proof, and **every** proof present must verify" (`proof_set.rs:28`), but **skips** a proof whose suite it does not implement (`:34-40`, `:86-88`) and refuses only when no checkable proof remains (`:97-101`); callers can insist with `require_suites` (`:116-133`); errors `ProofSetError { Missing, NotAnObject, Unreadable, NotVerified }` (`:217-231`). An empty array is malformed: "proof block is an empty array; a document with no proof is unsigned, which is a different thing from one whose proofs did not verify" (`:76-81`), surfaced as `Unreadable` (`:226-227`). affinidi has `VerifyPolicy { RequireAll, RequireAny, RequireThreshold(usize) }` (`multi.rs:57-67,173-183`) and fails an unknown suite name with `UnsupportedCryptoSuite` (`crypto_suites.rs:82`). openvtc verifies `mldsa44-jcs-2024` (`openvtc-core/src/proof_check.rs:82-84`) but refuses ML-DSA keys as its own secrets (`config/keys.rs:455-466`).
- **Signature and key sizes.** ML-DSA-44 signature 2420 B, public key 1312 B (affinidi `crates/core/affinidi-crypto/src/ml_dsa.rs:207,210,267,271`, at `ea5af5025`). ML-DSA-65 signature 3309 B (affinidi-tsp `src/crypto/ml_dsa.rs:31-32`).
- **Multicodec.** ML-DSA-44/65/87 public `0x1210`/`0x1211`/`0x1212`; private seeds `0x131a`–`0x131c`, used rather than the expanded-key codes `0x1317`–`0x1319` because private keys are stored as 32-byte seeds (affinidi `crates/core/affinidi-encoding/src/multicodec.rs:33-36,46-51`, at `ea5af5025`).
- **Other suites exist.** affinidi defines `mldsa44-rdfc-2024`, and `slhdsa128-jcs-2024`/`slhdsa128-rdfc-2024` behind `slh-dsa` (`crypto_suites.rs:46-61`); VTI enables only `ml-dsa` (VTI `Cargo.toml:187-196`). The framework pins `slhdsa128-jcs-2024` too (§4).
- **VTA keys and signing.** `KeyType` includes `MlDsa44` and `MlDsa65` (`vta-sdk/src/keys/mod.rs:11-31`), derived from BIP-32 paths with a domain label separate from Ed25519's (`vta-keys/src/derivation.rs:86-105`). VTI's `vault/sign` algorithms are only `EdDSA` and `ES256` (`vta-sdk/src/protocols/key_management/sign.rs:11-18`), and it signs `domain || 0x00 || payload` under `vti.vta.opaque-signing.v1` (`sign.rs:23` re-exporting `vta-signing/src/framing.rs:12`, `:20-25`): "the resulting signature verifies as *an opaque-signing payload* and as nothing else", so `vault/sign` cannot produce a Data Integrity signature for any algorithm. "ML-DSA keys sign no JWS" (`vta-sdk/src/jws.rs:95`). `QuantumPosture` has no post-quantum key-agreement value (`vta-sdk/src/keys/mod.rs:56-70`).
- **TSP.** affinidi-tsp has a `pq` feature, off by default because the CESR code `1AAQ` is provisional (`crates/messaging/affinidi-tsp/Cargo.toml:28`, `docs/tsp/post-quantum.md:82-86`, at `ea5af5025`): hybrid KEM codepoint `0x647a` (`src/crypto/hpke_pq.rs:13-28,186`), ML-DSA-65 signatures (`ml_dsa.rs:31-32`), CESR `1AAQ` (`src/message/wire.rs:114-117`); pure ML-DSA, empty context (`ml_dsa.rs:16-20`); the ML-DSA-65 signing key is the **expanded** key the vectors publish (`ml_dsa.rs:40-43`), the KEM private key a 32-byte seed (`hpke_pq.rs:35,68`). **The name trap** (`hpke_pq.rs:11-19`): "The KEM is `MLKEM768-X25519`, codepoint `0x647a`, from [draft-ietf-hpke-pq]. IANA currently assigns `0x647a` to **X-Wing** … The two have identical `Nsecret`, `Nenc`, `Npk` and `Nsk`, so an implementation that resolves the codepoint against IANA and builds the other one gets a decapsulation failure with no length mismatch to catch it — the failure looks like a bad key, not like a wrong algorithm." (`:25-30` adds that the `hpke` crate's `XWing` is the right construction: "Same bytes, two names".) The suite is "settled from the recipient VID's declared key type" (`post-quantum.md:105`); the VID model's keys are `[u8;32]`, so no resolver or SDK carries PQ VIDs yet (`post-quantum.md:68-80`). VTI's `Cargo.lock` builds affinidi-tsp 0.3.0 without `hpke`/`ml-dsa`, so **VTI does not build TSP with `pq`**. vti-tsp-js is "Classical only" (vta-browser-plugin `packages/tsp-js/README.md:190-191`) and skips the PQ vector (`tests/interop.spec-vectors.mjs:119`).
- **did:webvh logs** stay Ed25519 (VTI `vta-service/src/operations/did_webvh/mod.rs:440-470`, citing didwebvh 1.0's `eddsa-jcs-2022` mandate).
- **Keys specification.** `SignAlgorithm` is the closed enum `["EdDSA","ES256","ML-DSA-44","ML-DSA-65"]`, and an unrecognised algorithm is refused (trust-tasks-tf `specs/keys/_shared/0.1/sign-algorithm.schema.json:10-11`).

### 2.4 Keyring's TSP and its vectors

- The codec reads Rev 2, Rev 3 and TSP 1.0 (`tsp/version.ts:30-34`, `shared.ts:14`, `direct.ts:157-166`) and **packs Rev 3 by default** (`direct.ts:128-136`, `:201`; the app calls `createTspCodec()` without options, `module/vtiTsp.ts:117,151`).
- Both vector files carry the PQ identities and vector: `packages/core/src/modules/trust-tasks/__tests__/fixtures/tsp-rev3-spec-vectors.json` (`pq_alice` :69, `pq_bob` :79, `sigKeyType "MlDsa65"` :72/:82, `encKeyType "MLKEM768-X25519"` :75/:85, `direct-hpke-base-pq` :163-168) and `tsp-v1-spec-vectors.json` (from the specification at `ccda6b3` via vta-browser-plugin `bf92427`: `pq_alice` :80, `pq_bob` :90, `direct-hpke-base-pq` :184-189). **No test opens, verifies or packs the PQ vector**; it is touched only by loops checking version markers and envelope fields (`tspV1.test.ts:58-64`, `tspVersion.test.ts:48-50,85-92`).
- DIDComm packing is inside `@credo-ts/didcomm` (patched), out of scope (§1.2).

### 2.5 Credo, DID documents and the wallet store

- **Parsing an unknown verification method does not throw; converting it does.** `DidDocument.verificationMethod` is `Type(() => VerificationMethod)` with no type allow-list (`node_modules/@credo-ts/core/build/modules/dids/domain/DidDocument.mjs:205-210`). `getPublicJwkFromVerificationMethod` (`dids/domain/key-type/keyDidMapping.mjs:30-35`) sends a `Multikey` to `getPublicJwkFromMultikey` (`verificationMethod/Multikey.mjs:31-33`) and `PublicJwk.fromFingerprint`, which throws `Unsupported multicodec public key with prefix …` for `0x1210` (`kms/jwk/PublicJwk.mjs:196-202`).
- **did:peer:4 carries any document; did:peer:2 does not.** `didToNumAlgo4DidDocument` and `didDocumentToNumAlgo4Did` only encode and hash JSON (`methods/peer/peerDidNumAlgo4.mjs:37-84`); `PeerDidRegistrar` accepts a caller-built `didDocument` for numalgo 4 (`PeerDidRegistrar.mjs:84-86`). did:peer:2 converts every key through `PublicJwk.fromFingerprint` (`peerDidNumAlgo2.mjs:65`, `:88`) and throws on `0x1210`. did:peer:0 is one key by construction (`peerDidNumAlgo0.mjs:17`). The resolver decodes a long-form did:peer:4 from the string and resolves a short form only from a stored `DidRecord` (`PeerDidResolver.mjs:33-37`).
- **Creating a did:peer:4 needs the `keys` mapping and returns the long form.** For numalgo 4 the registrar creates no key: it takes `options.keys` (`PeerDidRegistrar.mjs:84-86`) and fails with "Missing required 'keys' linking did document verification method id to the kms key id" when it is empty (`:101-108`); the stored `DidRecord` has the long form as `did`, the short form in `alsoKnownAs` and the alternative-DID tag (`:86-93`, `:109-118`), and `didState.did` is the long form. `signDocumentProof` finds the KMS key through `agent.dids.getCreatedDids({ did: controllerDid })` and the record's `didDocumentRelativeKeyId`, computed by stripping `controllerDid` from the verification method id (`packages/trust-tasks/src/documentProof.ts:351-362`), and falls back to the JWK's legacy key id.
- **Records come back from Askar as strings.** `Entry.value` is a `string` (`@openwallet-foundation/askar-shared/build/store/Entry.d.ts`), so a Credo record's fields pass through the JS heap as an immutable JSON string; an Ed25519 private key in the Askar KMS never does, because `kms.sign` signs inside Askar (`documentProof.ts:293-298`).
- **Where DIDComm would throw on an ML-DSA method.** If the method is in `authentication`: `DidCommMessageSender.mjs:175-178` (no try/catch) and `DidDocument.findVerificationMethodByPublicKey` (`DidDocument.mjs:74-87`, used by `DidCommEnvelopeService.mjs:176`, `DidCommV2Envelope.mjs:214`, `DidCommDocumentService.mjs:222`). If it is anywhere in `verificationMethod`: `findMatchingEd25519Key` (`dids/findMatchingEd25519Key.mjs:17-34`) maps every entry, reached when a v1 service recipient key is X25519. These paths act on **connection** DIDs; relationship DIDs are never connection DIDs (§2.2), so none of them sees a PQ relationship DID. No existing `.yarn/patches/` patch touches these functions.
- **The store and its lifecycle.** The store is opened with `{ id: walletSecret.id, key: walletSecret.key }` (`bc-agent-modules.ts:91`) after `checkWalletPIN` (`packages/core/src/contexts/auth.tsx:101-185`) or biometrics (`:63-70`). Lock is `lockOutUser` (`auth.tsx:194-210`): it removes the saved secret and emits `WALLET_LOCKED_EVENT`; `RootStack.tsx:58` then shuts the agent down (`shutdownAndClearAgentIfExists`, which drops in-memory keys). There is no wallet wipe: `wipeWalletKey` (`services/keychain.ts:68`) removes only the keychain key, and the store is deleted only by restore (`ImportWallet.tsx:244`).
- **Backup and restore copy the whole store.** Export is `agent.modules.askar.exportStore({ exportToStore: { id, key: password, … } })` (`ExportWallet.tsx:125-131`), re-encrypting the whole store under a password the person chooses; restore is `closeStore` → `deleteStore` → `importStore` (`ImportWallet.tsx:239-256`). Any record in the wallet store is therefore in the backup; the Ephemeral backend's in-memory keys are not.
- **Developer flags.** The TSP carriage switch is `enableTspCarriage`: state type `app/src/store.tsx:29-30`, action `:86`, default `:159`, storage key `:200`, reducer persisting it `:277-283`, Developer screen switch `app/src/screens/Developer.tsx:457-469`, loaded in `app/container-imp.ts:428` (`loadSwitch`), applied at agent start (`useBCAgentSetup.ts:149-166`) into a module variable (`packages/core/src/modules/trust-tasks/ceremony.ts:107-111`).
- `.yarn/patches/README.md:11-18` says the installed `@credo-ts/core` reports version `0.6.3`; at baseline `node_modules/@credo-ts/core/package.json` reads `0.7.1-pr-2704-20260909134930`. Either way, the resolved build is the patched 0.7.1 pre-release.

### 2.6 Positions in other plans this plan must agree with

| Where | What it says | How this plan relates |
|---|---|---|
| `../CRYPTO_SUITE_FOLLOWUP.md`, Decisions 10–13 | Credentials move to a proof set `eddsa-jcs-2022` + `bbs-2023`; legacy suites dropped | Compatible and additive: `mldsa44-jcs-2024` is a third sibling on the JCS side. **BBS (BLS12-381 pairings) is not post-quantum**: its unlinkability survives a quantum computer, but its unforgeability does not, so a PQ sibling protects authenticity, never the selective-disclosure half. A credential with all three proofs carries about 3.5 kB more than Decision 10's pair. |
| `delegated-batch-issuance-plan/2026-10-07-bam.md:75-82` | BBS needs the issuer to sign with BBS; Longfellow (mdoc-zk) adopted as target, described as post-quantum | The only post-quantum privacy path in any Keyring plan is Longfellow there; this plan adds none (this plan's §1.2). |
| `openvtc-rooms-plan/2026-10-06-bam.md:45`, `:75` | The rooms design's primitives include X-Wing, ML-KEM, ML-DSA; "post-quantum change signatures" are in the paper but absent from code | Rooms crypto is that plan's; it reuses this plan's registry (this plan's §3.2) when it implements them. |
| `openvtc-interop-harness-plan/2026-09-25-cd.md:125-128` | vta-sdk could not verify a proof set (VTI-44); the harness kept the grant intact rather than strip its PQ proof | At the pin vta-sdk verifies proof sets on the paths of this plan's §2.3, not at Trust Task intake; Keyring never strips a PQ proof. |
| `../VTI_UPSTREAM_FINDINGS.md:2002` (VTI-25) | Post-quantum proof sets grew a reply, suggested as a cause of a lost `verdict.with` | Size is already a delivery risk upstream; this plan's §9.3. |
| `relationship-over-tsp-plan.md` (its Scope) | Moves the relationship ceremony (`vrc/relationships/propose/0.1`, `issue/0.1`) onto TSP | The route to confidentiality for relationship traffic, with this plan's TSP suite (this plan's §9.6). |

### 2.7 The order of a relationship exchange, and what the relationship DID signs

Paths under `packages/core/src/modules/`.

1. **A relationship DID exists before any discovery.** When a VRC connection completes, `announceRelationshipDid` (`vrc/vrc-manager.ts:1463-1530`; called at `:2785`, or deferred through a late-step hold at `:2778` and `:1558`) calls `getOrCreateRelationshipDid` (`:1495`), which creates a did:peer:0 if the counterparty has no record (`:569-622`), stores it on the connection (`:1502`, `setRelationshipDidOnConnection` at `:632`) and sends it in the legacy basic message with `vrc:rceVersion:6` (`:1505-1510`). This message is the bootstrap of the Trust Task dialect too: "The legacy `rceVersion` marker remains the bootstrap — it is what tells us the peer can parse a Trust Task message at all" (`trust-tasks/ceremony.ts:246-249`). A record that exists is reused (`vrc-manager.ts:594-597`).
2. **Discovery runs after it.** On the peer's announcement (`vrc-manager.ts:1887-1904`) the deterministic proposer runs `maybeOpenRelationshipExchange` (`ceremony.ts:251-287`), which sends a discovery query with `patterns: ['vrc/relationships/*', 'witness/*']` (`:338-358`) and, on the answer, opens the exchange only if `vrc/relationships/propose` is listed (`:927-967`); `openRelationshipExchange` then reads the relationship DID with `getOrCreateRelationshipDid` (`:488`), which returns the bootstrap DID. The responder takes its DID at acceptance (`:1253`), also the bootstrap, and only then sends its own discovery query without waiting for the answer (`void sendDiscoveryQuery`, `:1271`).
3. **Discovery answers carry task types, filtered by slug.** `handleInboundDiscovery` lists the registered task types whose slug matches a query pattern (`:885-910`); `slugOfTypeUri` strips only the `https://trusttasks.org/spec/` prefix and the version (`:226-228`), so a type URI on another authority never matches a pattern. Entries may be objects `{ type, offeredExt?, requiredExt? }`: the witness marks `witness/session` with the locality namespace that way (`:415-454`), and every reader of an answer accepts both forms (`:395-397`, `:944`, `:955`). The object form has been read since negotiation was added (`origin/history/bifold` `118fb8cd2`, 2026-08-18).
4. **The propose and its response overwrite the stored counterparty DID.** A first exchange stores the DID a propose names (`ceremony.ts:1245-1250`) and the DID its response names (`:1987-1992`), replacing the one announced by basic message (`vrc-manager.ts:1919-1924`). An upgrade exchange must name the DID already stored and is refused otherwise (`ceremony.ts:1006-1024`, `:1975-2003`).
5. **What is signed under the bootstrap DID before the propose.** For a v4 pair, the announcement-triggered issuance issues the R-Card at once under `myRelationshipDid` (`vrc-manager.ts:780-788`); `issueRCardForAcceptedExchange` issues it again after acceptance (`ceremony.ts:533-537`, `:1297-1300`; `vrc-manager.ts:980-1005`), deduplicated in memory per connection (`:888-893`). Nothing else is signed under the relationship DID before the exchange is accepted.
6. **Shared-connect has no discovery.** Its relationship DID comes from `getOrCreateRelationshipDid` keyed by the encounter VID (`trust-tasks/module/sharedConnect.ts:111`, `:224`; `sharedConnectInviterCeremony.ts:170`), and no `sharedConnect*.ts` module sends or reads discovery.
7. **The witness resolves the parties itself.** It takes the two parties from the session payload (`packages/witness-server/src/trustTasks/WitnessTaskSessions.ts:406`), verifies a submit's proof with `verifyDocumentProof(agent, doc, party)` for each party (`:500-507`), verifies the presentation through Credo (`:539-548`), checks the holder is a party (`:569-572`), and writes the parties into the VWC subject (`:663`); the wallet sends the parties it holds (`trust-tasks/witnessCeremony.ts:310`). Every relationship DID the witness sees must therefore resolve without a record the witness never received.

## 3. Design

### 3.1 Principles

1. **Additive and opt-in, as upstream is.** A post-quantum proof is always a sibling of a classical one Keyring already produces; nothing classical is removed or weakened in any tier.
2. **The suite is read from the proof, the key type from the verification method** (Trust Tasks framework 1.0, "Cryptosuites", quoted in §4). Peers advertise capability through the existing discovery exchange (§3.7); no member is added to a signed document.
3. **One registry.** Every key type, multicodec, JOSE name and cryptosuite name is defined once (§3.2); no module keeps its own prefix table.
4. **Software keys, said plainly.** Every post-quantum private key in this plan is a software key (§9.2).
5. **The wallet signs post-quantum only as itself.** The PQ key belongs to the wallet's own relationship DIDs; no borrowed key and no lab-only producer.

### 3.2 The registry (P0)

New module `packages/trust-tasks/src/crypto/registry.ts` (platform-neutral, no RN or Node imports, as the package rule requires), exported from `@bifold/trust-tasks`:

```ts
export type KeyTypeId = 'Ed25519' | 'X25519' | 'P-256' | 'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87'
export interface KeyTypeEntry {
  id: KeyTypeId
  publicCodec: number          // 0xed, 0xec, 0x1200, 0x1210, 0x1211, 0x1212
  privateCodec?: number        // 0x1300, 0x1302, 0x1306, 0x131a, 0x131b, 0x131c (seed)
  publicKeyLength: number      // 32, 32, 33 (compressed), 1312, 1952, 2592
  privateLength?: number       // 32 for every seed
  signatureLength?: number     // 64 (Ed25519), 2420, 3309, 4627
  jose?: 'EdDSA' | 'ES256' | 'ML-DSA-44' | 'ML-DSA-65' | 'ML-DSA-87'
  postQuantum: boolean
}
export interface CryptosuiteEntry {
  name: 'eddsa-jcs-2022' | 'mldsa44-jcs-2024'
  keyType: KeyTypeId
  canonicalization: 'jcs'
  verify(publicKey: Uint8Array, signedInput: Uint8Array, signature: Uint8Array): boolean
  // No `sign` here: signing is custody, done through a PqSigner port (§3.6), so a platform or
  // hardware ML-DSA signer can replace the seed signer without touching the registry.
}
export type KemTypeId = 'X25519' | 'MLKEM768-X25519'
export interface KemEntry {
  id: KemTypeId
  hpkeKemId: 0x0020 | 0x647a   // DHKEM(X25519, HKDF-SHA256); MLKEM768-X25519 (X-Wing construction, §3.8)
  publicKeyLength: number      // 32, 1216
  encLength: number            // 32, 1120
  privateLength: number        // 32, 32 (seed)
  postQuantum: boolean         // false, true
}
export function kem(id: KemTypeId | number): KemEntry | undefined   // by name or HPKE KEM id
export function decodeMultikey(multibase: string): { keyType: KeyTypeEntry; bytes: Uint8Array; secret: boolean }
export function encodeMultikey(keyType: KeyTypeId, bytes: Uint8Array, secret?: boolean): string  // always 'z'
export function decodeMultibase(value: string): Uint8Array   // 'z' (base58btc) or 'u' (base64url, no padding)
export function cryptosuite(name: string): CryptosuiteEntry | undefined
```

- `decodeMultikey` and `decodeMultibase` accept `z` **and** `u`: the framework pins `u` for ML-DSA-44 keys and proof values while the live VTC publishes `z` (§4, §10 PQ-ASK-1). `decodeMultikey` reads the unsigned-varint codec, looks it up, checks the remaining length equals the entry's length, and throws `UnknownKeyType` or `KeyLengthMismatch` otherwise. Varint forms: `0xed`→`ed01`, `0xec`→`ec01`, `0x1300`→`8026`, `0x1302`→`8226`, `0x1210`→`9024`, `0x131a`→`9a26`.
- Keyring **produces** `z` only (key and proof value), matching the live VTC.
- **Draft identifiers are decoded forever.** The multicodec codes `0x1210`–`0x1212` and `0x131a`–`0x131c` and the suite name `mldsa44-jcs-2024` are drafts (§4), and a did:peer:4 document, being hashed into its DID, keeps whatever code it was made with for as long as the relationship lasts (§3.5). So the registry never removes or renumbers an entry: a code or name changed on final standardisation becomes a second entry (an alias resolving to the same key type or verifier) beside the draft one, Keyring produces the final one from the release that adds it, and decodes both thereafter. A test pins today's codes and names (step 7.1). This is a costly-to-undo choice recorded in §5.
- `ResolvedVidKeys` and the TSP KEM selection (§3.8) read key and KEM types from this registry (`kem()`), not from their own constants.
- The 32-byte bare-key fallback of `vtaKeys.ts:51` stays, as an explicit `fallbackKeyType` argument limited to Ed25519/X25519.
- Replaced by it: `vtaKeys.ts:32-54` `CODEC`/`decodeMultibaseKey`, the did:key prefixes in `oobSignIn.ts:297-300` and `uvKey.ts:69-72`, and the suite string checks in `documentProof.ts` (§3.3). The witness-server's `'z6Mk'` reuse checks (`WitnessService.ts:1043`, `:1110`) test a did:key/did:peer:0 string, not bytes, and stay.
- A verification method to key bytes goes through `publicKeyFromVerificationMethod(vm)` in the registry: `Multikey` → `decodeMultikey(publicKeyMultibase)`; `Ed25519VerificationKey2018/2020` and `JsonWebKey2020` (OKP/EC) → Credo's `getPublicJwkFromVerificationMethod` as today. Credo is never asked to convert an ML-DSA key (§2.5), so no Credo patch is needed on the verify path.

### 3.3 Verifying a proof set (P0)

Both `verifyDocumentProof` (`documentProof.ts:403`) and `verifyTrustTaskProof` (`:538`) use one function, `verifyProofSet(proofs, unsecured, resolveVm, policy)`:

1. `proof` absent → as today (`false` / `unsigned`). `proof: []` is malformed, not unsigned: `verifyTrustTaskProof` returns `{ ok: false, reason: 'proof', detail: 'empty proof set' }` and `verifyDocumentProof` returns `false`, matching `proof_set.rs:76-81`.
2. A single object → a set of one.
3. For each proof: `type !== 'DataIntegrityProof'` → the set fails. `cryptosuite(name)` undefined → the proof is **unimplemented**. Otherwise:
   - the per-suite checks of today run (controller binding, `created` skew for `verifyTrustTaskProof`);
   - `proofValue` is decoded with `decodeMultibase` (`z` or `u`); its length must equal the suite key type's `signatureLength` (2420 for ML-DSA-44, 64 for Ed25519) **before** the verifier is called, else the proof fails;
   - **purpose binding:** the verification method must be listed (by id, or embedded) under `didDocument[proof.proofPurpose]`; a key present only elsewhere in the document fails. This applies to every proof of a set and to every non-`eddsa-jcs-2022` single proof in both verifiers; `verifyTrustTaskProof` applies it to single Ed25519 proofs too, as vta-sdk does at the pin (§2.3). For `verifyDocumentProof` a single Ed25519 proof keeps today's behaviour, including the `firstSigningVerificationMethod` fallback (`:492`), so no existing caller changes, except for a did:peer:4 signer (item 8). The looser single-proof check is a residual: a set stripped to its Ed25519 proof from a signer that is not a did:peer:4 is checked without purpose binding in `verifyDocumentProof` (§9.6); binding purpose for every single proof there is later work once its callers are inventoried as 7.3 does for `verifyTrustTaskProof`. The fallback is **never** used for a proof in a set of two or more, nor for a non-Ed25519 suite;
   - the key's registry type must equal the suite's `keyType` (an Ed25519 key named by an `mldsa44-jcs-2024` proof fails);
   - the suite verifies `SHA-256(JCS(proofConfig without proofValue)) ‖ SHA-256(JCS(document without proof))`, the same signed input as `:470-475`.
4. **Policy (Brendan, 2026-12-04, §11 Q1):** the set passes when every implemented proof verifies and at least one does. A single proof that is unimplemented fails (`proofInvalid`; the framework's "An unsupported suite is a failure, not an absence"). An unimplemented proof **beside** a verifying one is skipped, matching VTI's `proof_set.rs:34-40`.
5. **`requireSuites` option:** a caller (a task whose specification requires a quantum-resistant suite, §3.9) can require named suites to be present and verifying; their absence fails the set. The key-presence rule (item 8) applies without it.
6. ML-DSA-44 verification: `ml_dsa44.verify(signature, message, publicKey)` from `@noble/post-quantum/ml-dsa.js`, with no options. In 0.7.1 this is pure ML-DSA with an empty context: `verify` passes `getMessage(msg, opts.context)` to the internal verifier (`ml-dsa.js:665`), and `getMessage(msg, ctx = EMPTY)` returns `0x00 ‖ len(ctx) ‖ ctx ‖ msg` (`utils.js:410-416`), FIPS 204's `M'` for pure ML-DSA. Unknown option keys are rejected (its `README.md:180-181`).
7. Errors: `verifyTrustTaskProof` keeps its `{ ok: false, reason: 'proof', detail }` shape; the detail names the suite and proof index (`mldsa44-jcs-2024 proof 1 does not verify`, `proof 1 key not authorised for assertionMethod`). The signer returned is the DID of the first verifying proof; all verifying proofs must name the same DID, else `proof` with detail `proofs name different signers`.
8. **Key-presence rule (§11 Q5).** When the signer is a did:peer:4 and its resolved document lists a key of a post-quantum type (registry `postQuantum: true`) under the purpose a proof declares, the document passes only if, for that purpose, a proof whose suite uses that key type is present and verifies; a document with only an Ed25519 proof under that purpose fails (`verifyTrustTaskProof`: `proof`, detail `ML-DSA proof required by the signer's DID document`; `verifyDocumentProof`: `false`). For a did:peer:4 signer, purpose binding (item 3) also applies to a single Ed25519 proof in `verifyDocumentProof`, with no first-key fallback. Why only did:peer:4: its DID is a hash of its whole document, so the ML-DSA key's presence cannot be removed without changing the DID, and a quantum attacker who can forge Ed25519 still cannot strip the requirement. It is not applied to other methods in this plan. For a did:webvh signer (a VTC) the document comes from a log signed with Ed25519 (§2.3), so a quantum attacker could rewrite the document and drop the ML-DSA key; the rule would add no assurance there, and a VTA-path document from such a signer is single-proof by necessity (PQ-ASK-4), so applying it would refuse valid documents. **A VTC's ML-DSA proof therefore carries no post-quantum assurance for Keyring until its DID log is signed post-quantum**; it is checked for integrity (items 3 and 4), not relied on for authenticity. A did:key or did:peer:0 holds one Ed25519 key and is unaffected.

### 3.4 Dependencies (P0)

- Add `@noble/post-quantum` at exactly `0.7.1` (or the release current at implementation, recorded in the PR) to `packages/trust-tasks`, `packages/core` and `packages/witness-server`. It pins `@noble/ciphers`, `@noble/curves` and `@noble/hashes` at exactly `2.4.0`.
- `yarn.lock` today holds `@noble/hashes` 1.4.0 (`:6953`), 1.6.1 (`:6960`), 2.0.1 (`:6967`), 2.4.0 (`:6974`) and 2.2.0 (`:6981`); `@noble/curves` 2.0.1 (`:6928`) and 2.4.0 (`:6937`); `@noble/ciphers` 2.4.0 (`:6921`). The three workspaces declare `curves ^2.0.1`, `hashes ^2.0.1`, and (trust-tasks, core) `ciphers ^2.0.0` (`packages/trust-tasks/package.json:31-33`, `packages/core/package.json:244-246`, `packages/witness-server/package.json:41-42`). Step 7.2 raises those to `^2.4.0` so the workspaces and `@noble/post-quantum` share **one 2.4.x copy** of each; the 1.x copies belong to other dependencies and stay. **Assumption:** noble 2.0.1 → 2.4.0 is API-compatible for our imports. Reason: same major, semver; not run. Fallback, same tier: keep both copies (yarn nests 2.4.0 for `@noble/post-quantum` only) and record the bundle-size cost in the PR.
- Library posture, from its README at 0.7.1: "The library has not been independently audited yet"; "at version 0.6.1, in Apr 2026, it was audited by ourselves (self-audited)" (`README.md:335-337`); "This pure JavaScript implementation does not claim constant-time execution" (`:345`). Verification handles only public data, so that posture is acceptable for P0; signing (P1) is discussed in this plan's §9.1.

### 3.5 PQ relationship DIDs and seed custody (P1)

**DID method: did:peer:4.** A relationship DID is today did:peer:0, one key by construction; did:peer:2 cannot carry an ML-DSA key through Credo (§2.5); did:peer:4 carries any document and Credo creates and resolves it without converting keys. A did:web or did:webvh relationship DID would publish a per-relationship document on a server, which defeats a pairwise DID. So a PQ relationship DID is a did:peer:4 whose input document is built by Keyring. Creation is three calls: `agent.kms.createKey({ type: { kty: 'OKP', crv: 'Ed25519' } })` for `#key-1` (the registrar creates no key for numalgo 4, §2.5); the seed and its ML-DSA-44 public key (below); then `agent.dids.create({ method: 'peer', didDocument, options: { numAlgo: PeerDidNumAlgo.ShortFormAndLongForm, keys: [{ didDocumentRelativeKeyId: '#key-1', kmsKeyId }] } })`. Without `keys` the registrar fails (`PeerDidRegistrar.mjs:101-108`), and without the `#key-1` mapping neither `signDocumentProof` (§2.5) nor Credo's JSON-LD signer can find the KMS key. `#key-pq` has no KMS key and no `keys` entry; its `PqSeedRecord` (below) is its custody. The input document:

```json
{
  "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
  "verificationMethod": [
    { "id": "#key-1", "type": "Multikey", "publicKeyMultibase": "z6Mk…" },
    { "id": "#key-pq", "type": "Multikey", "publicKeyMultibase": "z<base58btc of 0x9024 ‖ 1312-byte key>" }
  ],
  "authentication": ["#key-1"],
  "assertionMethod": ["#key-1", "#key-pq"]
}
```

- `#key-1` is the relationship's Ed25519 key, created in the Askar KMS exactly as today's did:peer:0 key (`createKey: { kty: 'OKP', crv: 'Ed25519' }`); `#key-pq` comes from the relationship's seed (below). The ML-DSA key is **last** in `verificationMethod`, and **only** under `assertionMethod`, the default purpose of every relationship signer (`documentProof.ts:265`); no `keyAgreement` and no `service` (a relationship DID is not a DIDComm endpoint, §2.2).
- **No Credo patch in P1.** Credo parses the document and never converts `#key-pq`: Keyring signs the ML-DSA proof itself (§3.6) and verifies it through the registry (§3.2). The DIDComm paths that would throw (§2.5) act on connection DIDs only. **Assumption:** no Credo path converts every verification method of a resolved relationship DID. Reason: §2.5's inventory found throwing paths only in DIDComm sending/envelope code; not every Credo path was traced. Fallback, same tier: a `.yarn/patches/` patch that makes `findMatchingEd25519Key`, `findVerificationMethodByPublicKey` and `DidCommMessageSender.mjs:175-178` skip a verification method they cannot convert (three guarded `try`s), tested in 7.5.
- **The long form is the identifier everywhere.** A PQ relationship DID is written in its long form (`did:peer:4zQm…:z…`) wherever it appears: `RelationshipDidRepository.myRelationshipDid` and `counterpartyRelationshipDid`, the propose and response `relationshipDid`, the VRC and R-Card `issuer` and `credentialSubject.id`, every proof's `verificationMethod` (`<long form>#key-1`, `<long form>#key-pq`), the witness session's `parties`, the VP `holder` and therefore the VWC's `subject.parties`. Reason: third parties resolve these DIDs without ever having received a record. The witness verifies submits and the presentation against the parties it is sent and writes them into the VWC (§2.7 item 7), and anyone who later checks a VWC or VRC is in the same position; Credo resolves a long form from the string alone and a short form only from a stored `DidRecord` (§2.5). The long form is also what the registrar returns and stores as the record's `did` (§2.5), so `getCreatedDids({ did })` finds the KMS key mapping and the relative key id computed from it is `#key-1`. The short form exists only as Credo's alternative-DID tag. Cost: about 3 kB per occurrence (§3.6, §9.3).
- **Credo's JSON-LD signer under a did:peer:4.** The ceremony VRC, the R-Card and the witness VP are signed by Credo's JSON-LD path naming `#key-1` (`ceremony.ts:1389-1399` takes `verificationMethod[0]`, which is why `#key-pq` is last), and verified by Credo on the receiver and the witness. **Assumption:** Credo's JSON-LD sign and verify under a long-form did:peer:4 use only the named verification method and the `keys` mapping, and never convert `#key-pq`. Reason: the throwing conversions found are in DIDComm code (§2.5), and the VRC signer names one method; `W3cJsonLdCredentialService` was not traced line by line. Fallback, same tier: the same `.yarn/patches/` guard as the bullet above, extended to the function that throws, with a test, in step 7.5.
- **Rotation.** A did:peer:4 is immutable, so its ML-DSA key cannot be rotated in place; replacing it means a new relationship DID through a new ceremony, as for the Ed25519 key today. This plan adds no rotation.

**Seed custody.** One random 32-byte ML-DSA-44 seed per PQ relationship DID (§11 Q3, decided 2026-12-04):

- Generated with `crypto.getRandomValues` (the app already polyfills it for noble) into a `Uint8Array`, stored as a Credo record `PqSeedRecord { id, relationshipDid (long form), keyType: 'ML-DSA-44', seed: base64url }` in a new `PqSeedRepository` in the **wallet's Askar store**, beside `RelationshipDidRepository`. Askar encrypts record values under the store key, so **at rest** the seed has the same protection as the relationship's Ed25519 key in the same store.
- **In use it is more exposed than the Ed25519 key, and the plan says so.** The Ed25519 private key never enters JavaScript: `kms.sign` signs inside Askar's native code (§2.5). The ML-DSA seed must: Askar returns the record as a JSON string (`Entry.value`, §2.5), which holds the base64url seed in the JS heap as an immutable string that cannot be zeroed and lives until garbage collection, and noble signs in JS. Mitigations, all required: decode the seed to a `Uint8Array` at once and pass only bytes onward; never keep a string or a decoded seed in a field, closure or cache; zero-fill the seed and the expanded secret key after each signing call (noble's internal copies are outside our control); no logger, `remote-logs` transport or error message ever receives a `PqSeedRecord` or the seed (Credo serialises records with `toJSON` for storage, so redaction is by never passing the record to a logger, not by changing its serialisation; tested in step 7.4). The residual (a seed string in the heap until collected, and copies inside noble) is listed in §9.6; moving signing into native code or hardware through the `PqSigner` port (§3.6) is the later remedy.
- **Backup and restore:** included automatically, because export copies the whole store (§2.5); after restore the PQ relationship DIDs sign again with no extra step. The backup is only as strong as its export password, the same as for every Ed25519 key in it (§9.6).
- **Lock and unlock:** the seed is read from the store inside each signing call, expanded, used and zero-filled (best effort in JS, above); nothing is cached, so lock (which closes the store, §2.5) leaves no seed bytes held by Keyring and signing after lock fails as Ed25519 signing does. The Ephemeral backend is **not** used: it holds only borrowed `vta-copy:` JWKs in an in-memory Askar store that has no ML-DSA algorithm (§2.1).
- **Wipe:** there is no wallet wipe (§2.5); the seed is deleted with its store (restore's `deleteStore`) and with its relationship (deleting a `RelationshipDidRecord` deletes its `PqSeedRecord` in the same step).
- **Never derived.** The seed is not derived from the Ed25519 key, the wallet secret or another relationship's seed: a derivation scheme would be a permanent format and would link relationships if its root leaked.

### 3.6 Signing a sibling proof (P1)

- `signDocumentProof` (`documentProof.ts:233`) gains `options.postQuantum?: { signer: PqSigner; verificationMethodId: string }`. When given, after the Ed25519 proof is computed over the unsigned document, an `mldsa44-jcs-2024` proof is computed over the **same unsigned document** (never over the document with the first proof) with its own `created`, `verificationMethod`, `proofPurpose` and, when `carryContext`, `@context`; `proof` becomes `[eddsaProof, mldsaProof]` in that order (the Ed25519 proof first, so receivers that read `proof[0]`, such as `sharedConnectCredential.ts:57-63` in older builds, still find it). `proofValue` is `z` + base58btc (3306 characters for 2420 B). Without the option the output is byte-identical to today's.
- `PqSigner` (in `@bifold/trust-tasks`): `{ keyType: 'ML-DSA-44'; publicKey: Uint8Array; sign(message: Uint8Array): Promise<Uint8Array> }`. It is the only signing interface: the registry verifies and never signs (this plan's §3.2), so a platform or hardware ML-DSA signer is a second `PqSigner` implementation, not a registry change. `seedPqSigner(readSeed)` (in `packages/core`), the one implementation in this plan: reads the seed through `PqSeedRepository`, `ml_dsa44.keygen(seed)` (deterministic from the 32-byte seed), `ml_dsa44.sign(message, secretKey)` with no options, i.e. pure ML-DSA, empty context and noble's default hedged randomness (`README.md:177-178`), then zero-fills seed and expanded key.
- **When the wallet adds the sibling.** All of: (a) the `postQuantumSigning` flag is on; (b) the signing DID is one of the wallet's PQ relationship DIDs with a `PqSeedRecord`; (c) the relationship's stored `counterpartyRelationshipDid` is itself a PQ relationship DID, which is the case only when both wallets went through §3.7. Otherwise Ed25519 only, as today. Rule (b) excludes every document bound for a VTA: persona, wallet, mailbox and join DIDs never have a PQ key in this plan (§1.2, §2.3). Once (b) holds, the sibling is **required** of the wallet whatever the flag says, because its peers apply the key-presence rule (§3.3 item 8) to every document signed under that DID: with the flag off, the wallet still signs both proofs under an existing PQ relationship DID (§9.4, rollback), and (a) only decides whether new PQ relationship DIDs are made.
- **The witness submit.** `witnessCeremony.ts:387` signs the submit to the witness, not to the counterparty, under the same relationship DID; rule (c) is read from the relationship as above. Every witness build verifies submits with `verifyDocumentProof` (§2.7 item 7), which at baseline already verifies the Ed25519 proof of a set and ignores the sibling (§2.2), so an older witness accepts a two-proof submit; a witness built with 7.3 checks both and applies the key-presence rule.
- **Where.** Every `signDocumentProof` call that signs under `myRelationshipDid` passes the option through one helper, `relationshipProofOptions(agent, relationshipDid)`: `confirmItsYou.ts:225`, `:499`; `genericApproval.ts:155`; `witnessCeremony.ts:387`; `sharedConnectCeremony.ts:148`; `ceremony.ts:1498`, `:1775`; `approverRole.ts:210`, `:398`, `:702`, `:813`; `guardianEvidence.ts:686`; `sharedConnectCredential.ts:44` (paths under `packages/core/src/modules/trust-tasks/`). On the shared-connect sites the helper returns no option in this plan, because shared-connect relationship DIDs are did:peer:0 (§1.2, §3.7); they are wired so a later capability carrier needs no signing change. The receiver side of shared-connect learns sets: `proofOf` looks for the `eddsa-jcs-2022` proof anywhere in the array.
- **Flag:** `postQuantumSigning`, off by default, a **per-device Developer switch** built exactly like `enableTspCarriage` (§2.5): state field, action, storage key, reducer case, `loadSwitch` in `container-imp.ts`, a Developer switch with testID `TogglePostQuantumSigning`, and a setter in `packages/core` read at relationship-DID creation time. There is no build-time default other than off; a person (or an e2e runner, step 7.6) turns it on on one device.
- **Performance.** Keygen runs once per new PQ relationship DID and once per signing call (seed to expanded key); signing once per document. Neither is measured on Hermes. **Assumption:** keygen plus sign takes under 100 ms on a 2022-or-later phone. Reason: not measured; step 7.4's probe measures it. Fallback, same tier: cache nothing, and if the bound fails, the flag stays off for testers until a native ML-DSA module (later-tier work) makes it; the key-presence rule (§3.3 item 8) forbids sending Ed25519 only under a PQ relationship DID, so a per-document opt-out is not available. React Native runs this JS on one thread, so "off the UI thread" is not a fallback.
- **Sizes.** Each proof adds its value (about 3.3 kB for ML-DSA-44) and a `verificationMethod` naming the long form, about 3 kB (estimate: a 1312-byte key as 1796 base58 characters inside a JSON document, base58-encoded again). Estimated growth: a Trust Task document signed with both proofs, about 9.5 kB; the `issue` document, which also carries the VRC naming both parties' long forms as issuer and subject and in its own proof, about 19 kB; a witness submit carrying a VP (holder and proof in long form) around one or two VRCs, 20 to 30 kB. These are estimates for step 7.6 to measure. No relationship-signed document or relationship DID travels in a QR code: the shared-connect QR carries a link to the did:peer:2 encounter DID (`sharedConnectInvite.ts:90-98`), unchanged. Everything else is a DIDComm or TSP message. No byte limit was found in the mediator, witness or app code, but TSP Rev 3 frames above 12,285 bytes use the long frame form, which older ingress classifiers misrouted; Keyring's own transport and the upstream versions named there accept both (`keyring-on-the-vta-farm/tsp_rev3_subtask.md` §3.3), and step 7.6 runs the exchange with TSP carriage on so a frame above that size is exercised (this plan's §9.3).

### 3.7 Peer capability and when a PQ relationship DID is made (P1)

The ceremony makes and announces a relationship DID when the connection completes, before either wallet has heard from discovery (§2.7 items 1 and 2), and that announcement is the bootstrap every older peer depends on. So a PQ relationship DID cannot be chosen at creation. It **replaces the bootstrap did:peer:0 inside the Trust Task exchange**, at the two points where each wallet first knows the other is capable: the proposer when the discovery answer arrives, the responder when the propose arrives. §11 Q4 records the decision and this refinement of its carrier.

- **Advertising (the carrier).** A wallet with `postQuantumSigning` on answers a discovery query with the `vrc/relationships/propose` entry in object form, `{ "type": "https://trusttasks.org/spec/vrc/relationships/propose/0.1", "offeredExt": ["https://keyring.id/ext/pq-relationship/0.1"] }`, instead of the bare string. The namespace means: "I verify `mldsa44-jcs-2024` siblings and proof sets with the key-presence rule (7.3), and I take a did:peer:4 relationship DID in long form." Why this carrier: the proposer's query already asks for `vrc/relationships/*` (`ceremony.ts:356`), so the entry is returned with no change to the query or its slug filter; the object form with `offeredExt` is the one the witness's locality policy already uses on `witness/session` (§2.7 item 3); every Keyring build that negotiates reads object entries (§2.7 item 3), so an older proposer still sees the propose type and opens the exchange; and the capability is an extension offered on the task it changes, not a task type. A separate type URI in `supportedTypes` was rejected: a capability is not a task a peer handles, and a URI outside `https://trusttasks.org/spec/` never matches a query pattern (`slugOfTypeUri`, `ceremony.ts:226-228`, filtered at `:906-908`), so it would never be returned. With the flag off the entry stays a bare string, as today.
- **Proposer: replace before proposing.** `openRelationshipExchange` (`ceremony.ts:476-488`) runs only on the discovery answer (or its retained copy after a restart, `:270-287`) and only before any propose exists for the connection (`:481-486`). There, when the flag is on and the answer's propose entry offers `https://keyring.id/ext/pq-relationship/0.1`, it calls `getOrCreateRelationshipDid(agent, theirDid, connectionId, { postQuantum: true })` instead of the plain call. The propose carries the new long form.
- **Responder: replace before accepting.** `acceptRelationshipProposal` (`ceremony.ts:1253`), on a first exchange (not an upgrade), when the flag is on and the propose's `relationshipDid` is a PQ relationship DID (a long-form did:peer:4 whose document lists an ML-DSA-44 `Multikey` of 1312 bytes under `assertionMethod` and nowhere else), calls the same with `{ postQuantum: true }`; the response carries the new long form. The propose is the signal: the proposer made a PQ relationship DID only because this wallet offered the extension, so the responder needs no discovery answer of its own and does not wait for one (its query stays fire-and-forget, `:1271`). A malformed or classical DID in the propose leaves the responder on its bootstrap did:peer:0.
- **What `{ postQuantum: true }` does.** Inside the existing per-counterparty serialisation of `getOrCreateRelationshipDid` (`vrc-manager.ts:560-582`): if the stored `myRelationshipDid` is already a PQ relationship DID, return it (idempotent across restarts); if it is a did:peer:0 bootstrap DID, create the PQ relationship DID (§3.5), then update `RelationshipDidRecord.myRelationshipDid` and the connection metadata (`setRelationshipDidOnConnection`, `:632`) in one step, and return it. The bootstrap DID's `DidRecord` and key stay in the store, unused (deleting them would race restart recovery and gains nothing). It never replaces on an upgrade: an upgrade must name the stored DID (`ceremony.ts:1006-1024`, `:1975-2003`), and `openRelationshipExchange` and the first-exchange branch of `acceptRelationshipProposal` are the only callers.
- **The peer learns the new DID with no new code.** A first exchange's propose and response already overwrite the counterparty DID stored from the basic-message announcement (§2.7 item 4).
- **Nothing is signed under the bootstrap DID first.** With the flag on, the v4-pair branch of `issueVrcCredential` (`vrc-manager.ts:780-788`) does not issue the R-Card at announcement time; `issueRCardForAcceptedExchange` issues it after acceptance (§2.7 item 5), reading the replaced DID. With the flag off, the R-Card goes at announcement time as today. Consequence, accepted: with the flag on, an exchange that is never accepted sends no R-Card.
- **The legacy and classical paths stay explicit.** A peer below RCE v4 never reaches the Trust Task exchange (`ceremony.ts:257`), so its relationship DID is the bootstrap did:peer:0 for good and the legacy basic-message path (`vrc-manager.ts:1510`, whose parser truncates did:peer:4) never carries a PQ DID. A v4 pair where either flag is off keeps the bootstrap did:peer:0, exactly as today. Shared-connect has no discovery (§2.7 item 6) and stays did:peer:0 (§1.2).
- **Older peers** never see a PQ relationship DID or a proof array from Keyring: they do not offer the extension and never send a PQ DID in a propose. An older peer's own did:peer:0 relationship DIDs keep working with a new wallet.
- **Framework rule.** The framework's producer rule (a recipient "that publishes an ML-DSA key is taken to verify ML-DSA proofs", §4) is met: Keyring signs PQ only under §3.6 rule (c), when the peer's own relationship DID publishes an ML-DSA key.
- **Test of the real order** (step 7.5): two agents in one jest process run connection completion, both announcements, the proposer's discovery query and answer, propose, accept and response through the real handlers, and end with both records holding PQ relationship DIDs, no R-Card issued under either bootstrap DID, and the propose and response naming long forms; the same with either flag off ends with two did:peer:0 bootstrap DIDs, as today; a restart between the replacement and the propose resumes with the PQ DID.

### 3.8 TSP post-quantum suite (P1 codec, P2 live)

- New file `packages/trust-tasks/src/tsp/hpkePq.ts`: HPKE Base mode with KEM `0x647a` (MLKEM768-X25519; public key 1216 B, encapsulation 1120 B), KDF `0x0001`, AEAD `0x0003`, built on `ml_kem768_x25519` from `@noble/post-quantum/hybrid.js` (`hybrid.d.ts:286`), which its README says implements X-Wing: "`ml_kem768_x25519`: ML-KEM-768 + X25519, implementing X-Wing under the descriptive `ml_kem768_x25519` export name. There is no separate `XWing` alias." (`README.md:280-281`, citing draft-connolly-cfrg-xwing-kem-10). Because of affinidi's name trap (this plan's §2.3), a wrong construction shows as a decapsulation failure on a correct-length key, so the `direct-hpke-base-pq` vectors are the check, and a failure is investigated as "wrong KEM" before "bad key". The KEM's `encapsulate(publicKey, msg?)` takes optional caller randomness (`utils.d.ts:291`), which the vector re-pack uses to be deterministic.
- `rev3.ts` signature handling learns CESR `1AAQ` (ML-DSA-65, 3309 B) beside indexed Ed25519; `:437` refuses any other code as today.
- **Ports:** `KeyAgreement.agree()` returns a raw DH secret, which a KEM cannot fill. Add `KemDecapsulator { kem: KemTypeId; publicKey: Uint8Array; decap(enc: Uint8Array): Promise<Uint8Array> }` and widen `ResolvedVidKeys` with `encryptionKeyType: KemTypeId` and `signingKeyType: KeyTypeId`, both registry types (§3.2) (default `X25519`/`Ed25519`, so existing adapters compile unchanged). `credo-tsp-adapter` keeps the classical path; the PQ identity in P1 exists only in tests (vector keys).
- Selection: pack PQ only when the recipient's resolved keys declare `MLKEM768-X25519` and the flag `tspPostQuantum` (off by default, built like `enableTspCarriage`, §2.5) is on; otherwise classical, unchanged.
- ML-DSA-65 keys in the vectors are **expanded** (4032 B); the codec signs with an expanded key in tests and accepts a seed (`0x131b`) in the port.
- P2, live: needs a peer that builds `pq` and resolves PQ VIDs (§2.3: none at the pins; §10 PQ-ASK-3).

### 3.9 Long-lived credentials, the witness and hybrid hardware binding (P2)

- **Long-lived evidence.** The framework allows a Trust Task specification to require "a quantum-resistant suite for evidence intended to be retained for many years" (this plan's §4). Keyring's VRCs and VWCs expire after 7 days (`DEFAULT_CREDENTIAL_EXPIRATION_DAYS`, `../CRYPTO_SUITE_FOLLOWUP.md`), so forgery after a quantum break matters for long-lived trust anchors and retained outcome evidence, not for them. Step 7.9 writes the policy: which issued artefacts outlive 5 years (initial list: retained VWC outcome evidence, `openvtc-integration-plan.md` 8.1; community membership credentials), and requires `requireSuites: ['mldsa44-jcs-2024']` for those whose producer has PQ keys.
- **The witness.** Its Trust Task replies are signed by Credo-created connection DIDs (§2.2), whose documents Credo builds from service keys (`createPeerDidDocumentFromServices.mjs:21-40`) with no slot for an ML-DSA key, and it serves no DID document. Witness PQ therefore needs its own identity design (step 7.8): either replies signed by a separate witness signing DID with a PQ key that the wallet is told to expect, or a Credo patch to DID exchange's document builder. Constraints for either: the witness's ML-DSA seed is its own configuration secret, distinct from `issuerDidSeed` and never derived from the Ed25519 seed; `@noble/post-quantum` is pinned exactly in `packages/witness-server` (§3.4). The VTA never verifies witness documents in this plan. VWCs stay classical (§1.2).
- **Hybrid binding.** The hardware attestation evidence (P-256, `HARDWARE_ATTESTATION_FLOW.md`) stays the device binding; the PQ sibling is a software signature by the same relationship DID; neither substitutes for the other. The framework's SHOULD to verify `ecdsa-jcs-2019` with P-256 keys (this plan's §4) suggests the hardware signature as a third sibling, but that needs the hardware key listed in the relationship DID document, which this plan has not investigated against the attestation flow. **Assumption:** the hardware key stays out of relationship DID documents until step 7.10's companion shows it fits. Reason: not investigated. Fallback, same tier: none needed; P2 ships without the hardware sibling.

### 3.10 The crypto inventory (P0)

`docs/CRYPTO_INVENTORY.md`, generated by hand in step 7.1 and kept current by the registry guard (this plan's §8.1): one row per operation (sign, verify, encrypt, decrypt, key storage) with file, algorithm, key custody (KMS backend, VTA, hardware, Askar record, witness config), whether harvest-now-decrypt-later applies, and the tier of this plan that changes it. This plan's §2.2 is its seed.

A second table lists every network endpoint the app and the witness talk to over TLS (the mediator, a VTA, the witness, cloudflared tunnels used by `yarn mediator`, and any other HTTPS origin in `app/.env.sample`), with: who runs it, the TLS key exchange it negotiates with a current client, whether it offers the hybrid group `X25519MLKEM768`, and the client side per platform (the OS TLS stack on iOS and Android, Node on the witness). Each value is measured in step 7.1 with a cheap read-only probe (for example `openssl s_client -connect <host>:443 -groups X25519MLKEM768` with OpenSSL 3.5 or later, which fails when the server does not offer it, and the negotiated group printed otherwise), never assumed. Hybrid TLS on the endpoints we run is the cheapest real mitigation against passive capture of today's traffic: it protects the DIDComm and TSP envelopes in transit to a mediator without any protocol change, though not what a mediator stores (§9.6). Turning it on is a server configuration change by whoever runs each endpoint, recorded in the inventory, not a step of this plan.

## 4. Constraints (cited)

- Trust Tasks framework 1.0 (Working Draft 0.7.0), trust-tasks-tf `SPEC.md` at `2a66a0351`, section "Cryptosuites":
  - "A conforming *consumer* **MUST** be able to verify a `proof` whose `cryptosuite` is `eddsa-jcs-2022`" (`SPEC.md:313`).
  - "A *producer* selects the suite from the key it signs with, and a *consumer* selects the verifier from the proof's `cryptosuite` and the key type of its `verificationMethod`; no further negotiation member is defined." … "the *recipient*'s *VID* resolves to verification material of the key type that suite uses — a *party* that publishes an ML-DSA key is taken to verify ML-DSA proofs." (`SPEC.md:315-319`)
  - "A *consumer* **SHOULD** also be able to verify `ecdsa-jcs-2019` … with a P-256 key" (`SPEC.md:321`).
  - "A *consumer* that does not implement the `cryptosuite` a `proof` names **MUST** reject the document with `proofInvalid` … It **MUST NOT** process the document as though it carried no `proof`" (`SPEC.md:323`). The framework says nothing about proof sets, and still describes `proof` as "a W3C Data Integrity Proof object", singular (`SPEC.md:303`); hence this plan's §11 Q1 and PQ-ASK-1.
  - "A *Trust Task specification* **MAY** require a particular suite … for example a quantum-resistant suite for evidence intended to be retained for many years" (`SPEC.md:325`).
  - Quantum-resistant suites are "an experimental W3C draft … and are **not** part of the baseline". Pinned rows: "`mldsa44-jcs-2024` | ML-DSA-44 (FIPS 204) | `mldsa-44-pub`, multicodec `0x1210` | base64url, `u`" (`SPEC.md:331`) and "`slhdsa128-jcs-2024` | SLH-DSA-SHA2-128s (FIPS 205) | `slhdsa-sha2-128s-pub`, multicodec `0x1220` | base64url, `u`" (`SPEC.md:332`); summary rows "Draft; pinned; agreed" (`:342-343`).
- Keys specification, `specs/keys/_shared/0.1/sign-algorithm.schema.json:10-11`: closed enum `EdDSA`, `ES256`, `ML-DSA-44`, `ML-DSA-65`.
- FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), FIPS 205 (SLH-DSA): final. RFC 9964, ML-DSA in JOSE: final. W3C Quantum-Resistant Cryptosuites: First Public Working Draft (June 2026). HPKE post-quantum KEMs, JOSE composite signatures and the multicodec ML-DSA codes: drafts. **These standards statuses are from the brief that commissioned this plan and were not re-read at source.**
- Package rule: `packages/trust-tasks` takes no Node-only or RN-only imports (root `CLAUDE.md`, repo layout).

## 5. Decisions and rejected alternatives

- **Sibling proofs, not composite signatures.** A composite (one proof value holding both signatures) is a JOSE draft and nobody in the ecosystem emits it; sibling proofs are what the VTC sends today (§2.3) and degrade gracefully for classical-only consumers.
- **ML-DSA-44 for Data Integrity, ML-DSA-65/ML-KEM-768 for TSP**, not CNSA 2.0's ML-DSA-87/ML-KEM-1024: interoperability with the only peers that exist; the VTC fails ML-DSA-65/87 Data Integrity at signing (§2.3). **Assumption:** no Keyring deployment is a national security system bound by CNSA 2.0. Reason: none is known; the NSA guidance is unverified (§1.2). Fallback, same tier: the registry already carries ML-DSA-87 (§3.2), so adding an `mldsa87` suite is a registry entry plus a verifier once a draft suite name exists.
- **The wallet's own relationship DIDs first (Brendan, 2026-12-04, §11 Q2).** Not a VTA-held persona: the VTA's Trust Task intake refuses proof arrays (§2.3), `vault/sign` cannot produce a Data Integrity signature (§2.3), and a borrowed seed would live in the Ephemeral backend, which holds only JWKs in an Askar store without ML-DSA (§2.1). Not the witness first: it signs as Credo-created connection DIDs with no document of its own (§3.9). Not a lab-only producer: it would prove nothing a person uses.
- **did:peer:4, not did:peer:2, did:key, a second DID or did:web.** did:peer:2 throws in Credo on an ML-DSA key (§2.5); a separate did:key for the ML-DSA key would make the two proofs name different signers (rejected by §3.3 item 7) and lose the binding to the relationship; did:web publishes a pairwise document on a server.
- **No Credo KMS or JWK patch.** Signing happens in the `PqSigner` port beside the KMS (§3.6) and verification in the registry (§3.2). A Credo patch is permanent carrying cost (CRYPTO_SUITE_FOLLOWUP Decision 9) and Credo has no `AKP` key type to extend into. The only Credo patch this plan foresees is §3.5's fallback.
- **Per-relationship random seeds in the wallet store** (§3.5, §11 Q3): the same custody, backup and unlinkability as today's per-relationship Ed25519 keys.
- **No ML-DSA in the JWT form.** `signCompactJws` stays `EdDSA` (this plan's §2.2): VTI signs no JWS with ML-DSA keys (`jws.rs:95`), and RFC 9964 JOSE ML-DSA has no consumer in the ecosystem.
- **No PQ through Credo's JSON-LD signer.** The legacy VRC offer and VWCs stay classical (§1.2); a non-Credo JSON-LD signer is not planned.
- **Falcon is not considered**: about 0.65 kB signatures for Falcon-512, but not standardised (FIPS 206 is a draft) and unused upstream, although `@noble/post-quantum` 0.7.1 ships `falcon.js`.
- **No negotiation member in documents**: the framework defines none (§4); capability is advertised in discovery (§3.7) and read from published keys.
- **Draft identifiers are permanent once used (costly to undo).** A did:peer:4 hashes its document, so the draft multicodec `0x1210` and every proof's `mldsa44-jcs-2024` name stay in relationship DIDs and stored documents for their whole life. Keyring commits to decoding every code and suite name it has ever produced, forever, with final names added as aliases (§3.2). Waiting for final codes was rejected: the VTC already publishes these drafts (§2.3) and P0 must read them anyway.
- **The long form everywhere, not the short form.** Third parties (the witness, a later VWC verifier) resolve relationship DIDs they have never been sent a record for (§2.7 item 7), and Credo resolves a short form only from a stored record (§2.5). Carrying long forms only in the witness session and storing them at the witness was rejected: it fixes the witness and leaves every later verifier of a VWC or VRC unable to resolve its parties. Cost: about 3 kB per occurrence (§3.6).
- **Replace the bootstrap DID inside the exchange, not defer its creation.** The announcement must carry a DID: sub-v4 peers read it as their relationship DID and every peer reads its `rceVersion` as the dialect bootstrap (§2.7 item 1), so an announcement without a DID breaks older peers, and one with a placeholder is the same replacement with more parts. Replacing at propose and accept (§3.7) uses the overwrite the exchange already performs (§2.7 item 4). Making the responder query and await discovery before accepting was rejected: it adds a mediated round trip at the consent moment, and the propose already tells it what it needs.
- **Capability as `offeredExt` on the propose entry, not as a task type** (§3.7, §11 Q4).
- **The key-presence rule only for did:peer:4** (§3.3 item 8, §11 Q5): applied to a did:webvh signer it adds nothing while the log is Ed25519 and refuses VTA-path single-proof documents.
- **`@noble/post-quantum` rather than a native module**: the codebase already standardises on noble for Hermes-portable crypto (the TSP noble HPKE backend); a native ML-DSA would need two platform bridges. Revisit if the timing probes (§8.4) fail their bounds.
- **SLH-DSA verification is not in P0**: nobody emits it at the pins (VTI enables only `ml-dsa`, §2.3); an SLH-DSA sibling is skipped by the §3.3 policy.

## 6. UX: screens, states, copy, accessibility

Not applicable: no tier adds or changes a screen. A failed post-quantum sibling reaches the person through the existing invalid-proof handling of each flow (the same path as a failed Ed25519 proof today); the flags of this plan's §3.6 and this plan's §3.8 are per-device developer switches on the existing Developer screen, labelled "Post-quantum signing" and "Post-quantum TSP" in English (translated as the screen's other switch labels are), with no other new copy. A "post-quantum signed" badge, as openvtc shows (`CHANGELOG.md:98-99` at `2a4fa2b`), is deliberately not added: it would advertise a property the person cannot act on. No mockups.

## 7. Steps and acceptance criteria

### 7.0 Tiers, lanes and order

Each tier is a complete, working product that builds on the one before. If time runs out after any tier, what exists works. A tier's exit criterion is "ships and works on its own", shown by a named demo or test, never "all its items are done". No step depends on a later tier.

| Tier | Exit criterion | Demo or test |
|---|---|---|
| P0 | Keyring verifies both proofs of every proof set it receives, binds each key to its purpose, refuses a set whose ML-DSA proof is tampered, requires the ML-DSA proof from a did:peer:4 signer that lists an ML-DSA key, and reads every key through one registry; the inventory, with its TLS table, exists | `proofSet.test.ts` extended (real VTC fixture, tampered ML-DSA, ML-DSA-only set, wrong purpose, `[]`, `u`, key presence) and the registry guard, green in CI; the captured VTA/VTC fixtures per `verifyTrustTaskProof` caller green; the verify timing probe on one iPhone and one Android phone |
| P1 | With `postQuantumSigning` on in two wallets, a new ceremony relationship replaces both bootstrap DIDs with PQ relationship DIDs, and its Trust Task documents (issue, witness share and submit) carry two proofs that each wallet and the witness verify, with the ML-DSA proof required; with either flag off everything is as today; seeds survive export and import; the TSP codec opens and re-packs the spec's PQ vectors | `pqSeed.test.ts`, `pqRelationshipDid.test.ts`, `pqExchangeOrder.test.ts`, `pqSign.test.ts`; two-emulator ceremonies, unwitnessed and witnessed, with the flag on in both and with it off on one side (`e2e:vrc:pq`, `e2e:vrc:witnessed:pq`); `tspPq.test.ts` on `direct-hpke-base-pq` |
| P2 | The witness signs PQ siblings under its designed identity; long-lived artefacts require a PQ proof; the hardware sibling where it fits; live PQ TSP when a peer exists | witnessed two-emulator ceremony with PQ siblings from the witness; the long-lived policy test; live TSP only after PQ-ASK-3 |

| Lane | Owner | Steps |
|---|---|---|
| core (trust-tasks, core) | Keyring maintainers (Keyring core lane); Brendan to assign | 7.1, 7.2, 7.3, 7.4, 7.9, 7.10 |
| relationship and VRC | Keyring maintainers (Keyring VRC lane); Brendan to assign | 7.5, 7.6 |
| TSP | Keyring maintainers (Keyring TSP lane); Brendan to assign | 7.7, 7.11 |
| witness-server | Keyring maintainers (Keyring witness lane); Brendan to assign | 7.8 |
| test (lab, devices, emulators) | Test lane (the lab owner); physical phones by Brendan | 7.3 captured fixtures, 7.2 and 7.4 timing probes, 7.6 two-emulator runs |

```mermaid
flowchart LR
    S1["7.1 registry + inventory P0"] --> S2["7.2 noble PQ + ML-DSA-44 verify P0"]
    S2 --> S3["7.3 proof-set policy + purpose binding P0"]
    S3 --> S4["7.4 seed custody + PQ signer P1"]
    S4 --> S5["7.5 PQ relationship DIDs + capability P1"]
    S5 --> S6["7.6 PQ siblings on relationship documents P1"]
    S2 --> S7["7.7 TSP PQ codec on vectors P1"]
    S6 --> S8["7.8 witness PQ identity P2"]
    S6 --> S9["7.9 long-lived policy P2"]
    S5 --> S10["7.10 hardware sibling P2"]
    S7 --> S11["7.11 live PQ TSP P2"]
    linkStyle 0,1,2,3,4 stroke-width:4px
```
Critical path, drawn thick: 7.1 → 7.2 → 7.3 → 7.4 → 7.5 → 7.6. 7.7 runs in parallel from 7.2; the P2 steps branch off after 7.5 or 7.6; 7.11 also waits on PQ-ASK-3.

| PR n of N | Step | Tier | Base | Can start after |
|---|---|---|---|---|
| 1 of 11 | 7.1 | P0 | feat/post-quantum | none |
| 2 of 11 | 7.2 | P0 | PR 1 | PR 1 |
| 3 of 11 | 7.3 | P0 | PR 2 | PR 2 |
| 4 of 11 | 7.4 | P1 | PR 3 | PR 3 |
| 5 of 11 | 7.5 | P1 | PR 4 | PR 4 |
| 6 of 11 | 7.6 | P1 | PR 5 | PR 5 |
| 7 of 11 | 7.7 | P1 | PR 2 | PR 2 |
| 8 of 11 | 7.8 | P2 | PR 6 | PR 6 |
| 9 of 11 | 7.9 | P2 | PR 6 | PR 6 |
| 10 of 11 | 7.10 | P2 | PR 5 | PR 5 |
| 11 of 11 | 7.11 | P2 | PR 7 | PR 7 |

### 7.1 Registry and crypto inventory (P0)

**Owner:** Keyring maintainers (Keyring core lane); Brendan to assign

Add `packages/trust-tasks/src/crypto/registry.ts` per this plan's §3.2 (key types, KEMs, suites) and replace the tables of this plan's §2.2 (`vtaKeys.ts:32-54`, `oobSignIn.ts:297-300`, `uvKey.ts:69-72`). ML-DSA entries are present but `cryptosuite('mldsa44-jcs-2024')` is still undefined here (no dependency yet). Write `docs/CRYPTO_INVENTORY.md` (this plan's §3.10). Register PQ-ASK-1 to PQ-ASK-4 in `docs/VTI_UPSTREAM_FINDINGS.md` as the next free `VTI-Q` ids with a "Post-quantum cryptography" row in its "Findings by feature" index, and replace the placeholder ids in this plan's §10 (the checker then enforces them).

Acceptance (tests in `packages/core/src/modules/trust-tasks/__tests__/`, because `packages/trust-tasks` has no test runner: its `test` script is `echo … && exit 0`):
- `registry.test.ts`: every entry round-trips `encodeMultikey`/`decodeMultikey` in `z` and `u`; the live VTC Ed25519, X25519 and ML-DSA-44 keys from `vtc-status-list-proof-set.json` decode to the right type and length (32, 32, 1312); a wrong length and an unknown codec throw the named errors.
- Existing suites for `vtaKeys`, `oobSignIn` and `uvKey` pass unchanged.
- A guard test fails if any file under `packages/*/src` (tests excluded) contains a multicodec prefix literal (`0xed, 0x01`, `'ed01'`, `'8026'` and the others of §3.2) outside `registry.ts`.
- `registry.test.ts` pins the draft identifiers: `0x1210`, `0x131a` and `mldsa44-jcs-2024` decode to ML-DSA-44, and a test fails if any entry is removed (§3.2, decode forever); `kem(0x0020)` and `kem(0x647a)` return the X25519 and MLKEM768-X25519 entries with the lengths of §3.2.
- The inventory lists every row of §2.2 with custody and HNDL exposure, and its TLS table (§3.10) has a measured value, with the command and date, for every endpoint; an endpoint that could not be reached is listed as "not measured" with the reason, never filled in by assumption.

**Fallback:** registering the asks is a docs edit; if the findings file is mid-revision, the ids stay placeholders and the step still ships.

### 7.2 ML-DSA-44 verification and the timing probe (P0)

**Owner:** Keyring maintainers (Keyring core lane); Brendan to assign

Add `@noble/post-quantum` and raise noble ranges (§3.4); add the `mldsa44-jcs-2024` entry with `verify` only. Add a dev-only timing probe (the `ref-08-rn-hello` pattern of the integration plan) that verifies the fixture's ML-DSA proof 50 times on Hermes and logs the median.

Acceptance:
- `mldsa44.test.ts` (core `__tests__`): the fixture's `mldsa44-jcs-2024` proof verifies over the signed input of §3.3 with the `#key-2` key; flipping one bit of the document, the proof configuration, the signature or the key fails; a 2419-byte signature fails without calling the verifier.
- `yarn why @noble/hashes` and `yarn why @noble/curves` show one 2.4.x copy used by trust-tasks, core, witness-server and `@noble/post-quantum` (or the fallback of §3.4 is recorded in the PR with the bundle-size delta).
- Timing probe run on one iPhone and one Android phone by hand; median recorded in the PR. **Assumption:** under 50 ms per verification on a 2022-or-later phone. Reason: not measured. Fallback, same tier: verification stays on; if a screen that verifies several proof sets at once is visibly slow, verification of PQ siblings on that screen is deferred until after it renders (the Ed25519 proof gates display, the set's result gates any action), recorded in the PR; a native module is later-tier work.

### 7.3 Proof-set policy and purpose binding in both verifiers (P0)

**Owner:** Keyring maintainers (Keyring core lane); Brendan to assign

Implement `verifyProofSet` (§3.3) and route `verifyDocumentProof` and `verifyTrustTaskProof` through it; add `requireSuites` and the key-presence rule (§3.3 item 8); update the stale `ed672fff` comment (`documentProof.ts:514-516`, `:532-534`) to cite VTI-KEY-022 at the pin.

**Before it merges:** the purpose binding newly applied to single Ed25519 proofs in `verifyTrustTaskProof` is checked against real documents, not only mocks. Its production callers are `module/vtiVetting.ts:794`, `module/consentCheck.ts:91` and `polls/ballotBoxDoor.ts:54` (under `packages/core/src/modules/`); the upstream-signed fixtures in the test folder (`vti-upstream-signed.json`, `vti-upstream-eligibility.json`) are signed by `did:key` signers, which list their one key under every purpose and so cannot show a purpose mismatch. The test lane captures, from the lab stack at the pinned VTI, one real document per caller signed by its real signer kind (VTA persona or VTC did:webvh), with the signer's resolved DID document, as fixtures under `__tests__/fixtures/pq-purpose/`, each with a `note` naming the VTI pin and the command that produced it.

Acceptance (extend `proofSet.test.ts`, `documentProof.test.ts`):
- The live VTC status list verifies, and both of its proofs were checked (spy on the ML-DSA verifier).
- A tampered `mldsa44-jcs-2024` `proofValue` (or a document change that breaks only that proof's hash by re-signing the Ed25519 one) fails — today's code passes it.
- A set holding only `mldsa44-jcs-2024` verifies — today's code rejects it.
- `verifyTrustTaskProof` accepts the live proof set and returns the VTC DID as signer — today it returns "not one Data Integrity proof".
- An ML-DSA proof naming an Ed25519 verification method fails; two proofs naming different DIDs fail.
- **Purpose:** an ML-DSA proof whose key is in `verificationMethod` but not under `assertionMethod` fails in both verifiers; a single Ed25519 Trust Task proof whose key is not under its purpose fails in `verifyTrustTaskProof`; a set whose Ed25519 proof names an id that is not in the document fails in `verifyDocumentProof` (no first-key fallback), while today's single-proof fallback cases still pass.
- `proof: []` gives `proof`/"empty proof set" from `verifyTrustTaskProof` and `false` from `verifyDocumentProof`, never `unsigned`.
- The fixture's proof set re-encoded with `u` proof values verifies; a 2421-byte ML-DSA signature fails before the verifier is called.
- A single proof with `cryptosuite: 'slhdsa128-jcs-2024'` fails; the same beside a verifying Ed25519 proof is skipped and the set passes.
- `requireSuites: ['mldsa44-jcs-2024']` fails an Ed25519-only document.
- **Key presence** (`keyPresence.test.ts`, with a did:peer:4 built in the test from a hand-made document of §3.5's shape and ML-DSA proofs made with noble directly): its two-proof document passes; the same document stripped to its Ed25519 proof fails in both verifiers with the detail of §3.3 item 8; a did:peer:4 single Ed25519 proof naming a key not under its purpose fails in `verifyDocumentProof`; a did:peer:4 listing only Ed25519 keys passes with one proof; the live VTC fixture stripped to its Ed25519 proof still passes (did:webvh is out of the rule).
- Every captured fixture of the "Before it merges" paragraph verifies through its caller's path.
- Every existing caller of the two verifiers (the list in §8.1) is green.

**Fallback:** if the lab cannot produce a caller's document before 7.3 is otherwise ready, `verifyTrustTaskProof` keeps today's single-Ed25519 behaviour (no purpose binding for that one case) and binds purpose for sets and non-Ed25519 proofs only; the PR records which caller lacked a fixture, and the single-proof binding lands in the PR that adds it.

### 7.4 Seed custody and the PQ signer (P1)

**Owner:** Keyring maintainers (Keyring core lane); Brendan to assign

`PqSeedRecord`/`PqSeedRepository` (§3.5), the `PqSigner` port and `seedPqSigner` (the registry gains no signing, §3.2), `postQuantum` in `signDocumentProof` (§3.6), and the `postQuantumSigning` flag with its Developer switch (`TogglePostQuantumSigning`). Extend the timing probe to keygen and sign. No DID uses the seed yet.

Acceptance:
- `pqSign.test.ts` (core `__tests__`): a document signed with `postQuantum` has a two-element `proof`, Ed25519 first, each verifying alone over the document without proofs, and the pair passes 7.3's `verifyProofSet` (which 7.2 proved against VTC-produced bytes, so this is the cross-implementation check for pure ML-DSA and the signed input); without the option the output is byte-identical to a golden copy of today's.
- `pqSeed.test.ts`: a seed is created once per relationship id and read back; it is stored in the wallet store, never in the Ephemeral backend (spy); after the agent shuts down (the lock path), signing fails and no `PqSigner` instance holds seed bytes; a store exported with `exportStore` and imported into a fresh store yields the same seed and the same public key; deleting the relationship record deletes the seed.
- `pqSeedLogging.test.ts`: creating a seed, signing, exporting and a forced signing failure run with a capturing agent logger and a mocked `remote-logs` transport; neither the seed's base64url nor its hex appears in anything captured, and no captured argument is a `PqSeedRecord`; `seedPqSigner` returns with the seed and expanded-key buffers zero-filled (spy on the buffers it allocated).
- Timing probe (keygen + sign, 50 runs) on one iPhone and one Android phone; medians recorded in the PR (§3.6 assumption).

### 7.5 PQ relationship DIDs and peer capability (P1)

**Owner:** Keyring maintainers (Keyring VRC lane); Brendan to assign

Build the did:peer:4 document of §3.5 and create it through Credo's registrar with the `keys` mapping; add `{ postQuantum: true }` to `getOrCreateRelationshipDid` (replacement of the bootstrap DID, §3.7); the `offeredExt` carrier in `handleInboundDiscovery` and its reading in `openRelationshipExchange`; the responder's check of the propose's DID in `acceptRelationshipProposal`; the R-Card deferral in `issueVrcCredential` when the flag is on; the long form everywhere (§3.5).

Acceptance:
- `pqRelationshipDid.test.ts`: the created did:peer:4 resolves from its long form alone (no record, a fresh agent) to a document listing `#key-1` (Ed25519) and `#key-pq` (ML-DSA-44, 1312 B) under `assertionMethod`, `#key-pq` only there and last; the `DidRecord` holds the long form and `keys: [{ didDocumentRelativeKeyId: '#key-1', kmsKeyId }]`; `signDocumentProof` under the long form finds the KMS key and names `<long form>#key-1`; creating without `keys` is shown to fail, as the registrar says.
- `pqExchangeOrder.test.ts`: the real-order test of §3.7 (announce, discovery query and answer with `offeredExt`, propose, accept, response, through the real handlers): both records end with PQ relationship DIDs in long form; no R-Card is issued under either bootstrap DID; the R-Card after acceptance names the PQ DIDs; either flag off gives two bootstrap did:peer:0 DIDs and today's R-Card timing; an upgrade exchange never replaces; a restart between replacement and propose resumes with the PQ DID; a propose naming a malformed did:peer:4 leaves the responder on did:peer:0.
- Discovery: with the flag on the answer's propose entry is the object of §3.7; with it off, the bare string as today; an answer in object form still opens the exchange on a build without this step (the parser at baseline, run against the new answer).
- Credo: with a PQ relationship DID present, the existing DIDComm suites (connection, message sending, mediation) are green; a test runs `findMatchingEd25519Key` and `findVerificationMethodByPublicKey` on the **connection** DID documents only, showing neither sees `#key-pq`; a VRC and an R-Card signed by Credo's JSON-LD path under the PQ relationship DID verify through Credo on a second agent that holds no record of it (§3.5 assumption). If any Credo path throws on `#key-pq`, the §3.5 fallback patch lands in this PR with a test per guarded function.

### 7.6 PQ siblings on relationship-signed documents (P1)

**Owner:** Keyring maintainers (Keyring VRC lane); Brendan to assign

`relationshipProofOptions` at every relationship-signing call site of §3.6, including the shared-connect sites (which get no option in this plan); `proofOf` finds the JCS proof anywhere in an array; the e2e helper `enablePostQuantumSigning(driver)` in `e2e/lib/flows.js`, a wrapper of `ensureDeveloperToggle(driver, "TogglePostQuantumSigning", "Post-quantum signing")` exactly as `enableTspCarriage` is (`e2e/lib/flows.js:726-727`, `:768`), and two runners, `e2e/run-vrc-exchange-pq.js` and `e2e/run-vrc-exchange-witnessed-pq.js`, with root scripts `e2e:vrc:pq` and `e2e:vrc:witnessed:pq`, each taking `PQ_FLAG=both|one` (on in both wallets, or in wallet A only).

Acceptance:
- Unit: for each call site, with a PQ relationship DID whose counterparty DID is also PQ the document carries two proofs; with a did:peer:0 relationship DID, one; with the flag turned off after a PQ relationship DID exists, still two (§3.6); a persona-, wallet-, mailbox- or join-DID signing site never gets the option (a test over every `signDocumentProof` call outside the list fails if one passes `postQuantum`).
- Shared-connect: a two-proof shared-connect VRC (built in the test) verifies on the receiver; one whose ML-DSA proof comes first still verifies (the `proofOf` fix); a real shared-connect exchange with both flags on stays did:peer:0 and single-proof.
- The witness accepts a wallet's two-proof ceremony submit whose parties are long-form PQ relationship DIDs (`WitnessTaskSessions.ts:500-507`), and refuses one stripped to its Ed25519 proof, tested with a witness built from this branch (`yarn build:packages` first, since `@bifold/trust-tasks` is consumed from `build/`); the VWC it issues names the long forms in `subject.parties`.
- `e2e:vrc:pq` with `PQ_FLAG=both`: the issue document and every other relationship-signed Trust Task document carry two proofs and verify; the VRC inside is single-proof (Credo JSON-LD, §1.2); with `PQ_FLAG=one`, today's single-proof exchange with did:peer:0 relationship DIDs.
- **Witnessed:** `e2e:vrc:witnessed:pq` with `PQ_FLAG=both` against a witness built from this branch: the session, the two-proof submits, the presentation with a long-form holder and the VWC all succeed; with `PQ_FLAG=one`, today's witnessed exchange. Run with TSP carriage on (its default), so the issue and submit frames exceed 12,285 bytes (§3.6).
- Message sizes of the propose, issue, witness share, submit and VWC recorded in the PR against §3.6's estimates; `yarn e2e:vrc` and `yarn e2e:vrc:witnessed` green.

### 7.7 TSP post-quantum codec, proven on vectors (P1)

**Owner:** Keyring maintainers (Keyring TSP lane); Brendan to assign

`hpkePq.ts`, `1AAQ` in `rev3.ts`, `KemDecapsulator` and the widened `ResolvedVidKeys` (§3.8); `tspPostQuantum` flag, off.

Acceptance (`tspPq.test.ts`):
- `direct-hpke-base-pq` from both `tsp-rev3-spec-vectors.json` and `tsp-v1-spec-vectors.json` opens with `pq_bob`'s keys, its ML-DSA-65 signature verifies with `pq_alice`'s, and re-packing with the vector's ephemeral input reproduces the vector bytes.
- A one-bit change in the encapsulation, ciphertext or signature fails; a `1AAQ` signature of 3308 bytes fails.
- With the flag off, `pack` toward a recipient declaring `MLKEM768-X25519` still packs classical; with it on, PQ. Every existing TSP test is green.

**Fallback:** no peer exists (§2.3, PQ-ASK-3): the flag stays off in every build, and P1's claim is vector conformance only.

### 7.8 The witness signs PQ siblings (P2)

**Owner:** Keyring maintainers (Keyring witness lane); Brendan to assign

Starts with a dated companion that designs the witness's PQ signing identity (§3.9: a separate witness signing DID with an ML-DSA-44 key, or a Credo patch to DID exchange's document builder), how the wallet learns to expect it, and its seed configuration (distinct from `issuerDidSeed`, never derived). Then build it behind `WITNESS_PQ_SIGNING=1`.

Acceptance: the companion exists and is reviewed; with the variable unset nothing changes; set, every Trust Task reply the witness signs to a PQ-capable wallet carries two proofs that the wallet accepts in a two-emulator witnessed ceremony; the witness's seed is not derivable from its Ed25519 configuration (test).

### 7.9 Long-lived credential policy (P2)

**Owner:** Keyring maintainers (Keyring core lane); Brendan to assign

Write the list of this plan's §3.9 into `docs/CRYPTO_INVENTORY.md` and apply `requireSuites: ['mldsa44-jcs-2024']` where Keyring is the verifier of such artefacts and their producer has PQ keys.

Acceptance: a test per listed artefact type that an Ed25519-only copy is refused once the producer's DID lists an ML-DSA key, and accepted while it does not.

### 7.10 Hardware P-256 sibling (P2)

**Owner:** Keyring maintainers (Keyring core lane); Brendan to assign

Starts with a dated companion that settles whether the hardware P-256 key belongs in PQ relationship DID documents and how that interacts with `HARDWARE_ATTESTATION_FLOW.md` (this plan's §3.9). If it does: the key under `assertionMethod`, an `ecdsa-jcs-2019` sibling signed through the SecureEnvironment backend, and `ecdsa-jcs-2019` verification in the registry.

Acceptance: the companion exists and is reviewed; if built, a document with three siblings verifies on a physical phone (attestation is real only on devices); if not, the companion records why and the step closes.

### 7.11 Live PQ TSP (P2)

**Owner:** Keyring maintainers (Keyring TSP lane); Brendan to assign

Turn `tspPostQuantum` on for a peer that publishes an `MLKEM768-X25519` key and an ML-DSA-65 key; resolve PQ VIDs in `credo-tsp-adapter` `vidResolver.ts`.

Acceptance: one message each way with that peer in the lab, recorded in the PR.

**Fallback:** until a peer builds TSP `pq` (PQ-ASK-3), messages stay classical and 7.7's vector proof is the claim.

## 8. Testing

### 8.1 Unit and package suites (CI)

- Commands: `cd packages/core && yarn test -- registry mldsa44 proofSet documentProof keyPresence pqSeed pqSeedLogging pqSign pqRelationshipDid pqExchangeOrder tspPq` (tests live in `packages/core/src/modules/trust-tasks/__tests__/` or `packages/core/__tests__/modules/trust-tasks/`; `packages/trust-tasks` has no test runner); `yarn build:packages` then `cd packages/witness-server && yarn test`; root `yarn typecheck`. CI: the packages' existing test jobs; nothing new is wired.
- Existing callers that must stay green after 7.3 (from the caller grep at baseline; suite names under the two `trust-tasks` test folders): `confirmItsYou`, `vtiStatusList`, `approverRole`, `sharedConnect*`, `oobSignIn*`, `vtaClaim`, `vettingEligibility`, `VtiVettingScreen`, `vtiDeliveredCheck`, `outcomeEvidence`, `witnessCeremony`, `ceremony*`, `cardConformance`, `inboundProofs`, `vtiGrantState`, `vtiUpstreamSigned`, `farmSignIn`, `joinLink*`, `memberVmc`, `consentCheck`, `ballotBoxDoor`, and `packages/witness-server` `WitnessTaskSessions`.
- Negative cases are listed per step (§7.1–§7.7).

### 8.2 Emulators and lab (by hand, recorded in the PR)

- 7.6: `yarn e2e:vrc:pq` and `yarn e2e:vrc:witnessed:pq` (the `yarn e2e:vrc` setup, Android emulator and iOS simulator, a witness built from the branch for the witnessed run), each with `PQ_FLAG=both` and `PQ_FLAG=one`; the runners turn the Developer switch on through `ensureDeveloperToggle`, which reads the switch and taps only when it disagrees. 7.8: the witnessed runner with the witness's PQ identity. Emulators prove the protocol, the order of the exchange and sizes; they prove nothing about timing (§8.4) or attestation.
- 7.3: the captured per-caller fixtures come from the lab stack at the pinned VTI (`vti-lab-and-field` skill); the lab says nothing about the VTA Farm, which may run another version.
- P0 interop is proven by the real VTC fixture in CI. No P1 lab run against the VTA: by rule nothing PQ-signed goes to a VTA (§3.6). Once PQ-ASK-4 lands upstream, a lab run against the pinned VTA on vetting-path documents (the path that already uses `verify_proof_set`) is the first check, before any rule change. The lab says nothing about the VTA Farm, which may run another version.

### 8.3 What nothing can prove yet

Live PQ TSP: no peer (§2.3). Hardware-held PQ keys: not used (§9.2). PQ siblings accepted by a VTA: blocked on PQ-ASK-4. These rows stay "Not covered" in the Overview.

### 8.4 Physical phones

The 7.2 verify probe and the 7.4 keygen-and-sign probe; 7.10's hardware sibling. Simulators prove none of them: Hermes timing differs on simulators, and hardware attestation silently falls back on them (root `CLAUDE.md`).

### 8.5 Requested testing requirements

The brief asked that every step carry acceptance criteria and that tests ship with the change: each step above names its tests, in the same PR. The independent review asked for purpose-binding tests in both verifiers and for seed lifecycle tests (lock, export and import); 7.3 and 7.4 carry them. The second review asked for: a test driving the real announce, discovery and propose order (7.5, `pqExchangeOrder.test.ts`); a witnessed two-emulator run as a P1 acceptance item (7.6); a way for the e2e harness to turn the flag on (7.6, `enablePostQuantumSigning`); real VTA/VTC documents per `verifyTrustTaskProof` caller before 7.3 merges (7.3); a test that no logging path serialises the seed (7.4, `pqSeedLogging.test.ts`); and key-presence tests (7.3, `keyPresence.test.ts`).

## 9. Security, privacy, migration and rollout

### 9.1 Threats

- **Harvest now, decrypt later** applies to encryption only: TSP HPKE (X25519), DIDComm packing (out of scope), the Askar store at rest (symmetric, already quantum-resistant at 256-bit keys). Only §3.8 addresses it, and only for future TSP traffic with PQ peers; everything else stays exposed, as §9.6 lists.
- **Signature forgery after a quantum break** matters for artefacts verified years later: trust anchors, retained evidence, DID logs (§3.9). Short-lived VRCs (7 days) are low exposure.
- **Downgrade by stripping, and forgery under a PQ relationship DID.** An attacker who can forge Ed25519 could send an Ed25519-only document under a PQ relationship DID. The key-presence rule (§3.3 item 8) refuses it: the signer's did:peer:4 lists an ML-DSA key under the purpose, so a verifying ML-DSA proof is required, and the attacker cannot drop the key from the document without changing the DID. This is what makes the P1 sibling a protection rather than a decoration. For signers that are not did:peer:4 (a VTC's did:webvh, a did:key) stripping is stopped only by `requireSuites` (§3.3 item 5, §7.9), and only where the producer is known to have PQ keys; for a did:webvh signer a quantum attacker could also rewrite the Ed25519-signed log, so its ML-DSA proof gives integrity, not post-quantum authenticity (§3.3 item 8). An attacker who suppresses the capability advertisement during the exchange gets classical relationship DIDs, which is today's exposure.
- **The relationship DID's binding to a person** rests on the classical DIDComm channel at the moment of the exchange (the propose and response travel on it): an attacker able to break X25519 or Ed25519 in real time could substitute a DID then. This plan does not protect that moment (§9.6).
- **Ignored sibling and unbound purpose (today's gaps).** Fixed by 7.3.
- **Implementation risk.** `@noble/post-quantum` claims no constant-time execution and is self-audited only (§3.4). Verification handles public data. Signing on the phone (7.4) runs in the person's own app process, with no co-tenant to time it; on the witness host (7.8), a timing side channel is the residual risk, on a host we run. Pure versus prehash and seed versus expanded keys (§1.4) are caught only by cross-implementation tests, which is why 7.2 tests against upstream-produced bytes and 7.4 against 7.2's verifier.
- **Seed exposure.** At rest, a PQ seed has the exposure of the relationship's Ed25519 key: in the wallet store under the store key, in a backup under the export password. In use it has more: it passes through the JS heap as a string that cannot be zeroed and as bytes, while the Ed25519 key never leaves Askar's native code (§3.5). A memory disclosure in the app process (a crash dump, a debugger on a developer build, a JS-level injection) could reveal seeds read since the last collection; it reveals no Ed25519 key.

### 9.2 Software keys and attestation

Every PQ private key is in JS memory while signing (read from the store per call on the phone, as an immutable string and then bytes, §3.5; the witness seed in its process). That is weaker than the hardware P-256 key, so a PQ sibling never replaces hardware attestation evidence; it sits beside it (§3.9). Platform ML-DSA in Secure Enclave or StrongBox, once confirmed with attestation, would move the wallet's PQ key into hardware; this plan does not depend on it.

### 9.3 Size

| Item | Public key | Signature or encapsulation | Private |
|---|---|---|---|
| Ed25519 (today) | 32 B | 64 B | 32 B |
| ML-DSA-44 | 1312 B | 2420 B | 32 B seed |
| ML-DSA-65 | 1952 B | 3309 B | 32 B seed (4032 B expanded) |
| ML-DSA-87 | 2592 B | 4627 B | 32 B seed |
| SLH-DSA-SHA2-128s | 32 B | 7856 B | 64 B |
| X-Wing (MLKEM768-X25519) | 1216 B | 1120 B | 32 B seed |

Values are the FIPS 204/205 parameter sets and the X-Wing sizes; ML-DSA-44 and -65 are confirmed upstream (§2.3). Base58 or base64url text adds about 37 % or 33 %: an ML-DSA-44 `proofValue` is 3306 base58 characters, or 3227 in base64url. A PQ relationship DID is written in its long form, about 3 kB, every time it appears (§3.5), and each ML-DSA-44 proof adds about 3.3 kB of value: a two-proof Trust Task document grows by about 9.5 kB, the `issue` document by about 19 kB, a witness submit by 20 to 30 kB (estimates, §3.6). Frames above 12,285 bytes take TSP Rev 3's long form, which step 7.6 exercises (§3.6). No PQ-signed document travels in a QR code (§3.6); a single QR holds at most about 2.9 kB of binary, so none could. 7.6 measures the sizes.

### 9.4 Migration, compatibility, rollout and rollback

- **Stored data.** P0 changes none. P1 adds `PqSeedRecord`s and new did:peer:4 relationship DIDs for new relationships only; existing did:peer:0 relationships, their records and stored credentials are not changed or re-signed.
- **Older Keyring builds** never receive a proof array or a PQ relationship DID from a new wallet, because they do not offer the extension and never propose a PQ DID (§3.7); they read the new object-form discovery entry as before (§2.7 item 3). They would accept a two-proof document through `verifyDocumentProof` (it ignores the sibling) but refuse it through `verifyTrustTaskProof` (it refuses any array, §2.2), which is why capability gates signing.
- **The witness.** It verifies wallet submits with `verifyDocumentProof` (`WitnessTaskSessions.ts:500-507`), which already accepts a set with an Ed25519 proof, so older witnesses accept the wallet's two-proof submits; parties in long form resolve from the string on any witness (§3.5). A witness built with 7.3 also applies the key-presence rule. The witness advertises nothing: rule (c) of §3.6 reads the counterparty, not the witness.
- **A VTA** refuses any Trust Task document carrying a proof array (§2.3); the wallet never sends one (§3.6). PQ-ASK-4 records the ask.
- **Rollout:** 7.3 (with the key-presence rule) ships in a release before any wallet turns the flag on; the flag is a per-device Developer switch (§3.6), off by default, which testers turn on on their own devices; there is no per-build setting. A default-on decision is a later change with its own companion.
- **Rollback:** turn the flag off. That stops new PQ relationship DIDs; relationships that already have them keep them (did:peer:4 is immutable) and the wallet keeps signing both proofs under them, because its peers require the ML-DSA proof (§3.3 item 8, §3.6). A code rollback that removes PQ signing would break those relationships' Trust Task documents toward peers that apply the rule; the recovery is a new relationship through a new ceremony.

### 9.5 Privacy

A published ML-DSA key reveals only that the identity has one. Seeds are per relationship, so PQ keys add no cross-relationship correlation; the capability extension reveals that the wallet has the flag on, to a peer it is already talking to. A long-form DID carries the whole relationship document, which holds only the two public keys. No new data leaves the phone.

### 9.6 What this plan does not protect

After every tier of this plan, these stay exposed to an attacker with a quantum computer, or are otherwise outside its protection. Each is stated so no reader assumes the larger claim.

- **Confidentiality of DIDComm messages**, including VRC contents and everything relationship traffic carries, and **of today's TSP traffic** (X25519 HPKE, §2.2): an attacker who records them now can decrypt them later, including envelopes stored at mediators until collected. DIDComm packing is inside `@credo-ts/didcomm` and out of scope (§1.2).
- **Authenticity of anything whose DID resolution is classical**: did:webvh logs (Ed25519, §2.3), so every VTC and VTA-persona document, whatever its proofs; did:peer:0 and did:key signers; Credo connection DIDs; and the binding of a relationship DID to a person at the moment of the exchange, which travels over classical DIDComm (§9.1).
- **Any document from a peer without the capability**, and every relationship made before P1 or with either flag off: they stay did:peer:0 and single-proof (§3.7, §9.4).
- **The credentials themselves**: the ceremony VRC, the R-Card, VWCs and the legacy VRC offer are Credo JSON-LD and classical (§1.2); only the Trust Task documents around them carry the sibling.
- **Shared-connect relationships** (no capability carrier, §1.2).
- **Stripping from signers that are not did:peer:4** until a PQ proof is required for them (`requireSuites`, step 7.9), and the looser single-proof check in `verifyDocumentProof` for such signers (§3.3 item 3).
- **Hardware-held keys**: the hardware P-256 key and its attestation are classical (§9.2).
- **Seeds while in the JS heap**, which cannot be reliably erased (§3.5).
- **Backups**, which are only as strong as the export password a person chooses (§3.5).
- **BBS and AnonCreds unforgeability** (pairing and discrete-log based; this plan's §2.6, §1.2).

**The route to confidentiality.** Two parts, neither in P0 or P1:

1. **Hybrid TLS now, on endpoints we run.** The inventory's TLS table (§3.10) records which endpoints offer `X25519MLKEM768`. Enabling it where we run the endpoint (the witness, the development mediator, the tunnels) protects DIDComm and TSP envelopes against passive capture on the wire, with no protocol change and no upstream dependency. It does not protect what a mediator stores. It is a server configuration change outside this plan's steps, recorded in the inventory.
2. **Relationship traffic over post-quantum TSP, in P2.** `relationship-over-tsp-plan.md` moves the relationship ceremony onto TSP; with this plan's TSP suite (this plan's §3.8: the codec in step 7.7, P1; live in step 7.11, P2), messages to a peer that publishes a hybrid key are end-to-end post-quantum confidential, including at the mediator. It depends on upstream (PQ-ASK-3, this plan's §10). **Fallback, same tier:** while no peer builds TSP `pq`, relationship traffic stays classical TSP or DIDComm, with hybrid TLS on the transport as the only post-quantum layer.

## 10. Upstream asks and blocked on whom

| Ask | Id | Blocks (step, tier) | Fallback meanwhile |
|---|---|---|---|

The table is empty until the four asks below are registered in `docs/VTI_UPSTREAM_FINDINGS.md` (step 7.1): this plan's change was limited to `docs/plans/`, and the checker requires registered ids.

- **PQ-ASK-1 (task force / VTI).** Proof-set semantics: the framework says an unsupported `cryptosuite` MUST be rejected (`SPEC.md:323`), describes `proof` as one object (`:303`) and is silent on proof sets, while VTI skips unimplemented siblings (`proof_set.rs:34-40`). Ask the task force to define proof sets; and the ML-DSA-44 multibase: the framework pins `u`, the live VTC publishes `z`. Blocks: nothing (Q1 is decided; both multibases are decoded). Fallback: skip (VTI's rule), decode both, produce `z`.
- **PQ-ASK-2 (VTI).** Confirm that key-secret export releases ML-DSA seeds (`operations/keys/secret.rs:291-303` reads key-type-generic). Not needed by any step of this plan: the wallet holds its own seeds (§3.5), and `vault/sign` cannot produce a Data Integrity signature for any algorithm (§2.3), so asking for ML-DSA there would not help. Kept for a later persona tier. Blocks: nothing. Fallback: no PQ on persona DIDs.
- **PQ-ASK-3 (VTI / affinidi).** Build TSP with `pq`, and PQ VIDs (VID keys are `[u8;32]`). Blocks: 7.11 (P2). Fallback: classical TSP; 7.7's vector conformance.
- **PQ-ASK-4 (VTI).** Accept proof sets at Trust Task ingress: `verify_trust_task_proof_value` reads `proof` as one object (`verify.rs:278-296`) while `verify_proof_set` exists and serves the vetting and VC paths (§2.3). Blocks: any PQ sibling on a document bound for a VTA (not in this plan). Fallback, same tier: never add a PQ sibling to a document bound for a VTA (§3.6).

No decision is open: §11 Q1 to Q5 are decided, Q4's refined carrier and Q5 included (Brendan, 2026-12-04). No device or lab dependency beyond two emulators, two physical phones and the lab stack at the pinned VTI (step 7.3's fixtures).

## 11. Open questions

**Q1. A sibling proof in a suite Keyring does not implement: skip or reject?** **Decided by Brendan, 2026-12-04: skip it when another proof verifies, and require every implemented proof to verify** (this plan's §3.3 item 4). Reason: it is VTI's behaviour; the framework's rationale ("accepted on the strength of a signature nobody checked") does not apply when a sibling was checked; rejecting breaks every community the day it adds a third suite. The letter of `SPEC.md:323` still differs, which PQ-ASK-1 asks the task force to settle; a downgrade to a weaker known suite is caught only by `requireSuites`.

**Q2. Which identity carries Keyring's first PQ key?** **Decided by Brendan, 2026-12-04: the wallet's own relationship DIDs, in P1** (§3.5, §5). Reason: it is the long-term design, it covers what one person's wallet signs to another's (the Trust Task documents of the ceremony; the VRC inside stays Credo JSON-LD, §1.2), and the alternatives fail at the pins: a VTA refuses proof arrays at Trust Task intake and its `vault/sign` cannot make a Data Integrity signature; the witness signs as Credo-created connection DIDs (§2.3, §3.9).

**Q3. Seed custody: one random seed per relationship in the wallet store, or one wallet master seed with per-relationship derivation?** **Decided by Brendan, 2026-12-04: one random seed per relationship, as recommended.** (Blocks 7.4, P1. Costly to reverse: it fixes the backup format and what a leaked secret exposes.)
- **Recommendation: one random seed per relationship, as a record in the wallet's Askar store, backed up with the store** (the design of §3.5). Reason: it is the custody at rest, backup and failure scope of today's per-relationship Ed25519 keys, and needs no new format; in use the seed is more exposed than an Askar-held key (§3.5).
- Per-relationship seeds — pros: no new secret or format; restore works through the existing export; a leaked seed exposes one relationship; no cross-relationship link. Cons: one more record per relationship (about 100 B in a backup); a backup is only as strong as its export password.
- Master seed with derivation — pros: one secret, which a future recovery phrase could carry apart from the store backup. Cons: the derivation is a permanent format; a leaked master exposes every relationship; Keyring has no recovery-phrase feature for it to serve; it diverges from how the Ed25519 keys are held.

**Q4. How does a peer signal that it can take PQ siblings and a did:peer:4 relationship DID?** **Decided by Brendan, 2026-12-04: through the discovery exchange the ceremony already runs, additive, read before the PQ relationship DID is made, ignored by older peers.** Clarified on the same day, within that decision: the carrier is an `offeredExt` namespace, `https://keyring.id/ext/pq-relationship/0.1`, on the `vrc/relationships/propose` entry of the discovery answer, and the responder reads the proposer's capability from the PQ relationship DID in the propose; the PQ DID replaces the bootstrap did:peer:0 inside the exchange (§3.7). **Brendan confirmed this carrier on 2026-12-04**; it differs from the `supportedTypes` type URI first recommended. (Blocks 7.5, P1. Changes a public interface: what Keyring wallets advertise to each other.)
- **Recommendation: `offeredExt` on the propose entry** (the design of §3.7). Reason: it is returned by the query the proposer already sends, it uses the object form every negotiating Keyring build reads, and it marks the task it changes.
- `offeredExt` on the propose entry — pros: no query or filter change; the witness's locality policy already uses the form; older peers still see the propose type; per feature, not per release. Cons: a new namespace URI to keep stable; the responder's signal is the propose, not discovery.
- A type URI in `supportedTypes` (the first recommendation) — pros: one list. Cons: a capability is not a task type, and a URI outside `https://trusttasks.org/spec/` never matches a query pattern (`ceremony.ts:226-228`, `:906-908`), so it is never returned; it needs a pattern and filter change on both sides.
- An RCE version bump to 7 (`vrc-manager.ts:136`) — pros: the existing per-relationship version field (`RelationshipDidRepository`). Cons: it rides the legacy basic-message announcement, whose parser truncates did:peer:4 and whose VRC cannot carry PQ; it is a version, not a capability, so it couples PQ to unrelated changes.
- No signal, rely on the framework's "publishes an ML-DSA key" rule — pros: nothing new. Cons: the rule tells the wallet whether to sign PQ to a peer, not whether that peer can parse a did:peer:4 relationship DID or a proof array; older peers' `verifyTrustTaskProof` refuses arrays (§9.4).

**Q5. Is the ML-DSA proof required when the signer's DID document lists an ML-DSA key?** **Decided by Brendan, 2026-12-04, as recommended, after the second review's fixes; it is a security-boundary rule.** The rule of §3.3 item 8: for a did:peer:4 signer whose document lists a post-quantum key under the proof's purpose, a verifying proof in that key's suite is required. (Blocks the P1 claim of forgery protection; implemented in 7.3, P0. Costly to reverse once PQ relationship DIDs exist, §9.4.)
- **Recommendation: require it, for did:peer:4 signers only.** Reason: without it the P1 sibling protects nothing, because an Ed25519-only document under the same DID is accepted; with it, a quantum forger of Ed25519 is refused, and the DID hash stops the key being removed.
- Require for did:peer:4 — pros: real forgery protection for every PQ relationship; sound, since the document is fixed by the DID; no effect on VTA-path or VTC documents. Cons: the wallet can never again send a single-proof document under a PQ relationship DID (rollback keeps dual signing, §9.4); a verifier bug in ML-DSA refuses a whole relationship's documents.
- Require for every DID method — pros: one rule. Cons: refuses VTA-path single-proof documents from VTCs that list ML-DSA keys (PQ-ASK-4), and adds no assurance while did:webvh logs are Ed25519 (§3.3 item 8).
- Do not require; rely on `requireSuites` per artefact (P2) — pros: no change to what is accepted in P0 or P1. Cons: P1 signing is then integrity checking only, with no post-quantum authenticity, which the plan would have to say in place of its P1 claim.

Not open, assumed (each in place, collected in the companions): the NSA release's scope (§1.2), noble 2.4 compatibility (§3.4), no Credo path converting every method of a relationship DID (§3.5), Credo's JSON-LD sign and verify under a long-form did:peer:4 (§3.5), the keygen-and-sign bound (§3.6), the hardware key staying out of DID documents (§3.9), the verify bound (§7.2), CNSA 2.0 (§5).

## 12. Reviews

| Rev | Companion |
|---|---|
| 1 | [`2026-12-04-bam.md`](./post-quantum-plan/2026-12-04-bam.md) — investigation, corrections to the brief, assumptions and the precision check |
| 2 | [`2026-12-04-bam-2.md`](./post-quantum-plan/2026-12-04-bam-2.md) — Q2 reversed to the wallet's own relationship DIDs, the independent review folded in, P1 restructured |
| 3 | [`2026-12-04-bam-3.md`](./post-quantum-plan/2026-12-04-bam-3.md) — Q3 and Q4 recorded as decided, Q4's carrier refined, the second independent review checked and folded in (bootstrap-DID replacement, long form, key-presence rule Q5, what the plan does not protect) |
