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
# Every list of shipped and left-out items lives in scripts/ship-lists.json.
LISTS="$SCRIPT_DIR/ship-lists.json"
# read_list NAME KEY...: append the list items to the array NAME (bash 3.2 has no mapfile).
read_list() { local name="$1" line; shift; while IFS= read -r line; do [[ -n "$line" ]] && eval "$name+=(\"\$line\")"; done < <(list "$@"); }
list() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1])); [v:=v[k] for k in sys.argv[2:]]; print(v if isinstance(v, str) else "\n".join(v))' "$LISTS" "$@"; }
LIVE_AGENTS=(); read_list LIVE_AGENTS agents
BIN_FILES=(); read_list BIN_FILES binFiles
VENDORED_SKILLS=(); read_list VENDORED_SKILLS vendoredSkills
EXCLUDED_LINKS=(); read_list EXCLUDED_LINKS excludedLinks
DOC_FILES=(); read_list DOC_FILES docFiles
EXTENSION_FILES=(); read_list EXTENSION_FILES extensionFiles
AGENT_PATH_FILES=(); read_list AGENT_PATH_FILES agentPathFiles
CURATED_DOCS=(); read_list CURATED_DOCS curatedDocs
# The background design: the background-runs extension folder ships once it is in the live tree.
# bin/pibg ships in both cases (proto-serve and the design agent use it).
if [[ -e "$SOURCE_DIR/$(list background runs marker)" ]]; then
  read_list EXTENSION_FILES background runs extensionFiles
  echo "Background design: background-runs extension and bin/pibg" >&2
else
  echo "Background design: bin/pibg (background-runs has not landed in the live tree)" >&2
fi
# The owner's private names (a host-only file outside the repository). Without it the sync could
# publish them, so it stops; scripts/private_config.py names the file.
python3 "$SCRIPT_DIR/private_config.py" --require >/dev/null
# A live skill link named like a private repository is never restored.
for name in $(python3 "$SCRIPT_DIR/private_config.py"); do EXCLUDED_LINKS+=("$name"); done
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
# A vendored skill comes from the Pi skill folder, or from the shared skill store when Pi has no link for it.
vendored_source() {
  if [[ -e "$SOURCE_DIR/skills/$1" ]]; then echo "$SOURCE_DIR/skills/$1"; else echo "$SKILL_STORE_DIR/skills/$1"; fi
}
for skill in "${VENDORED_SKILLS[@]}"; do
  require_path "$(vendored_source "$skill")"
done
for file in "${AGENT_PATH_FILES[@]}"; do
  require_path "$SOURCE_DIR/agent-path/$file"
done
for tool in "${BIN_FILES[@]}"; do
  require_path "$SOURCE_DIR/bin/$tool"
done
for doc in "${DOC_FILES[@]}"; do
  require_path "$SOURCE_DIR/docs/$doc"
done
for file in "${EXTENSION_FILES[@]}"; do
  require_path "$SOURCE_DIR/extensions/$file"
done

# Build the skill link manifest first: an unrestorable live link stops the sync before it changes any file.
links_manifest="$(mktemp)"
trap 'rm -f "$links_manifest"' EXIT
python3 - "$SOURCE_DIR/skills" "$links_manifest" "$SKILL_STORE_DIR/.skill-lock.json" "${EXCLUDED_LINKS[*]}" "${VENDORED_SKILLS[*]}" "$(list linkedCheckoutSkills | tr '\n' ' ')" "$LISTS" <<'PY'
import json
import os
import sys
from pathlib import Path

source = Path(sys.argv[1])
target = Path(sys.argv[2])
locked = set(json.loads(Path(sys.argv[3]).read_text())["skills"])
excluded = set(sys.argv[4].split())
vendored = set(sys.argv[5].split())
# Links into a public git checkout get a lock entry from that checkout (normalize-config.py writes it).
locked |= set(json.loads(Path(sys.argv[7]).read_text())["linkedCheckoutSkills"])
links = {}
unrestorable = []
for entry in sorted(source.iterdir(), key=lambda path: path.name):
    if not entry.is_symlink() or entry.name in excluded or entry.name in vendored:
        continue
    if entry.name not in locked:
        unrestorable.append(f"{entry.name} -> {os.readlink(entry)}")
        continue
    target_link = os.readlink(entry)
    # A fresh machine gets every locked skill in the shared store.
    links[entry.name] = target_link if target_link.startswith("../") else f"../../../.agents/skills/{entry.name}"
if unrestorable:
    raise SystemExit(
        "Live skill links without a skill lock entry (a fresh machine cannot restore them); "
        "add each to vendoredSkills, excludedLinks or linkedCheckoutSkills in scripts/ship-lists.json: " + ", ".join(unrestorable)
    )
target.write_text(json.dumps({"version": 1, "links": links}, indent=2) + "\n")
PY

# An adaptation marked syncFromLive in skill-adaptations/manifest.json (research) takes a marked live edit; a live
# lock with another upstream, an unmarked or upstream copy, or host-only text stops the sync before it changes a file.
python3 "$SCRIPT_DIR/skill-adaptations.py" pull --store "$SKILL_STORE_DIR/skills"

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
rm -f "$REPO_DIR"/agents/*.md
for agent in "${LIVE_AGENTS[@]}"; do
  cp "$SOURCE_DIR/agents/$agent.md" "$REPO_DIR/agents/$agent.md"
done
sync_dir "$SOURCE_DIR/scripts" "$REPO_DIR/agent-scripts"
# Live scripts that only work on the owner's machine (scripts/ship-lists.json agentScriptsExcluded).
while IFS= read -r excluded; do rm -f "$REPO_DIR/agent-scripts/$excluded"; done < <(list agentScriptsExcluded)
# docs/ holds the listed live docs and the curated ones, nothing else.
docs_stage="$(mktemp -d)"
for doc in "${CURATED_DOCS[@]}"; do cp "$REPO_DIR/docs/$doc" "$docs_stage/$doc"; done
for doc in "${DOC_FILES[@]}"; do cp "$SOURCE_DIR/docs/$doc" "$docs_stage/$doc"; done
rm -rf "$REPO_DIR/docs"
mv "$docs_stage" "$REPO_DIR/docs"
chmod 755 "$REPO_DIR/docs"
rm -rf "$REPO_DIR/agent-path"
mkdir -p "$REPO_DIR/agent-path"
for file in "${AGENT_PATH_FILES[@]}"; do
  cp -p "$SOURCE_DIR/agent-path/$file" "$REPO_DIR/agent-path/$file"
done
# Runtime dependencies of the shipped extensions (xstate for background-runs) come from the live package.json.
python3 - "$SOURCE_DIR/package.json" "$REPO_DIR/package.json" <<'PY'
import json
import sys

live = json.load(open(sys.argv[1]))
repo = json.load(open(sys.argv[2]))
repo["dependencies"] = live.get("dependencies", {})
if not repo["dependencies"]:
    repo.pop("dependencies")
open(sys.argv[2], "w").write(json.dumps(repo, indent=2) + "\n")
PY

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
  sync_dir "$(vendored_source "$skill")" "$skill_stage/$skill"
done
cp "$SKILL_STORE_DIR/.skill-lock.json" "$skill_stage/.skill-lock.json"
copy_metadata="$REPO_DIR/skills/managed-metadata.json"
require_path "$copy_metadata"
cp "$copy_metadata" "$skill_stage/managed-metadata.json"
cp "$links_manifest" "$skill_stage/symlinks.json"
rsync -a --delete "$skill_stage/" "$REPO_DIR/skills/"
# Folders a vendored skill needs from beside its live folder (vendoredSkillExtras).
python3 - "$LISTS" "$REPO_DIR" "$SOURCE_DIR" "$SKILL_STORE_DIR" <<'PY'
import json
import shutil
import sys
from pathlib import Path

lists, repo, source, store = json.load(open(sys.argv[1])), Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4])
for skill, extras in lists["vendoredSkillExtras"].items():
    if skill.startswith("_"):
        continue
    live = source / "skills" / skill
    live = (live if live.exists() else store / "skills" / skill).resolve()
    for target, relative in extras.items():
        origin = (live / relative).resolve()
        if not origin.is_dir() and (live / target).is_dir():
            continue  # the live folder already holds it (a copy made by an earlier restore); rsync copied it
        if not origin.is_dir():
            raise SystemExit(f"vendoredSkillExtras: {skill} needs {relative} beside its live folder")
        shutil.copytree(origin, repo / "skills" / skill / target, dirs_exist_ok=True)
PY

rm -rf "$REPO_DIR/extensions"
for file in "${EXTENSION_FILES[@]}"; do
  mkdir -p "$(dirname "$REPO_DIR/extensions/$file")"
  cp "$SOURCE_DIR/extensions/$file" "$REPO_DIR/extensions/$file"
done

# Licence notices that the live copies lack (notices/; scripts/ship-lists.json notices).
while IFS= read -r notice; do
  mkdir -p "$(dirname "$REPO_DIR/$notice")"
  cp "$REPO_DIR/notices/$notice" "$REPO_DIR/$notice"
done < <(list notices files)
python3 - "$LISTS" "$REPO_DIR" <<'PY'
import json
import sys
from pathlib import Path

repo = Path(sys.argv[2])
for doc, notice in json.load(open(sys.argv[1]))["notices"]["appendToDocs"].items():
    (repo / doc).write_text((repo / doc).read_text().rstrip("\n") + "\n" + (repo / notice).read_text())
PY

# Shipped text names private projects and owner report paths; state them generally.
python3 - "$REPO_DIR" "$LISTS" <<'PY'
import json
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
lists = json.loads(Path(sys.argv[2]).read_text())
sys.path.insert(0, str(root / "scripts"))
import private_config

private = private_config.load(required=True)
repos = "|".join(re.escape(str(name)) for name in private["privateRepos"]) or "(?!)"
drop_words = [*lists["agentLineDropWords"]["words"], *map(str, private["privateNames"])]
drop_word = re.compile(
    r"(?<![\w-])(?:" + "|".join(re.escape(word) for word in drop_words) + r")(?![\w-])|"
    + ("|".join(private_config.repo_pattern(name) for name in private_config.repos(private)) or "(?!)"),
    re.IGNORECASE,
)


def drop_sentences(body: str) -> str:
    """In each Markdown list line, drop the sentences that name a skill or tool a fresh machine lacks."""
    lines = []
    for line in body.split("\n"):
        match = re.match(r"([ \t]*- )(.*)$", line)
        if match and drop_word.search(match.group(2)):
            sentences = re.split(r"(?<=[.!?])\s+", match.group(2))
            # Later sentences build on the first one, so a line whose first sentence goes, goes whole.
            kept = [] if drop_word.search(sentences[0]) else [part for part in sentences if not drop_word.search(part)]
            if not kept:
                continue
            line = match.group(1) + " ".join(kept)
        lines.append(line)
    return "\n".join(lines)


def body_only(text: str, change) -> str:
    """Apply a change to the text after the frontmatter (agents keep local paths there for normalize-config.py)."""
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) == 3:
            return "---" + parts[1] + "---" + change(parts[2])
    return change(text)
vendored = "|".join(re.escape(name) for name in lists["vendoredSkills"])
rewrites = {key: value for key, value in lists["agentPathRewrites"].items() if not key.startswith("_")}
shipped = ["bin", "extensions", "agent-path", "agent-scripts", "agents", "docs", "templates", "skills"]
for path in [root / "AGENTS.md", root / "APPEND_SYSTEM.md", *(p for d in shipped for p in (root / d).rglob("*"))]:
    if not path.is_file() or path.is_symlink():
        continue
    try:
        text = path.read_text()
    except UnicodeDecodeError:
        continue
    # The home folder of the machine the sync ran on becomes ~ (normalize-config.py does this for agents too).
    text_home = text.replace(str(Path.home()) + "/", "~/")
    if text_home != text:
        path.write_text(text_home)
        text = text_home
    # bin/wt names the repository where it measured a find; the name is private.
    new = re.sub(r"(a find over the main checkout took \d+ s on )(?!a large repository)[A-Za-z0-9_-]+", r"\1a large repository", text)
    # A parenthetical that cites an owner report (~/.pi/artifacts/<...>.md) is removed whole.
    new = re.sub(r"\n// \([^()\n]*~/\.pi/artifacts/[^()\s]+\.md\)(?=[.:])", "", new)
    new = re.sub(r" \([^()\n]*~/\.pi/artifacts/[^()\s]+\.md\)", "", new)
    # Issue references to the owner's private repositories (names from the host-only private-names file).
    new = re.sub(r" \((?:[\w-]+/)?(?:" + repos + r")#\d+\)", "", new)
    new = re.sub(r"(?:[\w-]+/)?(?:" + repos + r")#\d+(?:, |; )", "", new)
    new = re.sub(r"(?:[\w-]+/)?(?:" + repos + r")#\d+", "an earlier issue", new)
    # A URL with a record id (a regulator register entry, an account page) gets a placeholder id.
    new = re.sub(r"(https?://[^\s\"'`)]+[?&]id=)[A-Za-z0-9]{8,}", r"\1<record-id>", new)
    if path.suffix == ".md" and path.parent.name == "agents":
        # Paths into a checkout on the owner's machine that setup installs elsewhere.
        for pattern, replacement in rewrites.items():
            new = re.sub(pattern, replacement, new)
        new = re.sub(r"~/\.agents/skills/(" + vendored + r")/", r"~/.pi/agent/skills/\1/", new)
        for old, replacement in lists["agentTextReplacements"]["pairs"]:
            new = new.replace(old, replacement)
        # A sentence about a skill or tool a fresh machine does not have.
        new = body_only(new, drop_sentences)
    if path.suffix == ".md" and (path.parent.name == "agents" or "skills" in path.relative_to(root).parts[:1]):
        # Any other line that names a checkout on the owner's machine.
        new = body_only(new, lambda body: re.sub(r"\n[^\n]*~/Dev/[^\n]*(?=\n)", "", body))
    # A Markdown list item about the host secret store (Deadbolt is host-only).
    if path.suffix == ".md":
        new = re.sub(r"\n[ \t]*- [^\n]*[Dd]eadbolt[^\n]*(?=\n)", "", new)
    # A host-specific aside in ts-gate.ts.
    new = re.sub(r" \(before the owner.s darwin-rebuild switch\)", "", new)
    # env-wrap/secrets.ts: the login secrets list. The live doc comments and the default path are host-specific.
    # The shipped copy has no default list (a missing list leaves the SECRET_ENDINGS rule; PI_SECRET_NAMES_FILE
    # names one) and general comments. A host-specific word left after the rules stops the sync.
    if path.relative_to(root).as_posix() == "extensions/env-wrap/secrets.ts":
        # Each of the two comment rules must match once: a rule that matches nothing would ship the live words.
        new, list_doc = re.subn(
            r"/\*\*\n \* The login secrets list:.*?\*/\n(?=export const secretNamesFile)",
            "/**\n * The login secrets list: an env file whose lines are NAME=<reference> (references,\n"
            " * never values), so reading it loads no secret value. PI_SECRET_NAMES_FILE names it;\n"
            " * without one, only the SECRET_ENDINGS rule applies.\n */\n",
            new, count=1, flags=re.S)
        new = re.sub(r'(export const secretNamesFile = \(\): string => process\.env\[SECRET_NAMES_FILE_VAR\]) \|\| join\(homedir\(\), "Dev/[^"]+"\);',
                     r'\1 || "";', new)
        # The header's words on where the list comes from are replaced by a general clause.
        new, header = re.subn(r"\(secretNamesFile:.*?\)\.(?=\n \* SecretNamePolicy)",
                              "(secretNamesFile: every name on it, whatever its ending).", new, count=1, flags=re.S)
        if list_doc != 1 or header != 1:
            raise SystemExit("sync: a comment rule for extensions/env-wrap/secrets.ts matched nothing "
                             f"(list comment {list_doc}, header clause {header}); the live text changed: update the rule")
        for word in ("homedir(", "owner request", "login agent", "Dev/"):
            if word in new:
                raise SystemExit(f"sync: extensions/env-wrap/secrets.ts still holds a host-specific text ({word!r}) after the rules; update the rule")
        if not re.search(r"\bhomedir\(", new):
            new = new.replace('import { homedir } from "node:os";\n', "")
        if not re.search(r"(?<![.\w])join\(", new):
            new = new.replace('import { join } from "node:path";\n', "")
    # A code comment line that names a checkout on the owner's machine (~/Dev/...) is removed.
    if path.suffix in (".ts", ".mjs", ".js"):
        new = re.sub(r"\n[ \t]*(?:\*|//)[^\n]*~/Dev/[^\n]*(?=\n)", "", new)
    # A "spec: ~/.pi/artifacts/<...>.md" or bare owner report citation becomes a general reference.
    new = re.sub(r"~/\.pi/artifacts/[^\s()`'\"]+\.md", "an owner report", new)
    if new != text:
        path.write_text(new)
PY

PI_AGENT_SOURCE_DIR="$SOURCE_DIR" python3 "$SCRIPT_DIR/normalize-config.py"
python3 "$SCRIPT_DIR/scan-secrets.py" "$REPO_DIR"
echo "Sync complete. Live files were not changed."
