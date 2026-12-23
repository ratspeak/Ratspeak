#!/usr/bin/env bash
# Builds Ratspeak for an iPhone, signed automatically with the project's team,
# then prints the .app. Builds for any iPhone, so none needs to be connected;
# Xcode registers what signing needs (-allowProvisioningUpdates).
#   build-device.sh [--debug] [--bundle-id ID] [--group ID] [--derived-data DIR]
# Every build is the release's identity, org.ratspeak.apple in Ratspeak Core's
# App Group, group.org.ratspeak.core, with the project's entitlements; --bundle-id
# and --group replace either for a test signing. --client is accepted, as every
# build is Ratspeak Core's client now. CARGO_TARGET_DIR is passed to cargo.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")

configuration=release
bundle_id=""
group=group.org.ratspeak.core
derived=${RATSPEAK_IOS_DERIVED_DATA:-$repo/src-tauri/target/ios-derived-data}
while [[ $# -gt 0 ]]; do
    case "$1" in
        --client) shift ;;
        --debug) configuration=debug; shift ;;
        --bundle-id) bundle_id=$2; shift 2 ;;
        --group) group=$2; shift 2 ;;
        --derived-data) derived=$2; shift 2 ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
    esac
done
case "$derived" in /*) ;; *) derived="$PWD/$derived" ;; esac

settings=("RATSPEAK_APP_GROUP=$group")
if [[ -n "$bundle_id" ]]; then settings+=("PRODUCT_BUNDLE_IDENTIFIER=$bundle_id\$(RATSPEAK_BUNDLE_SUFFIX)"); fi
settings+=(CODE_SIGN_STYLE=Automatic)

apple="$repo/src-tauri/gen/apple"
# Both are gitignored; the project lists them as folders.
mkdir -p "$apple/assets" "$apple/Externals"
xcodebuild -project "$apple/ratspeak.xcodeproj" -scheme ratspeak_iOS -configuration "$configuration" \
    -destination 'generic/platform=iOS' -derivedDataPath "$derived" -allowProvisioningUpdates \
    "${settings[@]}" build

app="$derived/Build/Products/$configuration-iphoneos/Ratspeak.app"
codesign --verify --strict "$app"
entitlements=$(codesign -d --entitlements - --xml "$app" 2>/dev/null | plutil -convert json -o - -)
groups=$(plutil -extract 'com\.apple\.security\.application-groups' json -o - - <<<"$entitlements")
[[ "$groups" == "[\"$group\"]" ]] || { echo "the app is not in $group: $groups" >&2; exit 1; }
info_group=$(plutil -extract RatspeakAppGroup raw -o - "$app/Info.plist")
[[ "$info_group" == "$group" ]] || { echo "Info.plist names $info_group, not $group" >&2; exit 1; }
du -sh "$app" | awk '{print "  " $0}'
echo "$app"
