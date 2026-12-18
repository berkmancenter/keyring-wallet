#!/usr/bin/env bash
# One Android emulator per machine, started and stopped here and nowhere else.
#
#   scripts/emu.sh start <avd> [--port 5554] [--memory 2048] [-- <extra emulator args>]
#   scripts/emu.sh stop
#   scripts/emu.sh status        # exit 0: zero or one emulator, all accounted for
#   EMU_ALONGSIDE=<serial> scripts/emu.sh start <avd> --port N   # a second, beside <serial> only (see below)
#   scripts/emu.sh stop [<serial>]                                 # that emulator only; no serial: the first
#
# Why: on 2026-10-01 an Appium-launched emulator was SIGKILLed with Appium's
# process tree and the Mac then refused to boot any emulator (HVF error
# HV_NO_RESOURCES, even a 1 GB guest) until a restart. So:
#   - start refuses when any emulator is already running, or memory is short;
#   - stop asks the emulator to quit (`adb emu kill`), waits, then SIGTERM —
#     never SIGKILL — and stops adb's server only if no device is left;
#   - the e2e harness never launches one (e2e/lib/emulator.js pins sessions to
#     a running emulator's udid), and stopAppium() leaves emulators alone.
#
# EMU_ALONGSIDE=<serial>: a second emulator, for a leg that needs two phones at
# once (e2e/gate/legs/classroom.sh), with the same guards: only beside exactly
# that serial, which emu.sh started and still accounts for (a live pid file);
# the memory check counts both guests once, before the pair starts: the first
# start of a pair says so with EMU_PAIR=1 and needs the minimum plus both guests;
# the start beside it needs the minimum plus the new guest only, since the running
# one is already out of free+inactive (pressure-free and swap are checked on both
# starts, as on any); one pid file per serial, so `stop
# <serial>` stops that one and never the other; SIGTERM only, never SIGKILL;
# and `status` passes two emulators only when both are accounted for.
# Run `scripts/emu.sh status` at the start of every gate script.
#
# Thresholds (env): EMU_MIN_FREE_GB (macOS 3, Linux 8), EMU_MIN_PRESSURE_FREE
# (25 %), EMU_MAX_SWAP_GB (macOS 8, Linux 16). State: $EMU_STATE_DIR
# (~/.cache/keyring-e2e/emu).
#
# Linux (KVM): the same contract, plus what a headless host needs. Memory comes
# from /proc/meminfo (MemAvailable; "pressure-free" is MemAvailable/MemTotal;
# swap is SwapTotal - SwapFree — a shared Linux host keeps a few idle GB swapped
# out, hence the higher default ceiling). The emulator starts headless
# (-no-window -no-audio -no-boot-anim -gpu swiftshader_indirect; EMU_HEADLESS=0
# shows the window) and with explicit DNS servers, because the guest otherwise
# had no DNS on this host (2026-10-01: ping by IP worked, by name did not, so the
# app never reached its mediator). EMU_DNS_SERVERS (8.8.8.8,1.1.1.1; empty to
# leave the emulator's default). For a clean first lap: `start <avd> -- -wipe-data`.
set -u

OS=$(uname -s)
STATE_DIR=${EMU_STATE_DIR:-$HOME/.cache/keyring-e2e/emu}
PID_FILE=$STATE_DIR/emulator.pid
if [ "$OS" = Linux ]; then DEFAULT_SDK=$HOME/Android/Sdk; else DEFAULT_SDK=$HOME/Library/Android/sdk; fi
EMULATOR=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$DEFAULT_SDK}}/emulator/emulator
if [ "$OS" = Linux ]; then
  MIN_FREE_GB=${EMU_MIN_FREE_GB:-8}
  MAX_SWAP_GB=${EMU_MAX_SWAP_GB:-16}
else
  MIN_FREE_GB=${EMU_MIN_FREE_GB:-3}
  MAX_SWAP_GB=${EMU_MAX_SWAP_GB:-8}
fi
MIN_PRESSURE_FREE=${EMU_MIN_PRESSURE_FREE:-25}
DNS_SERVERS=${EMU_DNS_SERVERS-8.8.8.8,1.1.1.1}

die() { echo "emu.sh: $*" >&2; exit 1; }
alive() { [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null; }

# `adb devices` serials of running emulators, one per line.
adb_emulators() { adb devices 2>/dev/null | awk '$1 ~ /^emulator-[0-9]+$/ {print $1}'; }

# PIDs of emulator/qemu processes, whoever started them. Listing only.
emulator_pids() { pgrep -x emulator 2>/dev/null; pgrep -f '/qemu-system-' 2>/dev/null; }

# pid file: "<pid> <serial> <avd> <started-utc> [<guest memory MB>]". The first emulator's is emulator.pid; one
# started alongside it (EMU_ALONGSIDE) has its own, emulator-<port>.pid.
read_state_of() { [ -f "$1" ] && read -r S_PID S_SERIAL S_AVD S_AT S_MEM < "$1"; }
read_state() { read_state_of "$PID_FILE"; }
pid_file_for() { echo "$STATE_DIR/emulator-${1#emulator-}.pid"; }

# accounted <serial>: emu.sh's live pid for <serial> (its own pid file, or the first's when it is that serial), with
# S_* set from that file; fails when no live pid file names it.
accounted() {
  local f
  for f in "$(pid_file_for "$1")" "$PID_FILE"; do
    if read_state_of "$f" && [ "$S_SERIAL" = "$1" ] && alive "$S_PID"; then echo "$S_PID"; return 0; fi
  done
  return 1
}

memory_report_linux() {
  local total avail swap_total swap_free psi
  total=$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)
  avail=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
  swap_total=$(awk '/^SwapTotal:/ {print $2}' /proc/meminfo)
  swap_free=$(awk '/^SwapFree:/ {print $2}' /proc/meminfo)
  FREE_GB=$(( avail / 1048576 )); FREE_MB=$(( avail / 1024 ))
  PRESSURE_FREE=$(( avail * 100 / total ))
  SWAP_GB=$(( (swap_total - swap_free) / 1048576 ))
  psi=$(awk '/^some/ {print $3}' /proc/pressure/memory 2>/dev/null)
  echo "memory: available ${FREE_GB} GB (${PRESSURE_FREE}% of RAM), swap used ${SWAP_GB} GB${psi:+, PSI some $psi}"
}

memory_report() {
  [ "$OS" = Linux ] && { memory_report_linux; return; }
  local page free inactive pressure swap
  page=$(sysctl -n hw.pagesize)
  free=$(vm_stat | awk '/Pages free/ {gsub("\\.","",$3); print $3}')
  inactive=$(vm_stat | awk '/Pages inactive/ {gsub("\\.","",$3); print $3}')
  FREE_GB=$(( (free + inactive) * page / 1073741824 )); FREE_MB=$(( (free + inactive) * page / 1048576 ))
  pressure=$(memory_pressure 2>/dev/null | awk '/free percentage/ {gsub("%","",$NF); print $NF}')
  PRESSURE_FREE=${pressure:-0}
  swap=$(sysctl -n vm.swapusage | awk '{for (i=1;i<=NF;i++) if ($i=="used") print $(i+2)}')
  # "1234.50M" → whole GB
  SWAP_GB=$(awk -v s="$swap" 'BEGIN { n=s+0; if (s ~ /G$/) print int(n); else print int(n/1024) }')
  echo "memory: free+inactive ${FREE_GB} GB, pressure-free ${PRESSURE_FREE}%, swap used ${SWAP_GB} GB"
}

cmd_status() {
  local rc=0 serials pids f n s ours=""
  serials=$(adb_emulators | xargs)
  pids=$(emulator_pids | sort -u | xargs)
  for f in "$PID_FILE" "$STATE_DIR"/emulator-*.pid; do
    [ -f "$f" ] || continue
    read_state_of "$f" || continue
    if alive "$S_PID"; then echo "ours: $S_AVD as $S_SERIAL, pid $S_PID, since $S_AT"; ours="$ours $S_PID"
    else echo "stale pid file (pid $S_PID gone): $f"; fi
  done
  echo "adb emulators: ${serials:-none}"
  echo "emulator/qemu pids: ${pids:-none}"
  memory_report
  n=$(echo "$serials" | wc -w)
  if [ "$n" -gt 2 ]; then echo "NOT OK: more than two emulators"; rc=3
  elif [ "$n" -eq 2 ]; then
    # Two only as EMU_ALONGSIDE starts them: each one emu.sh's, with a live pid file.
    for s in $serials; do accounted "$s" >/dev/null || { echo "NOT OK: $s is not accounted for (no live pid file of emu.sh's names it)"; rc=3; }; done
  fi
  for p in $pids; do
    if ! [[ " $ours " == *" $p "* ]] && [ -z "$serials" ]; then
      echo "NOT OK: emulator/qemu pid $p is not attached to adb (orphan?)"; rc=3
    fi
  done
  return $rc
}

cmd_start() {
  local avd=${1:-} port=5554 memory=2048 extra=()
  [ -n "$avd" ] || die "usage: start <avd> [--port N] [--memory MB] [-- args]"
  shift
  while [ $# -gt 0 ]; do
    case $1 in
      --port) port=$2; shift 2 ;;
      --memory) memory=$2; shift 2 ;;
      --) shift; extra=("$@"); break ;;
      *) die "unknown option $1" ;;
    esac
  done
  [ -x "$EMULATOR" ] || die "no emulator binary at $EMULATOR"
  if [ "$OS" = Linux ]; then
    [ -r /dev/kvm ] && [ -w /dev/kvm ] || die "/dev/kvm is not usable by $(id -un) (add yourself to the kvm group)"
    [ "${EMU_HEADLESS:-1}" = 1 ] && extra=(-no-window -no-audio -no-boot-anim -gpu swiftshader_indirect ${extra[@]+"${extra[@]}"})
    [ -n "$DNS_SERVERS" ] && extra=(-dns-server "$DNS_SERVERS" ${extra[@]+"${extra[@]}"})
  fi
  local running pids pidfile=$PID_FILE need_mb=$(( MIN_FREE_GB * 1024 )) both=""
  running=$(adb_emulators | xargs); pids=$(emulator_pids | sort -u | xargs)
  if [ -n "${EMU_ALONGSIDE:-}" ]; then
    # A second emulator (see the header): beside exactly that serial, which emu.sh still accounts for.
    [ "$running" = "$EMU_ALONGSIDE" ] || die "EMU_ALONGSIDE=$EMU_ALONGSIDE, but an emulator is already running (adb: ${running:-none}; pids: ${pids:-none}) — a second one only beside exactly that serial"
    accounted "$EMU_ALONGSIDE" >/dev/null || die "EMU_ALONGSIDE=$EMU_ALONGSIDE is not accounted for (no live pid file of emu.sh's names it): not started here, so no second one beside it"
    [ "emulator-$port" != "$EMU_ALONGSIDE" ] || die "EMU_ALONGSIDE=$EMU_ALONGSIDE is the port asked for"
    pidfile=$(pid_file_for "emulator-$port")
    if read_state_of "$pidfile" && alive "$S_PID"; then die "$pidfile names a live emulator (pid $S_PID)"; fi
    need_mb=$(( need_mb + memory ))
    both=" (the minimum ${MIN_FREE_GB} GB plus the new guest's ${memory} MB; the running one is already in use)"
    echo "alongside $EMU_ALONGSIDE (EMU_ALONGSIDE): a second emulator"
  else
    [ -z "$running" ] && [ -z "$pids" ] || die "an emulator is already running (adb: ${running:-none}; pids: ${pids:-none}) — one at a time"
    if [ "${EMU_PAIR:-}" = 1 ]; then
      need_mb=$(( need_mb + 2 * memory ))
      both=" (the minimum ${MIN_FREE_GB} GB plus both guests of the pair: 2 x ${memory} MB, EMU_PAIR=1)"
    fi
  fi
  memory_report
  [ "$FREE_MB" -ge "$need_mb" ] || die "free+inactive ${FREE_MB} MB < ${need_mb} MB${both}"
  [ "$PRESSURE_FREE" -ge "$MIN_PRESSURE_FREE" ] || die "pressure-free ${PRESSURE_FREE}% < ${MIN_PRESSURE_FREE}%"
  [ "$SWAP_GB" -le "$MAX_SWAP_GB" ] || die "swap used ${SWAP_GB} GB > ${MAX_SWAP_GB} GB"

  mkdir -p "$STATE_DIR"
  local serial=emulator-$port log=$STATE_DIR/emulator-$port.log
  # In its own session, so a stop sent to the gate's process group (gate.sh's stop_forward) never reaches qemu
  # directly: only "emu.sh stop" ends it, the path that avoids the 10-01 HV_NO_RESOURCES leak. The pid is the
  # emulator's (perl execs into it).
  nohup perl -e 'use POSIX qw(setsid); setsid(); exec @ARGV' "$EMULATOR" -avd "$avd" -port "$port" -no-snapshot -memory "$memory" ${extra[@]+"${extra[@]}"} > "$log" 2>&1 &
  local pid=$!
  echo "$pid $serial $avd $(date -u +%FT%TZ) $memory" > "$pidfile"
  echo "started $avd as $serial, pid $pid (log $log)"

  local i booted=
  for i in $(seq 1 180); do
    alive "$pid" || { tail -5 "$log" >&2; rm -f "$pidfile"; die "emulator exited during boot"; }
    [ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && { booted=1; break; }
    sleep 2
  done
  [ -n "$booted" ] || { echo "not booted after 360 s; stopping it" >&2; cmd_stop "$serial"; exit 1; }
  echo "booted: $serial"
  # A guest that cannot resolve names fails far later and far less clearly
  # (the app's mediator "never answers"), so say so now.
  if [ "$OS" = Linux ]; then
    local dns_ok=
    for i in $(seq 1 15); do
      adb -s "$serial" shell ping -c 1 -W 2 dns.google > /dev/null 2>&1 && { dns_ok=1; break; }
      sleep 2
    done
    if [ -n "$dns_ok" ]; then echo "guest DNS: ok"; else echo "WARNING: the guest cannot resolve dns.google — set EMU_DNS_SERVERS, or check the host network" >&2; fi
  fi
}

# stop [<serial>]: that emulator, by its own pid file (or the first's when it names that serial); with no serial, the
# first one (emulator.pid), as before. Never another serial's.
cmd_stop() {
  local want=${1:-} file=$PID_FILE
  if [ -n "$want" ]; then
    file=$(pid_file_for "$want")
    if ! { read_state_of "$file" && [ "$S_SERIAL" = "$want" ]; }; then
      file=$PID_FILE
      { read_state_of "$file" && [ "$S_SERIAL" = "$want" ]; } || die "no pid file names $want: not started by emu.sh, so not stopped here (adb -s $want emu kill)"
    fi
  else
    read_state || {
      local running; running=$(adb_emulators | xargs)
      [ -z "$running" ] && { echo "nothing to stop"; return 0; }
      die "no pid file, but adb lists ${running}: not started by emu.sh, so not stopped here (adb -s <serial> emu kill)"
    }
  fi
  if alive "$S_PID"; then
    adb -s "$S_SERIAL" emu kill > /dev/null 2>&1 || true
    local i
    for i in $(seq 1 60); do alive "$S_PID" || break; sleep 1; done
    if alive "$S_PID"; then
      echo "still running after 60 s; SIGTERM to pid $S_PID"
      kill -TERM "$S_PID" 2>/dev/null
      for i in $(seq 1 30); do alive "$S_PID" || break; sleep 1; done
    fi
    # Never SIGKILL: report and leave it for a person to look at.
    alive "$S_PID" && die "pid $S_PID did not exit after emu kill + SIGTERM; NOT sending SIGKILL — look at it by hand"
  fi
  rm -f "$file"
  echo "stopped $S_AVD ($S_SERIAL)"
  # Stop adb's server only when it serves nothing: no emulator, and no USB phone
  # another run may be using.
  if [ -z "$(adb devices 2>/dev/null | awk 'NR > 1 && NF {print $1}')" ]; then
    adb kill-server > /dev/null 2>&1 && echo "adb server stopped (no device left)"
  fi
}

case ${1:-} in
  start) shift; cmd_start "$@" ;;
  stop) shift; cmd_stop "$@" ;;
  status) cmd_status ;;
  *) die "usage: emu.sh start <avd> [--port N] [--memory MB] [-- args] | stop [<serial>] | status" ;;
esac
