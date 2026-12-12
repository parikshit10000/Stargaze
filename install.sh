#!/bin/sh
# One-command install for macOS and Linux. It runs tools/install.mjs.
#   ./install.sh [--dry-run] [--editor cursor|code|auto] [--no-patch] [--uninstall]
dir=$(cd "$(dirname "$0")" && pwd)
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18 or newer is needed. Get it from https://nodejs.org, then run this again."
  exit 1
fi
exec node "$dir/tools/install.mjs" "$@"
