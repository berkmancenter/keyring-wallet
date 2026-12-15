# p1-exit: the P1 lab run, protocol half

The protocol half of [`agent-connect-plan.md`](../../../docs/plans/agent-connect-plan.md) step 7.17: a room with the
owner, the agent and a second member. It runs against a ref-25 lab that is already up and one `open` room, prints PASS
or FAIL for each row with its evidence, and writes the files the run companion cites. It starts and stops nothing.

It is built like the P0 run ([`../p0-exit/`](../p0-exit/README.md)) and imports, not copies, its guard
(`guard.mjs`, with `P1_LAB_DIR` in place of `P0_LAB_DIR`), its rules for what a refusal is (`rows.mjs`), its lab
reader, command line reader and cleanup (`run.mjs`), and its in-memory lab (`fake-lab.mjs`, which this folder's own
`fake-lab.mjs` extends with a room). Everything that README says about those holds here.

**Status: built and tested offline only.** No row has been run against a lab. The live run is a later milestone; the
shapes of the room requests (below) are checked against a real VTA and host for the first time then.

**Who plays whom.** The owner is the lab VTA's administrator key, acting as the room owner's persona through
`rooms/keys/act` (Keyring's part). The second member is a key the room file names, acting as its own persona. The agent
is a fresh `did:key`, and the run writes what the plugin would write: the owner gate and the fixed reply are the run's
decisions here, not the plugin's. So a PASS proves what the VTA and the room's host do and carry. **It does not prove
the phone's or the plugin's code path**: those come from the phone walk (`e2e/lab-agent-connect`), the attended runs on
iOS and Android, and the plugin's own tests.

## Before you run

1. The lab VTA is up, as for the P0 run (`LAB_DIR=<lab dir> lab/vta.sh up …`), and `npm install` was run in the rung.
   The lab mediator is not used.
2. The lab has one **`open`** room, hosted where the run can reach it (loopback, or a tunnel host listed in
   `LAB_TUNNEL_HOSTS`), whose owner's persona the lab VTA's administrator acts as, and a second member: a key with an
   entry on the lab VTA that acts as its own persona, holding a room membership. Setting that up is the lab's job, not
   this run's.
3. A room file, `<lab dir>/p1-room.json` (or `--room <file>`):

   ```json
   {
     "roomId": "did:webvh:…",
     "hostDid": "did:webvh:…",
     "hostUrl": "http://127.0.0.1:<port>",
     "tier": "open",
     "personaContext": "<the owner persona's context id on the lab VTA>",
     "ownerPersonaDid": "did:…",
     "ownerPersonaKeyId": "<the VTA's keyId for that persona's key (keys/create's key.keyId, e.g. m/26'/2'/2'/0')>",
     "memberPersonaDid": "did:…",
     "memberSeedFile": "<lab dir>/<the second member's seed, hex>"
   }
   ```

   It is checked before anything is contacted: the room must be `open` (Keyring adds an agent to no other, §3.6), the
   host's address must be callable under the P0 guard's rules, the owner's and the member's personas must differ, no
   DID in it may be at a denied host, and the member's seed must be inside the lab directory.

## Run

From `tsp-reference/ref-25-agent-pairing`:

```sh
P1_LAB_DIR=<lab dir> node p1-exit/run.mjs --dry-run   # the checks and each row's plan; contacts nothing, writes nothing
P1_LAB_DIR=<lab dir> node p1-exit/run.mjs             # every row but the tail: INCOMPLETE at best
P1_LAB_DIR=<lab dir> node p1-exit/run.mjs --tail      # every row, the 4-hour tail included: 4 hours or more
```

| Option | What it does |
|---|---|
| `--dry-run` | Checks the lab directory, the room file, `--out` and the `--cleanup` file, and prints each row's plan. Contacts nothing and writes nothing |
| `--tail` | Runs the tail row: probes the leaves minted before Revoke until past their expiry. Without it the row is NOT RUN and the run is INCOMPLETE |
| `--tail-interval-minutes <n>` | How often the tail probes (default 10, from 1 to 60) |
| `--room <file>` | The room file (default `<lab dir>/p1-room.json`) |
| `--only add,read` | Runs the rows named. The result is then INCOMPLETE |
| `--keep` | Leaves what the run made on the lab VTA; `cleanup.json` lists it |
| `--cleanup <cleanup.json>` | Removes what that run made. Refuses a file another tool wrote (a P0 run's included), one for another lab or VTA, and one naming the administrator or the second member |
| `--out <dir>` | Where the three files go (default `<lab dir>/p1-exit/<run id>/`) |

Misuse is refused with exit 2, as in the P0 run: a valued flag with no value, a stray word, an unknown row.

## The rows

| Row | What it shows | Plan |
|---|---|---|
| `connect` | The owner grants the agent a 4-hour entry for one memory; the agent signs in, registers as an AI agent and writes its memory | §7.17, as §7.12 |
| `add` | One `acl/update` adds `room-present`, the persona's context and its signing key (keys listed as exactly the room file's `ownerPersonaKeyId`, as Keyring's add lists the persona's key) to the entry, never `room-open`, and changes nothing else; the agent then signs in again, since a VTA session keeps the contexts it was issued with; the agent is refused `rooms/keys/act` (`permissionDenied`, or `issuerNotPrincipal` as VTA 0.100 answers it) | §3.6 step 2; the Overview's P1 row |
| `read` | The agent mints a `read` leaf (`rooms/keys/present`) of at most 4 hours, lists the room at its host and gets the owner's record; the host names the owner's persona as its author | §3.6 (D53) |
| `write` | The agent writes with a `write` leaf; the owner reads it back with the agent as its author; a put with the read leaf is refused | §3.6 (D52) |
| `mention-owner` | The owner writes `@<handle>`; the agent finds it, its author is the owner's persona (the owner gate's input, D54), and its reply is recorded `inReplyTo` the mention, by the agent | §3.6 Mentions |
| `mention-member` | The member writes `@<handle>`; its author is the member, not the owner, and the fixed reply (the English of `vectors/others-reply.json`) is recorded `inReplyTo` it, by the agent, with no handle and no `mentions` | §3.13 |
| `member-list` | The room's member list (`vtc/rooms/community/members/list`) holds the owner's and the member's personas and never the agent, and the room's records name the agent as an author (what Keyring's Agents section reads) | §3.6 The member list |
| `revoke` | Two fresh leaves are minted, then Revoke by `deviceId`: the entry and the device go, and the agent's next `present`, memory read and sign-in are refused (the first two may be an http 401: VTA 0.100 ends the revoked agent's session) | §3.9 step 1 |
| `tail` | Only with `--tail`. The leaves minted before Revoke are probed at the host (a list with the read leaf, a put with the write leaf) every interval until past their expiry and two minutes' grace. Judged: a leaf that states no expiry, or one of more than 4 hours, fails; past the expiry the host refuses both. A leaf the host stops serving earlier passes, and the evidence says so (`refusedBeforeItsExpiry`). Every probe is in `result.json` | §3.9; the Overview's P1 row on a minted leaf |
| `hcp-*` (5 rows) | The HCP rows of §7.17: **NOT RUN, pending VTI V1** (A7, H0 with A10, H1), never faked | §7.17 HCP rows; §7.29 |

What a refusal is, and what each row accepts, is the P0 run's: a Trust Task error document with a code, on a 4xx; a
rate limit, a timeout, a 401, 404 or 408, a 5xx and no answer are not refusals. Where the rung recorded a code the row
names it (`permissionDenied` or `issuerNotPrincipal` for `act`, `purposeNotGranted` or `permissionDenied` for the memory read after Revoke);
after a Revoke an http 401 on the present and the memory read is accepted too, as the session the revoke ended, and only there: the row also needs the entry and the device gone and the sign-in refused, so a session that still works fails it;
where it recorded none (a `present` after Revoke, a host's refusal of a leaf) the row takes a refusal of access. A list
that does not answer fails the row; it is never read as an empty list.

## Reading the result

| Status | Meaning |
|---|---|
| PASS | Every check of the row held |
| FAIL | One did not. The evidence shows which; a refusal is its code with its message beside it |
| NOT RUN | The row needs something that is not there: an earlier row's agent or leaves, `--tail`, or VTI V1 for an HCP row |

The run's word is **PASS** only when every P1 row passed and every one ran; with a failed row it is **FAIL**;
otherwise **INCOMPLETE**. The HCP rows have a word of their own (`hcpExit`: NOT RUN until they run) and never change
the run's (§7.17 fallback: with the flags off, P1's exit stands on its own rows). Exit status as the P0 run's: 0 PASS,
1 FAIL, 3 INCOMPLETE, 2 refused or misused, 4 no row failed and the cleanup left something.

Three files are written under `<lab dir>/p1-exit/<run id>/`: `result.json` (the lab, the room, every row with its
evidence and the counts), `rows.md` (the table for the run companion, under who played whom; the tail's probes are
summarised there) and `cleanup.json` (what the run made, written before each thing is made).

## What it makes, and what it leaves

On the lab VTA: one memory, one agent entry and its device, removed at the end unless `--keep`. In the room: the
records the rows write (two by the owner, one by the member, the agent's notes and replies, and one per tail probe
while its write leaf worked). An open room keeps what was written, so they stay, under keys that start with
`p1-exit/<run id>/`.

## The room requests

From VTI's `docs/02-vta/data-rooms.md` §7 and §9, and first checked against a real VTA and host by the live run:

- the agent: `rooms/keys/present/0.2` `{ roomId, action }` at the lab VTA, then `rooms/records/list/0.6`, `get/0.3`
  and `put/0.5` (`{ roomId, presentation, key, cleartext: { body, inReplyTo? } }`) to the host, signed as the agent
  with the host as recipient;
- the owner and the member: `rooms/keys/act/0.12` `{ document: { id, type, recipient: <host DID>, issuer: <persona>,
  issuedAt, payload } }` at the lab VTA (unsigned, no `presentation`: the VTA adds both), whose answer's `document` is
  sent to the host unchanged;
- the member list: `vtc/rooms/community/members/list/0.2` `{ roomId }`, signed by the lab VTA's administrator as
  itself (it is the lab's VTC administrator too), never through `act`; a member counts when its `state` is `admitted`.
  So the room is community-owned, and the owner's persona and the member's are both added to it and admitted.

## What it does not cover

- The phone: adding from the "+", the identity sheet, the Agents section as drawn, the §6 screens marked P1 and the
  "never 'instant'" copy.
- The plugin's decisions: the owner gate, the fixed reply's limit of once per author per room per hour, handle
  matching, and "Answers other people" on.
- Keyring's refusal of an `attributed` or `private` room (`tierNotSupported`), which is Keyring's jest.
- The HCP rows, until VTI V1 is served.
- The Farm pass of the delivery cases in rooms, recorded when its operators allow.

## Tests

`npm test` in the rung runs `p1-exit.test.mjs` with the rest, offline. Every folder a test makes is removed when it
ends.

- the rows against the in-memory lab: a lab that does all the plan asks passes every P1 row, and each of 34 ways a lab
  could misbehave fails exactly the rows meant to catch it and no other; the tail with and without `--tail`, at its
  interval, and with a leaf that stops early;
- the summary: the HCP rows never change the run's word;
- the handle's form and the fixed reply against the shared vector;
- `P1_LAB_DIR` (and `P0_LAB_DIR` not read for it) and the room file's refusals;
- the run itself (`main`) with its client, status scripts, host, clock and exit injected: the files, the exit statuses
  (0, 1, 3, 4), the environment each status script gets, a dry run that loads no client and writes nothing, misuse,
  and `--cleanup`;
- the command line with no lab, and a dry run under a preload that throws on any connection or child process.
