#!/bin/sh
# The rooms part of the HCP phase's stack (LAB_HCP_ROOMS=1; hcp/compose.yml, profile `rooms`): the VTC, the host of
# the lab's rooms. First boot: phase 1 (`vtc setup --setup-key-out` mints a setup did:key, which stack.mjs grants a
# one-time hand-off at the VTA), then phase 2 (`vtc setup --from`, retried until that grant exists), CORS for the
# phone, and the lab admin added as an administrator (an offline write: it is in the store at once, and the daemon
# only opens an `acknowledge` item for it, VTI-VTC-023), `[rooms.community]`, and a step-up approver invite for the lab
# admin (approver-invite.txt, which `stack.mjs room` redeems). Later boots: serve. DEV ONLY: plaintext secrets.
#
# Adapted from openvti-starter's vtc-entrypoint.sh (MODE=tunnel only). Two differences: the VTC is on the compose
# network, not in the VTA's network namespace (stack.mjs manage restarts the VTA, which would take a shared namespace
# with it), and it reads the VTA's DID at http://vta:$VTA_PORT; the VTA's DID is a did:webvh at its tunnel host, so
# the VTC reaches it there, as any client does.
#
# PUBLIC_HOST is the VTC's quick-tunnel host: its DID is a did:webvh there, and messaging (TSP + DIDComm) goes through
# the mediator MEDIATOR_DID names, at MEDIATOR_HOST. A did:webvh is bound to its host, so a volume made for another
# host is refused.
set -eu

: "${ADMIN_DID:?}" "${PUBLIC_HOST:?}" "${MEDIATOR_DID:?}" "${MEDIATOR_HOST:?}" "${VTA_PORT:?}" "${VTC_PORT:?}"
DIR=/var/lib/vtc
CONFIG=$DIR/config.toml
KEY=$DIR/setup-key.json
MARKER=$DIR/.lab-public-url
CTX="${VTC_CONTEXT:-vtc}"
PUBLIC_URL="https://$PUBLIC_HOST"
# The phone's requests come from the VTC's own tunnel origin (React Native sends the host's own origin).
CORS="\"$PUBLIC_URL\""

if [ -f "$CONFIG" ] && [ "$(cat "$MARKER" 2>/dev/null)" != "$PUBLIC_URL" ]; then
  echo "refusing to start: this volume was set up for $(cat "$MARKER" 2>/dev/null), not $PUBLIC_URL (stack.mjs down, then up)" >&2
  exit 1
fi

if [ ! -f "$CONFIG" ]; then
  [ -f "$KEY" ] || vtc setup --setup-key-out "$KEY" --context "$CTX"
  until wget -qO /tmp/vta.jsonl "http://vta:$VTA_PORT/.well-known/did.jsonl"; do sleep 2; done
  # The DID is the first `"id":"did:..."` with no #fragment in the log (a later one is a service id).
  VTA_DID=$(grep -o '"id":"did:[^"#]*"' /tmp/vta.jsonl | head -1 | sed 's/"id":"\(.*\)"/\1/')
  cat > /tmp/vtc-setup.toml <<TOML
config_path    = "$CONFIG"
base_url       = "$PUBLIC_URL"
vta_did        = "$VTA_DID"
context        = "$CTX"
setup_key_file = "$KEY"
provision_transport = "rest"
single_admin_mode = true

[messaging]
mediator_did = "$MEDIATOR_DID"
transports   = ["tsp", "didcomm"]
mediator_url = "https://$MEDIATOR_HOST"

[secrets]
backend = "plaintext"
TOML
  echo "waiting for the VTA's hand-off grant of the setup DID (stack.mjs up gives it); retrying phase 2 every 5 s" >&2
  until vtc setup --from /tmp/vtc-setup.toml; do sleep 5; done
  # `vtc setup` writes `[cors]` with `allowed_origins = []`; fill that line in (a second [cors] table would not parse).
  sed -i "s|^allowed_origins = \[\]\$|allowed_origins = [$CORS]|" "$CONFIG"
  grep -q '^allowed_origins = \["' "$CONFIG" || { echo "could not set [cors] allowed_origins in $CONFIG" >&2; exit 1; }
  # Offline ACL write (the daemon is not running yet): the lab admin, to administer the community and its rooms. It
  # takes effect at once. VTI-VTC-023 does not hold it: the daemon audits it at start and opens an `acknowledge` action
  # item (with a Critical banner) that acknowledging only clears.
  vtc --config "$CONFIG" acl add --did "$ADMIN_DID" --role admin --label lab-admin
  # Community rooms: `vtc setup` writes no [rooms.community]; without it community/create is refused noKeyHolder. The
  # room keys live in the VTC's own VTA context.
  grep -q '^\[rooms\.community\]' "$CONFIG" || printf '\n[rooms.community]\ncontext = "%s"\n' "$CTX" >> "$CONFIG"
  # A step-up approver invite for the lab admin (community/create and members/add always take a step-up, even in
  # single_admin_mode). Offline only, so here, before the first serve; it prints on stderr. The room step
  # (stack.mjs room) reads it, redeems it with a fresh approver did:key, and answers the step-ups. DEV ONLY: the claim
  # code sits beside the token in the volume.
  # A failure does not stop the stack (the HCP phase needs no room): the room step reports what the file holds.
  vtc --config "$CONFIG" admin enrol-approver --did "$ADMIN_DID" --ttl 86400 2> "$DIR/approver-invite.txt" ||
    echo "vtc admin enrol-approver failed (see $DIR/approver-invite.txt); stack.mjs room will refuse" >&2
  chmod 600 "$DIR/approver-invite.txt"
  printf '%s' "$PUBLIC_URL" > "$MARKER"
fi

exec vtc --config "$CONFIG"
