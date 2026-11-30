#!/usr/bin/env bash
# The P1 lab's rooms: five rooms in the lab community, at named tiers and with the
# lab's agents setting, for the P1 lab sheet (docs/status/agent-connect-p1-lab-sheet.md,
# "Lab setup", "Community and rooms"; plan §7.17; backlog 4, part 3 L-ROOMS).
# Run after up.sh and community-setup.sh.
#
#   ./rooms-setup.sh              check, then find or create the rooms; write $STACK_DIR/rooms.json
#   ./rooms-setup.sh --prepare    also turn community rooms on first (see "Prepare" below)
#   ./rooms-setup.sh --dry-run    the checks and the plan only; contacts nothing, writes nothing
#
# The rooms (each one the community owns, `vtc/rooms/community/create`):
#
#   slot                 tier        agents       rows
#   open-allowed         open        allowed      L1 to L8, L10, L13, L14 run here
#   attributed-allowed   attributed  allowed      the tierNotSupported refusal (Rule A)
#   private              private     allowed      the private refusal
#   open-not-allowed     open        notAllowed   "The owner of this room doesn't allow agents."
#   open-not-stated      open        (none)       "This room's owner hasn't said that agents are allowed."
#
# The private room is `allowed` and the two setting rooms are `open`, so each refusal
# has one cause: the tier, or the setting.
#
# rooms.json gives each room's slot, id (`roomId`), tier and `agents` (allowed,
# notAllowed, or null for not stated), and whether this run made it or found it.
#
# Fixture deviations (also in README.md, "Rooms for the P1 lab"):
#
#   1. A private room needs a `rooms` policy that allows one. The VTC's shipped
#      default refuses `private` (`private-tier-not-enabled`), for the community's
#      own rooms too. Before it creates the private room, this script uploads and
#      activates rooms-lab-policy.rego: the default with `private` allowed. It
#      stays active, so the lab's members may then create private rooms too.
#   2. The `agents` setting is not the room-record member the sheet names. No VTI
#      record carries an `agents` member (VTI-Q31, plan §3.8), so nothing can be
#      written there. The lab records it in three places instead:
#        - in rooms.json;
#        - as a tag (`agents-allowed`, `agents-notallowed`, `agents-notstated`),
#          which only administrators see;
#        - as a plain line in the room's description, which members read in the
#          room's profile.
#      Keyring reads none of these. Its port (connected-agents services.ts,
#      `communitySetting`) answers "not stated" for every room today. So in the
#      app every room reads "not stated" until that port reads a source.
#
# Not done here (the lab lane's steps): offering members a place in the rooms
# (`cnm rooms members add`), and the owner's and the second member's acceptance.
#
# Prepare (--prepare; idempotent). These are the upstream steps that turn
# community rooms on (VTI docs/03-vtc/community-rooms.md, "Turn it on"). up.sh
# does not do them. All three stay inside the lab:
#   - add `[rooms.community] context = "vtc"` to $STACK_DIR/vtc/config.toml
#     (and `vta_context = "vtc"` if it is missing);
#   - at the community VTA (pnm profile $STACK_DIR/pnm-community), give the VTC's
#     DID an `initiator` entry in context `vtc`, with key-mint, credential-write,
#     vault-write, room-open and external-auth-use (`pnm acl create`, or
#     `acl change-role` and `acl update` when the VTC already has an entry);
#   - restart the lab VTC, from $STACK_DIR as up.sh starts it.
# It stops only a VTC this stack started: before it changes anything, it reads
# the working directory of whatever listens on :8200 (lsof, or /proc on Linux).
# When that is not $STACK_DIR, or cannot be read, it refuses and names the PID.
# The live shared stack's VTC listens on the same port, and preflight cannot
# tell whose a port is on macOS, so this check is the one that holds there.
#
# A create needs the admin's passkey gesture, bound to that one request. The VTC
# asks for it (operation-bound step-up). The script prints the console link and
# waits for the answer, so run it at a terminal. A re-run finds each room again
# by its tag and asks for nothing. The admin is the one in
# $STACK_DIR/vtc-admin-credential.json (community-setup.sh). It needs a passkey
# at the lab community first (README, "The admin portal").
#
# Lab only. It runs preflight.sh's checks first. It refuses LAB_ALLOW_LIVE_DOMAINS=1
# (the live shared stack's override). It refuses a stack.env whose VTC is not the
# lab ngrok.yml's own `vtc` host, so it talks only to this lab's VTC: never the
# live shared stack, never the Farm. Everything it writes or changes is in the lab:
#   - $STACK_DIR/rooms.json;
#   - the five rooms, in the lab community;
#   - the lab `rooms` policy, uploaded and activated there (only when the private
#     room is missing and that policy is not already active);
#   - with --prepare: the lab VTC's config, the VTC's `initiator` entry at the
#     lab's community VTA, and a restart of the lab VTC.
#
# STACK_DIR is required: unset, it refuses (up.sh's default, ~/vti-stack, is the
# live shared stack's directory). VTI_SRC as up.sh. PNM_BIN defaults to
# $STACK_DIR/bin/pnm, the lab's own signed pnm, and is exported so preflight checks
# that one. And preflight's env.
# `./test-rooms-setup.sh` tests it offline.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
if [ -z "${STACK_DIR:-}" ]; then
  echo "rooms-setup: refusing: STACK_DIR is not set. Set it to the lab stack's directory (up.sh's default, ~/vti-stack, is the live shared stack's)." >&2
  exit 2
fi
VTI_SRC="${VTI_SRC:-$HOME/Documents/vti-main}"
PNM_BIN="${PNM_BIN:-$STACK_DIR/bin/pnm}"
# Exported, so preflight.sh checks this pnm, not its own default ($HOME/vti-stack/bin/pnm).
export PNM_BIN
VTC_BIN="$VTI_SRC/target/debug/vtc"
REF20="$REPO/tsp-reference/ref-20-local-vetting"
CRED="$STACK_DIR/vtc-admin-credential.json"
VTC_CONFIG="$STACK_DIR/vtc/config.toml"
OUT="$STACK_DIR/rooms.json"
POLICY="$HERE/rooms-lab-policy.rego"
CAPS="key-mint,credential-write,vault-write,room-open,external-auth-use"

PREPARE=0 DRY=0
for a in "$@"; do
  case "$a" in
    --prepare) PREPARE=1 ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $a (see --help)" >&2; exit 64 ;;
  esac
done

log() { printf '\n\033[1m==> %s\033[0m\n' "$1"; }
die() { echo "rooms-setup: $*" >&2; exit "${RC:-1}"; }

# ---- the lab, and only the lab --------------------------------------------
if [ "${LAB_ALLOW_LIVE_DOMAINS:-}" = "1" ]; then
  RC=2 die "refusing: LAB_ALLOW_LIVE_DOMAINS=1 is the live shared stack's override, and this script never runs against that stack. Unset it and use the lab's own ngrok.yml (README, 'ngrok with your own account')."
fi

log "preflight"
if ! "$HERE/preflight.sh"; then
  die "preflight failed; nothing was contacted or written"
fi

[ -f "$STACK_DIR/stack.env" ] || die "no $STACK_DIR/stack.env: run ./up.sh first"
VTC_URL="" VTC_DID=""
# shellcheck disable=SC1091
source "$STACK_DIR/stack.env"
if [ -z "$VTC_URL" ] || [ -z "$VTC_DID" ]; then
  die "$STACK_DIR/stack.env names no VTC_URL or VTC_DID: run ./up.sh again"
fi

# The VTC must be the one the lab's own ngrok.yml names. preflight has already
# refused a keyring-vti-* host in that file; this refuses a stack.env pointing
# anywhere else (the live stack, the Farm, a stale stack).
LAB_VTC_HOST=$("$HERE/ngrok-lab-config.sh" --hosts "$STACK_DIR/ngrok.yml" | sed -n 's/^VTC_HOST=//p')
VTC_HOST=$(printf '%s' "$VTC_URL" | sed -E 's#^https://([^/:]+).*#\1#')
case "$VTC_URL" in https://*) ;; *) die "VTC_URL $VTC_URL is not https" ;; esac
case "$VTC_HOST" in
  keyring-vti-*.ngrok.app) RC=2 die "refusing $VTC_HOST: keyring-vti-*.ngrok.app is the live shared stack" ;;
esac
if [ -z "$LAB_VTC_HOST" ] || [ "$VTC_HOST" != "$LAB_VTC_HOST" ]; then
  RC=2 die "refusing: stack.env's VTC is $VTC_HOST, but the lab ngrok.yml's vtc host is ${LAB_VTC_HOST:-unset}. This script talks only to the lab's own VTC."
fi
BASE="https://$VTC_HOST/v1"
echo "  lab VTC $VTC_DID at $BASE"

missing=()
[ -s "$CRED" ] || missing+=("$CRED (run ./community-setup.sh)")
command -v node >/dev/null || missing+=("node on PATH")
[ -d "$REF20/node_modules" ] || missing+=("$REF20/node_modules (npm ci there)")
[ -f "$VTC_CONFIG" ] || missing+=("$VTC_CONFIG (run ./up.sh)")

rooms_on() { [ -f "$VTC_CONFIG" ] && grep -q '^\[rooms\.community\]' "$VTC_CONFIG"; }

if [ "$DRY" = 1 ]; then
  log "dry run: nothing is contacted or written"
  # The +-form: macOS's bash 3.2 calls an empty array unbound under `set -u`.
  for m in ${missing[@]+"${missing[@]}"}; do echo "  missing: $m"; done
  if rooms_on; then echo "  community rooms: on ($VTC_CONFIG has [rooms.community])"
  else echo "  community rooms: off; --prepare would add [rooms.community] to $VTC_CONFIG, give $VTC_DID an initiator entry at the community VTA ($CAPS) and restart the VTC"; fi
  echo "  would find (by tag) or create, in $VTC_DID:"
  echo "    open-allowed        open        agents allowed"
  echo "    attributed-allowed  attributed  agents allowed"
  echo "    private             private     agents allowed   (activates rooms-lab-policy.rego first if missing)"
  echo "    open-not-allowed    open        agents notAllowed"
  echo "    open-not-stated     open        agents not stated"
  echo "  and write $OUT"
  exit 0
fi

[ "${#missing[@]}" = 0 ] || die "missing: ${missing[*]}"

# ---- prepare ----------------------------------------------------------------
listener_pid() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true; }

# A process's working directory, physical: lsof's cwd entry (macOS and Linux),
# else /proc. Empty when neither can tell.
pid_cwd() {
  local cwd
  cwd=$(lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1 || true)
  [ -n "$cwd" ] || cwd=$(readlink "/proc/$1/cwd" 2>/dev/null || true)
  [ -n "$cwd" ] || return 0
  (cd "$cwd" 2>/dev/null && pwd -P) || printf '%s\n' "$cwd"
}

# Refuse unless whatever listens on :port was started from $STACK_DIR. The live
# shared stack's VTC runs the same command line on the same port, so only its
# working directory tells the two apart.
require_ours() {
  local port=$1 pid cwd stack
  pid=$(listener_pid "$port")
  [ -n "$pid" ] || return 0
  stack=$(cd "$STACK_DIR" && pwd -P)
  cwd=$(pid_cwd "$pid")
  if [ "$cwd" != "$stack" ]; then
    RC=2 die "refusing: :$port is held by pid $pid ($(ps -o comm= -p "$pid" 2>/dev/null || echo '?')), whose working directory is ${cwd:-unknown}, not $STACK_DIR. It is not this lab's VTC (the live shared stack's listens on :$port too), so it is not stopped. Nothing was changed. Stop it yourself if it is yours."
  fi
}

# Stop the lab VTC and wait for its port to free (community-setup.sh's
# stop_and_wait), after checking again that it is this stack's.
stop_and_wait() {
  local port=$1 pid
  require_ours "$port"
  pid=$(listener_pid "$port")
  [ -n "$pid" ] || return 0
  kill "$pid" 2>/dev/null || return 0
  for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || return 0; sleep 1; done
  kill -9 "$pid" 2>/dev/null || true
  sleep 2
}

pnm_community() { PNM_HOME="$STACK_DIR/pnm-community" PNM_VTA=community "$PNM_BIN" "$@"; }

if [ "$PREPARE" = 1 ]; then
  log "prepare: community rooms on the lab VTC"
  [ -x "$VTC_BIN" ] || die "no $VTC_BIN"
  [ -x "$PNM_BIN" ] || die "no $PNM_BIN"
  require_ours 8200
  changed=0
  if ! grep -q '^vta_context' "$VTC_CONFIG"; then
    # A top-level key has to come before the first table.
    { printf 'vta_context = "vtc"\n'; cat "$VTC_CONFIG"; } > "$VTC_CONFIG.rooms-setup.tmp"
    cat "$VTC_CONFIG.rooms-setup.tmp" > "$VTC_CONFIG" && rm -f "$VTC_CONFIG.rooms-setup.tmp"
    echo "  added vta_context = \"vtc\""; changed=1
  fi
  if ! rooms_on; then
    printf '\n[rooms.community]\ncontext = "vtc"\n' >> "$VTC_CONFIG"
    echo "  added [rooms.community] context = \"vtc\""; changed=1
  else
    echo "  [rooms.community] already present"
  fi
  # The VTC's entry at the community VTA (online; pnm drives the running VTA).
  # A freshly built or re-signed pnm may first wait on a macOS Keychain dialog.
  echo "  asking the community VTA through $PNM_BIN (if nothing happens, look for a Keychain dialog)"
  # The create's stderr is kept back: it fails, as expected, when the VTC already has an entry.
  if create_err=$(pnm_community acl create --did "$VTC_DID" \
       --role initiator --contexts vtc --capabilities "$CAPS" --label "community (rooms, P1 lab)" 2>&1 >/dev/null); then
    echo "  created the VTC's initiator entry at the community VTA"
  else
    # An entry exists already (vtc setup's `application` one): change it in place.
    pnm_community acl change-role --did "$VTC_DID" --from application --to initiator >/dev/null 2>&1 || true
    if pnm_community acl update "$VTC_DID" --capabilities "$CAPS" >/dev/null; then
      echo "  updated the VTC's entry at the community VTA to initiator ($CAPS)"
    else
      echo "  acl create said: ${create_err:-nothing}" >&2
      die "could not create or update the VTC's entry at the community VTA; check with: PNM_HOME=$STACK_DIR/pnm-community PNM_VTA=community $PNM_BIN acl list --context vtc --direction any"
    fi
  fi
  if [ "$changed" = 1 ]; then
    stop_and_wait 8200
    # As up.sh and restart.sh start it: from $STACK_DIR, so the check above knows it next time.
    mkdir -p "$STACK_DIR/logs"
    (cd "$STACK_DIR" && nohup "$VTC_BIN" --config vtc/config.toml > logs/vtc.log 2>&1 &)
    sleep "${ROOMS_SETUP_VTC_WAIT:-12}"
    echo "  restarted the lab VTC"
  fi
elif ! rooms_on; then
  die "community rooms are off on the lab VTC ($VTC_CONFIG has no [rooms.community]). Run ./rooms-setup.sh --prepare (see --help)."
fi

# ---- the rooms --------------------------------------------------------------
log "the P1 lab rooms in $VTC_DID"
node "$HERE/rooms-setup.mjs" "$BASE" "$VTC_DID" "$CRED" "$OUT" "$POLICY"
