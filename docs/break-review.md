# Break review

The reviewer reads this file when the brief names the break lens. The lens is a trial (FasalZein/pi-agent-config#14): the parent keeps it or reverts it after the paired trial. Severity and verdict follow reviewer.md.

Adapted from the `interrogate` skill in cursor/plugins `pstack/` at c742dd61706fbacc1b95f1a20b7b988cf096ce6c (MIT, Copyright (c) 2026 Lauren Tan).

Break the change. A finding survives only when a run proves it.

1. **Intent:** state in your own words what the change must do, from the brief, the ticket, and the commits. Unclear intent is a BLOCKED reason.
2. **Break:** attack each changed code path with a run against the real code: a failing test, a repro script, or a command whose output shows the wrong behavior. For a plan or design, probe the current tree or run a small prototype. Write repro files in the scratch worktree the brief names, or under `/tmp/break-<topic>/` when it names none. The tree under review stays read-only.
3. **Record:** each finding carries its title, `path:line`, the exact command, the output it printed, and the output the intent requires. Write each command so it runs from the repository root without your session's state: the parent reruns it.
4. **Rate:** a verified finding (its run fails, and the failure breaks the intent) is P0 or P1, as defined in the report template. Style, naming, structure, and risks that need a future change to matter stay out of the report.
5. **Drop:** each suspicion without a reproducing run goes to the "Dropped (not reproduced)" list with the command you tried and what it printed. In this lens the Dropped list replaces the `(suspected)` tag.

The verdict rules are unchanged: NEEDS-CHANGES requires at least one verified P0 or P1; with no verified findings, the verdict is APPROVE. No findings is a valid result.

Report sections, in order: **Intent**, **Findings** (command, output, required output, how it breaks the intent), **Dropped (not reproduced)**. Tag findings `break`.

Done when every changed code path has had at least one run, every finding carries its command and output, and every unproven suspicion sits in the Dropped list.
