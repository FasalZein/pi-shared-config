# What people say online

Read before the first search when the brief asks for opinions, experience reports or practices from X, Reddit, Hacker News, forums or issue trackers.

**Primary source:** the post, comment or issue itself. An article that quotes a post is a pointer to it.

**Routes**
- X: `web search "<query>" --provider tinyfish --domain x.com` (no date filter: put the year or month in the query), then `web fetch` each status link. A profile link (`https://x.com/<handle>`) gives the account's recent posts. With bird installed: `bird --backend fxtwitter thread <url>` and `replies <url>` for the conversation.
- Reddit: `web search "<query>" --domain reddit.com`, then `web fetch` the `https://www.reddit.com/r/.../comments/...` link. `old.reddit.com` and `.json` links are blocked.
- Hacker News, with dates: `web fetch "https://hn.algolia.com/api/v1/search_by_date?query=<terms>&tags=comment&numericFilters=created_at_i><unix time>&hitsPerPage=50"` (`tags=story` for submissions); read a thread at `https://news.ycombinator.com/item?id=<id>`.
- GitHub: `web fetch "https://api.github.com/search/issues?q=repo:<owner>/<repo>+<terms>&sort=reactions&per_page=20"`, or `gh search issues`; read the issue for maintainer replies.

**Record one row per voice:** account, role (maintainer, engineer at a named company, hobbyist, commentator), the post's own date, link, first-hand or repeating someone, and what they run (production service, tool, test).

**Traps seen in runs**
- A theme's headline claimed more than its listed posts showed. Count distinct accounts per theme and say the number; several people from one company are one deployment.
- A comment was dated by its parent thread. Take the date from the comment.
- A benchmark, a measured production figure and a testimonial were pooled. Label which each is.
- A platform that could not be searched was silently left out. Name it in the gap pass with the routes tried.
