#!/usr/bin/env bash
# Builds Ratspeak's Android package: its alerts library, then the app,
# whose own library the Tauri CLI builds. Ratspeak Core is its own app,
# built in its own repo. Needs ANDROID_NDK_HOME.
#   build-android-natives.sh [--release] [--libs-only] [abi ...]   (default: arm64-v8a)
# --libs-only stops before the app, for a release build that runs the Tauri
# CLI itself.
set -euo pipefail
cd "$(dirname "$0")/../.."

release=()
if [[ "${1:-}" == "--release" ]]; then
    release=(--release)
    shift
fi
libs_only=0
if [[ "${1:-}" == "--libs-only" ]]; then
    libs_only=1
    shift
fi
abis=("$@")
[[ ${#abis[@]} -gt 0 ]] || abis=(arm64-v8a)

# Ratspeak's alerts, in :alerts, which Ratspeak Core's service binds.
toolchain="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64"
target_dir=${CARGO_TARGET_DIR:-target}
case "$target_dir" in /*) ;; *) target_dir="$PWD/$target_dir" ;; esac
profile=debug
if [[ ${#release[@]} -gt 0 ]]; then
    profile=release
    export CARGO_PROFILE_RELEASE_LTO=true CARGO_PROFILE_RELEASE_STRIP=true CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1
fi
# Only this run's ABIs: a library left from an earlier build would ship too.
rm -rf src-tauri/gen/android/app/build/jniLibs
for abi in "${abis[@]}"; do
    case "$abi" in
        arm64-v8a) triple=aarch64-linux-android clang=aarch64-linux-android ;;
        armeabi-v7a) triple=armv7-linux-androideabi clang=armv7a-linux-androideabi ;;
        x86_64) triple=x86_64-linux-android clang=x86_64-linux-android ;;
        *) echo "unknown ABI: $abi" >&2; exit 2 ;;
    esac
    upper_triple=$(echo "$triple" | tr '[:lower:]-' '[:upper:]_')
    export "CARGO_TARGET_${upper_triple}_LINKER=$toolchain/bin/${clang}28-clang"
    CARGO_TARGET_DIR="$target_dir" \
        cargo build --locked --manifest-path android/alerts/Cargo.toml --target "$triple" ${release[@]+"${release[@]}"}
    out="src-tauri/gen/android/app/build/jniLibs/$abi"
    mkdir -p "$out"
    cp "$target_dir/$triple/$profile/libratspeak_alerts.so" "$out/"
    if [[ "$profile" == debug ]]; then
        "$toolchain/bin/llvm-strip" --strip-debug "$out/libratspeak_alerts.so"
    fi
done

[[ $libs_only -eq 1 ]] && exit 0

targets=()
for abi in "${abis[@]}"; do
    case "$abi" in
        arm64-v8a) targets+=(aarch64) ;;
        armeabi-v7a) targets+=(armv7) ;;
        x86_64) targets+=(x86_64) ;;
        *) echo "unknown ABI: $abi" >&2; exit 2 ;;
    esac
done
debug=(--debug)
[[ ${#release[@]} -gt 0 ]] && debug=()
cd src-tauri
cargo tauri android build --apk ${debug[@]+"${debug[@]}"} --target "${targets[@]}"

shopt -s nullglob
apks=(gen/android/app/build/outputs/apk/*/*/*.apk)
[[ ${#apks[@]} -gt 0 ]] || { echo "no APK was built" >&2; exit 1; }
for apk in "${apks[@]}"; do
    echo "$(($(stat -f%z "$apk" 2>/dev/null || stat -c%s "$apk") / 1048576)) MB  $apk"
done
