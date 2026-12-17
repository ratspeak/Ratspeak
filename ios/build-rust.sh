#!/usr/bin/env bash
# Builds Ratspeak's iOS Rust library (libapp.a) from the Xcode build phase in
# src-tauri/gen/apple/project.yml, as Ratspeak Core's ios/build-rust.sh
# does, so any xcodebuild or Xcode build works without a running `tauri ios`.
# Reads PLATFORM_NAME, CONFIGURATION and SRCROOT from Xcode; CARGO_TARGET_DIR
# from the caller (default src-tauri/target).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")

case "${PLATFORM_NAME:?run from an Xcode build phase}" in
    iphoneos) triple=aarch64-apple-ios ;;
    iphonesimulator) triple=aarch64-apple-ios-sim ;;
    *) echo "unsupported platform: $PLATFORM_NAME" >&2; exit 2 ;;
esac
profile=debug
flags=()
if [[ "${CONFIGURATION:?}" == release ]]; then
    profile=release
    flags=(--release)
fi
target_dir=${CARGO_TARGET_DIR:-$repo/src-tauri/target}
case "$target_dir" in /*) ;; *) target_dir="$repo/$target_dir" ;; esac
out="${SRCROOT:?}/Externals/arm64/$CONFIGURATION"

# Xcode's environment (SDKROOT above all) would point every compiler at iOS,
# build scripts included, so cargo runs in a clean one.
# The cargo the caller runs (rustup's, Homebrew's, a CI image's), kept on the clean PATH.
cargo_dir=$(dirname "$(command -v cargo || echo "${CARGO_HOME:-$HOME/.cargo}/bin/cargo")")
cargo_env=(
    HOME="$HOME"
    PATH="$cargo_dir:${CARGO_HOME:-$HOME/.cargo}/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    TMPDIR="${TMPDIR:-/tmp}"
    CARGO_TARGET_DIR="$target_dir"
    IPHONEOS_DEPLOYMENT_TARGET="${IPHONEOS_DEPLOYMENT_TARGET:-15.0}"
)
for name in USER DEVELOPER_DIR CARGO_HOME RUSTUP_HOME RUSTUP_TOOLCHAIN RATSPEAK_DISPLAY_VERSION GITHUB_REF_NAME; do
    if [[ -n "${!name:-}" ]]; then cargo_env+=("$name=${!name}"); fi
done

# Built with custom-protocol, as the Tauri CLI builds it, so the window serves
# its bundled pages and never a dev server. The release profile is the
# manifest's own (LTO, one codegen unit).
env -i "${cargo_env[@]}" cargo build --locked \
    --manifest-path "$repo/src-tauri/Cargo.toml" --lib --target "$triple" \
    --features tauri/custom-protocol ${flags[@]+"${flags[@]}"}
mkdir -p "$out"
cp "$target_dir/$triple/$profile/libratspeak_lib.a" "$out/libapp.a"

# The notices `tauri ios build` would bundle, from tauri.conf.json: the project's assets folder.
/usr/bin/python3 "$repo/scripts/release/stage-bundle-resources.py" "$repo" ios "$SRCROOT/assets"
