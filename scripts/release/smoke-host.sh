#!/usr/bin/env bash
# Starts a packaged ratspeakd on a throwaway profile, asks it for host_info
# through ratspeakctl and stops it: the installed host runs on this system.
set -euo pipefail

ratspeakd="${1:?usage: smoke-host.sh RATSPEAKD RATSPEAKCTL}"
ratspeakctl="${2:?usage: smoke-host.sh RATSPEAKD RATSPEAKCTL}"
profile="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ratspeak-smoke.XXXXXX")"
log="$profile.log"

"$ratspeakd" --data-dir "$profile" >"$log" 2>&1 &
host=$!
# shellcheck disable=SC2329 # run by the EXIT trap
cleanup() {
  kill "$host" 2>/dev/null || true
  rm -rf "$profile"
}
trap cleanup EXIT

for _ in $(seq 1 60); do
  if info="$("$ratspeakctl" --data-dir "$profile" host_info 2>/dev/null)"; then
    echo "$info"
    "$ratspeakctl" --data-dir "$profile" stop
    for _ in $(seq 1 30); do
      kill -0 "$host" 2>/dev/null || {
        wait "$host" || true
        echo "host started, answered host_info and stopped"
        exit 0
      }
      sleep 1
    done
    echo "ratspeakd did not exit after stop" >&2
    exit 1
  fi
  kill -0 "$host" 2>/dev/null || {
    echo "ratspeakd exited before it answered:" >&2
    cat "$log" >&2
    exit 1
  }
  sleep 1
done
echo "ratspeakd never answered host_info:" >&2
cat "$log" >&2
exit 1
