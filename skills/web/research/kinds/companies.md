# Companies, filings and markets

Read before the first search when the brief asks about a company's offering, results, ownership, valuation or share price.

**Primary source:** the filing with the regulator or the exchange (SEC EDGAR, the stock exchange's announcements), the issuer's own release, the exchange's listing notice. News, broker notes and data aggregators are pointers, also for a figure that "everyone reports".

**Routes**
- SEC: `web search "<company> 424B4" --domain sec.gov` and fetch the document under `sec.gov/Archives/edgar/data/...`. The final prospectus (424B4) outranks the amendments before it; an 8-K reports what happened after.
- A filing is long: fetch it once, then `web fetch <url> --grep "<words>"` for each figure. A dollar amount can be searched as written (`--grep 'between $70'`).
- Exchange filings outside the US: the exchange's own corporate announcements for the issuer; an aggregator's copy is a pointer to it.

**Record with every figure:** the period or date it covers, the document, and its base (basic or fully diluted shares, statutory or adjusted profit, standalone or consolidated).

**Traps seen in runs**
- A customer count was put in a revenue tier ten times too high. Quote the sentence that holds the number and its threshold.
- A lock-up or voting rule lost its conditions ("certain holders", "the earlier of"). Quote the clause.
- A valuation was presented as a fact. Share count times price is `own:` with both inputs quoted; a press figure is a report.
- A market price or ratio had no date. Give the date and the source of the quote.
