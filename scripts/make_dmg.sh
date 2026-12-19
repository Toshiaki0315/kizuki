#!/usr/bin/env bash
# Build the distributable Kizuki DMG from a signed Kizuki.app and verify it.
#
# Usage: make_dmg.sh APP_PATH OUTPUT_DMG
#
# The image uses APFS, which keeps file names exactly as they were signed. HFS+ (the
# filesystem of Tauri's own DMG) rewrites Japanese names such as "ヒストグラム法 (HBOS).py"
# into decomposed Unicode, which breaks the app's code signature after it is copied out.
set -euo pipefail

APP="${1:?usage: make_dmg.sh APP_PATH OUTPUT_DMG}"
OUT="${2:?usage: make_dmg.sh APP_PATH OUTPUT_DMG}"
[[ -d "$APP" ]] || { echo "App not found: $APP" >&2; exit 1; }

WORK="$(mktemp -d)"
MOUNT="$WORK/mnt"
cleanup() {
  [[ -d "$MOUNT" ]] && hdiutil detach "$MOUNT" -quiet 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

# Stage the volume: the app plus a shortcut to /Applications for drag-and-drop install.
mkdir -p "$WORK/stage"
ditto "$APP" "$WORK/stage/Kizuki.app"
ln -s /Applications "$WORK/stage/Applications"

mkdir -p "$(dirname "$OUT")"
hdiutil create -volname Kizuki -srcfolder "$WORK/stage" -fs APFS -format UDZO -ov "$OUT" >/dev/null

# Verify like a user installs it: mount read-only, copy the app out, check the signature.
mkdir -p "$MOUNT" "$WORK/installed"
hdiutil attach -nobrowse -readonly -mountpoint "$MOUNT" "$OUT" >/dev/null
ditto "$MOUNT/Kizuki.app" "$WORK/installed/Kizuki.app"
codesign --verify --deep --strict "$WORK/installed/Kizuki.app"
echo "Verified signature of the app copied from the DMG."
echo "$OUT"
