#!/usr/bin/env bash
# Builds this repository's app into its macOS DMG, one image per architecture:
# the app beside an Applications link, on Finder's layout.
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
usage: build-macos-dmg.sh [--arch arm64|x86_64|all] [--debug] [--no-layout]
                  [--notarize | --notarize-app] [--out DIR] [--version LABEL]

  --notarize-app           notarize and staple the app before its DMG is made
  --notarize               that, then notarize and staple the DMG too

  APPLE_SIGNING_IDENTITY   Developer ID Application identity; unset signs ad hoc
  NOTARY_KEYCHAIN_PROFILE  notarytool keychain profile, for notarizing (or
                           APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID)

The layout is set by Finder through AppleScript, so the terminal needs leave to
control Finder (System Settings > Privacy & Security > Automation); --no-layout
skips it.
EOF
  exit 2
}

fail() {
  echo "$*" >&2
  exit 1
}

arches=(arm64 x86_64)
debug=false
layout=true
notarize=false
notarize_app=false
out=""
version=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --arch)
      [ "$#" -ge 2 ] || usage
      case "$2" in
        all) arches=(arm64 x86_64) ;;
        arm64 | x86_64) arches=("$2") ;;
        *) usage ;;
      esac
      shift
      ;;
    --debug) debug=true ;;
    --no-layout) layout=false ;;
    --notarize) notarize=true notarize_app=true ;;
    --notarize-app) notarize_app=true ;;
    --out)
      [ "$#" -ge 2 ] || usage
      out="$2"
      shift
      ;;
    --version)
      [ "$#" -ge 2 ] || usage
      version="$2"
      shift
      ;;
    *) usage ;;
  esac
  shift
done

[ "$(uname -s)" = Darwin ] || fail "A macOS DMG builds on macOS"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="${out:-$root/dist/macos}"
version="${version:-$(tr -d '[:space:]' <"$root/VERSION")}"
case "$version" in
  "" | */* | *\\*) fail "Bad version label: '$version'" ;;
esac

# One macOS floor for the app and the C it links (rustc and cc both read
# MACOSX_DEPLOYMENT_TARGET); SMAppService needs 13.
conf="$root/src-tauri/tauri.conf.json"
MACOSX_DEPLOYMENT_TARGET="$(plutil -extract bundle.macOS.minimumSystemVersion raw -o - "$conf")"
export MACOSX_DEPLOYMENT_TARGET
export MINIMUM_MACOS="$MACOSX_DEPLOYMENT_TARGET"

identity="${APPLE_SIGNING_IDENTITY:-}"
if [ "$notarize_app" = true ]; then
  [ -n "$identity" ] && [ "$identity" != "-" ] ||
    fail "Notarizing needs APPLE_SIGNING_IDENTITY, a Developer ID Application identity"
  if [ -z "${NOTARY_KEYCHAIN_PROFILE:-}" ]; then
    for name in APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
      [ -n "${!name:-}" ] ||
        fail "Notarizing needs NOTARY_KEYCHAIN_PROFILE, or APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID"
    done
  fi
fi

# Apple credentials never reach Tauri, which would notarize the app on its own;
# this script notarizes the app, then the DMG, as release-macos.yml does.
unset_env=(-u APPLE_ID -u APPLE_PASSWORD -u APPLE_TEAM_ID -u APPLE_API_KEY -u APPLE_API_ISSUER
  -u APPLE_API_KEY_PATH -u TAURI_CONFIG -u TAURI_DEV_HOST)
set_env=()
verify_flags=()
app_name="$(plutil -extract productName raw -o - "$conf")"
# Release assets name the product without spaces: Ratspeak, RatspeakCore.
prefix="${app_name// /}"
if [ -n "$identity" ]; then
  set_env+=(APPLE_SIGNING_IDENTITY="$identity")
else
  unset_env+=(-u APPLE_SIGNING_IDENTITY)
fi
if [ -n "$identity" ] && [ "$identity" != "-" ]; then
  verify_flags+=(--developer-id)
fi
if [ "$layout" = false ]; then
  verify_flags+=(--no-layout)
fi
volume="$app_name"

# Finder's window on the volume; positions are icon centres on dmg-background.tiff.
window_x=200
window_y=120
window_width=920
window_height=500
app_at="280, 246"
applications_at="640, 246"

work="$(mktemp -d)"
attached=""
cleanup() {
  if [ -n "$attached" ]; then
    hdiutil detach -force "$attached" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

target_dir() {
  cargo metadata --manifest-path "$1/Cargo.toml" --format-version 1 --no-deps |
    plutil -extract target_directory raw -o - -
}

# Builds the app, signed, and prints where its bundle is.
build_app() {
  local triple="$1"
  local profile=release args=(tauri build --target "$triple" --bundles app)
  if [ "$debug" = true ]; then
    profile=debug
    args+=(--debug)
  fi
  (cd "$root/src-tauri" && env "${unset_env[@]}" ${set_env[@]+"${set_env[@]}"} \
    cargo "${args[@]}" -- --locked) >&2 || return
  echo "$(target_dir "$root/src-tauri")/$triple/$profile/bundle/macos/$app_name.app"
}

# The version Finder shows comes from tauri.conf.json; the app reports VERSION.
check_version() {
  local app="$1" bundled expected
  bundled="$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")"
  expected="$(tr -d '[:space:]' <"$root/VERSION")"
  [ "$bundled" = "$expected" ] ||
    fail "$(basename "$app") carries version $bundled, but VERSION says $expected: keep tauri.conf.json's version in step"
}

detach() {
  for _ in 1 2 3 4 5; do
    if hdiutil detach -quiet "$1"; then
      return 0
    fi
    sleep 2
  done
  hdiutil detach -force "$1"
}

# hdiutil on a busy runner now and then fails with "Resource busy"; a retry clears it.
hdiutil_retry() {
  local attempt
  for attempt in 1 2 3 4 5; do
    hdiutil "$@" && return 0
    echo "hdiutil $1 failed (attempt $attempt of 5)" >&2
    sleep $((attempt * 5))
  done
  return 1
}

lay_out() {
  local image="$1" mount="/Volumes/$volume" device
  [ ! -e "$mount" ] || fail "Eject the volume at $mount first: Finder would lay out the wrong disk"
  device="$(hdiutil attach -readwrite -noverify -noautoopen "$image" | awk 'NR == 1 { print $1 }')"
  attached="$device"
  [ -d "$mount" ] || fail "$volume did not mount at $mount"
  osascript - "$volume" <<EOF ||
on run argv
  set volumeName to item 1 of argv
  tell application "Finder"
    repeat 20 times
      if exists disk volumeName then exit repeat
      delay 0.5
    end repeat
    tell disk volumeName
      open
      set current view of container window to icon view
      set toolbar visible of container window to false
      set statusbar visible of container window to false
      set the bounds of container window to {$window_x, $window_y, $((window_x + window_width)), $((window_y + window_height))}
      set viewOptions to the icon view options of container window
      set arrangement of viewOptions to not arranged
      set icon size of viewOptions to 128
      set text size of viewOptions to 13
      set background picture of viewOptions to file ".background:dmg-background.tiff"
      set position of item "$app_name.app" of container window to {$app_at}
      set position of item "Applications" of container window to {$applications_at}
      close
      open
      update without registering applications
      delay 2
      close
    end tell
  end tell
end run
EOF
    fail "Finder could not lay out $volume: allow this terminal to control Finder (System Settings > Privacy & Security > Automation), or pass --no-layout"
  for _ in $(seq 1 20); do
    [ -f "$mount/.DS_Store" ] && break
    sleep 0.5
  done
  [ -f "$mount/.DS_Store" ] || fail "Finder wrote no layout to $volume"
  # After Finder's pass, which deletes a volume icon it finds.
  cp "$root/src-tauri/icons/icon.icns" "$mount/.VolumeIcon.icns"
  xcrun SetFile -c icnC "$mount/.VolumeIcon.icns"
  xcrun SetFile -a C "$mount"
  chmod -Rf go-w "$mount" 2>/dev/null || true
  rm -rf "$mount/.fseventsd"
  sync
  detach "$device"
  attached=""
}

mkdir -p "$out"
built=()
for arch in "${arches[@]}"; do
  case "$arch" in
    arm64) triple=aarch64-apple-darwin label=arm64 ;;
    x86_64) triple=x86_64-apple-darwin label=x64 ;;
  esac
  echo "==> $app_name for $arch" >&2
  built_app="$(build_app "$triple")"
  check_version "$built_app"

  stage="$work/$arch"
  mkdir -p "$stage"
  ditto "$built_app" "$stage/$app_name.app"
  # A ticket stapled to the app itself lets its first launch pass offline.
  if [ "$notarize_app" = true ]; then
    NOTARY_WAIT_TIMEOUT="${NOTARY_WAIT_TIMEOUT:-30m}" \
      bash "$here/notarize-macos-dmgs.sh" submit "${out%/}-notarization/app-$arch" "$stage/$app_name.app" >&2
  fi
  ln -s /Applications "$stage/Applications"
  bash "$here/assert-no-tauri-dev-url.sh" "$stage" >&2

  dmg="$out/$prefix-$version-macos-$label.dmg"
  if [ "$layout" = true ]; then
    mkdir "$stage/.background"
    cp "$root/src-tauri/resources/macos/dmg-background.tiff" "$stage/.background/"
    rw="$work/$arch.rw.dmg"
    hdiutil_retry create -srcfolder "$stage" -volname "$volume" -fs HFS+ -format UDRW \
      -size "$(($(du -sm "$stage" | cut -f1) + 32))m" -ov "$rw" >&2
    lay_out "$rw"
    hdiutil_retry convert "$rw" -format UDZO -imagekey zlib-level=9 -ov -o "$dmg" >&2
  else
    hdiutil_retry create -srcfolder "$stage" -volname "$volume" -fs HFS+ -format UDZO \
      -imagekey zlib-level=9 -ov "$dmg" >&2
  fi
  if [ -n "$identity" ] && [ "$identity" != "-" ]; then
    codesign --force --sign "$identity" --timestamp "$dmg"
  fi
  hdiutil verify -quiet "$dmg"
  bash "$here/verify-macos-dmg.sh" ${verify_flags[@]+"${verify_flags[@]}"} "$dmg" "$arch" >&2
  built+=("$dmg")
done

if [ "$notarize" = true ]; then
  NOTARY_WAIT_TIMEOUT="${NOTARY_WAIT_TIMEOUT:-30m}" \
    bash "$here/notarize-macos-dmgs.sh" submit "$out/notarization" "${built[@]}"
  for dmg in "${built[@]}"; do
    codesign --verify --strict --verbose=2 "$dmg"
    xcrun stapler validate -v "$dmg"
    spctl -a -vv -t open --context context:primary-signature "$dmg"
  done
fi

# Every architecture of this version, so a later run for one keeps the others.
(
  cd "$out"
  shasum -a 256 "$prefix-$version-macos-"*.dmg
) >"$out/checksums-macos.txt"

signing="ad hoc (Gatekeeper will warn)"
if [ -n "$identity" ] && [ "$identity" != "-" ]; then
  signing="Developer ID"
  if [ "$notarize" = true ]; then
    signing="Developer ID, notarized and stapled"
  elif [ "$notarize_app" = true ]; then
    signing="Developer ID, app notarized and stapled"
  fi
fi
echo "Built ($signing):"
printf '  %s\n' "${built[@]}"
