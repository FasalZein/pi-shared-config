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


LIVE_SOURCED = [skill for skill, record in MANIFEST["skills"].items() if record.get("syncFromLive")]
MARKER = b"Local adaptation from pi-shared-config"
GIT = ["git", "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"]


def pull_root(root: Path, published: bool = True, research_published: bool = True) -> Path:
    """A copy of scripts/ and skill-adaptations/, because pull writes into the repository it runs from.
    With published, the copy is a git repository whose first commit stands for the GitHub version."""
    copy = root / "repo"
    copy.mkdir(parents=True)
    shutil.copytree(ROOT / "scripts", copy / "scripts", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(ROOT / "skill-adaptations", copy / "skill-adaptations")
    if published:
        subprocess.run([*GIT, "init", "-q", str(copy)], check=True)
        held = root / "held-research"
        if not research_published:
            # The GitHub version predates the research adaptation (as origin/main does today).
            shutil.move(copy / "skill-adaptations/adapted/research", held)
        commit(copy, "published")
        subprocess.run([*GIT, "-C", str(copy), "tag", "published"], check=True)
        if not research_published:
            shutil.move(held, copy / "skill-adaptations/adapted/research")
            commit(copy, "research adaptation, not pushed")
    return copy


def commit(copy: Path, message: str) -> None:
    subprocess.run([*GIT, "-C", str(copy), "add", "-A"], check=True)
    subprocess.run([*GIT, "-C", str(copy), "commit", "-q", "--allow-empty", "-m", message], check=True)


def live_store(root: Path) -> Path:
    """A store set up from the repository (adapted), with the live skill lock beside it."""
    store = fresh_store(root)
    assert run("apply", store).returncode == 0
    shutil.copyfile(ROOT / "skills/.skill-lock.json", store.parent / ".skill-lock.json")
    return store


def run_pull(copy: Path, store: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["python3", str(copy / "scripts/skill-adaptations.py"), "pull", "--store", str(store)],
        text=True,
        capture_output=True,
        check=False,
        env={**os.environ, "SKILL_ADAPTATIONS_PUBLISHED_REF": "published"},
    )


def tree(copy: Path) -> dict[str, bytes]:
    folder = copy / "skill-adaptations"
    return {str(path.relative_to(folder)): path.read_bytes() for path in sorted(folder.rglob("*")) if path.is_file()}


def edit(text: bytes, line: str) -> bytes:
    return text + f"\n{line}\n".encode()


def refused(copy: Path, store: Path, message: str) -> None:
    before = tree(copy)
    result = run_pull(copy, store)
    assert result.returncode == 1, f"pull accepted: {result.stdout}"
    assert message in result.stderr, result.stderr
    assert "No adaptation file was changed." in result.stderr
    assert tree(copy) == before, "a refused pull wrote files"


def test_research_is_adapted_with_its_marker_on_a_fresh_store(root: Path) -> None:
    assert "research" in LIVE_SOURCED, "research is not pulled from live"
    store = fresh_store(root)
    assert run("apply", store).returncode == 0
    installed = (store / "research/SKILL.md").read_bytes()
    assert installed == (ADAPTED / "research/SKILL.md").read_bytes()
    assert MARKER in installed and b"web check <report>" in installed


def test_live_copy_without_marker_is_a_prior_copy_that_apply_upgrades(root: Path) -> None:
    store = fresh_store(root)
    prior = ROOT / "skill-adaptations/prior-adapted/research/SKILL.md"
    assert MARKER not in prior.read_bytes() and len(prior.read_bytes()) == 1695
    shutil.copyfile(prior, store / "research/SKILL.md")
    assert "prior-adapted: research/SKILL.md" in run("check", store).stdout
    assert run("apply", store).returncode == 0
    assert (store / "research/SKILL.md").read_bytes() == (ADAPTED / "research/SKILL.md").read_bytes()


def test_pull_takes_a_marked_edit(root: Path) -> None:
    copy = pull_root(root, research_published=False)
    store = live_store(root)
    unchanged = run_pull(copy, store)
    assert unchanged.returncode == 0 and "pulled from live: 0" in unchanged.stdout, unchanged.stdout + unchanged.stderr
    edited = edit((ADAPTED / "research/SKILL.md").read_bytes(), "A later live edit.")
    (store / "research/SKILL.md").write_bytes(edited)
    result = run_pull(copy, store)
    assert result.returncode == 0, result.stderr
    assert (copy / "skill-adaptations/adapted/research/SKILL.md").read_bytes() == edited
    # Not published before (as now, research is new on this branch): the known prior copy stays.
    assert (copy / "skill-adaptations/prior-adapted/research/SKILL.md").read_bytes() == (ROOT / "skill-adaptations/prior-adapted/research/SKILL.md").read_bytes()
    for skill, name in FILES:
        if skill not in LIVE_SOURCED:
            assert (copy / "skill-adaptations/adapted" / skill / name).read_bytes() == (ADAPTED / skill / name).read_bytes()


def test_case_a_newer_upstream_text_is_refused(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    (store / "research/SKILL.md").write_bytes(edit((UPSTREAM / "research/SKILL.md").read_bytes(), "New upstream paragraph."))
    refused(copy, store, "lacks the line 'Local adaptation from pi-shared-config'")
    (store / "research/SKILL.md").write_bytes((UPSTREAM / "research/SKILL.md").read_bytes())
    refused(copy, store, "equals the upstream copy: a skill update most likely overwrote the edit")


def test_case_a_live_lock_with_another_upstream_is_refused(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    (store / "research/SKILL.md").write_bytes(edit((ADAPTED / "research/SKILL.md").read_bytes(), "Marked edit."))
    lock_path = store.parent / ".skill-lock.json"
    lock = json.loads(lock_path.read_text())
    lock["skills"]["research"]["skillFolderHash"] = "0" * 40
    lock_path.write_text(json.dumps(lock))
    refused(copy, store, "research: the live lock names another upstream")


def test_case_b_privacy_scan_refuses_host_only_text(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    base = (ADAPTED / "research/SKILL.md").read_bytes()
    for line, message in [
        ("Keys: deadbolt://vault/exa", "names a host-only item: 'deadbolt'"),
        ("Keys: op://Private/exa", "names a host-only item: 'op://'"),
        ("See /Users/someone/x", "names a host-only item: '/Users/'"),
        ("See $HOME/Dev/notes", "names a local checkout path"),
        ("https://register.example.org/s/firm?id=001b000000ABCDEF", "has a URL with a record id"),
        ("Report: ~/.pi/artifacts/x/y.md", "cites an owner report path"),
    ]:
        (store / "research/SKILL.md").write_bytes(edit(base, line))
        refused(copy, store, message)
    # Private names come from the same helper (the template's made-up names stand in for the host file).
    import sys
    sys.path.insert(0, str(ROOT / "scripts"))
    import private_config
    word = private_config.words()[0]
    (store / "research/SKILL.md").write_bytes(edit(base, f"Client: {word}"))
    refused(copy, store, "names a private project or name")


def test_case_c_two_pulls_before_a_push_keep_the_published_prior(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    published = (ADAPTED / "research/SKILL.md").read_bytes()
    first = edit(published, "Edit one.")
    second = edit(first, "Edit two.")
    for content in (first, second):
        (store / "research/SKILL.md").write_bytes(content)
        result = run_pull(copy, store)
        assert result.returncode == 0, result.stderr
        commit(copy, "sync")
    assert (copy / "skill-adaptations/adapted/research/SKILL.md").read_bytes() == second
    assert (copy / "skill-adaptations/prior-adapted/research/SKILL.md").read_bytes() == published
    # A machine installed from the published commit is upgraded by apply.
    other = fresh_store(root / "github-machine")
    (other / "research/SKILL.md").write_bytes(published)
    applied = subprocess.run(
        ["python3", str(copy / "scripts/skill-adaptations.py"), "apply", "--store", str(other)],
        text=True, capture_output=True, check=False,
    )
    assert applied.returncode == 0, applied.stderr
    assert (other / "research/SKILL.md").read_bytes() == second


def test_older_adapted_copy_and_deliberate_revert_are_kept_not_pulled(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    published = (ADAPTED / "research/SKILL.md").read_bytes()
    newer = edit(published, "Newer edit.")
    (store / "research/SKILL.md").write_bytes(newer)
    assert run_pull(copy, store).returncode == 0
    commit(copy, "sync")
    # A store set up from an earlier commit, or an owner who copies an earlier version back.
    (store / "research/SKILL.md").write_bytes(published)
    before = tree(copy)
    result = run_pull(copy, store)
    assert result.returncode == 0 and "kept research/SKILL.md: the live copy is an earlier adapted version" in result.stdout, result.stdout + result.stderr
    assert tree(copy) == before


def test_adapted_version_two_commits_back_is_kept_not_pulled(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    published = (ADAPTED / "research/SKILL.md").read_bytes()
    older = edit(published, "Edit one.")
    newer = edit(older, "Edit two.")
    newest = edit(newer, "Edit three.")
    for content in (older, newer, newest):
        (store / "research/SKILL.md").write_bytes(content)
        assert run_pull(copy, store).returncode == 0
        commit(copy, "sync")
    # The stale copy is neither the adapted, the upstream nor the prior copy: only git history knows it.
    assert older not in {(copy / "skill-adaptations" / part / "research/SKILL.md").read_bytes() for part in ("adapted", "upstream", "prior-adapted")}
    (store / "research/SKILL.md").write_bytes(older)
    before = tree(copy)
    result = run_pull(copy, store)
    assert result.returncode == 0 and "kept research/SKILL.md: the live copy is an earlier adapted version" in result.stdout, result.stdout + result.stderr
    assert tree(copy) == before


def test_uncommitted_adaptation_edit_stops_pull(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    (store / "research/SKILL.md").write_bytes(edit((ADAPTED / "research/SKILL.md").read_bytes(), "Live edit."))
    adapted = copy / "skill-adaptations/adapted/research/SKILL.md"
    adapted.write_bytes(edit(adapted.read_bytes(), "Uncommitted repository edit."))
    refused(copy, store, "skill-adaptations/ has uncommitted changes")
    subprocess.run([*GIT, "-C", str(copy), "checkout", "-q", "--", "skill-adaptations"], check=True)
    (copy / "skill-adaptations/prior-adapted/research/new.md").write_text("untracked\n")
    refused(copy, store, "skill-adaptations/ has uncommitted changes")


def test_apply_and_check_run_without_the_private_names_module(root: Path) -> None:
    # setup runs apply on a fresh machine; only pull may load the privacy rules (and private_config).
    store = fresh_store(root)
    probe = (
        "import runpy, sys; sys.argv = [sys.argv[1], 'apply', '--store', sys.argv[2]];"
        "\ntry:\n    runpy.run_path(sys.argv[0], run_name='__main__')\nexcept SystemExit as e:\n    code = e.code"
        "\nassert not {'privacy_scan', 'private_names', 'private_config'} & set(sys.modules), sorted(sys.modules)"
        "\nsys.exit(code)"
    )
    result = subprocess.run(["python3", "-c", probe, str(TOOL), str(store)], text=True, capture_output=True, check=False)
    assert result.returncode == 0, result.stdout + result.stderr


def test_case_d_absent_skill_stops_before_writes(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    shutil.rmtree(store / "research")
    refused(copy, store, "research is missing although the live lock has research")
    lock_path = store.parent / ".skill-lock.json"
    lock = json.loads(lock_path.read_text())
    del lock["skills"]["research"]
    lock_path.write_text(json.dumps(lock))
    refused(copy, store, "research is an adaptation but has no entry in")


def test_case_e_missing_skill_file_stops_before_writes(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    (store / "research/SKILL.md").unlink()
    refused(copy, store, "SKILL.md missing or not a regular file")


def test_other_files_in_the_skill_folder_must_stay_upstream(root: Path) -> None:
    copy = pull_root(root)
    store = live_store(root)
    yaml = store / "research/agents/openai.yaml"
    yaml.write_bytes(yaml.read_bytes() + b"# local edit\n")
    refused(copy, store, "a file other than SKILL.md was added, removed or changed")
    yaml.write_bytes((UPSTREAM / "research/agents/openai.yaml").read_bytes())
    (store / "research/notes.md").write_text("new file\n")
    refused(copy, store, "a file other than SKILL.md was added, removed or changed")
    (store / "research/notes.md").unlink()
    (store / "research/.DS_Store").write_bytes(b"\0")
    assert run_pull(copy, store).returncode == 0


def test_new_edit_needs_a_published_version(root: Path) -> None:
    copy = pull_root(root, published=False)
    store = live_store(root)
    (store / "research/SKILL.md").write_bytes(edit((ADAPTED / "research/SKILL.md").read_bytes(), "Edit."))
    env = {key: value for key, value in os.environ.items() if key != "SKILL_ADAPTATIONS_PUBLISHED_REF"}
    before = tree(copy)
    result = subprocess.run(
        ["python3", str(copy / "scripts/skill-adaptations.py"), "pull", "--store", str(store)],
        text=True, capture_output=True, check=False, env=env,
    )
    assert result.returncode == 1 and "the published version is unknown" in result.stderr, result.stdout + result.stderr
    assert tree(copy) == before


TESTS = [
    test_research_is_adapted_with_its_marker_on_a_fresh_store,
    test_live_copy_without_marker_is_a_prior_copy_that_apply_upgrades,
    test_pull_takes_a_marked_edit,
    test_case_a_newer_upstream_text_is_refused,
    test_case_a_live_lock_with_another_upstream_is_refused,
    test_case_b_privacy_scan_refuses_host_only_text,
    test_case_c_two_pulls_before_a_push_keep_the_published_prior,
    test_older_adapted_copy_and_deliberate_revert_are_kept_not_pulled,
    test_adapted_version_two_commits_back_is_kept_not_pulled,
    test_uncommitted_adaptation_edit_stops_pull,
    test_apply_and_check_run_without_the_private_names_module,
    test_case_d_absent_skill_stops_before_writes,
    test_case_e_missing_skill_file_stops_before_writes,
    test_other_files_in_the_skill_folder_must_stay_upstream,
    test_new_edit_needs_a_published_version,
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
