# Plan review — the gap classes

Reference for the reviewer agent's plan/PRD branch. Read it before reviewing a plan,
a PRD, a Ralph plan, or a step that has not been built yet.

This is the gate between phases: fast, judgment-first, no diff required, no artifact
format required. A short written verdict is enough. A gap found here is worth more than
the same gap found after the loop has built on top of it.

Hunt for each class explicitly:

- **Missing slices/steps** — work the goal needs that the plan never lists.
- **Ordering/dependency gaps** — a step that depends on a later one, or a slice that cannot run standalone.
- **Unstated assumptions** — things the plan treats as given that are not established.
- **Missing acceptance criteria** — slices with no verifiable "done".
- **Untested seams** — integration points or behaviours with no test or verification planned.
- **Scope drift** — steps beyond the stated goal, or requested goals with no covering step.
- **Cuts** — what the plan can drop: steps, options, guards, tests or constants that the stated need does not require.
- **Biggest risk** — the one thing most likely to derail the build, named plainly.

## The completed-work lenses

For reference. reviewer.md decides which lenses run for a slice or a batch, and in which order.

1. **code-review** — two axes: **Standards** (does the diff follow this repo's documented
   coding standards plus the Fowler smell baseline the skill carries?) and **Spec** (does it
   faithfully implement the originating issue or PRD?). The skill runs each axis in a sub-agent;
   the reviewer cannot spawn, so it runs only the axis the level or the brief selects (Spec for a slice,
   Standards for a batch) itself, as a labelled section.
2. **thermo-nuclear-code-quality-review** — strict maintainability, correctness, abstraction
   quality, giant files, spaghetti conditions.
3. **ponytail-review** — over-engineering and simplification: what to delete, reinvented
   stdlib, speculative abstractions, dead flexibility. Runs only on request, as a subtract pass.
