#!/usr/bin/env python3
"""Apply or check the local adaptations of shared upstream skills.

The shared skill store (default ``~/.agents/skills``) stays the one canonical copy.
Each adapted file has a pristine upstream copy and an adapted copy in
``skill-adaptations/``. A store file is replaced only when it still equals the
pristine upstream copy, or a prior adapted copy listed under ``priorAdapted``
in the manifest (``skill-adaptations/prior-adapted/``) so an older adaptation
can be upgraded. Any other content is upstream drift: the command then fails
before it writes anything.

For a skill whose manifest record says ``"syncFromLive": true``, the owner edits the live
copy. ``pull`` (run by the sync) copies a later live edit that carries the adaptation marker
into ``skill-adaptations/adapted/``, and records the published adapted version as the prior
adapted copy, so ``apply`` still upgrades a machine installed from GitHub.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ADAPTATIONS = ROOT / "skill-adaptations"


@dataclass(frozen=True)
class Entry:
    skill: str
    name: str
    upstream: bytes
    adapted: bytes
    prior: bytes | None


def load_manifest() -> dict:
    manifest = json.loads((ADAPTATIONS / "manifest.json").read_text())
    if manifest.get("version") != 1:
        raise SystemExit("skill-adaptations/manifest.json: unsupported version")
    return manifest


def load_entries() -> list[Entry]:
    manifest = load_manifest()
    entries: list[Entry] = []
    for skill, record in manifest["skills"].items():
        for name in record["files"]:
            upstream = (ADAPTATIONS / "upstream" / skill / name).read_bytes()
            adapted = (ADAPTATIONS / "adapted" / skill / name).read_bytes()
            if upstream == adapted:
                raise SystemExit(f"skill-adaptations: {skill}/{name} has no local change")
            prior = None
            if name in record.get("priorAdapted", []):
                prior = (ADAPTATIONS / "prior-adapted" / skill / name).read_bytes()
            entries.append(Entry(skill, name, upstream, adapted, prior))
    return entries


def classify(store: Path, entry: Entry) -> str:
    skill_dir = store / entry.skill
    if not skill_dir.is_dir():
        return "not-installed"
    target = skill_dir / entry.name
    if target.is_symlink() or not target.is_file():
        return "drift"
    content = target.read_bytes()
    if content == entry.adapted:
        return "adapted"
    if content == entry.upstream:
        return "upstream"
    if entry.prior is not None and content == entry.prior:
        return "prior-adapted"
    return "drift"


def write_atomically(path: Path, content: bytes) -> None:
    mode = path.stat().st_mode & 0o777
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(content)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def apply(store: Path, entries: list[Entry]) -> int:
    states = [(entry, classify(store, entry)) for entry in entries]
    drift = [entry for entry, state in states if state == "drift"]
    if drift:
        for entry in drift:
            print(
                f"ERROR: {store / entry.skill / entry.name} matches neither the supported upstream "
                "nor an adapted copy; upstream drift is unsupported. No file was changed.",
                file=sys.stderr,
            )
        print(
            "Update skill-adaptations/ for the new upstream content, then rerun this command.",
            file=sys.stderr,
        )
        return 1
    for skill in dict.fromkeys(entry.skill for entry in entries):
        skill_states = {state for entry, state in states if entry.skill == skill}
        if skill_states == {"not-installed"}:
            print(f"skipped {skill}: not installed in {store}")
    pending = [(entry, state) for entry, state in states if state in ("upstream", "prior-adapted")]
    written: list[tuple[Entry, str]] = []
    try:
        for entry, state in pending:
            write_atomically(store / entry.skill / entry.name, entry.adapted)
            written.append((entry, state))
    except OSError as error:
        for entry, state in reversed(written):
            original = entry.upstream if state == "upstream" else entry.prior
            assert original is not None
            write_atomically(store / entry.skill / entry.name, original)
        print(f"ERROR: write failed ({error}); restored {len(written)} written file(s).", file=sys.stderr)
        return 1
    for entry, state in pending:
        print(f"adapted {entry.skill}/{entry.name}" + (" (upgraded prior adaptation)" if state == "prior-adapted" else ""))
    already = sum(1 for _, state in states if state == "adapted")
    print(f"Skill adaptations: {len(pending)} applied, {already} already applied.")
    return 0


def check(store: Path, entries: list[Entry]) -> int:
    result = 0
    for entry in entries:
        state = classify(store, entry)
        print(f"{state}: {entry.skill}/{entry.name}")
        if state != "adapted":
            result = 1
    return result


MARKER = "Local adaptation from pi-shared-config"
# Files the operating system drops into folders; they are not part of a skill.
IGNORED_NAMES = {".DS_Store"}


def git_object_id(kind: str, content: bytes) -> str:
    return hashlib.sha1(f"{kind} {len(content)}\0".encode() + content).hexdigest()


def tree_id(entries: dict[str, tuple[str, bytes]]) -> str:
    """The git tree id of {relative path: (mode, content)}, computed without writing git objects."""
    files: dict[str, tuple[str, bytes]] = {}
    folders: dict[str, dict[str, tuple[str, bytes]]] = {}
    for relative, value in entries.items():
        head, _, rest = relative.partition("/")
        if rest:
            folders.setdefault(head, {})[rest] = value
        else:
            files[head] = value
    rows = [(name, mode, bytes.fromhex(git_object_id("blob", content))) for name, (mode, content) in files.items()]
    rows += [(name, "40000", bytes.fromhex(tree_id(sub))) for name, sub in folders.items()]
    # Git orders a folder as if its name ended in "/".
    rows.sort(key=lambda row: row[0] + ("/" if row[1] == "40000" else ""))
    return git_object_id("tree", b"".join(f"{mode} {name}".encode() + b"\0" + digest for name, mode, digest in rows))


def folder_entries(folder: Path) -> dict[str, tuple[str, bytes]]:
    entries: dict[str, tuple[str, bytes]] = {}
    for path in sorted(folder.rglob("*")):
        if path.name in IGNORED_NAMES or (path.is_dir() and not path.is_symlink()):
            continue
        relative = path.relative_to(folder).as_posix()
        if path.is_symlink():
            entries[relative] = ("120000", os.readlink(path).encode())
        else:
            entries[relative] = ("100755" if os.access(path, os.X_OK) else "100644", path.read_bytes())
    return entries


def git(*arguments: str) -> str | None:
    result = subprocess.run(["git", "-C", str(ROOT), *arguments], text=True, capture_output=True, check=False)
    return result.stdout.strip() if result.returncode == 0 else None


def git_bytes(spec: str) -> bytes | None:
    result = subprocess.run(["git", "-C", str(ROOT), "show", spec], capture_output=True, check=False)
    return result.stdout if result.returncode == 0 else None


def published_ref() -> str | None:
    """The commit that machines installed from GitHub have: SKILL_ADAPTATIONS_PUBLISHED_REF, else the
    remote main, else HEAD in a repository without a remote. None outside a git repository."""
    if git("rev-parse", "--git-dir") is None:
        return None
    candidates = [os.environ.get("SKILL_ADAPTATIONS_PUBLISHED_REF", ""), "origin/HEAD", "origin/main"]
    for candidate in filter(None, candidates):
        commit = git("rev-parse", "--verify", "--quiet", f"{candidate}^{{commit}}")
        if commit:
            return commit
    return None if git("remote") else git("rev-parse", "--verify", "--quiet", "HEAD")


def earlier_versions(relative: str, ref: str | None) -> list[bytes]:
    """Every committed version of a repository file, on HEAD and on the published commit."""
    if git("rev-parse", "--git-dir") is None:
        return []
    commits = git("rev-list", "HEAD", *([ref] if ref else []), "--", relative) or ""
    versions = (git_bytes(f"{commit}:{relative}") for commit in commits.split())
    return [version for version in versions if version is not None]


def pull(store: Path) -> int:
    """Copy the owner's live edit of each syncFromLive adaptation into skill-adaptations/adapted/.

    Every adaptation's live lock entry must still name its supported upstream. For a syncFromLive skill the
    live folder must equal the pinned upstream folder except for the adapted files, and a changed adapted
    file is taken only when it carries the adaptation marker and passes the privacy scan. Any refusal stops
    before a file is written.
    """
    # Only pull needs the privacy rules (and the host-only private-names file); apply and check stay light.
    import privacy_scan

    manifest = load_manifest()
    ref = published_ref()
    # The README points deliberate reverts at skill-adaptations/adapted/; an uncommitted edit there would be
    # overwritten by a pulled live edit, so pull refuses before it reads the store.
    if git("rev-parse", "--git-dir") is not None:
        dirty = git("status", "--porcelain", "--", "skill-adaptations")
        if dirty is None or dirty:
            print(
                "ERROR: skill-adaptations/ has uncommitted changes; commit or discard them before the sync.\n"
                + (dirty or "(git status failed)"),
                file=sys.stderr,
            )
            print("No adaptation file was changed.", file=sys.stderr)
            return 1
    errors: list[str] = []
    updates: list[tuple[str, str, bytes, bytes]] = []
    lock_path = store.parent / ".skill-lock.json"
    lock = json.loads(lock_path.read_text())["skills"] if lock_path.is_file() else None
    if lock is None:
        errors.append(f"{lock_path} is missing; the live skill lock decides which upstream is installed")
    for skill, record in manifest["skills"].items():
        if lock is not None:
            locked = lock.get(skill)
            if locked is None:
                errors.append(f"{skill} is an adaptation but has no entry in {lock_path} (not installed?)")
                continue
            wanted = (record["source"], record["skillPath"], record["upstreamSkillFolderHash"])
            if (locked.get("source"), locked.get("skillPath"), locked.get("skillFolderHash")) != wanted:
                errors.append(
                    f"{skill}: the live lock names another upstream (folder {locked.get('skillFolderHash')}, "
                    f"supported {record['upstreamSkillFolderHash']}); a skill update replaced it. Port the "
                    "adaptation to the new upstream in skill-adaptations/ first"
                )
                continue
        if not record.get("syncFromLive"):
            continue
        folder = store / skill
        if not folder.is_dir():
            errors.append(f"{folder} is missing although the live lock has {skill}; the sync cannot read the live edit")
            continue
        entries = folder_entries(folder)
        missing = [name for name in record["files"] if entries.get(name, ("", b""))[0] not in ("100644", "100755")]
        if missing:
            errors.append(f"{folder}: {', '.join(missing)} missing or not a regular file")
            continue
        as_upstream = dict(entries)
        for name in record["files"]:
            as_upstream[name] = (entries[name][0], (ADAPTATIONS / "upstream" / skill / name).read_bytes())
        if tree_id(as_upstream) != record["upstreamSkillFolderHash"]:
            errors.append(
                f"{folder}: a file other than {', '.join(record['files'])} was added, removed or changed against "
                "the pinned upstream folder. Only the listed files are adapted: list the file in the manifest, "
                "or restore the upstream file"
            )
            continue
        for name in record["files"]:
            relative = f"skill-adaptations/adapted/{skill}/{name}"
            content = entries[name][1]
            adapted = (ADAPTATIONS / "adapted" / skill / name).read_bytes()
            prior_path = ADAPTATIONS / "prior-adapted" / skill / name
            prior = prior_path.read_bytes() if name in record.get("priorAdapted", []) else None
            if content == adapted:
                continue
            if content == (ADAPTATIONS / "upstream" / skill / name).read_bytes():
                errors.append(
                    f"{folder / name} equals the upstream copy: a skill update most likely overwrote the edit. "
                    "Run scripts/skill-adaptations.py apply to restore it"
                )
                continue
            if content == prior or content in earlier_versions(relative, ref):
                print(
                    f"kept {skill}/{name}: the live copy is an earlier adapted version (this store is behind; "
                    "apply upgrades it). A deliberate revert is made in skill-adaptations/adapted/, not by the sync"
                )
                continue
            text = content.decode("utf-8", errors="replace")
            if name == "SKILL.md" and MARKER not in text:
                errors.append(
                    f"{folder / name} lacks the line {MARKER!r}, so it is not the adapted text: most likely a skill "
                    "update overwrote the edit. Run apply to restore it; if this is your edit, keep the marker line"
                )
                continue
            found = privacy_scan.problems(text, f"{folder / name}")
            if found:
                errors.extend(f"{problem} (the adapted copy is published)" for problem in found)
                continue
            if ref is None:
                errors.append(
                    f"{folder / name} holds a new edit, but the published version is unknown (no git checkout, or no "
                    "origin/main); set SKILL_ADAPTATIONS_PUBLISHED_REF. The prior adapted copy must be the published one"
                )
                continue
            # The prior copy is what machines installed from GitHub have, so two pulls before a push keep it.
            published = git_bytes(f"{ref}:{relative}")
            if published is None:
                # Not published yet: no machine installed from GitHub has an adapted copy; keep the known prior.
                published = prior if prior is not None else adapted
            updates.append((skill, name, content, published))
    if errors:
        for error in errors:
            print(f"ERROR: {error}", file=sys.stderr)
        print("No adaptation file was changed.", file=sys.stderr)
        return 1
    for skill, name, content, new_prior in updates:
        prior_path = ADAPTATIONS / "prior-adapted" / skill / name
        prior_path.parent.mkdir(parents=True, exist_ok=True)
        prior_path.write_bytes(new_prior)
        write_atomically(ADAPTATIONS / "adapted" / skill / name, content)
        record = manifest["skills"][skill]
        record["priorAdapted"] = list(dict.fromkeys([*record.get("priorAdapted", []), name]))
        print(f"pulled {skill}/{name} from {store} (prior adapted copy: the published version)")
    if updates:
        (ADAPTATIONS / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Skill adaptations pulled from live: {len(updates)}.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("apply", "check", "pull"))
    parser.add_argument(
        "--store",
        type=Path,
        default=Path.home() / ".agents" / "skills",
        help="shared skill store (default: ~/.agents/skills)",
    )
    arguments = parser.parse_args()
    if arguments.command == "pull":
        return pull(arguments.store)
    entries = load_entries()
    if arguments.command == "apply":
        return apply(arguments.store, entries)
    return check(arguments.store, entries)


if __name__ == "__main__":
    raise SystemExit(main())
