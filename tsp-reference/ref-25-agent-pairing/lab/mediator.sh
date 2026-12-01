#!/bin/sh
# The rung's lab mediator: the wallet mailbox's pinned mediator, on loopback.
#
#   lab/mediator.sh up <open|mailbox|deny>   start it in one configuration (see mediator_config.py)
#   lab/mediator.sh down                     stop it and its Redis
#   lab/mediator.sh status                   what is running, as JSON
#
# Nothing here is public: the mediator listens on 127.0.0.1, its identity is a did:peer, and its Redis is a
# separate instance on its own port with nothing saved to disk. No tunnel, no VTA, no shared host.
#
# Build the two binaries once, from the pinned clone (scripts/openvtc/setup-external.mjs puts it there):
#   cd external/affinidi-messaging-mediator
#   cargo build --locked -p affinidi-messaging-mediator
#   cargo build --locked -p affinidi-messaging-mediator-setup --no-default-features
#
# Environment: MEDIATOR_SRC (the clone), LAB_DIR (state and keys, default ~/vti-stack/agent-connect-lab),
# LAB_MEDIATOR_PORT (7061), LAB_REDIS_PORT (6391).
#
# A port does not tell this lab's mediator from another stack's on the same machine, so each is held to the identity
# in this lab's own generated configuration (`mediator_did` in LAB_DIR/mediator/conf/mediator.toml): `up` checks that
# what answers on the port has it before it writes it to LAB_DIR/mediator/did, and `status` refuses when what answers
# has another. Every curl here is to loopback and ignores any proxy variable (--noproxy '*').
#
# A DECLARED FIXTURE DEVIATION, for a lab VTA only (`LAB_VTA_MEDIATOR_DID` in lab/vta.sh): upstream's mediator
# resolves DIDs with HostPolicy::PublicOnly, so it refuses to authenticate a VTA whose did:webvh is on localhost (403).
# `mediator-allow-private.diff` beside this script is a lab patch, never for upstream: "the lab mediator resolves
# private hosts, so a localhost did:webvh can authenticate". It applies only with LAB_MEDIATOR_ALLOW_PRIVATE_HOSTS=1.
# Build it in a separate worktree of the clone at the pinned commit, never in the clone itself, and point MEDIATOR_SRC
# there:
#   git -C external/affinidi-messaging-mediator worktree add <dir> <the pinned commit>
#   git -C <dir> apply <this folder>/mediator-allow-private.diff   # then the two cargo builds above, in <dir>
#   MEDIATOR_SRC=<dir> LAB_MEDIATOR_ALLOW_PRIVATE_HOSTS=1 lab/mediator.sh up open
# The mediator cases (record.mjs, the fixtures/recorded-<mode>.json files) are measured on the unpatched build.
#
# A DECLARED FIXTURE DEVIATION, opt-in: with LAB_MEDIATOR_PUBLIC_URL set (an https URL, e.g. a cloudflared quick tunnel to
# 127.0.0.1:$LAB_MEDIATOR_PORT), the mediator's did:peer names that host for its REST and WebSocket endpoints instead of
# 127.0.0.1, so a phone's release build, which refuses cleartext, can reach it. A fresh did:peer each time. Unset, the
# mediator is exactly as before.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
src=${MEDIATOR_SRC:-$repo/external/affinidi-messaging-mediator}
lab=${LAB_DIR:-$HOME/vti-stack/agent-connect-lab}
port=${LAB_MEDIATOR_PORT:-7061}
redis_port=${LAB_REDIS_PORT:-6391}
mailbox=$repo/deploy/keyring-messaging/mailbox/mailbox.toml
bin=$src/target/debug/mediator
setup=$src/target/debug/mediator-setup
dir=$lab/mediator
base=http://127.0.0.1:$port/mediator/v1

sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
running() { [ -f "$dir/mediator.pid" ] && kill -0 "$(cat "$dir/mediator.pid")" 2>/dev/null; }
# The identity in the configuration this lab generated, without mediator-setup's did:// prefix (or ${VAR:...} wrapper).
configured_did() {
  [ -f "$dir/conf/mediator.toml" ] || return 0
  sed -n 's/^[[:space:]]*mediator_did[[:space:]]*=[[:space:]]*"\(.*\)"[[:space:]]*$/\1/p' "$dir/conf/mediator.toml" | head -n 1 |
    sed -e 's/^\${[A-Za-z_][A-Za-z_0-9]*:\(.*\)}$/\1/' -e 's|^did://||'
}
# The DID of whatever answers as a mediator on the port, or nothing.
answering_did() { curl --noproxy '*' -fs -m 3 "$base/.well-known/did" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"])' 2>/dev/null; }

stop_mediator() {
  if running; then
    kill "$(cat "$dir/mediator.pid")" 2>/dev/null || true
    i=0; while running && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
  fi
  rm -f "$dir/mediator.pid"
}

case "${1:-}" in
up)
  mode=${2:-}
  case "$mode" in open|mailbox|deny) ;; *) echo "usage: $0 up <open|mailbox|deny>" >&2; exit 2 ;; esac
  [ -x "$bin" ] && [ -x "$setup" ] || { echo "build the mediator first (see the top of this file): $bin" >&2; exit 1; }
  command -v redis-server >/dev/null 2>&1 || { echo "redis-server is required (7.1 or later, below 9.0)" >&2; exit 1; }
  mkdir -p "$dir" "$lab/redis"; chmod 700 "$lab" "$dir"

  if ! redis-cli -p "$redis_port" ping >/dev/null 2>&1; then
    redis-server --port "$redis_port" --bind 127.0.0.1 --save "" --appendonly no --dir "$lab/redis" \
      --daemonize yes --pidfile "$lab/redis/redis.pid" --logfile "$lab/redis/redis.log" >/dev/null
    i=0; until redis-cli -p "$redis_port" ping >/dev/null 2>&1; do i=$((i + 1)); [ $i -lt 50 ] || { echo "redis did not start" >&2; exit 1; }; sleep 0.1; done
  fi

  public=${LAB_MEDIATOR_PUBLIC_URL:-http://127.0.0.1:$port}
  # The identity names its endpoints, so a different public URL needs a new one: the old is moved aside, not deleted.
  if [ -f "$dir/conf/mediator.toml" ] && ! grep -qF "public_url = \"$public\"" "$dir/recipe.toml" 2>/dev/null; then
    aside="$dir/conf.before-$(date -u +%Y%m%dT%H%M%SZ)"
    mkdir -p "$aside"
    # Move only what is there: an identity made before the recipe was kept has a conf/ and no recipe.toml, and under
    # `set -e` a failed `mv` would end the script with no word of why.
    for f in conf recipe.toml setup.log; do
      if [ -e "$dir/$f" ]; then mv "$dir/$f" "$aside/"; fi
    done
    echo "public URL changed to $public: a new identity (the old is in $aside)" >&2
  fi
  if [ ! -f "$dir/conf/mediator.toml" ]; then
    cat > "$dir/recipe.toml" <<RECIPE
[deployment]
type = "local"
protocols = ["didcomm", "tsp"]
use_vta = false
[identity]
did_method = "did:peer"
public_url = "$public"
[secrets]
storage = "file://$dir/conf/secrets.json"
allow_plaintext_file = true
[security]
ssl = "none"
admin = "generate"
jwt_mode = "generate"
network_mode = "open"
cors = "none"
[database]
url = "redis://127.0.0.1:$redis_port/"
[storage]
backend = "redis"
[output]
config_path = "$dir/conf/mediator.toml"
listen_address = "127.0.0.1:$port"
api_prefix = "/mediator/v1/"
[install]
enabled = false
RECIPE
    # The setup tool prints key material "for bookkeeping"; its output is kept in a private file, not shown.
    (cd "$dir" && "$setup" --from recipe.toml > setup.log 2>&1) || { echo "mediator-setup failed; see $dir/setup.log" >&2; exit 1; }
    chmod 600 "$dir/setup.log"
  fi

  stop_mediator
  # Every run starts from an empty store: accounts take the default ACL when they are made, so a store left
  # from another mode would carry that mode's accounts. The instance is this lab's alone.
  redis-cli -p "$redis_port" flushall >/dev/null
  python3 "$here/mediator_config.py" "$mode" "$dir/conf/mediator.toml" "$mailbox" "$dir/conf/mediator-$mode.toml" > "$dir/config-$mode.json"
  # At a public URL, a phone's React Native WebSocket sends that URL's origin, which the mediator refuses unless it is
  # listed (VTI-05). The wallet's mailbox lists its own hostname the same way (mailbox.toml, CORS_ALLOW_ORIGIN).
  if [ -n "${LAB_MEDIATOR_PUBLIC_URL:-}" ]; then
    python3 - "$dir/conf/mediator-$mode.toml" "$public" <<'PY'
import sys
path, origin = sys.argv[1], sys.argv[2]
lines = open(path).read().split("\n")
i = lines.index("[security]")
lines.insert(i + 1, f'cors_allow_origin = "{origin}"')
open(path, "w").write("\n".join(lines))
PY
  fi
  chmod 600 "$dir/conf/mediator-$mode.toml"
  # Every descriptor is redirected, so the mediator never holds the caller's terminal or pipe open.
  (
    cd "$dir"
    RUST_LOG=${RUST_LOG:-info} nohup "$bin" -c "conf/mediator-$mode.toml" > mediator.log 2>&1 < /dev/null &
    echo $! > "$dir/mediator.pid"
  )
  i=0; until curl --noproxy '*' -fs -m 2 "$base/healthchecker" >/dev/null 2>&1; do
    i=$((i + 1)); running || { echo "the mediator exited; see $dir/mediator.log" >&2; exit 1; }
    [ $i -lt 100 ] || { echo "the mediator did not answer on $base" >&2; exit 1; }; sleep 0.2
  done
  printf '%s' "$mode" > "$dir/mode"
  # What this lab's mediator is: the identity in its own configuration, written down once what answers on the port has
  # it. `status` and the P0 run (p0-exit/) hold whatever answers to it, so another stack's mediator is never this one.
  configured=$(configured_did)
  [ -n "$configured" ] || { stop_mediator; echo "the lab's configuration ($dir/conf/mediator.toml) names no mediator_did" >&2; exit 1; }
  sleep 0.5; running || { echo "the mediator exited; see $dir/mediator.log" >&2; exit 1; }
  answered=$(answering_did) || answered=
  if [ "$answered" != "$configured" ]; then
    stop_mediator
    echo "what answers on $base is not the mediator this lab started: its DID is not the one in $dir/conf/mediator.toml. Is another stack's mediator on port $port?" >&2
    exit 1
  fi
  printf '%s\n' "$configured" > "$dir/did"
  chmod 600 "$dir/did"
  exec "$0" status
  ;;
down)
  stop_mediator
  rm -f "$dir/did"
  if [ -f "$lab/redis/redis.pid" ]; then redis-cli -p "$redis_port" shutdown nosave >/dev/null 2>&1 || true; fi
  echo "stopped"
  ;;
status)
  running || { echo '{"running": false}'; exit 1; }
  mode=$(cat "$dir/mode")
  did=$(answering_did) || did=
  if [ -z "$did" ]; then
    echo "nothing on $base answers as a mediator. Is LAB_MEDIATOR_PORT the port this lab's was started on?" >&2
    echo '{"running": false}'; exit 1
  fi
  if [ "$did" != "$(configured_did)" ]; then
    echo "what answers on $base is not this lab's mediator: its DID is not the one in $dir/conf/mediator.toml. Is LAB_MEDIATOR_PORT the port it was started on?" >&2
    echo '{"running": false}'; exit 1
  fi
  if [ -f "$dir/did" ] && [ "$did" != "$(cat "$dir/did")" ]; then
    echo "what answers on $base is not this lab's mediator: its DID is not the one recorded when this lab's was started. Is LAB_MEDIATOR_PORT the port it was started on?" >&2
    echo '{"running": false}'; exit 1
  fi
  python3 - "$mode" "$did" "$base" "$(git -C "$src" rev-parse HEAD)" "$(sed -n 's/^version = "\(.*\)"/\1/p' "$src/Cargo.toml" | head -n 1)" "$(sha256 "$bin")" "$dir/config-$mode.json" "$dir/mediator.log" <<'PY'
import json, sys
mode, did, base, commit, version, digest, config, log = sys.argv[1:]
print(json.dumps({
    "running": True,
    "mode": mode,
    "mediatorDid": did,
    "restEndpoint": base,
    "source": {"repository": "affinidi/affinidi-messaging-mediator", "commit": commit, "version": version, "profile": "debug"},
    "binarySha256": digest,
    "config": json.load(open(config)),
    "log": log,
}, indent=2))
PY
  ;;
*)
  echo "usage: $0 up <open|mailbox|deny> | down | status" >&2; exit 2 ;;
esac
