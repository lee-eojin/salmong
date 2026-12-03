#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: scripts/check-hosted.sh <url> <dist>" >&2
  exit 2
fi

exec node "$(dirname "$0")/check-hosted.mjs" "$1" "$2"
