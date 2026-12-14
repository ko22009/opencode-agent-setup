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
backup=""
if [ -e "$target" ]; then
  backup="${target}.bak-${stamp}"
  mv "$target" "$backup"
  echo "Previous config moved to: $backup"
fi

mkdir -p "$target"
cp -R "$src"/. "$target"/

# Preserve local-only secrets, lesson archives and backups excluded from the template.
if [ -n "$backup" ]; then
  if [ -f "$backup/service.json" ]; then
    cp "$backup/service.json" "$target/service.json"
    echo 'Preserved: service.json'
  fi
  if [ -d "$backup/rules" ]; then
    mkdir -p "$target/rules"
    for archive in "$backup"/rules/lessons.archive-*.md; do
      [ -e "$archive" ] || continue
      base="$(basename "$archive")"
      dest="$target/rules/$base"
      if [ ! -e "$dest" ]; then
        cp "$archive" "$dest"
      elif ! cmp -s "$archive" "$dest"; then
        legacy_base="${base/lessons.archive-/lessons.archive-legacy-}"
        legacy="$target/rules/$legacy_base"
        n=2
        while [ -e "$legacy" ]; do
          if cmp -s "$archive" "$legacy"; then
            legacy=""
            break
          fi
          legacy="$target/rules/${legacy_base%.md}-$n.md"
          n=$((n + 1))
        done
        if [ -n "$legacy" ]; then
          cp "$archive" "$legacy"
          echo "Preserved legacy archive: $(basename "$legacy")"
        fi
      fi
    done
  fi
  if [ -d "$backup/backups" ]; then
    mkdir -p "$target/backups"
    cp -R "$backup/backups"/. "$target/backups"/
    echo 'Preserved: backups/'
  fi
fi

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
