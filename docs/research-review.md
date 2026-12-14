# Research review checklist

Question: does each source say what the report says it says?

1. List every material claim, absences ("no vendor offers X") included, and mark the claims the recommendation rests on.
2. Trace each claim to the source that owns it (official docs, source code, spec, first-party data), not a write-up of it. Open the source for every claim the recommendation rests on, and for a sample of the others.
3. For each opened source check:
   - **Support:** the source states the claim, not a weaker or different one.
   - **Condition kept:** a condition, date, version, region or scope in the source travels with the claim.
   - **Absence calibrated:** "none found" states what was searched.
   - **Tag honest:** observed was observed; an inference is marked as one.
4. An unchecked gap that the recommendation depends on is a finding; so is a recommendation stronger than its evidence.

Add a `## Claims` table for the claims you opened; every row names its opened source:

| claim (short) | report location | source opened | verdict: supported / partly / not supported / not found |
|---|---|---|---|

Severity: a claim the source does not support, a lost condition that changes the conclusion, or a recommendation the evidence does not carry is P1. A weak citation that changes nothing is P2.
