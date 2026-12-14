# Data and number audit checklist

Scope: printed figures only. Wording only where a word changes what a figure means.

1. Name the exact document version and the source records under Scope.
2. List every printed figure page by page (for a PDF: `pdftotext -layout`).
3. Rebuild each figure with your own script from the source records. The implementer's scripts and numbers are claims, never evidence.
4. State each metric's definition (sample or population, annualisation, period boundaries, rounding, sign). A questionable definition is a finding with the alternative definition and its value.
5. A figure passes when your value, rounded as printed, equals the printed value.

Add a `## Figures` table, one row per printed figure:

| page | label | printed | rebuilt (full precision) | source | PASS/FAIL |
|---|---|---|---|---|---|

Give the PASS and FAIL totals. Each FAIL has a finding; the rebuild script path is under Scope.

Severity: a wrong figure, a wrong sign, or a rounding that flips a digit is P1. A questionable definition with a right figure is P2.
