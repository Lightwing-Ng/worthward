#!/usr/bin/env bash

# Code version: v0.3.0

# All test launchers use the CI minor. Only setup and the app allow newer runtimes.
resolve_python_bin() {
	local mode="${1:-test}"
	local configured_python="${WORTHWARD_PYTHON:-${ANTIGRAVITY_PYTHON:-}}"
	local candidates=(python3 python python3.14)
	local requirement="Python 3.14"
	if [[ "$mode" == runtime ]]; then
		requirement="Python 3.14 or newer"
	fi
	if [[ -n "$configured_python" ]]; then
		candidates=("$configured_python")
	fi

	local name candidate
	for name in "${candidates[@]}"; do
		candidate="$(command -v -- "$name" 2>/dev/null)" || continue
		if [[ -x "$candidate" ]] && "$candidate" -c '
import sys
version = sys.version_info[:2]
required = (3, 14)
raise SystemExit(version < required if sys.argv[1] == "runtime" else version != required)
' "$mode" >/dev/null 2>&1; then
			printf '%s\n' "$candidate"
			return 0
		fi
	done
	echo "$requirement is required. Set WORTHWARD_PYTHON to a compatible executable." >&2
	return 1
}
