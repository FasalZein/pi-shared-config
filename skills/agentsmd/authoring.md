# agentsmd: authoring

## Project scope

- The project is the git repository that contains the session start directory (`git rev-parse --show-toplevel`). Edit only `AGENTS.md` or `CLAUDE.md` files at or below its root; outside the project, edit a context file only when the user's current request names it.
- A request to remember a fact names no file: ask the user which file to use. Your own recommendation is not the user's answer. No answer, no edit.

## Write Gate

Default to no edit. A line passes only when it is:

1. **Durable:** true beyond this task. Not a plan, a path nothing creates yet, or a number that drifts with hardware or time.
2. **Repo-specific:** not in a listing, a manifest, `--help` or the file's own header comment, and not generic knowledge.
3. **Behavior-changing:** it alters which files, commands, tools or patterns the agent chooses.
4. **Right-homed:** when a linter, test or CI rule can enforce it, that is its home; the line names that check.
5. **Single-sourced:** stated nowhere else the agent reads; a fact that lives elsewhere gets a pointer or nothing.
6. **Checkable:** it names a path, command, test or identifier a future agent can verify.

- Record a command only for a fact its manifest (`package.json` scripts, `Makefile`, `justfile`, `pyproject.toml`, `Cargo.toml`, …) does not show: which one to run before handoff, a required wrapper, environment variable or service, a slow or dangerous run. State that fact, not a restatement of the name.
- Correct a stale command line to the working command; never delete one for brevity.
- Never record a secret-bearing command (token, connection string, production endpoint): record the safe wrapper.
- Package-only commands go in that package's nested file.
- Prefer replacing, moving or deleting stale guidance over appending.

## Placement

A rule lives in the lowest context file that is in context before its trigger file (the file an agent edits or runs when the rule applies) is edited. Nested files never load at startup; this setup injects them on the first read below them, so a rule needed before any read in that subtree stays in root, under a condition. No `AGENTS.md` for one file or one task.

| Candidate guidance | Home |
| --- | --- |
| Always-relevant repo facts, and commands with a fact their manifest does not show | root `AGENTS.md` |
| Rules whose trigger files all sit below one directory | nested `AGENTS.md` at the lowest directory whose descendants all need it |
| Long architecture explanation | docs, with a short pointer in `AGENTS.md` if needed |
| Reusable multi-step agent workflow | skill |
| Mechanical invariant | script, test, linter, typecheck, CI, or Pi extension |
| One-off task state | nowhere |
| Machine, tool, or personal fact that is true outside this project | no file: name it as a candidate for the user |
| Generic advice | nowhere |

## Condition and shape

- Foundational content (identity, project map, commands that pass the Write Gate) sits bare at the top. Each conditional rule is a bullet with a narrow trigger: `- When touching packages/db/migrations: never edit a committed migration. Add a new one.`
- Point at a file instead of embedding code; keep short do/do-not pairs that prevent a known mistake.
- The body never restates its own path. Do not point from root to a nested AGENTS.md: injection delivers it.

```md
# AGENTS.md

[one-line project identity]

## Project map

[top-level directories, each with the placement or boundary fact a listing does not show]

## Commands

| Command | What it does |
| --- | --- |
| `...` | ... |

- When [narrow trigger]: [rule]
```

## Audit and update

- Edit the first-match file per directory: `AGENTS.override.md` shadows `AGENTS.md`, and `CLAUDE.md` loads only when no `AGENTS.md` exists.
- Fix a parent/nested contradiction in the narrower or staler project file; report a contradiction with a file outside the project.
- Before you change a sentence, grep the tests for the file's path: keep a sentence a test pins, or report the pin.
- Budgets in words (`wc -w`): root near 500, nested under 300; over 1,000 is a prune signal.
- Run this full audit when a file is over budget, has only grown, or held a line that proved false this session.
- For a full rewrite, use `/writing-for-agents`.

## Writing style

- One rule per bullet; exact commands and paths; no steps only a person performs; the user appears only as decision-maker.
- Keep user-authored voice when unsure; delete performed personality.
- Precedence decides which loaded instruction wins, not which file to edit.
- Make small evidence-backed fixes; ask before policy changes or several new nested files; otherwise name a candidate.
