---
name: build-rules
description: Rules for a session that changes software behaviour - evidence, test policy, completion and verification.
disable-model-invocation: true
---

# Build rules

## Tests

New test work goes into three kinds:

- End-to-end: a user-visible change (UI, route, page, public API) is tested in the running app. Start it and drive the changed flow; browser-checks holds the recipe.
- Property: pure logic gets property tests with Hegel (hegel.dev) in TypeScript, Python and Rust, through the official library at an exact version pinned in the repository. Read ~/.pi/agent/skills/hegel/SKILL.md before the first property test. A brief with a `Property list: <path>` line holds the property list a `reviewer` wrote: write each listed property as a Hegel test and run it, or give the reason you dropped it. Without that line, an agent that cannot launch a child writes `hegel review owed: <test files>` under OPEN.
- Differential: run the changed code and a reference (the code on main, a second implementation, an oracle) on the same inputs and compare the results.

Rules:

- Write an example-based unit or integration test only where none of the three kinds reaches the behaviour, and name the reason in your report.
- Bug fix: write one failing-first check, in one of the three kinds where one can express it; watch it fail for the reason of the bug, then pass after the fix, and keep it in the suite.
- Add no `.skip` or `.only`.

## Completion

- Done means the changed behaviour meets the acceptance criteria and its targeted checks pass: the typecheck and the tests of the changed files and their dependents.
- The boot check runs once per batch, at landing, with the full suite: in an app repository, the boot script that its AGENTS.md names. With no boot script, report `no boot script`.
- A fix for one instance of a bug class covers every instance of that class in the changed code.
- Commit to the current branch: never create, switch or rebase a branch, and leave unrelated changes out of the commit. When committing looks unsafe (detached HEAD, a shared or protected branch), stop and report.
- After three materially different repair attempts that stay red, stop and report the failing evidence and your diagnosis.
- Give each verification command in the report with the commit hash it ran on.
