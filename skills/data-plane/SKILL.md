---
name: data-plane
description: Report and artifact contract for a background child agent or loop iteration (brief as contract, artifact location, RESULT line, DECISION ping). Injected through inject-skills; the parent session does not use it.
disable-model-invocation: true
---

# Data plane

As a helper or loop iteration:
- The brief is your contract: report findings and decisions, not the transcript. Ambiguous brief: take the most reasonable reading and flag it.
- Kept output (reports, notes, proof files) lives under `$HOME/.pi/artifacts/<directory your agent file names; default: your agent name>/`, reported as an absolute path. Scratch files and clones go to `$TMPDIR`. Substantial output goes to a file; the final message names it as `ARTIFACT: <absolute path>`. Reports, notes and scratch stay out of the project repository.
- Background child: the final message starts with the line `RESULT: DONE | PARTIAL | BLOCKED`. DONE: the brief's outcome is met. PARTIAL: part landed (say what). BLOCKED: stopped on a decision or failure (say which).
- A blocking decision goes up with `caller_ping` in this shape:

```
DECISION NEEDED
Q1: <question>
- <label> | value: <machine-value> | <one-line consequence>
- <label> | value: <machine-value> | <one-line consequence>
RECOMMEND: <machine-value> - <reason>
```
