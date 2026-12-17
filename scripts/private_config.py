#!/usr/bin/env python3
"""Private names of the machine owner, read from a host-only file outside this repository.

The file (PI_SHARED_CONFIG_PRIVATE, default ~/.config/pi-shared-config/private.json, outside every
repository) holds:
  userName      the login name that appears in home paths (/Users/<name>);
  privateNames  private project, client and company names, matched as bare words;
  privateRepos  names of private repositories, matched only where they name a repository
                (<owner>/<name>, a GitHub URL ending in it, <name>#<number>, a path part after Dev/ or
                Worktrees/), so a repository named like an ordinary word does not match that word.
                Put a distinctive repository name in both lists.
The sync refuses to run without it. Checks and tests fall back to scripts/private-config.example.json,
whose names are made up, so anyone can run them.
Usage: private_config.py --require   (exit 1 when the host-only file is missing)
"""

# Python 3.9 (macOS /usr/bin/python3) evaluates annotations at import without this.
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parent / "private-config.example.json"


def path() -> Path:
    default = Path.home() / ".config" / "pi-shared-config" / "private.json"
    return Path(os.environ.get("PI_SHARED_CONFIG_PRIVATE") or default)


def load(required: bool = False) -> dict[str, object]:
    source = path()
    if not source.is_file():
        if required:
            raise SystemExit(
                f"private-names file missing: {source}. The sync needs it to keep private names out of the "
                "repository; see README.md (Update this repository) for its format."
            )
        source = TEMPLATE
    data = json.loads(source.read_text())
    for key in ("userName", "privateNames", "privateRepos"):
        if key not in data:
            raise SystemExit(f"{source} lacks {key}")
    return data


def words(data: dict[str, object] | None = None) -> list[str]:
    """Words matched bare, lowercase: the user name and the private names."""
    data = data or load()
    found = [str(data["userName"]), *map(str, data["privateNames"])]
    return sorted({word.lower() for word in found if word})


def repos(data: dict[str, object] | None = None) -> list[str]:
    """Private repository names, lowercase, matched only in repository forms (repo_pattern)."""
    data = data or load()
    return sorted({str(name).lower() for name in data["privateRepos"] if name})


def repo_pattern(name: str) -> str:
    """A regex for the forms in which a word names a repository."""
    n = re.escape(name)
    end = r"(?![a-z0-9_.-]*[a-z0-9_-])"
    return (
        rf"(?:[a-z0-9_-]+/{n}(?![\w-])"
        rf"|github\.com[/:][a-z0-9_-]+/{n}(?:\.git)?(?![\w-])"
        rf"|(?<![\w-]){n}#\d+"
        rf"|(?:dev|worktrees)/(?:[^/\s]+/)*{n}(?:/|(?![\w-])))"
    )


if __name__ == "__main__":
    if "--require" in sys.argv:
        load(required=True)
    print(" ".join(sorted(map(str, load()["privateRepos"]))))
