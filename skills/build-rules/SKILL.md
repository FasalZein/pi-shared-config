---
name: build-rules
description: Rules for a session that changes software behaviour - evidence, test policy, completion and verification.
disable-model-invocation: true
---

# Build rules

These rules apply when you change software behaviour, its tests or its verification.

## Evidence

- Before you plan, read every direct use of the code you change.
- Put the fix at the boundary that the evidence supports.
- For several material steps, write a short plan that names the check for each step.

## Tests

New test work goes into three kinds:

- End-to-end: a user-visible change (UI, route, page, public API) is tested in the running app. Start it and drive the changed flow; browser-checks holds the recipe.
- Property: pure logic gets property tests with Hegel (hegel.dev) in TypeScript, Python and Rust, through the official library at an exact version pinned in the repository. Read ~/.pi/agent/skills/hegel/SKILL.md before the first property test. Its "Before you finish" step 2 takes a property list from a separate agent. A brief with a `Property list: <path>` line already holds that list: a `reviewer` wrote it from the code and the contract before this run. Write each listed property as a Hegel test and run it, or give the reason you dropped it. Without that line, an agent that cannot launch a child writes `hegel review owed: <test files>` under OPEN, and the parent runs that review.
- Differential: run the changed code and a reference (the code on main, a second implementation, an oracle) on the same inputs and compare the results.

Rules:

- Write an example-based unit or integration test only where none of the three kinds reaches the behaviour, and name the reason in your report.
- Bug fix: write one failing-first check, in one of the three kinds where one can express it. Watch it fail for the reason of the bug, then pass after the fix, and keep it in the suite. With no feasible local reproduction, use the strongest available check and report the blocker and the remaining risk.
- Test at the smallest boundary that can catch the failure.
- Add no `.skip` or `.only`.
- Remove a test only as AGENTS.md "Verification integrity" 3 allows, and give the reason in your report and in the commit message.
- Formal verification applies only to code under a verify skill.

## Completion

- Done means the changed behaviour meets the acceptance criteria and its targeted checks pass: the typecheck and the tests of the changed files and their dependents.
- The boot check runs once per batch, at landing, with the full suite: in an app repository, the boot script that its AGENTS.md names (build, start, load one page or health endpoint, stop). With no boot script, report `no boot script`.
- A fix for one instance of a bug class covers every instance of that class in the changed code.
- Implement the behaviour: a stub is not an implementation.
- Long checks: run a long check in the foreground with the bash `timeout` sized to the command. Run parallel checks in one command that fails when any check fails: `a & p=$!; b & q=$!; wait $p; r=$?; wait $q && [ $r -eq 0 ]`.
- When you commit, commit to the current branch: never create, switch, force-push or rebase a branch, and leave unrelated changes out of the commit. When committing looks unsafe (detached HEAD, a shared or protected branch, unrelated staged work), stop and report.
- Repeat an unchanged run only for a specific diagnosis.
- After three materially different repair attempts that stay red, stop and report the failing evidence, your diagnosis and the incomplete work.
- Give each verification command in the report with the commit hash it ran on.
- Self-run verification is not independent review: say so when someone asked for independent review or when the difference affects confidence.
