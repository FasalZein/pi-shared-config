---
name: browser-checks
description: Rules for agent-browser checks - session lifecycle, snapshot cost, committed flow files, headed vs background, cleanup, and fixes for common failures. Use before any e2e, QA, screenshot, or browser step.
---

# Browser checks

## Engine
- Local checks (localhost, test accounts) use the test browser that ~/.agent-browser/config.json selects: set no `--engine`, `--executable-path` or `AGENT_BROWSER_EXECUTABLE_PATH`.
- Never start /Applications/Google Chrome.app or /Applications/Helium.app with any tool (agent-browser, Playwright's `executablePath`, the binary itself): a second copy breaks the owner's own windows.

## Session lifecycle
- Name your session: `agent-browser --session <task>-<id> ...`. The default session is shared with every agent.
- A session is a daemon that outlives your bash call and your run. It ends on `close`; an idle orphan headless session is closed after 30 minutes.
- A timed-out call still runs in the daemon, and the next command waits for it or fails with "os error 35": set the bash timeout above the whole command chain.
- For a fresh browser, use a new session name: the same name right after `close` fails with "Invalid response: EOF".
- Close your own session as the last step: `agent-browser --session <name> close`. `close --all` closes other agents' sessions: leave it to the owner.

## Read pages cheaply
- Read pages with `snapshot -i --delta`; take `snapshot -i --delta --full` after navigation.
- Take a screenshot only to check looks; read content with `snapshot` or `get text`.

## Flow files
- Commit each e2e flow as `e2e/<flow>.json`: a JSON array of string arrays, one command each. Use selectors, roles, labels and text; refs change between runs.
- A repository that already uses Playwright gets a Playwright spec instead.
- Put a wait (`--text`, `--url`, `--fn`, or a selector) after every step that changes the page; no fixed delays or networkidle.

## Headed vs background
- `--headed` only when the owner must watch or act (login, 2FA, CAPTCHA); close it when done.

## Owner's logins
- His logged-in browsers are reached only through the browse extension. `owner-browser get` prints the project's browser id; open your own tab with `browse navigate <url> --browser <id> --group <task>`, pass `--tab <tab>` to every later browse call, and close your tabs at the end: `browse tabs --action close --group <task>`.
- `owner-browser get` exit 3, no browser saved: a root or design agent asks the owner once through ask_user which browser this project uses, then runs `owner-browser set <name>`; a helper never guesses and reports it. Exit 4 or 5: report its line (he pairs it, or opens that browser window); never start his browser.
- Sign-in, 2FA or captcha in his browser: one `browse handoff "<what to do>" <tab>`; on timeout, report and stop. Never type his passwords.
- Without the extension, no prompt: a saved login, `agent-browser --session <task>-<id> --state "$(owner-login path <site>)" open <url>`.
- `owner-login save <site>` and `--auto-connect --pin-tab` show him a prompt for about 20 s: only a root agent, after an ask_user that tells him to be ready (remote debugging on at chrome://inspect/#remote-debugging), once per site per task; after a timeout, nothing more until he answers. Helpers never run either. After a save add `--relaunch` to the next command; release an attach with `tab close`, then `close`.

## Fixes
- Screenshot path: `mkdir -p` the directory first.
