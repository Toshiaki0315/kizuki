#!/usr/bin/env bash
# Build the distributable Kizuki DMG from a signed Kizuki.app and verify it.
#
# Usage: make_dmg.sh APP_PATH OUTPUT_DMG VERSION
#
# The image uses APFS, which keeps file names exactly as they were signed. HFS+ (the
# filesystem of Tauri's own DMG) rewrites Japanese names such as "ヒストグラム法 (HBOS).py"
# into decomposed Unicode, which breaks the app's code signature after it is copied out.
set -euo pipefail

USAGE="usage: make_dmg.sh APP_PATH OUTPUT_DMG VERSION"
APP="${1:?$USAGE}"
OUT="${2:?$USAGE}"
VERSION="${3:?$USAGE}"
CHECK="$(dirname "${BASH_SOURCE[0]}")/check_bundle.sh"
[[ -d "$APP" ]] || { echo "App not found: $APP" >&2; exit 1; }

# macOS 26 and later deprecate `hdiutil create/attach/detach` in favour of
# `diskutil image`; older systems only have hdiutil, so pick whichever exists.
if diskutil image info --help >/dev/null 2>&1; then
  # diskutil prints progress percentages on stderr: show them only if it fails.
  create_image() {
    diskutil image create from --format UDZO --volumeName Kizuki "$1" "$2" >/dev/null 2>"$WORK/create.log" ||
      { cat "$WORK/create.log" >&2; return 1; }
  }
  attach_readonly() { diskutil image attach --readOnly --nobrowse --mountPoint "$2" "$1" >/dev/null; }
  detach_image() { diskutil eject "$1" >/dev/null 2>&1; }
else
  create_image() { hdiutil create -volname Kizuki -srcfolder "$1" -fs APFS -format UDZO -ov "$2" >/dev/null; }
  attach_readonly() { hdiutil attach -nobrowse -readonly -mountpoint "$2" "$1" >/dev/null; }
  detach_image() { hdiutil detach "$1" -quiet 2>/dev/null; }
fi

WORK="$(mktemp -d)"
MOUNT="$WORK/mnt"
cleanup() {
  if mount | grep -q " on $MOUNT "; then detach_image "$MOUNT" || true; fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# Stage the volume: the app plus a shortcut to /Applications for drag-and-drop install.
mkdir -p "$WORK/stage"
ditto "$APP" "$WORK/stage/Kizuki.app"
ln -s /Applications "$WORK/stage/Applications"
bash "$CHECK" "$APP" "$VERSION" "$WORK/stage"

mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
create_image "$WORK/stage" "$OUT"

# Verify like a user installs it: mount read-only, copy the app out, check the signature.
mkdir -p "$WORK/installed"
attach_readonly "$OUT" "$MOUNT"
ditto "$MOUNT/Kizuki.app" "$WORK/installed/Kizuki.app"
detach_image "$MOUNT"
codesign --verify --deep --strict "$WORK/installed/Kizuki.app"
echo "Verified signature of the app copied from the DMG."
bash "$CHECK" "$WORK/installed/Kizuki.app" "$VERSION"
echo "$OUT"
