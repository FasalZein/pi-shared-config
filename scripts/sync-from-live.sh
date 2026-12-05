#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR="${1:-${PI_AGENT_SOURCE_DIR:-$HOME/.pi/agent}}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SOURCE_DIR="$(cd "$SOURCE_DIR" && pwd)"
SOURCE_HOME="$(cd "$SOURCE_DIR/../.." && pwd)"
SKILL_STORE_DIR="${SKILL_STORE_DIR:-$SOURCE_HOME/.agents}"

ROOT_FILES=(
  AGENTS.md
  APPEND_SYSTEM.md
  settings.json
  models.json
  keybindings.json
  fancy-footer.json
  proxies.json
  trust.json
  REALTIME-SYSTEM-PROMPT.md
  oxlint.config.ts
)
SYNC_DIRS=(templates themes oxlint)
LIVE_AGENTS=(architect cleaner design-builder design github hardener researcher reviewer scout worker)
# Tools that setup.sh installs into ~/.pi/agent/bin.
# wt land calls issue-update through lib/run-bounded, so both ship with it.
BIN_FILES=(wt worktrees-landed worktrees-idle ralph-lane pibg review-lint issue-update
  lib/worktree-procs.sh lib/run-bounded lib/issue-update.sh)
# Local skill directories (not links) that agents name or inject.
# find-standards (researcher) and pi-session-reader (named by pi-docs-hint.ts) are live links to
# unlocked folders in the skill store; the repository ships them as local copies.
VENDORED_SKILLS=(msw browser-checks build-rules data-plane agentsmd find-standards pi-session-reader)
# Live skill links that a fresh machine cannot restore (no lock entry) and that no shipped file needs.
# deadbolt is the host secret store's local skill (no lock source); 2password is retired with 1Password.
EXCLUDED_LINKS=(to-prd to-slices resolving-merge-conflicts design-md press-cli folio ponytail-review tidy deadbolt 2password)
# Live docs that shipped agents read by path (~/.pi/agent/docs/...). docs/workflow.md stays curated.
DOC_FILES=(GLOSSARY.md agent-docs-review.md break-review.md crap-pipelines.md data-audit-review.md
  mutation-pipelines.md plan-review-gaps.md research-review.md security-review.md)
# Local extension files shipped as copies. env-wrap and ts-gate.ts get their parser from
# env-wrap/shell-segments.ts instead of the host-policy shell-guard.ts.
EXTENSION_FILES=(pi-tps.ts skill-gate.ts base64-scrub.ts pi-docs-hint.ts morph-indicator.ts eko24ive-pi-ask.json lib/env.ts
  env-wrap/index.ts env-wrap/jobs.ts env-wrap/secrets.ts env-wrap/apply-cached.ts)
EXCLUDES=(
  '.DS_Store'
  'auth.json'
  'models-store.json'
  'mcp-cache.json'
  'mcp-onboarding.json'
  'cursor-sdk-context-windows.json'
  'cursor-sdk-model-list.json'
  'claude-account-source.txt'
  'claude-code-version.json'
  'howaboua-pi-stuff-changelog.json'
  'run-history.jsonl'
  'sessions'
  'git'
  '.git'
  'tests'
  'tmp'
  'backup'
  'cache'
  'state'
  'node_modules'
  'npm/node_modules'
  'llm-verifier-venv'
  'web-run-sessions'
  'agents.bak-*'
  '*.bak-*'
  '*.bak'
  'credentials.json'
)

require_path() {
  if [[ ! -e "$1" ]]; then
    echo "Missing required source: $1" >&2
    exit 1
  fi
}

sync_dir() {
  local source="$1"
  local target="$2"
  local args=(-a --delete)
  local pattern
  for pattern in "${EXCLUDES[@]}"; do
    args+=(--exclude "$pattern")
  done
  mkdir -p "$target"
  rsync "${args[@]}" "$source/" "$target/"
}

require_path "$SOURCE_DIR"
require_path "$SKILL_STORE_DIR/.skill-lock.json"
command -v rsync >/dev/null || { echo "rsync is required" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }

for file in "${ROOT_FILES[@]}"; do
  if [[ "$file" == "REALTIME-SYSTEM-PROMPT.md" && ! -e "$SOURCE_DIR/$file" ]]; then
    echo "Live source has no $file; keeping the repository copy." >&2
    continue
  fi
  require_path "$SOURCE_DIR/$file"
done
for directory in "${SYNC_DIRS[@]}"; do
  require_path "$SOURCE_DIR/$directory"
done
for agent in "${LIVE_AGENTS[@]}"; do
  require_path "$SOURCE_DIR/agents/$agent.md"
done
for skill in "${VENDORED_SKILLS[@]}"; do
  require_path "$SOURCE_DIR/skills/$skill"
done
for tool in "${BIN_FILES[@]}"; do
  require_path "$SOURCE_DIR/bin/$tool"
done
for doc in "${DOC_FILES[@]}"; do
  require_path "$SOURCE_DIR/docs/$doc"
done
for file in "${EXTENSION_FILES[@]}" env-wrap/core.ts ts-gate.ts shell-guard.ts; do
  require_path "$SOURCE_DIR/extensions/$file"
done

# Build the skill link manifest first: an unrestorable live link stops the sync before it changes any file.
links_manifest="$(mktemp)"
trap 'rm -f "$links_manifest"' EXIT
python3 - "$SOURCE_DIR/skills" "$links_manifest" "$SKILL_STORE_DIR/.skill-lock.json" "${EXCLUDED_LINKS[*]}" "${VENDORED_SKILLS[*]}" <<'PY'
import json
import os
import sys
from pathlib import Path

source = Path(sys.argv[1])
target = Path(sys.argv[2])
locked = set(json.loads(Path(sys.argv[3]).read_text())["skills"])
excluded = set(sys.argv[4].split())
vendored = set(sys.argv[5].split())
links = {}
unrestorable = []
for entry in sorted(source.iterdir(), key=lambda path: path.name):
    if not entry.is_symlink() or entry.name in excluded or entry.name in vendored:
        continue
    if entry.name not in locked:
        unrestorable.append(f"{entry.name} -> {os.readlink(entry)}")
        continue
    links[entry.name] = os.readlink(entry)
if unrestorable:
    raise SystemExit(
        "Live skill links without a skill lock entry (a fresh machine cannot restore them); "
        "add each to VENDORED_SKILLS or EXCLUDED_LINKS in scripts/sync-from-live.sh: " + ", ".join(unrestorable)
    )
target.write_text(json.dumps({"version": 1, "links": links}, indent=2) + "\n")
PY

echo "Syncing Pi configuration from $SOURCE_DIR"

for file in "${ROOT_FILES[@]}"; do
  if [[ "$file" == "models.json" || ! -e "$SOURCE_DIR/$file" ]]; then
    continue
  fi
  cp "$SOURCE_DIR/$file" "$REPO_DIR/$file"
done

# An extension can supply a retained provider (for example anthropic), so live models.json may omit it.
# Keep the repository entry for any provider that live models.json does not define.
python3 - "$SOURCE_DIR/models.json" "$REPO_DIR/models.json" <<'PY'
import json
import sys

live = json.load(open(sys.argv[1]))
repo = json.load(open(sys.argv[2]))
live["providers"] = {**repo.get("providers", {}), **live.get("providers", {})}
open(sys.argv[2], "w").write(json.dumps(live, indent=2) + "\n")
PY
for directory in "${SYNC_DIRS[@]}"; do
  sync_dir "$SOURCE_DIR/$directory" "$REPO_DIR/$directory"
done
for agent in "${LIVE_AGENTS[@]}"; do
  cp "$SOURCE_DIR/agents/$agent.md" "$REPO_DIR/agents/$agent.md"
done
sync_dir "$SOURCE_DIR/scripts" "$REPO_DIR/agent-scripts"
# check.sh runs the test suite of the live ~/.pi/agent checkout, which this repository does not ship.
rm -f "$REPO_DIR/agent-scripts/check.sh"
for doc in "${DOC_FILES[@]}"; do
  cp "$SOURCE_DIR/docs/$doc" "$REPO_DIR/docs/$doc"
done

# The live bin directory also holds host tools (agent-browser, issue-update, artifacts-sweep); copy only the shipped ones.
rm -rf "$REPO_DIR/bin"
for tool in "${BIN_FILES[@]}"; do
  mkdir -p "$(dirname "$REPO_DIR/bin/$tool")"
  # Drop the comment line that names a host artifact path.
  grep -v '^# Approved proposal: ~/.pi/artifacts/' "$SOURCE_DIR/bin/$tool" > "$REPO_DIR/bin/$tool"
  chmod "$(stat -f %Lp "$SOURCE_DIR/bin/$tool")" "$REPO_DIR/bin/$tool"
done

skill_stage="$(mktemp -d)"
trap 'rm -rf "$skill_stage" "$links_manifest"' EXIT
for skill in "${VENDORED_SKILLS[@]}"; do
  # A trailing slash makes rsync copy the folder behind a live skill link.
  sync_dir "$SOURCE_DIR/skills/$skill" "$skill_stage/$skill"
done
cp "$SKILL_STORE_DIR/.skill-lock.json" "$skill_stage/.skill-lock.json"
copy_metadata="$REPO_DIR/skills/managed-metadata.json"
require_path "$copy_metadata"
cp "$copy_metadata" "$skill_stage/managed-metadata.json"
cp "$links_manifest" "$skill_stage/symlinks.json"
rsync -a --delete "$skill_stage/" "$REPO_DIR/skills/"

rm -rf "$REPO_DIR/extensions"
for file in "${EXTENSION_FILES[@]}"; do
  mkdir -p "$(dirname "$REPO_DIR/extensions/$file")"
  cp "$SOURCE_DIR/extensions/$file" "$REPO_DIR/extensions/$file"
done

# env-wrap and ts-gate import parseSegments from shell-guard.ts, which is host policy and stays out of this repository.
# Ship the parser as env-wrap/shell-segments.ts and point both importers at it.
sed 's#"\.\./shell-guard\.ts"#"./shell-segments.ts"#' "$SOURCE_DIR/extensions/env-wrap/core.ts" > "$REPO_DIR/extensions/env-wrap/core.ts"
sed -e 's#"\./shell-guard\.ts"#"./env-wrap/shell-segments.ts"#' -e 's# (before the owner.s darwin-rebuild switch)##' \
  "$SOURCE_DIR/extensions/ts-gate.ts" > "$REPO_DIR/extensions/ts-gate.ts"
python3 - "$SOURCE_DIR/extensions/shell-guard.ts" "$REPO_DIR/extensions/env-wrap/shell-segments.ts" <<'PY'
import re
import sys

text = open(sys.argv[1]).read()
start = text.index("/** dynamic:")
begin = text.index("export function parseSegments")
match = re.search(r"^}$", text[begin:], re.MULTILINE)
assert match, "parseSegments end not found"
end = begin + match.end()
header = (
    "// Command parser that env-wrap uses. Extracted from the live shell-guard.ts by\n"
    "// scripts/sync-from-live.sh; do not edit here.\n\n"
)
open(sys.argv[2], "w").write(header + text[start:end] + "\n")
PY

# Shipped tool and extension comments name private projects and owner report paths; state them generally.
python3 - "$REPO_DIR" <<'PY'
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
for path in [*(root / "bin").rglob("*"), *(root / "extensions").rglob("*.ts")]:
    if not path.is_file():
        continue
    text = path.read_text()
    # bin/wt names the repository where it measured a find; the name is private.
    new = re.sub(r"(a find over the main checkout took \d+ s on )(?!a large repository)[A-Za-z0-9_-]+", r"\1a large repository", text)
    # A parenthetical that cites an owner report (~/.pi/artifacts/<...>.md) is removed whole.
    new = re.sub(r"\n// \([^()\n]*~/\.pi/artifacts/[^()\s]+\.md\)(?=[.:])", "", new)
    new = re.sub(r" \([^()\n]*~/\.pi/artifacts/[^()\s]+\.md\)", "", new)
    if new != text:
        path.write_text(new)
PY

python3 "$SCRIPT_DIR/normalize-config.py"
python3 "$SCRIPT_DIR/scan-secrets.py" "$REPO_DIR"
echo "Sync complete. Live files were not changed."
