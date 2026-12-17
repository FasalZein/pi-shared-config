---
name: research
description: Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.
---

<!-- Local adaptation from pi-shared-config/skill-adaptations. Upstream: mattpocock/skills, skills/engineering/research. Change: a numbered brief (focused or multi-angle, numbered deliverables, the primary-source rule, the report path) and the web check step. -->

Spin up a **background agent** to do the research, so you keep working while it reads. Start it with a fresh context window.

Its brief states:

1. The question, and whether it is **focused** (one angle) or **multi-angle** (name the angles).
2. The **deliverables** as a numbered list: each claim to establish, each table, each verdict. The agent writes one checklist line per item and works until each is answered from a source or recorded as a gap, so an item you leave out is not researched.
3. To investigate against **primary sources** (the party's own document, record, code or statement: a filing, a register entry, the paper, the legal text, the vendor's pricing page, the post itself), not a secondary write-up of them, and to follow every claim back to the source that owns it.
4. To write the findings to a single Markdown file, citing each claim's source.
5. The path of that file: where the repo already keeps such notes, matching the existing convention. If there is none, pick somewhere sensible and say where.

When the report arrives, run `~/.pi/agent/skills/web/scripts/web check <report>` and read its gap table before you use it. `open=0` means every item of the brief is answered or has a gap row with two routes, and `quotes=n/n` means each finding's quote was found in the saved page. Run it the same day: it reads the pages the agent saved. A gap that matters to your task is a follow-up brief.
