# GitHub brief template

## Handoff

A launch task for `github` gives:

- the requested result and exact known targets;
- the repository as `owner/repo`;
- each authorized write, with its operation, destination, and content or scope;
- one exact issue number for each existing-issue write;
- project constraints, including the label vocabulary in `docs/agents/triage-labels.md` when present;
- an artifact destination when the task produces artifacts; and
- conversation, decision and codebase-recon context, or paths to it, for planning work.

## Issue brief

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
