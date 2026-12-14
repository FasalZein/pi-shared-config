# Law and policy texts

Read before the first search when the brief asks what a law, regulation or official guidance requires.

**Primary source:** the text in the jurisdiction's official publication (for the EU: EUR-Lex and the Official Journal), and the issuing body's own pages. A law firm's or a tracker site's summary is a pointer, also for the wording of an article.

**Routes**
- EU text: `web fetch "https://eur-lex.europa.eu/eli/reg/<year>/<number>/oj/eng"` (or `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:<celex number>`), then `--grep "<words of the paragraph>"`. The page is long: read articles from the saved file. The `.../TXT/HTML/?uri=...` form of the same act loses nested points such as (b)(i) and (ii) on the way: use the forms above.
- Start from the consolidated version in force today, then confirm each change against the amending act in the Official Journal.

**Record one row per instrument** (act, amending act, delegated act, guideline, code): its document number, and the dates it was proposed, adopted, published, entered into force and applies from. A draft and its adopted version are two rows.

**Traps seen in runs**
- A power an amending act had repealed was described as still available. Quote the current wording and name the act that changed it.
- A draft annex was cited as the final guideline. Give the document number and date of the adopted text.
- An obligation lost its conditions and exceptions. Quote the paragraph with them.
- "No delegated act, no ruling found" from a web search. Name the register you searched (the Commission's register, CURIA, the official journal's search) and what it returned.
