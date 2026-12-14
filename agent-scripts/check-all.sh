#!/bin/bash
# bun run check:all: every check of this checkout, each part run to its end: scripts/check.sh, then
# each tests/**/*.test.ts file that check.sh leaves out, then oxlint (when on PATH) on the files git
# tracks (scripts/oxlint-tracked.sh), then the formal
# worktree check as .pi/skills/worktree-removal-verify/SKILL.md states it. It names every part that
# failed and exits 1 when one did. Report only: no hook, no landing runs it (owner rule).
# --list-tests prints the test files it runs beyond check.sh (tests/agents/check-all-coverage.test.ts).
set -u
cd "$(dirname "$0")/.." || exit 1

leftover_tests() {
  local in all
  in=$(bash scripts/check.sh --list-tests) || return 1
  all=$(find tests -name '*.test.ts' -not -path '*/node_modules/*') || return 1
  # grep exits 1 when check.sh runs every file: an empty rest list, not a failure.
  sort <<<"$all" | grep -vxF -f <(printf '%s\n' "$in") || [ $? -eq 1 ]
}
if [ "${1:-}" = --list-tests ]; then leftover_tests; exit $?; fi

failed=()
part() {
  local name=$1
  shift
  echo
  echo "=== $name: $*"
  "$@"
  local code=$?
  if [ "$code" -eq 0 ]; then echo "=== $name: ok"; else echo "=== $name: FAILED (exit $code)"; failed+=("$name (exit $code)"); fi
}

VERIFY=.pi/skills/worktree-removal-verify
# formal CFG: everystate on CFG must give exit 0, "No error has been found" and the distinct-state
# count that the skill's config table requires.
formal() {
  local cfg=$1 want out code
  command -v everystate >/dev/null || { echo "everystate is not on PATH: the check is BLOCKED"; return 2; }
  want=$(grep -F "| \`$cfg\` |" "$VERIFY/SKILL.md" | grep -o '[0-9]* distinct states' | head -1)
  [ -n "$want" ] || { echo "$VERIFY/SKILL.md states no distinct-state count for $cfg"; return 2; }
  out=$(cd "$VERIFY" && everystate -config "$cfg" WorktreeRemoval.tla 2>&1)
  code=$?
  printf '%s\n' "$out" | tail -4
  [ "$code" -eq 0 ] || return "$code"
  grep -q 'No error has been found' <<<"$out" || { echo "no 'No error has been found'"; return 1; }
  grep -q "${want} found" <<<"$out" || { echo "required: $want"; return 1; }
}

part check bash scripts/check.sh
tests=$(leftover_tests) || { echo "check-all: cannot list the test files of scripts/check.sh" >&2; failed+=("leftover-tests (list failed)"); tests=''; }
for f in $tests; do part "test $f" node --test "$f"; done
if command -v oxlint >/dev/null; then part oxlint bash scripts/oxlint-tracked.sh; else echo; echo "=== oxlint: not on PATH, not run"; fi
part formal-window formal WorktreeRemovalWindow.cfg
part formal-snapfail formal WorktreeRemovalSnapFail.cfg
part late-change-repro "$VERIFY/late-change-repro.sh"

echo
if [ "${#failed[@]}" -eq 0 ]; then
  echo "check:all: all parts passed"
  exit 0
fi
echo "check:all: ${#failed[@]} part(s) failed:"
printf '  %s\n' "${failed[@]}"
exit 1
