#!/usr/bin/env python3
"""Find words that name the owner's private projects in text files.

The names are stored as sha256 hashes of the lowercase word. This guards against reintroducing a
name that was removed; it is not secrecy: a short project name is easy to guess from its hash.
Usage: private_names.py <file or folder>...   (exit 1 and one line per hit when a name is found)
"""

import hashlib
import sys
from collections.abc import Iterable
from pathlib import Path
import re

PRIVATE_NAME_HASHES = {
    # The fixture word that scripts/policy-matrix-test.py injects to test this check.
    "982974c357df7be0b98501c1f837f1844917a2f30ee656af276e052968a472b5",
    "d4297f44f86b17444d8bd3f4697d9b43d1b3aacdedc62d6dfb6a3d743c6541d6",
    "0ce2bf6609ec81ed38f42f46b1b0dae0bd845a6b73d03487e30528e268cdd07b",
    "afceb5026e8b8d86f1d0498f6966a8729e4ef87362f81d120c0c76faf1106309",
}
SKIPPED_DIRS = {".git", "node_modules", "__pycache__"}
WORD = re.compile(r"[a-z0-9][a-z0-9-]*[a-z0-9]")


def text_files(roots: Iterable[Path]) -> Iterable[Path]:
    for root in roots:
        candidates = [root] if root.is_file() else sorted(root.rglob("*"))
        for path in candidates:
            if path.is_file() and not path.is_symlink() and not SKIPPED_DIRS & set(path.parts):
                yield path


def hits(path: Path) -> list[str]:
    """The short hashes of the private names in a file; [] for a binary file."""
    try:
        text = path.read_text()
    except UnicodeDecodeError:
        return []
    digests = {hashlib.sha256(word.encode()).hexdigest() for word in set(WORD.findall(text.lower()))}
    return sorted(digest[:12] for digest in digests & PRIVATE_NAME_HASHES)


if __name__ == "__main__":
    found = False
    for path in text_files(Path(arg) for arg in sys.argv[1:]):
        for digest in hits(path):
            print(f"{path} names a private project (sha256 {digest})")
            found = True
    sys.exit(1 if found else 0)
