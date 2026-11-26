# Verification brief templates

Paste the matching block into the child's brief and fill the `<...>` fields. The skills ship from FasalZein/pi-pstack; the brief names their absolute paths, so the child reads them without skill expansion. A **verify skill** is the project-local skill named on the `Verified code:` line of the repository's `AGENTS.md`.

## TLA+ engine

tla-ts is the only TLA+ engine; no Java runs. It is a TLA+ model checker for Node, a port of TLC that takes TLC's options and prints TLC's output format. Nix installs it (nix-platform `packages/tla-ts.nix` pins the exact version), so a check downloads nothing. Run `tla-ts <Spec>.tla`: it reads `<Spec>.cfg` beside the spec and exits 12 on an invariant violation. The version stays pinned in that one place, because a model checker that passes wrongly is the dangerous failure; a version change is its own slice.

tla-ts is new and no TLC runs beside it. Report the distinct-state count of each config, and prove for a new spec that its check can fail.

A `statechart` chart also runs tla-ts: the skill spawns `$JAVA` with `$TLA2TOOLS`, and Nix sets JAVA to `tla-ts-174` (tla-ts in TLC 1.7.4 mode) and TLA2TOOLS to a jar path that is never read. When `tla-ts` is not on PATH, or JAVA or TLA2TOOLS is unset, install nothing: report "BLOCKED: tla-ts not installed" (for a chart: "chart BLOCKED: JAVA and TLA2TOOLS unset"), and tell each counterexample as steps in the code's words, from the tla-ts trace when one ran.

Each worker block carries one engine line that points here.

## Create (worker)

Use after the owner sends an R1 or R1b prompt and names the promise.

| Question type | Default tool |
|---|---|
| Order of events or races, any language | TLA+ through the Nix-installed tla-ts |
| TypeScript, Python and Rust functions, parsers and round trips | Hegel (`@hegeldev/hegel`, `hegeltest` on PyPI and crates.io); pin the exact version (generated inputs, not a proof) |
| Rust panics, overflow and unsafe code | Kani |
| Shell | a TLA+ model of the protocol plus a reproduction on the real code |

Other tools need the owner's request.

```
Task: read ~/.pi/agent/skills/create-formal-verification-skill/SKILL.md and ~/.pi/agent/skills/statechart/SKILL.md. Follow the first for <area>.
Promise to verify: <one sentence>. The owner chose it; ask nothing.
TLA+ engine: run each TLA+ check with `tla-ts <Spec>.tla` (installed by Nix). Before the first run, read "TLA+ engine" in ~/.pi/agent/templates/verification-briefs.md: it covers a new spec, charts, and what to report when tla-ts is missing.
Break the property with an uncommitted edit, revert it with the edit tool, and confirm `git diff --stat` lists only verification files before you commit.
Handoff: add one line to the repository's AGENTS.md, in this form, with the paths the generated skill covers and its path: "Verified code: <covered paths>. Before you change it, read <verify skill path>/SKILL.md and run its check."
Commit to the current branch.
```

## Maintain (worker, own slice)

Use for an R2 prompt, and for the verification gate before a landing.

```
Task: read ~/.pi/agent/skills/maintain-formal-verification-skill/SKILL.md and ~/.pi/agent/skills/statechart/SKILL.md. Follow the first for the verify skill at <verify skill path>.
TLA+ engine: run each TLA+ check with `tla-ts <Spec>.tla` (installed by Nix). Before the first run, read "TLA+ engine" in ~/.pi/agent/templates/verification-briefs.md: it covers a new spec, charts, and what to report when tla-ts is missing.
Revert each break you make to prove a check, and confirm `git diff --stat` lists only verification files before you commit.
Commit the verification updates alone; product code stays unchanged. When the covered paths change, update the "Verified code:" line in AGENTS.md in the same commit. Report each check as in sync, updated, bug, or blocked.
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
