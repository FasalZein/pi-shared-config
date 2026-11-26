# Data and number audit checklist

The reviewer reads this file in data-audit mode: a document that prints figures (a fact sheet, a report, a deck, a dashboard export). The audit asks one question: is every printed figure right? Wording and design are out of scope unless a word changes what a figure means. Severity and verdict follow reviewer.md. Tag findings `data-audit`.

## Steps

1. **Freeze the inputs.** Name the exact document version (file path, commit or PDF snapshot) and the source records (database, export, raw files). Use read-only access to every database. Record each under Scope.
2. **List every printed figure.** Extract the text (for a PDF: `pdftotext -layout`) and list each number, percentage, date and count, page by page: tables, tiles, charts, footnotes and notes. The list is complete when every page has been read.
3. **Rebuild from source, on your own.** Write your own code (a short script) that computes each figure from the source records. The generator's output, the implementer's scripts and the implementer's numbers are claims to check, never evidence. Keep the script and its output with the report.
4. **Check each definition.** For each metric, state the definition you used (sample or population, annualisation factor, period boundaries, rounding, sign) and confirm the document uses the same one. A figure that is arithmetically right but rests on a questionable definition is a finding: give the alternative definition and its value.
5. **Compare at printed precision.** A figure passes when your value, rounded as printed, equals the printed value. A rounding that flips a digit fails.

## Output

Add a `## Figures` table to the report, one row per printed figure:

| page | label | printed | rebuilt (full precision) | source | PASS/FAIL |
|---|---|---|---|---|---|

Then give the totals: PASS count and FAIL count.

Severity: a wrong printed figure, a wrong sign, or a rounding that flips a digit is P1. A questionable definition with a right figure is P2.

Done when every printed figure has a row, every FAIL has a finding with the cause, and the rebuild script path is under Scope.
