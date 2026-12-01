#!/bin/sh
# The HCP phase's VTA (hcp/compose.yml). First boot: render a non-interactive setup file, run `vta setup --from`, then
# append the [hcp] section setup cannot carry. Later boots (stack.mjs manage restarts it): serve. DEV ONLY: the seed is
# a plaintext file on the volume.
#
# PUBLIC_HOST is the VTA's quick-tunnel host: its DID is a did:webvh there, and messaging (DIDComm + TSP) goes through
# the mediator MEDIATOR_DID names. A did:webvh is bound to its host, so a volume made for another host is refused.
# HCP_MANAGEMENT_CLIENT: the one DID a held grant request is put to and the only DID HCP governance and tokenless entry
# creates are accepted from (the lab admin at first, then the phone: stack.mjs manage). HCP_CLIENT_OPERATOR_ID and
# _NAME: who operates the agent, shown on the consent checklist.
set -eu

: "${ADMIN_DID:?}" "${PUBLIC_HOST:?}" "${MEDIATOR_DID:?}" "${HCP_MANAGEMENT_CLIENT:?}" "${HCP_CLIENT_OPERATOR_ID:?}" "${HCP_CLIENT_OPERATOR_NAME:?}"
PORT="${VTA_PORT:-8100}"
CONFIG=/var/lib/vta/config.toml
MARKER=/var/lib/vta/.lab-public-url
PUBLIC_URL="https://$PUBLIC_HOST"

if [ -f "$CONFIG" ] && [ "$(cat "$MARKER" 2>/dev/null)" != "$PUBLIC_URL" ]; then
  echo "refusing to start: this volume was set up for $(cat "$MARKER" 2>/dev/null), not $PUBLIC_URL (stack.mjs down, then up)" >&2
  exit 1
fi

NL='
'
for pair in "HCP_MANAGEMENT_CLIENT=$HCP_MANAGEMENT_CLIENT" "HCP_CLIENT_OPERATOR_ID=$HCP_CLIENT_OPERATOR_ID" "HCP_CLIENT_OPERATOR_NAME=$HCP_CLIENT_OPERATOR_NAME"; do
  case "${pair#*=}" in
    *'"'*|*'\'*|*"$NL"*) echo "refusing to start: ${pair%%=*} contains a quote, a backslash or a newline" >&2; exit 1 ;;
  esac
done

if [ ! -f "$CONFIG" ]; then
  cat > /tmp/setup.toml <<TOML
config_path = "$CONFIG"
data_dir    = "/var/lib/vta/data"
vta_name    = "lab-hcp-vta"
public_url  = "$PUBLIC_URL"
admin_did   = "$ADMIN_DID"
admin_label = "lab-hcp-admin"

[server]
host = "0.0.0.0"
port = $PORT
cors_origins = ["$PUBLIC_URL"]
rate_limit_interval_secs = 1
rate_limit_burst = 60

[log]
level  = "info"
format = "text"

[secrets]
backend = "plaintext"

[messaging]
kind = "existing"
did  = "$MEDIATOR_DID"

[services]
didcomm = true
tsp     = true

[vta_did]
kind = "create_webvh"
url  = "$PUBLIC_URL"
TOML
  vta setup --from /tmp/setup.toml
  # The generated config already holds [[hcp.purposes]] (the defaults), which defines the table only implicitly, so
  # one explicit [hcp] header after it is valid TOML.
  printf '\n[hcp]\nmanagement_client = "%s"\n\n[hcp.client_operator]\nid = "%s"\nname = "%s"\n' \
    "$HCP_MANAGEMENT_CLIENT" "$HCP_CLIENT_OPERATOR_ID" "$HCP_CLIENT_OPERATOR_NAME" >> "$CONFIG"
  echo "$PUBLIC_URL" > "$MARKER"
fi

exec vta --config "$CONFIG"
