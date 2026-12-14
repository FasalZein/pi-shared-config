# Break review

Adapted from the `interrogate` skill in cursor/plugins `pstack/` at c742dd61706fbacc1b95f1a20b7b988cf096ce6c (MIT, Copyright (c) 2026 Lauren Tan).

A finding counts only when a run proves it.

1. **Intent:** state what the change must do, from the brief, the ticket and the commits. Unclear intent is a BLOCKED reason.
2. **Break:** attack each changed code path with a run against the real code: a failing test, a repro script, or a command. Write repro files in the scratch worktree the brief names, or under `/tmp/break-<topic>/`.
3. **Record:** each finding carries its title, `path:line`, the exact command, the output it printed, and the output the intent requires. Each command runs from the repository root with no session state.
4. **Drop:** each unproven suspicion goes to the Dropped list with the command you tried and what it printed.

Report sections: `## Intent`, `## Findings`, `## Dropped (not reproduced)`.

## Licence of the adapted work

MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
