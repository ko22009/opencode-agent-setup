#!/usr/bin/env bash
set -euo pipefail

no_launch=0
if [ "${1:-}" = "--no-launch" ]; then
  no_launch=1
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
src="$script_dir/config"
target="${HOME}/.config/opencode"

if [ ! -d "$src" ]; then
  echo "Source folder not found: $src" >&2
  exit 1
fi

stamp="$(date +%Y%m%d-%H%M%S)"
if [ -e "$target" ]; then
  backup="${target}.bak-${stamp}"
  mv "$target" "$backup"
  echo "Previous config moved to: $backup"
fi

mkdir -p "$target"
cp -R "$src"/. "$target"/
echo "Config installed to: $target"

if [ "$no_launch" -eq 1 ]; then
  echo 'Launch skipped.'
  exit 0
fi

if command -v opencode >/dev/null 2>&1; then
  exec opencode
else
  echo 'opencode was not found in PATH. Install it, then run: opencode'
fi
