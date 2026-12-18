#!/usr/bin/env bash
# Verify the exact final macOS artifact set and write its checksum manifest.
set -euo pipefail

usage="usage: finalize-macos-dmgs.sh RELEASE_VERSION NOTARIZED [ARCHES]"
release_version="${1:?$usage}"
notarized="${2:?$usage}"
arches="${3:-arm64 x86_64}"
if [[ "$release_version" == *"/"* || "$release_version" == *"\\"* ]]; then
  echo "Release version must not contain path separators: $release_version" >&2
  exit 1
fi
if [[ "$notarized" != "true" && "$notarized" != "false" ]]; then
  echo "NOTARIZED must be true or false" >&2
  exit 1
fi

# Release assets name the product without spaces: Ratspeak, RatspeakCore.
product="$(plutil -extract productName raw -o - src-tauri/tauri.conf.json)"
prefix="${product// /}"
declare -a artifacts=()
for arch in $arches; do
  case "$arch" in
    arm64) artifacts+=("dist/macos/${prefix}-${release_version}-macos-arm64.dmg:arm64") ;;
    x86_64) artifacts+=("dist/macos/${prefix}-${release_version}-macos-x64.dmg:x86_64") ;;
    *)
      echo "Unknown macOS architecture: $arch" >&2
      exit 1
      ;;
  esac
done

for artifact in "${artifacts[@]}"; do
  dmg="${artifact%%:*}"
  expected_arch="${artifact##*:}"
  test -f "$dmg"
  hdiutil verify "$dmg"
  if [[ "$notarized" == "true" ]]; then
    bash scripts/release/verify-macos-dmg.sh --developer-id "$dmg" "$expected_arch"
  else
    bash scripts/release/verify-macos-dmg.sh "$dmg" "$expected_arch"
  fi
  if [[ "$notarized" == "true" ]]; then
    codesign --verify --strict --verbose=2 "$dmg"
    xcrun stapler validate -v "$dmg"
    spctl -a -vv -t open --context context:primary-signature "$dmg"
    # The app carries its own ticket, for a first launch offline.
    mount="$(mktemp -d)"
    hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" >/dev/null
    stapled=0
    xcrun stapler validate -v "$mount/$product.app" && spctl -a -vv -t exec "$mount/$product.app" || stapled=$?
    hdiutil detach "$mount" >/dev/null || hdiutil detach -force "$mount" >/dev/null
    rmdir "$mount"
    if [[ "$stapled" -ne 0 ]]; then
      echo "$product.app in $dmg carries no valid notarization ticket" >&2
      exit 1
    fi
  fi
done

bash scripts/release/assert-no-tauri-dev-url.sh dist/macos

# build-macos-dmg.sh writes its own manifest, stale once notarization staples.
rm -f dist/macos/checksums-macos.txt
checksum_file="checksums-macos.txt"
: > "$checksum_file"
find dist/macos -type f -print0 |
  sort -z |
  while IFS= read -r -d '' artifact; do
    hash="$(shasum -a 256 "$artifact" | cut -d ' ' -f 1)"
    printf '%s  %s\n' "$hash" "$(basename "$artifact")" >> "$checksum_file"
done
test -s "$checksum_file"
mv "$checksum_file" dist/macos/checksums-macos.txt
