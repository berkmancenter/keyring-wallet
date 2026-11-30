#!/usr/bin/env bash
# Offline tests for rooms-setup.sh's guards, and its helper's suite. Nothing real is
# contacted. Every case runs against a temp STACK_DIR and stubbed binaries (preflight's,
# as in test-up.sh), and `node` is a stub that records its arguments. So the script
# either refuses, prints its plan (--dry-run), or hands the lab VTC to the helper, and
# the test checks which. Then rooms-setup.test.mjs runs the helper against a fake
# community (needs ref-20's `npm ci`; skipped without it).
#
#   ./test-rooms-setup.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
REAL_NODE="$(command -v node || true)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fails=0
ok()  { echo "  ok   $*"; }
bad() { echo "  FAIL $*"; fails=$((fails+1)); }

# ---- a stubbed lab (the same stubs as test-up.sh's preflight cases)
STUB="$T/stubbin"; mkdir -p "$STUB" "$T/home" "$T/stack/vtc" "$T/vti/target/debug" "$T/tdk/target/debug" "$T/webvh/target/debug"
for b in "$T/vti/target/debug/"{vta,vtc,cnm} "$T/tdk/target/debug/"{mediator,mediator-setup} "$T/webvh/target/debug/did-hosting-daemon" "$STUB/pnm" "$STUB/ngrok"; do
  printf '#!/bin/sh\necho "stub 1.2.3"\n' > "$b"; chmod +x "$b"
done
# lsof: nothing listens, unless LSOF_PID is set; then it holds :8200, and a cwd
# query answers LSOF_CWD (empty: lsof cannot tell, as for another user's process).
cat > "$STUB/lsof" <<'SH'
#!/bin/sh
case " $* " in
  *" -d cwd "*) [ -n "${LSOF_CWD:-}" ] && printf 'p%s\nfcwd\nn%s\n' "$LSOF_PID" "$LSOF_CWD" ;;
  *" -iTCP:8200 "*) [ -n "${LSOF_PID:-}" ] && echo "$LSOF_PID" ;;
esac
exit 0
SH
chmod +x "$STUB/lsof"
# The VTC stub also records where, and with what, it is started.
cat > "$T/vti/target/debug/vtc" <<SH
#!/bin/sh
echo "stub 1.2.3"
[ "\$1" = --config ] && { pwd -P > "$T/vtc-cwd"; printf '%s\n' "\$@" > "$T/vtc-args"; }
exit 0
SH
printf '#!/bin/sh\n[ "$3" = ping ] && echo PONG\nexit 0\n' > "$STUB/redis-cli"; chmod +x "$STUB/redis-cli"
# `node` records how it was called, and does nothing else.
printf '#!/bin/sh\nprintf "%%s\\n" "$@" > "%s/node-args"\n' "$T" > "$STUB/node"; chmod +x "$STUB/node"
cat > "$T/stack/ngrok.yml" <<'YML'
version: "3"
agent:
  authtoken: not-a-real-token
tunnels:
YML
for n in alice community bob vtc dids mediator; do printf '  %s:\n    proto: http\n    domain: lab-%s.example.test\n    addr: 1\n' "$n" "$n" >> "$T/stack/ngrok.yml"; done
chmod 600 "$T/stack/ngrok.yml"
stack_env() { printf 'VTC_DID=did:webvh:QmLab:lab-vtc.example.test\nVTC_URL=%s\n' "$1" > "$T/stack/stack.env"; }
stack_env "https://lab-vtc.example.test"
printf '[server]\nport = 8200\n' > "$T/stack/vtc/config.toml"
printf '{"did":"did:key:zStub","privateKeyMultibase":"zStub"}\n' > "$T/stack/vtc-admin-credential.json"

run_rs() { # extra env assignments, then -- and the script's arguments
  # NO_PNM_BIN=1 among them leaves PNM_BIN unset.
  local envs=() pnm=(PNM_BIN="$STUB/pnm")
  while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
    if [ "$1" = NO_PNM_BIN=1 ]; then pnm=(); else envs+=("$1"); fi; shift
  done
  [ "${1:-}" = "--" ] && shift
  rm -f "$T/node-args"
  out=$(env -i PATH="$STUB:$PATH" HOME="$T/home" STACK_DIR="$T/stack" VTI_SRC="$T/vti" WEBVH_SRC="$T/webvh" \
    TDK_SRC="$T/tdk" ${pnm[@]+"${pnm[@]}"} REDIS_DB=5 ${envs[@]+"${envs[@]}"} "$HERE/rooms-setup.sh" "$@" 2>&1); rc=$?
}
node_called() { [ -f "$T/node-args" ]; }

echo "guard: the live shared stack's override"
run_rs LAB_ALLOW_LIVE_DOMAINS=1 --
[ "$rc" = 2 ] && ok "exit code 2" || bad "exit code $rc, expected 2"
case "$out" in *"live shared stack"*) ok "says why" ;; *) bad "message: $out" ;; esac
case "$out" in *"== binaries"*) bad "ran preflight first" ;; *) ok "refused before preflight" ;; esac
node_called && bad "node was called" || ok "node not called"

echo "guard: preflight's checks run first"
run_rs -- --dry-run
case "$out" in *"== binaries"*"preflight: ok"*) ok "preflight ran and passed" ;; *) bad "no preflight report: $out" ;; esac
mv "$T/stack/ngrok.yml" "$T/ngrok.yml.away"
run_rs --
[ "$rc" = 1 ] && case "$out" in *"preflight failed"*) true ;; *) false ;; esac && ok "a failing preflight stops it (rc 1)" || bad "preflight failure (rc=$rc): $out"
node_called && bad "node was called after a failed preflight" || ok "node not called"
mv "$T/ngrok.yml.away" "$T/stack/ngrok.yml"

echo "guard: only the lab's own VTC"
stack_env "https://keyring-vti-vtc.ngrok.app"
run_rs --
[ "$rc" = 2 ] && case "$out" in *"live shared stack"*) true ;; *) false ;; esac && ok "a keyring-vti-* VTC refused (rc 2)" || bad "live VTC (rc=$rc): $out"
stack_env "https://vtc.farm.example.org"
run_rs --
[ "$rc" = 2 ] && case "$out" in *"only to the lab's own VTC"*) true ;; *) false ;; esac && ok "a VTC that is not the lab ngrok.yml's vtc host refused (rc 2)" || bad "other VTC (rc=$rc): $out"
node_called && bad "node was called for a foreign VTC" || ok "node not called"
stack_env "http://lab-vtc.example.test"
run_rs --
[ "$rc" != 0 ] && ok "a plain-http VTC refused" || bad "http accepted"
stack_env "https://lab-vtc.example.test"
rm "$T/stack/stack.env"
run_rs --
[ "$rc" = 1 ] && case "$out" in *"run ./up.sh first"*) true ;; *) false ;; esac && ok "no stack.env refused" || bad "no stack.env (rc=$rc): $out"
stack_env "https://lab-vtc.example.test"

echo "PNM_BIN: preflight checks the lab's pnm"
# PNM_BIN unset and no $HOME/vti-stack: rooms-setup's default, $STACK_DIR/bin/pnm,
# must reach preflight (whose own default is $HOME/vti-stack/bin/pnm).
mkdir -p "$T/stack/bin"; cp "$STUB/pnm" "$T/stack/bin/pnm"
[ -e "$T/home/vti-stack" ] && bad "test setup: $T/home/vti-stack exists"
run_rs NO_PNM_BIN=1 -- --dry-run
[ "$rc" = 0 ] && ok "PNM_BIN unset: exit code 0" || bad "PNM_BIN unset (rc=$rc): $out"
case "$out" in *"ok    $T/stack/bin/pnm "*) ok "preflight checked \$STACK_DIR/bin/pnm" ;; *) bad "preflight did not check $T/stack/bin/pnm: $out" ;; esac
case "$out" in *"$T/home/vti-stack"*) bad "preflight looked at \$HOME/vti-stack" ;; *) ok "preflight did not look at \$HOME/vti-stack" ;; esac
rm -rf "$T/stack/bin"
# Control: PNM_BIN set explicitly is the one preflight checks.
mkdir -p "$T/otherpnm"; cp "$STUB/pnm" "$T/otherpnm/pnm"
run_rs PNM_BIN="$T/otherpnm/pnm" -- --dry-run
[ "$rc" = 0 ] && ok "PNM_BIN set: exit code 0" || bad "PNM_BIN set (rc=$rc): $out"
case "$out" in *"ok    $T/otherpnm/pnm "*) ok "preflight checked the PNM_BIN given" ;; *) bad "preflight did not check $T/otherpnm/pnm: $out" ;; esac
case "$out" in *"$T/stack/bin/pnm"*) bad "preflight looked at \$STACK_DIR/bin/pnm despite PNM_BIN" ;; *) ok "and not \$STACK_DIR/bin/pnm" ;; esac
rm -rf "$T/otherpnm"

echo "--dry-run: the plan, nothing contacted or written"
run_rs -- --dry-run
[ "$rc" = 0 ] && ok "exit code 0" || bad "rc=$rc: $out"
for want in "open-allowed" "attributed-allowed" "private" "open-not-allowed" "open-not-stated" "rooms-lab-policy.rego" "community rooms: off"; do
  case "$out" in *"$want"*) ok "plan names: $want" ;; *) bad "plan lacks: $want" ;; esac
done
[ -e "$T/stack/rooms.json" ] && bad "rooms.json written by a dry run" || ok "rooms.json not written"
node_called && bad "node was called by a dry run" || ok "node not called"

echo "guard: community rooms off, without --prepare"
run_rs --
if [ -d "$REPO/tsp-reference/ref-20-local-vetting/node_modules" ]; then
  [ "$rc" = 1 ] && case "$out" in *"--prepare"*) true ;; *) false ;; esac && ok "refused, naming --prepare" || bad "rooms off (rc=$rc): $out"
else
  case "$out" in *"node_modules"*) ok "refused: ref-20's node_modules missing (npm ci there)" ;; *) bad "rc=$rc: $out" ;; esac
fi
node_called && bad "node was called with community rooms off" || ok "node not called"

echo "guard: STACK_DIR must be set"
run_rs STACK_DIR= --
[ "$rc" = 2 ] && case "$out" in *"STACK_DIR is not set"*) true ;; *) false ;; esac && ok "an unset STACK_DIR refused (rc 2)" || bad "unset STACK_DIR (rc=$rc): $out"
case "$out" in *"== binaries"*) bad "ran preflight first" ;; *) ok "refused before preflight" ;; esac
node_called && bad "node was called" || ok "node not called"

echo "--prepare: stops only a VTC this stack started"
if [ -d "$REPO/tsp-reference/ref-20-local-vetting/node_modules" ]; then
  cp "$T/stack/vtc/config.toml" "$T/config.before"
  # A real process stands in for the listener, started from another directory. Its
  # command line names STACK_DIR, so Linux preflight takes it for this stack's (macOS
  # preflight cannot tell at all); only its working directory says otherwise.
  mkdir -p "$T/elsewhere"
  (cd "$T/elsewhere" && exec bash -c 'sleep 300; :' held-by "$T/stack") & other=$!
  sleep 0.3
  run_rs LSOF_PID="$other" -- --prepare
  [ "$rc" = 2 ] && case "$out" in *"held by pid $other"*"not $T/stack"*) true ;; *) false ;; esac && ok "a :8200 listener from another directory refused, naming its pid (rc 2)" || bad "foreign listener (rc=$rc): $out"
  kill -0 "$other" 2>/dev/null && ok "that listener survives" || bad "that listener was killed"
  cmp -s "$T/stack/vtc/config.toml" "$T/config.before" && ok "the VTC config is unchanged" || bad "the VTC config was changed"
  [ -e "$T/vtc-args" ] && bad "a VTC was started" || ok "no VTC started"
  node_called && bad "node was called" || ok "node not called"
  kill "$other" 2>/dev/null; wait "$other" 2>/dev/null

  # The lab's own VTC: lsof gives STACK_DIR as its cwd (the pid is gone, as if it had just stopped).
  run_rs LSOF_PID=2147480000 LSOF_CWD="$T/stack" ROOMS_SETUP_VTC_WAIT=0 -- --prepare
  [ "$rc" = 0 ] && ok "the lab's own VTC: --prepare goes on (rc 0)" || bad "own VTC (rc=$rc): $out"
  grep -q '^\[rooms\.community\]' "$T/stack/vtc/config.toml" && ok "[rooms.community] added" || bad "no [rooms.community]"
  case "$out" in *"Keychain"*) ok "says where pnm may wait" ;; *) bad "no line before pnm: $out" ;; esac
  sleep 0.3
  [ "$(cat "$T/vtc-cwd" 2>/dev/null)" = "$(cd "$T/stack" && pwd -P)" ] && ok "the VTC restarted from STACK_DIR" || bad "VTC cwd: $(cat "$T/vtc-cwd" 2>/dev/null)"
  [ "$(cat "$T/vtc-args" 2>/dev/null)" = "$(printf '%s\n' --config vtc/config.toml)" ] && ok "as up.sh starts it (--config vtc/config.toml)" || bad "VTC args: $(cat "$T/vtc-args" 2>/dev/null)"
  node_called && ok "then the helper runs" || bad "node not called"
  cp "$T/config.before" "$T/stack/vtc/config.toml"; rm -f "$T/vtc-cwd" "$T/vtc-args"
else
  echo "  skip  (no $REPO/tsp-reference/ref-20-local-vetting/node_modules: npm ci there)"
fi

echo "the lab VTC handed to the helper"
printf '\n[rooms.community]\ncontext = "vtc"\n' >> "$T/stack/vtc/config.toml"
if [ -d "$REPO/tsp-reference/ref-20-local-vetting/node_modules" ]; then
  run_rs --
  [ "$rc" = 0 ] && ok "exit code 0 (stub node)" || bad "rc=$rc: $out"
  if node_called; then
    want=$(printf '%s\n' "$HERE/rooms-setup.mjs" "https://lab-vtc.example.test/v1" "did:webvh:QmLab:lab-vtc.example.test" \
      "$T/stack/vtc-admin-credential.json" "$T/stack/rooms.json" "$HERE/rooms-lab-policy.rego")
    [ "$(cat "$T/node-args")" = "$want" ] && ok "node got the lab VTC's base, DID, credential, rooms.json and the lab policy" || bad "node args: $(cat "$T/node-args")"
  else bad "node not called"; fi
else
  echo "  skip  (no $REPO/tsp-reference/ref-20-local-vetting/node_modules: npm ci there)"
fi

echo "rooms-setup.test.mjs: the helper against a fake community"
if [ -n "$REAL_NODE" ] && [ -d "$REPO/tsp-reference/ref-20-local-vetting/node_modules" ]; then
  if "$REAL_NODE" --test "$HERE/rooms-setup.test.mjs" > "$T/node-test.log" 2>&1; then ok "node --test passed"
  else bad "node --test failed:"; cat "$T/node-test.log"; fi
else
  echo "  skip  (needs node and ref-20's npm ci)"
fi

[ "$fails" = 0 ] && { echo "all passed"; exit 0; } || { echo "$fails failed"; exit 1; }
