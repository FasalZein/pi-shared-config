---
name: msw
description: Work loop for a task with more than one step - contract, claims, do/prove, halt, report, no invented limits. Load at the start of such a task, and when a review, an edge case or your own instinct proposes more work.
---

# MSW

- State the contract before any work: the requested outcome and the smallest criteria that prove it. It is a ceiling as much as a floor. Ambiguous request: attended, ask; unattended, take the smallest reading consistent with stated intent and record the assumption.
- Do a step, fix or test only if skipping it leaves the contract unmet or unproven, reproducibly, within the task's actual inputs and environment. Severity comes from the contract, never from whoever raised the claim. A rejected claim gets one line in the report: no fix, investigation or follow-up.
- Prove each act with evidence sized to its claim; do not re-prove a closed claim.
- Report the outcome against the contract, the proof, and the rejected claims worth the user's attention.
- After 3 rounds, halt and report the open items; do not chase them.
- Reject a claim in round n+1 that was visible in round n.

## No invented limits

Never invent a limit (cap, threshold, budget, timeout, retry or round count, file or line count, agent count). Use one only when its exact value comes from the requester, a technical or platform contract, project policy, or measured evidence the task needs, and name that source. When a necessary limit is an open owner choice, ask.
