# Registers and official records

Read before the first search when the brief asks what an official register shows about a firm, a person, a licence or a filing status.

**Primary source:** the register entry itself, read on the day, and the regulator's published data files. Copy field values as the register shows them, the legal name included.

**Routes**
- Register pages render late: `web fetch "<entry url>" --wait 6000 --grep "<field>"`.
- Dates: take them from a read without `--wait` when it shows the field. A waited read showed dates one day early on one register (the renderer's time zone).
- Bulk data: many regulators publish a register export (CSV). Fetch it and `--grep` the firm's reference number; it can hold the permissions a rendered page hides.

**Record for each field:** the value, the tab or panel it came from, and the date and time of the read.

**Traps seen in runs**
- "No Results" was read from one panel and reported for another: the entry said no approved persons where that tab listed 17. An empty result counts only when its own panel shows it; otherwise it is a gap pass row.
- Headings of a permission list were reported as the firm's permissions. Report what the entry lists for this firm, and what stayed hidden.
- A register that could not be read was reported as "no restrictions". Unread is a gap; absence needs the panel that shows it.
