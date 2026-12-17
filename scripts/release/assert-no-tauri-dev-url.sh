#!/bin/bash
set -euo pipefail

PATTERN='TAURI_DEV_HOST|https?://((localhost|127\.0\.0\.1|0\.0\.0\.0):(1420|1430)|10\.[0-9.]+:[0-9]+|192\.168\.[0-9.]+:[0-9]+|172\.(1[6-9]|2[0-9]|3[0-1])\.[0-9.]+:[0-9]+)'
FAILED=0
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ "$#" -eq 0 ]; then
    set -- \
        "src-tauri/target/release/bundle" \
        "src-tauri/gen/android/app/build/outputs" \
        "src-tauri/gen/apple/build"
fi

scan_file() {
    local file="$1"
    local label="$2"
    local matches

    matches="$(LC_ALL=C grep -aEo "$PATTERN" "$file" 2>/dev/null | sort -u | head -20 || true)"
    if [ -n "$matches" ]; then
        echo "ERROR: possible Tauri dev URL found in $label" >&2
        echo "$matches" >&2
        FAILED=1
    fi
}

scan_archive() {
    local archive="$1"
    local entry matches

    if ! command -v unzip >/dev/null 2>&1; then
        echo "WARNING: unzip is unavailable; cannot inspect $archive" >&2
        return
    fi

    while IFS= read -r entry; do
        case "$entry" in
            *.conf|*.html|*.js|*.json|*.plist|*.txt|*.xml|*tauri.conf.json*)
                matches="$(unzip -p "$archive" "$entry" 2>/dev/null | LC_ALL=C grep -aEo "$PATTERN" | sort -u | head -20 || true)"
                if [ -n "$matches" ]; then
                    echo "ERROR: possible Tauri dev URL found in $archive:$entry" >&2
                    echo "$matches" >&2
                    FAILED=1
                fi
                ;;
        esac
    done < <(unzip -Z1 "$archive" 2>/dev/null || true)
}

# Linux packages compress their payload, so a byte scan of the package itself sees nothing.
scan_package() {
    local package="$1"
    local root file offset unpacked=yes

    root="$(mktemp -d "$WORK/package.XXXXXX")"
    case "$package" in
        *.deb)
            dpkg-deb --extract "$package" "$root" || unpacked=no
            ;;
        *.rpm)
            # Some rpm2cpio builds exit 1 after a complete stream; cpio still fails on a short one.
            (cd "$root" && { rpm2cpio "$package" || true; } | cpio --quiet -idm) || unpacked=no
            ;;
        *.AppImage)
            if ! offset="$("$package" --appimage-offset)" \
                || ! unsquashfs -no-progress -no-xattrs -offset "$offset" -dest "$root/squashfs-root" "$package" >/dev/null; then
                unpacked=no
            fi
            ;;
    esac
    if [ "$unpacked" = no ]; then
        echo "ERROR: cannot unpack $package to scan it" >&2
        FAILED=1
        return
    fi
    while IFS= read -r -d '' file; do
        scan_file "$file" "$package:${file#"$root"/}"
    done < <(find "$root" -type f -print0)
}

scan_target() {
    local target="$1"

    if [ ! -e "$target" ]; then
        echo "Skipping missing target: $target"
        return
    fi

    if [ -d "$target" ]; then
        while IFS= read -r -d '' file; do
            case "$file" in
                *.aab|*.apk|*.ipa|*.msix|*.zip)
                    scan_archive "$file"
                    ;;
                *.deb|*.rpm|*.AppImage)
                    scan_package "$(cd "$(dirname "$file")" && pwd)/$(basename "$file")"
                    ;;
            esac
            scan_file "$file" "$file"
        done < <(find "$target" -type f -print0)
    else
        case "$target" in
            *.aab|*.apk|*.ipa|*.msix|*.zip)
                scan_archive "$target"
                ;;
            *.deb|*.rpm|*.AppImage)
                scan_package "$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
                ;;
        esac
        scan_file "$target" "$target"
    fi
}

for target in "$@"; do
    scan_target "$target"
done

if [ "$FAILED" -ne 0 ]; then
    exit 1
fi

echo "No Tauri dev URL markers found."
