#!/usr/bin/env bash
# Ratspeak's AppImage carries Ratspeak alone: Ratspeak Core is its own download.
# This checks the contents and that the app starts from it and stays up, on a
# throwaway profile, waiting for Ratspeak Core.
# Usage: smoke-appimage.sh RATSPEAK_APPIMAGE
set -euo pipefail

appimage="$(realpath "${1:?usage: smoke-appimage.sh RATSPEAK_APPIMAGE}")"
work="$(mktemp -d)"
profile="$work/profile"
app_pid=""
# shellcheck disable=SC2329 # run by the EXIT trap
cleanup() {
  [[ -z "$app_pid" ]] || kill "$app_pid" 2>/dev/null || true
  [[ -z "$app_pid" ]] || wait "$app_pid" 2>/dev/null || true
  pkill -x ratspeak 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

(cd "$work" && "$appimage" --appimage-extract >/dev/null)
test -x "$work/squashfs-root/usr/bin/ratspeak" || { echo "AppImage lacks usr/bin/ratspeak" >&2; exit 1; }
for binary in ratspeak-core ratspeakd ratspeakctl; do
  [[ ! -e "$work/squashfs-root/usr/bin/$binary" ]] ||
    { echo "Ratspeak's AppImage carries usr/bin/$binary: Ratspeak Core is its own download" >&2; exit 1; }
done

# Extract-and-run keeps the runner off FUSE.
mkdir -p "$profile"
APPIMAGE_EXTRACT_AND_RUN=1 RATSPEAK_DATA_DIR="$profile" \
  xvfb-run -a "$appimage" >"$work/app.log" 2>&1 &
app_pid=$!
started=""
for _ in $(seq 1 60); do
  if pgrep -x ratspeak >/dev/null; then started=1; break; fi
  kill -0 "$app_pid" 2>/dev/null || break
  sleep 1
done
if [[ -z "$started" ]]; then
  echo "Ratspeak never started from the AppImage:" >&2
  cat "$work/app.log" >&2
  exit 1
fi
sleep 10
if ! pgrep -x ratspeak >/dev/null; then
  echo "Ratspeak from the AppImage exited:" >&2
  cat "$work/app.log" >&2
  exit 1
fi
echo "Ratspeak started from the AppImage and stayed up"
