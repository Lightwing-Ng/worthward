#!/usr/bin/env bash

# Code version: v1.0.0
# Print the project PATH or run the supplied command with that PATH.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MINIMUM="$(<"$ROOT_DIR/.node-version")"
IFS=. read -r MAJOR MINOR PATCH <<< "$MINIMUM"

supports_project_node() {
    local version
    version="$("$1" --version)" || return 1
    [[ "$version" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || return 1
    (( BASH_REMATCH[1] == MAJOR && (BASH_REMATCH[2] > MINOR ||
        (BASH_REMATCH[2] == MINOR && BASH_REMATCH[3] >= PATCH)) ))
}

select_project_node() {
    local prefix bin
    if command -v node >/dev/null && supports_project_node node; then
        return 0
    fi
    # Prefer an explicit Homebrew prefix, including nonstandard installations.
    for prefix in "${HOMEBREW_PREFIX:-}" /opt/homebrew /usr/local; do
        [[ -n "$prefix" ]] || continue
        [[ "$OSTYPE" == darwin* || "$prefix" == "${HOMEBREW_PREFIX:-}" ]] || continue
        bin="$prefix/opt/node@$MAJOR/bin"
        if [[ -x "$bin/node" ]] && supports_project_node "$bin/node"; then
            export PATH="$bin:$PATH"
            return 0
        fi
    done
    echo "Node.js $MAJOR.x ($MINIMUM or newer) is required. Check PATH or install Homebrew node@$MAJOR." >&2
    return 1
}

select_project_node
if (( $# )); then
    exec "$@"
fi
printf '%s\n' "$PATH"
