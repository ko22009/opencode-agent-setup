#!/usr/bin/env bash
set -euo pipefail

target="${HOME}/.config/opencode"
backup="${1:-}"

if [ -z "$backup" ]; then
  backup="$(find "${HOME}/.config" -maxdepth 1 -type d -name 'opencode.bak-*' -print | sort -r | head -n 1)"
fi

if [ ! -d "$backup" ]; then
  echo "No backup found. Pass the backup path as the first argument." >&2
  exit 1
fi

stamp="$(date +%Y%m%d-%H%M%S)"
if [ -e "$target" ]; then
  preserved="${target}.pre-rollback-${stamp}"
  mv "$target" "$preserved"
  echo "Current config preserved at: $preserved"
fi

mkdir -p "$target"
cp -R "$backup"/. "$target"/
echo "Restored from: $backup"
