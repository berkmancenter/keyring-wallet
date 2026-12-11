# ref-25-agent-pairing: what connecting an AI agent needs from a mediator and a VTA, measured

The reference program for step 7.1 of
[`docs/plans/agent-connect-plan.md`](../../docs/plans/agent-connect-plan.md): the measurements that come before any
app change. It runs under Node with `ws`, on a lab that listens on loopback only, and it changes nothing in the
app. A result that differs from the plan changes the plan, in the same pull request.

**Two halves.** The mediator half covers items 0.1(a), (h), (j) and (q). The VTA half covers (b), (c), (d), (f),
(l), (o), the P0 parts of (p) and the memory part of (e), on three VTA versions. What is not measured is listed at the
end.

## What runs

Two or three parties, each a fresh `did:key` made from an Ed25519 seed, against one mediator. A message from a
sender to a recipient is three layers: a plain DIDComm v2 message, that message as an authcrypt envelope for the
recipient, and a `routing/2.0/forward` naming the recipient in `next`, itself authcrypted to the mediator and
POSTed to `/mediator/v1/inbound`.

The mediator is the wallet mailbox's own: `affinidi-messaging-mediator` v0.53.0 at `f6ed8159a`, the commit the
production mailbox is pinned to, built from the pinned clone in `external/`. `lab/mediator.sh` starts it in one of
three configurations:

| Mode | Configuration |
|---|---|
| `open` | As the setup tool generates it: `explicit_deny` with `global_acl_default = ALLOW_ALL`. This is the configuration of the plan's section 2.4 |
| `mailbox` | Every setting of the production mailbox that is not about where it runs, read from [`deploy/keyring-messaging/mailbox/mailbox.toml`](../../deploy/keyring-messaging/mailbox/mailbox.toml) by `lab/mediator_config.py` and never typed |
| `deny` | `global_acl_default = DENY_ALL`, nothing else changed |

Every case runs with two kinds of sender. **No session**: it never authenticated and only POSTs the sealed
forward; this is the sender of the plan's section 2.4. **Account**: it authenticated, switched its own
`SEND_FORWARDED` on with `messaging/account/update`, and sends with its session token; this is what a phone or an
agent is on the wallet mailbox.

## Run

```sh
node scripts/openvtc/setup-external.mjs                  # once, at the repository root: the pinned clones
(cd external/affinidi-messaging-mediator \
  && cargo build --locked -p affinidi-messaging-mediator \
  && cargo build --locked -p affinidi-messaging-mediator-setup --no-default-features)

cd tsp-reference/ref-25-agent-pairing
npm install
npm test                                # 267 offline tests: packing, forward, refusal reading, the links, a VTA's answers, document proofs, recording under names, the recordings, the notification checks, track C's HCP interfaces, and the P0 lab run's guard, rows and command line
lab/mediator.sh up mailbox              # or: open, deny
npm start                               # every case for that mode, against the recorded result
lab/mediator.sh down
node measure-links.mjs <a VTA's DID>    # step 0.1(h)
```

`npm test` here: 126 tests, 126 passed, 0 failed, 0 skipped, as read from the TSP reference offline tests CI run
[46061103199](https://github.com/berkmancenter/keyring-wallet/actions/runs/46061103199).

Node 20 or later, Rust 1.95 (the clone pins it), Redis 7.1 or later and below 9, Python 3.11. The lab keeps its
keys and state in `~/vti-stack/agent-connect-lab` (`LAB_DIR`), outside the repository; in a git worktree, point
`MEDIATOR_SRC` at the clone. `npm start` exits 1 when any case differs from
`fixtures/recorded-<mode>.json`; `node run.mjs --record` rewrites that file. A run also writes
`out/report-<mode>.json`.

## What it measured (2026-11-26, v0.53.0 at `f6ed8159a`, debug build, binary sha256 `c6492c18bfb6…`)

Each row was run twice and gave the same result both times.

| Case | Plan section 2.4 (v0.48.0, open) | `open`, no session | `open`, account | `mailbox`, no session | `mailbox`, account |
|---|---|---|---|---|---|
| Recipient has an open socket | 200, delivered | 200, delivered | 200, delivered | **401** | 200, delivered |
| Recipient has an account and is offline | 200, delivered on connect | 200, delivered on connect | the same | **401** | 200, delivered on connect |
| The mediator has never heard from the recipient | 200, an account is made, delivered later | **403 `e.p.delivery.refused`** | **403 `e.p.delivery.refused`** | **401** | **403 `e.p.delivery.refused`** |
| The outer forward is anoncrypt | 400 `w.m.message.anonymous` | 400, the same code | the same | **401** | 400, the same code |
| A `did:peer:2` recipient whose service is this mediator (its URL, or its DID) | delivered | delivered | delivered | **401** | delivered |
| A `did:peer:2` recipient whose service names another host | 200, never delivered | 200, not delivered in 8 s | the same | **401** | **200, delivered** |
| One sender, an offline recipient | 49 accepted, the 50th 503 `e.p.limits.queue.peer` | **50 accepted, the 51st** 503, the same code, `Retry-After: 30` | the same | **401** | 50 accepted, the 51st 503, `Retry-After: 30` |
| A second socket for the same DID | the first is evicted | the first is evicted | | the first is evicted | |
| A `did:key` never seen before authenticates and opens its socket | yes | yes | | yes | |
| A new account sends, switches `SEND_FORWARDED` on, sends again | not measured | 200, granted, 200 | | **403 `e.p.authorization.send_forwarded`**, granted, 200 delivered | |
| Sender and recipient authenticated over REST only, no socket | not measured | 200 | 200 | 401 | 403 `e.p.authorization.send_forwarded` |

On `deny`: a fresh `did:key` authenticates, its socket is refused (close 1006), a send with a session token is
refused 403 `e.p.authorization.send`, and a send with no session is refused 401. That is section 2.4's last row,
with one addition: the 401.

## What differs from the plan, and whose it is

1. **A forward never makes an account.** A send to a `did:key` that has not yet authenticated at the mediator is
   refused 403 `e.p.delivery.refused`, in every mode and for every sender. The plan's section 2.4 measured the
   opposite on v0.48.0. Upstream changed it on purpose in 0.52.0 and says so in its changelog ("a forward is
   delivered only to a next hop that has an account"); the mediator logs the reason, "next hop has no account on
   this mediator", and tells the sender only that it was refused. **Ours to act on:** each side authenticates at
   the mediator before the other sends to it, and a first send that meets this refusal is retried. The refusal
   carries no `Retry-After`.
2. **On the mailbox's configuration a sender must hold a session.** A POST with no session is answered 401
   "Missing credentials" before the message is read, because a mediator admits a sender with no session only when
   it is set up as a relay, and the mailbox's default grants no `SEND_FORWARDED`. So section 2.4's "the sender
   needs no account" holds on the open configuration only. **Ours:** Keyring's chat key and the agent's key each
   authenticate, which they already had to do to make the self-grant.
3. **The self-grant works as the plan says, and the failure path has a code.** A new account's send is refused
   403 `e.p.authorization.send_forwarded` until it sends `messaging/account/update` with
   `acl.sendForwarded: true`; the answer shows it on, and the next send is delivered.
4. **The queue holds 50, not 49, and the refusal carries `Retry-After: 30`.** This answers 0.1(j) for the one
   refusal that is retryable. None of the others (401, 403, 400) carries the header.
5. **With `external_forwarding` off, a `did:peer` that names another host is delivered here** when it holds an
   account here. On the open configuration the mediator tries the other host instead, as section 2.4 found.

None of these is a defect in the mediator: 1 and 2 are documented behaviour of the pinned version.

## Step 0.1(h): the links

The limit is 251 bytes, the capacity of a version 11 QR code at level M (VTI-LNK-081). `oobLink` builds the
`auth/oob` link the way the pinned producer does (`vti-oob-server/src/util.rs`, VTI `f7b78e29d`), and the test
holds it to that producer's own test vector.

| Link | Bytes | Spare | QR version at level M | A decoder reads it back |
|---|---|---|---|---|
| `auth/oob`, `_from` **the lab VTA's own DID** (vta 0.87.0 on localhost: 73 bytes, a 46-character SCID and `localhost%3A8161`), recorded in `fixtures/links-lab-vta.json` | 183 | 68 | 9 | yes |
| `auth/oob`, `_from` a `did:webvh` of 84 bytes (a 46-character SCID and a 27-character host, the shape of a VTA of the local stack) | 192 | 59 | 10 | yes |
| `auth/oob`, `_from` a `did:webvh` of 80 bytes with a path | 188 | 63 | 10 | yes |
| `auth/oob`, `_from` a `did:peer:2` of 504 bytes | 612 | over by 361 | 19 | yes |
| Fallback `agent-connect`, `_from` a `did:key` (56 bytes), no scope | 170 | 81 | 9 | yes |
| The same with the widest scope, `&_scope=rwpo` | 182 | 69 | 9 | yes |
| The same with one purpose and no capability, `&_scope=~personalisation` | 194 | 57 | 10 | yes |
| The same with memory and both purposes, `&_scope=rw~personalisation.taskExecution` | 210 | 41 | 10 | yes |
| The same with every capability and both purposes, `&_scope=rwpo~personalisation.taskExecution` | 212 | 39 | 10 | yes |

- **Item (h) holds for any VTA DID of 143 bytes or less, by construction.** The link is 108 bytes plus the DID, and 251 bytes is the capacity of a version 11 code at level M, so the lab VTA's DID is one instance and not the proof.
- **The longest VTA DID an `auth/oob` link can carry is 143 bytes.** For a `did:webvh` with a 46-character SCID
  that leaves 86 bytes for the host and any path.
- **The scope fits.** The plan left its encoding to this step. The rung encodes capabilities as one letter each
  (`r` memory read, `w` memory write, `p` room present, `o` room open) and purposes as names after `~`, in a
  flow member `_scope`; that costs 8 bytes plus the scope, against 81 spare. The fallback rows are recorded in
  `fixtures/links-scopes.json` (`node measure-links.mjs --scopes`: a `did:key` from a fixed seed, so the output is
  the same on every run), and a test holds the record to the code and the purposes to the names Keyring grants.
- **The widest ask is 212 bytes, 39 spare**: every capability and both purposes.
- **An agent that asks for nothing writes no `_scope`.** The member is never present with an empty value. A purpose
  with no capability is an ask and is written with empty letters (`~personalisation`).
- **The link carries no duration for the grant.** `_exp` is the code's own deadline.
- **This form carries a purpose as a registered name, and cannot carry a purpose IRI.** The specification lets a
  purpose in an ACL entry be either (`specs/acl/_shared/0.3/acl-entry.schema.json`, `$defs.Purpose`, at the pin
  `2a66a0351`: a lowerCamelCase name of at most 64 characters, or an absolute IRI). So the link can ask for a
  strict subset of what an entry can hold. `.` separates the names here and an IRI contains it, so `encodeScope`
  refuses a purpose that is not a registered name by that schema's own pattern; a test holds that.
  Separately, two IRIs of about 60 characters each would pass the 251-byte limit whatever the separator (that part
  is arithmetic, not measured).
- A `did:peer:2` cannot be the `_from` of a link at this limit.

## The plan's tables are held to the recordings

`recordings.test.mjs` has one test for each row of the plan's two measured tables (section 2.4, the mediator;
section 2.6, the VTA versions). Each test quotes its row and asserts, with no lab running, that the recordings
under `fixtures/` hold what the row says. It fails when the plan no longer has the row, and when a recording says
something else. A row is compared by its words, so re-aligning a table changes nothing; a changed word, number or
code fails the test that quotes the row, and the row is re-quoted there, beside the assertions it has to match.
A last test reads both tables whole and fails if any row of either is quoted by no test, so a row added to a
table is not left unmeasured.

It reads those rows only: not the plan's prose and not this README. CI does not run it; `npm test` here does.

## Track C's interfaces, checked offline

Step 7.27 track C (the Keyring side of the HCP demo) fixed three interfaces with the CLI and the VTA. `hcp/` holds a
second implementation of each, written from the track C brief rather than from Keyring's TypeScript, and
`hcp/hcp.test.mjs` holds each to Keyring's:

- `hcp/link.mjs`: the connect link the CLI shows as a QR,
  `https://link.trustoverip.org/t#_from=<clientVid>&_id=<uuid>&_type=/vti/flow/hcp-connect/0.1`. Exactly those
  three members in any order, `_type` relative or absolute, an Ed25519 `did:key` and a lower-case v4 UUID, at most
  251 bytes. The vectors' first link is 166 bytes. The test reads the link back, refuses each malformed form, and
  refuses one extra member.
- `hcp/number.mjs`: the four-digit match number, `SHA-256(threadId || 0x00 || clientVid)`'s first four bytes,
  modulo 10000. `fixtures/hcp-match-number.json` is Keyring's `hcp/__tests__/vectors/match-number.json`. The test
  computes every vector and requires the two files to be equal; a missing Keyring file fails, never skips.
- `hcp/consent.mjs`: the `task-consent/request/0.1` payload the VTA sends Keyring for an HCP grant: the six effect
  kinds of VTI hcp.md §5.1 (VTI `0cc18df23`: `hcpClient`, one `hcpCategory` per category, one `hcpPurpose` per
  purpose, `hcpUseUntil`, `hcpGrantTerm`, `hcpDirectives`) with their `summary` and `detail`, `expiresAt` 5 minutes
  after the VTA holds the request, and the framework
  members (`sideEffects: "mutating"`, `exposure` `secret` and not acting as the subject, `approverSet: "owner"`,
  `minApprovals: 1`, `excludeRequester: true`). The test requires the effect kinds to equal Keyring's
  `HCP_EFFECT_KINDS`, read from `hcp/types.ts`. `node hcp/consent.mjs --record` rewrites
  `fixtures/hcp-consent-request.json` from fixed inputs (the vectors' first thread, as the carrying document's
  `parentThreadId`, and its `did:key`), and the test requires the file to equal what the code gives.

The other direction is Keyring's `hcp/__tests__/rungConsent.test.ts`: it validates `fixtures/hcp-consent-request.json`
against VTI's own `task-consent/request/0.1` schema (vendored at `97fda9813`, vta-service-v0.84.0) and runs track C's
`readHcpEffects` and `findHcpApproval` on it, which accept it for the vectors' first link, and requires its effects
to equal Keyring's own approval fixture (`hcp/__tests__/fixtures/hcpApproval.ts`).

## What it does not prove

- **Not the production mailbox.** The lab mediator is the same commit with the mailbox's settings, on loopback.
  It has no proxy in front, so every client is one address to the per-IP limit, and its identity is a `did:peer`,
  not the mailbox's `did:webvh`. `lab/mediator_config.py` prints every setting that still differs and why.
- **Not a release build.** The binary is a debug build of the pinned commit, not the mailbox's image.
- **Not a phone's camera.** "A decoder reads it back" is a software decode of the drawn code.
- **Not the rate limits.** The mailbox's per-IP and per-DID limits are set; the cases stay below them and do not
  measure them.
- **Not the wake-up path.** `processors.wake` is off in the mailbox's configuration, and nothing here shows how
  a message for an agent wakes a phone. The plan's open question stays open, recorded as not shown.
- **Not TSP.** Every frame here is DIDComm v2.
- One machine, no load, no network faults.

## The VTA half

One VTA on localhost that serves its own `did:webvh`, started by `lab/vta.sh` after upstream's own local recipe
(VTI `local-dev/vta-root-webvh-setup.toml`): a plaintext secret backend, no mediator,
`VTA_ALLOW_PRIVATE_ENDPOINTS=1`. No tunnel, no DID host, no `pnm`, no keychain. Its one administrator is a
`did:key` the rung holds, which plays Keyring; an agent is a fresh `did:key` the administrator grants an
`application` entry to. Every call is a signed Trust Task over the VTA's HTTPS binding (`vta.mjs`).

```sh
# a checkout of OpenVTC/verifiable-trust-infrastructure at the commit under test
cargo build --locked -p vta-service
lab/vta.sh up <path to target/debug/vta> "$(git -C <that checkout> rev-parse HEAD)"
node vta-serves.mjs        # which version of each task family this VTA serves
node vta-run.mjs           # the 16 cases, against the recorded result for this version
lab/vta.sh down
```

### With a mediator, for the plugin's pairing (agent connect 7.12)

The plugin's `pair` refuses a VTA that advertises no DIDComm mediator. So 7.12's plugin rows run the VTA with
`LAB_VTA_MEDIATOR_DID` set, which points it at the lab mediator. That mediator is a lab-patched build, because
upstream's refuses to authenticate a VTA whose `did:webvh` is on localhost. Both are **declared fixture
deviations**, opt-in and off by default. The headers of `lab/vta.sh` and `lab/mediator.sh` say what each changes.
The patch is `lab/mediator-allow-private.diff`, and it is never for upstream. Neither deviation touches the
recorded cases: the mediator cases run on the unpatched build, and the 16 VTA cases run without a mediator.

```sh
MEDIATOR_SRC=<the patched worktree> LAB_MEDIATOR_ALLOW_PRIVATE_HOSTS=1 lab/mediator.sh up open
LAB_VTA_MEDIATOR_DID="$(lab/mediator.sh status | node -pe 'JSON.parse(require("fs").readFileSync(0)).mediatorDid')" \
  lab/vta.sh up <path to target/debug/vta> "$(git -C <that checkout> rev-parse HEAD)"
```

With these, the VTA's log reads "VTA messaging connected to mediator", and the mediator's log reads "Authentication
successful" for the VTA's `did:webvh`.

### The P0 lab run (agent connect 7.12)

[`p0-exit/`](p0-exit/README.md) is the two-party lab run of step 7.12 at protocol level, with the lab rows of step
7.28: connect, memory inside and outside the bound set, a chat round trip, the mediator's refusals, "Extend", "Keep it
connected", revoke after a key swap, and expiry. It runs against a lab that is already up, prints PASS or FAIL for each
row with its evidence, and writes a result file the run companion cites.

```sh
P0_LAB_DIR=<the lab's directory> node p0-exit/run.mjs --dry-run
P0_LAB_DIR=<the lab's directory> node p0-exit/run.mjs
```

It plays the owner with the lab VTA's administrator key, so a PASS proves what the VTA and the mediator do and not the
phone's code path. Its README is the runbook.

### The P1 lab run (agent connect 7.17)

[`p1-exit/`](p1-exit/README.md) is the protocol half of step 7.17, built like the P0 run and reusing its guard, its
refusal rules and its in-memory lab: a room with the owner, the agent and a second member; add, read, write, a mention by
the owner and one by the member (the fixed reply), the member list, Revoke, and the 4-hour tail of a leaf minted before
it. The HCP rows are NOT RUN until VTI V1 is served. It needs one open room, named in a room file; its README is the
runbook. It has not been run against a lab yet.

```sh
P1_LAB_DIR=<the lab's directory> node p1-exit/run.mjs --dry-run
P1_LAB_DIR=<the lab's directory> node p1-exit/run.mjs --tail     # 4 hours or more
```

### From a phone (a release build)

A release build refuses cleartext, so neither `http://localhost` nor a did:peer naming `http://127.0.0.1` can be
reached from it. Two more opt-ins put both at https hosts. Each is a declared fixture deviation, and each mints fresh,
throwaway identities. One way to get the hosts is a cloudflared quick tunnel each, to 127.0.0.1:8161 and 127.0.0.1:7061.

- `LAB_MEDIATOR_PUBLIC_URL` (lab/mediator.sh): the mediator's did:peer names that https/wss host. A changed URL makes
  a new identity, and the old one is moved aside. The mediator also lists that origin in `cors_allow_origin`, as the
  wallet's mailbox does for its own hostname: a phone's React Native WebSocket sends it, and the mediator refuses an
  unlisted origin. The private-hosts patch is not needed then, because the VTA's DID is on a public host.
- `LAB_VTA_PUBLIC_URL` (lab/vta.sh): the VTA's `public_url` and did:webvh are at that host.

```sh
LAB_MEDIATOR_PUBLIC_URL=https://<mediator host> lab/mediator.sh up open
LAB_VTA_PUBLIC_URL=https://<vta host> LAB_VTA_MEDIATOR_DID="<the mediator's did:peer>" \
  lab/vta.sh up <path to target/debug/vta> "$(git -C <that checkout> rev-parse HEAD)"
```

First used for agent connect step 7.11's emulator walk (2026-11-28, wallet #1164).

### Three versions (measured 2026-11-26)

`scripts/openvtc/PINS.json` pins VTI at `f7b78e29d`, which is vta 0.79.0. The plan's VTA facts were read at later
commits, so the rung ran on three builds, each a debug build from a checkout at that commit:

| | vta 0.79.0 at `f7b78e29d` (the pin) | vta 0.84.0 at `97fda9813` (the tag the Farm's gate VTAs run) | vta 0.87.0 at `4e5861d95` (the commit the plan read) |
|---|---|---|---|
| `acl/grant`, `acl/revoke`, `acl/update`, `acl/show` | 0.2 | 0.3 | 0.3 |
| `acl/list` | 0.3 | 0.4 | 0.4 |
| `vta/memory/put`, `list`, `delete` | 0.1, 0.2 | 0.1, 0.2, 0.3 | 0.1, 0.2, 0.3 |
| `vta/memory/get` | 0.1 | 0.1, 0.2 | 0.1, 0.2 |
| `vta/contexts/delete` | 1.1 | 1.2 | 1.2 |
| `rooms/keys/open` | 0.2 | 0.2, 0.3 | 0.2, 0.3 |
| `acl/swap-key` 0.1, `device/register` 0.2, `device/list` 0.3, `device/disable` 0.1, `vta/contexts/create`, `list`, `update` 1.0, `rooms/keys/present` 0.2, `rooms/keys/seal` 0.2 and 0.3, `rooms/keys/act` 0.8 to 0.12, `task-consent/decision` 0.2, `vault/credentials/present` 0.1 | the same on all three | | |
| `keys/sign-document` 0.1, `vta/webvh/dids/create` 1.2, `vta/credentials/issue` 0.2, `credential-exchange/issue` 0.1, `vault/sign-trust-task` 0.2 (item (f)) | the same on all three | | |
| `auth/oob/*`, `task-consent/request` | not served (`unsupportedType`) on all three | | |
| The seeded administrator | roles `admin`, no scopes, 27 capabilities, on all three | | |
| The 16 cases | **none can run**: `acl/grant` 0.3 and `vta/memory/put` 0.3 are not served | 16 recorded, each repeats | 16 recorded, each repeats, **the same as 0.84.0 on every case** |

**VTI-Fig, vta 0.87.2 at `bf35b6787`**, what the Farm runs from 2026-11-28, is recorded beside them: its 16
cases are each the same as 0.87.0's (`fixtures/vta-cases-0.87.2.json`, held to 0.87.0's by `recordings.test.mjs`),
and a document it signed as a persona verifies (`fixtures/vta-signed-as-persona-0.87.2.json`). Its served versions
were not recorded separately; the plan's tables name the three builds above.

A VTA serves one version of each `acl` task, not two. So a client speaks `acl/grant` 0.3 to a 0.84.0 or a 0.87.0
and 0.2 to a 0.79.0, and agent connect as the plan describes it needs 0.84.0 or later.

### What the cases found (0.84.0 and 0.87.0)

| Item | Result |
|---|---|
| (p) 1 | The seeded administrator is unrestricted: roles `admin`, scopes empty |
| (p) 2 | The administrator creates a top-level memory and lists it with its name. A second create of the same id is refused `taskFailed`, with "conflict" in the message. An administrator scoped to one context is refused a top-level one (`permissionDenied`) and may create a child under its own |
| (d) | `acl/grant` 0.3 with listed capabilities is accepted with kebab-case names (`memory-read`, `memory-write`) and refused with camelCase (`malformedRequest`). `purposes` is required. A purpose name nobody defined is accepted when it is well formed (`zzz`) and refused when it is not (`not-a-purpose`). The agent's `auth/whoami` shows role `application`, one scope and the two capabilities |
| (p) 3, (p) 7 | An agent bound to one memory writes and reads it, and is refused another: `vta/memory/put:contextForbidden`, and the same for `get` and `list`. Two agents with a memory each reach only their own. A grant naming a context that does not exist is refused `taskFailed` |
| (o) | A child is created with `{ id, parent }` and is named `<parent>/<id>`; a path as the id is refused. An entry naming the parent reads and writes the child. An entry naming the child is refused the parent (`contextForbidden`) |
| (b) | `device/register` with `{ kind: "service", serviceKind: "aiAgent" }` is accepted and returns a `deviceId`. Before it, `rooms/keys/act` answers `rooms/keys/act:typeNotActable` for the probe's document; after it, `permissionDenied` ("a delegate presents under its own identifier"). Registering again is refused (`device/register:alreadyRegistered`) |
| (c) | `acl/swap-key` by the entry's own subject needs a `linkProof`: a compact EdDSA JWT signed by the **new** key (without it, `acl:link_proof_required`). With it the whole entry moves: role, contexts, capabilities, purposes, `expiresAt`, label, and the device with the same `deviceId` and kind. The old key is no longer listed and its session is refused |
| (l) | After one key swap and after two, `device/list` names the newest key for the `deviceId`. Revoking the first key is refused (`acl/revoke:subjectNotPresent`); revoking the key `device/list` names removes the entry and the device, and that key cannot sign in again. `device/disable` by `deviceId` makes the next sign-in refused (`permissionDenied`); the entry stays listed |
| (p) 5 | `acl/update` never narrows `act` (`acl/update:narrowingNotPermitted`). `acl/revoke` 0.3 with `{ kind: "act", act }` does, and the `act` it names is **what remains** |
| (p) 6 | `vta/memory/list` 0.3 with `includeValues: false` returns the items with no values, so they can be counted. A memory that holds only items is deleted without `force`. A memory an entry names is refused `vta/contexts/delete:notEmpty` without `force`; with it, the memory goes and so does an entry that named only it |
| (f) | **`keys/sign-document` 0.1 signs a W3C credential as the persona.** See below |

### Item (f): the task that signs a credential as the persona

The persona here is made with the task Keyring makes one with: a context, and a `did:webvh` the VTA mints and
holds the keys of (`vta/webvh/dids/create` 1.2). Unlike a real persona it names no `serverId`, so nothing hosts
its log; the VTA reads the persona's document from the log it holds, and the rung reads it from the create answer.

The administrator sends `keys/sign-document` 0.1 with `{ keyId, document }`. `keyId` is the persona's signing key,
which the create answer returns as `signingKeyId` (`<persona DID>#key-0`). `document` is the unsigned delegation
credential of the plan's section 3.4: both contexts, the three types, `issuerScope`, `validFrom`, `validUntil` and
the subject with its `delegation.scope`.

| Question | Result |
|---|---|
| Does it sign? | Yes. The answer carries `signerDid` (the persona), the `proof`, and the `document` with the proof added |
| What proof? | A `DataIntegrityProof`, cryptosuite `eddsa-jcs-2022`, purpose `assertionMethod`, by the persona's `#key-0`. The proof carries the document's own `@context` |
| Is the credential changed? | No. Every member comes back as sent; only `proof` is added |
| Does the proof verify? | Yes, with the key the persona's DID document lists for that method (`proof.mjs`). It fails after one scope is added to the credential, and with another persona's key |
| What else does it sign? | The same credential with `issuer` as an object holding `id`, and with purpose `authentication` |
| What does it refuse? | Another persona as `issuer` (`keys/sign-document:issuerMismatch`). A `did:key` as `issuer` (`keys/sign-document:failedPrecondition`: the key signs only as the DID whose log it authorizes). No `issuer` (`documentInvalid`). A document that has a proof (`proofPresent`). The persona's key-agreement key (`keyTypeUnsupported`). A key nobody holds (`keys:notFound`) |
| Can the agent sign as the persona? | No, with any of four entries: `permissionDenied` each time. Two have the agent's memory capabilities (bound to its memory, and with the persona's context added). Two carry the signing capability in the persona's context (listed alone, and every capability an `application` has); their `keys` scope is `none`, so the persona's key is not among the keys they may use |
| What does `vta/credentials/issue` 0.2 issue? | A credential whose issuer is **the VTA's own DID**, with the one credentials context, types `VerifiableCredential` and the type asked for, and no `issuerScope`. It is not the persona's credential and not the DTG shape |
| Who signs the acceptance? | The agent, with its own key; the rung makes one and it verifies with the agent's key and not with the persona's |

So the delegation credential is signed by the VTA, as the persona, with `keys/sign-document`, and the fallback
(the credential inside a Trust Task envelope the VTA signs) is not needed. One credential each VTA signed is kept
in `fixtures/vta-signed-as-persona-<version>.json`, and `proof.test.mjs` verifies it with no VTA running.

`keys/sign-document` 0.1 is also served at the pinned 0.79.0. The case itself cannot run there, because its agent
entries need `acl/grant` 0.3.

### Step 7.5, the fallback pairing: the entry as Keyring reads it back

One case, `pairing-readback`, for the lab half of step 7.5's fallback: the administrator plays Keyring, the rung
plays the agent. It is not one of step 0.1's items.

Keyring grants a throwaway key an `application` entry for two memories: listed `memory-read` and `memory-write`,
`keys` scope `none`, listed purposes `personalisation` and `taskExecution`, a label, and an `expiresAt` four hours
ahead. The agent signs in with that key, registers as `aiAgent`, and swaps to its own key. Keyring then reads back.

| Question | Result |
|---|---|
| Is the device found by its `deviceId`, under the new key? | Yes. `device/list` names the new key as `consumerDid` |
| Is anything left under the throwaway key? | No entry |
| Does the entry come back as granted? | Yes: `role`, `act` (both memories, in the order sent), `capabilities`, `keys`, `purposes` and `label` are the ones sent, and `expiresAt` is the same string. `acl/show` gives the same entry as `acl/list` |
| Where is the agent's kind? | On the device only: `consumerKind` is `{ kind: "service", serviceKind: "aiAgent" }`. The entry has no kind member |
| How are capabilities spelled? | Kebab-case on the entry (`memory-read`), camelCase on the device (`memoryRead`) |
| What does the entry carry that nobody sent? | `approve` (`{ scope: "none" }`), `createdAt`, `createdBy` and `delegatedBy` |

**Widening.** An entry granted one memory is widened with `acl/update` 0.3, sending `act` with both. The update
is accepted and its answer carries the entry; `act` then names both memories and every other member is unchanged.
The same update sent again is accepted, and the entry after it is the same. On a new session the agent writes
both memories.

**The record holds the entries, not verdicts.** The case records the entry sent, the entry from `acl/list` and
from `acl/show`, and the entry before the widening, in the update's answer, after it and after the second. A
value that differs on every run (a key, a context, a time) is recorded under a name, and the same value always
gets the same name (`record.mjs`), so two recorded entries are equal exactly when the VTA's two answers were. `cases.test.mjs`
asserts each line of the table above on those recorded entries, with no VTA running.

### Brendan's Q7: can an agent read its own entry? (measured 2026-11-27)

One case, `own-entry`: Keyring grants a fresh key an `application` entry for one memory, the agent signs in with it
and asks about itself. It is not one of step 0.1's items. The same on 0.84.0, 0.87.0 and 0.87.2 (Fig):

| The agent asks | Answer |
|---|---|
| `acl/show` 0.3 for its own subject | `permissionDenied` |
| `acl/list` 0.4 with its own subject as the prefix | `permissionDenied` |
| `auth/whoami` 0.1 | answers, with `capabilities`, `roles`, `scopes` and `session` only; the creator's DID is nowhere in it |
| The control: the administrator's `acl/show` 0.3 of the same entry | answers, and the entry's `createdBy` is the administrator |

So an agent entry cannot learn who created its entry, or read the entry at all, through a task it is allowed. The
creator is the entry's `createdBy` member, which `acl/show` and `acl/list` render; both tasks open with
`require_manage` (`vta-service` `operations/acl_v0_3.rs`, `vti-common` `auth/extractor.rs`), which admits only an
administrator or an initiator, the same at 0.84.0, 0.87.0 and 0.87.2. The refusal is that role gate, not the finer filter
after it in both tasks (`is_acl_entry_auditable`: `acl/show` answers an entry the caller may not audit as
`entry: null`, so a read does not disclose it exists): an agent never reaches that filter, and neither layer allows
a caller to read its own entry. On 0.79.0
the case cannot run: `acl/show` 0.3 and `acl/list` 0.4 are not served there.

The case records `createdBy` by name, and `"<not answered>"` when the read was refused, so a refusal and an answer
without the member differ. `cases.test.mjs` asserts each line of the table on the recorded values, the control
with them: a broken probe would also record `permissionDenied` everywhere, and only the administrator's answer
says the VTA refused this caller.

### K23-0: presenting a vault credential (agent connect 7.23, measured 2026-11-29)

Step 0.1(r), (s) and a new (t), as the 7.23 brief defines them: can Keyring's administrator present a credential
from the VTA's vault with `vault/credentials/present/0.1`, with no consent call before it, and is the VTA's consent
record for it listable afterwards? Two scripts, two recordings, and `k23-0.test.mjs` asserts each line of the table
below on the recordings, with no VTA running.

**Era.** VTI-Fig: vta 0.87.2 at `bf35b67872f91ca87d572d95967cb59af6ee2d35`, a debug build
(`cargo build --locked -p vta-service`), binary sha256
`1fa42cb3473c8dba1913156689726137f09b0789f96a661e0bc658d16a6c9a66`. One VTA under `lab/vta.sh`, no mediator, over
its HTTPS binding. Both runs used that one binary file, between 02:53 and 03:28 UTC.

**Declared fixture steps.**

- **The credentials are lab-issued.** Each is a Data Integrity `eddsa-jcs-2022` VC with claims `givenName` and
  `memberOf`, signed by a fresh `did:key` issuer, put in the vault with `vault/credentials/receive/0.1` as `ldp_vc`.
  A real community card, from a real issuer, is not measured here (below).
- **The `did:key` holder is made offline, after an unseal.** `keys/create` and `keys/import` cannot make one in-band.
  They name a key by an identifier held to `[A-Za-z0-9._-]`, at most 64 bytes (`vta-sdk/src/identifier.rs:29`,
  `:61`, applied at `vta-service/src/operations/keys/records.rs:138` and `:414`), and a `did:key` holder is looked up
  as `<did>#<multibase>`. So the lab VTA was unsealed with its administrator's key (`lab/unseal.mjs`), the key was
  minted with `vta create-did-key`, the daemon was restarted on the same data, and the VTA was re-sealed afterwards.
  The offline CLI's refusal afterwards confirmed the seal.

| Case | Result | Recording |
|---|---|---|
| (s), the entry | Keyring's administrator entry, as `grantAdmin` writes it at acl 0.3, is `capabilities { scope: 'ceiling' }`, with no explicit list. Its `auth/whoami` holds 27 capabilities, `credential-present` among them | `s_capability` |
| (t) | A credential whose subject is a persona the VTA holds (`vta/webvh/dids/create/1.2`) is refused `malformedRequest`, "consent dataSubject not a did:key". Nothing is disclosed. This is **VTI-45**, reported upstream as verifiable-trust-infrastructure#2896 | `r_present` |
| (t), positive control | The same administrator, claims and kind of credential, with a `did:key` subject the VTA holds in a context: **ok**, `disclosed` `givenName` and `memberOf`, a presentation of 1,514 bytes | `k23-0-didkey`: `present` |
| (t), one claim | Naming one claim of a Data Integrity credential: `wouldOverDisclose`, `undisclosed` `memberOf` | `fact4_oneClaim` |
| (t), a claim not carried | Naming `id` with both claims: `claimNotHeld`, `claims` `id` | `r_withIdNamed` |
| (r) | `consent/list` 1.1 lists 0 grants before and 0 after, and never names the credential: on the refused persona present, and on the `did:key` present that succeeded. **Made, not listable** (below) | `r_consentListed`; `k23-0-didkey`: `consentList` |
| Control | An `application` entry acting in the persona's context is refused `permissionDenied`, "does not carry the CredentialPresent capability", under `listed` and under `ceiling` capabilities | `CONTROL_application_listed`, `CONTROL_application_ceiling` |

**(r): made, not listable.** The record is made, and the source shows why it cannot be listed. Read at
`bf35b6787` with `git show`:

- `present_named` makes the consent record before the presentation exists (`vta-service/src/operations/credential_exchange.rs:1673-1686`).
- `consent::create` verifies the record's proof and then stores it under `consent:<id>` (`vta-vault/src/consent.rs:435`, `:437`).
- The presentation is built only from that stored record. `gate_present` reads it back by id and refuses `notFound` without it (`vta-vault/src/present.rs:204`), so a present that succeeded made one.
- The vault's own `list` is "the holder's local audit surface", and "there is no wire endpoint that returns it" (`vta-vault/src/consent.rs:38`, `:488`).
- `consent/list` 1.1 lists a bridge's grants, not these records.

So the `did:key` run's `0 → 0` is the expected answer, not a broken probe. For a persona, the proof check at `:435` fails before `:437`, so no record is stored.

**Commands.** The sequence as run, from this directory, with local paths replaced by placeholders:

```sh
B=<path to that vta binary>; D=<the lab VTA's directory>
lab/vta.sh up "$B" "$(git -C <the VTI checkout> rev-parse bf35b6787)"

# (s), (t) on a persona, (r) on it, one claim, the application control
node k23-0.mjs > fixtures/k23-0-0.87.2.json

# the did:key positive control (fixture steps: unseal, a context, the offline mint, restart, run, re-seal)
ADMIN=$(lab/vta.sh status | node -pe 'JSON.parse(require("fs").readFileSync(0)).adminDid')
CTX=keyring-holder-k23
# the context first, over the API as the administrator (vta/contexts/create/1.0 { id: CTX, name: "Holder" }):
# create-did-key needs a terminal to create one itself
kill "$(cat "$D/vta.pid")"                                        # the daemon stopped
node lab/unseal.mjs "$B" "$D" "$D/admin-seed.hex" "$ADMIN"
(cd "$D" && VTA_ALLOW_PRIVATE_ENDPOINTS=1 RUST_MIN_STACK=33554432 \
  "$B" create-did-key --config config.toml --context "$CTX" --label k23-holder < /dev/null)  # prints the did:key
(cd "$D" && VTA_ALLOW_PRIVATE_ENDPOINTS=1 RUST_MIN_STACK=33554432 \
  nohup "$B" --config config.toml >> vta.log 2>&1 < /dev/null & echo $! > "$D/vta.pid")       # same data
node k23-0-didkey.mjs <that did:key> "$CTX" > fixtures/k23-0-didkey-0.87.2.json
kill "$(cat "$D/vta.pid")"
(cd "$D" && RUST_MIN_STACK=33554432 "$B" bootstrap-admin --config config.toml --did "$ADMIN" < /dev/null)  # re-seal
lab/vta.sh down
```

`lab/vta.sh up` runs setup each time, deleting the lab VTA's data, so a minted `did:key` does not outlive the lab
VTA that holds it.

**What the runs printed**, trimmed. The two recordings are the full output.

```text
# k23-0.mjs, r_present
malformed request: validation error: consent dataSubject not a did:key: unsupported or malformed key:
did:webvh:QmTnF7…:localhost%3A8161:personas:keyring-persona-2qmwcv74ec is not a did:key

# lab/unseal.mjs
  VTA unsealed successfully.
  Authenticated as: did:key:z6MknwBv… (keyring-admin)
  WARNING: Offline CLI commands are now re-enabled.

# k23-0-didkey.mjs
"present": { "code": "ok", "disclosed": ["givenName", "memberOf"], "presentationBytes": 1514 }
"consentList": { "grantsBefore": 0, "grantsAfter": 0, "mentionsTheCredential": false }

# bootstrap-admin, then the offline CLI
  The VTA is now sealed. Offline CLI commands that modify state are disabled.
Error: configuration error: VTA is sealed (by did:key:z6MknwBv… on 2026-11-28 21:27:27 -06:00). …
```

**About the recordings.** They are raw output, not passed through `record.mjs`, so the throwaway DIDs and ids in
them differ on every run. `k23-0-didkey.mjs` records the short commit only; the era above is the binary it ran on.
`k23-0.mjs` was run again from this directory at 21:06 UTC the same day, on the same binary. Every member of its
output matched the recording once the throwaway DIDs and ids were set aside. `k23-0-didkey.mjs` was not run again,
because that would mean unsealing the lab VTA again.

**Not measured.**

- (s)'s SD-JWT-VC present. `vault/credentials/receive` stages only `ldp_vc` or `mso_mdoc`, so an SD-JWT-VC reaches the
  vault only through credential exchange from an issuer.
- (t) on a real community card, filed by Keyring's `vtiCardVault.ts`, and on a card with a two-key proof set. Both
  wait on the VTI-45 fix and the lab community.
- A revoked or expired credential's `notPresentable`.

## Item 0.3: the notification checks

Item 0.3 asks how a Claude Code session is told a message arrived. It needs no mediator or VTA, so its probes live in
[`notify/`](./notify/README.md): a trivial channel, a throwaway plugin with the tool-gating hook and the hold-back,
the Monitor fallback and an `asyncRewake` hook, all measured on Claude Code 2.1.332 on 2026-11-26. In short: a
channel wakes an idle session but does not register in a background session; the Monitor fallback works in both;
the hook denies every tool but `reply` in auto mode with the tools pre-allowed.

## Not measured yet

- **For (f): a hosted persona, a status entry, and a verifier outside the rung.** The lab persona's log is hosted
  nowhere, so nobody resolves its DID over the network; the proof is checked with the document the VTA returned.
  How a status entry for the credential would be hosted is not measured (the plan omits one in P0). The check is
  the rung's own `eddsa-jcs-2022` code, not a second implementation.
- **The DIDComm and TSP path to the VTA**, for every VTA case: the lab VTA has no mediator, and the cases run over
  its HTTPS binding.
- **For step 7.5:** the same sequence with Keyring's own client in place of the rung's administrator, and the
  `auth/oob` `deviceEnrol` path, which no lab VTA serves.
- The parts that decide later tiers: (g), (i), (k), (m), (n), the room parts of (p) and (e). (r) and (s) are in
  "K23-0" above, except (s)'s SD-JWT-VC present and (t) on a real community card.

Pinned against: `affinidi-messaging-mediator` `f6ed8159a` (v0.53.0); VTI `f7b78e29d` (the link producer, and vta 0.79.0), `97fda9813` (vta 0.84.0) and `4e5861d95` (vta 0.87.0);
`@openvtc/vti-didcomm-js` 0.16.1, `@noble/curves` 2.x.
