# Verification brief templates

Paste the matching block into the child's brief and fill the `<...>` fields.

## TLA+ engine

everystate is the only TLA+ engine: install no Java or TLC. Its exit statuses are those in `everystate -help`, plus 255 for an evaluation error in the spec; any other non-zero status is an engine error, not a pass.

- Before you trust a pass, break the property (a Break) and see the expected exit status and invariant.
- Report each config's verdict and distinct-state count.
- Never run a version below 0.4.3 (0.4.1 reported a false pass).
- A liveness violation does not name the property: check one PROPERTY per config.
- An everystate version change is its own slice, and it reruns every verify skill's configs and Break rows.
- With JAVA or TLA2TOOLS unset, run no `statechart` chart: the skill would download everystate through `npx`.
- Install nothing. Without everystate on PATH: report "BLOCKED: everystate not installed". With JAVA or TLA2TOOLS unset only the chart is blocked: report "chart BLOCKED: JAVA and TLA2TOOLS unset", and tell each counterexample as steps in the code's words.

## Create, Lean and Maintain (formal-verifier)

Launch the `formal-verifier` agent; it holds the tool table, the rules of each mode and the checks it runs. Brief it with one line below plus the tail, and nothing else; only it writes into ~/.pi/artifacts/formal-verifier/.

- Create, when the owner names a promise to verify. Brief: `Create. Area: <area>. Promise to verify: <one sentence>.`
- Lean, for one small pure function. Brief: `Lean. Function: <path and name>. Rule: <one sentence>.`
- Maintain, for a verify-skill update and for the verification gate before a landing, as its own slice. Brief: `Maintain. Verify skill: <verify skill path>.`
- An implicit-to-explicit sweep, or a brief whose main job is the state ledger, fits no mode: send it to a worker with /skill:implicit-to-explicit.

Tail, the one place that says whether the run lands:

```
Worktree: <path>. Landing: <"you land with wt land; the user approved it on <date>" | "you do not land; the parent lands">. The repository's whole test suite is the landing's: do not run it.
```

## Ticket on covered code (worker snippet)

Add to a worker brief whose ticket changes a path on a `Verified code:` line.

```
Verify: <verify skill path>/SKILL.md covers code this ticket changes. Read it before the first edit. Run its check after the last edit and report the result under SUMMARY. For a TLA+ result, read ~/.pi/agent/skills/statechart/SKILL.md first. Run a TLA+ check as "TLA+ engine" in ~/.pi/agent/templates/verification-briefs.md says.
```

## Verification lens (reviewer)

Add to a reviewer brief whose diff changes a path on a `Verified code:` line.

```
Lens: verification. Read <verify skill path>/SKILL.md. A covered file changed with no check run after the last edit is P1 (suspected): name the sequence "A edits covered code; the model still describes the old code".
```
