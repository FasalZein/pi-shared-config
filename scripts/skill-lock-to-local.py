#!/usr/bin/env python3
"""Convert the shipped global skill lock (~/.agents/.skill-lock.json, version 3) to the project lock
(skills-lock.json, version 2) that `skills experimental_install` restores from.

The skills CLI (pinned in setup.sh as SKILLS_CLI) reads only version 1 or 2 project locks
(readLocalLock). A project entry names where to fetch the skill: source, sourceType, sourceUrl,
the pinned commit (restored as the ref), and skillPath (the folder). It has no computedHash here:
that is the CLI's own content hash of an installed folder, not the git tree hash that the global
lock stores, so a fresh restore treats every skill as missing and installs it.
Usage: skill-lock-to-local.py <global lock> <project lock to write>
"""

import json
import sys
from pathlib import Path

LOCAL_LOCK_VERSION = 2
# Unpinned skills whose upstream SKILL.md now has another name. The project lock's skillName is the
# name in the source; the lock key stays the installed name, so agent references and links keep working.
UPSTREAM_RENAMES = {"pencil-design": "pen-design"}
GLOBAL_LOCK_VERSION = 3


def convert_entry(name: str, entry: dict[str, object]) -> dict[str, object]:
    kind = entry.get("sourceType")
    if kind == "github":
        local: dict[str, object] = {"source": entry["source"], "sourceType": "github"}
        if entry.get("sourceUrl"):
            local["sourceUrl"] = entry["sourceUrl"]
        if entry.get("commit"):
            local["commit"] = entry["commit"]
        if entry.get("skillPath"):
            local["skillPath"] = entry["skillPath"]
        if name in UPSTREAM_RENAMES and not entry.get("commit"):
            local["skillName"] = UPSTREAM_RENAMES[name]
        return local
    if kind == "well-known":
        # The project lock stores the URL that `skills add` received: the provider base URL.
        return {"source": entry["source"], "sourceType": "well-known", "sourceUrl": entry["sourceBaseUrl"]}
    raise SystemExit(f"skill {name}: source type {kind!r} cannot be restored from a project lock")


def convert(global_lock: dict[str, object]) -> dict[str, object]:
    if global_lock.get("version") != GLOBAL_LOCK_VERSION:
        raise SystemExit(f"expected a version {GLOBAL_LOCK_VERSION} global skill lock, got {global_lock.get('version')!r}")
    skills = global_lock["skills"]
    assert isinstance(skills, dict)
    return {
        "version": LOCAL_LOCK_VERSION,
        "skills": {name: convert_entry(name, entry) for name, entry in sorted(skills.items())},
    }


if __name__ == "__main__":
    source, target = map(Path, sys.argv[1:3])
    Path(target).write_text(json.dumps(convert(json.loads(source.read_text())), indent=2) + "\n")
