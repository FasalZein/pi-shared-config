# Agent docs review checklist

The reviewer reads this file in agent-docs mode: a skill, AGENTS.md or CLAUDE.md, an agent definition, a prompt, or a spec an agent reads. Severity and verdict follow reviewer.md.

1. Read ~/.pi/agent/skills/writing-for-agents/SKILL.md. For a skill, also read SKILL-MECHANICS.md in the same folder.
2. Check every section for pointer wording, hierarchy, completion criteria, leading words, negation, duplication and no-ops.
3. Check each fact against the repo, and each removed rule against its new home.
4. Tag findings `writing-for-agents`. P1 = a lost rule, a false fact, or two conflicting instructions.
5. End the report with a Cut / Keep table: line range, action, tokens.

Done when every section of every file in scope has been checked against step 2, and every removed rule has a named new home or a finding.
