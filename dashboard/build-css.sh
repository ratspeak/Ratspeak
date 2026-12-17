#!/bin/bash
# Build dashboard CSS: the modules listed in static/css/modules.txt,
# concatenated in that order. src-tauri/build.rs reads the same list.
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CSS_DIR="$SCRIPT_DIR/static/css"
OUT="$SCRIPT_DIR/static/style.css"

: > "$OUT"
while IFS= read -r module || [ -n "$module" ]; do
    module="${module%$'\r'}"
    [ -n "$module" ] || continue
    cat "$CSS_DIR/$module" >> "$OUT"
    printf '\n' >> "$OUT"
done < "$CSS_DIR/modules.txt"

# Keep this byte-for-byte equivalent to src-tauri/build.rs. A single output
# format prevents a shell rebuild and a Cargo rebuild from continuously
# replacing each other's bundle.
echo "Built $OUT ($(wc -l < "$OUT" | tr -d ' ') lines, $(wc -c < "$OUT" | tr -d ' ')B)"
