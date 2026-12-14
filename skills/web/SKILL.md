---
name: web
description: Search the web and read pages through one command that picks the provider (Exa, TinyFish, Firecrawl, plain HTTP, browser, bird). Use for any web search or page fetch during research.
---

# web

Use `scripts/web` for every search and page read. It falls back across providers by itself, caches pages for 60 minutes and never prints more than you ask for.

- Search: `scripts/web search "xstate v5 setup" -n 5 --since 2026-01-01 --until 2026-06-30`
- Fetch (several URLs run in parallel): `scripts/web fetch https://stately.ai/docs/setup --grep "createMachine"`
- Slow or script-heavy page (a regulator register): `scripts/web fetch "https://register.fca.org.uk/s/firm?id=<record-id>" --wait 6000` (only Firecrawl and the browser can wait; the header shows `wait=6000`)
- What is configured: `scripts/web providers`
- X: a status link or a profile link (`https://x.com/<handle>`, recent posts) is read through bird without a login. A search with zero results from one provider tries the next (`tried=exa:0`).
- Before you call a report done: `scripts/web check report.md` (counts unticked `## Brief check` lines, gap pass rows with no second route, Gaps lines that say "not read"; "could not be read" records a failed route and is not counted; fenced code is ignored); each listed line is open work; done at `open=0`.
- Each finding under `## Key Findings` names its source and copies words from it: `[424B4](<url>) quote: "words as the page has them"` (or `own:` with the inputs for your own arithmetic); `web check` confirms the quote is in the saved copy of that source as whole words (`quotes=found/total`); quote at least two words, a path with spaces as `[t](<path>)`.

Read the header line before the text:

`# web fetch status=ok url=https://example.com/a via=tinyfish tried=plain:403 chars=12000/48211 truncated=yes title="..." file=/tmp/web-cache/<sha1>.md`

- `status`: ok, blocked, missing (the page does not exist) or failed. Exit 1 when any URL is not ok. `url` is the URL as you gave it.
- `via` answered; `tried` lists the earlier routes and why each gave up. `via=cache(x)` is a page read in the last hour.
- `chars=shown/total`: when `truncated=yes`, read the rest in `file` or use `--grep` (`matches=0` means the page exists and has no match; a phrase split by a line break is still found, under a line that says so; a pattern with no regex match, such as `between $70`, is retried as plain text, under a line that says so).
- `status=blocked`: every route was tried; record the source as blocked with the tried list.
- Search ends with `# web search provider=exa results=5/5 tried=-`; `WARN` lines show a provider fallback.
