#!/usr/bin/env bash
# A signed arm64 release APK of Ratspeak for installing on a device. Gradle
# signs it with the upload key when src-tauri/gen/android/keystore.properties
# names one; otherwise it is aligned and signed here with the debug key
# (~/.android/debug.keystore), as local Ratspeak Core builds are, since the
# two apps must share a signer. Needs ANDROID_HOME and ANDROID_NDK_HOME.
#   build-android-apk.sh [--out <apk>]   (default: dist/android/Ratspeak-<version>-android-arm64.apk)
set -euo pipefail
cd "$(dirname "$0")/../.."

out=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --out) out=${2:?--out needs a path}; shift 2 ;;
        *) echo "usage: $0 [--out <apk>]" >&2; exit 2 ;;
    esac
done
version=$(tr -d '[:space:]' < VERSION)
[[ -n "$out" ]] || out="dist/android/Ratspeak-${version}-android-arm64.apk"
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac

build_tools=$(find "${ANDROID_HOME:?}/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
[[ -x "$build_tools/apksigner" ]] || { echo "no Android build-tools in $ANDROID_HOME" >&2; exit 1; }

bash dashboard/build-css.sh
# A debug-key build trusts only its own key; store builds need the pins.
[[ -f src-tauri/gen/android/keystore.properties ]] || export RATSPEAK_TEST_SIGNING=1
bash scripts/release/build-android-natives.sh --release arm64-v8a

apks=src-tauri/gen/android/app/build/outputs/apk/universal/release
mkdir -p "$(dirname "$out")"
if [[ -f src-tauri/gen/android/keystore.properties ]]; then
    cp "$apks/app-universal-release.apk" "$out"
else
    aligned=$(mktemp "${TMPDIR:-/tmp}/ratspeak-aligned.XXXXXX")
    trap 'rm -f "$aligned"' EXIT
    # -P 16 keeps the native libraries on the 16 KiB pages Gradle gave them.
    "$build_tools/zipalign" -f -P 16 4 "$apks/app-universal-release-unsigned.apk" "$aligned"
    "$build_tools/apksigner" sign \
        --ks "$HOME/.android/debug.keystore" --ks-pass pass:android \
        --ks-key-alias androiddebugkey --key-pass pass:android \
        --out "$out" "$aligned"
fi
"$build_tools/apksigner" verify "$out"
python3 scripts/release/assert-android-jni-boundaries.py archive "$out"
python3 scripts/release/assert-android-page-alignment.py "$out"
echo "$(($(stat -f%z "$out" 2>/dev/null || stat -c%s "$out") / 1048576)) MB  $out"
