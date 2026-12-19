#!/usr/bin/env bash
# Kizuki: check what a built app (and the folder a DMG is made from) contains, before it ships.
#
# Usage: check_bundle.sh APP_PATH VERSION [DMG_STAGE_DIR]
#
# - the app's version is VERSION;
# - every method script, both requirements files, the setup script, every sample CSV and the
#   icon are in Contents/Resources (the requirements files byte for byte as in the repository);
# - DMG_STAGE_DIR, when given, holds Kizuki.app and an Applications link to drag it onto.
# Run by `make dmg` (scripts/make_dmg.sh); tested by tests/test_release.py.
set -euo pipefail

APP="${1:?usage: check_bundle.sh APP_PATH VERSION [DMG_STAGE_DIR]}"
VERSION="${2:?usage: check_bundle.sh APP_PATH VERSION [DMG_STAGE_DIR]}"
STAGE="${3:-}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RES="$APP/Contents/Resources"
problems=()

shipped_version="$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist" 2>/dev/null || echo "?")"
[[ "$shipped_version" == "$VERSION" ]] || problems+=("version is $shipped_version, expected $VERSION")
[[ -f "$APP/Contents/MacOS/kizuki" ]] || problems+=("missing Contents/MacOS/kizuki")
[[ -f "$RES/icon.icns" ]] || problems+=("missing the icon (Resources/icon.icns)")

for script in "$ROOT"/methods/*.py; do
  [[ -f "$RES/methods/$(basename "$script")" ]] || problems+=("missing methods/$(basename "$script")")
done
for name in requirements.txt requirements.lock; do
  cmp -s "$ROOT/methods/$name" "$RES/methods/$name" || problems+=("methods/$name is missing or differs from the repository")
done
[[ -f "$RES/scripts/setup_python.sh" ]] || problems+=("missing scripts/setup_python.sh")

expected_samples="$(cd "$ROOT/samples" && ls -- *.csv | sort)"
shipped_samples="$( (cd "$RES/samples" 2>/dev/null && ls -- *.csv 2>/dev/null) | sort)"
if [[ "$expected_samples" != "$shipped_samples" ]]; then
  # diff exits 1 when they differ: that is the point here, not an error.
  changes="$(diff <(echo "$expected_samples") <(echo "$shipped_samples") | grep '^[<>]' | tr '\n' ' ' || true)"
  problems+=("samples differ: $changes")
fi

if [[ -n "$STAGE" ]]; then
  [[ -d "$STAGE/Kizuki.app" ]] || problems+=("the DMG folder has no Kizuki.app")
  [[ -L "$STAGE/Applications" && "$(readlink "$STAGE/Applications")" == "/Applications" ]] ||
    problems+=("the DMG folder has no Applications link to drag the app onto")
fi

if ((${#problems[@]})); then
  printf 'Bundle check failed (%s):\n' "$APP" >&2
  printf '  - %s\n' "${problems[@]}" >&2
  exit 1
fi
echo "Bundle contents OK: $APP ($VERSION)"
