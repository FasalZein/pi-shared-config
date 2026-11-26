# Research review checklist

The reviewer reads this file in research mode: a research report, a brief, or a deck that rests on sources. The review asks one question: does each source say what the report says it says? Severity and verdict follow reviewer.md. Tag findings `research`.

## Steps

1. **List the claims.** Write down every material claim: a fact, a number, a comparison, an absence ("no vendor offers X"), and each claim the recommendation rests on.
2. **Trace each claim to its source.** The cited source owns the claim (official docs, source code, spec, first-party data), not a secondary write-up of it. Open the source for every claim the recommendation rests on, and for a sample of the others.
3. **Check the claim against the source.** For each opened source, check:
   - **Support:** the source states the claim, not a weaker or different one.
   - **Condition kept:** a condition, date, version, region or scope in the source travels with the claim.
   - **Absence calibrated:** "no X" or "none found" states what was searched; a search with no hit does not prove absence.
   - **Tag honest:** a claim marked observed was observed; an inference is marked as an inference.
4. **Check the gaps.** The report names what it did not check. A gap that the recommendation depends on is a finding.
5. **Check the recommendation.** The evidence carries the recommendation, including its strength and conditions.

## Output

Add a `## Claims` table to the report for the claims you opened:

| claim (short) | report location | source opened | verdict: supported / partly / not supported / not found |
|---|---|---|---|

Severity: a claim the source does not support, a lost condition that changes the conclusion, or a recommendation the evidence does not carry is P1. A weak citation for a claim that does not change the recommendation is P2.

Done when every claim the recommendation rests on has a row with an opened source.
