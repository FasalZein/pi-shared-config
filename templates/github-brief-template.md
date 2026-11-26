# GitHub brief template

Read by: the parent when it writes a `github` handoff, and the `github` agent before a write, a full issue brief or planning work.

## Handoff

A launch task for `github` supplies:

- the requested result and exact known targets;
- the repository as `owner/repo`;
- authorized writes, each naming the operation, destination, and content or scope;
- one exact issue number for each existing-issue write;
- applicable project constraints, including the label vocabulary in `docs/agents/triage-labels.md` when present;
- a parent-assigned, request-scoped artifact destination when the task produces artifacts; and
- conversation, decision, and codebase-recon context, or paths to it, for planning work.

The agent checks the launch task against this list before work. A missing write input stops the write: the agent asks. A missing optional input on a read-only job is marked `unavailable`.

## Issue brief

One source-faithful brief per issue, written to the request directory exactly as given:

```markdown
# <owner/repo>#<number> - <title>

- Repository: <owner/repo>
- State: <state>
- Labels: <labels or confirmed none>
- Assignee: <assignee or confirmed none>
- Milestone: <milestone or confirmed none>

## Goal

<source-faithful goal>

## Acceptance

<source acceptance criteria, or not specified>

## Constraints & decisions

<confirmed constraints and decisions, or confirmed none>

## Links

<issue URL and source-confirmed related issues and links, or confirmed none>

## Source completeness

- Issue record: <complete, unavailable, or incomplete>
- Comments: <complete through final page, unavailable, or incomplete>
- Relations: <complete, unavailable, or incomplete>
```
