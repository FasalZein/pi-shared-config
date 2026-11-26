---
name: browser-checks
description: Rules for agent-browser checks - session lifecycle, snapshot cost, committed flow files, headed vs background, cleanup, and fixes for common failures. Use before any e2e, QA, screenshot, or browser step.
---

# Browser checks

## Engine
- `agent-browser` runs Chrome for Testing, set in ~/.agent-browser/config.json. Do not set `--engine`, `--executable-path`, or `AGENT_BROWSER_EXECUTABLE_PATH`. A headless copy of the owner's /Applications/Google Chrome.app stops the owner's Chrome from opening a window, so the guard refuses it.
- Exception: stageshow's film.mjs launches its own Chrome to film and check a stage; run it as the stageshow skill says.

## Session lifecycle
- Name your session: `agent-browser --session <task>-<id> ...`. The default session is shared with every agent.
- A session is a background daemon. It survives the end of a bash call, a codemode script, and your own run. It ends on `close`, or after 1 hour idle (headed and attached sessions never idle out).
- A cancelled or timed-out call kills only the CLI client; the daemon still finishes that command, and the next command waits for it or fails with "os error 35". Set the bash timeout above the whole command chain.
- For a fresh browser, use a new session name. A command on the same name right after `close` fails with "Invalid response: EOF" or "Could not configure browser".
- Close your own session as the last step: `agent-browser --session <name> close`. `close --all` closes other agents' sessions: leave it to the owner.
- Without `--restore`, closing discards tabs and cookies. Use `--restore` only for logins the task needs.

## Read pages cheaply (about 2.4 characters per token)
- Default: `snapshot -i --delta`. The first call returns the full interactive tree (about 1.3k tokens on a 60-row table page); later calls return only changes (about 10 tokens when nothing changed, about 140 after one click).
- `snapshot -i --delta --full` resets the baseline; take one after navigation.
- A full snapshot (no `-i`) is about 8x larger. `-u` adds every href: skip it on link-heavy pages.
- Each screenshot you read adds about 1.4k tokens and stays in context. Take one only to check looks; use `snapshot` or `get text` for content.
- Refs (`@eN`) belong to the last snapshot. Re-snapshot after navigation or a DOM change.

## Flow files
- Committed flows live in `e2e/<flow>.json`: a JSON array of string arrays, one command each. Use selectors, roles, labels, and text; refs change between runs.
  `[["open","http://localhost:4321/login"],["wait","--text","Sign in"],["find","label","Email","fill","user@example.com"],["find","role","button","click","--name","Sign in"],["wait","--url","**/today"]]`
- Run: `agent-browser --session <name> batch --bail < e2e/<flow>.json`. It exits 1 at the first failed step (a failed wait or a missing element).
- A repository that already uses Playwright gets a Playwright spec, not a flow file.
- Put a wait (`--text`, `--url`, `--fn`, or a selector) after every step that changes the page; fixed delays and networkidle make flows flaky.

## Headed vs background
- Default: headless. It opens no window and uses its own temporary profile.
- `--headed` only when the owner must watch or act (login, 2FA, CAPTCHA). It opens a window on the owner's desktop, takes focus, and never idles out: close it when done.

## Owner's logins
- Local app checks (localhost e2e) stay on headless Chrome for Testing without saved state.
- When a task needs a login the owner already has, load his saved login into headless Chrome for Testing: `agent-browser --session <task>-<id> --state "$(owner-login path <site>)" open <url>`. `<site>` is the registrable domain (`github.com`); the file holds only that site and its subdomains.
- If `owner-login path` fails (no saved file), run `owner-login save <site>`. It attaches once, and the owner approves one Chrome prompt. If the page then shows a sign-in (expired login), run `owner-login save <site>` once more, then add `--relaunch` to your next command: `--state` loads only at launch.
- Fallback, only for a site that rejects the copied cookies: attach to his running Chrome with `agent-browser --session <task>-<id> --auto-connect --pin-tab open <url>`. `--pin-tab` opens your own tab. Later commands on the session stay attached.
- Release (attach): `agent-browser --session <name> tab close`, then `agent-browser --session <name> close`. `close` ends only your session. Without `tab close`, your tab stays open in his Chrome. His Chrome, tabs, and logins stay.
- `No running Chrome instance found` (remote debugging off or Chrome closed) or `Chrome is waiting for remote-debugging approval` (prompt not approved in 20 s): stop and ask the owner to open chrome://inspect/#remote-debugging, turn remote debugging on, and approve the prompt. Then retry.
- `tab_gone`: the owner closed your tab. Run `tab new <url>`.

## Fixes
- Timeout: `wait --text|--url|--fn|<selector>`; split long chains.
- Element not found: `snapshot -i`, then a ref, or `find role button click --name "X"`; `wait --text` first.
- Covered by another element: close the dialog or banner; `scrollintoview @ref` under sticky headers; re-snapshot.
- Unknown ref: re-snapshot.
- eval errors: `eval --stdin` with a quoted heredoc; wrap the code in `(() => { ... })()`; guard nulls with `?.`.
- find syntax: `find role|text|label <value> <click|fill|check|hover|text> [--name X]`; `fill`, not `type`.
- Screenshot path: `mkdir -p` the directory first.
- Navigation refused: `curl -fsS <url>` first; start the dev server in the background before `open`.
- In codemode there is no setTimeout or process: use `agent-browser wait`.
