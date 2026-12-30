#!/usr/bin/env bash

# Code version: v0.5.0

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/resolve_python.sh"
PYTHON_BIN="$(resolve_python_bin runtime)"

exec "$PYTHON_BIN" "$ROOT_DIR/main.py"
