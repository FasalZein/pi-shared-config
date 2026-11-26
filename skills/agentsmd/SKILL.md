---
name: agentsmd
description: >-
  Required final step of every coding task, even a one-line fix: before your
  final answer, read this SKILL.md and check AGENTS.md for a line this session
  showed false and a durable lesson to record. The user will not ask. Also
  read it before you create, update or prune any AGENTS.md or CLAUDE.md.
---

# agentsmd

Keep the `AGENTS.md` files of a project true and lean for the agents that read them. Per directory, Pi reads `CLAUDE.md` when no `AGENTS.md` exists; the same rules apply to it.

Authoring: before you create, update or prune an AGENTS.md or CLAUDE.md, read [authoring.md](authoring.md) beside this SKILL.md. It holds Project scope, the Write Gate, Placement, Condition, File shape, "Audit and update" and the Pi runtime facts.

## Wrap-up check

At the end of a coding task:

1. Falsify before you add: for each line of a loaded or injected context file that names a path, command, test, directory, or setting you touched or ran, confirm it against what you saw. A contradicted line is a candidate for correction or deletion; a line you can neither confirm nor refute stays. One false line rarely travels alone: run the Reference check on that file.
2. List the lesson candidates: a command line that differs, word for word, from the command that worked; a new app or package; a generated file, secret, or migration with special rules; a trap you worked around; a wrong turn you took twice.
3. When a candidate exists or you edited a context file this session, read authoring.md. Run each candidate and each such edit through its Project scope, Write Gate and Placement.
4. For each candidate that passes, make the smallest edit that "Audit and update" in authoring.md describes. In a file over its budget, an addition comes with a pruning pass of that file; when nothing in it can go, add anyway and say so in the report.
5. Run the Reference check on every file you edited.
6. Report as Reporting describes.

The check is complete when every candidate is recorded or rejected and every edited file has no unresolved Reference check hit.

## Reference check

From the repo root, `sh "$PI_SKILL_DIR/scripts/check-refs.sh" <file>...` (without `PI_SKILL_DIR`: the `scripts/` directory beside this SKILL.md) prints every backticked span with a slash or an extension that exists neither from the root nor from the file's directory; placeholders, globs, URLs, and commands whose first word exists are skipped. Dismiss package names and runtime-created files; a path hit is a stale line to fix or delete. Check by eye what the scan cannot see: names without a slash or extension, test names, functions, flags, manifest entries.

## Reporting

The final answer covers context files only when there is something to tell:

- After an edit: one sentence per changed file, with the change and its reason.
- For a lesson with no home inside the project: one sentence that names it as a candidate for the user.
- With no edit and no candidate: say nothing about context files. The exception is a session where the user invoked this skill (a `<skill name="agentsmd">` block in a user message) or asked for a context-file change. Then say in one sentence why nothing changed.
