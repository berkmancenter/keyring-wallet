#!/usr/bin/env bash
# yarn-install.sh: `yarn install --immutable`, tried again when it fails.
#
#   bash scripts/ci/yarn-install.sh      in the directory the install runs in
#
# Why. An install runs the dependencies' own install scripts, and some of them download a binary with one request and
# no retry: @openwallet-foundation/askar-nodejs fetches its library from a GitHub release. When that one request is
# refused, the script exits non-zero and yarn fails the whole install, so a job went red for a download that worked a
# minute later (2026-11-30: "Failed to download: 618 jwt:expired", four times in an hour). A second try runs only what
# failed: yarn keeps what it fetched and built.
#
# A lockfile that would change (YN0028) is not a download and is never tried again: it fails the same way every time.
#
# Environment: YARN_INSTALL_TRIES (3), YARN_INSTALL_WAIT (seconds before the second try, 20; tripled for each later one).
# Exit: yarn's own status from the last try; 2 for a bad setting.
set -uo pipefail

tries=${YARN_INSTALL_TRIES:-3}
wait=${YARN_INSTALL_WAIT:-20}
case "$tries" in ''|*[!0-9]*|0) echo "yarn-install: YARN_INSTALL_TRIES must be a whole number above 0, not '$tries'" >&2; exit 2 ;; esac
case "$wait" in ''|*[!0-9]*) echo "yarn-install: YARN_INSTALL_WAIT must be a whole number of seconds, not '$wait'" >&2; exit 2 ;; esac

log=$(mktemp)
trap 'rm -f "$log"' EXIT

n=1
while :; do
  yarn install --immutable 2>&1 | tee "$log"
  rc=${PIPESTATUS[0]}
  if [ "$rc" -eq 0 ]; then
    if [ "$n" -gt 1 ]; then echo "::notice::yarn install succeeded on try $n of $tries"; fi
    exit 0
  fi
  if grep -q 'YN0028' "$log"; then
    echo "::error::yarn install failed (exit $rc): the lockfile would be modified (YN0028). Not tried again."
    exit "$rc"
  fi
  if [ "$n" -ge "$tries" ]; then
    echo "::error::yarn install failed on every one of $tries tries (last exit $rc)"
    exit "$rc"
  fi
  echo "::warning::yarn install failed (exit $rc) on try $n of $tries; trying again in ${wait}s"
  sleep "$wait"
  wait=$((wait * 3))
  n=$((n + 1))
done
