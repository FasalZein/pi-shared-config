---
name: agentsmd
description: >-
  Required final step of every coding task, even a one-line fix: before your
  final answer, read this SKILL.md and check AGENTS.md for a line this session
  showed false and a durable lesson to record. The user will not ask. Also
  read it before you create, update or prune any AGENTS.md or CLAUDE.md.
---

# agentsmd

Before you create, update or prune an AGENTS.md or CLAUDE.md, read [authoring.md](authoring.md) beside this SKILL.md.

## Wrap-up check

At the end of a coding task:

1. Check each context-file line that names a path, command, test, directory or setting you touched or ran against what you saw. Fix or delete a contradicted line; a line you can neither confirm nor refute stays.
2. List the lesson candidates: a command line that differs, word for word, from the command that worked; a new app or package; a generated file, secret or migration with special rules; a trap you worked around; a wrong turn you took twice.
3. Run each candidate, and each context-file edit of this session, through authoring.md's Project scope, Write Gate and Placement. Make the smallest edit for each candidate that passes; in a file over its budget, an addition comes with a pruning pass of that file.
4. Run the Reference check on every file you edited: `sh "$PI_SKILL_DIR/scripts/check-refs.sh" <file>...` from the repo root (without `PI_SKILL_DIR`: the `scripts/` directory beside this SKILL.md). It misses names without a slash or extension, test names, functions, flags and manifest entries: check those by eye.

## Reporting

- After an edit: one sentence per changed context file, with the change and its reason.
- For a lesson with no home inside the project: one sentence that names it as a candidate for the user.
- With no edit and no candidate: say nothing about context files, unless the user invoked this skill or asked for a context-file change; then say in one sentence why nothing changed.
