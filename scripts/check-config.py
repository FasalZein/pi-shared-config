#!/usr/bin/env python3
# pyright: reportAny=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnusedCallResult=false
"""Check the portable Pi configuration policy."""

import hashlib
import json
import os
import re
from pathlib import Path

from model_policy import RETAINED_PROVIDERS, agent_model_allowed, model_allowed

ROOT = Path(__file__).resolve().parent.parent
EXPECTED_PACKAGES = [
    "git:github.com/edxeth/pi-claude-auth",
    "git:github.com/edxeth/pi-better-skills",
    "npm:pi-fancy-footer",
    "git:github.com/edxeth/pi-ralph-loop",
    "npm:pi-grok-cli",
    "git:github.com/FasalZein/pi-subagents@feat/context-rework",
    "git:github.com/FasalZein/pi-ask",
    "git:github.com/FasalZein/pi-markdown-blocks",
    "git:github.com/FasalZein/pi-emphasis-dev",
]
# Local extension files that setup installs into ~/.pi/agent/extensions (pi auto-discovers them).
EXPECTED_EXTENSION_FILES = {
    "pi-tps.ts", "skill-gate.ts", "base64-scrub.ts", "pi-docs-hint.ts", "ts-gate.ts", "morph-indicator.ts",
    "eko24ive-pi-ask.json", "lib/env.ts",
    "env-wrap/index.ts", "env-wrap/core.ts", "env-wrap/jobs.ts", "env-wrap/secrets.ts", "env-wrap/shell-segments.ts",
    "env-wrap/apply-cached.ts",
}
ALLOWED_AGENT_EXTENSIONS = set(EXPECTED_PACKAGES) | {"builtin:codemode"} | {
    f"~/.pi/agent/extensions/{name}"
    for name in EXPECTED_EXTENSION_FILES
    if name.endswith(".ts") and "/" not in name or name == "env-wrap/index.ts"
}
VENDORED_SKILLS = {"msw", "browser-checks", "build-rules", "data-plane", "agentsmd", "find-standards", "pi-session-reader"}
EXPECTED_PROVIDERS = set(RETAINED_PROVIDERS)
FORBIDDEN_TOOLS = {"lsp", "ast_grep_search", "fold"}
MATT_POCOCK_SKILLS = {
    "ask-matt", "code-review", "codebase-design", "diagnosing-bugs", "domain-modeling",
    "grill-me", "grill-with-docs", "grilling", "handoff", "implement",
    "improve-codebase-architecture", "research",
    "setup-matt-pocock-skills", "tdd", "teach", "to-questionnaire", "to-spec",
    "to-tickets", "triage", "wait-what", "wayfinder", "wizard", "writing-for-agents",
}
RESEARCH_SKILLS = {
    "find-standards", "why", "context7", "exa", "firecrawl", "tinyfish",
    "convert-documents-to-markdown", "technical-writing",
}
EXPECTED_UNLOCKED_AGENT_SKILLS: set[str] = set()
errors: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


settings = json.loads((ROOT / "settings.json").read_text())
if settings.get("packages") != EXPECTED_PACKAGES:
    fail("settings.json packages do not match the exact retained package list")
if settings.get("defaultProvider") not in RETAINED_PROVIDERS:
    fail(f"settings.json defaultProvider is not a retained provider: {settings.get('defaultProvider')}")
if any(folder.startswith(("/", "~")) for folder in json.loads((ROOT / "trust.json").read_text())):
    fail("trust.json must not trust folders of the machine the sync ran on")
if settings.get("extensions") != []:
    fail("settings.json extensions must be empty; pi-tps and skill-gate use extension auto-discovery")
for model in settings.get("enabledModels", []):
    if not model_allowed(model):
        fail(f"settings.json enables a model outside Claude, GPT, and grok-cli: {model}")

models = json.loads((ROOT / "models.json").read_text())
providers = models.get("providers", {})
if set(providers) != EXPECTED_PROVIDERS:
    fail(f"models.json providers must be exactly {sorted(EXPECTED_PROVIDERS)}")
for provider_name, provider in providers.items():
    for model in provider.get("models", []):
        if not model_allowed(model["id"], provider=provider_name):
            fail(f"models.json has a model outside Claude, GPT, and grok-cli: {provider_name}/{model['id']}")
    for model_id in provider.get("modelOverrides", {}):
        if not model_allowed(model_id, provider=provider_name):
            fail(f"models.json has an override outside Claude, GPT, and grok-cli: {provider_name}/{model_id}")

agent_dir = ROOT / "agents"
for retired_agent in ("linear", "forge"):
    if (agent_dir / f"{retired_agent}.md").exists():
        fail(f"agents/{retired_agent}.md must not exist")
for path in sorted(agent_dir.glob("*.md")):
    text = path.read_text()
    parts = text.split("---", 2)
    if len(parts) != 3:
        fail(f"{path.relative_to(ROOT)} has invalid frontmatter")
        continue
    frontmatter = parts[1]
    for key in ("model", "llm-as-a-verifier-model"):
        match = re.search(rf"^{key}:\s*(.+)$", frontmatter, re.MULTILINE)
        if match and not agent_model_allowed(match.group(1).strip()):
            fail(f"{path.relative_to(ROOT)} has a {key} outside Claude, GPT, and grok-cli: {match.group(1)}")
    match = re.search(r"^allowed-models:\s*(.*)$", frontmatter, re.MULTILINE)
    if match:
        for model in match.group(1).split(","):
            if model.strip() and not agent_model_allowed(model.strip()):
                fail(f"{path.relative_to(ROOT)} allows a model outside Claude, GPT, and grok-cli: {model.strip()}")
    match = re.search(r"^extensions:\s*(.*)$", frontmatter, re.MULTILINE)
    if match:
        for extension in match.group(1).split(","):
            extension = extension.strip()
            if extension and extension not in ALLOWED_AGENT_EXTENSIONS:
                fail(f"{path.relative_to(ROOT)} uses a rejected extension: {extension}")
    match = re.search(r"^tools:\s*(.*)$", frontmatter, re.MULTILINE)
    if match:
        tools = {tool.strip() for tool in match.group(1).split(",")}
        for tool in sorted(tools & FORBIDDEN_TOOLS):
            fail(f"{path.relative_to(ROOT)} claims unavailable tool: {tool}")
    for tool in FORBIDDEN_TOOLS:
        if re.search(rf"`{re.escape(tool)}`|\b{re.escape(tool)}\b", parts[2]):
            fail(f"{path.relative_to(ROOT)} instructions claim unavailable tool: {tool}")

lock = json.loads((ROOT / "skills/.skill-lock.json").read_text())
locked_skills = set(lock.get("skills", {}))
symlink_manifest = json.loads((ROOT / "skills/symlinks.json").read_text())
symlinked_skills = set(symlink_manifest.get("links", {}))
vendor_skills = {path.name for path in (ROOT / "skills").iterdir() if path.is_dir()}
available_skills = locked_skills | symlinked_skills | vendor_skills
# FasalZein/pi-pstack is private: a fresh machine restores its skills from the public mirror.
for name, entry in sorted(lock.get("skills", {}).items()):
    if "pi-pstack" in str(entry.get("source", "")) or "pi-pstack" in str(entry.get("sourceUrl", "")):
        fail(f"skill lock entry {name} uses the private FasalZein/pi-pstack source; use FasalZein/pstack-skills")
if not MATT_POCOCK_SKILLS <= locked_skills:
    fail(f"Matt Pocock lock entries are missing: {sorted(MATT_POCOCK_SKILLS - locked_skills)}")
for skill in sorted(MATT_POCOCK_SKILLS & locked_skills):
    if lock["skills"][skill].get("source") != "mattpocock/skills":
        fail(f"{skill} does not use the Matt Pocock skill source")
if not RESEARCH_SKILLS <= available_skills:
    fail(f"research skills are missing: {sorted(RESEARCH_SKILLS - available_skills)}")
if vendor_skills != VENDORED_SKILLS:
    fail(f"vendored local skills must be exactly {sorted(VENDORED_SKILLS)}: {sorted(vendor_skills)}")
# Every skill link resolves on a fresh machine: the lock restores its target in the shared store.
for name, destination in symlink_manifest.get("links", {}).items():
    if name not in locked_skills or destination != f"../../../.agents/skills/{name}":
        fail(f"skill link {name} -> {destination} does not resolve on a fresh machine (no lock entry for it in the shared store)")
    if name in vendor_skills:
        fail(f"skill {name} is both a link and a vendored folder")
if {"to-prd", "to-slices"} & symlinked_skills:
    fail("retired to-prd or to-slices skill links are present")
metadata = json.loads((ROOT / "skills/managed-metadata.json").read_text())
if metadata.get("grill-me", {}).get("disable-model-invocation") is not True:
    fail("grill-me must remain command-only")
if "grill-me" not in locked_skills:
    fail("grill-me is missing from the managed skill lock")

referenced_skills: set[str] = set()
for path in sorted(agent_dir.glob("*.md")):
    parts = path.read_text().split("---", 2)
    if len(parts) != 3:
        continue
    frontmatter = parts[1]
    for key in ("skills", "inject-skills"):
        match = re.search(rf"^{key}:\s*(.*)$", frontmatter, re.MULTILINE)
        if match:
            referenced_skills.update(
                value.strip().split("=", 1)[0]
                for value in match.group(1).split(",")
                if value.strip()
            )
referenced_skills.discard("none")  # "skills: none" means no skills
missing_agent_skills = referenced_skills - available_skills
if missing_agent_skills:
    fail(f"agent skills are unavailable: {sorted(missing_agent_skills)}")
unlocked_agent_skills = (referenced_skills & symlinked_skills) - locked_skills
if unlocked_agent_skills != EXPECTED_UNLOCKED_AGENT_SKILLS:
    fail(f"unexpected unlocked agent skills: {sorted(unlocked_agent_skills)}")

# Every ~/.pi/agent path that a shipped instruction file names exists in the restored setup:
# docs, templates, bin, extensions, and agent scripts as repository files, skills by name.
AGENT_PATH = re.compile(r"~/\.pi/agent/([A-Za-z0-9._/-]*[A-Za-z0-9_-])")
# Folders that Pi itself creates at run time.
RUNTIME_DIRS = {"sessions"}
SHIPPED_DIRS = {"docs": "docs", "templates": "templates", "bin": "bin", "extensions": "extensions", "scripts": "agent-scripts"}
instruction_files = [
    *agent_dir.glob("*.md"), ROOT / "AGENTS.md", ROOT / "APPEND_SYSTEM.md",
    *(ROOT / "skills").glob("*/**/*.md"), *(ROOT / "templates").glob("*.md"), *(ROOT / "docs").glob("*.md"),
    *(ROOT / "extensions").rglob("*.ts"), *(path for path in (ROOT / "bin").rglob("*") if path.is_file()),
]
for path in instruction_files:
    for reference in AGENT_PATH.findall(path.read_text()):
        top, _, rest = reference.partition("/")
        if top == "skills":
            resolved = rest.split("/", 1)[0] in available_skills
        elif top in RUNTIME_DIRS:
            resolved = True
        elif top in SHIPPED_DIRS:
            resolved = (ROOT / SHIPPED_DIRS[top] / rest).exists()
        else:
            resolved = False
        if not resolved:
            fail(f"{path.relative_to(ROOT)} names ~/.pi/agent/{reference}, which the restored setup does not have")

extensions_root = ROOT / "extensions"
extension_files = {str(path.relative_to(extensions_root)) for path in extensions_root.rglob("*") if path.is_file()}
if extension_files != EXPECTED_EXTENSION_FILES:
    fail(f"extensions directory has unexpected entries: {sorted(extension_files ^ EXPECTED_EXTENSION_FILES)}")
# Every relative import of a shipped extension file resolves inside the repository.
RELATIVE_IMPORT = re.compile(r"""^\s*(?:import|export)\b[^;]*?\bfrom\s+["'](\.{1,2}/[^"']+)["']""", re.MULTILINE)
for path in sorted(extensions_root.rglob("*.ts")):
    code = re.sub(r"^\s*//.*$", "", path.read_text(), flags=re.MULTILINE)
    if "shell-guard" in code:
        fail(f"{path.relative_to(ROOT)} must not depend on shell-guard")
    for target in RELATIVE_IMPORT.findall(code):
        if not (path.parent / target).resolve().is_file():
            fail(f"{path.relative_to(ROOT)} imports {target}, which the repository does not ship")

# The tools that setup.sh installs into ~/.pi/agent/bin.
BIN_FILES = [
    "wt", "worktrees-landed", "worktrees-idle", "ralph-lane", "pibg", "review-lint", "issue-update",
    "lib/worktree-procs.sh", "lib/run-bounded", "lib/issue-update.sh",
]
bin_entries = {str(path.relative_to(ROOT / "bin")) for path in (ROOT / "bin").rglob("*") if path.is_file()}
if bin_entries != set(BIN_FILES):
    fail(f"bin has unexpected entries: {sorted(bin_entries)}")
for name in (name for name in BIN_FILES if not name.endswith(".sh")):
    if not os.access(ROOT / "bin" / name, os.X_OK):
        fail(f"bin/{name} must be executable")
HOST_ONLY_TOOL_TEXT = ("1Password", "2password", "op://", "/Users/", "darwin-rebuild")
# An owner report path (a .md file under ~/.pi/artifacts) means nothing on another machine.
OWNER_REPORT = re.compile(r"~/\.pi/artifacts/[^\s()`'\"]+\.md")
# Private project names, stored as sha256 of the lowercase word so this file does not publish them.
PRIVATE_NAME_HASHES = {
    "982974c357df7be0b98501c1f837f1844917a2f30ee656af276e052968a472b5",  # private-project-fixture: the word that scripts/policy-matrix-test.py injects
    "d4297f44f86b17444d8bd3f4697d9b43d1b3aacdedc62d6dfb6a3d743c6541d6",
    "0ce2bf6609ec81ed38f42f46b1b0dae0bd845a6b73d03487e30528e268cdd07b",
    "afceb5026e8b8d86f1d0498f6966a8729e4ef87362f81d120c0c76faf1106309",
}
shipped_code = [
    *(ROOT / "bin" / name for name in sorted(bin_entries)),
    *(path for path in sorted(extensions_root.rglob("*")) if path.is_file()),
]
for path in shipped_code:
    text = path.read_text()
    relative = path.relative_to(ROOT)
    for phrase in HOST_ONLY_TOOL_TEXT:
        if phrase in text:
            fail(f"{relative} names a host-only item: {phrase!r}")
    for report in OWNER_REPORT.findall(text):
        fail(f"{relative} cites an owner report path: {report}")
    for word in set(re.findall(r"[a-z0-9][a-z0-9-]*[a-z0-9]", text.lower())):
        if hashlib.sha256(word.encode()).hexdigest() in PRIVATE_NAME_HASHES:
            fail(f"{relative} names a private project (sha256 {hashlib.sha256(word.encode()).hexdigest()[:12]})")

manifest = json.loads((ROOT / "extension-manifest.json").read_text())
manifest_files = {entry["path"] for entry in manifest.get("portableFiles", [])}
expected_manifest_files = {
    *(f"extensions/{name}" for name in EXPECTED_EXTENSION_FILES),
    *(f"bin/{name}" for name in BIN_FILES),
}
if manifest_files != expected_manifest_files:
    fail(f"extension-manifest.json portableFiles differ from the shipped files: {sorted(manifest_files ^ expected_manifest_files)}")
if manifest.get("packages") != EXPECTED_PACKAGES:
    fail("extension-manifest.json does not match the exact retained package list")

# Canonical specifications are repository files; delivery tickets are GitHub issues.
SPEC_POLICY_FORBIDDEN = {
    "AGENTS.md": ["publishes the spec as an issue"],
    "agents/architect.md": ["spec issue", "Spec issue", "specification issue", "vault records"],
    "agents/github.md": ["Publish the spec as the skill instructs", "parent spec issue"],
    "docs/workflow.md": ["publish settled specifications"],
    "skill-adaptations/adapted/to-spec/SKILL.md": ["publish it to the project issue tracker"],
    "skill-adaptations/adapted/setup-matt-pocock-skills/issue-tracker-github.md": [
        "Issues and specs for this repo live as GitHub issues",
    ],
}
SPEC_POLICY_REQUIRED = {
    "agents/architect.md": [
        "docs/specs/<name>.md", "SPEC: <repository path of the specification>",
        "The canonical specification path is a reference, not an implementation detail",
    ],
    "agents/github.md": ["docs/specs/<name>.md", "Do not publish the specification as an issue"],
    "skill-adaptations/adapted/to-spec/SKILL.md": [
        "docs/specs/<kebab-case-name>.md", "Do NOT publish the spec as an issue", "Check with the user that these seams",
    ],
    "skill-adaptations/adapted/to-tickets/SKILL.md": [
        "The canonical spec path is a reference", "**Spec:** the canonical spec path",
    ],
    "skill-adaptations/adapted/setup-matt-pocock-skills/SKILL.md": ["### Specifications", "Section A2"],
    "skill-adaptations/adapted/setup-matt-pocock-skills/issue-tracker-github.md": ["## Specifications"],
}
for relative, phrases in SPEC_POLICY_FORBIDDEN.items():
    text = (ROOT / relative).read_text()
    for phrase in phrases:
        if phrase in text:
            fail(f"{relative} contradicts the repository specification policy: {phrase!r}")
for relative, phrases in SPEC_POLICY_REQUIRED.items():
    text = (ROOT / relative).read_text()
    for phrase in phrases:
        if phrase not in text:
            fail(f"{relative} is missing repository specification policy text: {phrase!r}")

adaptations = ROOT / "skill-adaptations"
adaptation_manifest = json.loads((adaptations / "manifest.json").read_text())
for skill, record in adaptation_manifest.get("skills", {}).items():
    locked = lock["skills"].get(skill, {})
    if (locked.get("source"), locked.get("skillPath")) != (record.get("source"), record.get("skillPath")):
        fail(f"skill adaptation {skill} does not match its skill lock source and path")
    # Unpinned, the restore takes the newest upstream, which the adaptation does not accept.
    if not locked.get("commit"):
        fail(f"skill adaptation {skill} has no pinned commit in the skill lock")
    if locked.get("skillFolderHash") != record.get("upstreamSkillFolderHash"):
        fail(f"skill adaptation {skill} upstreamSkillFolderHash does not match the locked skillFolderHash")
    if symlink_manifest.get("links", {}).get(skill) != f"../../../.agents/skills/{skill}":
        fail(f"skill adaptation {skill} must stay a link to the shared skill store")
    for name in record.get("files", []):
        upstream_file = adaptations / "upstream" / skill / name
        adapted_file = adaptations / "adapted" / skill / name
        if not upstream_file.is_file() or not adapted_file.is_file():
            fail(f"skill adaptation {skill}/{name} needs upstream and adapted copies")
            continue
        if upstream_file.read_bytes() == adapted_file.read_bytes():
            fail(f"skill adaptation {skill}/{name} has no local change")
        if name == "SKILL.md" and "Local adaptation from pi-shared-config" not in adapted_file.read_text():
            fail(f"skill adaptation {skill}/{name} must state its local adaptation")
    for name in record.get("priorAdapted", []):
        prior_file = adaptations / "prior-adapted" / skill / name
        if name not in record.get("files", []) or not prior_file.is_file():
            fail(f"skill adaptation {skill}/{name} lists a prior adapted copy that is missing")
        elif prior_file.read_bytes() in {
            (adaptations / "upstream" / skill / name).read_bytes(),
            (adaptations / "adapted" / skill / name).read_bytes(),
        }:
            fail(f"skill adaptation {skill}/{name} prior adapted copy must differ from upstream and adapted")

for path in ROOT.rglob("*"):
    if not path.is_file() or ".git" in path.parts:
        continue
    try:
        text = path.read_text()
    except UnicodeDecodeError:
        continue
    if path == Path(__file__).resolve():
        continue
    if "/Users/tothemoon/Dev/AI/pi/extensions" in text or "~/Dev/AI/pi/extensions" in text:
        fail(f"{path.relative_to(ROOT)} contains a stale local extension path")

if errors:
    for error in errors:
        print(f"ERROR: {error}")
    raise SystemExit(1)
print("Configuration policy check passed.")
