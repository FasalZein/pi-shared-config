# Ralph lane: <short title>

<!--
Parent: run `ralph-lane <bundle.md> [repo]`. Use only decided, mechanical items; an item that needs an owner decision stays out of a lane. Gates run in every iteration; the full suite and the boot check run once, at landing.
-->

## Lane
- branch: <issue>-<slug>
- retries: <n, or delete this line for the default of one per item>

## Goal
<One paragraph: the outcome of the whole lane, and the spec or epic it serves
(path or issue URL).>

## Gates
- typecheck: <typecheck command>
- tests: <affected-test command>

## Items
- [ ] #<issue> <title> | check: <observable acceptance check, for example `bun test path/to/file.test.ts` passes>
- [ ] #<issue> <title> | check: <acceptance check>

## Constraints
- Files and areas this lane must not change: <paths, or "none">.
- Owner approvals already given: <date, text, or "none">.

## Per-iteration instructions
Read ~/.pi/agent/skills/data-plane/SKILL.md in every iteration (no agent file injects it into a lane) and follow its artifact and scratch rules. No caller_ping: a blocker or needed decision goes in the STOP blocker report, then `<promise>STOP</promise>`.

1. Startup: `pwd` and `git branch --show-current` must equal the lane path and branch in "Lane facts"; otherwise write the STOP blocker report and stop.
2. Work on the first item in `.ralph/items.json` with `"passes": false`.
3. Run the item's acceptance check and every gate in "Gates".
4. After three materially different repair attempts that stay red, write the STOP blocker report and stop.
5. Commit the item on the lane branch with a message that names the item (for example `#123: <title>`). Do not push, merge, rebase or switch branches.
6. Set its `"passes"` to `true` and append one block to `.ralph/progress.md`: the item, the commit SHA, the checks you ran and their outcome.

Never start background work and wait for it across turns (`<promise>WAIT</promise>`).

## Promise rules
- `<promise>STOP</promise>`: a check still failing after three repair attempts, a needed owner decision, a missing service or permission, a failed startup check. Write the STOP blocker report first.
- Write the report to the path in "Lane facts" before COMPLETE or STOP.

## Report
After COMPLETE:
- Status: COMPLETE.
- Branch, lane path, first and last commit SHA.
- One line per item: item, commit SHA, acceptance check and outcome.
- Gates run in the last iteration and their outcome.
- Notes for the parent (findings outside the item list).

After STOP (blocker report):
- Status: STOP.
- The blocked item and the exact blocker (command, error text, missing decision).
- What you tried (each repair attempt).
- Items done (with SHA) and items left.
- The decision or action the parent needs to unblock the lane.

## Landing (parent only; the loop ignores this section)
After COMPLETE:
1. Read the lane report.
2. Send `git diff <integration branch>...<lane branch>` to `reviewer` against the lane items and the report.
3. Apply review fixes through a `worker` in the same lane worktree.
4. Run the full suite once (PR CI where the repo has it), and once the boot script that the repo's AGENTS.md names.
5. Ask the user for approval, then run `wt land <lane branch> <repo>`.

After STOP: fix the blocker (worker in the lane or an owner decision), then start a fresh `/ralph-loop` in the lane (`/ralph-resume` replays the last STOP), or, once the user approves, land the finished items, or drop the lane.
