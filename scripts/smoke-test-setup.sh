#!/usr/bin/env bash
set -euo pipefail
list() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1])); [v:=v[k] for k in sys.argv[2:]]; print(v if isinstance(v, str) else "\n".join(v))' "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ship-lists.json" "$@"; }

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The sync needs a private-names file; the smoke test gives it the made-up names of the template.
export PI_SHARED_CONFIG_PRIVATE="$REPO_DIR/scripts/private-config.example.json"
TEST_HOME="$(mktemp -d)"
trap 'rm -rf "$TEST_HOME"' EXIT
TARGET="$TEST_HOME/.pi/agent"
mkdir -p "$TARGET/extensions"
printf 'old extension\n' > "$TARGET/extensions/old.ts"
mkdir -p "$TARGET/agents"
printf -- '---\nname: forge\n---\n' > "$TARGET/agents/forge.md"
printf '{"providers":{"rejected":{}}}\n' > "$TARGET/models.json"
SHARED_SKILLS="$TEST_HOME/.agents/skills"
mkdir -p "$SHARED_SKILLS"
cp -R "$REPO_DIR/skill-adaptations/upstream/." "$SHARED_SKILLS/"
mkdir -p "$SHARED_SKILLS/to-spec/agents"
printf 'unrelated upstream file\n' > "$SHARED_SKILLS/to-spec/agents/openai.yaml"
NETWORK_GUARD_BIN="$TEST_HOME/network-guard"
mkdir -p "$NETWORK_GUARD_BIN"
for command in npm npx pi; do
  cat > "$NETWORK_GUARD_BIN/$command" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$(basename "$0")" >> "$HOME/network-command-invoked"
exit 91
SH
  chmod +x "$NETWORK_GUARD_BIN/$command"
done
mkdir -p "$TARGET/bin"
printf '#!/bin/sh
' > "$TARGET/bin/host-tool"
cat > "$TARGET/settings.json" <<'JSON'
{
  "personalSetting": true,
  "enabledModels": ["cursor/grok-code-fast-1"],
  "packages": ["npm:rejected@1.0.0"],
  "extensions": ["/tmp/rejected.ts"],
  "retry": {"enabled": false}
}
JSON

# An older restore linked agentsmd into the shared store; setup must replace the link, not write through it.
mkdir -p "$SHARED_SKILLS/agentsmd" "$TARGET/skills"
printf 'store copy\n' > "$SHARED_SKILLS/agentsmd/SKILL.md"
ln -s ../../../.agents/skills/agentsmd "$TARGET/skills/agentsmd"

HOME="$TEST_HOME" \
PI_AGENT_DIR="$TARGET" \
PATH="$NETWORK_GUARD_BIN:$PATH" \
INSTALL_PI_PACKAGES=false \
INSTALL_CONFIG_DEPENDENCIES=false \
RESTORE_MANAGED_SKILLS=false \
bash "$REPO_DIR/setup.sh"

cmp "$REPO_DIR/models.json" "$TARGET/models.json"
test ! -e "$TEST_HOME/network-command-invoked"
python3 - "$REPO_DIR/settings.json" "$TARGET/settings.json" <<'PY'
import json
import sys
from pathlib import Path

expected = json.loads(Path(sys.argv[1]).read_text())
actual = json.loads(Path(sys.argv[2]).read_text())
for key in ("enabledModels", "packages", "extensions"):
    if actual.get(key) != expected.get(key):
        raise SystemExit(f"restored settings mismatch for {key}")
if actual.get("personalSetting") is not True:
    raise SystemExit("personal settings were not preserved")
if actual.get("retry") != {"enabled": False}:
    raise SystemExit("unmanaged settings were overwritten")
PY

for file in $(list extensionFiles); do
  test -f "$TARGET/extensions/$file"
done
test "$(find "$TARGET/extensions" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" = "$(find "$REPO_DIR/extensions" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')"
test -x "$TARGET/agent-path/grep"
for tool in wt worktrees-landed worktrees-idle ralph-lane pibg review-lint issue-update lib/run-bounded; do
  test -x "$TARGET/bin/$tool"
done
test -f "$TARGET/bin/lib/worktree-procs.sh"
test -f "$TARGET/bin/lib/issue-update.sh"
test -f "$TARGET/bin/host-tool"
"$TARGET/bin/wt" --help | grep -q "wt land"
test ! -e "$TARGET/bin/heavy"
for skill in $(list vendoredSkills); do
  test -f "$TARGET/skills/$skill/SKILL.md"
done
test ! -L "$TARGET/skills/agentsmd"
cmp <(printf 'store copy\n') "$SHARED_SKILLS/agentsmd/SKILL.md"
cmp "$REPO_DIR/skills/agentsmd/SKILL.md" "$TARGET/skills/agentsmd/SKILL.md"
test ! -e "$TARGET/skills/bro"
test ! -e "$TARGET/skills/cmux"
# Every agent extension is a package from settings.json, a builtin, or a file in the restored extensions directory.
python3 - "$TARGET" <<'PY'
import json
import re
import sys
from pathlib import Path

target = Path(sys.argv[1])
packages = set(json.loads((target / "settings.json").read_text())["packages"])
for agent in sorted((target / "agents").glob("*.md")):
    frontmatter = agent.read_text().split("---", 2)[1]
    match = re.search(r"^extensions:\s*(.*)$", frontmatter, re.MULTILINE)
    for extension in (value.strip() for value in (match.group(1).split(",") if match else []) if value.strip()):
        if extension in packages or extension == "builtin:codemode":
            continue
        prefix = "~/.pi/agent/"
        if not extension.startswith(prefix) or not (target / extension.removeprefix(prefix)).is_file():
            raise SystemExit(f"{agent.name} names an extension the restored setup does not have: {extension}")
    for reference in re.findall(r"~/\.pi/agent/((?:docs|templates|bin|extensions)/[A-Za-z0-9._/-]*[A-Za-z0-9_-])", agent.read_text()):
        if not (target / reference).exists():
            raise SystemExit(f"{agent.name} names a file the restored setup does not have: {reference}")
PY
test ! -e "$TARGET/pi-codex-conversion.json"
BACKUP="$(find "$TARGET" -maxdepth 1 -type d -name 'extensions.backup-*' -print -quit)"
test -n "$BACKUP"
cmp <(printf 'old extension\n') "$BACKUP/old.ts"
test ! -e "$TARGET/agents/linear.md"
test ! -e "$TARGET/agents/forge.md"
test "$(cd "$TARGET/agents" && ls *.md | sort | tr '\n' ' ')" = "$(list agents | sed 's/$/.md/' | LC_ALL=C sort | tr '\n' ' ')"
test "$(grep -l '^enabled: true$' "$TARGET"/agents/*.md | wc -l | tr -d ' ')" = "10"
test -f "$TEST_HOME/.agents/.skill-lock.json"
test ! -e "$TARGET/skills/to-prd"
test ! -e "$TARGET/skills/to-slices"
for adapted in $(cd "$REPO_DIR/skill-adaptations/adapted" && find . -type f); do
  cmp "$REPO_DIR/skill-adaptations/adapted/$adapted" "$SHARED_SKILLS/$adapted"
done
cmp <(printf 'unrelated upstream file\n') "$SHARED_SKILLS/to-spec/agents/openai.yaml"
for skill in $(python3 -c 'import json,sys; print("\n".join(json.load(open(sys.argv[1]))["skills"]))' "$REPO_DIR/skill-adaptations/manifest.json"); do
  test -L "$TARGET/skills/$skill"
  test "$(cd "$TARGET/skills/$skill" && pwd -P)" = "$(cd "$SHARED_SKILLS/$skill" && pwd -P)"
done
python3 "$REPO_DIR/scripts/skill-adaptations.py" check --store "$SHARED_SKILLS" >/dev/null

DRIFT_HOME="$TEST_HOME/skill-drift"
mkdir -p "$DRIFT_HOME/.agents/skills"
cp -R "$REPO_DIR/skill-adaptations/upstream/." "$DRIFT_HOME/.agents/skills/"
printf '\nNew upstream paragraph.\n' >> "$DRIFT_HOME/.agents/skills/to-tickets/SKILL.md"
cp -R "$DRIFT_HOME/.agents/skills" "$DRIFT_HOME/skills-before"
if HOME="$DRIFT_HOME" \
  PI_AGENT_DIR="$DRIFT_HOME/.pi/agent" \
  PATH="$NETWORK_GUARD_BIN:$PATH" \
  INSTALL_PI_PACKAGES=false \
  INSTALL_CONFIG_DEPENDENCIES=false \
  RESTORE_MANAGED_SKILLS=false \
  bash "$REPO_DIR/setup.sh" >"$DRIFT_HOME/output" 2>&1; then
  echo "setup unexpectedly accepted upstream skill drift" >&2
  exit 1
fi
grep -q "to-tickets/SKILL.md matches neither the supported upstream" "$DRIFT_HOME/output"
diff -r "$DRIFT_HOME/skills-before" "$DRIFT_HOME/.agents/skills"

# setup hands the skills CLI a version 2 project lock converted from the shipped global lock.
EXPECTED_LOCAL_LOCK="$TEST_HOME/expected-skills-lock.json"
python3 "$REPO_DIR/scripts/skill-lock-to-local.py" "$REPO_DIR/skills/.skill-lock.json" "$EXPECTED_LOCAL_LOCK"
python3 - "$REPO_DIR/skills/.skill-lock.json" "$EXPECTED_LOCAL_LOCK" <<'PY'
import json
import sys

# The project lock contract of skills@1.9.0 (readLocalLock, runInstallFromLock): version 2, and per
# entry a source and sourceType, the pinned commit as "commit", skillPath for the folder. No
# computedHash: a present but foreign hash makes the CLI report the skill as modified.
global_lock = json.load(open(sys.argv[1]))["skills"]
local = json.load(open(sys.argv[2]))
assert local["version"] == 2, local["version"]
assert set(local["skills"]) == set(global_lock), "every locked skill is restored"
for name, entry in local["skills"].items():
    source = global_lock[name]
    assert entry["source"] == source["source"] and entry["sourceType"] == source["sourceType"], name
    assert "computedHash" not in entry and "skillFolderHash" not in entry, name
    assert entry.get("commit") == source.get("commit"), name
    if source["sourceType"] == "github":
        assert entry.get("skillPath") == source.get("skillPath"), name
        assert entry["sourceUrl"] == source["sourceUrl"], name
    else:
        assert entry["sourceUrl"] == source["sourceBaseUrl"], name
# The rename applies only while the lock ships that skill (it is outside the skill scope now).
if "pencil-design" in local["skills"]:
    assert local["skills"]["pencil-design"].get("skillName") == "pen-design"
PY
# A global lock of another version is rejected instead of being passed on.
printf '{"version":2,"skills":{}}\n' > "$TEST_HOME/wrong-version.json"
if python3 "$REPO_DIR/scripts/skill-lock-to-local.py" "$TEST_HOME/wrong-version.json" "$TEST_HOME/out.json" 2>"$TEST_HOME/convert-error"; then
  echo "lock conversion unexpectedly accepted a version 2 global lock" >&2
  exit 1
fi
grep -q "expected a version 3 global skill lock" "$TEST_HOME/convert-error"

FAKE_BIN="$TEST_HOME/bin"
mkdir -p "$FAKE_BIN"
cat > "$FAKE_BIN/npx" <<'SH'
#!/usr/bin/env bash
cp "$HOME/skills-lock.json" "$HOME/lock-seen-by-npx.json"
printf '%s\n' "$*" > "$HOME/npx-args"
exit "${FAKE_NPX_STATUS:-0}"
SH
chmod +x "$FAKE_BIN/npx"

LOCK_HOME="$TEST_HOME/lock-existing"
mkdir -p "$LOCK_HOME"
printf 'personal lock\n' > "$LOCK_HOME/skills-lock.json"
HOME="$LOCK_HOME" \
PI_AGENT_DIR="$LOCK_HOME/.pi/agent" \
PATH="$FAKE_BIN:/usr/bin:/bin" \
INSTALL_PI_PACKAGES=false \
INSTALL_CONFIG_DEPENDENCIES=false \
RESTORE_MANAGED_SKILLS=true \
bash "$REPO_DIR/setup.sh" >/dev/null
cmp <(printf 'personal lock\n') "$LOCK_HOME/skills-lock.json"
cmp "$EXPECTED_LOCAL_LOCK" "$LOCK_HOME/lock-seen-by-npx.json"

FAILED_LOCK_HOME="$TEST_HOME/lock-failed"
mkdir -p "$FAILED_LOCK_HOME"
printf 'personal lock after failure\n' > "$FAILED_LOCK_HOME/skills-lock.json"
if HOME="$FAILED_LOCK_HOME" \
  PI_AGENT_DIR="$FAILED_LOCK_HOME/.pi/agent" \
  PATH="$FAKE_BIN:/usr/bin:/bin" \
  FAKE_NPX_STATUS=7 \
  INSTALL_PI_PACKAGES=false \
  INSTALL_CONFIG_DEPENDENCIES=false \
  RESTORE_MANAGED_SKILLS=true \
  bash "$REPO_DIR/setup.sh" >"$FAILED_LOCK_HOME/output" 2>&1; then
  echo "setup unexpectedly ignored a managed-skill restore failure" >&2
  exit 1
fi
cmp <(printf 'personal lock after failure\n') "$FAILED_LOCK_HOME/skills-lock.json"
cmp "$EXPECTED_LOCAL_LOCK" "$FAILED_LOCK_HOME/lock-seen-by-npx.json"

LOCK_HOME="$TEST_HOME/lock-new"
mkdir -p "$LOCK_HOME"
HOME="$LOCK_HOME" \
PI_AGENT_DIR="$LOCK_HOME/.pi/agent" \
PATH="$FAKE_BIN:/usr/bin:/bin" \
INSTALL_PI_PACKAGES=false \
INSTALL_CONFIG_DEPENDENCIES=false \
RESTORE_MANAGED_SKILLS=true \
bash "$REPO_DIR/setup.sh" >/dev/null
test ! -e "$LOCK_HOME/skills-lock.json"
# The skills CLI version is pinned, so a new lock format cannot reach a restore unnoticed.
grep -qx -- '--yes skills@1.9.0 experimental_install' "$LOCK_HOME/npx-args"
cmp "$EXPECTED_LOCAL_LOCK" "$LOCK_HOME/lock-seen-by-npx.json"
cmp "$REPO_DIR/settings.json" "$LOCK_HOME/.pi/agent/settings.json"
cmp "$REPO_DIR/models.json" "$LOCK_HOME/.pi/agent/models.json"

# pi update runs against the restored agent folder, also when the caller's environment (a running
# Pi session) names another one in PI_CODING_AGENT_DIR.
PI_HOME="$TEST_HOME/pi-update"
mkdir -p "$PI_HOME/bin"
cat > "$PI_HOME/bin/pi" <<'SH'
#!/usr/bin/env bash
printf '%s|%s\n' "$PI_CODING_AGENT_DIR" "$*" > "$HOME/pi-call"
SH
chmod +x "$PI_HOME/bin/pi"
HOME="$PI_HOME" \
PI_AGENT_DIR="$PI_HOME/.pi/agent" \
PI_CODING_AGENT_DIR="$TEST_HOME/someone-elses-agent" \
PATH="$PI_HOME/bin:/usr/bin:/bin" \
INSTALL_PI_PACKAGES=true \
INSTALL_CONFIG_DEPENDENCIES=false \
RESTORE_MANAGED_SKILLS=false \
bash "$REPO_DIR/setup.sh" >/dev/null
cmp <(printf '%s|update --extensions\n' "$PI_HOME/.pi/agent") "$PI_HOME/pi-call"

# publish-pstack-mirror.sh against local repositories and a fake gh: both overrides or neither, and
# a copied tree with a symlink, a secret, or a private project name is never pushed.
PUB="$TEST_HOME/publish"
mkdir -p "$PUB/bin"
printf '#!/bin/sh\nexit 0\n' > "$PUB/bin/gh"
chmod +x "$PUB/bin/gh"
git_test() { git -c user.name=test -c user.email=test@example.com "$@"; }
reset_publish() {
  rm -rf "$PUB/src" "$PUB/mirror.git" "$PUB/seed"
  mkdir -p "$PUB/src/skills/a" "$PUB/src/vendor/pstack" "$PUB/src/trials"
  printf -- '---\nname: a\n---\nskill\n' > "$PUB/src/skills/a/SKILL.md"
  printf 'license\n' > "$PUB/src/vendor/pstack/LICENSE"
  printf 'client data\n' > "$PUB/src/trials/client.txt"
  git -C "$PUB/src" init -q
  git init -q --bare "$PUB/mirror.git"
  git clone -q "$PUB/mirror.git" "$PUB/seed" 2>/dev/null
  printf 'mirror readme\n' > "$PUB/seed/README.md"
  git -C "$PUB/seed" add -A
  git_test -C "$PUB/seed" commit -qm seed
  git -C "$PUB/seed" push -q origin HEAD
}
commit_source() { git -C "$PUB/src" add -A && git_test -C "$PUB/src" commit -qm src; }
publish() {
  PATH="$PUB/bin:$PATH" GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com \
    GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com "$@" \
    bash "$REPO_DIR/scripts/publish-pstack-mirror.sh" >"$PUB/output" 2>&1
}
mirror_commits() { git --git-dir="$PUB/mirror.git" rev-list --count HEAD; }
reset_publish
commit_source
for partial in "PSTACK_SOURCE_URL=file://$PUB/src" "PSTACK_MIRROR_PUSH_URL=file://$PUB/mirror.git"; do
  if publish env "$partial"; then
    echo "publish-pstack-mirror ran with only $partial" >&2
    exit 1
  fi
  grep -q "set both PSTACK_SOURCE_URL and PSTACK_MIRROR_PUSH_URL, or neither" "$PUB/output"
done
BOTH=(env "PSTACK_SOURCE_URL=file://$PUB/src" "PSTACK_MIRROR_PUSH_URL=file://$PUB/mirror.git")
publish "${BOTH[@]}"
test "$(git --git-dir="$PUB/mirror.git" ls-tree -r --name-only HEAD | tr '\n' ' ')" = "LICENSE README.md skills/a/SKILL.md "
for bad in symlink secret private-name; do
  reset_publish
  case $bad in
    symlink) ln -s ../../trials/client.txt "$PUB/src/skills/a/data.txt" ;;
    secret) printf 'token = ghp_%s\n' "abcdefghijklmnopqrstuvwxyz0123" > "$PUB/src/skills/a/notes.md" ;;
    private-name) printf 'Built for private-project-%s.\n' fixture > "$PUB/src/skills/a/notes.md" ;;
  esac
  commit_source
  if publish "${BOTH[@]}"; then
    echo "publish-pstack-mirror pushed a tree with a $bad" >&2
    exit 1
  fi
  case $bad in
    symlink) grep -q "the copied tree holds symlinks; nothing was pushed" "$PUB/output" ;;
    secret) grep -q "the secret scan failed on the copied tree; nothing was pushed" "$PUB/output" ;;
    private-name) grep -q "names a private project; nothing was pushed" "$PUB/output" ;;
  esac
  test "$(mirror_commits)" = 1
done

NO_NPX_HOME="$TEST_HOME/no-npx"
mkdir -p "$NO_NPX_HOME"
if HOME="$NO_NPX_HOME" \
  PI_AGENT_DIR="$NO_NPX_HOME/.pi/agent" \
  PATH="/usr/bin:/bin" \
  INSTALL_PI_PACKAGES=false \
  INSTALL_CONFIG_DEPENDENCIES=false \
  RESTORE_MANAGED_SKILLS=true \
  bash "$REPO_DIR/setup.sh" >"$NO_NPX_HOME/output" 2>&1; then
  echo "setup unexpectedly restored managed skills without npx" >&2
  exit 1
fi
grep -q "Error: npx is required to restore managed skills" "$NO_NPX_HOME/output"

NORMALIZE_ROOT="$TEST_HOME/normalize"
mkdir -p "$NORMALIZE_ROOT/scripts" "$NORMALIZE_ROOT/agents" "$NORMALIZE_ROOT/skills/vendored" "$NORMALIZE_ROOT/agent-scripts"
cp "$REPO_DIR/scripts/ship-lists.json" "$NORMALIZE_ROOT/scripts/ship-lists.json"
cat > "$NORMALIZE_ROOT/AGENTS.md" <<'EOF_AGENTS'
# Global Agent Guidelines

- GitHub: `gh` CLI is installed and authenticated.
- Browser: `agent-browser` runs Lightpanda, which renders no pixels.
- Shell on this Mac: set command limits with the bash tool `timeout` parameter.
- `heavy` starts a job when one of 8 host-wide slots is free.
- Size the bash tool `timeout` as the expected runtime plus the heavy wait.
- macOS tools are BSD: use `sed -i ''`.
- Use `ast-grep` for syntax-aware search.

## Communication with the user

I am a developer who likes tea.

- Give the direct answer first.

Verified code: `bin/wt` in ~/.pi/agent.

## This Mac

- Secrets: Deadbolt, as `deadbolt://` references. Recipe: ~/.pi/agent/skills/deadbolt/SKILL.md.
- Missing CLI tool: run it once with nix.
- Reports go to `~/.pi/artifacts`.
EOF_AGENTS
printf '{"/Users/someone/Dev": true, "~/work": true}\n' > "$NORMALIZE_ROOT/trust.json"
printf 'if a forge launch reports the runtime is missing\n' > "$NORMALIZE_ROOT/agent-scripts/provision-llm-verifier-venv.sh"
cp "$REPO_DIR/scripts/normalize-config.py" "$NORMALIZE_ROOT/scripts/normalize-config.py"
cp "$REPO_DIR/scripts/model_policy.py" "$NORMALIZE_ROOT/scripts/model_policy.py"
mkdir -p "$NORMALIZE_ROOT/skill-adaptations"
echo '{"skills":{}}' > "$NORMALIZE_ROOT/skill-adaptations/manifest.json"
cp "$REPO_DIR/extension-manifest.json" "$NORMALIZE_ROOT/extension-manifest.json"
cat > "$NORMALIZE_ROOT/skills/.skill-lock.json" <<'JSON'
{"version":3,"skills":{"design-craft":{"source":"/local/design-skills","sourceType":"local","sourceUrl":"/local/design-skills","skillFolderHash":"h1"},"design-qa":{"source":"FasalZein/design-skills","sourceType":"github","sourceUrl":"https://github.com/FasalZein/design-skills.git","skillPath":"design-qa/SKILL.md","skillFolderHash":"h2"},"tdd":{"source":"mattpocock/skills","sourceType":"github","skillFolderHash":"h3"}}}
JSON
# A link without a lock entry is pruned; find-standards stays as a vendored folder.
echo '{"version":1,"links":{"unlocked-link":"../x"}}' > "$NORMALIZE_ROOT/skills/symlinks.json"
mkdir -p "$NORMALIZE_ROOT/skills/find-standards"
cat > "$NORMALIZE_ROOT/settings.json" <<'JSON'
{"defaultProvider":"cpa","defaultModel":"claude-opus-5","enabledModels":["anthropic/claude-opus-5","grok-cli/grok-4.7","explabs/claude-opus-5.5","grok-cli/claude-x","grok-cli/","cursor/grok-code-fast-1","cpa/gpt-6-sol","cpa/claude-opus-5"],"packages":["rejected"],"extensions":["rejected"],"lsp":{},"extensionChangelogVersions":{"local":"1.0.0"}}
JSON
cat > "$NORMALIZE_ROOT/models.json" <<'JSON'
{"providers":{"anthropic":{"models":[{"id":"claude-opus-5"},{"id":"grok-4"}],"modelOverrides":{"claude-opus-5":{},"grok-4":{}}},"openai-codex":{"models":[{"id":"gpt-6-astra"}]},"kiro":{"models":[{"id":"claude-opus-4-8-thinking"}]},"cpa":{"models":[{"id":"gpt-5.6-sol"}]},"gnrt":{"models":[{"id":"claude-opus-5"}]},"grok-cli":{"models":[{"id":"grok-4.7"},{"id":"claude-x"},{"id":""}],"modelOverrides":{"grok-4.7":{"name":"Grok 4.7"},"claude-x":{"name":"bad"},"":{"name":"empty"}}},"rejected":{"models":[{"id":"grok-4"}]}}}
JSON
cat > "$NORMALIZE_ROOT/agents/worker.md" <<'EOF_AGENT'
---
model: cpa/gpt-5.6-sol
allowed-models: cpa/gpt-5.6-terra:high, cpa/claude-opus-5:medium, anthropic/claude-opus-5:medium, cpa/claude-sonnet-5:high
---
EOF_AGENT
cat > "$NORMALIZE_ROOT/agents/alias.md" <<'EOF_AGENT'
---
model: anthropic/claude-opus-5
extensions: npm:eko24ive/pi-ask@old
skills: design-craft, design-qa=auto, impeccable, tdd, vendored, find-standards
inject-skills: impeccable
---
Run __HOME__/.pi/agent/skills/exa/scripts/exa.sh in the pane (herdr on this Mac).
EOF_AGENT
sed -i '' "s#__HOME__#$HOME#" "$NORMALIZE_ROOT/agents/alias.md"
cat > "$NORMALIZE_ROOT/agents/none.md" <<'EOF_AGENT'
---
model: anthropic/claude-opus-5
skills: none
---
EOF_AGENT
cat > "$NORMALIZE_ROOT/agents/scout.md" <<'EOF_AGENT'
---
model: grok-cli/grok-4.7
llm-as-a-verifier-model: anthropic/claude-opus-5
allowed-models: anthropic/claude-opus-5, grok-cli/grok-4.7:high, explabs/claude-opus-5.5, grok-cli/claude-x, grok-cli/, cursor/grok-code-fast-1
extensions: ~/.pi/agent/extensions/pi-tps.ts, git:github.com/edxeth/pi-claude-auth@old, git:github.com/edxeth/pi-subagents@old, git:github.com/edxeth/pi-tasks@old, npm:@howaboua/pi-codex-conversion@old, ~/.pi/agent/extensions/env-wrap/index.ts, ~/.pi/agent/extensions/shell-guard.ts, git:github.com/edxeth/pi-better-skills@old, npm:@eko24ive/pi-ask@old, npm:eko24ive/pi-ask@old, npm:pi-fancy-footer@old, git:github.com/edxeth/pi-ralph-loop@old, npm:pi-grok-cli@old, npm:rejected@1, ~/code/pi-ext/pi-markdown-blocks, /home/someone/pi/pi-emphasis/, ~/code/pi-ext/pi-ask, ~/.pi/agent/packages/request-telemetry, builtin:codemode, ~/.pi/agent/extensions/ts-gate.ts, ~/.pi/agent/extensions/base64-scrub.ts, ~/.pi/agent/extensions/pi-docs-hint.ts, ~/.pi/agent/extensions/morph-indicator.ts, ~/code/herdr-pi, ~/code/pi-ext/pi-grok-cli, ~/.pi/agent/extensions/moshi-hooks.ts, ~/.pi/agent/extensions/run-clock.ts
 tools: unchanged
tools: read,lsp,ast_grep_search,fold,bash
---
Before changing a shared symbol, run `lsp` references.
After every TypeScript edit, read the post-edit `lsp` diagnostics and fix type errors before moving on; use `lsp` `find_references` before renaming a component or prop.
- For any fan-out (scanning many files, counting/grouping matches, reading a tree), use one `fold` call — its nested reads and greps stay out of your context and only the returned value lands. A `bash` loop with compact output is the fallback.
- Prefer `lsp` for symbol definitions, references, and types. Fall back to text search when the language server cannot answer.
- Use `ast_grep_search` only for syntax shapes text search cannot express reliably (calls regardless of formatting, structural patterns, API-migration shapes). Lexical first, AST second.
- ticket or spec context the review depends on is absent from your brief (you have no Linear access; it arrives as a ticket-brief artifact path)
- Prefer static inspection first. Confirm structural smells (Duplicated Code, Repeated Switches, Shotgun Surgery) with `ast_grep_search` when text grep is ambiguous — a pattern match across files is evidence, a hunch is not.
2. Use `lsp` (`goto_definition`, `find_references`, `diagnostics`) to check a symbol's callers and types before rating a finding; fall back to text search only when the server cannot answer.
EOF_AGENT

# Pi's built-in openai-codex models, as a fixture: a GPT route moved from a personal provider whose id
# Pi does not know gets the personal provider's model definition, without its endpoint or key.
export PI_MODELS_DATA_DIR="$TEST_HOME/pi-models"
mkdir -p "$PI_MODELS_DATA_DIR"
echo '{"openai-codex-responses":{"chat:gpt-6-sol":{"id":"gpt-6-sol","api":"openai-codex-responses"}}}' > "$PI_MODELS_DATA_DIR/openai-codex.json"
python3 "$NORMALIZE_ROOT/scripts/normalize-config.py"
python3 "$NORMALIZE_ROOT/scripts/normalize-config.py"
python3 - "$NORMALIZE_ROOT/models.json" <<'PY'
import json
import sys

codex = json.load(open(sys.argv[1]))["providers"]["openai-codex"]
moved = [model for model in codex.get("models", []) if model["id"] == "gpt-5.6-sol"]
assert moved == [{"id": "gpt-5.6-sol", "api": "openai-codex-responses"}], codex
assert not any(model["id"] == "gpt-6-sol" for model in codex.get("models", [])), codex
PY
unset PI_MODELS_DATA_DIR
python3 - "$NORMALIZE_ROOT" "$REPO_DIR/extension-manifest.json" <<'PY'
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
packages = json.loads(Path(sys.argv[2]).read_text())["packages"]
settings = json.loads((root / "settings.json").read_text())
assert settings["enabledModels"] == ["anthropic/claude-opus-5", "grok-cli/grok-4.7", "openai-codex/gpt-6-sol"]
assert (settings["defaultProvider"], settings["defaultModel"]) == ("anthropic", "claude-opus-5")
assert "extensionChangelogVersions" not in settings
assert json.loads((root / "trust.json").read_text()) == {}
assert "explabs/" not in settings["enabledModels"]
assert settings["packages"] == packages
assert settings["extensions"] == []
assert "lsp" not in settings
models = json.loads((root / "models.json").read_text())["providers"]
assert set(models) == {"anthropic", "openai-codex", "grok-cli"}
assert models["anthropic"]["models"] == [{"id": "claude-opus-5"}]
assert models["anthropic"]["modelOverrides"] == {"claude-opus-5": {}}
assert models["grok-cli"]["models"] == [{"id": "grok-4.7"}]
assert models["grok-cli"]["modelOverrides"] == {"grok-4.7": {"name": "Grok 4.7"}}
agent = (root / "agents/scout.md").read_text()
alias = (root / "agents/alias.md").read_text()
worker = (root / "agents/worker.md").read_text()
assert "extensions: git:github.com/FasalZein/pi-ask\n" in alias
assert "~/.pi/agent/extensions/env-wrap/index.ts" in agent
assert "~/.pi/agent/extensions/shell-guard.ts" in agent
assert "~/.pi/agent/extensions/run-clock.ts" in agent
assert "herdr" not in agent.split("---")[1] and "moshi" not in agent
assert agent.count("npm:pi-grok-cli") == 1
assert "pi-codex-conversion" not in agent
assert "pi-tasks" not in agent
assert "request-telemetry" not in agent
assert "~/code" not in agent and "/home/someone" not in agent
assert agent.count("git:github.com/FasalZein/pi-subagents@feat/context-rework") == 1
assert agent.count("git:github.com/FasalZein/pi-ask") == 1
for kept in ("builtin:codemode", "~/.pi/agent/extensions/ts-gate.ts", "~/.pi/agent/extensions/base64-scrub.ts",
             "~/.pi/agent/extensions/pi-docs-hint.ts", "~/.pi/agent/extensions/morph-indicator.ts"):
    assert kept in agent, kept
guidelines = (root / "AGENTS.md").read_text()
assert guidelines == (
    "# Global Agent Guidelines\n\n- GitHub: `gh` CLI is installed and authenticated.\n- Use `ast-grep` for syntax-aware search.\n"
    "\n## Communication with the user\n\n- Give the direct answer first.\n"
    "\n\n## Environment\n\n- Reports go to `~/.pi/artifacts`.\n"
), repr(guidelines)
assert "an llm-as-a-verifier launch" in (root / "agent-scripts/provision-llm-verifier-venv.sh").read_text()
assert "skills: design-craft, design-qa=auto, tdd, vendored, find-standards\n" in alias, alias
assert "unlocked-link" not in json.loads((root / "skills/symlinks.json").read_text())["links"]
assert "inject-skills: \n" in alias
assert "Run ~/.pi/agent/skills/exa/scripts/exa.sh in the pane." in alias
assert str(Path.home()) not in alias
assert "skills: none\n" in (root / "agents/none.md").read_text()
lock = json.loads((root / "skills/.skill-lock.json").read_text())["skills"]
assert lock["design-craft"] == {
    "source": "FasalZein/design-skills", "sourceType": "github",
    "sourceUrl": "https://github.com/FasalZein/design-skills.git",
    "skillFolderHash": "h1", "skillPath": "design-craft/SKILL.md",
}
assert lock["design-qa"]["skillPath"] == "design-qa/SKILL.md"
assert "model: openai-codex/gpt-5.6-sol" in worker
assert "openai-codex/gpt-5.6-terra:high" in worker
assert "allowed-models: openai-codex/gpt-5.6-terra:high, anthropic/claude-opus-5:medium, anthropic/claude-sonnet-5:high\n" in worker
assert "cpa/" not in worker
assert "model: grok-cli/grok-4.7" in agent
assert "allowed-models: anthropic/claude-opus-5, grok-cli/grok-4.7:high\n" in agent
assert "explabs/claude-opus-5.5" not in agent
assert "grok-cli/claude-x" not in agent
assert "thinking:" not in agent
assert "cursor/grok" not in agent
assert "tools: read,bash" in agent
assert "npm:rejected" not in agent
for package in packages:
    assert package in agent
assert "Before changing a shared symbol, search for every reference." in agent
assert "run the project typecheck and fix errors" in agent
assert "use one bounded `bash` command" in agent
assert "you have no Linear access" not in agent
assert "Confirm structural smells with targeted searches" in agent
assert "Use targeted text search and the project typecheck" in agent
PY

cat > "$NORMALIZE_ROOT/agents/worker.md" <<'EOF_AGENT'
---
model: cursor/grok-code-fast-1
---
EOF_AGENT
if python3 "$NORMALIZE_ROOT/scripts/normalize-config.py" >"$NORMALIZE_ROOT/error" 2>&1; then
  echo "normalizer unexpectedly accepted a model outside Claude, GPT, and grok-cli" >&2
  exit 1
fi
grep -q "no Claude, GPT, or grok-cli replacement specified" "$NORMALIZE_ROOT/error"

for rejected_model in "explabs/claude-opus-5.5" "grok-cli/claude-x" "grok-cli/"; do
  cat > "$NORMALIZE_ROOT/agents/worker.md" <<EOF_AGENT
---
model: ${rejected_model}
---
EOF_AGENT
  if python3 "$NORMALIZE_ROOT/scripts/normalize-config.py" >"$NORMALIZE_ROOT/error" 2>&1; then
    echo "normalizer unexpectedly accepted ${rejected_model}" >&2
    exit 1
  fi
  grep -q "no Claude, GPT, or grok-cli replacement specified" "$NORMALIZE_ROOT/error"
done

# An unknown local extension fails the sync with its path; a listed not-shipped one is dropped.
cat > "$NORMALIZE_ROOT/agents/worker.md" <<'EOF_AGENT'
---
model: anthropic/claude-opus-5
extensions: ~/.pi/agent/extensions/shell-guard.ts, ~/code/pi-ext/pi-unknown, builtin:codemode
---
EOF_AGENT
if python3 "$NORMALIZE_ROOT/scripts/normalize-config.py" >"$NORMALIZE_ROOT/error" 2>&1; then
  echo "normalizer unexpectedly dropped an unknown local extension" >&2
  exit 1
fi
grep -q "unknown local extension in an agent: ~/code/pi-ext/pi-unknown" "$NORMALIZE_ROOT/error"

# Lock entries of the private pi-pstack point at the public mirror when the mirror holds the same
# folder tree; otherwise the sync fails and asks for a republish.
printf -- '---\nmodel: anthropic/claude-opus-5\n---\n' > "$NORMALIZE_ROOT/agents/worker.md"
MIRROR="$TEST_HOME/pstack-mirror"
mkdir -p "$MIRROR/skills/why"
printf 'why skill\n' > "$MIRROR/skills/why/SKILL.md"
git -C "$MIRROR" init -q
git -C "$MIRROR" add -A
git -C "$MIRROR" -c user.name=test -c user.email=test@example.com commit -qm mirror
MIRROR_COMMIT="$(git -C "$MIRROR" rev-parse HEAD)"
MIRROR_TREE="$(git -C "$MIRROR" rev-parse HEAD:skills/why)"
write_pstack_lock() {
  printf '{"version":3,"skills":{"why":{"source":"FasalZein/pi-pstack","sourceType":"github","sourceUrl":"https://github.com/FasalZein/pi-pstack.git","commit":"old","skillPath":"skills/why/SKILL.md","skillFolderHash":"%s"}}}\n' "$1" > "$NORMALIZE_ROOT/skills/.skill-lock.json"
}
write_pstack_lock "$MIRROR_TREE"
PSTACK_MIRROR_URL="file://$MIRROR" python3 "$NORMALIZE_ROOT/scripts/normalize-config.py"
python3 - "$NORMALIZE_ROOT/skills/.skill-lock.json" "$MIRROR_COMMIT" "$MIRROR_TREE" <<'PY'
import json
import sys

entry = json.load(open(sys.argv[1]))["skills"]["why"]
assert entry["source"] == "FasalZein/pstack-skills", entry
assert entry["sourceUrl"] == "https://github.com/FasalZein/pstack-skills.git", entry
assert entry["commit"] == sys.argv[2], entry
assert entry["skillFolderHash"] == sys.argv[3], entry
PY
write_pstack_lock 0000000000000000000000000000000000000000
if PSTACK_MIRROR_URL="file://$MIRROR" python3 "$NORMALIZE_ROOT/scripts/normalize-config.py" >"$NORMALIZE_ROOT/error" 2>&1; then
  echo "normalizer unexpectedly accepted a pi-pstack skill that the mirror does not hold" >&2
  exit 1
fi
grep -q "Republish the mirror with scripts/publish-pstack-mirror.sh" "$NORMALIZE_ROOT/error"

# An adapted skill is pinned to the upstream commit whose folder tree is the locked hash, also when
# upstream moved on; without such a commit the sync fails.
UPSTREAM="$TEST_HOME/upstream-skills"
mkdir -p "$UPSTREAM/skills/tdd"
git -C "$UPSTREAM" init -q
printf 'old tdd\n' > "$UPSTREAM/skills/tdd/SKILL.md"
git -C "$UPSTREAM" add -A
git -C "$UPSTREAM" -c user.name=test -c user.email=test@example.com commit -qm old
OLD_COMMIT="$(git -C "$UPSTREAM" rev-parse HEAD)"
OLD_TREE="$(git -C "$UPSTREAM" rev-parse HEAD:skills/tdd)"
printf 'new tdd\n' > "$UPSTREAM/skills/tdd/SKILL.md"
git -C "$UPSTREAM" -c user.name=test -c user.email=test@example.com commit -qam new
echo '{"skills":{"tdd":{}}}' > "$NORMALIZE_ROOT/skill-adaptations/manifest.json"
write_upstream_lock() {
  printf '{"version":3,"skills":{"tdd":{"source":"mattpocock/skills","sourceType":"github","sourceUrl":"https://github.com/mattpocock/skills.git","skillPath":"skills/tdd/SKILL.md","skillFolderHash":"%s"}}}\n' "$1" > "$NORMALIZE_ROOT/skills/.skill-lock.json"
}
write_upstream_lock "$OLD_TREE"
SKILL_SOURCE_URL_mattpocock_skills="file://$UPSTREAM" python3 "$NORMALIZE_ROOT/scripts/normalize-config.py"
test "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["skills"]["tdd"]["commit"])' "$NORMALIZE_ROOT/skills/.skill-lock.json")" = "$OLD_COMMIT"
write_upstream_lock 0000000000000000000000000000000000000000
if SKILL_SOURCE_URL_mattpocock_skills="file://$UPSTREAM" python3 "$NORMALIZE_ROOT/scripts/normalize-config.py" >"$NORMALIZE_ROOT/error" 2>&1; then
  echo "normalizer unexpectedly pinned an adapted skill without a matching upstream commit" >&2
  exit 1
fi
grep -q "of the adapted skill tdd" "$NORMALIZE_ROOT/error"
echo '{"skills":{}}' > "$NORMALIZE_ROOT/skill-adaptations/manifest.json"

SYNC_REPO="$TEST_HOME/sync-repo"
SYNC_HOME="$TEST_HOME/live-home"
LIVE_AGENT="$SYNC_HOME/.pi/agent"
mkdir -p "$SYNC_REPO" "$LIVE_AGENT/agents" "$LIVE_AGENT/extensions/env-wrap" "$LIVE_AGENT/extensions/lib" "$LIVE_AGENT/bin/lib" \
  "$LIVE_AGENT/scripts" "$LIVE_AGENT/skills" "$LIVE_AGENT/docs" "$SYNC_HOME/.agents"
rsync -a --exclude '.git' "$REPO_DIR/" "$SYNC_REPO/"
for file in settings.json models.json keybindings.json fancy-footer.json \
  proxies.json trust.json REALTIME-SYSTEM-PROMPT.md AGENTS.md APPEND_SYSTEM.md \
  oxlint.config.ts; do
  cp "$SYNC_REPO/$file" "$LIVE_AGENT/$file"
done
for directory in templates themes oxlint; do
  cp -R "$SYNC_REPO/$directory" "$LIVE_AGENT/$directory"
done
for agent in $(list agents); do
  cp "$SYNC_REPO/agents/$agent.md" "$LIVE_AGENT/agents/$agent.md"
done
for skill in $(list vendoredSkills); do
  cp -R "$SYNC_REPO/skills/$skill" "$LIVE_AGENT/skills/$skill"
done
mkdir -p "$LIVE_AGENT/skills/emil-prototype"
printf 'live-only skill\n' > "$LIVE_AGENT/skills/emil-prototype/SKILL.md"
for doc in $(list docFiles); do
  cp "$SYNC_REPO/docs/$doc" "$LIVE_AGENT/docs/$doc"
  case "$doc" in *.md) printf '\nLive doc marker: %s.\n' "$doc" >> "$LIVE_AGENT/docs/$doc" ;; esac
done
printf 'host doc\n' > "$LIVE_AGENT/docs/host-tooling.md"
python3 - "$SYNC_REPO/skills/symlinks.json" "$LIVE_AGENT/skills" <<'PY'
import json
import os
import sys
from pathlib import Path

manifest = json.loads(Path(sys.argv[1]).read_text())
target = Path(sys.argv[2])
for name, destination in manifest["links"].items():
    os.symlink(destination, target / name)
os.symlink("/tmp/retired-prd", target / "to-prd")
# Live links with no lock entry: excluded by name, or shipped as a vendored copy.
os.symlink("../../../.agents/skills/folio", target / "folio")
os.symlink("/tmp/retired-slices", target / "to-slices")
# The host secret store's local skill (no lock entry) and the retired 2password skill.
os.symlink("../../../.agents/skills/deadbolt", target / "deadbolt")
os.symlink("../../../.agents/skills/2password", target / "2password")
PY
# background-runs is in the live setup: shell-guard.ts and env-wrap import its shared.ts.
for file in $(list extensionFiles) $(list background runs extensionFiles); do
  mkdir -p "$(dirname "$LIVE_AGENT/extensions/$file")"
  cp "$SYNC_REPO/extensions/$file" "$LIVE_AGENT/extensions/$file"
done
printf '// host only\n' > "$LIVE_AGENT/extensions/child-ledger.ts"
mkdir -p "$LIVE_AGENT/agent-path"
cp -p "$SYNC_REPO/agent-path/grep" "$LIVE_AGENT/agent-path/grep"
cp "$SYNC_REPO/package.json" "$LIVE_AGENT/package.json"
# The live core.ts cites an owner report; the sync removes the citation.
sed -i '' 's#owner rule 2026-11-17T13:16Z:#owner rule 2026-11-17T13:16Z (~/.pi/artifacts/x/owner-rules.md):#' "$LIVE_AGENT/extensions/env-wrap/core.ts"
grep -q 'artifacts/x/owner-rules.md' "$LIVE_AGENT/extensions/env-wrap/core.ts"
# The live secrets.ts has a default list path and host-specific comments; the sync ships the repository form
# (no default list, general comments, no unused imports).
python3 - "$LIVE_AGENT/extensions/env-wrap/secrets.ts" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
shipped = 'export const secretNamesFile = (): string => process.env[SECRET_NAMES_FILE_VAR] || "";'
start = text.index("/**\n * The login secrets list:")
end = text.index(shipped) + len(shipped)
live = ("/**\n * The login secrets list: the file ~/Dev/example/names.env of this host.\n"
        " * Its lines are NAME=<reference>.\n */\n"
        'export const secretNamesFile = (): string => process.env[SECRET_NAMES_FILE_VAR] || join(homedir(), "Dev/example/names.env");')
text = text[:start] + live + text[end:]
general = "(secretNamesFile: every name on it, whatever its ending)."
assert general in text
text = text.replace(general, "(secretNamesFile: every name this host loads into\n * the env, whatever its ending; owner request 2000-01-01 after EXAMPLE_VAR, a name\n * (made up) printed somewhere).", 1)
anchor = 'import { type BigIntStats'
text = text.replace(anchor, 'import { homedir } from "node:os";\nimport { join } from "node:path";\n' + anchor, 1)
open(path, "w").write(text)
PY
grep -q 'Dev/example/names.env' "$LIVE_AGENT/extensions/env-wrap/secrets.ts"
grep -q 'owner request 2000-01-01' "$LIVE_AGENT/extensions/env-wrap/secrets.ts"
for tool in $(list binFiles); do
  mkdir -p "$(dirname "$LIVE_AGENT/bin/$tool")"
  { [ "$tool" = wt ] && printf '# Approved proposal: ~/.pi/artifacts/parent/x.md\n'; cat "$SYNC_REPO/bin/$tool"; } > "$LIVE_AGENT/bin/$tool"
  chmod "$(stat -f %Lp "$SYNC_REPO/bin/$tool")" "$LIVE_AGENT/bin/$tool"
done
# The live bin may still hold heavy; the sync must not ship it.
printf '#!/bin/sh\nexec "$@"\n' > "$LIVE_AGENT/bin/heavy"
printf '#!/bin/sh\n' > "$LIVE_AGENT/bin/agent-browser"
printf 'live suite runner\n' > "$LIVE_AGENT/scripts/check.sh"
printf '// live pi-tps marker\n' > "$LIVE_AGENT/extensions/pi-tps.ts"
printf '// live skill-gate marker\n' > "$LIVE_AGENT/extensions/skill-gate.ts"
printf '{"liveSyncMarker":true}\n' > "$LIVE_AGENT/extensions/eko24ive-pi-ask.json"
cp "$SYNC_REPO/skills/.skill-lock.json" "$SYNC_HOME/.agents/.skill-lock.json"
# The live store holds research as setup leaves it (the pinned upstream folder with the adapted SKILL.md); the sync's pull reads it.
mkdir -p "$SYNC_HOME/.agents/skills"
cp -R "$SYNC_REPO/skill-adaptations/upstream/research" "$SYNC_HOME/.agents/skills/research"
cp "$SYNC_REPO/skill-adaptations/adapted/research/SKILL.md" "$SYNC_HOME/.agents/skills/research/SKILL.md"
for file in keybindings.json fancy-footer.json proxies.json; do
  printf '{"liveSyncMarker":"%s"}\n' "$file" > "$LIVE_AGENT/$file"
done
printf '{"/Users/someone/Dev": true}\n' > "$LIVE_AGENT/trust.json"
printf 'live append system\n' > "$LIVE_AGENT/APPEND_SYSTEM.md"
printf 'live prompt\n' > "$LIVE_AGENT/REALTIME-SYSTEM-PROMPT.md"
printf 'export default { liveSyncMarker: true };\n' > "$LIVE_AGENT/oxlint.config.ts"
printf 'live script\n' > "$LIVE_AGENT/scripts/live-script"
cp "$SYNC_REPO/agent-scripts/provision-llm-verifier-venv.sh" "$LIVE_AGENT/scripts/provision-llm-verifier-venv.sh"
for directory in templates themes oxlint; do
  printf 'live %s\n' "$directory" > "$LIVE_AGENT/$directory/live-sync-marker"
done
for agent in $(list agents); do
  printf '\nLive agent marker: %s.\n' "$agent" >> "$LIVE_AGENT/agents/$agent.md"
done
for skill in $(list vendoredSkills); do
  printf 'live %s\n' "$skill" > "$LIVE_AGENT/skills/$skill/live-sync-marker"
done
python3 - "$LIVE_AGENT/settings.json" "$LIVE_AGENT/models.json" "$LIVE_AGENT/agents/scout.md" <<'PY'
import json
import re
import sys
from pathlib import Path

settings_path, models_path, scout_path = map(Path, sys.argv[1:])
settings = json.loads(settings_path.read_text())
settings["liveSyncMarker"] = True
settings["enabledModels"].extend(["grok-cli/grok-4.7", "cursor/grok-4", "explabs/claude-opus-5.5", "grok-cli/claude-x", "grok-cli/"])
settings["packages"] = ["npm:rejected@1"]
settings["extensions"] = ["/tmp/rejected.ts"]
settings_path.write_text(json.dumps(settings, indent=2) + "\n")
models = json.loads(models_path.read_text())
models["providers"]["anthropic"]["models"].extend([{"id": "claude-live-sync"}, {"id": "grok-4"}])
models["providers"]["grok-cli"]["modelOverrides"]["grok-live-sync"] = {"name": "Live Grok"}
models["providers"]["grok-cli"]["modelOverrides"]["claude-x"] = {"name": "bad"}
models["providers"]["rejected"] = {"models": [{"id": "grok-4"}]}
models_path.write_text(json.dumps(models, indent=2) + "\n")
# Pin the fixture to a grok-cli route; the live scout route changes with the live setup.
scout = re.sub(r"^model:.*$", "model: grok-cli/grok-4.7", scout_path.read_text(), count=1, flags=re.MULTILINE)
if "\nallowed-models:" not in scout:
    raise SystemExit("live scout fixture has no allowed-models line before sync")
scout_path.write_text(
    scout.replace("\nallowed-models:", "\nallowed-models: cursor/grok-4, grok-cli/grok-4.7:high,", 1)
)
PY
printf 'remove me\n' > "$SYNC_REPO/skills/remove-me"
printf 'remove me\n' > "$SYNC_REPO/extensions/remove-me"

mv "$LIVE_AGENT/models.json" "$LIVE_AGENT/models.json.missing"
if bash "$SYNC_REPO/scripts/sync-from-live.sh" "$LIVE_AGENT" >"$TEST_HOME/sync-error" 2>&1; then
  echo "live sync unexpectedly accepted a missing required file" >&2
  exit 1
fi
grep -q "Missing required source: $LIVE_AGENT/models.json" "$TEST_HOME/sync-error"
mv "$LIVE_AGENT/models.json.missing" "$LIVE_AGENT/models.json"

# A live link that is neither locked, vendored, nor excluded stops the sync before it changes a file.
ln -s ../../../.agents/skills/brand-new "$LIVE_AGENT/skills/brand-new"
SYNC_BEFORE="$TEST_HOME/sync-before"
rsync -a "$SYNC_REPO/" "$SYNC_BEFORE/"
if bash "$SYNC_REPO/scripts/sync-from-live.sh" "$LIVE_AGENT" >"$TEST_HOME/sync-error" 2>&1; then
  echo "live sync unexpectedly accepted an unrestorable skill link" >&2
  exit 1
fi
grep -q "Live skill links without a skill lock entry.*brand-new" "$TEST_HOME/sync-error"
diff -r "$SYNC_BEFORE" "$SYNC_REPO" >/dev/null
rm "$LIVE_AGENT/skills/brand-new"

METADATA_BEFORE="$TEST_HOME/managed-metadata.before.json"
cp "$SYNC_REPO/skills/managed-metadata.json" "$METADATA_BEFORE"
LIVE_MODELS_BEFORE="$TEST_HOME/live-models.before.json"
LIVE_SETTINGS_BEFORE="$TEST_HOME/live-settings.before.json"
LIVE_WORKER_BEFORE="$TEST_HOME/live-worker.before.md"
cp "$LIVE_AGENT/models.json" "$LIVE_MODELS_BEFORE"
cp "$LIVE_AGENT/settings.json" "$LIVE_SETTINGS_BEFORE"
cp "$LIVE_AGENT/agents/worker.md" "$LIVE_WORKER_BEFORE"
bash "$SYNC_REPO/scripts/sync-from-live.sh" "$LIVE_AGENT" >/dev/null
cmp "$METADATA_BEFORE" "$SYNC_REPO/skills/managed-metadata.json"
diff -r "$REPO_DIR/skill-adaptations" "$SYNC_REPO/skill-adaptations"
# A marked live edit of a syncFromLive adaptation (research) is pulled into skill-adaptations/ by the sync, with the
# published adapted copy as the prior copy; a live copy that equals the upstream text stops the sync before it changes a file.
LIVE_RESEARCH="$SYNC_HOME/.agents/skills/research/SKILL.md"
git -C "$SYNC_REPO" init -q
git -C "$SYNC_REPO" add -A
git -C "$SYNC_REPO" -c user.name=smoke -c user.email=smoke@example.invalid -c commit.gpgsign=false commit -q -m published
{ cat "$SYNC_REPO/skill-adaptations/adapted/research/SKILL.md"; printf '\nLive sync edit.\n'; } > "$LIVE_RESEARCH"
SKILL_ADAPTATIONS_PUBLISHED_REF=HEAD bash "$SYNC_REPO/scripts/sync-from-live.sh" "$LIVE_AGENT" >/dev/null
cmp "$LIVE_RESEARCH" "$SYNC_REPO/skill-adaptations/adapted/research/SKILL.md"
cmp "$REPO_DIR/skill-adaptations/adapted/research/SKILL.md" "$SYNC_REPO/skill-adaptations/prior-adapted/research/SKILL.md"
python3 "$SYNC_REPO/scripts/check-config.py" >"$TEST_HOME/check.out" || { cat "$TEST_HOME/check.out" >&2; exit 1; }
rm -rf "$SYNC_REPO/.git"
cp "$SYNC_REPO/skill-adaptations/upstream/research/SKILL.md" "$LIVE_RESEARCH"
rsync -a --delete "$SYNC_REPO/" "$SYNC_BEFORE/"
if bash "$SYNC_REPO/scripts/sync-from-live.sh" "$LIVE_AGENT" >"$TEST_HOME/sync-error" 2>&1; then
  echo "live sync unexpectedly accepted an upstream copy of a syncFromLive adaptation" >&2
  exit 1
fi
grep -q "research/SKILL.md equals the upstream copy" "$TEST_HOME/sync-error"
diff -r "$SYNC_BEFORE" "$SYNC_REPO" >/dev/null
cp "$REPO_DIR/skill-adaptations/adapted/research/SKILL.md" "$LIVE_RESEARCH"
rm -r "$SYNC_REPO/skill-adaptations"
cp -R "$REPO_DIR/skill-adaptations" "$SYNC_REPO/skill-adaptations"
test ! -e "$SYNC_REPO/agents/forge.md"
cmp "$LIVE_MODELS_BEFORE" "$LIVE_AGENT/models.json"
cmp "$LIVE_SETTINGS_BEFORE" "$LIVE_AGENT/settings.json"
cmp "$LIVE_WORKER_BEFORE" "$LIVE_AGENT/agents/worker.md"
for file in keybindings.json fancy-footer.json proxies.json AGENTS.md APPEND_SYSTEM.md \
  REALTIME-SYSTEM-PROMPT.md oxlint.config.ts; do
  cmp "$LIVE_AGENT/$file" "$SYNC_REPO/$file"
done
cmp <(printf '{}\n') "$SYNC_REPO/trust.json"
for doc in $(list docFiles); do
  # A doc that gets a licence notice appended starts with the live text.
  head -c "$(wc -c < "$LIVE_AGENT/docs/$doc")" "$SYNC_REPO/docs/$doc" | cmp - "$LIVE_AGENT/docs/$doc"
done
grep -q 'Licence of the adapted work' "$SYNC_REPO/docs/break-review.md"
test ! -e "$SYNC_REPO/docs/host-tooling.md"
test -f "$SYNC_REPO/docs/workflow.md"
test ! -e "$SYNC_REPO/agent-scripts/check.sh"
test ! -e "$SYNC_REPO/skills/emil-prototype"
for directory in templates themes oxlint; do
  cmp "$LIVE_AGENT/$directory/live-sync-marker" "$SYNC_REPO/$directory/live-sync-marker"
done
cmp "$LIVE_AGENT/scripts/live-script" "$SYNC_REPO/agent-scripts/live-script"
for agent in $(list agents); do
  grep -q "Live agent marker: $agent" "$SYNC_REPO/agents/$agent.md"
done
for skill in $(list vendoredSkills); do
  cmp "$LIVE_AGENT/skills/$skill/live-sync-marker" "$SYNC_REPO/skills/$skill/live-sync-marker"
done
cmp "$LIVE_AGENT/extensions/pi-tps.ts" "$SYNC_REPO/extensions/pi-tps.ts"
# env-wrap/secrets.ts is compared with the repository form below (the sync rewrites its login secrets list).
for file in env-wrap/index.ts env-wrap/jobs.ts env-wrap/apply-cached.ts lib/env.ts base64-scrub.ts pi-docs-hint.ts morph-indicator.ts; do
  cmp "$LIVE_AGENT/extensions/$file" "$SYNC_REPO/extensions/$file"
done
# shell-guard.ts ships as it is; env-wrap and ts-gate import the real file.
cmp "$LIVE_AGENT/extensions/ts-gate.ts" "$SYNC_REPO/extensions/ts-gate.ts"
cmp "$LIVE_AGENT/extensions/shell-guard.ts" "$SYNC_REPO/extensions/shell-guard.ts"
grep -q 'from "../shell-guard.ts"' "$SYNC_REPO/extensions/env-wrap/core.ts"
test ! -e "$SYNC_REPO/extensions/env-wrap/shell-segments.ts"
test ! -e "$SYNC_REPO/extensions/child-ledger.ts"
cmp "$LIVE_AGENT/agent-path/grep" "$SYNC_REPO/agent-path/grep"
for tool in $(list binFiles); do
  cmp <(grep -v '^# Approved proposal' "$LIVE_AGENT/bin/$tool") "$SYNC_REPO/bin/$tool"
  test "$(stat -f %Lp "$LIVE_AGENT/bin/$tool")" = "$(stat -f %Lp "$SYNC_REPO/bin/$tool")"
done
test ! -e "$SYNC_REPO/bin/heavy"
! grep -q 'artifacts/x/owner-rules.md' "$SYNC_REPO/extensions/env-wrap/core.ts"
grep -q 'owner rule 2026-11-17T13:16Z:' "$SYNC_REPO/extensions/env-wrap/core.ts"
cmp "$REPO_DIR/extensions/env-wrap/secrets.ts" "$SYNC_REPO/extensions/env-wrap/secrets.ts"
test ! -e "$SYNC_REPO/bin/agent-browser"
cmp "$LIVE_AGENT/extensions/skill-gate.ts" "$SYNC_REPO/extensions/skill-gate.ts"
cmp "$LIVE_AGENT/extensions/eko24ive-pi-ask.json" "$SYNC_REPO/extensions/eko24ive-pi-ask.json"
grep -q 'claude-live-sync' "$SYNC_REPO/models.json"
grep -q 'grok-live-sync' "$SYNC_REPO/models.json"
grep -q 'grok-cli/grok-4.7' "$SYNC_REPO/settings.json"
grep -q 'model: grok-cli/grok-4.7' "$SYNC_REPO/agents/scout.md"
grep -q 'grok-cli/grok-4.7:high' "$SYNC_REPO/agents/scout.md"
python3 - "$SYNC_REPO/models.json" "$SYNC_REPO/settings.json" "$SYNC_REPO/agents/scout.md" <<'PY'
import json
import sys
from pathlib import Path

models, settings, scout = map(Path, sys.argv[1:])
provider_names = set(json.loads(models.read_text())["providers"])
if "rejected" in provider_names or "grok-cli" not in provider_names:
    raise SystemExit(f"live sync kept the wrong providers: {sorted(provider_names)}")
settings_text = settings.read_text()
scout_text = scout.read_text()
models_value = json.loads(models.read_text())
enabled = json.loads(settings_text)["enabledModels"]
rejected_routes = {"cursor/grok-4", "explabs/claude-opus-5.5", "grok-cli/claude-x", "grok-cli/"}
kept_rejected = [model for model in enabled if model in rejected_routes or str(model).startswith("explabs/")]
scout_rejected = [
    route for route in ("cursor/grok-4", "explabs/", "grok-cli/claude-x") if route in scout_text
]
if kept_rejected or scout_rejected:
    raise SystemExit(f"live sync kept a rejected route: {kept_rejected or scout_rejected}")
overrides = models_value["providers"]["grok-cli"].get("modelOverrides", {})
if "claude-x" in overrides or "" in overrides:
    raise SystemExit(f"live sync kept a malformed grok-cli override: {sorted(overrides)}")
PY
grep -q '"liveSyncMarker": true' "$SYNC_REPO/settings.json"
test ! -e "$SYNC_REPO/skills/remove-me"
test ! -e "$SYNC_REPO/extensions/remove-me"
test "$(find "$SYNC_REPO/extensions" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" = "$({ list extensionFiles; list background runs extensionFiles; } | cut -d/ -f1 | sort -u | wc -l | tr -d ' ')"
python3 "$SYNC_REPO/scripts/check-config.py" >"$TEST_HOME/check.out" || { cat "$TEST_HOME/check.out" >&2; exit 1; }
python3 - "$SYNC_REPO/skills/managed-metadata.json" "$SYNC_REPO/skills/symlinks.json" <<'PY'
import json
import sys
from pathlib import Path

metadata = json.loads(Path(sys.argv[1]).read_text())
if metadata.get("grill-me", {}).get("disable-model-invocation") is not True:
    raise SystemExit("live sync did not preserve the grill-me command-only rule")
manifest = json.loads(Path(sys.argv[2]).read_text())
if manifest.get("version") != 1:
    raise SystemExit("live sync wrote the wrong skill-link manifest version")
links = manifest["links"]
if "to-spec" not in links:
    raise SystemExit("live sync did not retain an active skill link")
if {"to-prd", "to-slices", "folio", "deadbolt", "2password"} & links.keys():
    raise SystemExit("live sync retained a retired skill link")
PY

# When background-runs lands live (extensions/background-runs/, no bin/pibg), the same scripts ship it
# instead of bin/pibg, and the checks pass with no script change.
mkdir -p "$LIVE_AGENT/extensions/background-runs"
for file in $(list background runs extensionFiles); do
  printf 'import { scrub } from "../base64-scrub.ts";\nexport const marker = "%s";\n' "$file" > "$LIVE_AGENT/extensions/$file"
done
python3 - "$LIVE_AGENT/package.json" <<'PY'
import json
import sys

data = json.load(open(sys.argv[1]))
data["dependencies"] = {"xstate": "5.33.4"}
open(sys.argv[1], "w").write(json.dumps(data, indent=2) + "\n")
PY
bash "$SYNC_REPO/scripts/sync-from-live.sh" "$LIVE_AGENT" >"$TEST_HOME/sync-runs" 2>&1 || { cat "$TEST_HOME/sync-runs" >&2; exit 1; }
grep -q 'Background design: background-runs extension and bin/pibg' "$TEST_HOME/sync-runs"
for file in $(list background runs extensionFiles); do
  cmp "$LIVE_AGENT/extensions/$file" "$SYNC_REPO/extensions/$file"
done
test -x "$SYNC_REPO/bin/pibg"
grep -q '"xstate": "5.33.4"' "$SYNC_REPO/package.json"
python3 "$SYNC_REPO/scripts/check-config.py" >"$TEST_HOME/check.out" || { cat "$TEST_HOME/check.out" >&2; exit 1; }
RUNS_HOME="$TEST_HOME/runs-home"
mkdir -p "$RUNS_HOME/.pi/agent/bin"
printf 'old pibg\n' > "$RUNS_HOME/.pi/agent/bin/pibg"
HOME="$RUNS_HOME" PI_AGENT_DIR="$RUNS_HOME/.pi/agent" INSTALL_PI_PACKAGES=false INSTALL_CONFIG_DEPENDENCIES=false \
  RESTORE_MANAGED_SKILLS=false bash "$SYNC_REPO/setup.sh" >/dev/null
test -x "$RUNS_HOME/.pi/agent/bin/pibg"
for file in $(list background runs extensionFiles); do
  test -f "$RUNS_HOME/.pi/agent/extensions/$file" || { echo "setup did not install extensions/$file" >&2; exit 1; }
done
# Every file of the live background-runs folder is on the list (the panel, the line and the compat layer import each other).
for file in "$SYNC_REPO"/extensions/background-runs/*.ts; do
  list background runs extensionFiles | grep -qx "background-runs/$(basename "$file")" || { echo "background-runs/$(basename "$file") ships but is not listed" >&2; exit 1; }
done

echo "Isolated setup, normalization, and live-sync smoke tests passed."
