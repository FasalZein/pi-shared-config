# Security review checklist

Risk trigger: the diff touches concurrency, state, money, auth, outside input, a public API or a migration.

Check each item on the changed code paths only.

- **Identity and permission:** every new route, handler, job, and query checks the caller's identity and permission on the server; queries filter by tenant or owner.
- **Input:** untrusted input is validated at the boundary (schema, type, size) before use.
- **Injection:** queries use parameters or the query builder; shell commands pass input as arguments, never interpolated into a command string; HTML output is escaped; input never reaches eval or a template compiler.
- **Paths:** a path built from input is resolved and kept under an allowed root.
- **Secrets** stay out of code, logs, client bundles and error messages.
- **Outbound calls:** a URL or host from input is checked against an allowlist; calls have timeouts; TLS verification stays on.
- **Data exposure:** responses and logs carry only the fields the caller may see; personal data stays out of logs.
- **Sessions and crypto:** standard libraries only; cookies are HttpOnly, Secure, and SameSite; state-changing requests carry CSRF protection where cookies authenticate.
- **New dependencies:** maintained, pinned in the lockfile, and needed.
- **Writers:** where the diff has more than one writer or an external caller, check for the three classes below. A race whose sequence you can name from the code, and that loses, corrupts or misreports data, is at least P1.
  - **stale-write:** a result applied after the owner, generation or revision it was read under changed. Name the sequence "A reads, B changes, A writes" and what is lost.
  - **replay:** a retry under the same idempotency key with a different payload must be refused; compare what the replay returns with what the retry sent.
  - **fail-closed:** for a check the spec calls fail-closed, list each stored or optional field it reads and what it does when that field is absent.

Severity: P0 = proven exploitable; P1 (with its Reachable field) = exploitable, or a missing check on a sensitive path; P2 = hardening.
