#!/usr/bin/env bash
set -euo pipefail

usage() {
    printf 'Usage: %s [--dry-run]\n' "${0##*/}"
    printf 'Set MARKETPLACE_REPO to use a fork other than /opt/onlyoffice.github.io.\n'
}

options=(--recursive --checksum --itemize-changes)
case "${1:-}" in
    --dry-run) options+=(--dry-run); shift ;;
    -h|--help) usage; exit 0 ;;
esac
if (( $# != 0 )); then
    usage >&2
    exit 2
fi

project_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
marketplace_repo=${MARKETPLACE_REPO:-/opt/onlyoffice.github.io}
destination="$marketplace_repo/sdkjs-plugins/content/esup-csv-tracking"

if [[ ! -d "$destination" ]] || ! git -C "$marketplace_repo" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    printf 'Expected the plugin directory in a Marketplace checkout at %s\n' "$destination" >&2
    exit 1
fi

rsync "${options[@]}" -- "$project_root/plugin/" "$destination/"
