#!/bin/bash
# demo-reset.sh: reset the "schools + class room + AI agent Tutor" demo to a clean start between takes,
# without reinstalling Keyring on the phone. Plain bash 3.2 (macOS). See README.md beside this file.
#
#   ./demo-reset.sh                  DRY RUN: print what a reset would do, then the readiness check (changes nothing)
#   ./demo-reset.sh --yes            do the reset: stop the two school sites, move Tutor's local state to a dated
#                                    backup, restart the sites with fresh visit folders, print the phone checklist
#   ./demo-reset.sh --check          readiness check only (read-only)
#   ./demo-reset.sh --vta-report     print the leftover-entry report and the pnm commands to run yourself
#   ./demo-reset.sh --restore STAMP [--force] [--yes]
#                                    put a backup back (dry run without --yes; refuses over a live folder
#                                    unless --force, which moves the live folder aside first, never deletes)
#
# Safety: never deletes (moves to dated backups); never touches ~/Downloads; never prints the plugin state's file
# contents, keys or tokens; contacts nothing but the two sites on 127.0.0.1 (:8788 and :8789 unless set below);
# never writes to a VTA or Farm agent; never stops Claude Code or the plugin's `serve`.
#
# Each of these may be set in the environment; unset, it is as shown (the folders under $HOME):
#   DEMO_PLUGIN          the plugin binary                 ~/.cargo/bin/vta-agent-memory
#   DEMO_SITE_DIR        the school site code              ~/Documents/keyring-video-assets/school-site-form-1206/hcp-site
#   DEMO_RUNS            run folders and LAST-RESET        ~/Documents/keyring-video-assets/demo-reset/runs
#   DEMO_STATE_A, DEMO_STATE_B   the plugin state folders  ~/Library/Application Support/vta-agent-memory, ~/.config/...
#   DEMO_LINCOLN_PORT, DEMO_RIVERSIDE_PORT                 8788, 8789
#   DEMO_SWAP_WARN_MB, DEMO_DISK_WARN_GB, DEMO_DISK_FAIL_GB   8192, 20, 5
#   DEMO_MATCH_BIN_PATH=1   count only processes run as DEMO_PLUGIN's own path as Tutor (default: any vta-agent-memory)

set -u
umask 077   # visit folders hold each site visit's own HCP identity (VTI_SECURE_STORE=file): owner-only

# The run folders hold each visit's own keys: by default they stay where they always were, outside any repository.
RUNS="${DEMO_RUNS:-$HOME/Documents/keyring-video-assets/demo-reset/runs}"
BIN="${DEMO_PLUGIN:-$HOME/.cargo/bin/vta-agent-memory}"
SITE_DIR="${DEMO_SITE_DIR:-$HOME/Documents/keyring-video-assets/school-site-form-1206/hcp-site}"
# The mediator the sites' one-scan code uses (from school-site-form-1206/schools-start.sh).
MEDIATOR_DID='did:webvh:QmVeszezSFYBaALnaTpwAasz7C29Hgah7U6EeQWyazBUq5:dids.ic3.dev:ic3-mediator'
STATE_A="${DEMO_STATE_A:-$HOME/Library/Application Support/vta-agent-memory}"
STATE_B="${DEMO_STATE_B:-$HOME/.config/vta-agent-memory}"
LINCOLN_PORT="${DEMO_LINCOLN_PORT:-8788}"
RIVERSIDE_PORT="${DEMO_RIVERSIDE_PORT:-8789}"
LINCOLN_TITLE="Lincoln High School · Enroll"
RIVERSIDE_TITLE="Riverside STEM Academy · Enroll"
SWAP_WARN_MB="${DEMO_SWAP_WARN_MB:-8192}"
DISK_WARN_GB="${DEMO_DISK_WARN_GB:-20}"
DISK_FAIL_GB="${DEMO_DISK_FAIL_GB:-5}"

MODE=reset; YES=0; FORCE=0; RSTAMP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) YES=1 ;;
    --check) MODE=check ;;
    --vta-report) MODE=vta-report ;;
    --restore) MODE=restore; shift; RSTAMP="${1:-}"
      [ -n "$RSTAMP" ] || { echo "--restore needs a stamp (see: ls runs/ or the backup folder names)"; exit 2; } ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1 (try --help)"; exit 2 ;;
  esac
  shift
done

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NOW_EPOCH="$(date +%s)"

# ---------- helpers
NFAIL=0; NWARN=0
pass() { echo "PASS  $*"; }
warn() { echo "WARN  $*"; NWARN=$((NWARN+1)); }
fail() { echo "FAIL  $*"; NFAIL=$((NFAIL+1)); }
info() { echo "      $*"; }
head1() { echo; echo "== $*"; }
# do_or_say "what" cmd args...: run it with --yes, otherwise print it.
do_or_say() {
  local what="$1"; shift
  if [ "$YES" = 1 ]; then echo "  doing: $what"; "$@"; else echo "  would: $what"; fi
}
# Start time of a pid as epoch seconds (empty if gone).
pid_start() {
  local s; s="$(LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null)"; [ -n "$s" ] || return 0
  set -- $s
  LC_ALL=C date -j -f "%a %b %d %T %Y" "$1 $2 $3 $4 $5" +%s 2>/dev/null
}
pid_cmd() { ps -o command= -p "$1" 2>/dev/null | cut -c1-110; }
# Tutor-side plugin processes: anything run as vta-agent-memory except a school visit's `hcp` CLI. "pid command".
tutor_procs() {
  ps -axo pid=,command= | awk -v only="${DEMO_MATCH_BIN_PATH:-0}" -v bin="$BIN" \
    '{ n=$2; sub(".*/", "", n); if (n == "vta-agent-memory" && $3 != "hcp" && (only != "1" || $2 == bin)) print }'
}
listener_pid() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1; }
site_title() {
  curl -s -m 3 "http://127.0.0.1:$1/" 2>/dev/null | grep -o -E '<title>[^<]*</title>' | head -1 | sed -E 's#</?title>##g'
}
mtime_of() { stat -f '%Sm' -t '%Y-%m-%d %H:%M' "$1" 2>/dev/null; }
read_last_reset() {  # sets LR_STAMP and LR_EPOCH from runs/LAST-RESET (empty if none)
  LR_STAMP=""; LR_EPOCH=""
  [ -f "$RUNS/LAST-RESET" ] && read -r LR_STAMP LR_EPOCH < "$RUNS/LAST-RESET"
  return 0
}

# ---------- 5. readiness check (read-only)
readiness_check() {
  head1 "Readiness check $(date -u +%FT%TZ) (read-only)"
  NFAIL=0; NWARN=0
  read_last_reset
  if [ -n "$LR_STAMP" ]; then info "last reset by this script: $LR_STAMP"; else info "no reset recorded by this script yet"; fi

  # The school site's own code loads (2026-12-06: the saved copy lacked ../lib/hcpCli.mjs, and both sites died at start)
  local loadout
  if loadout="$(cd "$SITE_DIR" 2>/dev/null && node --input-type=module -e 'await import("./session.mjs"); await import("./page.mjs")' 2>&1)"; then
    pass "school site code loads ($SITE_DIR)"
  else
    fail "school site code does not load: $(printf '%s' "$loadout" | grep -m1 -E 'Error|Cannot' | cut -c1-160)"
  fi
  # Plugin binary
  if [ -x "$BIN" ]; then
    local v; v="$("$BIN" --version 2>/dev/null)"
    if [ -n "$v" ]; then pass "plugin: $v at $BIN (installed $(mtime_of "$BIN"))"
    else fail "plugin at $BIN does not answer --version"; fi
    if [ -n "${DEMO_EXPECT_VERSION:-}" ] && [ "$v" != "$DEMO_EXPECT_VERSION" ]; then
      fail "plugin version is '$v', expected '$DEMO_EXPECT_VERSION'"; fi
  else
    fail "plugin not found at $BIN"
  fi

  # School sites
  local p want t pid rec
  for p in $LINCOLN_PORT $RIVERSIDE_PORT; do
    if [ "$p" = "$LINCOLN_PORT" ]; then want="$LINCOLN_TITLE"; else want="$RIVERSIDE_TITLE"; fi
    t="$(site_title "$p")"
    if [ -z "$t" ]; then fail "site :$p is not answering (http://127.0.0.1:$p/)"; continue; fi
    if [ "$t" = "$want" ]; then pass "site :$p answers: $t"; else warn "site :$p answers with an unexpected title: '$t' (expected '$want')"; fi
    pid="$(listener_pid "$p")"; rec=""
    [ -n "$LR_STAMP" ] && [ -f "$RUNS/$LR_STAMP/sites.pids" ] && rec="$(awk -v p="$p" '$1 == p { print $2 }' "$RUNS/$LR_STAMP/sites.pids")"
    if [ -n "$rec" ] && [ "$pid" = "$rec" ]; then pass "site :$p was started by the last reset (fresh visit folder)"
    else warn "site :$p (pid ${pid:-?}) was not started by the last reset: its old visit folders carry over"; fi
  done

  # Stray plugin state
  local d n old
  for d in "$STATE_A" "$STATE_B"; do
    if [ ! -e "$d" ]; then pass "no plugin state at $d (the next pair starts clean)"; continue; fi
    n="$(find "$d" -type f 2>/dev/null | wc -l | tr -d ' ')"
    if [ -n "$LR_EPOCH" ]; then
      old="$(find "$d" -type f ! -newer "$RUNS/LAST-RESET" 2>/dev/null | wc -l | tr -d ' ')"
      if [ "$old" = 0 ]; then pass "plugin state at $d is all from after the reset ($n files: this take's pairing)"
      else fail "stray plugin state at $d: $old of $n files are older than the last reset (a restore, or a reset that did not run)"; fi
    else
      fail "plugin state at $d holds $n files from earlier work (last change $(mtime_of "$d")): run the reset for a fresh take"
    fi
  done

  # Tutor sessions (Claude Code: main session + room session). Never the daemon.
  local line cmd st main=0 room=0 any=0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    pid="${line%% *}"; cmd="$(pid_cmd "$pid")"; st="$(pid_start "$pid")"; any=1
    case "$cmd" in
      *" daemon"*) fail "the headless daemon is running (pid $pid). Tutor runs under serve in Claude Code, never daemon: stop it in its own terminal"; continue ;;
    esac
    case "$cmd" in *"serve --room"*|*"room-session"*) room=1 ;; *serve*|*vta-agent-memory) main=1 ;; esac
    if [ -n "$LR_EPOCH" ] && [ -n "$st" ] && [ "$st" -lt "$LR_EPOCH" ]; then
      fail "Tutor process $pid started BEFORE the reset: close that terminal and start it again ($cmd)"
    elif [ -n "$LR_EPOCH" ]; then
      pass "Tutor process $pid started after the reset ($cmd)"
    else
      warn "Tutor process $pid is running, started $(LC_ALL=C ps -o lstart= -p "$pid" | sed 's/ *$//') ($cmd)"
    fi
  done <<EOF
$(tutor_procs)
EOF
  if [ "$any" = 0 ]; then warn "no Tutor session running yet (pair, then start the main session and the room session in Claude Code)"
  else
    [ "$main" = 1 ] && pass "main session serve: running" || warn "main session serve: not found"
    [ "$room" = 1 ] && pass "room session: running" || warn "room session: not found"
  fi

  # The Mac
  local used usedmb availkb availgb
  used="$(sysctl -n vm.swapusage 2>/dev/null | awk '{ for (i=1;i<=NF;i++) if ($i=="used") print $(i+2) }')"
  usedmb="$(echo "$used" | sed -E 's/M$//; s/\..*//')"
  if [ -n "$usedmb" ] && [ "$usedmb" -gt "$SWAP_WARN_MB" ] 2>/dev/null; then
    warn "swap used $used (over $SWAP_WARN_MB M): close what you don't need before recording"
  else pass "swap used ${used:-?}"; fi
  availkb="$(df -k "$HOME" | awk 'NR==2 { print $4 }')"; availgb=$((availkb / 1048576))
  if [ "$availgb" -lt "$DISK_FAIL_GB" ]; then fail "disk free ${availgb} GB (under $DISK_FAIL_GB GB)"
  elif [ "$availgb" -lt "$DISK_WARN_GB" ]; then warn "disk free ${availgb} GB (under $DISK_WARN_GB GB; recordings are large)"
  else pass "disk free ${availgb} GB"; fi

  echo
  if [ "$NFAIL" = 0 ]; then echo "READY  ($NWARN warning(s))"; else echo "NOT READY  ($NFAIL fail, $NWARN warning(s)): fix the FAIL lines"; fi
  [ "$NFAIL" = 0 ]
}

# ---------- 4. phone checklist
phone_checklist() {
  head1 "On the phone (Keyring), before the take"
  cat <<'EOF'
  1. DON'T reinstall Keyring. A reinstall gives the phone a new admin DID, and then the VTA's
     `[hcp] management_client` line has to be changed and the VTA restarted.
  2. AI agents -> Tutor -> Revoke (the earlier take's Tutor).
  3. AI agents -> Your profile -> Delete all notes, and Remove each school.
  4. Leave or archive the earlier demo room.
  5. If you make the room in the community console: set its profile to list members' names
     BEFORE adding Tutor:
       the community's room update task (update/0.5), listing kind,inReplyTo,writtenAt,memberProfile.
       (The pnm on this Mac has no "rooms profile set".) UNSOLVED upstream: the community's own VTA
       refuses the community's write of the room's settings, so others will see Tutor as "Member ...".
  6. Tutor runs under serve (Claude Code: the main session and the room session), never `daemon`.
EOF
}

# ---------- 1. stop the two school sites (node server.mjs on :8788/:8789) and their own visit CLIs
stop_sites() {
  head1 "1. Stop the school sites"
  local p pid cmd kids k kcmd i
  for p in $LINCOLN_PORT $RIVERSIDE_PORT; do
    pid="$(listener_pid "$p")"
    if [ -z "$pid" ]; then echo "  nothing listens on :$p"; continue; fi
    cmd="$(pid_cmd "$pid")"
    case "$cmd" in
      *node*server.mjs*) ;;
      *) echo "  :$p is held by something that is not a school site (pid $pid: $cmd). Not touching it."
         [ "$YES" = 1 ] && PORT_BLOCKED=1
         continue ;;
    esac
    kids=""
    for k in $(pgrep -P "$pid" 2>/dev/null); do
      kcmd="$(pid_cmd "$k")"
      case "$kcmd" in *vta-agent-memory\ hcp*) kids="$kids $k" ;; esac
    done
    do_or_say "stop site :$p (pid $pid: $cmd)${kids:+ and its visit CLI(s)$kids}" kill -TERM "$pid" $kids
    if [ "$YES" = 1 ]; then
      i=0; while kill -0 "$pid" 2>/dev/null && [ $i -lt 10 ]; do sleep 0.5; i=$((i+1)); done
      if kill -0 "$pid" 2>/dev/null; then echo "  still running after 5 s: KILL $pid"; kill -KILL "$pid" 2>/dev/null; fi
    fi
  done
  echo "  Claude Code and the plugin's serve are never stopped by this script."
  echo "  Close the Tutor terminals yourself (main session and room session) before --yes."
}

# ---------- 2. move Tutor's local state aside
move_state() {
  head1 "2. Fresh start for Tutor: move its local state to a dated backup (never deleted)"
  local d dest n any=0
  for d in "$STATE_A" "$STATE_B"; do
    [ -e "$d" ] || { echo "  not present: $d"; continue; }
    any=1
    dest="$d.demo-bak-$STAMP"
    if [ -e "$dest" ]; then echo "  backup name already taken: $dest. Stopping."; return 1; fi
    n="$(find "$d" -type f 2>/dev/null | wc -l | tr -d ' ')"
    do_or_say "move $d ($n files, last change $(mtime_of "$d"))  ->  $(basename "$dest")" mv "$d" "$dest"
    if [ "$YES" = 1 ]; then
      if [ -e "$d" ] || [ ! -d "$dest" ]; then echo "  the move did not land. Stopping."; return 1; fi
    fi
  done
  [ "$any" = 0 ] && echo "  nothing to move: the next pair already starts clean"
  echo "  Restore later with: $0 --restore $STAMP --yes"
  echo "  After this, the next pair has no saved config: it asks for your VTA's DID (--vta-did), or use --d63.
  The plugin also keeps the finished pairing in the macOS Keychain, which this reset does not touch:
  pair with --force (Keyring's shared command plus --force), or it stops with "already has a finished pairing"."
  return 0
}

# ---------- 3. restart the two sites with fresh visit folders
start_site() {  # port label name program initials color accent town fields purpose
  local port="$1" label="$2" run="$3"; shift 3
  mkdir -p "$run/$label-home"
  ( cd "$SITE_DIR" && exec env \
      SCHOOL_NAME="$1" SCHOOL_PROGRAM="$2" SCHOOL_INITIALS="$3" SCHOOL_COLOR="$4" SCHOOL_ACCENT="$5" \
      SCHOOL_TOWN="$6" SCHOOL_FIELDS="$7" SCHOOL_PURPOSE_TEXT="$8" SCHOOL_EXPIRES=7200 \
      HCP_SITE_PORT="$port" HCP_SITE_PLUGIN="$BIN" HCP_SITE_HOME="$run/$label-home" \
      HCP_SITE_MEDIATOR_DID="$MEDIATOR_DID" \
      nohup node server.mjs > "$run/$label.log" 2>&1 < /dev/null ) &
  echo "$port $!" >> "$run/sites.pids"
}
start_sites() {
  head1 "3. Restart the school sites with fresh visit folders"
  local run="$RUNS/$STAMP"
  echo "  site code:   $SITE_DIR"
  echo "  run folder:  $run  (logs, visit folders; holds each visit's own keys: don't share it)"
  echo "  plugin:      $BIN"
  if [ "$YES" != 1 ]; then
    echo "  would: start Lincoln High School on http://127.0.0.1:$LINCOLN_PORT/  (name, grade, courses)"
    echo "  would: start Riverside STEM Academy on http://127.0.0.1:$RIVERSIDE_PORT/  (name, grade, activities, awards)"
    return 0
  fi
  command -v node >/dev/null || { echo "  node is not on PATH. Not starting the sites."; return 1; }
  [ -f "$SITE_DIR/server.mjs" ] || { echo "  no server.mjs in $SITE_DIR. Not starting the sites."; return 1; }
  [ "${PORT_BLOCKED:-0}" = 1 ] && { echo "  a site port is held by another program (see step 1). Not starting the sites."; return 1; }
  mkdir -p "$run"
  start_site $LINCOLN_PORT lincoln "$run" \
    "Lincoln High School" "Transfer enrollment · Fall 2027" "LH" "#0b3d2e" "#f5c542" \
    "Lincoln, Massachusetts" "name,grade,courses" "Transfer enrollment: your name, grade and courses"
  start_site $RIVERSIDE_PORT riverside "$run" \
    "Riverside STEM Academy" "Summer Robotics Program · June 2027" "RS" "#1d3c78" "#7fd3f7" \
    "Riverside, Oregon" "name,grade,activities,awards" "Summer program application: your name, grade, activities and awards"
  local p t i ok=0
  for p in $LINCOLN_PORT $RIVERSIDE_PORT; do
    t=""; i=0
    while [ -z "$t" ] && [ $i -lt 20 ]; do sleep 0.5; t="$(site_title "$p")"; i=$((i+1)); done
    if [ -n "$t" ]; then echo "  up: http://127.0.0.1:$p/  ($t)"
    else echo "  NOT answering: http://127.0.0.1:$p/  (see its log in $run)"; ok=1; fi
  done
  return $ok
}

# ---------- 6. VTA report (prints only)
vta_report() {
  head1 "VTA cleanup report (between rehearsals, not every take). Prints only: contacts nothing, changes nothing."
  echo
  echo "Tutor state folders on this Mac: the live one, and a backup for each earlier pairing:"
  local parent base d h c live found=0 pair
  for pair in "$STATE_A" "$STATE_B"; do
    parent="$(dirname "$pair")"; base="$(basename "$pair")"
    [ -d "$parent" ] || continue
    for d in "$parent/$base"*; do
      [ -d "$d" ] || continue
      found=1
      h=""; c=""
      if [ -f "$d/connect-settings.json" ]; then
        h="$(plutil -extract handle raw -o - "$d/connect-settings.json" 2>/dev/null)"
        c="$(plutil -extract defaultMemory raw -o - "$d/connect-settings.json" 2>/dev/null)"
      fi
      live=""; [ "$d" = "$STATE_A" ] || [ "$d" = "$STATE_B" ] && live="  (LIVE: the current Tutor, keep its entry)"
      echo "  - $(basename "$d")  last change $(mtime_of "$d")  handle ${h:-?}  context ${c:-?}$live"
    done
  done
  [ "$found" = 0 ] && echo "  (none found)"
  cat <<'EOF'

What may be left on your VTA:
  - one application ACL entry per earlier Tutor pairing that was not revoked in Keyring
    (the agent's own DID, labelled with the name you gave it; usually scoped to its context above);
    `pair --force` removes the old entry itself, but a pairing from a moved-aside folder is not known
    to the plugin any more, so its entry stays until you remove it;
  - possibly a registered ai-agent device for each of those pairings;
  - school visits you approved and never revoked: Revoke in Keyring ends them.

Commands to run yourself (pnm, on this Mac; add `--vta <slug>` if you have more than one VTA set up):
  pnm acl list                          # every ACL entry you can see
  pnm acl list --full-display           # the same with full DIDs, to copy
  pnm acl list --context <context>      # only the entries for one agent's context (from the list above)
  pnm acl get <DID>                     # look at one entry before you remove it
  pnm acl delete <DID>                  # remove one leftover application entry
  pnm device list --service-kind ai-agent   # registered agent devices
  pnm device disable <DEVICE_ID>        # disable a leftover one (kept on record)

Never remove: your phone's admin entry (the one your VTA's `[hcp] management_client` names), your
own operator entry, or the current Tutor's entry (the LIVE folder above, if it is paired).
EOF
  if command -v pnm >/dev/null; then echo; echo "pnm on PATH: $(command -v pnm)"
  else echo; echo "pnm is not on PATH. On this Mac it has lived in ~/al-cargo/bin (and ~/.cargo/bin); it is built"
       echo "from the VTI repo (keyring-wallet/external/verifiable-trust-infrastructure)."; fi
}

# ---------- restore
restore() {
  head1 "Restore Tutor's state from backup $RSTAMP"
  local d bak aside any=0
  if [ "$YES" = 1 ] && [ -n "$(tutor_procs)" ]; then
    echo "  Tutor processes are running. Close the Tutor terminals first:"; tutor_procs | sed 's/^/    /' | cut -c1-120; return 1
  fi
  for d in "$STATE_A" "$STATE_B"; do
    bak="$d.demo-bak-$RSTAMP"
    [ -d "$bak" ] || continue
    any=1
    if [ -e "$d" ]; then
      if [ "$FORCE" != 1 ]; then echo "  refused: $d exists. Run again with --force to move it aside first."; return 1; fi
      aside="$d.demo-bak-$STAMP-pre-restore"
      do_or_say "move the live $d aside  ->  $(basename "$aside")" mv "$d" "$aside" || return 1
    fi
    do_or_say "move $(basename "$bak")  ->  $d" mv "$bak" "$d" || return 1
  done
  if [ "$any" = 0 ]; then echo "  no backup named *.demo-bak-$RSTAMP next to either state folder"; return 1; fi
  [ "$YES" = 1 ] && { mkdir -p "$RUNS"; echo "$RSTAMP $(date +%s)" > "$RUNS/LAST-RESTORE"; echo "  restored. Start the Tutor sessions again."; }
  [ "$YES" = 1 ] || echo "  (dry run: add --yes to do it)"
  return 0
}

# ---------- main
case "$MODE" in
  check) readiness_check; exit $? ;;
  vta-report) vta_report; exit 0 ;;
  restore) restore; exit $? ;;
esac

if [ "$YES" = 1 ]; then echo "demo-reset $STAMP: RESET"; else echo "demo-reset $STAMP: DRY RUN (nothing changes; add --yes to do it)"; fi

T="$(tutor_procs)"
if [ -n "$T" ]; then
  head1 "0. Tutor is still running"
  echo "$T" | while read -r pid rest; do echo "  pid $pid: $(pid_cmd "$pid")"; done
  if [ "$YES" = 1 ]; then
    echo "  Refusing: close the Tutor terminals (main session and room session) first, then run --yes again."
    echo "  (This script never stops Claude Code or serve.)"
    exit 1
  fi
  echo "  --yes would refuse while these run: close the Tutor terminals first."
fi

PORT_BLOCKED=0
stop_sites
move_state || { echo "Stopped before restarting the sites."; exit 1; }
if [ "$YES" = 1 ]; then mkdir -p "$RUNS/$STAMP"; echo "$STAMP $NOW_EPOCH" > "$RUNS/LAST-RESET"; touch "$RUNS/LAST-RESET"; fi
start_sites
phone_checklist
head1 "Then: pair Tutor again WITH --force, start Tutor, and run: $0 --check"
echo "  1. vta-agent-memory pair --force --vta-did <your VTA's DID> --granter-did <your phone's DID>   (Keyring's Share text, plus --force)"
echo "  2. In the folder where you added the plugin to Claude Code (not the plugin's own folder), the main session:"
echo "       claude --dangerously-load-development-channels plugin:vta-agent-memory@vta-agent-memory"
echo "     Plain 'claude' never receives Tutor's messages."
echo "  3. In a second terminal, the room session: vta-agent-memory room-session"
if [ "$YES" = 1 ]; then readiness_check; exit $?; fi
echo; echo "(Current state, for information: this is how a --check reads right now.)"
readiness_check
exit 0
