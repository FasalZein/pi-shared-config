# Review report template

Write the review to `$HOME/.pi/artifacts/reviewer/<topic>-<model>-<date>.md`.

- `<topic>` — short task label (e.g. `pied-piper-decentralized-internet-pr-review`, `hooli-nucleus-platform-api-code-review`)
- `<model>` — short token for the model you are running as (`opus`, `glm`, `gpt`, `deepseek`), so parallel reviewers never overwrite each other
- `<date>` — `YYYYMMDD-HHMMSS`

Use this exact format:

```markdown
# Review

## Scope
[what you reviewed — the exact file list or commit range, plus anything in scope you deliberately did not open, with the reason]

## Verdict
APPROVE | NEEDS-CHANGES | BLOCKED

## Bottom Line
[2-3 sentences max]

## Findings
- [P0|P1] <lens> /absolute/path:line — issue, failing sequence, impact, recommended fix. Reachable: <command, caller path:line, or config that produces the input on this host>
- [P0|P1] <lens> artifact:<name> — issue, failing sequence, impact, recommended fix. Reachable: <command, caller path:line, or config that produces the input on this host>
- If there is no P0 or P1, write: `- No P0 or P1 findings.`

## Notes
- [P2] <lens> /absolute/path:line — issue, impact, recommended fix
- If there is no P2, write: `- None.`

## Recommended Path
1. [single primary path]
2. [next concrete step]
3. [only if needed]

## Fix Effort
None | Quick | Short | Medium | Large

## Why
- [optional, max 4 bullets]

## Watch Out For
- [optional, max 3 bullets]

## Uncertainty
- [only if relevant]
```

Severity (the one definition every lens uses; reviewer.md sets the verdict from it):

- **P0** — proven security issue, data loss, or likely production breakage.
- **P1** — a real bug or operational footgun worth fixing now. It cites the line and the failing sequence: the input or steps that lead to the wrong result. Its Reachable field shows that this host or its users can produce that input; without it the finding is P2 with (reach not shown).
- **P2** — a meaningful near-term maintainability or correctness concern. It goes under Notes and does not set NEEDS-CHANGES.
- Anything below P2 stays out of the report.

`<lens>` is the lens tag: `code-review:standards`, `code-review:spec`, `thermo-nuclear`, `ponytail`, `security`, `writing-for-agents`, `research`, or `data-audit`.

A ponytail subtract pass adds a `## Cut list` section after Notes: one line per cut with `/absolute/path:line`, the cut, and the lines it saves.

When several reviewers run in parallel, make findings machine-comparable so the parent can union them: one finding per line, severity first, then `path:line`, then the issue. Tag confidence in-line — `(confirmed)` if you verified it against the file or a command, `(suspected)` if it depends on runtime behaviour you could not check.
