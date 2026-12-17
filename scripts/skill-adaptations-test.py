#!/usr/bin/env python3
"""Exercise apply, reapply, drift rejection, rollback, and the live pull for skill adaptations."""

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOOL = ROOT / "scripts/skill-adaptations.py"
UPSTREAM = ROOT / "skill-adaptations/upstream"
ADAPTED = ROOT / "skill-adaptations/adapted"
MANIFEST = json.loads((ROOT / "skill-adaptations/manifest.json").read_text())
FILES = [(skill, name) for skill, record in MANIFEST["skills"].items() for name in record["files"]]
UNRELATED = {
    "to-spec/agents/openai.yaml": "interface:\n  display_name: \"To Spec\"\n",
    "setup-matt-pocock-skills/issue-tracker-local.md": "# Issue tracker: Local Markdown\n",
    "tdd/SKILL.md": "---\nname: tdd\n---\nunrelated skill\n",
}


def run(command: str, store: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["python3", str(TOOL), command, "--store", str(store)],
        text=True,
        capture_output=True,
        check=False,
    )


def fresh_store(root: Path) -> Path:
    store = root / ".agents/skills"
    shutil.copytree(UPSTREAM, store)
    for relative, text in UNRELATED.items():
        path = store / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return store


def snapshot(store: Path) -> dict[str, bytes]:
    return {
        str(path.relative_to(store)): path.read_bytes()
        for path in sorted(store.rglob("*"))
        if path.is_file()
    }


def assert_unrelated(store: Path) -> None:
    for relative, text in UNRELATED.items():
        assert (store / relative).read_text() == text, f"unrelated file changed: {relative}"


def test_apply_fresh_store_and_reapply(root: Path) -> None:
    store = fresh_store(root)
    assert run("check", store).returncode == 1, "check accepted an unadapted store"
    result = run("apply", store)
    assert result.returncode == 0, result.stderr
    for skill, name in FILES:
        assert (store / skill / name).read_bytes() == (ADAPTED / skill / name).read_bytes()
    assert_unrelated(store)
    assert f"{len(FILES)} applied, 0 already applied" in result.stdout, result.stdout
    before = snapshot(store)
    again = run("apply", store)
    assert again.returncode == 0, again.stderr
    assert f"0 applied, {len(FILES)} already applied" in again.stdout, again.stdout
    assert snapshot(store) == before, "reapply changed the store"
    assert run("check", store).returncode == 0, "check rejected an adapted store"


def test_drift_rejects_without_writes(root: Path) -> None:
    store = fresh_store(root)
    drifted = store / "to-tickets/SKILL.md"
    drifted.write_text(drifted.read_text() + "\nNew upstream paragraph.\n")
    before = snapshot(store)
    result = run("apply", store)
    assert result.returncode == 1, "apply accepted upstream drift"
    assert "to-tickets/SKILL.md matches neither the supported upstream" in result.stderr, result.stderr
    assert "No file was changed." in result.stderr
    assert snapshot(store) == before, "drift rejection wrote files"


def test_missing_file_in_installed_skill_is_drift(root: Path) -> None:
    store = fresh_store(root)
    (store / "setup-matt-pocock-skills/issue-tracker-github.md").unlink()
    before = snapshot(store)
    result = run("apply", store)
    assert result.returncode == 1, "apply accepted a partial skill install"
    assert snapshot(store) == before, "partial-install rejection wrote files"


def test_absent_skill_is_skipped_and_reported(root: Path) -> None:
    store = fresh_store(root)
    shutil.rmtree(store / "to-tickets")
    result = run("apply", store)
    assert result.returncode == 0, result.stderr
    assert "skipped to-tickets: not installed" in result.stdout, result.stdout
    assert (store / "to-spec/SKILL.md").read_bytes() == (ADAPTED / "to-spec/SKILL.md").read_bytes()
    checked = run("check", store)
    assert checked.returncode == 1 and "not-installed: to-tickets/SKILL.md" in checked.stdout


def test_write_failure_rolls_back(root: Path) -> None:
    store = fresh_store(root)
    last_skill = FILES[-1][0]
    before = snapshot(store)
    locked = store / last_skill
    os.chmod(locked, 0o555)
    try:
        result = run("apply", store)
    finally:
        os.chmod(locked, 0o755)
    assert result.returncode == 1, "apply ignored a write failure"
    assert "restored" in result.stderr, result.stderr
    assert snapshot(store) == before, "write failure left a partial adaptation"


def test_prior_adapted_copy_is_upgraded(root: Path) -> None:
    store = fresh_store(root)
    prior = ROOT / "skill-adaptations/prior-adapted/to-tickets/SKILL.md"
    assert prior.read_bytes() != (ADAPTED / "to-tickets/SKILL.md").read_bytes()
    shutil.copyfile(prior, store / "to-tickets/SKILL.md")
    checked = run("check", store)
    assert checked.returncode == 1 and "prior-adapted: to-tickets/SKILL.md" in checked.stdout, checked.stdout
    result = run("apply", store)
    assert result.returncode == 0, result.stderr
    assert (store / "to-tickets/SKILL.md").read_bytes() == (ADAPTED / "to-tickets/SKILL.md").read_bytes()
    assert_unrelated(store)
    assert run("check", store).returncode == 0


def test_prior_adapted_copy_with_local_edit_is_drift(root: Path) -> None:
    store = fresh_store(root)
    prior = ROOT / "skill-adaptations/prior-adapted/to-tickets/SKILL.md"
    (store / "to-tickets/SKILL.md").write_bytes(prior.read_bytes() + b"\nLocal edit.\n")
    before = snapshot(store)
    result = run("apply", store)
    assert result.returncode == 1, "apply accepted an edited prior adapted copy"
    assert snapshot(store) == before, "edited prior adapted copy was overwritten"


LIVE_SOURCED = [skill for skill, record in MANIFEST["skills"].items() if record.get("adaptedSource") == "live"]


def pull_root(root: Path) -> Path:
    """A copy of the tool and skill-adaptations/, because pull writes into the repository it runs from."""
    copy = root / "repo"
    (copy / "scripts").mkdir(parents=True)
    shutil.copyfile(TOOL, copy / "scripts/skill-adaptations.py")
    shutil.copytree(ROOT / "skill-adaptations", copy / "skill-adaptations")
    return copy


def run_pull(copy: Path, store: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["python3", str(copy / "scripts/skill-adaptations.py"), "pull", "--store", str(store)],
        text=True,
        capture_output=True,
        check=False,
    )


def test_research_is_live_sourced_and_adapted_on_a_fresh_store(root: Path) -> None:
    assert "research" in LIVE_SOURCED, "research is not a live-sourced adaptation"
    store = fresh_store(root)
    assert (store / "research/SKILL.md").read_bytes() == (UPSTREAM / "research/SKILL.md").read_bytes()
    assert run("apply", store).returncode == 0
    assert (store / "research/SKILL.md").read_bytes() == (ADAPTED / "research/SKILL.md").read_bytes()
    assert b"web check <report>" in (store / "research/SKILL.md").read_bytes()


def test_pull_picks_up_a_live_edit_and_keeps_the_prior_copy(root: Path) -> None:
    copy = pull_root(root)
    store = fresh_store(root)
    assert run("apply", store).returncode == 0
    unchanged = run_pull(copy, store)
    assert unchanged.returncode == 0 and "pulled from live: 0" in unchanged.stdout, unchanged.stdout + unchanged.stderr
    old = (ADAPTED / "research/SKILL.md").read_bytes()
    edited = old + b"\nA later live edit.\n"
    (store / "research/SKILL.md").write_bytes(edited)
    result = run_pull(copy, store)
    assert result.returncode == 0, result.stderr
    assert (copy / "skill-adaptations/adapted/research/SKILL.md").read_bytes() == edited
    assert (copy / "skill-adaptations/prior-adapted/research/SKILL.md").read_bytes() == old
    manifest = json.loads((copy / "skill-adaptations/manifest.json").read_text())
    assert manifest["skills"]["research"]["priorAdapted"] == ["SKILL.md"]
    # Repository-sourced adaptations are never pulled.
    for skill, name in FILES:
        if skill not in LIVE_SOURCED:
            assert (copy / "skill-adaptations/adapted" / skill / name).read_bytes() == (ADAPTED / skill / name).read_bytes()
    # A machine that still has the previous adapted copy is upgraded by apply.
    other = root / "other"
    other_store = fresh_store(other)
    shutil.copyfile(ADAPTED / "research/SKILL.md", other_store / "research/SKILL.md")
    applied = subprocess.run(
        ["python3", str(copy / "scripts/skill-adaptations.py"), "apply", "--store", str(other_store)],
        text=True, capture_output=True, check=False,
    )
    assert applied.returncode == 0, applied.stderr
    assert (other_store / "research/SKILL.md").read_bytes() == edited


def test_pull_refuses_an_upstream_or_owner_path_copy_without_writes(root: Path) -> None:
    copy = pull_root(root)
    store = fresh_store(root)
    before = {str(p.relative_to(copy)): p.read_bytes() for p in sorted(copy.rglob("*")) if p.is_file()}
    result = run_pull(copy, store)
    assert result.returncode == 1 and "equals the upstream copy" in result.stderr, result.stderr
    (store / "research/SKILL.md").write_bytes(b"---\nname: research\n---\nSee ~/Dev/private/notes.md\n")
    result = run_pull(copy, store)
    assert result.returncode == 1 and "names an owner path" in result.stderr, result.stderr
    after = {str(p.relative_to(copy)): p.read_bytes() for p in sorted(copy.rglob("*")) if p.is_file()}
    assert after == before, "a refused pull wrote files"


def test_pull_keeps_the_repository_copy_when_the_skill_is_absent(root: Path) -> None:
    copy = pull_root(root)
    store = root / "empty-store"
    store.mkdir()
    result = run_pull(copy, store)
    assert result.returncode == 0 and "kept research: not installed" in result.stdout, result.stdout + result.stderr


TESTS = [
    test_research_is_live_sourced_and_adapted_on_a_fresh_store,
    test_pull_picks_up_a_live_edit_and_keeps_the_prior_copy,
    test_pull_refuses_an_upstream_or_owner_path_copy_without_writes,
    test_pull_keeps_the_repository_copy_when_the_skill_is_absent,
    test_prior_adapted_copy_is_upgraded,
    test_prior_adapted_copy_with_local_edit_is_drift,
    test_apply_fresh_store_and_reapply,
    test_drift_rejects_without_writes,
    test_missing_file_in_installed_skill_is_drift,
    test_absent_skill_is_skipped_and_reported,
    test_write_failure_rolls_back,
]

for test in TESTS:
    with tempfile.TemporaryDirectory(prefix="skill-adaptations-") as temporary:
        test(Path(temporary))
print(f"Skill adaptation tests passed: {len(TESTS)}.")
