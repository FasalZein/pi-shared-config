#!/usr/bin/env bash
set -euo pipefail

PI_AGENT_DIR="${PI_AGENT_DIR:-$HOME/.pi/agent}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_PI_PACKAGES="${INSTALL_PI_PACKAGES:-true}"
INSTALL_CONFIG_DEPENDENCIES="${INSTALL_CONFIG_DEPENDENCIES:-true}"
RESTORE_MANAGED_SKILLS="${RESTORE_MANAGED_SKILLS:-true}"
# The skills CLI version whose project lock format scripts/skill-lock-to-local.py writes.
SKILLS_CLI="skills@1.9.0"
# Every list of shipped items lives in scripts/ship-lists.json.
list() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1])); [v:=v[k] for k in sys.argv[2:]]; print(v if isinstance(v, str) else "\n".join(v))' "$SCRIPT_DIR/scripts/ship-lists.json" "$@"; }

copy_file() {
  local src="$1"
  local dst="$2"
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
}

copy_dir_contents() {
  local src="$1"
  local dst="$2"
  mkdir -p "$dst"
  cp -R "$src"/. "$dst"/
}

restore_managed_skills() {
  local home_lock="$HOME/skills-lock.json"
  local backup_lock=""
  local had_lock=false
  local result=0

  if ! command -v npx >/dev/null 2>&1; then
    echo "Error: npx is required to restore managed skills" >&2
    return 1
  fi

  if [[ -e "$home_lock" ]]; then
    backup_lock="$(mktemp)"
    cp "$home_lock" "$backup_lock"
    had_lock=true
  fi

  python3 "$SCRIPT_DIR/scripts/skill-lock-to-local.py" "$SCRIPT_DIR/skills/.skill-lock.json" "$home_lock"
  set +e
  (cd "$HOME" && npx --yes "$SKILLS_CLI" experimental_install)
  result=$?
  set -e

  if [[ "$had_lock" == "true" ]]; then
    cp "$backup_lock" "$home_lock"
    rm -f "$backup_lock"
  else
    rm -f "$home_lock"
  fi

  return "$result"
}

echo "==> pi-shared-config restore"
echo "    target: $PI_AGENT_DIR"
echo ""

mkdir -p "$PI_AGENT_DIR"

# models.json is replaced on every run; an existing file is kept as a timestamped backup first.
if [[ -f "$PI_AGENT_DIR/models.json" ]] && ! cmp -s "$SCRIPT_DIR/models.json" "$PI_AGENT_DIR/models.json"; then
  models_backup="$PI_AGENT_DIR/models.json.backup-$(date +%Y%m%d%H%M%S)"
  cp "$PI_AGENT_DIR/models.json" "$models_backup"
  echo "==> Previous models.json: $models_backup"
fi
copy_file "$SCRIPT_DIR/models.json" "$PI_AGENT_DIR/models.json"

if [[ -f "$PI_AGENT_DIR/settings.json" ]]; then
  node "$SCRIPT_DIR/scripts/merge-settings.mjs" "$SCRIPT_DIR/settings.json" "$PI_AGENT_DIR/settings.json"
  echo "==> Reconciled packages and kept existing personal settings"
else
  copy_file "$SCRIPT_DIR/settings.json" "$PI_AGENT_DIR/settings.json"
fi

for file in \
  AGENTS.md \
  APPEND_SYSTEM.md \
  REALTIME-SYSTEM-PROMPT.md \
  keybindings.json \
  fancy-footer.json \
  proxies.json \
  trust.json \
  oxlint.config.ts \
  package.json; do
  copy_file "$SCRIPT_DIR/$file" "$PI_AGENT_DIR/$file"
done

echo "==> Copying agents, documentation, templates, themes, lint rules, and agent scripts"
for directory in agents docs templates themes oxlint; do
  copy_dir_contents "$SCRIPT_DIR/$directory" "$PI_AGENT_DIR/$directory"
done
copy_dir_contents "$SCRIPT_DIR/agent-scripts" "$PI_AGENT_DIR/scripts"
# Worktree and job tools. The copy is additive, so other tools in this directory stay.
copy_dir_contents "$SCRIPT_DIR/bin" "$PI_AGENT_DIR/bin"
(cd "$SCRIPT_DIR/bin" && find . -type f ! -name '*.sh') | while IFS= read -r tool; do
  chmod +x "$PI_AGENT_DIR/bin/$tool"
done
# agent-path holds the grep swap; env-wrap puts it first on PATH for agents' bash calls only.
copy_dir_contents "$SCRIPT_DIR/agent-path" "$PI_AGENT_DIR/agent-path"
chmod +x "$PI_AGENT_DIR"/agent-path/*
# The agent copy is additive, so remove retired roles that an older restore installed.
while IFS= read -r agent; do rm -f "$PI_AGENT_DIR/agents/$agent.md"; done < <(list retiredAgents)

echo "==> Replacing local extensions with the retained portable files"
if [[ -d "$PI_AGENT_DIR/extensions" ]]; then
  extensions_backup="$PI_AGENT_DIR/extensions.backup-$(date +%Y%m%d%H%M%S)"
  mv "$PI_AGENT_DIR/extensions" "$extensions_backup"
  echo "    previous extensions: $extensions_backup"
fi
copy_dir_contents "$SCRIPT_DIR/extensions" "$PI_AGENT_DIR/extensions"

if [[ "$INSTALL_CONFIG_DEPENDENCIES" == "true" ]]; then
  if command -v npm >/dev/null 2>&1; then
    # package.json holds oxlint and the runtime dependencies of the shipped extensions (xstate for background-runs).
    echo "==> Installing configuration and extension dependencies"
    (cd "$PI_AGENT_DIR" && npm install --ignore-scripts --no-package-lock --no-audit --no-fund)
  else
    echo "Error: npm is required to install configuration dependencies" >&2
    exit 1
  fi
else
  echo "==> Skipping configuration dependency installation"
fi

echo "==> Restoring skills"
mkdir -p "$HOME/.agents/skills" "$PI_AGENT_DIR/skills"
if [[ "$RESTORE_MANAGED_SKILLS" == "true" ]]; then
  restore_managed_skills
else
  echo "    skipped managed skill download"
fi
echo "==> Applying local skill adaptations to the shared skill store"
python3 "$SCRIPT_DIR/scripts/skill-adaptations.py" apply --store "$HOME/.agents/skills"
copy_file "$SCRIPT_DIR/skills/.skill-lock.json" "$HOME/.agents/.skill-lock.json"
while IFS= read -r skill; do
  # An older restore linked some of these names into the shared skill store; copying through
  # that link would write into the store's lock-managed copy, so remove the link first.
  if [[ -L "$PI_AGENT_DIR/skills/$skill" ]]; then
    rm "$PI_AGENT_DIR/skills/$skill"
  fi
  copy_dir_contents "$SCRIPT_DIR/skills/$skill" "$PI_AGENT_DIR/skills/$skill"
done < <(list vendoredSkills)
python3 - "$SCRIPT_DIR/skills/symlinks.json" "$PI_AGENT_DIR/skills" <<'PY'
import json
import os
import sys
from pathlib import Path

manifest = json.loads(Path(sys.argv[1]).read_text())
target = Path(sys.argv[2])
for name, destination in manifest["links"].items():
    link = target / name
    if link.is_symlink() or link.exists():
        if link.is_symlink() and os.readlink(link) == destination:
            continue
        if not link.is_symlink():
            print(f"    keeping existing non-link skill: {name}")
            continue
        link.unlink()
    link.symlink_to(destination)
PY

if [[ "$INSTALL_PI_PACKAGES" == "true" ]] && command -v pi >/dev/null 2>&1; then
  echo "==> Reconciling Pi packages from settings.json"
  # pi reads its agent folder from PI_CODING_AGENT_DIR; set it, so a value inherited from a running
  # Pi session cannot send the update to another agent folder.
  PI_CODING_AGENT_DIR="$PI_AGENT_DIR" pi update --extensions || echo "    Pi will retry package installation on its next start"
else
  echo "==> Skipping Pi package reconciliation"
fi

echo ""
echo "==> Restore complete"
echo "    Pi puts $PI_AGENT_DIR/bin on PATH for agent bash calls. For a terminal, add: export PATH=\"$PI_AGENT_DIR/bin:\$PATH\""
echo "    Add credentials with Pi login flows and the environment variables documented in README.md."
