#!/usr/bin/env bash

# Code version: v1.8.1

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/resolve_python.sh"
PYTHON_BIN="$(resolve_python_bin)"
RUNTIME_ROOT="$ROOT_DIR/test-results/runtime-store"
APP_PID=""
WORTHWARD_E2E_LOCK_TOKEN="${WORTHWARD_E2E_LOCK_TOKEN:-${ANTIGRAVITY_E2E_LOCK_TOKEN:-}}"

if [[ -z "$PYTHON_BIN" || ! -x "$PYTHON_BIN" ]]; then
	echo "Configured Python interpreter not found: $PYTHON_BIN" >&2
	exit 1
fi

if [[ -z "${WORTHWARD_E2E_LOCK_TOKEN:-}" ]]; then
	exec "$PYTHON_BIN" "$ROOT_DIR/scripts/e2e_lock.py" run \
		--root "$ROOT_DIR" --ui-fixture -- "$ROOT_DIR/scripts/run_e2e_app.sh" "$@"
fi

if ! "$PYTHON_BIN" "$ROOT_DIR/scripts/e2e_lock.py" verify --root "$ROOT_DIR"; then
	exit 73
fi
if [[ -z "${WORTHWARD_UI_FIXTURE_HOME:-}" || "$WORTHWARD_UI_FIXTURE_HOME" != "$HOME" ]]; then
    echo "The E2E launcher requires an isolated test home." >&2
    exit 73
fi

# A lexical path check alone cannot keep find inside the checkout.
require_local_runtime() {
	if [[ -L "$ROOT_DIR/test-results" || -L "$RUNTIME_ROOT" ]]; then
		echo "Refusing a symbolic link in the E2E runtime path." >&2
		exit 1
	fi
}

require_local_runtime

cleanup() {
	if [[ -n "$APP_PID" ]] && kill -0 "$APP_PID" 2>/dev/null; then
		kill "$APP_PID" 2>/dev/null || true
		wait "$APP_PID" 2>/dev/null || true
	fi
	require_local_runtime
	case "$RUNTIME_ROOT" in
		"$ROOT_DIR"/test-results/runtime-store)
			if [[ -d "$RUNTIME_ROOT" ]]; then
				find "$RUNTIME_ROOT" -depth -delete
			fi
			;;
		*) echo "Refusing to remove unexpected E2E runtime path: $RUNTIME_ROOT" >&2 ;;
	esac
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -d "$RUNTIME_ROOT" ]]; then
	find "$RUNTIME_ROOT" -depth -delete
fi
mkdir -p "$RUNTIME_ROOT"
mkdir -p "$RUNTIME_ROOT/market_store/logos"
TRACKED_LOGO_COUNT=0
while IFS= read -r -d '' logo_path; do
	if [[ ! -f "$ROOT_DIR/$logo_path" ]]; then
		continue
	fi
	logo_directory="${logo_path%/*}"
	mkdir -p "$RUNTIME_ROOT/$logo_directory"
	cp "$ROOT_DIR/$logo_path" "$RUNTIME_ROOT/$logo_path"
	TRACKED_LOGO_COUNT=$((TRACKED_LOGO_COUNT + 1))
done < <(git -C "$ROOT_DIR" ls-files -z -- market_store/logos)
if (( TRACKED_LOGO_COUNT == 0 )); then
	echo "No tracked E2E logo assets were found." >&2
	exit 1
fi
mkdir -p "$RUNTIME_ROOT/settings_store"

export WORTHWARD_MARKET_STORE_DIR="$RUNTIME_ROOT/market_store"
export WORTHWARD_SETTINGS_STORE_DIR="$RUNTIME_ROOT/settings_store"
export WORTHWARD_COMPUTE_ROOT="$RUNTIME_ROOT/compute-jobs"
export WORTHWARD_REMOTE_MARKET_ACCESS="disabled"
export WORTHWARD_LONGBRIDGE_CLI_ACCESS="disabled"
# Only the disposable Flask server needs this fixture credential.
export WORTHWARD_LIVE_TRADING_PIN="123456"
export WORTHWARD_HOST="127.0.0.1"
export WORTHWARD_PORT="8699"
export WORTHWARD_DEBUG="0"

PYTHONPATH="$ROOT_DIR" "$PYTHON_BIN" "$ROOT_DIR/scripts/seed_e2e_market_store.py" "$WORTHWARD_MARKET_STORE_DIR"

PYTHONPATH="$ROOT_DIR" "$PYTHON_BIN" -m scripts.e2e_fixture_app &
APP_PID="$!"
wait "$APP_PID"
