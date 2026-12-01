#!/bin/sh
# The HCP phase's mediator (hcp/compose.yml). First boot: `mediator-setup --from` a recipe (server, didcomm + tsp, a
# did:webvh at MEDIATOR_HOST that it serves itself, OPEN network mode), then serve as uid 10002. DEV ONLY: plaintext
# secrets, and any DID may register and relay while the tunnel is up.
#
# MEDIATOR_CORS_ALLOW_ORIGIN (one exact origin, set on every boot): React Native's WebSocket sends an Origin, the
# target's own https origin, and the mediator refuses any Origin not in [security] cors_allow_origin (403, "Origin not
# permitted by CORS policy"). Without it Keyring's socket never opens and the link never completes.
set -eu

: "${MEDIATOR_HOST:?}" "${MEDIATOR_CORS_ALLOW_ORIGIN:?}"
CONF=/conf
CONFIG=$CONF/mediator.toml
REDIS_URL="${REDIS_URL:-redis://redis:6379/}"
MARKER=$CONF/.lab-public-host

if [ -f "$CONFIG" ]; then
  if [ "$(cat "$MARKER" 2>/dev/null)" != "$MEDIATOR_HOST" ]; then
    echo "refusing to start: this volume was set up for another tunnel host, which its DID names (stack.mjs down, then up)" >&2
    exit 1
  fi
else
  cat > /tmp/recipe.toml <<TOML
[deployment]
type = "server"
protocols = ["didcomm", "tsp"]
use_vta = false

[identity]
did_method = "did:webvh"
public_url = "https://$MEDIATOR_HOST"

[secrets]
storage = "file://$CONF/mediator-secrets.json"
allow_plaintext_file = true

[security]
ssl = "none"
admin = "generate"
jwt_mode = "generate"
network_mode = "open"
cors = "none"

[database]
url = "$REDIS_URL"

[output]
config_path = "$CONFIG"
listen_address = "0.0.0.0:7037"
api_prefix = "/mediator/v1/"

[install]
enabled = false
TOML
  if ! mediator-setup --from /tmp/recipe.toml >/tmp/setup.out 2>/tmp/setup.err; then
    echo "mediator-setup failed:" >&2
    cat /tmp/setup.err >&2
    exit 1
  fi
  rm -f /tmp/setup.out /tmp/recipe.toml "$CONF/admin-monitor.json"
  sed -i "s|^# *local_endpoints = .*|local_endpoints = [\"https://$MEDIATOR_HOST\"]|" "$CONFIG"
  grep -q "^local_endpoints = \[\"https://$MEDIATOR_HOST\"\]" "$CONFIG" || { echo "could not set local_endpoints in $CONFIG" >&2; exit 1; }
  sed -i "s|^did_web_self_hosted = .*|did_web_self_hosted = \"file://$CONF/did.jsonl\"|" "$CONFIG"
  grep -q "^did_web_self_hosted = \"file://$CONF/did.jsonl\"\$" "$CONFIG" || { echo "could not set did_web_self_hosted in $CONFIG" >&2; exit 1; }
  [ -s "$CONF/did.jsonl" ] || { echo "mediator-setup wrote no $CONF/did.jsonl (the did:webvh log)" >&2; exit 1; }
  echo "$MEDIATOR_HOST" > "$MARKER"
  chown -R 10002:10002 "$CONF"
  chmod 600 "$CONF"/mediator-secrets.json "$CONFIG"
  chmod 644 "$CONF/did.jsonl"
fi

case "$MEDIATOR_CORS_ALLOW_ORIGIN" in
  https://*) ;;
  *) echo "MEDIATOR_CORS_ALLOW_ORIGIN must be one https origin" >&2; exit 1 ;;
esac
case "${MEDIATOR_CORS_ALLOW_ORIGIN#https://}" in
  *[!A-Za-z0-9.:-]*) echo "MEDIATOR_CORS_ALLOW_ORIGIN must be one exact https origin (letters, digits, . : -)" >&2; exit 1 ;;
esac
sed -i "s|^#* *cors_allow_origin = .*|cors_allow_origin = \"$MEDIATOR_CORS_ALLOW_ORIGIN\"|" "$CONFIG"
grep -q "^cors_allow_origin = \"$MEDIATOR_CORS_ALLOW_ORIGIN\"\$" "$CONFIG" || { echo "could not set cors_allow_origin in $CONFIG" >&2; exit 1; }
echo "mediator CORS allows origin: $MEDIATOR_CORS_ALLOW_ORIGIN" >&2

echo "DEV ONLY: mediator ACL is OPEN (any DID may register and relay) while this tunnel is up." >&2
exec setpriv --reuid=10002 --regid=10002 --clear-groups mediator -c "$CONFIG"
