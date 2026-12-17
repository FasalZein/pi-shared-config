#!/usr/bin/env python3
# pyright: reportAny=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnusedCallResult=false
"""Check the portable Pi configuration policy."""

import json
import os
import re
from pathlib import Path

import private_names
from model_policy import RETAINED_PROVIDERS, agent_model_allowed, model_allowed

ROOT = Path(__file__).resolve().parent.parent
LISTS = json.loads((ROOT / "scripts" / "ship-lists.json").read_text())
# The background design the repository ships: background-runs once it landed live, else bin/pibg.
BACKGROUND_RUNS = (ROOT / "extensions" / LISTS["background"]["runs"]["extensionDir"]).exists()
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
EXPECTED_EXTENSION_FILES = set(LISTS["extensionFiles"]) | (
    set(LISTS["background"]["runs"]["extensionFiles"]) if BACKGROUND_RUNS else set()
)
ALLOWED_AGENT_EXTENSIONS = set(EXPECTED_PACKAGES) | {"builtin:codemode"} | {
    f"~/.pi/agent/extensions/{name}"
    for name in EXPECTED_EXTENSION_FILES
    if name.endswith(".ts") and ("/" not in name or name.endswith("/index.ts")) and not name.startswith("lib/")
}
VENDORED_SKILLS = set(LISTS["vendoredSkills"])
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
if {path.stem for path in agent_dir.glob("*.md")} != set(LISTS["agents"]):
    fail(f"agents/ must hold exactly the listed agents {sorted(LISTS['agents'])}")
for retired_agent in LISTS["retiredAgents"]:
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
    # A fresh machine cannot install a skill from a path on the machine the sync ran on.
    if entry.get("sourceType") not in ("github", "well-known") or "/Users/" in json.dumps(entry) or str(entry.get("source", "")).startswith(("/", "~")):
        fail(f"skill lock entry {name} has a local source ({entry.get('sourceType')}); vendor it or give it a public source")
    if name in VENDORED_SKILLS:
        fail(f"skill {name} is vendored and must not have a lock entry")
# Skill scope: the owner's own skills, pi-pstack, Matt Pocock, the formal verification and state machine
# sources, and the third-party skills that shipped text names (scripts/ship-lists.json skillScope).
scope = LISTS["skillScope"]
shipped_text = "\n".join(
    path.read_text()
    for path in [*agent_dir.glob("*.md"), ROOT / "AGENTS.md", ROOT / "APPEND_SYSTEM.md", *(ROOT / "skills").glob("*/SKILL.md"), *(ROOT / "docs").glob("*.md")]
)
for name, entry in sorted(lock.get("skills", {}).items()):
    owner = str(entry.get("source", "")).split("/", 1)[0]
    if owner in scope["sourceOwners"]:
        continue
    if name not in scope["namedSkills"]:
        fail(f"skill lock entry {name} ({entry.get('source')}) is outside the skill scope; list it in skillScope.namedSkills only when shipped text names it")
for name in scope["namedSkills"]:
    if not re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", shipped_text):
        fail(f"skillScope.namedSkills lists {name}, which no shipped agent, AGENTS.md, doc or skill names")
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
# Secrets live in Deadbolt (a host-only local skill); the 1Password 2password skill is retired.
if "2password" in locked_skills | symlinked_skills:
    fail("retired 2password skill is present in the skill lock or link manifest")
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
    # Skills named elsewhere in an agent: the visible-skill list, /skill:<name>, "the <name> skill",
    # and a ~/.agents/skills/<name> or ~/.pi/agent/skills/<name> path.
    text = path.read_text()
    for match in re.finditer(r"PI_VISIBLE_SKILLS=([\w,-]+)", text):
        referenced_skills.update(name for name in match.group(1).split(",") if name)
    referenced_skills.update(re.findall(r"/skill:([\w-]+)", text))
    referenced_skills.update(re.findall(r"\bthe ([a-z0-9]+(?:-[a-z0-9]+)+) skill\b", text))
    for match in re.findall(r"~/\.agents/skills/([\w-]+)", text):
        fail(f"{path.relative_to(ROOT)} names ~/.agents/skills/{match}; setup installs local skills in ~/.pi/agent/skills")
for path in (ROOT / "AGENTS.md", ROOT / "APPEND_SYSTEM.md"):
    referenced_skills.update(re.findall(r"/skill:([\w-]+)", path.read_text()))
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
SHIPPED_DIRS = {"docs": "docs", "templates": "templates", "bin": "bin", "extensions": "extensions", "scripts": "agent-scripts", "agent-path": "agent-path"}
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
    for target in RELATIVE_IMPORT.findall(code):
        if not (path.parent / target).resolve().is_file():
            fail(f"{path.relative_to(ROOT)} imports {target}, which the repository does not ship")

# The tools that setup.sh installs into ~/.pi/agent/bin.
BIN_FILES = LISTS["binFiles"]
bin_entries = {str(path.relative_to(ROOT / "bin")) for path in (ROOT / "bin").rglob("*") if path.is_file()}
if bin_entries != set(BIN_FILES):
    fail(f"bin has unexpected entries: {sorted(bin_entries)}")
for name in (name for name in BIN_FILES if not name.endswith((".sh", ".ts"))):
    if not os.access(ROOT / "bin" / name, os.X_OK):
        fail(f"bin/{name} must be executable")
HOST_ONLY_TOOL_TEXT = ("deadbolt", "Deadbolt", "1Password", "2password", "op://", "/Users/", "darwin-rebuild")
# An owner report path (a .md file under ~/.pi/artifacts) means nothing on another machine.
OWNER_REPORT = re.compile(r"~/\.pi/artifacts/[^\s()`'\"]+\.md")
agent_path_entries = {path.name for path in (ROOT / "agent-path").iterdir()}
if agent_path_entries != set(LISTS["agentPathFiles"]):
    fail(f"agent-path has unexpected entries: {sorted(agent_path_entries)}")
for name in agent_path_entries:
    if not os.access(ROOT / "agent-path" / name, os.X_OK):
        fail(f"agent-path/{name} must be executable")
# Every shipped folder, not only the code: host-only names and owner report paths mean nothing elsewhere
# and can identify the owner. Vendored skills are covered too.
SHIPPED_TEXT_DIRS = ["bin", "extensions", "agent-path", "agent-scripts", "agents", "docs", "templates", "themes", "oxlint", "skills"]
shipped_code = [
    *(ROOT / name for name in ("AGENTS.md", "APPEND_SYSTEM.md", "REALTIME-SYSTEM-PROMPT.md")),
    *(path for folder in SHIPPED_TEXT_DIRS for path in sorted((ROOT / folder).rglob("*")) if path.is_file() and not path.is_symlink()),
]
HOST_ONLY_TOOL_TEXT += ("/home/",)
# A record id in a URL (a regulator register entry, an account page) can identify a firm or a person.
RECORD_ID_URL = re.compile(r"https?://[^\s\"'`)]+[?&]id=[A-Za-z0-9]{8,}")
# A checkout on the machine the sync ran on.
LOCAL_CHECKOUT = re.compile(r"~/Dev/|\$HOME/Dev/")
for path in shipped_code:
    try:
        text = path.read_text()
    except UnicodeDecodeError:
        continue
    relative = path.relative_to(ROOT)
    for phrase in HOST_ONLY_TOOL_TEXT:
        if phrase in text:
            fail(f"{relative} names a host-only item: {phrase!r}")
    for report in OWNER_REPORT.findall(text):
        fail(f"{relative} cites an owner report path: {report}")
    if RECORD_ID_URL.search(text):
        fail(f"{relative} has a URL with a record id")
    # proto-serve shares on Tailscale and pushes to a phone by default; a fresh machine has neither.
    if relative.parts[0] == "agents" and re.search(r"proto-serve start [^`]*`", text):
        for call in re.findall(r"proto-serve start [^`]*`", text):
            if "--no-share --no-push" not in call:
                fail(f"{relative} calls proto-serve start without --no-share --no-push")
    if path.suffix == ".md" and LOCAL_CHECKOUT.search(text):
        fail(f"{relative} names a local checkout path (~/Dev/...)")
# Private project names (scripts/private_names.py) in any repository text file.
for path in private_names.text_files([ROOT]):
    for digest in private_names.hits(path):
        fail(f"{path.relative_to(ROOT)} names a private project or name ({digest})")

manifest = json.loads((ROOT / "extension-manifest.json").read_text())
manifest_files = {entry["path"] for entry in manifest.get("portableFiles", [])}
expected_manifest_files = {
    *(f"extensions/{name}" for name in EXPECTED_EXTENSION_FILES),
    *(f"bin/{name}" for name in BIN_FILES),
}
# The manifest lists background-runs before it lands; only its files may be absent.
other_design = set() if BACKGROUND_RUNS else {f"extensions/{name}" for name in LISTS["background"]["runs"]["extensionFiles"]}
expected_manifest_files |= {f"agent-path/{name}" for name in LISTS["agentPathFiles"]}
if not expected_manifest_files <= manifest_files or not manifest_files - expected_manifest_files <= other_design:
    fail(f"extension-manifest.json portableFiles differ from the shipped files: {sorted(manifest_files ^ expected_manifest_files)}")
# setup.sh installs package.json into the agent folder; background-runs imports xstate from it.
if BACKGROUND_RUNS and "xstate" not in json.loads((ROOT / "package.json").read_text()).get("dependencies", {}):
    fail("extensions/background-runs needs xstate in package.json dependencies")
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
        "approved specification file in the project repository", "SPEC: <repository path of the specification>",
        "Every ticket links to the specification path",
    ],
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
    if record.get("adaptedSource", "repository") not in ("repository", "live"):
        fail(f"skill adaptation {skill} adaptedSource must be repository or live")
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
        # A live-sourced adaptation ships the owner's live copy byte for byte, so it carries no marker line;
        # it must not name an owner path, because nothing rewrites it.
        if record.get("adaptedSource") == "live":
            named = [word for word in (str(Path.home()) + "/", "~/Dev/", "~/.pi/artifacts/") if word in adapted_file.read_text()]
            if named:
                fail(f"skill adaptation {skill}/{name} names an owner path: {named}")
        elif name == "SKILL.md" and "Local adaptation from pi-shared-config" not in adapted_file.read_text():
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
    if f"{Path.home()}/Dev/AI/pi/extensions" in text or "~/Dev/AI/pi/extensions" in text:
        fail(f"{path.relative_to(ROOT)} contains a stale local extension path")

if errors:
    for error in errors:
        print(f"ERROR: {error}")
    raise SystemExit(1)
print("Configuration policy check passed.")
