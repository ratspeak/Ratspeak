#!/usr/bin/env bash
# Verify Ratspeak's macOS DMG for one architecture: Ratspeak alone, hardened
# and validly signed, built for the macOS floor and linking only the system,
# beside an Applications link and Finder's layout. --developer-id also requires
# a Developer ID signature with a secure timestamp. Ratspeak Core is its own
# download.
set -euo pipefail

usage() {
  echo "usage: $0 [--no-layout] [--developer-id] <dmg-path> <expected-arch>" >&2
  exit 2
}

# bundle.macOS.minimumSystemVersion; SMAppService needs 13.
minimum_macos="${MINIMUM_MACOS:-13.0}"
layout=true
developer_id=false
while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-layout) layout=false; shift ;;
    --developer-id) developer_id=true; shift ;;
    --) shift; break ;;
    -*) usage ;;
    *) break ;;
  esac
done
[ "$#" -eq 2 ] || usage
dmg_path="$1"
expected_arch="$2"

messenger="Ratspeak.app"; messenger_id="org.ratspeak.desktop"

mount_dir="$(mktemp -d)"
cleanup() {
  hdiutil detach "$mount_dir" >/dev/null 2>&1 || true
  rmdir "$mount_dir" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "$*" >&2
  exit 1
}

hdiutil attach -nobrowse -readonly -mountpoint "$mount_dir" "$dmg_path" >/dev/null

if [ "$layout" = true ]; then
  [ -f "$mount_dir/.DS_Store" ] || fail "Missing Finder .DS_Store layout metadata in $dmg_path"
  [ -f "$mount_dir/.background/dmg-background.tiff" ] || fail "Missing DMG background image in $dmg_path"
  strings "$mount_dir/.DS_Store" | grep -q "dmg-background.tiff" ||
    fail "Finder metadata in $dmg_path does not reference dmg-background.tiff"
  [ -f "$mount_dir/.VolumeIcon.icns" ] || fail "Missing volume icon in $dmg_path"
fi

[ "$(readlink "$mount_dir/Applications" 2>/dev/null)" = "/Applications" ] ||
  fail "Missing Applications link in $dmg_path"

apps="$(cd "$mount_dir" && find . -maxdepth 1 -name '*.app' | sed 's|^\./||' | sort)"
[ "$apps" = "$messenger" ] ||
  fail "Expected exactly $messenger in $dmg_path, found: $(echo "$apps" | tr '\n' ',')"

team=""
# One bundle's identity, executable architecture, macOS floor, links and signature.
check_bundle() {
  local bundle="$1" expected_id="$2"
  local plist="$bundle/Contents/Info.plist" id executable binary arch flags
  local name minimum minos links signature bundle_team
  name="$(basename "$bundle")"
  id="$(plutil -extract CFBundleIdentifier raw -o - "$plist")"
  [ "$id" = "$expected_id" ] || fail "$(basename "$bundle") is $id, expected $expected_id"
  executable="$(plutil -extract CFBundleExecutable raw -o - "$plist")"
  binary="$bundle/Contents/MacOS/$executable"
  [ -f "$binary" ] || fail "Missing executable $binary"
  arch="$(lipo -archs "$binary")"
  [ "$arch" = "$expected_arch" ] ||
    fail "Unexpected architecture for $(basename "$bundle"): expected $expected_arch, got $arch"
  minimum="$(plutil -extract LSMinimumSystemVersion raw -o - "$plist" 2>/dev/null || true)"
  [ "$minimum" = "$minimum_macos" ] ||
    fail "$name declares LSMinimumSystemVersion ${minimum:-none}, expected $minimum_macos"
  # rustc and cc read one MACOSX_DEPLOYMENT_TARGET; the link records it.
  minos="$(vtool -show-build "$binary" | awk '$1 == "minos" { print $2 }' | sort -u | tr '\n' ' ')"
  [ "$minos" = "$minimum_macos " ] ||
    fail "$name's executable targets macOS ${minos:-unknown}, expected $minimum_macos"
  links="$(otool -L "$binary" | awk 'NR > 1 { print $1 }' | grep -vE '^/(usr/lib|System/Library)/' || true)"
  [ -z "$links" ] || fail "$name links outside the system: $(echo "$links" | tr '\n' ' ')"
  signature="$(codesign -dvv "$bundle" 2>&1)"
  flags="$(echo "$signature" | sed -n 's/.*flags=0x[0-9a-f]*(\([^)]*\)).*/\1/p')"
  case ",$flags," in
    *,runtime,*) ;;
    *) fail "$name is not signed with the hardened runtime (flags: ${flags:-none})" ;;
  esac
  bundle_team="$(echo "$signature" | sed -n 's/^TeamIdentifier=//p')"
  if [ -z "$team" ]; then
    team="${bundle_team:-none}"
  elif [ "${bundle_team:-none}" != "$team" ]; then
    fail "$name is signed by team ${bundle_team:-none}, the others by $team"
  fi
  if [ "$developer_id" = true ]; then
    case ",$flags," in
      *,adhoc,*) fail "$name is signed ad hoc, not with Developer ID" ;;
    esac
    grep -q '^Authority=Developer ID Application: ' <<<"$signature" ||
      fail "$name is not signed with a Developer ID Application certificate"
    grep -q '^Timestamp=' <<<"$signature" ||
      fail "$name's signature carries no secure timestamp"
    case "$team" in
      "" | none | "not set") fail "$name's signature names no team" ;;
    esac
  fi
}

# A launch agent carries its own label and starts a program its own bundle
# carries.
check_agent() {
  local app="$1" name="$2" expected_label="$3"
  local agent="$app/Contents/Library/LaunchAgents/$name.plist" label program
  [ -f "$agent" ] || fail "Missing launch agent $name in $(basename "$app")"
  label="$(plutil -extract Label raw -o - "$agent")"
  [ "$label" = "$expected_label" ] || fail "Launch agent $name is labelled $label, expected $expected_label"
  program="$(plutil -extract BundleProgram raw -o - "$agent")"
  [ -f "$app/$program" ] || fail "Launch agent $name starts $program, which $(basename "$app") lacks"
}

messenger_app="$mount_dir/$messenger"
check_bundle "$messenger_app" "$messenger_id"
check_agent "$messenger_app" org.ratspeak.desktop.app "org.ratspeak.desktop.app"
file "$messenger_app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw -o - "$messenger_app/Contents/Info.plist")"
codesign -dv --verbose=4 "$messenger_app" 2>&1 | sed -n '1,36p'
codesign --verify --deep --strict --verbose=4 "$messenger_app"
