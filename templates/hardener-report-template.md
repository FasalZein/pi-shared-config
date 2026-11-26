# Hardener report template

Write the report to `$HOME/.pi/artifacts/hardener/<topic>-<date>.md`.

- `<topic>`: short task label (e.g. `pied-piper-codec-mutation-check`, `hooli-billing-survivor-hunt`)
- `<date>`: `YYYYMMDD-HHMMSS`

Use this exact format:

```markdown
# Hardening Report

## Scope
[base ref, mutation tool and command, exclusions; risky files with trigger and rank; skipped changed files; budget and minutes used]

## Verdict
SCORED | BLOCKED

## Mutation Score
[killed (including timeouts) / (mutants − equivalent) over the run files, as a % with the raw counts; when the denominator is 0 (no mutants generated, or every mutant equivalent), write "n/a" with the raw counts; unrun risky files named]

## Mutation Census
| File | Trigger | Mutants | Killed | Timeout | Equivalent | Surviving | Score |
[one row per risky file in rank order, unrun files marked unrun, plus a totals row]

## Surviving Mutants
- file:line operator — [behavior distinction the suite misses | "None"]

## Tests Added / Strengthened
- /absolute/path — [behavior distinction it now pins]

## Equivalent Mutants
- file:line operator — [why no input, output, state change, or side effect distinguishes it | "None"]

## Dead Code Revealed
- file:line — [the mutant that exposed it and the evidence — reported, not removed | "None"]

## Issue Drafts
### [title: the wrong behavior, in one line]
- Repro: [commands or steps that show it from this commit]
- Evidence: [file:line, the mutant, test output — reported, not fixed]
[one block per suspected bug, plus the setup-ticket draft when no tool exists and no ticket was found | "None"]

## Validation
- [command] — PASS | FAIL — [key evidence]

## Watchouts
- [risks or follow-ups | "None"]
```

## Verdicts

- SCORED: the census and score are measured for the run files, every risky file's hash is at baseline, and the relevant suite is green. A low score, an "n/a" score, surviving mutants, no risky files, or unrun files at the deadline are still SCORED.
- BLOCKED: red baseline, no runnable suite, or no mutation tool ("BLOCKED: no tool" with the setup ticket).

An honest BLOCKED is a valid outcome.
