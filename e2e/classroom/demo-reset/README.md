# Demo reset: schools + class room + Tutor

`demo-reset.sh` puts the demo back to a clean start between takes, without reinstalling Keyring on the phone.
With no options it only prints what it would do. Nothing changes until you add `--yes`.

## Commands

```sh
cd e2e/classroom/demo-reset        # in a checkout of this repository
./demo-reset.sh                    # dry run: what a reset would do, then how the check reads now
./demo-reset.sh --yes              # do the reset
./demo-reset.sh --check            # readiness check only (read-only)
./demo-reset.sh --vta-report       # leftover VTA entries and the pnm commands to clear them (prints only)
./demo-reset.sh --restore <STAMP> --yes            # put a backup back
./demo-reset.sh --restore <STAMP> --force --yes    # ...even over a live folder (that one is moved aside, not deleted)
```

## What `--yes` does

1. **Stops the two school sites**: the `node server.mjs` listening on 127.0.0.1:8788 (Lincoln) and :8789
   (Riverside), plus any visit CLI (`vta-agent-memory hcp ...`) those sites started. If anything else holds one of
   the ports, the script leaves it alone and doesn't start that site.
2. **Gives Tutor a fresh start**: it moves `~/Library/Application Support/vta-agent-memory` (and
   `~/.config/vta-agent-memory`, if there is one) to `vta-agent-memory.demo-bak-<UTC stamp>` in the same folder.
   It never deletes anything. With no saved config, the next `pair` starts clean. It asks for your VTA's DID
   (`--vta-did`), or you can use `--d63` so the phone names the VTA.
3. **Restarts both sites** with the names and settings the video used (from
   `school-site-form-1206/schools-start.sh`), running the code in `school-site-form-1206/hcp-site`. Each site gets
   empty visit folders in `runs/<stamp>/`, and its log goes there too. The script prints each URL once the site
   answers. `runs/` is `~/Documents/keyring-video-assets/demo-reset/runs`, where it has always been, not a folder
   in this repository.
4. **Prints the phone checklist** (below).
5. **Runs the readiness check.**

If any Tutor process is still running, `--yes` stops before it changes anything. The script never stops Claude
Code or the plugin's `serve`, so close the Tutor terminals yourself first.

`runs/` holds each school visit's own keys (the sites use a file key store). Don't share that folder, and don't
point `DEMO_RUNS` into this repository (a `runs/` beside the script is ignored by git, as a guard).

## Settings

Each of these may be set in the environment. Unset, it is what the demo uses:

| Variable | What | Unset |
| --- | --- | --- |
| `DEMO_PLUGIN` | the plugin binary | `~/.cargo/bin/vta-agent-memory` |
| `DEMO_SITE_DIR` | the school site code | `~/Documents/keyring-video-assets/school-site-form-1206/hcp-site` |
| `DEMO_RUNS` | run folders and `LAST-RESET` | `~/Documents/keyring-video-assets/demo-reset/runs` |
| `DEMO_STATE_A`, `DEMO_STATE_B` | Tutor's state folders | `~/Library/Application Support/vta-agent-memory`, `~/.config/vta-agent-memory` |
| `DEMO_LINCOLN_PORT`, `DEMO_RIVERSIDE_PORT` | the two sites' ports | `8788`, `8789` |
| `DEMO_SWAP_WARN_MB`, `DEMO_DISK_WARN_GB`, `DEMO_DISK_FAIL_GB` | the check's limits | `8192`, `20`, `5` |
| `DEMO_EXPECT_VERSION` | the plugin version the check requires | none |
| `DEMO_MATCH_BIN_PATH` | `1`: only processes run as `DEMO_PLUGIN`'s own path count as Tutor | any `vta-agent-memory` |

## Its test

`e2e/classroom/demoReset.test.mjs` runs the script for real in a temporary HOME, with a fake plugin, fake school
sites on free ports (never 8788/8789) and a fake `pnm` that records any call. It touches nothing outside its temporary
folder, and counts or stops only the processes it started. macOS only, as the script is:

```sh
node --test e2e/classroom/demoReset.test.mjs
```

## Order of a take

1. Close the Tutor terminals (the main session and the room session).
2. `./demo-reset.sh`, then read the plan it prints.
3. `./demo-reset.sh --yes`
4. On the phone:
   - **Don't reinstall Keyring.** A reinstall gives the phone a new admin DID. Then you'd have to change the
     VTA's `[hcp] management_client` line and restart the VTA.
   - AI agents → Tutor → **Revoke** (the earlier take's Tutor).
   - AI agents → Your profile → **Delete all notes**, and **Remove** each school.
   - Leave or archive the earlier demo room.
   - If you make the room in the community console, set its profile to list members' names **before** adding Tutor:
     the community's room update task (update/0.5) listing kind,inReplyTo,writtenAt,memberProfile (the pnm on this Mac has no `rooms profile set`). UNSOLVED upstream for now: the community's own VTA refuses that write, so others see Tutor as "Member …"
5. Pair Tutor again, then start the main session and the room session in Claude Code. Tutor always runs under
   `serve` there, **never `daemon`**.
6. `./demo-reset.sh --check`. Record when it says **READY**. WARN lines don't block. FAIL lines do.

## Restore

The dry run and `--yes` print the stamp to use, for example `./demo-reset.sh --restore 20261206T200153Z --yes`.
First close the Tutor terminals. If a live folder exists (say, from a new pairing), restore refuses. With
`--force`, it first moves that live folder to `...demo-bak-<now>-pre-restore`. Without `--yes`, restore only
prints what it would do. After a restore, `--check` reports that state as older than the last reset. That's
expected, because the restored state isn't a fresh take.

## What the check looks at

- the plugin binary (`~/.cargo/bin/vta-agent-memory`) and its version. To make a version mismatch fail, set
  `DEMO_EXPECT_VERSION="vta-agent-memory 0.8.4"`.
- whether both sites answer with their titles, and whether the last reset started them;
- leftover plugin state, meaning files older than the last reset;
- Tutor processes: whether the main session's `serve` and the room session are running and started after the
  reset. A running `daemon` is a FAIL;
- swap used and free disk space.

## Between rehearsals: the VTA

`./demo-reset.sh --vta-report` lists Tutor's state folders on this Mac (the live one and the backups) with each
one's handle and context. It also explains what may be left on your VTA and prints the `pnm acl list` /
`pnm acl get` / `pnm acl delete <DID>` (and `pnm device list`) commands for you to run yourself. You don't need
this for every take.

## What it deliberately doesn't do

- It doesn't delete anything. Backups pile up next to the state folder, and you clear them by hand when you're
  done.
- It doesn't stop Claude Code, `serve` or the room session, and it never starts the `daemon`.
- It doesn't write to any VTA or Farm agent, and it doesn't run `pnm`. It only prints the commands.
- It doesn't read key files or print the plugin's files, keys or tokens. The report reads only the handle and
  context from `connect-settings.json`.
- It doesn't touch `~/Downloads`.
- It doesn't contact anything but `http://127.0.0.1:8788` and `:8789`.
- It doesn't touch the macOS Keychain. The plugin also keeps its sessions there, and a new pairing overwrites
  them.
- It doesn't touch your real Tutor's memory. That lives on your VTA, and moving the local folder leaves it alone.

## Changes from Alberto's runs

- 2026-12-06: the saved school site copy lacked `../lib/hcpCli.mjs`, so both sites died at start and `--yes` printed "NOT answering". The file was copied in from the repo (e2e/lab-agent-connect/lib/hcpCli.mjs), and `--check` now has a "school site code loads" line that fails first if it happens again.
- 2026-12-06: running `--yes` twice is safe. The second run finds nothing to move, because the first run's backup is already in place.
- 2026-12-06: pairing after a reset stopped with "this machine already has a finished pairing". The plugin keeps that record in the macOS Keychain, which the reset doesn't touch. Pair with `--force` (Keyring's shared command plus `--force`): it replaces the old pairing and removes the old agent's entry from the VTA once the new one is confirmed.
- 2026-12-06: run the script from its own folder: `cd ~/Documents/keyring-video-assets/demo-reset && ./demo-reset.sh`. Its name ends in `.sh`.
- 2026-12-06: Tutor received the phone's message but never answered: the main session was plain `claude`. Start it with `claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory`, in the folder where the plugin was added to Claude Code (Keyring's Share text step 2).
- 2026-12-06: after Approve, the phone sat on "Connecting Tutor…": the pairing had finished on the Mac, but no Tutor session was running. Start the main session straight after pairing; the phone then turns to Connected.
- 2026-12-06 (second run): the school form stayed empty although the school read your notes. The demo site understood only labelled notes ("Courses: Biology B") or a few fixed phrasings, and your notes were first-person ("My name is Alberto.", "I take Biology and I got a B.", "I won first place at the regional science fair."). The site now reads those too. A field nothing in your profile covers (e.g. grade) stays empty and says "Not in your profile — type it". A blank form can no longer be sent as "Application received": every field must be filled first. Restart the sites (the reset's site start) to pick this up.
- 2026-12-07: the school sites can fill the form with a Claude model (default claude-haiku-5-5). It is off unless `ANTHROPIC_API_KEY` is set in the shell that starts the sites, and you set that yourself; it is never written to a file. With the key, each filled value shows the note it came from, and the page says an AI model read the notes. Without it, the rules fill the form as before. Stop the running sites, then restart with `school-site-form-1206/schools-start.sh`, which now always runs this folder's `hcp-site`.
