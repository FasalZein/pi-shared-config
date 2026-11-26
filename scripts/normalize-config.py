#!/usr/bin/env python3
# pyright: reportAny=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnusedCallResult=false
"""Apply the repository's portable package and model policy after a live sync."""

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from model_policy import RETAINED_PROVIDERS, model_allowed

ROOT = Path(__file__).resolve().parent.parent

manifest = json.loads((ROOT / "extension-manifest.json").read_text())
PACKAGES = manifest["packages"]
# A git package may pin a ref after "@" (git:github.com/owner/repo@branch); the name is the repository.
PACKAGE_BY_NAME = {
    package.removeprefix("npm:")
    if package.startswith("npm:")
    else package.removeprefix("git:github.com/").split("@", 1)[0]: package
    for package in PACKAGES
}
# Packages that the owner's forks replace.
PACKAGE_BY_NAME["edxeth/pi-subagents"] = PACKAGE_BY_NAME["FasalZein/pi-subagents"]
PACKAGE_BY_NAME["@eko24ive/pi-ask"] = PACKAGE_BY_NAME["FasalZein/pi-ask"]
PACKAGE_BY_NAME["eko24ive/pi-ask"] = PACKAGE_BY_NAME["FasalZein/pi-ask"]
# Live agents load these packages from local checkouts; the portable copy names the git package.
LOCAL_CHECKOUT_PACKAGES = {
    "pi-subagents": PACKAGE_BY_NAME["FasalZein/pi-subagents"],
    "pi-ask": PACKAGE_BY_NAME["FasalZein/pi-ask"],
    "pi-markdown-blocks": PACKAGE_BY_NAME["FasalZein/pi-markdown-blocks"],
    "pi-emphasis": PACKAGE_BY_NAME["FasalZein/pi-emphasis-dev"],
}
LOCAL_EXTENSIONS = {
    "~/.pi/agent/extensions/pi-tps.ts",
    "~/.pi/agent/extensions/skill-gate.ts",
    "~/.pi/agent/extensions/env-wrap/index.ts",
    "~/.pi/agent/extensions/base64-scrub.ts",
    "~/.pi/agent/extensions/pi-docs-hint.ts",
    "~/.pi/agent/extensions/ts-gate.ts",
    "~/.pi/agent/extensions/morph-indicator.ts",
    "builtin:codemode",
}
# Live-only local extensions that agents name and the repository deliberately does not ship.
NOT_SHIPPED_EXTENSIONS = {
    "~/.pi/agent/extensions/shell-guard.ts",  # host policy for shell commands
    "~/.pi/agent/packages/request-telemetry",  # owner's request telemetry
}
REMOVED_TOOLS = {"lsp", "ast_grep_search", "fold"}
# Skills that the live setup installs from a local checkout. Record the portable GitHub origin instead.
PORTABLE_SKILL_SOURCES = {
    "design-craft": "FasalZein/design-skills",
    "design-qa": "FasalZein/design-skills",
    "laws-of-ux": "FasalZein/design-skills",
    "build-design-library": "FasalZein/design-skills",
}


def canonical_extension(value: str) -> str | None:
    value = value.strip()
    if value in LOCAL_EXTENSIONS:
        return value
    if value.startswith(("~/", "/")):
        if value.rstrip("/") in NOT_SHIPPED_EXTENSIONS:
            return None
        package = LOCAL_CHECKOUT_PACKAGES.get(value.rstrip("/").rsplit("/", 1)[-1])
        if package is None:
            raise SystemExit(
                f"unknown local extension in an agent: {value}; ship it (LOCAL_EXTENSIONS), map it to a package "
                "(LOCAL_CHECKOUT_PACKAGES), or list it in NOT_SHIPPED_EXTENSIONS in scripts/normalize-config.py"
            )
        return package
    if value.startswith("git:github.com/"):
        name = value.removeprefix("git:github.com/").split("@", 1)[0]
        return PACKAGE_BY_NAME.get(name)
    if value.startswith("npm:"):
        name = value.removeprefix("npm:")
        # Drop a version suffix; a leading @ belongs to the npm scope.
        scope, _, rest = name.partition("/") if name.startswith("@") else ("", "", name)
        rest = rest.split("@", 1)[0]
        name = f"{scope}/{rest}" if scope else rest
        return PACKAGE_BY_NAME.get(name)
    return None


# Lines of the live AGENTS.md that describe this Mac or tools the repository does not ship.
HOST_ONLY_AGENTS_LINES = (
    "- 1Password:",
    "- Missing CLI tool:",
    "Verified code:",
    "- Browser: `agent-browser` runs Lightpanda",
    "- Shell on this Mac:",
    "- `heavy` starts a job",
    "- Size the bash tool `timeout`",
    "- macOS tools are BSD",
)


def normalize_agent_scripts() -> None:
    """The live verifier provisioning script still names the retired forge role."""
    path = ROOT / "agent-scripts" / "provision-llm-verifier-venv.sh"
    text = path.read_text().replace("if a forge launch reports", "if an llm-as-a-verifier launch reports")
    path.write_text(text)


def normalize_agents_md() -> None:
    path = ROOT / "AGENTS.md"
    lines = path.read_text().splitlines(keepends=True)
    kept = [line for line in lines if not line.startswith(HOST_ONLY_AGENTS_LINES)]
    text = "".join(kept).replace("\n## This Mac\n", "\n## Environment\n")
    # The owner's description of himself in "Communication with the user"; the rest of the section stays.
    text = re.sub(r"^I am a junior developer[^\n]*\n\n?", "", text, flags=re.MULTILINE)
    path.write_text(remove_host_details(text))


def normalize_settings() -> None:
    path = ROOT / "settings.json"
    data = json.loads(path.read_text())
    enabled = [canonical_agent_model(model) for model in data.get("enabledModels", [])]
    data["enabledModels"] = [model for model in dict.fromkeys(enabled) if model_allowed(model)]
    if "defaultProvider" in data and "defaultModel" in data:
        default = canonical_agent_model(f"{data['defaultProvider']}/{data['defaultModel']}")
        if not model_allowed(default):
            raise SystemExit(f"no Claude, GPT, or grok-cli replacement specified for settings.json default model: {default}")
        data["defaultProvider"], data["defaultModel"] = default.rsplit("/", 1)
    data["packages"] = PACKAGES
    data["extensions"] = []
    data.pop("lsp", None)
    # Pi state that records the live package sources, including local checkout paths.
    data.pop("extensionChangelogVersions", None)
    path.write_text(json.dumps(data, indent=2) + "\n")


def normalize_trust() -> None:
    """Trusted folders are paths on the owner's machine; a restored machine starts with none of them."""
    path = ROOT / "trust.json"
    data = json.loads(path.read_text())
    kept = {folder: value for folder, value in data.items() if not folder.startswith(("/", "~"))}
    path.write_text(json.dumps(kept, indent=2) + "\n")


def normalize_skill_lock() -> None:
    path = ROOT / "skills" / ".skill-lock.json"
    data = json.loads(path.read_text())
    for name, source in PORTABLE_SKILL_SOURCES.items():
        entry = data["skills"].get(name)
        if entry is None or entry["sourceType"] != "local":
            continue
        entry["source"] = source
        entry["sourceType"] = "github"
        entry["sourceUrl"] = f"https://github.com/{source}.git"
        entry["skillPath"] = f"{name}/SKILL.md"
    path.write_text(json.dumps(data, indent=2) + "\n")


# FasalZein/pi-pstack is private; its skills/ folder is mirrored to this public repository
# (scripts/publish-pstack-mirror.sh). PSTACK_MIRROR_URL replaces the clone URL in tests.
PRIVATE_PSTACK_SOURCE = "FasalZein/pi-pstack"
PSTACK_MIRROR_SOURCE = "FasalZein/pstack-skills"
PSTACK_MIRROR_URL = f"https://github.com/{PSTACK_MIRROR_SOURCE}.git"


def git(*args: str, cwd: str | None = None) -> str:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    result = subprocess.run(["git", *args], cwd=cwd, env=env, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise SystemExit(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout.strip()


def normalize_pstack_mirror() -> None:
    """Point lock entries of the private pi-pstack repository at its public skills mirror."""
    path = ROOT / "skills" / ".skill-lock.json"
    data = json.loads(path.read_text())
    entries = {name: entry for name, entry in data["skills"].items() if entry.get("source") == PRIVATE_PSTACK_SOURCE}
    if not entries:
        return
    clone_url = os.environ.get("PSTACK_MIRROR_URL", PSTACK_MIRROR_URL)
    with tempfile.TemporaryDirectory(prefix="pstack-mirror-") as mirror:
        # A blobless clone of HEAD is enough to read the folder tree hashes.
        git("clone", "--quiet", "--filter=blob:none", "--no-checkout", "--depth", "1", clone_url, mirror)
        commit = git("rev-parse", "HEAD", cwd=mirror)
        stale = []
        for name, entry in sorted(entries.items()):
            folder = entry["skillPath"].rsplit("/", 1)[0]
            listing = git("ls-tree", "-d", "HEAD", folder, cwd=mirror)
            tree = listing.split()[2] if listing else None
            if tree != entry["skillFolderHash"]:
                stale.append(f"{name} ({folder}: lock {entry['skillFolderHash']}, mirror {tree or 'missing'})")
        if stale:
            raise SystemExit(
                f"{PSTACK_MIRROR_SOURCE} at {commit[:12]} does not hold the live pi-pstack skills: {', '.join(stale)}. "
                "Republish the mirror with scripts/publish-pstack-mirror.sh, then sync again."
            )
    for entry in entries.values():
        entry["source"] = PSTACK_MIRROR_SOURCE
        entry["sourceUrl"] = PSTACK_MIRROR_URL
        entry["commit"] = commit
    path.write_text(json.dumps(data, indent=2) + "\n")


def pin_adapted_skills() -> None:
    """Pin each adapted skill to the upstream commit whose folder tree is the locked skillFolderHash.

    skill-adaptations/ only accepts the supported upstream copy, so an unpinned restore that takes a
    newer upstream would fail setup. SKILL_SOURCE_URL_<owner>_<repo> replaces a clone URL in tests.
    """
    path = ROOT / "skills" / ".skill-lock.json"
    data = json.loads(path.read_text())
    adapted = json.loads((ROOT / "skill-adaptations" / "manifest.json").read_text())["skills"]
    by_source: dict[str, list[str]] = {}
    for name in adapted:
        entry = data["skills"].get(name)
        if entry is not None and entry.get("sourceType") == "github":
            by_source.setdefault(entry["source"], []).append(name)
    changed = False
    for source, names in sorted(by_source.items()):
        variable = "SKILL_SOURCE_URL_" + re.sub(r"[^A-Za-z0-9]", "_", source)
        url = os.environ.get(variable, f"https://github.com/{source}.git")
        with tempfile.TemporaryDirectory(prefix="skill-pin-") as clone:
            git("clone", "--quiet", "--filter=blob:none", "--no-checkout", url, clone)
            for name in sorted(names):
                entry = data["skills"][name]
                folder = entry["skillPath"].rsplit("/", 1)[0]
                if entry.get("commit") and git("rev-parse", f"{entry['commit']}:{folder}", cwd=clone) == entry["skillFolderHash"]:
                    continue
                pinned = None
                for commit in git("log", "--format=%H", "HEAD", "--", folder, cwd=clone).splitlines():
                    if git("rev-parse", f"{commit}:{folder}", cwd=clone) == entry["skillFolderHash"]:
                        pinned = commit
                        break
                if pinned is None:
                    raise SystemExit(
                        f"no commit of {source} has the locked folder {folder} ({entry['skillFolderHash']}) of the adapted skill {name}"
                    )
                entry["commit"] = pinned
                changed = True
    if changed:
        path.write_text(json.dumps(data, indent=2) + "\n")


def allowed_models(provider: str, models: list[dict[str, object]]) -> list[dict[str, object]]:
    return [model for model in models if model_allowed(str(model["id"]), provider=provider)]


def allowed_model_overrides(provider: str, overrides: dict[str, object]) -> dict[str, object]:
    return {
        model_id: value
        for model_id, value in overrides.items()
        if model_allowed(model_id, provider=provider)
    }


def normalize_provider(name: str, provider: dict[str, object]) -> dict[str, object]:
    if "models" in provider:
        models = provider["models"]
        assert isinstance(models, list)
        provider["models"] = allowed_models(name, models)
    if "modelOverrides" in provider:
        overrides = provider["modelOverrides"]
        assert isinstance(overrides, dict)
        provider["modelOverrides"] = allowed_model_overrides(name, overrides)
    return provider


def normalize_models() -> None:
    path = ROOT / "models.json"
    data = json.loads(path.read_text())
    providers = data.get("providers", {})
    kept = {name: normalize_provider(name, providers[name]) for name in RETAINED_PROVIDERS}
    path.write_text(json.dumps({"providers": kept}, indent=2) + "\n")


def normalize_extensions_line(line: str) -> str:
    values = [canonical_extension(value) for value in line.split(":", 1)[1].split(",")]
    kept = [value for value in dict.fromkeys(values) if value is not None]
    return "extensions: " + ", ".join(kept)


def normalize_tools_line(line: str) -> str:
    tools = [value.strip() for value in line.split(":", 1)[1].split(",")]
    return "tools: " + ",".join(tool for tool in tools if tool not in REMOVED_TOOLS)


# Personal proxy providers whose Claude routes map to the retained anthropic provider.
CLAUDE_PROXY_PROVIDERS = {"cpa"}


def canonical_agent_model(value: str) -> str:
    """Move a GPT route from any provider (for example a local proxy) to openai-codex,
    and a Claude route from a personal proxy to anthropic."""
    route, separator, thinking = value.partition(":")
    if "/" not in route:
        return value
    provider, model_id = route.rsplit("/", 1)
    if model_id.startswith("gpt-"):
        provider = "openai-codex"
    elif model_id.startswith("claude-") and provider in CLAUDE_PROXY_PROVIDERS:
        provider = "anthropic"
    normalized = f"{provider}/{model_id}"
    return f"{normalized}:{thinking}" if separator else normalized


def normalize_allowed_models_line(line: str) -> str:
    values = [value.strip() for value in line.split(":", 1)[1].split(",")]
    canonical = [canonical_agent_model(value) for value in values]
    return "allowed-models: " + ", ".join(
        value for value in dict.fromkeys(canonical) if model_allowed(value)
    )


def normalize_model_line(path: Path, line: str) -> str:
    key, value = line.split(":", 1)
    value = canonical_agent_model(value.strip())
    if model_allowed(value):
        return f"{key}: {value}"
    raise SystemExit(f"no Claude, GPT, or grok-cli replacement specified for {path}: {line}")


def portable_skills() -> set[str]:
    """Skills a restored machine has: locked, linked, or vendored in this repository."""
    lock = json.loads((ROOT / "skills" / ".skill-lock.json").read_text())
    links = json.loads((ROOT / "skills" / "symlinks.json").read_text())
    vendored = {path.name for path in (ROOT / "skills").iterdir() if path.is_dir()}
    return set(lock["skills"]) | set(links["links"]) | vendored


def normalize_skills_line(line: str) -> str:
    """Drop skills that exist only in the live setup (for example impeccable)."""
    key, value = line.split(":", 1)
    available = portable_skills()
    values = [item.strip() for item in value.split(",") if item.strip()]
    kept = [item for item in values if item == "none" or item.split("=", 1)[0] in available]
    return f"{key}: " + ", ".join(kept)


def normalize_frontmatter_line(path: Path, line: str) -> str:
    if line.startswith("extensions:"):
        return normalize_extensions_line(line)
    if line.startswith(("skills:", "inject-skills:")):
        return normalize_skills_line(line)
    if line.startswith("tools:"):
        return normalize_tools_line(line)
    if line.startswith("allowed-models:"):
        return normalize_allowed_models_line(line)
    if line.startswith(("model:", "llm-as-a-verifier-model:")):
        return normalize_model_line(path, line)
    return line


def replace_removed_tool_instructions(text: str) -> str:
    replacements = [
        ("After every TypeScript edit, read the post-edit `lsp` diagnostics and fix type errors before moving on; use `lsp` `find_references` before renaming a component or prop.", "After every TypeScript edit, run the project typecheck and fix errors before moving on. Search all callers before renaming a component or prop."),
        ("Before changing a shared symbol, run `lsp` references.", "Before changing a shared symbol, search for every reference."),
        ("- For any fan-out (scanning many files, counting/grouping matches, reading a tree), use one `fold` call — its nested reads and greps stay out of your context and only the returned value lands. A `bash` loop with compact output is the fallback.\n- Prefer `lsp` for symbol definitions, references, and types. Fall back to text search when the language server cannot answer.\n- Use `ast_grep_search` only for syntax shapes text search cannot express reliably (calls regardless of formatting, structural patterns, API-migration shapes). Lexical first, AST second.", "- For any fan-out, use one bounded `bash` command with compact output.\n- Use targeted text search for symbol definitions and references. Read the best matches before searching again."),
        ("- ticket or spec context the review depends on is absent from your brief (you have no Linear access; it arrives as a ticket-brief artifact path)", "- ticket or spec context the review depends on is absent from your brief"),
        ("- Prefer static inspection first. Confirm structural smells (Duplicated Code, Repeated Switches, Shotgun Surgery) with `ast_grep_search` when text grep is ambiguous — a pattern match across files is evidence, a hunch is not.", "- Prefer static inspection first. Confirm structural smells with targeted searches across files. A repeated match is evidence; a hunch is not."),
        ("2. Use `lsp` (`goto_definition`, `find_references`, `diagnostics`) to check a symbol's callers and types before rating a finding; fall back to text search only when the server cannot answer.", "2. Use targeted text search and the project typecheck to check a symbol's callers and types before rating a finding."),
        ("- For symbol definitions and references, use `ast_grep_search` for structural matches and `rg -n -w` for names.", "- For symbol definitions and references, use targeted text search for structural matches and `rg -n -w` for names."),
        ("- Use `ast_grep_search` only for syntax shapes text search cannot express reliably (calls regardless of formatting, structural patterns, API-migration shapes). Lexical first, AST second.", "- Use targeted text search for symbol definitions and references. Read the best matches before searching again."),
        ("use `ast_grep_search` to enumerate matching shapes", "use targeted text search to enumerate matching shapes"),
        ("find every caller with `ast_grep_search` or `rg -n -w`", "find every caller with `rg -n -w`"),
        ("2. Check a symbol's definition and callers (`ast_grep_search` or `rg -n -w`) and its types (the project's type checker) before rating a finding.", "2. Check a symbol's definition and callers (`rg -n -w`) and its types (the project's type checker) before rating a finding."),
    ]
    for old, new in replacements:
        text = text.replace(old, new)
    return text


# Host-specific wording that live agent files carry; the portable copy states it generally.
HOST_REPLACEMENTS = [
    ("/Users/tothemoon/", "~/"),
    (" (herdr on this Mac)", ""),
]


def remove_host_details(text: str) -> str:
    for old, new in HOST_REPLACEMENTS:
        text = text.replace(old, new)
    return text


def normalize_agent(path: Path) -> None:
    parts = path.read_text().split("---", 2)
    if len(parts) != 3:
        raise SystemExit(f"missing frontmatter: {path}")
    frontmatter = [normalize_frontmatter_line(path, line) for line in parts[1].splitlines()]
    parts[1] = "\n".join(frontmatter) + "\n"
    path.write_text(remove_host_details(replace_removed_tool_instructions("---".join(parts))))


def normalize_agents() -> None:
    for path in sorted((ROOT / "agents").glob("*.md")):
        normalize_agent(path)


normalize_settings()
normalize_trust()
normalize_agents_md()
normalize_agent_scripts()
normalize_skill_lock()
normalize_pstack_mirror()
pin_adapted_skills()
normalize_models()
normalize_agents()
