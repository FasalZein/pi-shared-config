#!/usr/bin/env python3
"""Check that a fresh machine can read every skill and package source without credentials.

Sources: each unique source in skills/.skill-lock.json and each package in settings.json.
A GitHub source must answer an anonymous `git ls-remote` (and hold the pinned ref, when the
package names one); a well-known skill URL must answer HTTP; an npm package must exist in the
public registry. Git runs without the user's git configuration, credential helpers, or prompts,
so a private repository fails here as it would on a colleague's machine. Needs network.
"""

# Python 3.9 (macOS /usr/bin/python3) evaluates annotations at import without this.
from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIMEOUT_SECONDS = 30
GIT_ENV = {
    **os.environ,
    "GIT_TERMINAL_PROMPT": "0",
    "GIT_ASKPASS": "/bin/false",
    "SSH_ASKPASS": "/bin/false",
    # Ignore ~/.gitconfig and /etc/gitconfig: no credential helper, no insteadOf rewrite to ssh.
    "GIT_CONFIG_GLOBAL": "/dev/null",
    "GIT_CONFIG_NOSYSTEM": "1",
}


def check_git(repository: str, ref: str | None) -> str | None:
    """Return None when the repository is readable anonymously (and holds ref), else the reason."""
    url = f"https://github.com/{repository}.git"
    try:
        result = subprocess.run(
            ["git", "-c", "credential.helper=", "ls-remote", url],
            env=GIT_ENV, capture_output=True, text=True, timeout=TIMEOUT_SECONDS, check=False,
        )
    except subprocess.TimeoutExpired:
        return f"git ls-remote {url} timed out after {TIMEOUT_SECONDS} s"
    if result.returncode != 0:
        detail = result.stderr.strip().splitlines()[-1] if result.stderr.strip() else f"exit {result.returncode}"
        return f"git ls-remote {url} failed without credentials: {detail}"
    if ref is not None:
        refs = {line.split("\t", 1)[1] for line in result.stdout.splitlines() if "\t" in line}
        if not ({f"refs/heads/{ref}", f"refs/tags/{ref}"} & refs or any(line.startswith(ref) for line in result.stdout.splitlines())):
            return f"{url} has no branch, tag, or commit {ref}"
    return None


def check_http(url: str) -> str | None:
    request = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "pi-shared-config check-sources"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS):
            return None
    except (urllib.error.URLError, TimeoutError) as error:
        return f"HEAD {url} failed: {error}"


def sources() -> dict[str, tuple[str, str]]:
    """Map a display label to (kind, value) for each unique source."""
    found: dict[str, tuple[str, str]] = {}
    lock = json.loads((ROOT / "skills" / ".skill-lock.json").read_text())
    for name, entry in sorted(lock["skills"].items()):
        kind = entry.get("sourceType")
        if kind == "github":
            found.setdefault(f"skill source {entry['source']}", ("git", entry["source"]))
        elif kind == "well-known":
            found.setdefault(f"skill source {entry['source']} ({name})", ("http", entry["sourceUrl"]))
        else:
            found[f"skill {name}"] = ("unsupported", f"source type {kind!r} ({entry.get('source')}) cannot be restored on another machine")
    settings = json.loads((ROOT / "settings.json").read_text())
    for package in settings["packages"]:
        if package.startswith("git:github.com/"):
            found[f"package {package}"] = ("git", package.removeprefix("git:github.com/"))
        elif package.startswith("npm:"):
            name = package.removeprefix("npm:")
            # Drop a version suffix; a leading @ belongs to the npm scope.
            base = name if "@" not in name[1:] else name[: name.index("@", 1)]
            found[f"package {package}"] = ("http", f"https://registry.npmjs.org/{base.replace('/', '%2F')}")
        else:
            found[f"package {package}"] = ("unsupported", "only git:github.com/ and npm: packages are checked")
    return found


def check(kind: str, value: str) -> str | None:
    if kind == "git":
        repository, _, ref = value.partition("@")
        return check_git(repository, ref or None)
    if kind == "http":
        return check_http(value)
    return value


def main() -> int:
    items = sources()
    with ThreadPoolExecutor(max_workers=16) as pool:
        results = dict(zip(items, pool.map(lambda item: check(*item), items.values())))
    failures = {label: reason for label, reason in results.items() if reason is not None}
    for label, reason in sorted(failures.items()):
        print(f"ERROR: {label} is not readable without credentials: {reason}")
    if failures:
        print(f"check-sources: {len(failures)} of {len(items)} sources fail; a fresh machine cannot restore them.")
        return 1
    print(f"check-sources: all {len(items)} skill and package sources are readable without credentials.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
