# Agent harness

The owner's pi setup: agent files, extensions, skills, rules, and the tools that let one parent session steer many child sessions across repositories.

## Sessions

**Parent session**:
The session that has the `subagent` tool. It holds goals, decisions and artifact paths, and launches children.
_Avoid_: main session, orchestrator session, control-plane session

**Child**:
A session that a parent session launches from an agent file.
_Avoid_: subagent run, helper session

**Child result**:
The message a finished child delivers to its parent session. Its report starts with a RESULT line.
_Avoid_: child output, subagent response

**Child ledger**:
The per-parent-session record of every launched child, its state and its recorded next step.
_Avoid_: open-children list, children file

**Update record**:
The file that `wt land` writes when it lands a branch whose name starts with an issue number. It says that a comment on that issue, and usually its close, is owed. The `github` child clears it when the issue is updated or kept open; the record stays while the close waits for promotion.
_Avoid_: close ticket, landing note

## Owner input

**Owner steps**:
Actions that only the owner can take, such as a sudo switch or a device login, handed over as exact commands.
_Avoid_: manual steps, user steps, TODO for owner

**Owner rules**:
Standing instructions the owner gave once that hold for every later brief in a project.
_Avoid_: preferences, chat rules

**Repo fact**:
A fact about a repository that an agent needs and cannot find by looking, such as a gotcha no config states.
_Avoid_: tribal knowledge, note

## Review and landing

**Reachable finding**:
A P0 or P1 review finding whose triggering input this host or its users can produce, shown by a command, a caller or a config.
_Avoid_: valid finding, real finding

**Risk trigger**:
A property of a slice that selects a slice review: the slice touches concurrency, state, money, auth, input from outside the repository, a public API, or a migration.
_Avoid_: risk area, risky change

**Trivial path**:
The landing route for a change under 20 added or changed lines with no risk trigger: gates and a diff read, no reviewer run.
_Avoid_: tiny-change exception

**Fast path**:
The landing route for one slice under about 150 lines with no risk trigger: one scoped review and the local gates.

**Landing stash mode**:
A per-repository landing mode in which landing sets aside the main checkout's uncommitted changes and restores them after the merge.
_Avoid_: stash cycle, stash dance

## Prompt and cost

**Always-loaded tokens**:
Prompt text present in every request of one session type: rule files, the agent body, tool declarations, the roster and the skill catalog.
_Avoid_: static prompt, system prompt size

**Full cache rewrite**:
One turn that writes more than 100k tokens of prompt cache while it reads less than 20k.
_Avoid_: cache miss (broader), cache bust

**Runtime fix**:
A fix that lives in a tool, script, extension, structured file or automated check.
_Avoid_: hard fix

**Prose fix**:
A fix that lives in instruction text an agent reads.
_Avoid_: soft fix, prompt fix

## Skills

**Hidden skill**:
A skill whose description never reaches a model catalog on its own, because it sets `disable-model-invocation: true`.
_Avoid_: command-only skill, disabled skill

**Skill route**:
The way a skill reaches an agent: injection at launch, a catalog entry, a pointer line, or a runtime message that names it.
_Avoid_: skill wiring

## Stages

**Stage**:
One step of the workflow from a fuzzy idea to a landed batch, with one owning agent and one lead skill.
_Avoid_: phase (a phase boundary is a moment to clear or compact), step

**Lead skill**:
The one skill whose procedure a stage follows. Every other skill of the stage adds a rule when its condition is true.
_Avoid_: primary skill, main skill

**Ticket condition**:
A property of a ticket, testable from its text, that makes a named skill apply to its build and to its review.
_Avoid_: trigger (a risk trigger selects a slice review), tag
