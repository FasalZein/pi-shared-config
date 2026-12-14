# Code, libraries and tools

Read before the first search when the brief asks how a library, API, runtime or tool behaves, which one to choose, or why code has its shape.

**Primary source:** the source code at a named tag or commit, the project's own docs and changelog, the registry entry. For "does it work on this stack", the primary source is a run on this machine: a doc or a test in the project's repository that says so is a pointer.

**Routes**
- Source: `web fetch https://raw.githubusercontent.com/<owner>/<repo>/<tag>/<path>`, or a shallow clone into a temporary folder that you remove when the report exists.
- Current API and version changes: the project docs for the version in question; with Context7 installed, its library docs. An ambiguous library match goes to the gap pass with the candidates.
- Versions and licences: the registry (`npm view <pkg> version license`) and the repository's licence file; when they disagree, report both.
- Why code is the way it is: `git log`, `git blame`, the linked pull requests and issues.
- Does it work: write the smallest script that would fail if it did not, run it, and keep the script and its log in one evidence folder beside the report. Quote the log by its path.
- A command you rely on (`npm view`, `gh api`, a version check): save its output to a file in that evidence folder and quote the file.

**Record for every claim about behaviour:** the version, tag or commit it holds for, and whether you read it in the source, ran it, or took it from docs.

**Traps seen in runs**
- A test log showed that the steps ran and stopped before the outcome the claim was about. The log's last lines hold that outcome (the final state after the restart), and the report quotes them.
- A computed prediction was presented as what the user will see. Say "computed from the source" or "observed in a run".
- The brief reported an observation that the source did not explain, and the report explained it away. Report the conflict and name the test that would settle it.
- A table cell about a second tool was filled from memory after its docs page came back empty. Fetch it by another route or leave it to the gap pass.
