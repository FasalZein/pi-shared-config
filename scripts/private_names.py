#!/usr/bin/env python3
"""Find the owner's private names (scripts/private_config.py) in text files.

The names come from a host-only file outside this repository; without it, the made-up names of
scripts/private-config.example.json are used, so the check and its tests run anywhere.
Usage: private_names.py <file or folder>...   (exit 1 and one line per hit when a name is found)
"""

# Python 3.9 (macOS /usr/bin/python3) evaluates annotations at import without this.
from __future__ import annotations

import re
import sys
from collections.abc import Iterable
from functools import cache
from pathlib import Path

import private_config

SKIPPED_DIRS = {".git", "node_modules", "__pycache__"}
# The template names its own made-up words; it is the only file allowed to.
SKIPPED_FILES = {private_config.TEMPLATE.resolve()}


@cache
def patterns() -> list[tuple[int, re.Pattern[str]]]:
    data = private_config.load()
    bare = [re.compile(r"(?<![a-z0-9])" + re.escape(word) + r"(?![a-z0-9])") for word in private_config.words(data)]
    repo = [re.compile(private_config.repo_pattern(name)) for name in private_config.repos(data)]
    return list(enumerate(bare + repo))


def text_files(roots: Iterable[Path]) -> Iterable[Path]:
    for root in roots:
        candidates = [root] if root.is_file() else sorted(root.rglob("*"))
        for path in candidates:
            if (
                path.is_file()
                and not path.is_symlink()
                and not SKIPPED_DIRS & set(path.parts)
                and path.resolve() not in SKIPPED_FILES
            ):
                yield path


def hits(path: Path) -> list[str]:
    """The index of each private word in a file ("private name #<n>"); [] for a binary file."""
    try:
        text = path.read_text()
    except UnicodeDecodeError:
        return []
    return text_hits(text)


def text_hits(text: str) -> list[str]:
    """The index of each private word in a text ("private name #<n>")."""
    lowered = text.lower()
    return [f"#{index}" for index, pattern in patterns() if pattern.search(lowered)]


if __name__ == "__main__":
    found = False
    for path in text_files(Path(arg) for arg in sys.argv[1:]):
        for name in hits(path):
            print(f"{path} names a private name ({name})")
            found = True
    sys.exit(1 if found else 0)
