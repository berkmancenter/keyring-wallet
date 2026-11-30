# p0-exit: the P0 lab run, at protocol level

The two-party lab run of [`agent-connect-plan.md`](../../../docs/plans/agent-connect-plan.md) step 7.12, with the lab
rows of step 7.28. It runs against a ref-25 lab that is already up and prints PASS or FAIL for each row, with the
evidence. It starts and stops nothing.

**Who plays whom.** The owner is the lab VTA's administrator key, playing Keyring. The agent is a fresh `did:key`. So
a PASS here proves what the VTA and the mediator do. **It does not prove the phone's code path**: no pairing number
is typed and no biometric is asked, because no phone is in this run. Nothing in the product is switched off to make
that so; the run does not touch the app. The phone rows come from the phone walk (`e2e/lab-agent-connect`) and the
attended run on a physical phone (plan §8.4).

## Before you run

1. The lab VTA and the lab mediator are up, both from one lab directory (`LAB_DIR` for `lab/vta.sh` and
   `lab/mediator.sh`; see the rung's [README](../README.md)). For the exit, the mediator is in the `mailbox`
   configuration:

   ```sh
   LAB_DIR=<lab dir> lab/vta.sh up <vta binary> "$(git -C <its checkout> rev-parse HEAD)"
   LAB_DIR=<lab dir> lab/mediator.sh up mailbox
   ```

2. `npm install` in `tsp-reference/ref-25-agent-pairing`.
3. In a git worktree, `MEDIATOR_SRC` is set as it was when the mediator was started: `lab/mediator.sh status` needs it.
4. If the lab runs on other ports, `LAB_VTA_PORT`, `LAB_MEDIATOR_PORT` and `LAB_REDIS_PORT` are set as they were then.
5. `MEDIATOR_DID` and `MEDIATOR_MODE` are not set. The rung's own `run.mjs` takes them in place of the lab's status,
   so this run refuses them.

The mediator must have been started by this version of `lab/mediator.sh`: `up` writes the mediator's DID to
`<lab dir>/mediator/did`, and the run holds whatever answers on the port to it. A mediator started earlier has no such
record, and the two mediator rows are then NOT RUN.

## Run

From `tsp-reference/ref-25-agent-pairing`:

```sh
LAB_STACK_DIR=<lab dir> node p0-exit/run.mjs --dry-run     # the checks and each row's plan; contacts nothing, writes nothing
LAB_STACK_DIR=<lab dir> node p0-exit/run.mjs               # every row, then it removes what it made
```

| Option | What it does |
|---|---|
| `--dry-run` | Runs the lab checks and prints each row's plan. Contacts nothing and writes nothing |
| `--only connect,revoke` | Runs the rows named. The result is then INCOMPLETE, even when they all pass |
| `--keep` | Leaves what the run made on the lab; `cleanup.json` lists it |
| `--cleanup <cleanup.json>` | Removes what that run made. Refuses a file this tool did not write, and one written for another VTA |
| `--expiry-seconds <n>` | How long the short-lived agent of the `expiry` row lives (default 30, from 5 to 600) |
| `--out <dir>` | Where the three files go (default `<lab dir>/p0-exit/<run id>/`). Refused inside the live stack's directory |

A flag that takes a value and is given none is a misuse (exit 2), never read as absent.

A full run takes about a minute: the `expiry` row waits its agent out, and the mediator row runs the rung's 21
mediator cases.

## The rows

| Row | What it shows | Plan |
|---|---|---|
| `connect` | The owner grants a throwaway key a 4-hour entry for one memory. The agent signs in, registers as an AI agent and moves to its own key. The owner reads the entry back by `deviceId`: the device names the agent's key, the entry is the one granted, and nothing is left under the throwaway key | §7.12; step 7.5 |
| `grant-4h` | The entry carries the expiry sent, 4 hours after the grant by the VTA's own stamp | §7.28 |
| `memory-inside` | The agent writes its memory, and reads it naming a purpose its entry lists. A read naming no purpose, or one not on the entry, is refused | §7.12 |
| `memory-outside` | A memory outside the bound set is refused `contextForbidden` on put, get and list | §7.12; §3.15 |
| `chat` | Owner to agent through the lab mediator, and the agent's reply on the same thread. Both authenticate first and each switches its own forwarding on | §7.12 |
| `mediator-refusals` | The rung's own mediator cases (`run.mjs`) against their recording, and the five refusals the exit names. **Counted on the `mailbox` configuration only**; on another it is NOT COUNTED, and the evidence says which configuration it found | §7.12; step 0.1(q) |
| `extend` | `acl/update` moves the expiry to a new 4 hours and changes nothing else | §7.28 |
| `keep-connected` | `acl/update` with `expiresAt: null` removes the expiry, and the agent still reaches its memory. If it is not removed, the row fails and names the plan's fallback | §7.28 |
| `revoke` | After a second key swap: revoking the stale key is refused, revoking the key the device names removes the entry and the device, and the agent's next memory reads, a new sign-in and a new enrolment are refused | §7.12; §3.9; the Overview's P0 row |
| `revoke-open-session` | **Recorded, not judged.** The answers to whoami, a write, a delete and a listing on the session the agent opened before the revoke. The plan lists that session's writes as under measurement, so this row never counts toward the exit | the Overview's P0 row |
| `expiry` | A short-lived agent, past its expiry, is refused at its next memory call: a read and a write, on the session it opened before | §7.28 |
| `expiry-sign-in` | **Recorded, not judged.** A new sign-in by that agent after its expiry. Step 7.28's words are about the memory call, so this row never counts toward the exit | §7.28 |

**What counts as refused.** A refusal is a Trust Task error with a code, on a 4xx status. A 5xx, an error with no
code, a failed task and no answer at all are errors, and a row that needs a refusal does not pass on one. The evidence
tells them apart: a refusal is written as its code, an error as `error: http 500`, and silence as `no answer`. Where
the rung recorded the code, the row names it (`contextForbidden`, `purposeNotGranted`, `subjectNotPresent`). Each
refusal is of a request that was accepted a moment earlier in the same row. A list that does not answer fails the row;
it is never read as an empty list.

## Reading the result

Each row prints its status, its evidence as JSON and, where there is one, a reason.

| Status | Meaning |
|---|---|
| PASS | Every check of the row held |
| FAIL | One did not. The evidence shows which |
| NOT RUN | The row needs something that is not there: a connected agent, or a mediator. Also a recorded row that could not finish |
| NOT COUNTED | It ran, on a lab that does not count for the exit (the mediator's configuration) |
| MEASURED | Recorded and never judged |

The run's one word is **PASS** only when every judged row passed and every row ran. With a failed row it is
**FAIL**. Otherwise it is **INCOMPLETE**, which is not a P0 exit.

| Exit status | Meaning |
|---|---|
| 0 | PASS |
| 1 | FAIL |
| 3 | INCOMPLETE |
| 2 | Refused, or misused: nothing was contacted |
| 4 | No row failed, and the cleanup left something on the lab or could not run |

Three files are written under `<lab dir>/p0-exit/<run id>/`:

- `result.json`: the lab (versions, commits, binary digests, the mediator's configuration), every row with its
  evidence, the counts, and what the run does not cover.
- `rows.md`: the same rows as a table for the run companion, under the statement of who played whom.
- `cleanup.json`: what the run made on the lab, written before each thing is made, so a run that stops halfway
  leaves a list. `--cleanup` takes it.

`result.json` and `rows.md` are written before the cleanup starts, so a cleanup that goes wrong does not cost the run
its result.

## Local lab only

`guard.mjs` holds the checks, and nothing is contacted before they pass.

- `LAB_STACK_DIR` is required and has no default. It is the ref-25 lab's directory, the one `lab/vta.sh` calls
  `LAB_DIR`.
- It is refused when it is the live shared stack's directory (`~/vti-stack`), a link to it, or a folder that holds it.
  Inside the live directory one folder is a lab, ref-25's own `agent-connect-lab`; any other folder there is refused,
  a folder inside the lab included.
- Folders are compared as files (device and inode), so another spelling of the live directory on a volume that
  ignores letter case is still the live directory. It is looked for under `HOME` and under the account's own home
  folder, so a changed `HOME` hides nothing.
- `LAB_ALLOW_LIVE_DOMAINS` is refused, whatever it is set to.
- `MEDIATOR_DID` and `MEDIATOR_MODE` are refused, and no lab script or child process is started with them.
- Every address a call would reach (the VTA's, and the mediator's three endpoints) must be on loopback. A lab on its
  own tunnel lists each exact host name in `LAB_TUNNEL_HOSTS`, comma-separated. A bare address that is not loopback
  is refused even when listed.
- `keyring-vti-*`, `keyring-signin-*`, `ic3.dev` and `firstperson.dev` are refused whatever is listed: as a call
  address and as the host of the VTA's DID, with or without a trailing dot, and with the prefix on any label.
- The VTA's status must name a DID, and the administrator's seed must be inside the lab directory.
- The mediator that answers on the port must be the one this lab started: its DID is compared with the one
  `lab/mediator.sh up` wrote in the lab directory.

## What it makes, and what it leaves

On the lab VTA: two memories, two agent entries (one of them moved twice by a key swap) and one device. The run
removes them at the end unless `--keep` is given, then looks again: anything still there, a device included, is listed
under `left`, and the exit status is 4. A list that does not answer stops the cleanup with an error; it is never read
as "nothing there". On the lab mediator: two accounts for the chat row, and what the
rung's own cases make. Those stay until the mediator is stopped; its Redis saves nothing. The mediator row also
writes the rung's usual `out/report-<configuration>.json`.

## What it does not cover

- The pairing number and the biometric approval. The phone walk and the attended run cover them.
- The plugin's own pairing, and its refusal of a VTA it is not pinned to.
- The delegation credential: the rung's recorded case `f-sign-document` (`vta-run.mjs`).
- The HCP demo of step 7.27.
- The Farm pass, which is recorded when its operators allow and is never a P0 exit condition.

## With the phone walk

The phone walk (`e2e/lab-agent-connect`) starts the lab from pinned binaries, boots its own emulator, pairs through
the real app and walks the screens. This run reads the same lab's status files and proves the protocol rows with no
phone. The two share a lab directory and no code, and either can run without the other. A P0 exit needs both: this
run's PASS, and the walk's rows.

## Tests

`npm test` in the rung runs `p0-exit.test.mjs` with the rest, offline:

- the guard's refusals, one by one;
- what a refusal is, case by case;
- the rows against an in-memory lab (`fake-lab.mjs`): a lab that does all the plan asks passes every judged row, and
  each way a lab could misbehave fails the row meant to catch it and no other. The in-memory lab is a model for the
  tests and says nothing about any real VTA;
- the cleanup: what it removes, what it reports as left, and a list that does not answer;
- the command line with no lab: its refusals, and a dry run under a preload that throws on any request, socket or
  child process.
