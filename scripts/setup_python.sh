#!/usr/bin/env bash

# Code version: v0.10.0

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/resolve_python.sh"
PYTHON_BIN="$(resolve_python_bin runtime)"

echo "Using host Python: $PYTHON_BIN"
PIP_INSTALL_ARGS=(--upgrade)
if "$PYTHON_BIN" - <<'PY'
from pathlib import Path
import sysconfig

raise SystemExit(
    not (Path(sysconfig.get_path("stdlib")) / "EXTERNALLY-MANAGED").is_file()
)
PY
then
	echo "Using the user package site for the externally managed host Python."
	PIP_INSTALL_ARGS+=(--user --break-system-packages)
fi

"$PYTHON_BIN" -m pip install "${PIP_INSTALL_ARGS[@]}" pip
"$PYTHON_BIN" -m pip install "${PIP_INSTALL_ARGS[@]}" \
	-r "$ROOT_DIR/requirements.txt"

PATH="$(bash "$ROOT_DIR/scripts/node_toolchain.sh")"
export PATH
if ! command -v npm >/dev/null 2>&1 || ! command -v npx >/dev/null 2>&1; then
	echo "npm and npx are required for JavaScript and browser tests." >&2
	exit 1
fi

echo "Using Node.js $(node --version) from $(command -v node)"
(cd "$ROOT_DIR" && npm ci)
(cd "$ROOT_DIR" && npx playwright install chromium)

echo
echo "Host Python is ready."
echo "Run tests with: $ROOT_DIR/scripts/test.sh"
echo "Run the complete quality gate with: $ROOT_DIR/scripts/check.sh"
echo "Run the app with: $ROOT_DIR/scripts/run_app.sh"
