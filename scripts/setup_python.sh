#!/usr/bin/env bash
# Kizuki: build the Python environment that runs the anomaly detection scripts (methods/*.py).
#
# Usage: setup_python.sh [--python PATH] [--recreate] [--dry-run] [TARGET_DIR]
#
# Uses uv when it is installed (fast, can also fetch Python), otherwise python3 -m venv + pip.
set -euo pipefail

DEFAULT_TARGET="$HOME/Library/Application Support/io.github.toshiaki0315.kizuki/python-env"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Exact versions tested with Kizuki, chosen per Python version (methods/requirements.lock is
# generated from methods/requirements.txt by `make lock-py`).
REQUIREMENTS="${KIZUKI_REQUIREMENTS:-$SCRIPT_DIR/../methods/requirements.lock}"
MIN_MAJOR=3
MIN_MINOR=10

PYTHON=""
TARGET=""
DRY_RUN=0
RECREATE=0

usage() {
  cat <<EOF
Kizuki Python 環境セットアップ / Python environment setup

使い方 / Usage:
  bash setup_python.sh [--python PATH] [--recreate] [--dry-run] [TARGET_DIR]

  TARGET_DIR   作成する仮想環境の場所 / where to create the virtual environment
               (default: $DEFAULT_TARGET)
  --python     使う Python 3.${MIN_MINOR}+ を指定 / Python ${MIN_MAJOR}.${MIN_MINOR}+ interpreter to use
  --recreate   既存の環境を削除して作り直す / delete and rebuild an existing environment
  --dry-run    実行内容を表示するだけ / only print what would be done

Kizuki はこの場所の Python を自動で使います。別の場所に作った場合は、
環境変数 KIZUKI_PYTHON にその bin/python を指定してください。
Kizuki uses this location automatically; for another location set KIZUKI_PYTHON.
EOF
}

die() {
  echo "エラー / Error: $*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h | --help) usage; exit 0 ;;
    --python)
      [[ $# -ge 2 ]] || die "--python にはパスが必要です / --python needs a path"
      PYTHON="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --recreate) RECREATE=1; shift ;;
    -*) die "不明なオプション / unknown option: $1" ;;
    *) [[ -z "$TARGET" ]] || die "引数が多すぎます / too many arguments: $1"; TARGET="$1"; shift ;;
  esac
done
TARGET="${TARGET:-$DEFAULT_TARGET}"

[[ -f "$REQUIREMENTS" ]] || die "requirements が見つかりません / requirements not found: $REQUIREMENTS"

python_version() {
  "$1" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null
}

is_supported() {
  local v="$1" major minor
  major="${v%%.*}"
  minor="${v#*.}"
  [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ ]] || return 1
  ((major > MIN_MAJOR || (major == MIN_MAJOR && minor >= MIN_MINOR)))
}

find_python() {
  local candidate version
  for candidate in python3.13 python3.12 python3.11 python3.10 python3; do
    if command -v "$candidate" >/dev/null 2>&1; then
      version="$(python_version "$candidate" || true)"
      if is_supported "$version"; then
        command -v "$candidate"
        return 0
      fi
    fi
  done
  return 1
}

USE_UV=0
if [[ -n "$PYTHON" ]]; then
  [[ -x "$PYTHON" ]] || die "Python が実行できません / cannot run Python: $PYTHON"
  version="$(python_version "$PYTHON" || true)"
  is_supported "$version" || die "Python ${MIN_MAJOR}.${MIN_MINOR} 以上が必要です / Python ${MIN_MAJOR}.${MIN_MINOR}+ is required (found: ${version:-unknown})"
elif command -v uv >/dev/null 2>&1; then
  USE_UV=1
else
  PYTHON="$(find_python)" || die "Python ${MIN_MAJOR}.${MIN_MINOR} 以上が見つかりません / Python ${MIN_MAJOR}.${MIN_MINOR}+ not found.
  Homebrew: brew install python@3.13   または / or https://www.python.org/downloads/macos/"
fi

echo "Kizuki Python 環境 / environment"
echo "  作成先 / target       : $TARGET"
echo "  requirements          : $REQUIREMENTS"
if [[ $USE_UV -eq 1 ]]; then
  echo "  方式 / installer      : uv ($(command -v uv)), Python >= ${MIN_MAJOR}.${MIN_MINOR}"
else
  echo "  方式 / installer      : venv + pip, $PYTHON"
fi

if [[ $DRY_RUN -eq 1 ]]; then
  echo "(dry-run: 何も変更していません / nothing was changed)"
  exit 0
fi

if [[ -e "$TARGET" ]]; then
  if [[ $RECREATE -eq 1 ]]; then
    rm -rf "$TARGET"
  elif [[ ! -x "$TARGET/bin/python" ]]; then
    die "作成先に Python 環境ではないものがあります / target exists and is not a Python environment: $TARGET"
  fi
fi
mkdir -p "$(dirname "$TARGET")"

if [[ $USE_UV -eq 1 ]]; then
  [[ -x "$TARGET/bin/python" ]] || uv venv --python ">=${MIN_MAJOR}.${MIN_MINOR}" "$TARGET"
  uv pip install --python "$TARGET/bin/python" -r "$REQUIREMENTS"
else
  [[ -x "$TARGET/bin/python" ]] || "$PYTHON" -m venv "$TARGET"
  "$TARGET/bin/python" -m pip install --upgrade pip
  "$TARGET/bin/python" -m pip install -r "$REQUIREMENTS"
fi

"$TARGET/bin/python" - <<'PY'
import numpy, pandas, scipy, sklearn, sys
print(f"OK: Python {sys.version.split()[0]}, numpy {numpy.__version__}, pandas {pandas.__version__}, "
      f"scipy {scipy.__version__}, scikit-learn {sklearn.__version__}")
PY
echo "完了しました。Kizuki で「再確認」を押すか、アプリを再起動してください。"
echo "Done. Press \"Check again\" in Kizuki or restart the app."
