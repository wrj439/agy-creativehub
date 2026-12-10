#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_ROOT="${AGY_ART_STUDIO_DATA:-$HOME/.art-studio}"
OUT_ROOT="${AGY_ART_STUDIO_OUTPUT_DIR:-$HOME/Pictures/art-studio}"
VENV_PATH="${1:-$DATA_ROOT/venv}"
PYTHON_BIN="${PYTHON_BIN:-python3}"

echo "[agy-creativehub] Plugin root: $PLUGIN_ROOT"
echo "[agy-creativehub] Data root  : $DATA_ROOT"
echo "[agy-creativehub] Output root: $OUT_ROOT"

mkdir -p "$DATA_ROOT" "$OUT_ROOT/drawai" "$OUT_ROOT/pixel" "$OUT_ROOT/gemini" "$OUT_ROOT/comfyui"

if command -v node >/dev/null 2>&1; then
  echo "[ok] node: $(node -v)"
  for pkg_dir in "$PLUGIN_ROOT" "$PLUGIN_ROOT/vendor/dsh-drawai"; do
    if [ -f "$pkg_dir/package.json" ] && [ ! -d "$pkg_dir/node_modules" ]; then
      echo "[setup] Installing Node dependencies in $pkg_dir ..."
      (cd "$pkg_dir" && npm install --omit=dev)
    fi
  done
else
  echo "[warn] Node.js (>=20) not found on PATH." >&2
fi

if command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  if [ ! -x "$VENV_PATH/bin/python" ]; then
    echo "[setup] Creating Python venv at $VENV_PATH ..."
    "$PYTHON_BIN" -m venv "$VENV_PATH"
  fi
  "$VENV_PATH/bin/python" -m pip install --upgrade pip
  "$VENV_PATH/bin/python" -m pip install pillow numpy
  "$VENV_PATH/bin/python" -m pip install vtracer || echo "[warn] vtracer install failed (Python 3.12 recommended); continuing."
else
  echo "[warn] $PYTHON_BIN not found; skipping Python venv setup." >&2
fi

if command -v ffmpeg >/dev/null 2>&1; then
  echo "[ok] ffmpeg found."
else
  echo "[warn] ffmpeg not found on PATH (optional, needed for DrawAI motion/audio export)."
fi

echo "[done] Portable setup finished."
