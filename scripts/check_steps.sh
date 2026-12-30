#!/usr/bin/env bash

# Code version: v1.8.0

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/resolve_python.sh"
PYTHON_BIN="$(resolve_python_bin)"

cd "$ROOT_DIR"
exec "$PYTHON_BIN" -m scripts.quality_checks --root "$ROOT_DIR" "$@"
