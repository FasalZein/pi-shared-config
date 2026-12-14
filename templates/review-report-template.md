# Review report template

`<model>`: a short token for your model (`opus`, `gpt`, …), so parallel reviewers never overwrite each other.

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
- [P0|P1] <lens> /absolute/path:line — issue, failing sequence, impact, recommended fix. Reachable: <the command, caller path:line, argument or file content that supplies the input on this host>
- [P0|P1] <lens> artifact:<name> — issue, failing sequence, impact, recommended fix. Reachable: <the command, caller path:line, argument or file content that supplies the input on this host>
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

Severity is the reviewer agent's "Severity and verdict" section; the report holds P0, P1 and P2 only.

`<lens>` is the lens tag: `code-review:standards`, `code-review:spec`, `thermo-nuclear`, `ponytail`, `security`, `break`, `writing-for-agents`, `research`, or `data-audit`.

A ponytail subtract pass adds a `## Cut list` section after Notes: one line per cut with `/absolute/path:line`, the cut, and the lines it saves.
