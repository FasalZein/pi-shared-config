# Health and medicine

Read before the first search when the brief asks what the medical or nutrition evidence shows.

**Primary source:** the trial report or the systematic review itself, and the regulator's own opinion or decision. News, supplement sites and society press releases are pointers.

**Routes**
- Find reviews and trials: `web fetch "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=<terms>+AND+meta-analysis[pt]&retmode=json&retmax=20"` (ids), or `web fetch "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=<terms>&format=json&pageSize=20"`.
- Read the full text on `pmc.ncbi.nlm.nih.gov`; `--grep` the pooled estimate, the number of trials and participants, the funding and conflict-of-interest statements.
- Corrections: for each review you cite, look for a corrigendum, a re-analysis or a published comment (PubMed "Erratum in" and "Comment in" lines; `web fetch "https://api.crossref.org/works?query.bibliographic=<title>&rows=5&select=DOI,title,update-to,relation"`). In one run a correction removed the only significant pooled effect.
- Registries: `web fetch "https://clinicaltrials.gov/api/v2/studies?query.term=<terms>&pageSize=20"`, ISRCTN, the review's PROSPERO record. They show trials with no published result and whether an outcome was registered before the trial ran.

**Record one row per trial dataset** (a trial published twice is one row): population, dose and duration, outcome type, primary or subgroup or exploratory, result with its interval.

**Traps seen in runs**
- A trial's dose was taken from a review's table of trials and came out ten times too high. Take a trial's dose, size and duration from its own abstract or registry record.
- A superseded estimate was quoted as current. Quote the corrected figure and name the correction.
- A scientific opinion and a legal decision were merged (the agency assessed; the Commission refused the claim). Name each body with its own document.
- A subgroup effect was reported as a finding. Say whether the protocol named the subgroup in advance, from the registry record.
- Grade by outcome and population (healthy adults, older adults, sleep-deprived), with the review's own certainty rating quoted.
