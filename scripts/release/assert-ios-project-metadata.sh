#!/usr/bin/env bash
set -euo pipefail

repo_root="${1:-.}"
dependency_set="$repo_root/release/dependency-set.json"
expected_version="${EXPECTED_IOS_VERSION:-$(node -p "require(process.argv[1]).product.marketingVersion" "$dependency_set")}"
expected_build="${EXPECTED_IOS_BUILD:-$(node -p "require(process.argv[1]).product.platformBuilds.iosBundleVersion" "$dependency_set")}"
project_model="$repo_root/src-tauri/gen/apple/project.yml"
project_file="$repo_root/src-tauri/gen/apple/ratspeak.xcodeproj/project.pbxproj"
info_plist="$repo_root/src-tauri/gen/apple/ratspeak_iOS/Info.plist"
privacy_manifest="$repo_root/src-tauri/gen/apple/ratspeak_iOS/PrivacyInfo.xcprivacy"
entitlements="$repo_root/src-tauri/gen/apple/ratspeak_iOS/ratspeak_iOS.entitlements"
expected_team_id="X92A7KF9SP"

for required_file in "$project_model" "$project_file" "$info_plist" "$privacy_manifest" "$entitlements"; do
  if [[ ! -f "$required_file" ]]; then
    echo "Required iOS project file is missing: $required_file" >&2
    exit 1
  fi
done

plist_raw() {
  plutil -extract "$2" raw -o - "$1" 2>/dev/null
}

plist_json() {
  plutil -extract "$2" json -o - "$1" 2>/dev/null
}

expect_raw() {
  local plist="$1" key="$2" expected="$3" actual
  actual="$(plist_raw "$plist" "$key" || true)"
  if [[ "$actual" != "$expected" ]]; then
    echo "$plist: expected $key=$expected, found ${actual:-<missing>}" >&2
    exit 1
  fi
}

expect_json() {
  local plist="$1" key="$2" expected="$3" actual
  actual="$(plist_json "$plist" "$key" || true)"
  if [[ "$actual" != "$expected" ]]; then
    echo "$plist: unexpected $key: ${actual:-<missing>}" >&2
    exit 1
  fi
}

plutil -lint "$info_plist" >/dev/null
plutil -lint "$privacy_manifest" >/dev/null
plutil -lint "$entitlements" >/dev/null

expect_raw "$info_plist" CFBundleIdentifier '$(PRODUCT_BUNDLE_IDENTIFIER)'
expect_raw "$info_plist" CFBundleShortVersionString "$expected_version"
expect_raw "$info_plist" CFBundleVersion "$expected_build"
expect_raw "$info_plist" LSRequiresIPhoneOS true
expect_raw "$info_plist" UILaunchStoryboardName LaunchScreen
expect_raw "$info_plist" RatspeakAppGroup '$(RATSPEAK_APP_GROUP)'
expect_json "$info_plist" CFBundleURLTypes '[{"CFBundleURLName":"ratspeak","CFBundleURLSchemes":["ratspeak","lxm","ratspeak-2"]}]'

# xcodegen regenerates Info.plist from project.yml at build time, so URL schemes
# edited only in the plist disappear from the built app.
model_url_types="$(ruby -ryaml -rjson -e 'puts JSON.generate(YAML.load_file(ARGV[0]).dig("targets", "ratspeak_iOS", "info", "properties", "CFBundleURLTypes"))' "$project_model" | python3 -c 'import json, sys; print(json.dumps(json.load(sys.stdin), sort_keys=True))')"
plist_url_types="$(plist_json "$info_plist" CFBundleURLTypes | python3 -c 'import json, sys; print(json.dumps(json.load(sys.stdin), sort_keys=True))')"
if [[ "$model_url_types" != "$plist_url_types" ]]; then
  echo "$project_model: CFBundleURLTypes $model_url_types does not match $info_plist: $plist_url_types" >&2
  exit 1
fi
expect_json "$info_plist" UIBackgroundModes '["audio","voip"]'
expect_json "$info_plist" UIRequiredDeviceCapabilities '["arm64","metal"]'
expect_json "$info_plist" UISupportedInterfaceOrientations '["UIInterfaceOrientationPortrait"]'
expect_json "$info_plist" 'UISupportedInterfaceOrientations~ipad' '["UIInterfaceOrientationPortrait","UIInterfaceOrientationPortraitUpsideDown","UIInterfaceOrientationLandscapeLeft","UIInterfaceOrientationLandscapeRight"]'

for permission_key in \
  NSCameraUsageDescription \
  NSLocalNetworkUsageDescription \
  NSMicrophoneUsageDescription \
  NSPhotoLibraryAddUsageDescription \
  NSPhotoLibraryUsageDescription; do
  if [[ -z "$(plist_raw "$info_plist" "$permission_key" || true)" ]]; then
    echo "$info_plist: missing or empty $permission_key" >&2
    exit 1
  fi
done

# Bluetooth is Ratspeak Core's, and standalone Ratspeak's host has none: no purpose strings.
for absent_key in NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription; do
  if plutil -extract "$absent_key" raw -o - "$info_plist" >/dev/null 2>&1; then
    echo "$info_plist: $absent_key must not be declared" >&2
    exit 1
  fi
done

if plutil -extract UIRequiresFullScreen raw -o - "$info_plist" >/dev/null 2>&1; then
  echo "$info_plist: UIRequiresFullScreen is deprecated and must not be declared" >&2
  exit 1
fi

for declaration in \
  'bundleIdPrefix: org.ratspeak.apple' \
  'PRODUCT_BUNDLE_IDENTIFIER: org.ratspeak.apple' \
  "DEVELOPMENT_TEAM: $expected_team_id" \
  'iOS: 15.0' \
  'TARGETED_DEVICE_FAMILY: "1,2"' \
  'path: ratspeak_iOS/PrivacyInfo.xcprivacy' \
  'buildPhase: resources' \
  'entitlements:' \
  'path: ratspeak_iOS/ratspeak_iOS.entitlements'; do
  if ! grep -Fq "$declaration" "$project_model"; then
    echo "$project_model: missing declaration: $declaration" >&2
    exit 1
  fi
done

team_setting_count="$(grep -Ec "DEVELOPMENT_TEAM = \"?$expected_team_id\"?;" "$project_file" || true)"
if [[ "$team_setting_count" -ne 4 ]]; then
  echo "$project_file: expected both targets' configurations to use team $expected_team_id, found $team_setting_count" >&2
  exit 1
fi

all_team_setting_count="$(grep -Fc 'DEVELOPMENT_TEAM = ' "$project_file" || true)"
if [[ "$all_team_setting_count" -ne "$team_setting_count" ]]; then
  echo "$project_file: contains a signing team other than $expected_team_id" >&2
  exit 1
fi

if grep -Fq 'CoreBluetooth.framework' "$project_model" "$project_file"; then
  echo "$project_model: Ratspeak links no CoreBluetooth" >&2
  exit 1
fi

if ! grep -Fq 'PrivacyInfo.xcprivacy in Resources' "$project_file"; then
  echo "$project_file: privacy manifest is not in the Resources phase" >&2
  exit 1
fi

# Multicast (Local Network discovery) is Ratspeak Core's tunnel's, never Ratspeak's.
if plutil -extract 'com\.apple\.developer\.networking\.multicast' raw -o - "$entitlements" >/dev/null 2>&1 || \
  grep -Fq 'com.apple.developer.networking.multicast' "$project_model"; then
  echo "$entitlements: Ratspeak must not request com.apple.developer.networking.multicast" >&2
  exit 1
fi

# The release build is Ratspeak Core's client: its App Group in every configuration.
expect_raw "$info_plist" RatspeakKeychainGroup '$(AppIdentifierPrefix)$(RATSPEAK_APP_GROUP)'
expect_json "$entitlements" keychain-access-groups \
  '["$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)","$(AppIdentifierPrefix)$(RATSPEAK_APP_GROUP)"]'
entitlement_groups="$(plist_json "$entitlements" 'com\.apple\.security\.application-groups' || true)"
if [[ "$entitlement_groups" != '["$(RATSPEAK_APP_GROUP)"]' ]]; then
  echo "$entitlements: com.apple.security.application-groups must be [\$(RATSPEAK_APP_GROUP)], found ${entitlement_groups:-<missing>}" >&2
  exit 1
fi
group_setting_count="$(grep -Fc 'RATSPEAK_APP_GROUP = group.org.ratspeak.core;' "$project_file" || true)"
if [[ "$group_setting_count" -ne 4 ]]; then
  echo "$project_file: expected both targets' configurations to name group.org.ratspeak.core, found $group_setting_count" >&2
  exit 1
fi
if ! grep -Fq 'RATSPEAK_APP_GROUP: group.org.ratspeak.core' "$project_model"; then
  echo "$project_model: RATSPEAK_APP_GROUP must be group.org.ratspeak.core" >&2
  exit 1
fi

entitlements_setting_count="$(grep -Fc 'CODE_SIGN_ENTITLEMENTS = ratspeak_iOS/ratspeak_iOS.entitlements;' "$project_file" || true)"
if [[ "$entitlements_setting_count" -ne 2 ]]; then
  echo "$project_file: expected both build configurations to sign the entitlements file, found $entitlements_setting_count" >&2
  exit 1
fi

# Ratspeak in the share sheet: its files land in the App Group, where Ratspeak looks for them.
share_info="$repo_root/src-tauri/gen/apple/RatspeakShare/Info.plist"
share_entitlements="$repo_root/src-tauri/gen/apple/RatspeakShare/RatspeakShare.entitlements"
plutil -lint "$share_info" "$share_entitlements" >/dev/null
expect_raw "$share_info" NSExtension.NSExtensionPointIdentifier com.apple.share-services
expect_raw "$share_info" RatspeakAppGroup '$(RATSPEAK_APP_GROUP)'
expect_raw "$share_info" CFBundleShortVersionString "$expected_version"
expect_raw "$share_info" CFBundleVersion "$expected_build"
expect_json "$share_entitlements" 'com\.apple\.security\.application-groups' '["$(RATSPEAK_APP_GROUP)"]'
for setting in 'PRODUCT_BUNDLE_IDENTIFIER = org.ratspeak.apple.share;' 'APPLICATION_EXTENSION_API_ONLY = YES;' \
  'CODE_SIGN_ENTITLEMENTS = RatspeakShare/RatspeakShare.entitlements;'; do
  if [[ "$(grep -Fc "$setting" "$project_file" || true)" -ne 2 ]]; then
    echo "$project_file: expected both share-sheet configurations to set $setting" >&2
    exit 1
  fi
done

# Every declaration of the build agrees: project.yml (xcodegen rewrites the plists from it) and
# tauri.conf.json (Android's versionCode, Tauri's iOS bundle version).
model_values() {
  sed -n "s/^[[:space:]]*$1:[[:space:]]*//p" "$project_model" | tr -d '"' | sort -u
}
if [[ "$(model_values CFBundleVersion)" != "$expected_build" || \
  "$(model_values CFBundleShortVersionString)" != "$expected_version" ]]; then
  echo "$project_model: every target must declare $expected_version ($expected_build)" >&2
  exit 1
fi
tauri_builds="$(node -p 'const b = require(process.argv[1]).bundle; `${b.android.versionCode} ${b.iOS.bundleVersion}`' \
  "$repo_root/src-tauri/tauri.conf.json")"
if [[ "$tauri_builds" != "$expected_build $expected_build" ]]; then
  echo "src-tauri/tauri.conf.json: Android versionCode and iOS bundleVersion must be $expected_build, found $tauri_builds" >&2
  exit 1
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$script_dir/assert-ios-privacy-manifest.sh" "$privacy_manifest"

echo "iOS project metadata is release-consistent."
