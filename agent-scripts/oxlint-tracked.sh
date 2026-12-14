#!/bin/bash
# The oxlint part of bun run check:all (scripts/check-all.sh): oxlint on the files git tracks in
# this checkout, and on nothing else. Plain `oxlint` walks the folder: it follows the skills/*
# links to folders outside the repository and reads untracked files of other sessions. This script
# passes oxlint the tracked paths instead: regular files (no symlinks) with an extension oxlint
# lints, as they are in this checkout. Extra arguments go to oxlint before the paths.
# --list-files prints the paths it would pass (tests/oxlint-scope.test.ts).
set -u
cd "$(dirname "$0")/.." || exit 1

# git ls-files into a file, so a failed listing is a failure and not an empty list (a false pass).
listing=$(mktemp) || exit 2
trap 'rm -f "$listing"' EXIT
if ! git ls-files -z >"$listing"; then
  echo "oxlint-tracked: git ls-files failed; the tracked files are unknown, oxlint not run" >&2
  exit 2
fi

files=()
# -z: paths with spaces or newlines stay whole. git lists symlinks as paths; [ -L ] drops them.
# A tracked file deleted in this checkout is not a file: [ -f ] drops it.
while IFS= read -r -d '' f; do
  case $f in
    *.js | *.mjs | *.cjs | *.jsx | *.ts | *.mts | *.cts | *.tsx | *.vue | *.svelte | *.astro) ;;
    *) continue ;;
  esac
  [ -f "$f" ] && [ ! -L "$f" ] && files+=("$f")
done <"$listing"

if [ "${1:-}" = --list-files ]; then
  [ "${#files[@]}" -eq 0 ] || printf '%s\n' "${files[@]}"
  exit 0
fi
# oxlint without a path lints the whole folder: no tracked file means nothing to lint.
if [ "${#files[@]}" -eq 0 ]; then echo "oxlint-tracked: git tracks no file oxlint lints"; exit 0; fi
# The root config (oxlint.config.ts) stays in force. --disable-nested-config: a config file in a
# subfolder (.oxlintrc.json, oxlint.config.ts; possibly untracked) does not change the rules.
# --no-ignore: an .eslintignore or ignorePatterns (possibly untracked) does not drop a tracked file.
# No exit after exec: the trap does not run, so the listing file goes before it.
rm -f "$listing"
exec oxlint --disable-nested-config --no-ignore "$@" -- "${files[@]}"
