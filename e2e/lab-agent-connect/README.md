# The agent connect lab leg

An on-demand run of agent connect on the lab (plan [§7.12, §7.17 and §8.2](../../docs/plans/agent-connect-plan.md)):
ref-25's lab VTA and mediator, started from pinned prebuilt binaries, and the lab's own Android emulator, with the
leg's steps run on them. One command, one lock, no Farm, unless its target names a Farm runner (below, "The target").

```sh
DRY=1 node e2e/lab-agent-connect/run.mjs     # print every step, with its commands and environment; run none
node e2e/lab-agent-connect/run.mjs           # the whole leg; the lab is stopped at the end
LAB_KEEP=1 node e2e/lab-agent-connect/run.mjs  # ... and left up afterwards: this holds up the nightly gate until `down`
node e2e/lab-agent-connect/run.mjs down      # stop what a LAB_KEEP=1 run left up
node --test e2e/lab-agent-connect/lib/*.test.mjs   # the pure parts' tests (no lab, no device)
```

It lives in `e2e/` only. It changes nothing in `app/` or `packages/`, and it needs nothing from them but an installed
Test build on the emulator.

## What it does, in order

| Phase | Step | What |
|---|---|---|
| check | `config` | `lab.config.json` is complete: full commits, sha256 pins, ports, the emulator |
| check | `guards` | the emulator is the lab's own (below), the public URLs are https and not the Farm, and no step names the Farm |
| check | `tools` | `node`, `python3`, `redis-server`, `redis-cli`, `curl`, `git`, `adb`, `npm` and the Android emulator are there (the SDK's `platform-tools` is put first on PATH for every step, so `adb` is the SDK's) |
| check | `pin-vta` | the VTA binary's sha256 is the pin's |
| check | `pin-mediator` | the mediator checkout is at the pinned commit, both binaries are built, and the mediator's sha256 is the pin's |
| check | `avd` | the lab's AVD exists |
| check | `lock` | the machine's busy file is claimed, where one is configured; else the e2e gate's run lock is taken (below) |
| up | `ref25-packages` | `npm ci` in `tsp-reference/ref-25-agent-pairing`, once: its lab scripts load its packages |
| up | `mediator-up` | `lab/mediator.sh up open`, in the lab's own directory and ports; its status is held to the pins |
| up | `vta-up` | `lab/vta.sh up <pinned binary> <pinned commit>`, advertising that mediator; its status is held to the pins |
| up | `emulator-up` | `scripts/emu.sh start <the lab's AVD> --port 5590`, with the lab's own emu.sh state directory |
| up | `emulator-ready` | the keyguard unlocked with the AVD's PIN, the screen kept on, the lab's ports reversed to the emulator |
| leg | `phone-inputs` | a Test build to install (`LAB_APK`) and both https hosts (below) |
| leg | `e2e-packages` | `npm ci` in `e2e/`, once |
| leg | `plugin-checkout`, `plugin-build` | the plugin from Keyring's fork at the pinned commit, cloned when absent and built with `cargo build --locked`; a checkout at another commit or with local changes is refused, never moved or cleaned |
| leg | `link-phone` | install, onboard and link the phone to the lab VTA by its address; the lab owner's grant for its key |
| leg | `pair` | "Connect an agent" in the app and the plugin's `pair` in a terminal, with the phone's administrator DID declared as the agent's granter (below) |
| leg | `chat` | the chat row: the plugin's `serve` takes Keyring's introduction. **Skipped as a known gap** until `LAB_CHAT=1` and Keyring's introduction sender (#1298) (below) |
| leg | `p1-stack`, `p1-rooms-plan`, `p1-rooms` | the P1 hook: **skipped** until `LAB_COMMUNITY` names the local lab community (below) |
| leg | `walk` | `run-agent-connect-walk.js` with `WALK_LAB=1`: every walk state that needs no community (below) |
| leg | `companion` | the dated run companion in the run directory (`LAB_COMPANION_DIR` to write it beside the plan), written from the walk's rows (below) |
| down | `emulator-down`, `vta-down`, `mediator-down` | always, in reverse, even after a failure or a stop (only `LAB_KEEP=1` on a run that was not stopped skips them) |

A run writes `run.json` (the target, on a farm target what the run left on the runner, every step's outcome: `ok`, `skipped: <why>` or `failed: <why>`) and `lab.log`
(every command and its output) to `<LAB_HOME>/runs/<UTC time>/`. It exits 0 only when no step failed.

This is the local target's order. A farm target changes it as "The target" says.

## The target

Where the walk runs is **one setting in [`lab.config.json`](./lab.config.json), `target`**:

- `"target": "local"`, the default (an absent `target` is the same): Keyring's local lab, everything above, unchanged.
- `"target": { "farm": "<runner>" }`: a named Farm runner, described in the same file under `farm.runners` (a runner
  name is lowercase letters, digits and hyphens, such as a runner's slug).

```json
"target": { "farm": "<runner>" },
"farm": {
  "vtaFloor": "0.84.0",
  "runners": {
    "<runner>": {
      "vtaUrl": "https://<the runner's VTA host>",
      "vtaDid": "did:webvh:<the runner's VTA DID>",
      "communityDid": "did:webvh:<community C's VTC DID>",
      "communityUrl": "https://<community C's VTC host>",
      "writesApproved": "<who approved the writes on the runner, and when: YYYY-MM-DD>"
    }
  }
}
```

**There is no default runner.** A farm target that names no runner, or names one `farm.runners` does not describe,
refuses to start (the `config` check, before anything runs, DRY=1 included). The committed file has no runner in it:
Farm runner identities stay out of the repo (`e2e/gate/README.md`, "What stays out of the repo"), so the entry is
added in the checkout that runs it and not committed.

**A runner entry is held to the Farm's runners**, at the same check. It is refused when:

- the runner is a person's own agent (`alice`, `alberto3`, `alberto-push-vta-2`, `farm`: the same refused set as
  `e2e/lib/aclCleanup.js` and the gate's `CI_REFUSED_SLUGS`), by its name, or by a host label (any dot-separated part,
  in any case) in its `vtaUrl`, `vtaDid`, `communityUrl` or `communityDid`;
- `vtaDid` does not name `vtaUrl`'s host, or `communityDid` does not name `communityUrl`'s host (a `did:web` or
  `did:webvh` on that host; any other DID names no host);
- any host in those four fields is not a Farm host (`farm.hosts`), or is the live shared stack's
  (`keyring-vti-*.ngrok.app`).

**A farm run needs the approval of Keyring's plan owner first, for each run.** It writes on the runner: the grant for
the phone's link key (made by the runner's operator) and the agent's entry the phone makes at Approve. Two things say
so, and a run refuses without either:

- the record, in the file: the runner's `writesApproved` names who approved those writes and the date (YYYY-MM-DD);
- the yes for this run: `LAB_FARM_RUN=<runner>`, set on the command line of the one run the plan owner said yes to,
  and equal to the target's runner. It never picks the target (that is the file's alone); it can only let a run that
  the file already targets go ahead. Without it, or naming another runner, the `config` check refuses before anything
  runs. `DRY=1` needs no yes: it prints that a run would refuse without it. `run.mjs down` needs none either.

```sh
LAB_FARM_RUN=<runner> node e2e/lab-agent-connect/run.mjs
```

**What a farm run leaves on the runner.** The run removes nothing there: the runner's administration is its
operator's, and the run never runs a Farm tool. After the run the runner still holds the grant for the phone's link
key, the phone's link, and the agent's entry made at Approve. **The runner's operator removes them**, under the same
approval, once the run's results are recorded. `run.json` names them under `target.runnerWrites`: `phoneLinkKey` (the
phone's temporary key, from `grant/temp-did.txt`) and `agentDid` (the paired agent, from `pair-result.json`), each null
when the run stopped before making it. Get the first real farm run's removal agreed with the operator before it.

On a farm target the run:

1. **starts no local VTA or mediator**: no `pin-vta`, `pin-mediator`, `ref25-packages`, `mediator-up`, `vta-up` or their
   down steps, and no ports reversed to the emulator; `python3` and Redis are not needed;
2. **reads the runner's versions first** (`farm-vtc-version`, `farm-vta-version`: `curl` of community C's VTC
   `/health` and the runner's VTA `/health`), records them in `run.json` and the run companion, and **stops before
   pairing when the VTA is below `farm.vtaFloor` (0.84.0)**, or when its version cannot be read. A VTC or VTA that does
   not answer at all stops the run there too; a VTC that answers without a version is recorded as unreadable;
3. **points the walk at that runner's VTA and community C**: the link and the pairing use the runner's VTA DID; the
   phone reaches it at its own https hosts, so `LAB_VTA_PUBLIC_URL` and `LAB_MEDIATOR_PUBLIC_URL` are not needed. The
   link's grant is the runner operator's, by hand: the log names the phone's temporary key, the operator grants it,
   then creates the `granted` file the log names (the link waits 20 minutes for it). The phone's persona comes from
   community C, joined beforehand as on any phone. The P1 hook is the local lab community's, so it is skipped;
4. **still uses its own emulator and AVD** (`AgentConnect_Lab_API_33` on `emulator-5590`), never the e2e gate's phone
   or AVD, and **still takes its one-heavy-run lock**, the same as the local target;
5. **still keeps the hard line**: nothing skips or pre-fills the pairing number or skips the biometric.

`DRY=1` prints the chosen target and every step, and contacts nothing, the runner included. Without `LAB_FARM_RUN` it
also prints that a run would refuse.

`run.mjs down` stops what the current target starts: on a farm target, only the emulator. After a `LAB_KEEP=1` run on
the local target, run `down` before switching the target to a farm runner.

## The pinned binaries

Every pin is in **one file, [`lab.config.json`](./lab.config.json)**, and the run refuses any binary whose sha256 is not
the pin's. The pins are the builds ref-25 recorded:

| Pin | Build | sha256 | Recorded in |
|---|---|---|---|
| `vta` | vta 0.87.2 (VTI-Fig, what the Farm runs) at `bf35b6787`, `cargo build --locked -p vta-service`, debug | `1fa42cb3…` | `tsp-reference/ref-25-agent-pairing/fixtures/vta-0.87.2.json` |
| `mediator` | affinidi-messaging-mediator v0.53.0 (the wallet mailbox's) at `f6ed8159a`, debug, unpatched | `c6492c18…` | `tsp-reference/ref-25-agent-pairing/fixtures/recorded-open.json` |

They are built once, by hand, and kept under the lab home (`~/.keyring-fleet/lab-agent-connect` unless `LAB_HOME` says
otherwise); the run never builds them:

- `<LAB_HOME>/bin/vta-0.87.2`: the VTA binary (`LAB_VTA_BIN` to use another path). Its sha256 must be the pin's, so it is
  the very file ref-25 measured, or a build that reproduces it.
- `<LAB_HOME>/mediator-src`: a checkout of the mediator at the pinned commit, with `target/debug/mediator` and
  `target/debug/mediator-setup` built in it (`LAB_MEDIATOR_SRC` to use another). `lab/mediator.sh` reads its commit and
  version from the checkout, so a checkout is what it takes, not a lone binary.

The mediator is ref-25's unpatched build. Its private-hosts patch (`lab/mediator-allow-private.diff`) is not needed
when the VTA's DID is at a public host, which a phone needs anyway (below).

A pin moves only in a commit that says why, with the new build's sha256 measured.

## Pairing

`e2e/run-agent-connect-pair.mjs` pairs the way a person does (plan §3.2), on the installed and linked Test build:

1. **In the app:** My Agent → "Connect an agent" → a name → Continue, to the scanner.
2. **In a terminal:** the plugin's own `vta-agent-memory pair --vta-did <the lab VTA>`, built from Keyring's fork at the
   commit `lab.config.json` pins (the one `scripts/openvtc/PINS.json` pins as `vta-agent-memory-agent-connect`), in a
   home of its own under the run directory. On a machine with no plugin config, its normal command asks for the VTA's
   DID again, and the driver types it, as a person would. The one other flag passed is `--granter-did` (below); none
   touches the number or the biometric.
3. **The link:** read from the terminal and pasted into "Paste the link instead". The emulator has no camera on the
   terminal.
4. **The number:** when the phone asks for it, the driver reads the number the terminal printed and types it into the
   number field. When the phone asks and the terminal shows none, the driver stops: it never guesses and never fills it
   in. At the pinned commit the plugin pairs by the plan's P0 fallback, because no VTA serves `auth/oob` (vta 0.87.2
   included). So there is no number, the phone goes straight to Approve, and the run records that.
5. **Approve:** the driver taps Approve and touches the emulator's fingerprint at the system's prompt
   (`adb emu finger touch 1`, then `remove`), as the e2e gate's sign-in leg does. Once the phone shows Connected, the
   terminal prints "Approved".

**The hard line.** Nothing in the product is changed to make this run: no variable, build flag, Developer switch or
plugin option skips or pre-fills the number or skips the biometric. The only switch turned on is the one that shows
agent connect at all, as the walk turns it on. A test holds the leg's commands and the driver to that.
**A physical phone stays an attended run:** the driver refuses any device that is not an emulator.

**The link's grant** (not the pairing's) is a declared lab deviation, as in companion 2026-11-28-al-2: the phone links
the lab VTA by its address and shows a temporary key. ref-25's administrator then grants that key at the lab VTA's
loopback URL (`lib/grant.mjs`, the entry ref-25's K23-0 case gives Keyring). The agent's own entry is made by the
phone, at Approve.

**The agent's granter** is a second declared lab deviation (plan D51). The plugin accepts Keyring's introduction, which
names the chat it may take messages from, only from its ACL entry's granter. On the P0 fallback the phone writes that
entry, so the granter is the phone's administrator DID, and the plugin at the pin cannot read it from the VTA yet
(vta-sdk 0.94.0's rotation does not hand back the `acl/swap-key` answer). So the driver declares it by hand:
`pair --vta-did <the lab VTA> --granter-did <the phone's administrator DID>`. Once the phone is at the scanner, it reads
that DID as ref-25's administrator from the lab VTA's `acl/list/0.4`: the one unrestricted administrator besides
itself, as `hcp/stack.mjs manage phone` does (`lib/chat.mjs`). `LAB_GRANTER_DID` names it instead, the only way on a
farm target, where the lab holds no administrator seed. The driver checks that `pair` printed the same
`granter <did> (declared by hand)`, and records it in `pair-result.json` (`granterDid`, `granterSource`), the run log
and the run companion. It is never announced to testers. When no DID can be found, `pair` runs without the flag, the
result says why (`granterWhy`) and the chat step records a known gap; the pairing itself does not fail.

**A pairing can wait on the community.** Connecting needs a persona, and a phone gets one only by joining a community
(companion 2026-11-28-al-2, finding 8). Until Keyring's local lab community is online, "Connect an agent" shows "no
persona", and the `pair` step is recorded as **skipped: waits on the local lab community**, not as passed or failed.

The driver writes `pair-result.json` (the outcome, whether a number was asked and typed, the fingerprint touches, the
agent's DID) and `pair-terminal.txt` (everything the terminal printed) to the run directory.

## The chat row

The `chat` step (`lib/chat.mjs`, effect `chatServe`) comes after the pairing. With `LAB_CHAT=1` it starts the plugin's
own `serve` in the pairing's home, as Claude Code would start it (MCP over stdio: `initialize`, then
`notifications/initialized`), with its log in `serve.log`. It then waits up to `LAB_CHAT_WAIT_MIN` minutes (default 5,
at most 30) for the plugin to accept Keyring's introduction from the declared granter (`connect-introduction.json`
beside the plugin's config), and stops `serve` either way.

- an introduction accepted: **ok**;
- `serve` not answering `initialize`, or stopping before an introduction: **failed**;
- no introduction in the wait: **skipped: known gap**, naming Keyring's introduction sender (keyring #1298, not merged).

Without `LAB_CHAT=1`, or when the pairing did not pair or declared no granter, the step is skipped with its reason and
starts nothing. So the leg does not fail on the chat row today. Once #1298 is in the build, `LAB_CHAT=1` proves the
introduction; the message round trip itself (a chat line from the phone reaching `serve` as a
`notifications/claude/channel` event, and the reply) is for the milestone run.

## The walk and its run companion

After the pairing, `e2e/run-agent-connect-walk.js` walks the screen catalogue on the same install
(`E2E_KEEP_STATE=1`), in its lab mode (`WALK_LAB=1`, `planLabWalk` in `e2e/lib/agentConnectWalk.mjs`):

- every state the plain walk reaches is walked, each screenshotted beside its frame;
- with an agent paired (`WALK_PAIRED=1`), so are the states one agent makes reachable: the list, its details, the revoke
  sheet with no rooms, its contact row and its chat;
- every state that needs **the local lab community** is not walked and is recorded as **"waits on the local lab
  community: <what it needs>"**, never as passed: the rooms, members, mention, answers and composer manifests, the
  revoke sheet's rooms line, two personas, and, while the phone holds no persona (`WALK_PERSONA=0`, when the pairing
  waited), everything behind "Connect an agent";
- every other state keeps the plain walk's reason (a failure to stage, a transient state, several agents).

The walk writes its rows as `agent-connect-walk-android.json` in the run directory. The `companion` step writes from
them a **new dated run companion**, `<date>-<initials>.md` (`-2`, `-3` … when that name is taken; the initials are
`LAB_RUN_INITIALS`, else from git's `user.name`), in the two-part form the plans checker asks for, with the screenshots
copied into `walk-<date>-<initials>/` beside it. It goes in **the run directory**, so a run writes nothing into the
checkout; `LAB_COMPANION_DIR=docs/plans/agent-connect-plan` (from the repository root) writes it beside the plan
instead. It prints the row to add to the plan's review index (§12). Committing the companion, with that row in the same
commit, is the person's who ran it: the run never commits.

A row is "reached" only when the walk reached its marker in this run. A row that fails its route keeps the walk's
reason, and the walk goes on. A walk that stops (no session, no Settings) is recorded in the companion, and the step fails.

## The P1 hook

The P1 rows need the local lab community: Keyring's local VTI stack (`scripts/openvtc/local-vti-stack`, its `up.sh`
and `community-setup.sh`) with the P1 lab's five rooms (`rooms-setup.sh`). The hook is the step that uses them, and it
is **off until `LAB_COMMUNITY` is set**. Until then each of its steps is recorded as **skipped: the P1 hook is off:
LAB_COMMUNITY is not set (Keyring's local lab community is not online yet)**, and the walk's community rows wait on it.

```sh
LAB_COMMUNITY=did:webvh:…   # the community's VTC DID, as its stack.env records it (VTC_DID)
LAB_STACK_DIR=/path/to/the/lab/stack   # the directory that stack's up.sh ran with
```

On, before the walk, it:

1. `p1-stack`: refuses a `LAB_COMMUNITY` that is not a DID, a `LAB_STACK_DIR` that is `~/vti-stack` (the live shared
   stack's directory), a `stack.env` whose `VTC_DID` is another community, and any of its URLs that is the Farm; then
   runs `stack-health.sh`, which reports and heals nothing;
2. `p1-rooms-plan`: `rooms-setup.sh --dry-run`, its own plan, which contacts nothing and writes nothing;
3. `p1-rooms`: `rooms-setup.sh` at the terminal. A room it has to create asks for the admin's passkey gesture there; a
   re-run finds each room again by its tag and asks for nothing. Then `$LAB_STACK_DIR/rooms.json` must be complete, for
   that community, with all five slots, and the walk gets `WALK_COMMUNITY=1`: the community's rows are walked, or
   listed with their own reason, instead of waiting.

It does not start the stack, join the phone to the community, or offer members a place in the rooms: those stay the
lab's own steps (the stack's README, "Rooms for the P1 lab", and the P1 lab sheet).

## The HCP phase

`LAB_HCP=1 node e2e/lab-agent-connect/run.mjs` runs §7.27's HCP demo script on the lab's emulator, against a VTA built
with hcp and the agent's Rust CLI. Without `LAB_HCP` nothing of it runs or prints, and the leg above is unchanged.
With it, the run is the HCP phase only: its own stack instead of ref-25's lab, and its own steps (`lib/hcp.mjs`).
`DRY=1` prints them.

**The stack.** The lab's own: `hcp/compose.yml` (the VTA, the messaging mediator and its redis) run by `hcp/stack.mjs`,
as compose project `lab-hcp` on VTA 8172 and mediator 7072, with its state (the stack admin's seed, the tunnel logs and
pids, `hcp.env`) in `hcp-stack` under the lab home. Another stack on the same machine is not touched. `stack.mjs up`
starts two cloudflared quick tunnels, then the mediator (its `did:webvh` at its tunnel host, and
`MEDIATOR_CORS_ALLOW_ORIGIN=https://<that host>`: React Native's socket sends that Origin and the mediator refuses an
unlisted one), then the VTA with an `[hcp]` section (Management Client: the stack's admin, a fresh `did:key`; a Client
Operator for the consent checklist), and seeds "Prefers a window seat" as a person-declared entry
(`hcp/entries/create/0.1`, after the admin has created the context `general` and set it as the HCP context source with `hcp/context-sources/set/0.1`: from VTA 0.98 an entry write with no context source is refused as a bare `permissionDenied`). The VTA container runs with `VTA_HARDENED_ALLOW_INSECURE_SEED_BACKEND=1` (dev only: the lab's seed is a plaintext file, which VTA 0.100's hardened mode otherwise refuses). `grant <did>` (`acl/grant/0.3`) and `manage phone` (`acl/list/0.4`, then the VTA's config
and a restart) are the stack's other commands; its admin signs in with ref-25's client. Each command reads its settings
from the environment run.mjs gives it (`stack.mjs`'s header lists them), so it can also be run by hand.

The pins are in `lab.config.json`'s `hcp` block: the VTA and mediator images by tag and image id
(`docker image inspect`), how each image was built (the VTA: VTI release tag `vta-service-v0.100.0` (`0faeda7d`; was `2c5ecbc1`, v0.95.0), the starter's published image, with the features
`setup,rest,didcomm,tsp,cli-synthesis,aws-secrets,webvh,hcp`, and where it comes from, in `hcp.vta.build`), and the
CLI's sha256. The base pins do not move for it. A mismatch refuses the run; nothing is pulled, built or moved by it.

**Why quick tunnels, not `adb reverse`.** Keyring resolves the VTA by its `did:webvh`, whose host is in the DID, over
https, and reaches the mediator the DID document names. A Test build refuses cleartext even to localhost ("Public hosts"
below). A reversed localhost port cannot serve either, so no ports are reversed. The phone links in the app
(`prep-link-lab-vta.mjs`), so no enrolment page or third tunnel is needed. Quick tunnels are rate limited: leave about 15
minutes between attempts that fail on a tunnel (`stack.mjs` says so when cloudflared exits without one).

**The steps** (after the checks `config`, `hcp-guards`, `hcp-tools`, `hcp-pins`, `hcp-apk`, `avd`, `lock`):

| Phase | Step | What it does |
|---|---|---|
| up | `emulator-up`, `emulator-ready` | the lab's AVD, as for the leg (no ports reversed); first, so a machine without the memory for it refuses before any tunnel is asked for |
| up | `hcp-client-packages` | ref-25's packages, whose client the stack's admin signs in with (`npm ci` there, once) |
| up | `hcp-stack-up` | `stack.mjs up` (tunnels, mediator, VTA with `[hcp]`, the seed), then `hcp.env` read |
| up | `hcp-stack-images` | the running containers' image ids are the pins' |
| leg | `hcp-link-phone` | Keyring Dev installed, onboarded and linked to the HCP VTA; its temporary key granted by `stack.mjs grant`, with no expiry: Keyring swaps the entry to its own DID and the swapped entry keeps any expiry, so a 1 h grant unlinks the phone an hour later |
| leg | `hcp-manage-phone` | `stack.mjs manage phone`: the one unrestricted admin besides the stack's (`acl/list/0.4`) becomes the VTA's Management Client (the VTA restarts) |
| leg | `hcp-demo` | `../run-agent-connect-hcp.mjs`: the demo script below |
| down | `emulator-down`, `hcp-stack-down` | the emulator, then `stack.mjs down` (project `lab-hcp`'s containers, volumes and tunnels) |

**The demo script** (`lib/hcpScript.mjs`, the same on both platforms; each step asserts what it proves):

1. `connect`: the CLI (`vta-agent-memory hcp connect --vta-did … --no-qr`) prints a link and a match number. Keyring takes
   the link ("Paste the link instead") and asks for the number, which is typed from the terminal.
2. `approve`: the Approve screen, Approve, and the system's owner prompt answered with the device PIN ("Use PIN"), the
   emulator's fingerprint only if the prompt stays up (`emulator.promptAnswer`, below). Keyring shows Connected, and the CLI prints `Approved. Grant <id>` and logs `granted`.
3. `query`: a question on the CLI's stdin is answered with the seeded entry.
4. `answers-on`: the agent's "Answers other people" row is switched On through its sheet: Keyring sends
   `https://trusttasks.org/spec/hcp/directives/set/0.1` (a `permit` naming the grant's Client Operator), which the
   pinned VTA serves (VTI A7, #2956, from `5175314c`). The row must read On. Then the step asks the CLI once more: the
   VTA delivers the directive with that `entries/query` answer, and the CLI keeps what it saw for its room hook in
   `$HOME/.config/vta-agent-memory/hcp-answers.json` (no token, no directive text). The step passes only when that file
   holds a `permit` for this run's grant and no `deny`; the result's `evidence.agentSaw` records what it held then. The
   run directory's `hcp-answers.json` is the file at the end of the run, after revoke, when it no longer holds the
   permit. A refusal ("Your VTA didn't accept this change."), Off, or no directive at the agent fails it. This step
   replaces the "Answers on" known gap ("NOT RUN: waiting for VTI A7") in the 7.27 runbook,
   `docs/plans/agent-connect-plan/2026-12-01-bam-2.md` §5.2, which is not revised after it merged.
5. `new-memory`: a new memory is saved ("Any tool you let see your general preferences can read it"): its view closes; an outcome line means it was not.
6. `revoke`: Revoke and its sheet. The CLI prints `"stopped":"revoked"` for its grant, acknowledges the notice and
   exits 0. Keyring's notice line shows "Telling…", then "was told at <time>".
7. `what-it-saw`: "What it saw" lists the agent's read.
8. `leakcheck`: nothing the CLI wrote (stdout, stderr, its events file) holds a token shape (`accessToken"`, a JWT,
   `hcp-ref-`, `directiveId`) or the revocation notice's id. The agent's own grant id is allowed.

**The app.** Only a side-by-side Keyring Dev build is installed: app id `asml.bkc.harvard.wallet.dev`, label "Keyring
Dev". The run refuses the Play Store app's id (`asml.bkc.harvard.wallet`) in the config, in `LAB_APP_ID` and in the
APK's own package (`aapt2 dump badging`), so it never installs, clears or uninstalls that app. Build the APK as a Test
build (`test-builds.yml`) of a branch with the HCP screens, with a `.dev` application id suffix and the
"Keyring Dev" label. Agent connect is in every build, off by default; the run turns on Developer › Agent connect (and HCP).

**Inputs:** `LAB_APK` (the Keyring Dev APK), `LAB_HCP_CLI_BIN` (the CLI; its sha256 must be the pin's),
and `DOCKER_HOST` when the images are on a rootless daemon. cloudflared must be on `PATH`. Where each user runs their own adb
server, set `ANDROID_ADB_SERVER_PORT` too; the harness passes it to Appium. Where idle swap is above `emu.sh`'s
ceiling, set `EMU_MAX_SWAP_GB`. For example:

```sh
LAB_HCP=1 LAB_APK=/path/keyring-dev.apk LAB_HCP_CLI_BIN=/path/vta-agent-memory \
  DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock node e2e/lab-agent-connect/run.mjs
```

The run directory keeps `run.json` (with an `hcp` record: the pins, the DIDs, the script's steps), `lab.log`,
`link.log`, `hcp-result.json`, `hcp-cli.stdout`, `hcp-cli.stderr`, `hcp-events.jsonl`, `hcp-answers.json` and the
screenshots.

### Rooms on the HCP stack (D5, `LAB_HCP_ROOMS=1`)

Step 7.29's work package D5, the image and lab for rooms: with `LAB_HCP_ROOMS=1` (and `LAB_HCP=1`), the HCP stack also
runs the VTC that hosts the lab's rooms, so one stack serves HCP (the VTA with `hcp`) and rooms (the same VTA's
`rooms/keys/*`, and the VTC as the room host and community).

- **The image.** `hcp.vtc` in `lab.config.json`: `vtc:0faeda7d` (vtc-service 0.47.0, the starter's published image), pinned by image id, built from the VTA's own VTI commit
  (a check refuses a VTC from another commit, so the room host and the VTA that mints room presentations speak the same
  `rooms/*` versions). Its Dockerfile is `hcp/vtc.Dockerfile`, openvti-starter's `docker/vtc.Dockerfile` byte for byte
  (its sha256 is the pin's and the image's label; a test checks it). The lab does not build or run openvti-starter: the VTA and VTC images are the ones it published (pulled by digest into the local Docker, `npm run images:pull` there).
- **The stack.** `stack.mjs up` starts a third quick tunnel and, after the VTA and the seed, creates the VTC's context
  `vtc` at the VTA, starts the VTC (compose profile `rooms`, its own network namespace, so `manage` restarting the VTA
  does not take it down), gives the VTC's setup `did:key` a one-hour hand-off grant on that context, and waits for the
  VTC at its tunnel host. `vtc setup` makes the VTC's own first administrator; the entrypoint then adds the lab admin
  as an administrator offline. That write takes effect at once: VTI-VTC-023 does not hold it, it only opens an
  `acknowledge` action item, and acknowledging clears the item and nothing else (the room setup acknowledges it). `hcp.env` gains
  `HCP_VTC_DID` and `HCP_VTC_URL`; the pin check and the running-image check cover the VTC; port `hcp.ports.vtc`.
- **The room** (`stack.mjs room`, after `up`): the P1 run (`tsp-reference/ref-25-agent-pairing/p1-exit`) needs one
  `open` room, the owner's persona and a second member. The step grants the VTC's own DID room rights at the VTA,
  makes a persona key in `room-owner` and in `room-member` and the second member's client (role `admin`, acting in `room-member` only: from VTI `5175314c` `rooms/keys/act` refuses any narrower role as a delegate),
  redeems the step-up approver invite the entrypoint minted offline (`vtc admin enrol-approver`, with a fresh approver
  `did:key`), admits both personas, creates a community-owned open room and offers it to both (each answering the
  step-up, which `single_admin_mode` does not waive), and has each persona accept through `rooms/keys/act`. The VTC answers HTTP before its messaging link to the VTA is up, so `community/create` that gets `422 keyHolderUnavailable` ("VTC messaging is not running yet") is asked again every 10 s for up to 3 minutes, and the step fails with the last error if it never succeeds. Accepting
  stores nothing at the VTA, so the step lists each persona's offer again and stores the room's membership and authority
  credentials into the persona's context (`vault/credentials/receive`, as the lab admin): without them the VTA finds no
  member to act or present as (`issuerNotPrincipal`, or `taskFailed` not found). It writes
  `p1-room.json` and `vta/status.json` (the VTA marked `external`, so `lab/vta.sh status` asks it over HTTP) into
  `LAB_HCP_STATE`, which is then the P1 run's `P1_LAB_DIR`. The shapes no live run has confirmed are
  `ROOM_ASSUMPTIONS` in `lib/hcpRoom.mjs`.
- **The P1 HCP rows** (an agent added to a room, "What my agent saw", "Answers on", Delete memory, HTTP parity) are the
  step `hcp-p1-rows`, always skipped with what each waits on (`HCP_P1_ROWS` in `lib/hcp.mjs`): VTI main serves only
  A7 of V1 (`directives/set`, whose delivery to the agent the HCP phase's `answers-on` step checks), not H1
  (`entries/{get,revise,withdraw}`, `grants/{read-own,relinquish}`) or H0/A10 HTTP parity, and the room rows wait on the
  room setup. Never faked.

Three quick tunnels mean more of Cloudflare's rate limit: space `up`s at least 15 minutes apart.

### The HCP phase on iOS (for Alberto)

The script runs on any platform with a driver: `PLATFORM=ios node e2e/run-agent-connect-hcp.mjs` uses
`drivers/hcpIos.mjs`. That file is a stub today: each method throws with what it has to do (`IOS_TODO`), so the run stops
at `connect`. To make it real:

1. **Write the 15 methods** in `drivers/hcpIos.mjs`, keeping the interface in `lib/hcpScript.mjs` (the doc comment
   gives each method's return value). `drivers/hcpAndroid.mjs` is the model. The testIDs are the same, and `byTestId`,
   `tapTestId`, `waitForTestId` and `screenshot` from `e2e/lib/driver.js` already read them as accessibility ids on iOS.
   Start the session with `createSession("ios", { ...iosCaps(), "appium:noReset": true, "appium:fullReset": false })`.
   Only these differ in kind:
   - `approve()`: after `HcpApproveButton`, answer Face ID. On a simulator, enrol it once (Features → Face ID →
     Enrolled), then answer each prompt with Appium's `mobile: sendBiometricMatch` (`{ type: "faceId", match: true }`)
     and count the matches as `touches`. On a physical device the biometric is a person's: the run is attended, and
     `touches` is 1 once the person has approved.
   - `answersOn()`, `addMemory()`, `revoke()`: answer Face ID the same way if Keyring asks for the owner. Read the
     "Answers other people" value from the `HcpAnswersSwitch` element's `value` (`1` is On).
2. **The app:** a side-by-side build only, never the store app. The iOS bundle id must differ from the store
   app's. Set `E2E_APP_ID` to it, and change the `.dev` check in `lib/hcp.mjs` (`appIdProblems`) if its id does not end
   in `.dev`. `prepare()` turns the two developer switches on, as Android does.
3. **The stack:** the same as Android. Bring it up with `node e2e/lab-agent-connect/hcp/stack.mjs up` (its
   environment: `LAB_HCP_STATE`, `COMPOSE_PROJECT_NAME`, `VTA_PORT`, `MEDIATOR_PORT`, `VTA_IMAGE`, `MEDIATOR_IMAGE` as in
   `lab.config.json`'s `hcp` block), link the phone to `HCP_VTA_DID` (`VTA_DID=… GRANT_DIR=… PLATFORM=ios node
   e2e/prep-link-lab-vta.mjs`, then `stack.mjs grant <the DID it writes>` and `touch $GRANT_DIR/granted`), and run
   `stack.mjs manage phone`. A device or simulator reaches the tunnels directly; nothing is reversed.
4. **Run it:**
   ```sh
   PLATFORM=ios IOS_UDID=<udid> E2E_APP_ID=<the side-by-side bundle id> E2E_KEEP_STATE=1 E2E_RUN_DIR=/tmp/hcp-ios \
     HCP_VTA_DID=<from stack.mjs env> HCP_CLI_BIN=<the CLI> HCP_CLI_HOME=/tmp/hcp-ios/cli-home \
     AGENT_NAME="Lab HCP agent" HCP_QUESTION="Where do I like to sit on a plane?" HCP_SEEDED="Prefers a window seat" \
     HCP_NEW_MEMORY="Allergic to peanuts" node e2e/run-agent-connect-hcp.mjs
   ```
   It passes when its last line is `LAB-HCP {"passed":true,…}`; `hcp-result.json` has each step's evidence.
5. **Test it:** `node --test e2e/lab-agent-connect/lib/*.test.mjs` must stay green. The stub's test checks that the
   stub has the whole interface; keep that check for the real driver (`driverProblems(createIosHcpDriver())` is `[]`).

## Public hosts

A Test build is a release build: it refuses cleartext, so a phone cannot resolve a `did:webvh` on `localhost` or reach a
mediator at `http://127.0.0.1` (companion [2026-11-28-al-2](../../docs/plans/agent-connect-plan/2026-11-28-al-2.md),
findings 5 and 6). The phone's steps therefore need two https hosts, set before the run:

- `LAB_VTA_PUBLIC_URL`: an https URL that reaches `127.0.0.1:8171` (the lab VTA);
- `LAB_MEDIATOR_PUBLIC_URL`: an https URL that reaches `127.0.0.1:7071` (the lab mediator).

The run does not open tunnels: how they are opened (a quick tunnel, the lab's own domains) is the lab owner's, and
both are declared lab deviations of ref-25 (`lab/vta.sh`, `lab/mediator.sh`). Each run mints a fresh, throwaway DID for
both. A URL that is not https, that is a Farm host, or that is the live shared stack's (`keyring-vti-*.ngrok.app`) is
refused.

## The emulator

The lab boots **its own AVD, `AgentConnect_Lab_API_33`, on console port 5590** (`emulator-5590`), never the gate's:
the run refuses any AVD a gate leg uses (`Pixel_6_API_33`, `Pixel_8_API_33`, `Signin_API_33`, `Lostreq_API_33`, and
whatever `AVD`, `SIGNIN_AVD` or `LOSTREQ_AVD` name) and any gate port (5554, 5570, 5572, 5574). It is started and
stopped through `scripts/emu.sh` with the lab's own state directory, so `emu.sh stop` here stops only this emulator; and
`emu.sh start` refuses when any emulator is already running, so the gate's phone is never touched.

Make the AVD once, as the gate's `Signin_API_33` was made: API 33, Google APIs, x86_64 (arm64 on Apple silicon), a
device PIN `1234` and fingerprint 1 enrolled (Settings → Security → Fingerprint, touching with
`adb emu finger touch 1`). Keyring's user-verification key is biometric only, so the fingerprint is what Approve needs.
`LAB_AVD` names another AVD of the lab's own.

The HCP phase answers Keyring's owner prompt ("Authenticate to retrieve secret", the owner-confirm key: biometric or
device PIN, valid 5 s) with the device PIN by default (`emulator.promptAnswer.mode` `pin`): it taps the prompt's Use PIN
at `usePinAt`, types the PIN and presses Enter, and touches the fingerprint only if the prompt is still up. On some cold
boots the emulator accepts the touch but keystore2 refuses its token for that key ("matching auth token is expired"), so
Keyring says it couldn't confirm it's you; the PIN's token always matches. The prompt is a secure window (screencap is
empty, UiAutomator cannot see it): `usePinAt` was read off `adb emu screenrecord screenshot` on this AVD (1080x2400), so
a different AVD needs its own. Mode `fingerprint` restores the finger-only answer.

## One heavy run at a time

Which lock the run takes depends on the machine (`lib/lock.mjs`). In both cases the wait is at most
`lock.waitMinutes` (120); then the run refuses, naming what it waited for.

**A machine with a busy file** (a shared Mac, where the other heavy users honour one): set `LAB_BUSY_FILE` to it on
that machine, for example `LAB_BUSY_FILE=~/.keyring-gate/MACBOOK-BUSY`. It overrides `lock.busyFile` in
`lab.config.json`, which is `null`, so no machine's path is committed. The run then:

1. waits while the gate's `mac_busy` holds (`e2e/gate/gate.sh`: an `xcodebuild`, `cargo`, `rustc`, `docker-buildx`,
   `qemu-system` or `emulator` running, a Gradle build, or a booted simulator) or a live `run.lock.d` exists;
2. claims the busy file by a no-clobber create (node's `openSync(path, "wx")`, the shell's `set -C`), writing one line
   that names the run and its pid: `lab-agent-connect run <run id> pid=<pid> started=<UTC time>`;
3. removes it at the end only when that line is still its own. A busy file is never taken over, even when its pid is
   gone: the run says so and waits, and removing it is left to a person.

`run.mjs down` claims the busy file the same way but does not wait on `mac_busy`, since the emulator it would wait on is
the lab's own, the one it stops.

**A machine with no busy file** (`LAB_BUSY_FILE` unset): the run takes **the e2e gate's own run lock**,
`~/.keyring-fleet/gate/run.lock.d` (`GATE_HOME` moves it, as it moves the gate's), by the gate's protocol: a directory
made by `mkdir` holding the owner's pid, a dead owner's lock taken over by an atomic rename (`e2e/gate/gate.sh`,
`run_lock`). So a lab run waits for a gate, a gate waits for a lab run, and two lab runs never overlap.

**A stop** (ctrl-C, `kill`, a closed terminal: INT, TERM or HUP) is handled like the gate's `stop_forward` and
`gate_unlock` (`lib/sequence.mjs`): the running command is sent TERM, with its whole process group (a driver's Appium
included), and KILL 30 s later if it is still there; no further step starts; the down steps run, so the emulator, VTA,
mediator and Redis are stopped; then the lock is released, and the run exits 128 + the signal's number (130 for
ctrl-C, 143 for TERM). A stop that comes while the lock is still being waited for ends the wait at once and starts
nothing. How long a stop takes: up to 30 s for the running command, then the down steps (`emu.sh stop` and the lab
scripts' `down`, usually well under a minute). A step that runs in-process (the link's grant call) finishes first. A
second stop does not cut the teardown short. Only KILL (`kill -9`), which no process can handle, leaves the lab up and a
dead pid in the lock: then run `run.mjs down`.

**`LAB_KEEP=1`** leaves the lab and its emulator up and releases the lock at the end. **A kept lab holds up the nightly
gate until `run.mjs down`**: a running emulator is one of `mac_busy`'s conditions, and `scripts/emu.sh start` refuses
while any emulator runs. The run says so as its last line. A stop on a `LAB_KEEP=1` run still runs the down steps.

## No Farm calls

The run reads no gate env file and runs no `pnm`, `pnm-locked`, `cnm` or Farm health script. Before anything starts, and
again before each step, every command's arguments and environment are checked for a Farm host (`ic3.dev`,
`firstperson.dev`) and for the
gate's Farm variables (`GATE_ENV`, `RUNNER_MAIN_*`, `C_DID`, `HV_C_*`); a match refuses the step. On a farm target
the named runner's own hosts (those in its `vtaUrl`, `vtaDid`, `communityUrl` and `communityDid`) are the one
exception; every other Farm host, the Farm tools and the gate's variables stay refused. The lab's VTA, mediator
and Redis listen on loopback, on ports of their own (8171, 7071, 6393), with their state under the lab home, apart from
ref-25's default lab (`~/vti-stack/agent-connect-lab`, ports 8161, 7061, 6391).

## Files

| File | What |
|---|---|
| `run.mjs` | The orchestrator: the effects (processes, files, the lock, the stop signals) |
| `lib/sequence.mjs` | The order a run takes its steps in, and what a stop does: the teardown, then the release |
| `lab.config.json` | The pins and the fixed settings: the one config file |
| `lib/config.mjs` | The config read and checked, and the run's settings (pure) |
| `lib/target.mjs` | The target: local or a named Farm runner, the runner's entry, the VTA version floor (pure) |
| `lib/guards.mjs` | The lab's own emulator, no Farm, public URLs (pure) |
| `lib/lock.mjs` | The busy file or the gate's run lock, and the gate's `mac_busy` rule: the rules (pure) and taking them (effects injected) |
| `lib/pins.mjs` | What is on disk against the pins (pure) |
| `lib/plan.mjs` | The steps as data, for either target, and how a DRY run prints them (pure) |
| `lib/leg.mjs` | The leg's steps: the pairing's inputs, the drivers' environment, the result lines (pure) |
| `lib/legRun.mjs` | The effects the leg's steps name: the plugin checkout, the link with its grant, the chat row's `serve`, the companion, the P1 hook |
| `lib/pairOutput.mjs` | The plugin's terminal read as a person reads it, and the number rule (pure) |
| `lib/fingerprint.mjs` | The emulator's fingerprint, the gate's way (pure) |
| `lib/grant.mjs` | The lab owner's grant for the phone's link key (the entry pure; the call through ref-25's client) |
| `lib/chat.mjs` | The agent's granter declared at `pair` (D51), and the chat step that runs the plugin's `serve` (pure, but for the `acl/list` read) |
| `lib/companion.mjs` | The dated run companion from the walk's rows, and its review-index row (pure) |
| `lib/p1.mjs` | The P1 hook: off until `LAB_COMMUNITY`; the stack, the rooms (pure) |
| `lib/hcp.mjs` | The HCP phase: its settings, pins, guards (the `.dev` app only) steps, and the stack's parsing (pure) |
| `hcp/compose.yml`, `hcp/vta-entrypoint.sh`, `hcp/mediator-entrypoint.sh` | The HCP phase's stack: the VTA with `[hcp]`, the mediator with its tunnel's CORS origin, redis |
| `hcp/vtc-entrypoint.sh`, `hcp/vtc.Dockerfile` | The rooms part (`LAB_HCP_ROOMS=1`, D5): the VTC that hosts the rooms, and how its pinned image is built |
| `hcp/stack.mjs` | The HCP stack's commands: `up` (tunnels, stack, seed), `env`, `grant`, `manage`, `down` |
| `lib/hcpScript.mjs` | §7.27's demo script: the steps, their assertions and the driver interface (pure) |
| `lib/hcpCli.mjs` | The agent's Rust CLI read (stderr, stdout, events) and the leak check (pure) |
| `drivers/hcpAndroid.mjs`, `drivers/hcpIos.mjs` | The demo script's drivers: Android (Appium UiAutomator2, adb, the fingerprint); iOS (a stub) |
| `../run-agent-connect-hcp.mjs` | The HCP demo runner: the CLI as a terminal runs it, and the platform's driver |
| `../run-agent-connect-pair.mjs` | The pairing driver: the app and the terminal |
| `../run-agent-connect-walk.js`, `../lib/agentConnectWalk.mjs` | The walk, and its plan with the lab mode (`planLabWalk`) |
| `lib/*.test.mjs` | `node --test`, built-ins only: CI's e2e step runs them with no install |
