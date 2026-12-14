# News and current events

Read before the first search when the brief asks what happened, when, and who said what.

**Primary source:** the first-party account: the company's post-mortem and status page, the agency's notice, the speaker's own post. Press is a pointer to these and a source only for what the press itself observed.

**Routes**
- Status pages built on Statuspage: `web fetch https://<status-host>/api/v2/incidents.json` (the latest 50 incidents with every update and timestamp) and `https://<status-host>/history`.
- A third party said to be affected: its own status page or statement for that date. A statement about another date does not confirm this event.
- Press behind a paywall: search for the same wire story on another outlet; syndicated copies are one source.

**Before you screen, write the rule that picks the event** when the brief's words allow more than one ("most recent", "major", "global"): state it and list the candidates it excludes.

**Record the clocks apart:** first impact, detection or declaration, first public notice, start of the fix, recovery, closing of the status entry. They differ by design.

**Traps seen in runs**
- A status-page post time and the post-mortem's impact time were reported as a contradiction. They are two of the clocks above.
- A stated duration did not match its own start and end times. Compute it, mark it `own:`, and give both.
- "Earlier similar events" included later ones. Sort candidates by date before you label them.
- A percentage lost its base ("28% of HTTP traffic served" became "28% of sites"). Quote the base with the number.
