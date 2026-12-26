#!/usr/bin/env bash

# Code version: v1.3.1

set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/resolve_python.sh"
PYTHON_BIN="$(resolve_python_bin)"
RUNTIME_ROOT="$ROOT_DIR/test-results/runtime-store"
WORTHWARD_E2E_LOCK_TOKEN="${WORTHWARD_E2E_LOCK_TOKEN:-${ANTIGRAVITY_E2E_LOCK_TOKEN:-}}"

if [[ -z "$PYTHON_BIN" || ! -x "$PYTHON_BIN" ]]; then
	echo "Configured Python interpreter not found: $PYTHON_BIN" >&2
	exit 1
fi

if [[ -z "${WORTHWARD_E2E_LOCK_TOKEN:-}" ]]; then
	exec "$PYTHON_BIN" "$ROOT_DIR/scripts/e2e_lock.py" run \
		--root "$ROOT_DIR" --ui-fixture -- "$ROOT_DIR/scripts/test_e2e.sh" "$@"
fi

if ! "$PYTHON_BIN" "$ROOT_DIR/scripts/e2e_lock.py" verify --root "$ROOT_DIR"; then
	exit 73
fi
if [[ -z "${WORTHWARD_UI_FIXTURE_HOME:-}" || "$WORTHWARD_UI_FIXTURE_HOME" != "$HOME" ]]; then
    echo "The E2E launcher requires an isolated test home." >&2
    exit 73
fi

PATH="$(bash "$ROOT_DIR/scripts/node_toolchain.sh")" || exit 1
export PATH

# A lexical path check alone cannot keep find inside the checkout.
require_local_runtime() {
	if [[ -L "$ROOT_DIR/test-results" || -L "$RUNTIME_ROOT" ]]; then
		echo "Refusing a symbolic link in the E2E runtime path." >&2
		exit 1
	fi
}

require_local_runtime

cleanup() {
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

cd "$ROOT_DIR"
npx playwright test "$@"
TEST_STATUS="$?"

exit "$TEST_STATUS"
