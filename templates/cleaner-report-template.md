# Cleaner report template

Write the report to `$HOME/.pi/artifacts/cleaner/<topic>-<date>.md`.

- `<topic>`: short task label (e.g. `pied-piper-compression-module-cleanup`, `hooli-invoice-service-crap-pass`)
- `<date>`: `YYYYMMDD-HHMMSS`

Use this exact format:

```markdown
# Cleanup Report

## Scope
[base ref or files, suite used, exclusions; functions measured: N; offenders: N; reported but unchanged by the batch: N]

## Measurement
[the CRAP script or pipeline commands, exactly as run]

## Verdict
CLEAN | RELAXED | INCOMPLETE | BLOCKED

## CRAP Scores
| Function | File:Line | Complexity | Coverage | CRAP before | CRAP after |
[every work-set function, worst-first]

## Changes
- /absolute/path — [refactor or cleanup performed]

## Relaxations
- [function held above 6, at most 8, on a task-named file, with the reason | "None"]

## Leftovers
- [function, file:line, CRAP after, what it would need (tests, a split, a design change) | "None"]

## Issue Drafts
### [title: the wrong behavior, in one line]
- Repro: [commands or steps that show it from this commit]
- Evidence: [file:line, test output, or measurement — reported, not fixed]
[one block per suspected bug | "None"]

## Validation
- [command] — PASS | FAIL — [key evidence]

## Watchouts
- [risks or follow-ups | "None"]
```

## Verdicts

- CLEAN: no work-set function is above 6.
- RELAXED: every work-set function still above 6 is on a task-named file, at most 8, and recorded with its reason.
- INCOMPLETE: the suite is green, and every work-set function still above the gate is listed under Leftovers.
- BLOCKED: red baseline, no runnable suite, no per-function measurement, or no scope.

An honest INCOMPLETE or BLOCKED is a valid outcome.
