# E2E tests (Appium)

End-to-end tests that drive the real app UI on two devices at once: fresh
install → onboarding → invitation → bidirectional Verifiable Relationship
Credential (VRC) exchange. They live outside the yarn workspaces on purpose —
this folder is a small standalone npm package.

| Command (repo root) | What it does | Attended? |
| --- | --- | --- |
| `yarn e2e:vrc` | Two-device VRC exchange on the **Android emulator + iOS simulator** | No |
| `yarn e2e:vrc:android-only` | Same exchange on **two Android emulators** (no macOS/Xcode needed; see below for the two-AVD setup) | No |
| `yarn e2e:vrc:tsp` | Same exchange, but the VRC/witness Trust Task documents are carried over the real TSP envelope stack (HPKE-Auth, Askar custody, CESR framing) instead of the default DIDComm-v1 binding — both **Android emulators** (logcat-based marker assertion needs it; see below for the two-AVD setup). Wallet-to-wallet only, not an ecosystem-interop test — see `docs/plans/openvtc-integration-plan/2026-09-02-bam.md` | No |
| `yarn e2e:vrc:didcomm-v2` | Same exchange over **DIDComm v2**: the "DIDComm v2" and "wallet mailbox" developer settings are confirmed on (both on by default; a switch found off is tapped), each wallet's mailbox at Keyring's mailbox mediator is asserted open (`[TrustTasks:WalletMailbox] forwarding on`), and the wallets exchange over an out-of-band/2.0 invitation on `did:peer:2` routed through the two mailboxes — both **Android emulators** (logcat markers). The APK's `app/.env` must carry `MAILBOX_MEDIATOR_DID` (the store configuration; Test and OTA-gate builds write it blank). Gated on the mailbox marker before the invitation is minted. | No |
| `yarn e2e:vrc:witnessed:didcomm-v2` | The witnessed exchange over DIDComm v2 on an **Android emulator + iOS simulator**: both wallets on their mailboxes (asserted open), the peer exchange through the mailboxes, the witness leg per `WITNESS_LEG` (`v1` by default: the witness serves v1 only and the wallets take its v1 invitation; `v2`: the witness on `WITNESS_DIDCOMM_VERSIONS=v1,v2` and its out-of-band/2.0 invitation). Ends on the Witnessed shield on both contact screens. | No |
| `yarn e2e:vrc:didcomm-v2:tsp` | Same exchange as `e2e:vrc:didcomm-v2` with "Enable TSP envelope carriage" also on: every Trust Task document is a TSP envelope delivered on the DIDComm v2 connection. Asserts `[TrustTasks:TspCarriage] envelope sent/received on v2 connection` and no plain v2 binding line — both **Android emulators**. | No |
| `yarn e2e:vrc:witnessed:didcomm-v2:tsp` | The witnessed exchange on an **Android emulator + iOS simulator** with DIDComm v2 (through the mailboxes) and TSP carriage on both wallets; the witness replies on the carriage it received, so the ceremony and witness share are TSP too (over v2 when `WITNESS_LEG=v2`). iOS markers come from a live `log stream` capture. | No |
| `yarn e2e:vrc:photo` | Same exchange, with wallet A attaching an R-Card profile photo — asserts the photo attribute survives the exchange (data only, no visual assertion). Native photo-picker automation is experimental — see the caveat in `lib/flows.js`'s `pickRCardPhoto` | No |
| `yarn e2e:vrc:photo:android-only` | Same photo-exchange test on **two Android emulators** | No |
| `yarn e2e:vrc:trading-card` | Same exchange with the `trading-card` demo profile (`app/src/demo-profiles/trading-card/`) active — asserts the exchanged R-Card renders as a `TradingCard` (rarity badge, photo) on **both** sides, not the default `ContactCard` | No |
| `yarn e2e:vrc:trading-card:android-only` | Same trading-card test on **two Android emulators** | No |
| `yarn e2e:plain-build` | Same exchange on a build with no demo profile (`ACTIVE_DEMO_PROFILE` unset or `none`, the shipped default) — proves the built app is a plain Keyring build: the exchanged R-Card renders as the default `ContactCard`, not `TradingCard`, and no Approver-demo testID appears anywhere in the Wallet tab, on **both** sides. Requires the APK be built with `ACTIVE_DEMO_PROFILE=none` already set — see `run-plain-build-smoke.js`'s header comment | No |
| `yarn e2e:plain-build:android-only` | Same plain-build negative test on **two Android emulators** | No |
| `yarn e2e:vrc:devices` | Same exchange on a **physical Android phone + iPhone**, proving hardware attestation + biometric signing | **Yes** — you authenticate on the phones |
| `yarn e2e:vrc:devices:android-only` | Same hardware-attested exchange on **two physical Android phones** (no macOS/Xcode needed; two *physical* phones are required — emulators can't do hardware attestation) | **Yes** |
| `yarn e2e:vrc:devices:android-only:didcomm-v2` | Same hardware-attested exchange as `yarn e2e:vrc:devices:android-only`, but with the "DIDComm v2" and "wallet mailbox" settings confirmed on (the defaults), so the wallets exchange over an out-of-band/2.0 invitation on `did:peer:2` through their mailboxes at Keyring's mailbox mediator — proves a real hardware-attested signature carries over the DIDComm v2 stack, not just the emulator pair in `yarn e2e:vrc:didcomm-v2`. The APK must carry `MAILBOX_MEDIATOR_DID`. | **Yes** |
| `yarn e2e:migration` | Askar 0.2→0.6 store migration: old app → exchange → in-place upgrade (Android emulator + iOS simulator peer) | No |
| `yarn e2e:migration:android-only` | Same migration test, **two Android emulators** (no macOS/Xcode needed) | No |
| `yarn e2e:smoke` | Single device: install → onboarding → main tabs | No |
| `yarn e2e:vrc:witnessed:devices` | Witnessed + hardware-attested exchange on a **physical Android phone + iPhone**, routed through a locally-run witness server — both wallets end up with a Verifiable Witness Credential (VWC) in addition to the peer VRC | **Yes** |
| `yarn e2e:vrc:witnessed:android-only` | Same witnessed + attested exchange on **two physical Android phones** (no macOS/Xcode needed; two *physical* phones are required — emulators can't do hardware attestation) | **Yes** |
| `yarn e2e:vrc:witnessed:android-only:didcomm-v2` | Same witnessed + attested exchange as above, but the wallet-to-wallet connection is DIDComm v2 through the wallets' mailboxes instead of the default v1 connection; the witness leg per `WITNESS_LEG` (v1 by default; on `v2` the witness serves v1+v2 and replies on whichever carriage it received). Same **two physical Android phones** requirement. The wallet-to-*witness* protocol (session/challenge/VP) is unaffected. | **Yes** |
| `yarn e2e:vrc:witnessed:locality:android-only` | Same witnessed + attested exchange on **two physical Android phones**, with BLE co-presence (locality) **required and asserted confirmed** — the one variant where the machine running the test needs its own real Bluetooth adapter, not just the phones (Linux/BlueZ or macOS/CoreBluetooth since bifold #49) | **Yes** |
| `yarn e2e:vrc:witnessed:locality:android-only:didcomm-v2` | Same locality-required exchange as above, but the wallet-to-wallet connection is DIDComm v2 through the wallets' mailboxes instead of v1 (witness leg per `WITNESS_LEG`) — same **two physical Android phones**, same real-Bluetooth-adapter requirement on the host. | **Yes** |
| `yarn e2e:vrc:witnessed:locality:devices` | Witnessed + attested exchange on a **physical Android phone + iPhone** with BLE co-presence **offered** — attempted on both, gated on neither, each side's outcome **reported** (Android: the confirmed/not-confirmed marker; iOS: the peripheral's own log incl. `signingElapsedMs`). The first-run variant for the iOS peripheral and for a macOS-hosted witness (CoreBluetooth/noble, bifold #49) — the machine running this needs a real Bluetooth adapter; Linux is no longer required | **Yes** |
| `yarn e2e:vrc:witnessed:tsp:android-only` | Same witnessed + attested exchange as above, but the wallet-to-wallet VRC documents (discovery/propose/issue) are carried over the real TSP envelope stack instead of the default DIDComm-v1 binding — same **two physical Android phones** requirement. The wallet-to-*witness* protocol (session/challenge/VP) is a separate channel and is unaffected either way — see "TSP + witnessed" below. | **Yes** |
| `yarn e2e:vrc:witnessed:android-only:mediator` | Same as above, but the witness runs in **MEDIATOR mode** (through the shared production mediator) instead of the default DIRECT mode — confirms the mediator-mode fallback still works, on demand, without hand-setting an env var. See "Confirming the mediator-mode fallback" below. | **Yes** |

The same scripts exist inside this folder as `npm run vrc-exchange`,
`vrc-exchange:android-only`, `vrc-exchange:tsp`, `vrc-exchange:didcomm-v2`, `vrc-exchange:witnessed:didcomm-v2`, `vrc-exchange:didcomm-v2:tsp`, `vrc-exchange:witnessed:didcomm-v2:tsp`, `vrc-exchange:photo`,
`vrc-exchange:photo:android-only`, `vrc-exchange:devices`,
`vrc-exchange:devices:android-only`, `vrc-exchange:devices:android-only:didcomm-v2`, `store-migration`,
`store-migration:android-only`, `onboarding-smoke`,
`vrc-exchange:witnessed:devices`, `vrc-exchange:witnessed:android-only`,
`vrc-exchange:witnessed:android-only:didcomm-v2`,
`vrc-exchange:witnessed:tsp:android-only`,
`vrc-exchange:witnessed:android-only:mediator`.

**While 282's kill of v2 invitation minting is on** (`DIDCOMM_V2_MINT_REMOTE_OFF`, wallet #1018: new invitations are
out-of-band/1.x so a new contact keeps chat's reactions, timer and photos), every `didcomm-v2` runner above stops at
its mint check and prints a **SKIPPED** banner with that reason, **exit code 77** (the usual "skipped" code; never 0,
so a wrapper reading only exit codes cannot count a run that never minted as a pass), instead of failing: the "Enable
DIDComm v2" developer setting does not lift the kill, by design, and no setting here does either (`lib/v2Mint.js`).
The runs come back on their own once the kill lifts by OTA. A SKIPPED banner is neither a pass nor a failure; read it
as "not run". Because the exit is non-zero, npm and yarn print their own error block right under the banner (`npm
error code 77`, `command failed`): that noise is expected, and the banner above it is the verdict. **Never wire a runner that can SKIP into a gate leg that reads any non-zero exit as a failure, or 0 as a
pass, without mapping 77 to "skipped" first.** What keeps the skip honest: `assertWalletMailboxOpen` runs before the
mint check in every one of these runners, so a mailbox that failed to open (the one real bug that also yields a 1.x
link) fails the run before the check could skip it.

Every script above ends by printing a bordered pass/fail banner
(`lib/banner.js`) so a completed run is easy to spot when scrolled back
through the appium/mocha noise:

```
============================================================
✅  E2E PASSED — vrc-exchange
============================================================
```

Failures print the same box with `❌  E2E FAILED — <name>` plus the error
message, in addition to the existing screenshot/log dumps.

## One-time setup

> **After pulling `feat/trust-tasks-integration`:** run `yarn install` at the
> repo root (the lockfile and the `@bifold/*` portals changed — the app now
> bundles `@bifold/trust-tasks`), restart Metro with `yarn start --reset-cache`, and
> **rebuild the iOS device app** before any device run (it bundles its JS —
> see "Real devices"). Android debug builds load JS from Metro and need no
> rebuild for JS-only changes.


```bash
cd e2e
npm install                      # webdriverio
npm i -g appium
appium driver install uiautomator2
appium driver install xcuitest
```

You also need the normal app dev environment (Android SDK + an AVD, Xcode + an
iOS simulator runtime) — see the root README "Getting Started".

The harness starts Appium itself if nothing is listening on `:4723`.

**Working in a git worktree?** Every debug build looks for the Metro packager
on host port `:8081` regardless of which checkout it was built from — Android
via a hardcoded `adb reverse tcp:8081`, the iOS simulator directly over
localhost. If a Metro from a DIFFERENT checkout (another worktree, or the
main checkout) is already holding that port, it keeps serving *its own*
checkout's JS with no error at all — the app boots fine, just against the
wrong code, which only surfaces much later as a confusing "element not
found" deep into a run. The harness checks this itself before starting
(`checkMetroIsThisWorktree` in `lib/driver.js`) and fails fast with a clear
message if `:8081` belongs to another checkout; when that happens, stop that
Metro and run `yarn start` from **this** worktree's `app/` before retrying.

## Running from a second worktree

A fresh `git worktree` does **not** carry the untracked files a run needs, and
each one fails differently and late. All three, in order (since the fold of
2026-11 the framework is part of the repository, as the workspaces under
`packages/`, so there is no submodule to initialise and no second install;
`yarn install` at the root covers it):

```sh
cp <primary>/app/.env app/.env                    # baked in at BUILD time
cp <primary>/app/android/local.properties app/android/local.properties
(cd e2e && npm install)                           # e2e is outside the workspaces
```

What each looks like when missing, because none of them says so plainly:

| Missing | Symptom |
| --- | --- |
| `app/.env` | app boots, onboards, then hangs at `configuring message pickup` and shows "Oops! Something went wrong" — no `MEDIATOR_URL` |
| `local.properties` | `SDK location not found` from gradle |
| `e2e/node_modules` | `ERR_MODULE_NOT_FOUND: webdriverio` |

**`app/.env` is baked in at build time** by `react-native-config`. Copying it
after building is not enough — rebuild both binaries, or the app runs with no
mediator and every exchange suite fails downstream of onboarding.

**Worktrees have no git hooks.** `lefthook` is not on `PATH` there, so the
pre-commit lint/format and pre-push test never run. Run the gates by hand
before pushing from a worktree.

**Stale builds lie about what runs.** `@bifold/core` and the other packages the
app bundles are read from `src/` (their `main` is `src/index.ts`), so a worktree's
framework source is always what compiles and what Metro bundles. The Node-side
packages still have a `build/`: a worktree left for a few days can run the witness
or the verifier against a `packages/trust-tasks/build/` that predates the source.
`yarn install` at the root does not rebuild it. Fix: `yarn workspace
@bifold/trust-tasks build` (or `yarn build:packages` at the root for all of them).

## Running several checkouts at once

Several checkouts (or worktrees) can run on one machine, each with its own Metro,
mediator and Appium, if no two share a port. Give checkout *N* (0 for the first)
an offset of `10 × N` from the defaults:

| What | Default | Checkout *N* | How to set it |
| --- | --- | --- | --- |
| Metro | 8081 | 8081 + 10N | `yarn demo --metro-port <n>` (or `yarn start --port <n>`) |
| Local mediator | 3010 | 3010 + 10N | `yarn demo --port <n>`, or `yarn mediator --port <n> --endpoint http://10.0.2.2:<n>` (`http://localhost:<n>` for an iOS simulator) |
| Witness server | 9002 / 9003 | +10N each | `WITNESS_PORT`, `WITNESS_WEB_PORT` |
| Appium | 4723 | 4723 + 10N | `APPIUM_PORT` |
| WebDriverAgent (iOS simulator, real device) | 8100 / 8123 | 8100 + 10N | `WDA_LOCAL_PORT` |
| UiAutomator2 server (Android) | 8200 | 8200 + 10N | `ANDROID_SYSTEM_PORT` |

Keep the values in a gitignored file per checkout (for example `ports.local.env`,
listed in `.git/info/exclude`) and `source` it in each shell, so the numbers live
in one place. Runners that already pick their own WDA ports
(`E2E_WDA_PORT_BASE`, `WDA_LOCAL_PORT` in `run-vti-invite.js` and
`run-vta-link.js`) take the same variables.

Two things the ports do not fix:

- **One device, one app.** Every checkout builds the same application id
  (`asml.bkc.harvard.wallet`), so installing from two of them onto one emulator or
  phone replaces the app and its data. Give each checkout its own emulator or
  device (`adb -s <serial>`), or build all but one as the `.pushtest` variant and
  run it with `E2E_APP_ID=asml.bkc.harvard.wallet.pushtest`.
- **`app/.env` is baked in at build time** (see the section above). A checkout
  whose `app/.env` was copied from another points at that checkout's mediator
  until you rebuild after its own `yarn mediator` run rewrites it.

Another service on the host may already hold a port in the table (9003 has been
seen). If a run reports an address in use, check with `ss -ltn` and move that
checkout's value.

## Keeping an AVD's state across a restart

An emulator booted with `-no-snapshot-save` **discards that session's disk
writes when it exits**, including app installs and anything the app stored.
The next boot loads the previous snapshot, so the device comes back as it was
*before* the session — an app you installed is simply gone, and a wallet you
onboarded is at the welcome screen again. `scripts/emu.sh stop` and a bare
`adb emu kill` both end the session, so neither saves you from this.

That flag is a reasonable choice for a throwaway run, and a trap whenever the
state matters — a build you want to keep installed, an onboarded wallet, any
identity the app minted and stored. Save the snapshot explicitly before
shutting down:

```sh
adb emu avd snapshot save default_boot   # ~2 GB, takes a few seconds
adb emu kill
```

Check it landed before you trust it — the snapshot directory's mtime should be
the moment you saved, not the AVD's creation time:

```sh
ls -la ~/.android/avd/<AVD>.avd/snapshots/default_boot/
```

**Appium clears app data too, at session start**, whenever `appium:noReset` is
false (the default): a run that reuses an install has to pass
`'appium:noReset': true` and skip onboarding, or it will wipe exactly the state
it meant to reuse.

**Copying an AVD** (to keep state off a shared one, say) is a directory copy
plus two edits, with the emulator shut down:

```sh
cp -R ~/.android/avd/<SRC>.avd ~/.android/avd/<DST>.avd
cp    ~/.android/avd/<SRC>.ini ~/.android/avd/<DST>.ini
# in <DST>.ini:        path= and path.rel=  -> the new .avd directory
# in <DST>.avd/config.ini:  AvdId=  and  avd.ini.displayname=
```

Boot the copy once and confirm it carries what you expected before deleting or
wiping the original.

## Emulator recovery: `io.appium.settings` will not start

Symptom, on any Android suite, before a single test step runs:

```
Cannot start the 'io.appium.settings' application …
Error: Activity class {io.appium.settings/io.appium.settings.Settings} does not exist.
```

The APK installs fine and declares the activity, and it even appears in the
package manager's resolver table — but `am start-activity`, `monkey` and
`cmd package resolve-activity` all deny it exists. That is corrupted package
state on the AVD, and it **survives a reboot**.

```sh
emulator -avd <AVD> -wipe-data -no-snapshot-load
```

Do not uninstall `io.appium.settings` hoping to force a clean reinstall — a
working older copy is the only thing keeping such an AVD usable, and removing
it makes the problem permanent until the wipe.

If `emulator` refuses with *"Running multiple emulators with the same AVD"*,
clear the stale lock: `rm -rf ~/.android/avd/<AVD>.avd/*.lock`.

A corrupted global Appium install shows up as
`npm error Cannot read properties of null (reading 'package')` from
`appium driver update`. Repair with
`npx appium driver uninstall uiautomator2 && npx appium driver install uiautomator2`.

## Build the app binaries first

The tests install pre-built binaries; they don't build the app for you.

**`app/.env` changes require a rebuild.** `react-native-config` bakes `.env`
values (`MEDIATOR_URL`, etc.) into the native build at compile time — they are
NOT read at JS runtime. Editing `.env` and re-running the suite against an
already-built APK/`.app` silently keeps using the old values. If you add or
change anything in `.env` (most commonly `MEDIATOR_URL`), rebuild before your
next run — for Android, `cd app/android && ./gradlew assembleDebug` (or just
`yarn android` from `app/`, which builds and installs). Symptom if you skip
this: the app gets through onboarding and agent init fine, then fails with
"There is no mediator to pickup messages from" — the mediator invitation was
never processed because the module config never saw the new URL.

**Android (emulator and real device — same debug APK):**

```bash
cd app/android && ./gradlew assembleDebug
```

**iOS simulator:**

```bash
cd app/ios
xcodebuild -workspace AriesBifold.xcworkspace -scheme AriesBifold \
  -configuration Debug -sdk iphonesimulator -derivedDataPath build/e2e-dd \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=YES CODE_SIGNING_ALLOWED=YES build
```

(Ad-hoc signing is required — `CODE_SIGNING_ALLOWED=NO` strips the keychain
entitlement and the app can't store the wallet key.)

**iOS real device** (signed with the Berkman team; `FORCE_BUNDLING=1` bakes the
JS bundle in so the phone doesn't need metro):

```bash
cd app/ios
FORCE_BUNDLING=1 xcodebuild -workspace AriesBifold.xcworkspace -scheme AriesBifold \
  -configuration Debug -destination 'generic/platform=iOS' \
  -derivedDataPath build/device-dd \
  DEVELOPMENT_TEAM=947XHQ9DVC -allowProvisioningUpdates build
```

Debug builds for the emulator/Android phone load JS from **metro** — run
`yarn start` in `app/` (the real-device runner starts it for you if it isn't
running; the port is forwarded to the phone over USB with `adb reverse`).

**Start metro as its own process, not as a child of the build.** `yarn android`
starts metro for you, but as a child of that command: the moment the build
command exits — including when a CI step or a background task that ran it
finishes — metro dies with it. The `adb reverse` tunnel survives and keeps
pointing at the dead port, so the app installs, launches, and renders nothing.

What that looks like is **not** a bundler error. The suite waits on a screen
that never arrives and reports:

```
onboarding did not finish within 5min (last action: )
```

Before chasing onboarding, check the server is actually there:

```sh
lsof -ti:8081            # nothing listening = metro is gone
adb reverse --list       # the tunnel will still be there, pointing nowhere
```

Run `yarn start` in `app/` in its own long-lived shell and re-run.

## Simulator/emulator run (`yarn e2e:vrc`)

> **One emulator at a time, through `scripts/emu.sh`.** The harness never
> starts or kills an emulator. Start it with `scripts/emu.sh start <avd>`
> (refuses if one is already running or memory is short), stop it with
> `scripts/emu.sh stop` (`adb emu kill`, then SIGTERM, never SIGKILL), and
> run `scripts/emu.sh status` before a gate. A SIGKILLed emulator once left the
> Mac unable to boot any emulator (`HV_NO_RESOURCES`) until a restart. The
> `emulator -avd …` lines below still work for a hand run on a quiet machine.

Fully unattended. Defaults (override via env): `ANDROID_AVD=Pixel_8_API_33`,
`IOS_DEVICE_NAME="iPhone 17"`, `IOS_PLATFORM_VERSION=26.3`, `ANDROID_APK` /
`IOS_APP` for binary paths, `PLATFORMS=android,ios`.

If your AVD is named differently, list what you actually have and point
`ANDROID_AVD` at one of them:

```sh
emulator -list-avds
ANDROID_AVD=Pixel_9_API_35 yarn e2e:vrc   # swap in your AVD's actual name
```

If Appium fails with `Error getting AVD with retry ... Timing out` (~60s),
the emulator's cold boot is slower than Appium's default `avdLaunchTimeout`.
Boot that same AVD yourself first, wait for it to come up, then run the
suite — Appium attaches to the already-running instance instead of trying
to launch one itself:

```sh
emulator -avd Pixel_8_API_33 &      # swap in your AVD's actual name
adb wait-for-device
# poll until this prints "1" (fully booted), then run the suite:
adb shell getprop sys.boot_completed
```

If the emulator segfaults on launch (crash log mentions
`createGlobalVkEmulation` / Vulkan, and dumps to `~/.android/...crash.db`),
the host-GPU/Vulkan renderer is incompatible with your GPU driver. Force
software rendering instead:

```sh
emulator -avd Pixel_8_API_33 -gpu swiftshader_indirect &   # swap in your AVD's actual name
```

Note: emulators/simulators **cannot** do hardware attestation (no App Attest,
no usable TEE attestation) — the app silently falls back to a plain exchange
with no evidence block. That path is only proven by the real-device run below.

### Testing the minSdk floor (API 24)

`Pixel_8_API_33` is API 33; the app's actual `minSdkVersion` is 24
(`app/android/build.gradle`), a real backward-compatibility gap the default
AVD never exercises (same API level as `Pixel_8_API_33`, just a different
device profile). Create a low-API AVD once and point `ANDROID_AVD` at it to
run the suite against the floor:

```sh
$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager \
  --install "system-images;android-24;google_apis;x86_64"
$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager create avd \
  -n Pixel_2_API_24 \
  -k "system-images;android-24;google_apis;x86_64" \
  -d "pixel_2"

emulator -avd Pixel_2_API_24 -gpu swiftshader_indirect &
adb wait-for-device
adb shell getprop sys.boot_completed   # poll until "1"

ANDROID_AVD=Pixel_2_API_24 yarn e2e:vrc
```

### Android-only variant (`vrc-exchange:android-only`) — two emulators

No macOS/Xcode required, but it needs **two** AVDs — two emulator instances
can't share one. Check what you have and create a second if needed (example
names below — swap in your own; `-n` is the new AVD's name):

```sh
emulator -list-avds
$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager create avd \
  -n Pixel_8_API_33_b \
  -k "system-images;android-33;google_apis_playstore;x86_64" \
  -d "pixel_8"
```

Boot **both** before running the suite (add `-gpu swiftshader_indirect` too
if you hit the Vulkan segfault above), and wait for both to finish booting —
swap in your own two AVD names throughout:

```sh
emulator -avd Pixel_8_API_33 -gpu swiftshader_indirect &
emulator -avd Pixel_8_API_33_b -gpu swiftshader_indirect &

adb devices                                          # should list both, as "device"
adb -s emulator-5554 shell getprop sys.boot_completed # repeat per serial until "1"
adb -s emulator-5556 shell getprop sys.boot_completed
```

**Windowed by default.** The commands above open a visible emulator window
so you can watch the suite drive the app — that's the default, and the
right one for local dev (you want to see what broke). Add `-no-window` only
when you deliberately want headless (e.g. a CI box with no display):

```sh
emulator -avd Pixel_8_API_33 -gpu swiftshader_indirect -no-window &
```

**Don't mix a headless and a windowed run on the same AVD via its saved
snapshot.** By default the emulator saves a snapshot (`default_boot`) on
clean shutdown and reloads it on the next boot to save time. If that
snapshot was saved under one display mode (windowed vs. `-no-window`) and
you boot into the other, the two can disagree about GPU/framebuffer state:
observed symptom is `FrameBuffer.cpp:3544] Failed to find ColorBuffer:0`
spamming the emulator's own log, followed by the process wedging (still
running, pegged at high CPU, but its adb/console ports stop responding and
it vanishes from `adb devices`). Fix: kill it and boot that AVD once with
`-no-snapshot-load` to force a clean cold boot before switching modes.

Then run the suite from the repo root, telling it which AVD is which
wallet — `ANDROID_AVD` is wallet A, `ANDROID_AVD2` is wallet B:

```sh
ANDROID_AVD=Pixel_8_API_33 ANDROID_AVD2=Pixel_8_API_33_b \
  yarn e2e:vrc:android-only
```

The harness attaches to the two already-running emulators: each session's
`appium:avd` is turned into the `appium:udid` of that AVD's running instance
(`e2e/lib/emulator.js`), and a session whose AVD is not running fails at once
rather than letting Appium launch one — so both must already be up before you
run the command.

## Two iOS devices, witnessed (`yarn e2e:vrc:witnessed:ios-devices`) — attended

The witnessed, hardware-attested exchange between an **iPhone** (wallet A) and
an **iPad** (wallet B), with every Trust Task marker read from each device's
own log. It is also the device-level check for the DIDComm v2 and TSP work
(`docs/plans/openvtc-integration-plan/didcomm_v2_subtask.md`):

| Script | Carriage |
|---|---|
| `yarn e2e:vrc:witnessed:ios-devices` | DIDComm v1 |
| `yarn e2e:vrc:witnessed:ios-devices:didcomm-v2` | DIDComm v2 (wallets on their mailboxes; witness leg per `WITNESS_LEG`, v1 by default) |
| `yarn e2e:vrc:witnessed:ios-devices:didcomm-v2:tsp` | TSP envelope over DIDComm v2 |
| `yarn e2e:vrc:witnessed:ios-devices:didcomm-v2:tsp:locality` | the same, with the witness **requiring** Bluetooth co-presence: both devices' confirmation is asserted and the **In-Person** badge is required (Bluetooth on, devices near this Mac) |

Every run requires the **Secure Exchange** and **Verified** badges on both
contact screens (both are real devices); the locality run also requires
**In-Person**.

**Each device, once:**

1. Settings → Privacy & Security → **Developer Mode** on (the device restarts;
   confirm "Turn On" after it).
2. Settings → Developer → **Enable UI Automation** on.
3. A **passcode and Face ID/Touch ID** enrolled — hardware-attested keys refuse
   to be created without a secure lock screen.
4. Settings → Display & Brightness → **Auto-Lock → Never**.
5. Plugged into this Mac, "Trust This Computer" accepted, unlocked, on Wi-Fi,
   **no screen streaming** (Vysor breaks DIDComm on a real device).

**A device new to the Berkman team** also needs registering in the development
provisioning profile and WebDriverAgent signed for it — one build pointed at
that device does both:

```bash
cd app/ios
FORCE_BUNDLING=1 xcodebuild -workspace AriesBifold.xcworkspace -scheme AriesBifold \
  -configuration Debug -destination "id=<DEVICE_UDID>" -derivedDataPath build/device-dd \
  DEVELOPMENT_TEAM=947XHQ9DVC -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
cd ~/.appium/node_modules/appium-xcuitest-driver/node_modules/appium-webdriveragent
xcodebuild -project WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \
  -destination "id=<DEVICE_UDID>" DEVELOPMENT_TEAM=947XHQ9DVC \
  PRODUCT_BUNDLE_IDENTIFIER=asml.bkc.harvard.WebDriverAgentRunner \
  -derivedDataPath ~/Library/Developer/Xcode/DerivedData/WDA-e2e-<last 8 of UDID> \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration build-for-testing
```

**The build.** One `FORCE_BUNDLING=1` device build serves all three scripts,
as long as `app/.env` carries a `MEDIATOR_URL` the phones can reach (written by
`yarn mediator` in tunnel mode) and, for the v2 runs, `MAILBOX_MEDIATOR_DID`
(the store configuration). Restarting the mediator changes the tunnel URL and
needs a rebuild.

**How the harness runs two iOS devices on one Appium:** each device gets its
own WebDriverAgent port (8123/8124), MJPEG port (9123/9124) and WDA
derived-data folder (concurrent WDA builds into one folder collide). Each
device's JS log is captured with `idevicesyslog` into
`artifacts/ios-device-<udid tail>-<time>.log` (`brew install libimobiledevice`),
and the Trust Task, witness ceremony, witness-share, hardware-evidence and
carriage markers are asserted from those files. `IOS_UDID`/`IOS_UDID2` pick the
devices explicitly; `E2E_IPAD_FIRST=1` makes the iPad wallet A.

## Real devices (`yarn e2e:vrc:devices`) — attended

Proves the security-critical path end to end:

- each phone signs its VRC with a hardware-backed key (Android TEE key with
  `BiometricPrompt` / iOS App Attest with `LAContext`), and
- each **receiver** chain-validates the peer's evidence on-device (Google
  attestation roots / Apple roots). The run **fails** unless both offer
  screens show evidence was at least attempted — either the "Secure Exchange"
  (`AttestationVerified`) banner or the "Hardware Verification Issue"
  (`AttestationWarning`) banner. The warning is tolerated (not a failure):
  this test proves the exchange flow, not that a given physical device's
  attestation root cert is still within its validity window, which we don't
  control — see "Known limitations" #5 in
  [`docs/HARDWARE_ATTESTATION_FLOW.md`](../docs/HARDWARE_ATTESTATION_FLOW.md).
  Only a banner missing entirely (evidence never attempted) fails the run.

### Prerequisites

- **Android phone**: plugged in over USB, USB debugging on, screen-lock PIN
  set (fingerprint optional — the prompt falls back to the device PIN), screen
  on and unlocked. Must be the only physical Android device attached (or set
  `ANDROID_UDID`). A device provisioned before Google's RKP rollout (~2022)
  may only get the tolerated "Hardware Verification Issue" warning above,
  not full "Secure Exchange" verification — its attestation chain can still
  terminate at Google's legacy root, which expired 2026-05-24; see "Known
  limitations" #5 in
  [`docs/HARDWARE_ATTESTATION_FLOW.md`](../docs/HARDWARE_ATTESTATION_FLOW.md).
  Use a newer device if you specifically need to prove full verification.
- **iPhone**: plugged in, Developer Mode enabled (Settings → Privacy &
  Security), passcode set (Face ID optional), unlocked, trusts this Mac. Must
  be the only iPhone attached (or set `IOS_UDID`).
- Both phones need internet (mediator + Apple/Google attestation servers).
- Signing: `IOS_TEAM_ID` defaults to `947XHQ9DVC`. First run installs a signed
  WebDriverAgent on the iPhone — expect a few minutes, and if the run stalls,
  check the phone for a "trust this developer" prompt under Settings → General
  → VPN & Device Management.

### During the run

Watch the console. When you see:

```
█  OPERATOR: authenticate on the ANDROID PHONE NOW
```

pick up that phone and pass the biometric/PIN prompt. This happens roughly
twice per phone (each side issues once). Everything else is automated.

### Artifacts

On success and failure the runner writes to `e2e/artifacts/`: screenshots of
the Secure Exchange banners, filtered attestation log lines from `adb logcat`
and the iOS syslog (`[VRC:Verify]`, `GoogleAttestation*`, `AppAttest`…). Those
logs are the crypto-level proof of what validated.

### Android-only variant (`yarn e2e:vrc:devices:android-only`)

Same hardware-attested exchange; a second **physical** Android phone stands
in for the iPhone. No macOS/Xcode needed. Two physical phones are required,
not an emulator pair — the whole point of this test is hardware attestation
(TEE-backed keys + `BiometricPrompt` on both sides), and emulators cannot do
hardware attestation (see "Simulator/emulator run" above) — an emulator pair
would silently fall back to a plain, unattested exchange.

Both phones connected over USB are auto-detected (same convention as
`ANDROID_UDID` above); if more or fewer than two are found, set
`ANDROID_UDID` and `ANDROID_UDID2` explicitly:

```sh
adb devices                                      # list connected serials
ANDROID_UDID=<phone-a-serial> ANDROID_UDID2=<phone-b-serial> \
  yarn e2e:vrc:devices:android-only
```

### DIDComm v2 variant (`yarn e2e:vrc:devices:android-only:didcomm-v2`)

Same two-physical-phone hardware attestation as `yarn e2e:vrc:devices:android-only`,
but the connection is DIDComm v2 (OOB 2.0, `did:peer:2`, one mailbox per phone
at Keyring's mailbox mediator) instead of the default v1 connection — the
real-device counterpart to the emulator-pair `yarn e2e:vrc:didcomm-v2`. Both
settings are on by default; the runner only taps a switch it finds off.

Physical phones can't reach `10.0.2.2`, so the v1 mediator needs **tunnel
mode** (`cloudflared` installed, no `--endpoint`), and `app/.env` must carry
`MAILBOX_MEDIATOR_DID` (the store configuration; `MEDIATOR_V2_URL` and
Coordinate Mediation 2.0 are gone, #1166):

```sh
yarn mediator
```

Then rebuild the Android debug APK so `app/.env` is baked in — restarting
Metro alone does **not** pick it up, since `react-native-config` reads
`app/.env` into a native `BuildConfig` at Gradle build time, not at
JS-bundle time:

```sh
cd app/android && ./gradlew :app:assembleDebug
```

Then run the suite the same way as the plain variant:

```sh
adb devices                                      # list connected serials
ANDROID_UDID=<phone-a-serial> ANDROID_UDID2=<phone-b-serial> \
  yarn e2e:vrc:devices:android-only:didcomm-v2
```

Restarting the mediator mints a new tunnel URL each time, so a rebuild is
needed again after any `yarn mediator` restart — same caveat as the
plain-mediator "Restarting changes the address" note in
`packages/mediator-server/README.md`.

## VTI agent connect (`agent-connect`)

One device against a local VTI stack: onboarding → the Developer screen →
the VTA probe, which logs into the mediator a VTI agent advertises, holds a
Pickup 3.0 socket, asks a community for its join manifest and applies for
membership. It asserts the probe's own stages, which the screen records as
well as the log — a simulator has no logcat, and React Native's console
output never reaches iOS's unified log.

```bash
# Android
E2E_KEEP_STATE=1 ANDROID_AVD=Pixel_6_API_33 ANDROID_HOME=$HOME/Library/Android/sdk \
  APPIUM_PORT=4750 PLATFORM=android node run-agent-connect.js

# iOS simulator
E2E_KEEP_STATE=1 PLATFORM=ios WDA_LOCAL_PORT=8101 APPIUM_PORT=4751 node run-agent-connect.js
```

The stack's DIDs are baked into `app/.env` (`VTI_MEDIATOR_DID`,
`VTI_COMMUNITY_DID`) and read at build time, so a re-tunnelled stack means a
rebuild of both apps — see `scripts/openvtc/local-vti-stack/README.md`.

- `E2E_ENABLE_V2=1` flips the DIDComm v2 developer toggle and restarts the
  agent. Needed once per fresh install; `E2E_KEEP_STATE` runs inherit it.
- `E2E_KEEP_STATE=1` reuses an installed, onboarded app instead of paying an
  onboarding lap per iteration. It unlocks with the PIN first — a cold start
  opens on "Enter PIN" — and then waits out the agent's start-up, which takes
  minutes on a machine also running the stack.
- `VTI_PROBE_ON_START=1` in `app/.env` fires the probe as the Developer screen
  mounts, so a run does not depend on a button tap landing.

### Phones, two Android devices, and a private lab build

- **A phone instead of an AVD.** `androidCaps()` stays in AVD mode by default.
  Set `ANDROID_UDID=<serial>` (the same variable the `*-devices*` runners use;
  `adb devices`) and, when no AVD is named, it sends `appium:udid` instead of
  `appium:avd` and no AVD launch settings. It also accepts a running emulator's
  serial (`emulator-5554`). Do not leave `ANDROID_UDID` exported in the shell
  for an emulator run. `fullReset` still uninstalls the app, wiping any state
  on that phone, so use `E2E_KEEP_STATE=1` for a phone holding a persona.
  `run-agent-connect.js` reads logcat from the session's own serial.
- **AVD boot.** In AVD mode the Appium caps `appium:avdLaunchTimeout` and
  `appium:avdReadyTimeout` are 300000 (Appium's default is 60 s, which a second
  emulator's cold boot overran).
- **Two Android roles** (`run-vti-vetting.js`, `run-vti-approve.js`, with
  `PLATFORMS=android,android`): `APPLICANT_ANDROID_UDID` / `VETTER_ANDROID_UDID`
  and `MANAGER_ANDROID_UDID` / `APPROVER_ANDROID_UDID` (or the `_ANDROID_AVD`
  forms) pick one device per role. **Unverified:** no android+android run of
  these two scripts has been made; the role code goes through
  `lib/keyringRoles.js`, whose Android paths were only exercised with one
  Android role.
- **Private lab APK (do not overwrite the shared `app/.env` or APK).** The
  lab's DIDs are baked at native build time. Rather than swapping `app/.env`
  (`use-stack.sh lab`), build from the lab env file directly:

  ```bash
  scripts/openvtc/local-vti-stack/use-stack.sh lab --private   # app/.env untouched
  (cd app/android && ENVFILE=.env.lab ./gradlew assembleDebug) # react-native-config reads $ENVFILE
  mkdir -p ~/lab-apk && cp app/android/app/build/outputs/apk/debug/app-debug.apk ~/lab-apk/keyring-lab.apk
  ANDROID_APK=$HOME/lab-apk/keyring-lab.apk ANDROID_UDID=<serial> node run-agent-connect.js
  ```

  `ENVFILE` is relative to `app/` (or an absolute path). Copy the APK out
  immediately: any later build in the checkout overwrites the one in `build/`.
  `app/.env.lab` is gitignored.

## Store migration (`yarn e2e:migration`)

Needs a baseline APK built from the `upgrade-baseline-p0` tag — the full
recipe is in the header comment of `run-store-migration.js`. Pass it as
`BASELINE_APK=/path/to/app-release.apk`.

### Android-only variant (`yarn e2e:migration:android-only`)

Same migration test; a second Android emulator stands in for the iOS
simulator peer (the peer is only there to have a second wallet to exchange
a VRC with — nothing about the migration itself depends on its platform).
Needs the same second AVD as `yarn e2e:vrc:android-only` (see that section
above for how to create one) and the same `BASELINE_APK`:

```sh
BASELINE_APK=/path/to/app-release.apk ANDROID_AVD2=Pixel_8_API_33_b \
  yarn e2e:migration:android-only
```

## Witnessed exchange (`yarn e2e:vrc:witnessed:devices`) — attended

Same hardware-attested exchange as `yarn e2e:vrc:devices`, but both wallets
first connect to a locally-run witness server (`packages/witness-server`,
launched automatically), so the exchange auto-routes through the witness and
each wallet ends up with a Verifiable Witness Credential (VWC) in addition to
the peer VRC. See `docs/CRYPTO_SUITE_FOLLOWUP.md` for the DataIntegrityProof/
eddsa-rdfc-2022 cryptosuite work this proves end to end.

Prerequisites beyond the real-device setup above:

- [`cloudflared`](https://github.com/cloudflare/cloudflared) installed — the
  harness spins up a quick HTTPS tunnel to the locally-run witness (mobile
  OSes block cleartext HTTP, and production witnesses are HTTPS).
- the root `yarn install` done (the witness is a workspace, launched via
  `yarn ts-node --transpile-only src/index.ts` from that package).

Same attended flow as `yarn e2e:vrc:devices` — watch for the `OPERATOR`
banners and authenticate on both phones. Override the witness's name with
`WITNESS_NAME`, or its ports with `WITNESS_PORT`/`WITNESS_WEB_PORT`, if the
defaults collide with something else running locally.

**The run is deterministic regardless of your local
`packages/witness-server/.env`.** That file is gitignored and
per-developer, and can (harmlessly, for interactive/manual witness use) commit
to a mediator or a different transport. The harness always overrides the
witness's transport (`MEDIATOR_INVITATION_URL`, forced to DIRECT unless you set
`WITNESS_MEDIATOR_INVITATION_URL` to deliberately test mediator mode) and gives
it a genuinely fresh, isolated wallet per run (`VRC_WALLET_PATH` inside the
run's own temp dir, torn down with everything else at the end) — so nothing in
your `.env`, and no state left over from a previous run, can change what this
run actually exercises. If the witness's observed transport ever doesn't match
what was requested, the harness fails immediately with a clear error rather
than a mysterious participant-connect timeout minutes later. See
`docs/spikes/e2e-vrc-connect-findings.md` ("fourth failure layer") for the
incident this closes.

**Locality verification is disabled by default.** The harness launches the
witness with `WITNESS_LOCALITY_REQUIRED=false`: Appium-driven phones can't
produce a co-location (BLE proximity) proof, and with the check enforced the
witness rejects the VP and the exchange silently falls back to a plain
unwitnessed VRC. A green witnessed run therefore proves the witnessed exchange
and attestation, **not** the locality leg — a real deployment keeps it
enforced. Export `WITNESS_LOCALITY_REQUIRED=true` to include it in an
attended run.

### Android-only variant (`yarn e2e:vrc:witnessed:android-only`)

Same witnessed + attested exchange; a second **physical** Android phone
stands in for the iPhone. Two physical phones are required, not an emulator
pair — the whole point of this test is hardware attestation (TEE-backed
keys + `BiometricPrompt` on both sides), and emulators cannot do hardware
attestation (see the note under "Simulator/emulator run" above) — an
emulator pair would silently fall back to a plain, unattested exchange.

Both phones connected over USB are auto-detected (same convention as
`ANDROID_UDID` for `yarn e2e:vrc:devices`); if more or fewer than two are
found, set `ANDROID_UDID` and `ANDROID_UDID2` explicitly:

```sh
adb devices                                      # list connected serials
ANDROID_UDID=<phone-a-serial> ANDROID_UDID2=<phone-b-serial> \
  yarn e2e:vrc:witnessed:android-only
```

### DIDComm v2 variant (`yarn e2e:vrc:witnessed:android-only:didcomm-v2`)

Same witnessed + attested exchange, but the wallet-to-wallet connection is
DIDComm v2 through the wallets' mailboxes instead of v1. The witness leg is
`WITNESS_LEG` (`v1` by default, the product's choice for now; `v2` starts the
witness on v1+v2, and it replies on whichever carriage it received, so the
ceremony and witness share stay consistent with the connection the wallets
used). Needs the same tunnel-mode mediator, `MAILBOX_MEDIATOR_DID` and APK
rebuild as
[`yarn e2e:vrc:devices:android-only:didcomm-v2`](#didcomm-v2-variant-yarn-e2evrcdevicesandroid-onlydidcomm-v2)
above:

```sh
yarn mediator                                    # tunnel mode, real devices
cd app/android && ./gradlew :app:assembleDebug   # bake app/.env in

adb devices                                      # list connected serials
ANDROID_UDID=<phone-a-serial> ANDROID_UDID2=<phone-b-serial> \
  yarn e2e:vrc:witnessed:android-only:didcomm-v2
```

### Locality variant (`yarn e2e:vrc:witnessed:locality:android-only`) — BLE co-presence required

Same Android-only witnessed + attested exchange, plus locality-plan.md
§10.3 item 12: the witness runs with `WITNESS_LOCALITY_REQUIRED=true` (set
automatically by this script), so it refuses to issue a VWC unless BOTH
phones' co-presence is confirmed over a real BLE round trip — and the run
asserts that confirmation happened, not merely that it was attempted
(`assertLocalityConfirmedMarker`, reading a dedicated logcat line
`witnessCeremony.ts` emits once it processes the witness's response).

**Android-only for two independent reasons, not one:**

- This variant asserts `required` on two Android phones. The iOS peripheral
  exists (since 2026-09) and is exercised by the Android + iPhone variant
  below, which reports rather than asserts.
- The witness's own BLE **sensor** — `witness-server`'s `BleLocalityProvider`,
  over BlueZ's D-Bus interface via `node-ble` — only runs on **Linux**. See
  `docs/plans/locality-plan/2026-08-20-bam.md` for why a raw-HCI-socket
  library was tried and abandoned in favor of BlueZ.

**This is the one witnessed-exchange variant where the machine running the
script needs its own real hardware, not just the phones':**

- A **Linux host** with a real Bluetooth adapter — not the macOS box the
  plain witnessed-exchange variants assume for Xcode/WebDriverAgent. This
  variant needs no Xcode either (Android-only), so it can run on the same
  Linux machine (or CI runner) that already builds the Android APK.
- Both phones physically near that machine's Bluetooth adapter for the
  whole ceremony window, not just connected over USB for Appium — the BLE
  round trip is a real radio exchange between the phone and this machine,
  not something Appium drives.
- Bluetooth **on** on both phones, and the OS Bluetooth permission prompt
  (primed by the app's own pre-flight sheet, locality-plan.md §8.4)
  accepted on each when it appears — a decline surfaces as `windowLost`,
  which this run's assertion treats as a failure, not a soft downgrade.

```sh
adb devices                                      # list connected serials
ANDROID_UDID=<phone-a-serial> ANDROID_UDID2=<phone-b-serial> \
  yarn e2e:vrc:witnessed:locality:android-only
```

Everything else — invitation, hardware attestation, the Trust Task ceremony
markers — is identical to the plain android-only witnessed variant above;
see that section and "The Trust Task dialect" below for what those assert.

#### DIDComm v2 variant (`yarn e2e:vrc:witnessed:locality:android-only:didcomm-v2`)

Same BLE-required locality exchange, but the wallet-to-wallet connection is
DIDComm v2 through the wallets' mailboxes instead of v1 (witness leg per
`WITNESS_LEG`) — same tunnel-mode mediator, `MAILBOX_MEDIATOR_DID` and APK
rebuild as the other didcomm-v2 real-device variants:

```sh
yarn mediator                                    # tunnel mode, real devices
cd app/android && ./gradlew :app:assembleDebug   # bake app/.env in

adb devices                                      # list connected serials
ANDROID_UDID=<phone-a-serial> ANDROID_UDID2=<phone-b-serial> \
  yarn e2e:vrc:witnessed:locality:android-only:didcomm-v2
```
### Locality, Android + iPhone (`yarn e2e:vrc:witnessed:locality:devices`) — offered, reported

The first-run variant for the iOS peripheral and for a macOS-hosted witness
(CoreBluetooth/noble, bifold #49): policy `offered`, each side's outcome
reported — Android's confirmed/not-confirmed marker from logcat, iOS's own
`[Locality:Peripheral:iOS]` lines incl. `signingElapsedMs`. Passed from
`main` on 2026-09-13 with both legs confirmed (77 / 63 / 72 ms assertions).
What that day taught, so the next run does not relearn it:

- **A slow Android phone needs the release APK** (`ANDROID_APK=…/app-release.apk`):
  a Galaxy A03s could not keep up with the dev bundle for timing-sensitive
  DIDComm. A release build cannot be wallet A (the QR's `InvitationUrl` text is
  `__DEV__`-only) — run with `E2E_IOS_FIRST=1` so the debug-built iPhone
  generates the QR and the Android phone pastes it.
- **The release APK bundles `@bifold/core` from `src/`; only `@bifold/trust-tasks` is read built.**
  After a framework change: `yarn workspace @bifold/trust-tasks build`,
  then `./gradlew app:createBundleReleaseJsAndAssets --rerun-tasks`, then
  `assembleRelease`. Check the packager sourcemap
  (`app/build/intermediates/sourcemaps/react/release/…packager.map`) for
  `packages/core/src` and a string from the change you expect.
- **Both pre-flight sheets are tapped by the harness** (every element lookup
  clears the sheet on a miss — its timing follows the witness discovery round
  trip, seconds to over a minute). You still authenticate at the biometric
  banners: one prompt per phone per exchange.
- **iPhone must be on USB** (Appium needs the wired tunnel), unlocked, with
  Settings → Developer → *Enable UI Automation* on — see Troubleshooting for
  the `Not authorized for performing UI testing actions` case.
- The iOS readout uses `idevicesyslog` when installed (`brew install
  libimobiledevice`); Appium's `syslog` log on a real device evicts the
  peripheral's lines and reports "0 log line(s)" even on success.

```sh
ANDROID_APK=$PWD/../app/android/app/build/outputs/apk/release/app-release.apk \
  E2E_IOS_FIRST=1 yarn e2e:vrc:witnessed:locality:devices   # from the repo root
```

### TSP + witnessed (`yarn e2e:vrc:witnessed:tsp:android-only`)

Same witnessed + attested exchange as above (same two physical phones, same
witness, same VWC issuance), but the wallet-to-wallet Trust Task documents —
discovery, propose, issue — move onto the real TSP envelope stack (HPKE-Auth,
Askar custody, CESR framing), same as `yarn e2e:vrc:tsp`.

**The wallet-to-*witness* protocol is untouched by this flag.**
Session-request/session-challenge/VP submission
(`packages/core/src/modules/vrc/witnessed-vrc-manager.ts`) goes over
plain DIDComm basic messages, not the Trust Task carriage — that's a
separate channel entirely, so this variant proves the TSP envelope carries
the peer-to-peer VRC exchange correctly *alongside* an otherwise-unchanged
witnessing ceremony, not that witnessing itself runs over TSP.

Same device/env requirements as `vrc-exchange:witnessed:android-only`
above (`ANDROID_UDID`/`ANDROID_UDID2` to pick devices explicitly).

### Confirming the mediator-mode fallback (`yarn e2e:vrc:witnessed:android-only:mediator`)

DIRECT (the default above) is the recommended architecture for a live
witnessing ceremony — lower latency, and it keeps the witness's traffic off
the same shared mediator that already sees the two wallets' own relationship
(see `docs/plans/openvtc-integration-plan/trust_tasks_subtask.md` for why that
matters). But a witness operator who can't or doesn't want to expose a public
port needs MEDIATOR mode to actually work as a fallback — and it silently
didn't, for over a week, because nothing exercised that path (see
`docs/spikes/e2e-vrc-connect-findings.md`, "fourth failure layer"). This
variant runs the exact same witnessed exchange with the witness deliberately
put into MEDIATOR mode, so that fallback gets confirmed on demand instead of
rotting unnoticed again.

Same devices, same attended flow, same everything as
`yarn e2e:vrc:witnessed:android-only` — the only difference is the witness's
transport. It reuses `app/.env`'s own `MEDIATOR_URL` as the witness's mediator
invitation (same production mediator the wallets already connect to, so this
is a real test of the actual fallback, not a stand-in); override with
`WITNESS_MEDIATOR_INVITATION_URL` if you need a different one. Fails fast,
before touching any device, if neither is available.

There's no periodic/CI job running this automatically yet — it's a manual
confirmation step for now. Worth doing after any change to mediation setup
(`@bifold/vrc-shared` `src/mediation.ts`, `WitnessService.ts`'s
`mediationRecipient` config, or the app's own `configureMessagePickup`), and
periodically otherwise so this doesn't silently break again between real
uses of the fallback.

## The Trust Task dialect (v4) — what the runs assert now

Since the relationship exchange moved onto Trust Tasks (plan: `docs/plans/openvtc-integration-plan/trust_tasks_subtask.md` §9), the VRC runs drive and assert a different flow than the legacy offer/accept one:

- **Consent is the relationship proposal, not per-credential offers.** One bottom-sheet appears on the *non-proposer* wallet (the proposer is deterministic — lower connection DID); `acceptRelationshipProposalIfPrompted` taps it. There is no VRC credential-offer to accept (the R-Card, still on the legacy leg, auto-accepts and is hidden). `acceptCredentialOfferFromChat` remains for legacy runners only.
- **The gates are log markers, read from Android's run-scoped logcat** (`adb logcat -c` at session start; iOS has no logcat, Android's log covers both directions): `assertTrustTaskExchangeMarkers` (discovery → propose → issue sent/stored → receipts), `assertWitnessCeremonyMarkers` (session → challenge → VP → VWC → outcome-evidence self-check), `assertWitnessShareMarkers` (witness-share sent → verified and stored → receipted), on devices the hardware-evidence marker (`Evidence block added […]` — the run fails loudly if the exchange downgrades to unattested), and on the locality variant only, `assertLocalityConfirmedMarker` (fails loudly on a "not confirmed" line, not just on a missing one).
- **UI gates:** `assertVrcReceived` (contact with the peer's name — the name comes from the R-Card), and `assertContactShields` (the **Witnessed** indicator, plus Secure Exchange on devices). `openContactDetail` handles both navigation shapes (Contacts row → chat → header `ContactMenu` → View Contact, or straight to Contact Details) and checks ContactDetails' *bare* testIDs (`WitnessSection`, `WitnessedBadge`, `SecureExchangeBadge` — no `com.ariesbifold:id/` prefix).
- **Runners:** `yarn e2e:vrc:witnessed` — simulator + emulator, unattended, the full witnessed exchange with a local witness behind a cloudflared tunnel (run from repo root; `APPIUM_PORT=4750 WDA_LOCAL_PORT=8101 ANDROID_AVD=<your AVD> yarn e2e:vrc:witnessed` is the known-good invocation on a Mac with an iPhone simulator); `yarn e2e:vrc:witnessed:devices` — the attended real-device version (the demo path; see `docs/DEMO_RUNBOOK_WITNESSED_EXCHANGE.md`).
- **Env that matters:** `APPIUM_PORT` (default 4723 — set another port if something else already listens there), `WDA_LOCAL_PORT` (iOS simulator WebDriverAgent; 8101 known good), `ANDROID_AVD` (default `Pixel_8_API_33`), `WITNESS_MEDIATOR_INVITATION_URL` (unset by default, forcing the witness into DIRECT mode regardless of local `.env` — set it to deliberately test mediator mode instead). The Android 16 / API 36 PIN-modal fix (`waitForKeyboardGone` in `enableHardwareAttestation`) is in place and unchanged by the v4 work.
- **Known intermittents on simulators, not regressions:** one wallet occasionally misses the witness connection ("only 1/2 participants connected") or iOS never sends the didexchange request (the open "iOS no-send"); the witness agent init can hang under heavy machine load. Re-run. Distinct from a **deterministic 0/N** failure, seen on real devices through 2026-08-31: the witness silently running in mediator mode with a push-only pickup strategy against a mediator that only queues — fixed (see `docs/spikes/e2e-vrc-connect-findings.md`, "fourth failure layer"), and the harness no longer lets a local `.env` put the witness back into that mode by accident.
- **Between runs:** free ports 4750/9002/9003 and kill stray `cloudflared`; cold-reboot an emulator that has been up for hours (its host network path degrades).

## Live message pickup on two phones — attended

Before live WebSocket pickup leaves its switch (wallet #643, Developer options →
"Live message pickup (WebSocket)", or `LIVE_MESSAGE_PICKUP=true` in `app/.env`
for the build), it is run on two real phones. Emulators and simulators don't
suspend, sleep or switch networks the way phones do, and those are what this
run is for. The design, and the local measurements behind it, are in
[`docs/plans/mediator-migration-plan/2026-10-25-al.md`](../docs/plans/mediator-migration-plan/2026-10-25-al.md)
part 7.

**Why live pickup at all.** Polling has a lost-message hole: a delivery
whose response never reaches the phone stays in `sending` for good. The
mediator's reset job now catches those. Its first real reset was on
2026-10-26 08:50:02Z: one row stranded across two sweeps went back to
`pending`. Live pickup doesn't strand rows that way.

**Mediator.** Scenarios 1–5 use the build's own mediator, as a tester's phone
does. Scenario 6 restarts the mediator, so it runs only against a **local**
WebSocket-capable mediator with the Postgres pickup queue. It never restarts
the shared one without the maintainer's explicit go for that test. `yarn
mediator` is HTTP-only on Credo's built-in queue, so it cannot stand in for this.
Without such a local mediator, scenario 6 is covered by the Node harness result
in the companion, and the device run reports it as not run.

### Setup

- Two phones on a build with the switch **on**: the same build on both, its
  bundle hash noted.
- The two are connected as contacts, with the chat open between them.
- Capture each phone's log for the whole run:
  - Android: `adb -s <serial> logcat -v time > android.log`
  - iPhone: the device syslog filtered to the app, as the device runs above do.
- Name every test message `lp-<scenario>-<n>`, so a missing or doubled one is
  easy to spot.

### Scenarios

For each one, record on the receiving phone: how many arrived, any duplicates,
and the time from the last send to the last arrival.

1. **Foreground, steady.** A sends 10 messages, one every few seconds, while B
   watches the chat.
   - *Expect:* 10/10, no duplicates, each about a second or less.
2. **Background 1 min, then 10 min.** Put B in the background. A sends 5, then
   B comes back to the foreground.
   - *Expect:* all 5 arrive within a few seconds of B returning. If a push wake
     arrives, so much the better, but it isn't required.
   - Repeat with 10 minutes in the background, and with the screen locked.
3. **Wi-Fi ↔ cellular mid-delivery.** A sends 10 at about one a second. Halfway
   through, B turns Wi-Fi off (B is then on cellular). Repeat with Wi-Fi coming
   back on.
   - *Expect:* 10/10, no duplicates.
   - Messages sent across the switch may wait for the next liveness check, at
     most 60 s, or for B's next return to the foreground.
4. **Half-open socket.** B in airplane mode for 2 min while staying in the
   foreground, A sends 5, then B leaves airplane mode.
   - *Expect:* 5/5 within about 65 s (the next check times out after 5 s, then
     closes and restarts the socket).
5. **App terminated, then relaunched.** Swipe B away. A sends 10 messages,
   or photos, over a few minutes. Relaunch B and unlock it.
   - *Expect:* all 10, intact, no duplicates.
   - Record three times from B's log: relaunch, "Live message pickup started",
     and the last message stored. **Pickup time** is from "started" to the
     last message stored; the rest is unlock and agent start, which live
     pickup doesn't change.
   - *Polling baseline* (272 RC, 1 s poll, 2026-10-25): 10 photos sent over
     ~4 min while B was terminated were all stored 13–14 s after relaunch, in
     one pickup batch, with no duplicates. Most of that is likely unlock and
     agent start. Live should match it end to end, and its pickup time should
     be about a second at most.
6. **Mediator restart** (local mediator only, see above). Phones in the
   foreground, A sends 3, the mediator is killed and started again on the same
   data, then A sends 10.
   - *Expect:* 13/13. B reconnects on its own, within the 30 s reconnect cap
     plus the next check.

### After the run

```sh
node e2e/scripts/live-pickup-log-check.mjs android.log
node e2e/scripts/live-pickup-log-check.mjs iphone.log
```

The checker passes a log when pickup went live and stayed live. It fails when:
- nothing went live (the switch was off);
- credo started live mode more often than the app did (a second reconnect
  monitor);
- pickup ended on polling.

It lists each restart with its reason. A brief polling start right after an
agent (re)start is a note, not a failure.

**Report:** a table of scenario × phone with delivered, duplicates and
latency, the checker's output for both phones, and the bundle hash.

## A local VTA for real-VTA testing (`lib/vta.js`)

`startVta()` (`lib/vta.js`) brings up a real, disposable OpenVTC `vta` binary
(https://firstperson.dev) for testing against — the piece
`trust_tasks_subtask.md` §9 step 4 (credential-exchange against a live
`vta-service`) needed and didn't have. Non-interactive end to end: `vta setup
--from` (a generated TOML, no prompts), an offline-minted admin `did:key`, the
daemon started and health-checked through its own HTTPS tunnel — same
`cloudflared` quick-tunnel approach `startWitness` already uses, just applied
to a second, independent process.

```js
import { startVta } from "./lib/vta.js";

const vta = await startVta();
// vta.vtaDid, vta.vtaUrl, vta.adminDid, vta.adminCredential (base64; decode
// for { did, privateKeyMultibase, vtaDid, vtaUrl } — what a client needs to
// authenticate as this admin)
...
await vta.stop();
```

**Prerequisites:**

- [`cloudflared`](https://github.com/cloudflare/cloudflared) (already required
  for the witnessed exchange above).
- The `vta` binary, cached and pinned by
  [`scripts/openvtc/fetch-binaries.mjs`](../scripts/openvtc/README.md) (run
  `node scripts/openvtc/fetch-binaries.mjs vta` once — `startVta` finds the
  cached copy automatically). Point `VTA_BIN` at a different binary instead if
  you need to. See the [OpenVTC developer
  tutorial](https://github.com/OpenVTC/vti-setup/tree/main/developer) for the
  wider ecosystem (the `pnm`/`openvtc` CLIs, joining a community) — this
  harness only automates the `vta` half.

**Every call mints a brand-new VTA, never a persistent one.** `did:webvh`'s
identifier is derived from its hosting domain, and a free cloudflared quick
tunnel gets a random new hostname every run — so the DID this VTA gets is
never resolvable again once `stop()` tears the tunnel down. That's the right
shape for a spin-up-fresh-per-run test fixture (same as the witness server
above) and the wrong shape for anything meant to persist across sessions —
don't reach for this to stand up a long-lived dev VTA.

Defaults: REST-only (no mediator — pass `mediatorDid` once a local/test
mediator exists to point it at), ports 8180/8181 (chosen to avoid
4723/8101/9002/9003, already used by Appium/WDA/the witness server above),
plaintext seed storage (dev-only, matches upstream's own `"plaintext"`
backend warning — never use this shape for anything real).

## Credential-exchange query, in the app (`yarn e2e:credential-exchange-query`)

`run-credential-exchange-query.js` drives the first in-app (not Node-script-
only) proof of `trust_tasks_subtask.md` §9 step 4's happy path: a verifier
sends `credential-exchange/query`, the wallet shows a real consent prompt
(`CredentialExchangeQueryModal`, testID `CredentialExchangeQueryShare`), and
approving it sends back `credential-exchange/present` with a real `vp_token`.
Two Android wallets first complete an ordinary VRC exchange so Alice holds a
real, stored credential to be queried for; a minimal verifier agent
(`lib/verifier.js` — not a full `vta-service`, see that file's header) then
connects to Alice the same way Bob did (a plain OOB paste) and sends the
query directly.

**Passes clean** on a Pixel 8 API 33 emulator + a physical device. Getting
there found and fixed six real bugs (one a genuine upstream bug in
`@credo-ts/core`'s `DcqlService`); see
`docs/spikes/credential-exchange-query-e2e-findings.md`.

```
ANDROID_AVD2=<second-avd> yarn e2e:credential-exchange-query
ANDROID_UDID2=<second-device-udid> yarn e2e:credential-exchange-query
```

## Push is off for testers (`push-off-probe`): every release gate, both platforms

Push is built in and switched off in the testers' configuration: the build sets
no `PUSH_GATEWAY_URL`, so the onboarding push step and the Settings →
Notifications switch must not appear. Run it after each platform's link, on the
build the gate ships:

```sh
PLATFORM=ios UDID=<sim udid> APPIUM_PORT=4761 npm run push-off-probe
```

It opens Settings on the installed app and searches it end to end for the
`Notifications` row and any "notification" text. Prints
`PUSH_OFF PASS|FAIL`; exit 0 pass, 3 fail, 1 the run failed.

The rest of the check comes from the gate's own records:

- **Onboarding.** The link run's transcript shows no `PushNotificationContinue`
  step and no notification permission alert.
- **Logs.** No `push/register`, `push/provision`, `push/wake` or
  `device/set-wake` in the runner VTA's log over the gate window.

## Push is on (`push-on-probe`): only for a build that names a push gateway

A build cut with the `PUSH_GATEWAY_URL` repository variable set is the
opposite case: the Notifications row must be there. The same probe checks it,
so one build can never pass both:

```sh
PLATFORM=ios UDID=<sim udid> APPIUM_PORT=4761 npm run push-on-probe
```

It finds the `Notifications` row in Settings, opens it and looks for the push
switch (`PushNotificationSwitch`). Prints `PUSH_ON PASS|FAIL`. Run on a build
with push off it fails, as `push-off-probe` fails on a build with push on.

The probe opens the switch's screen and does not tap the switch, so it raises
no system prompt; it leaves the app on that screen. Do not extend it to tap
the switch on iOS: the driver's capabilities set `autoAcceptAlerts`, which
would accept the permission prompt silently and hide the very thing the first
device row checks.

This proves the screens are reachable and nothing else. A simulator or
emulator build is not signed for push and does not prove a token, a
registration or a wake. Those are the real-device rows below, on the build
that ships, with the phones linked to an agent the gateway serves:

| Row | iPhone | Android phone |
| --- | --- | --- |
| Turn notifications on in Settings, by hand: the system prompt appears once; the gateway counts one registration (`gateway_register_total`) and one provision (`gateway_provision_total{outcome="ok"}`) | | |
| A wake while the app is in the background shows the banner, in the phone's language | | |
| A wake after the app was force-quit shows the banner | | |
| A wake while the app is open shows nothing intrusive and loses no state | | |
| Tapping the banner on a running app opens the waiting approvals, after unlock | | |
| Tapping the banner on an app that was not running opens the waiting approvals, after unlock | | |
| Turn notifications off: the next wake does not arrive | | |
| Deny the permission: the app works as before and nothing registers | | |

Record per-step timings and the wallet head with the result. The
rows are run on the build that ships (from TestFlight and Play internal
testing). A rehearsal build made locally uses the dedicated test bundle id,
never the store app's: installing over the store app keeps its data and takes
over its push registration.

## Real lock and unlock (`lock-probe`) — every release gate, both platforms

Locking shuts the wallet's agent down and drops every identity's in-memory
keys; unlocking restarts it or builds a new one. A build that does not hand
that agent to the VTA link still looks fine, and the persona's inbox is no
longer picked up until the app is killed. Every other run relaunches the app,
which builds everything fresh and hides this, so the gate runs a real lock:

```sh
PLATFORM=ios UDID=<sim udid> APPIUM_PORT=4761 \
  MEDIATOR_LOG=~/vti-stack/logs/mediator.log PERSONA_MATCH=<persona DID's SCID> \
  npm run lock-probe
```

The phone must already be linked, with a persona. The probe unlocks, sends the
app to the background for `BACKGROUND_S` (330 s, past the default 5-minute
auto-lock), checks the PIN screen came back, unlocks, and stays for
`LINGER_S` (90 s). With the lab mediator's log it decides:
`LOCK_PROBE PASS` when the persona picks up within `PICKUP_S` (30 s) of the
unlock, and it lists the persona's mediator events one per line, each with its
own time. On the Farm (no log on this machine) it prints the marks and
`UNDECIDED`; read the mediator's log for the window after `UNLOCKED`.
Exit: 0 pass, 2 did not lock, 3 no pickup, 4 undecided, 1 the run failed.

## Troubleshooting

- **Isolating the witness-connect step**: `node debug-witness-connect.js` (run
  from `e2e/`) drives a single Android device through fresh install → onboard →
  connect-to-witness and confirms the "connected to witness" banner. No second
  device or biometrics needed, so it cheaply isolates witness connectivity from
  the rest of the witnessed flow. Diagnostic tool only — not part of the
  maintained suite.
- **Witness fails immediately with "port N is already in use by another
  process on this machine (not one this harness started or can
  identify/kill…)"**: something outside the harness's control already holds
  `WITNESS_PORT`/`WITNESS_WEB_PORT` (default 9002/9003) — possibly invisible
  to `lsof` (e.g. a process this user can't enumerate; `ss -ltn` will still
  show it LISTENing). Pick different ports:
  `WITNESS_PORT=9202 WITNESS_WEB_PORT=9203 yarn e2e:vrc:witnessed:android-only`.
  This check runs before the tunnel or witness process even start, specifically
  so this shows up in seconds instead of as a confusing `EADDRINUSE` stack
  trace at the bottom of the witness's full startup banner ~15s in.
- **Real device: "Unable to launch WebDriverAgent … xcodebuild failed with
  code 65"**: WDA has never been provisioned for the team on this machine
  (appium doesn't pass `-allowProvisioningUpdates`). Prime it once:

```bash
cd ~/.appium/node_modules/appium-xcuitest-driver/node_modules/appium-webdriveragent
xcodebuild -project WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \
  -destination "id=<IPHONE_UDID>" DEVELOPMENT_TEAM=947XHQ9DVC \
  PRODUCT_BUNDLE_IDENTIFIER=asml.bkc.harvard.WebDriverAgentRunner \
  -allowProvisioningUpdates build-for-testing
```

- **Every Android tap is ~10s apart**: the `waitForIdleTimeout` setting in
  `lib/config.js` should prevent this; if you're overriding caps, keep it.
- **iOS Scan screen comes up blank**: known simulator flake; the flows retry
  by backing out and re-entering.
- **"Open settings" lands on the Settings root on an iOS simulator**: the
  simulator is not a valid surface for `Linking.openSettings()`. On iOS 26.3
  simulators it opened the Settings root, both with Settings cold and already
  running, though Keyring's own page existed (Settings → Apps → Keyring), and
  `simctl openurl <udid> app-settings:` is refused (LSApplicationWorkspaceErrorDomain
  115). On a real iPhone the same button lands on Keyring's own page (checked on
  a TestFlight build, 2026-10-26). Check any "Open settings" behaviour on a device;
  a simulator run can prove only that the button opens Settings.
- **Wallet locks mid-test**: expected — flows call `unlockIfLocked` between
  polls (5-minute inactivity lock).
- **`could not read invitation URL`**: the invitation text is exposed via a
  `__DEV__`-only element — make sure you're using Debug builds, not Release
  (a release build can only be wallet B — `E2E_IOS_FIRST=1` when the iPhone
  is the debug build).
- **Real device: "Unable to start WebDriverAgent session … XCTDaemonErrorDomain
  Code=41 Not authorized for performing UI testing actions"**: the iPhone's
  UI-automation authorization dropped (seen after a re-plug). Unlock the phone,
  toggle Settings → Developer → *Enable UI Automation* off and on, and start a
  fresh `appium` (a long-running server keeps a dead WDA handle).
- **Android app dies at launch on a slow phone, no JS error**: check
  `adb logcat -d | grep FATAL` — a native module's lifecycle race (the
  `react-native-volume-manager` one is patched) shows up here, not in Metro.
- **`app/.env`'s `MEDIATOR_URL`/`MAILBOX_MEDIATOR_DID` changed but the app still
  talks to the old mediator**: `react-native-config` bakes these into the
  native Android `BuildConfig` at **Gradle build time**, not the JS bundle —
  a Metro restart does nothing for them. Rebuild after any `yarn mediator`
  restart: `cd app/android && ./gradlew :app:assembleDebug`.
- **A real-device tap or retry loop behaves strangely** — a `.click()`
  reports success but nothing happens, a toggle row's own retry closes what
  it just opened, or a wait loop times out even though the device visibly
  succeeded: see
  [`docs/E2E_REAL_DEVICE_FLAKINESS.md`](../docs/E2E_REAL_DEVICE_FLAKINESS.md)
  for three patterns hit getting `yarn e2e:vrc:devices:android-only:didcomm-v2`
  to a clean pass, how each was diagnosed, and the fix (`tapTestIdByCoordinates`,
  `setAutoLockNever`'s collapsed-check, the `dismissVrcConfirmationOverlayIfPresent`
  checks in `assertVrcReceived`/`acceptRelationshipProposalIfPrompted`/
  `openContactDetail`/`returnToContacts`).
