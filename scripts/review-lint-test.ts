import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Process tests for bin/review-lint (spec F1, W7, W19). Expected texts come
// from the spec: Appendix B7 is the rejection line; Appendix A7 is the
// Reachable field the template asks for.
const LINT = join(dirname(fileURLToPath(import.meta.url)), "../bin/review-lint");

// The verdict follows the findings (reviewer.md: NEEDS-CHANGES needs an open P0 or P1), so the
// Reachable cases test only the Reachable rule; opts sets another verdict, scope or extra sections.
function report(findings: string[], notes: string[] = ["- None."], opts: { verdict?: string; scope?: string[]; extra?: string[] } = {}) {
	const verdict = opts.verdict ?? (findings.some((f) => /^[-*]\s+(\*\*)?\[P[01]\]/.test(f)) ? "NEEDS-CHANGES" : "APPROVE");
	return [
		"# Review",
		"",
		"## Scope",
		...(opts.scope ?? ["bin/wt"]),
		"",
		"## Verdict",
		verdict,
		"",
		"## Findings",
		...findings,
		"",
		...(opts.extra ?? []),
		"## Notes",
		...notes,
		"",
		"## Recommended Path",
		"1. Fix it. Reachable: not a finding, so this line is not checked.",
		"",
	].join("\n");
}

function lint(content: string) {
	const dir = mkdtempSync(join(tmpdir(), "review-lint-test-"));
	const file = join(dir, "review.md");
	writeFileSync(file, content);
	const r = spawnSync(LINT, [file], { encoding: "utf8" });
	rmSync(dir, { recursive: true, force: true });
	return { file, status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ?? ""}` };
}

// Appendix B7, with {report} and {first 60 characters} filled in.
function b7(file: string, finding: string) {
	const first60 = Array.from(finding).slice(0, 60).join("");
	return `${file}: P0/P1 '${first60}' has no Reachable field. Add the command, caller path:line or config that produces the input on this host, or move it to Notes as P2 (reach not shown). Method: ~/.pi/agent/skills/blast-radius/SKILL.md`;
}

const MISSING = "[P1] code-review:spec /repo/bin/wt:186 — cleanup deletes a dangling symlink, failing sequence: a link resolves in main only";
const COMPLETE_P1 = "[P1] security /repo/bin/wt:90 — rm -rf follows a link. Reachable: wt new runs it from /repo/bin/wt:201";
const COMPLETE_P0 = "[P0] security artifact:clone-log — token in log. Reachable: wt new writes the log on every clone";

test("a P1 without a Reachable field exits non-zero and prints that finding with the B7 text", () => {
	const r = lint(report([`- ${COMPLETE_P1}`, `- ${MISSING}`]));
	assert.notEqual(r.status, 0, r.out);
	assert.ok(r.out.includes(b7(r.file, MISSING)), r.out);
	assert.ok(!r.out.includes("rm -rf follows"), `a complete finding is not reported: ${r.out}`);
});

test("each P0/P1 finding without a Reachable field gets its own line", () => {
	const p0 = "[P0] security /repo/bin/x:1 — data loss on retry";
	const r = lint(report([`- ${p0}`, `- ${MISSING}`]));
	assert.notEqual(r.status, 0, r.out);
	assert.ok(r.out.includes(b7(r.file, p0)), r.out);
	assert.ok(r.out.includes(b7(r.file, MISSING)), r.out);
});

test("an empty Reachable field or the template placeholder counts as missing", () => {
	const empty = "[P1] spec /repo/a:1 — wrong exit code. Reachable:";
	const placeholder = "[P1] spec /repo/b:2 — wrong exit code. Reachable: <command, caller path:line, or config that produces the input on this host>";
	const r = lint(report([`- ${empty}`, `- ${placeholder}`]));
	assert.notEqual(r.status, 0, r.out);
	assert.ok(r.out.includes(b7(r.file, empty)), r.out);
	assert.ok(r.out.includes(b7(r.file, placeholder)), r.out);
});

test("a complete report exits 0", () => {
	const r = lint(report([`- ${COMPLETE_P0}`, `- ${COMPLETE_P1}`]));
	assert.equal(r.status, 0, r.out);
	assert.ok(!r.out.includes("has no Reachable field"), r.out);
});

test("a Reachable field on an indented continuation line of the finding counts", () => {
	const r = lint(report([`- ${MISSING}`, "  - Reachable on this host: wt new calls it at /repo/bin/wt:201"]));
	assert.equal(r.status, 0, r.out);
});

test("a report with only P2 notes exits 0", () => {
	const r = lint(report(["- No P0 or P1 findings."], ["- [P2] code-review:spec /repo/bin/wt:163 — quoted names are dropped"]));
	assert.equal(r.status, 0, r.out);
});

test("a file without a Findings section exits non-zero", () => {
	const r = lint("# Notes\n\nnothing here\n");
	assert.notEqual(r.status, 0, r.out);
	assert.match(r.out, /Findings/);
});

// Review of f910b35 (pac29-review.md): false passes and false rejects.
test("a quoted `Reachable:` mention in the finding text is not a field", () => {
	const f = "[P1] spec /repo/a:1 accepts an empty `Reachable:` field. Reject it.";
	const r = lint(report([`- ${f}`]));
	assert.equal(r.status, 1, r.out);
	assert.ok(r.out.includes(b7(r.file, f)), r.out);
});

test("an empty bold Reachable field counts as missing", () => {
	const f = "[P1] spec /repo/a:1 wrong result. **Reachable:**";
	const r = lint(report([`- ${f}`]));
	assert.equal(r.status, 1, r.out);
	assert.ok(r.out.includes(b7(r.file, f)), r.out);
});

test("a bold field with a value and a field whose value is inline code count", () => {
	const r = lint(report(["- [P1] spec /repo/a:1 wrong result. **Reachable:** wt new calls it", "- [P1] spec /repo/b:2 wrong result. Reachable: `wt new x`"]));
	assert.equal(r.status, 0, r.out);
});

test("a bold severity marker is still checked", () => {
	const marker = "**[P1]** spec /repo/a:1 wrong result";
	const whole = "**[P1] spec /repo/b:2 wrong result**";
	const r = lint(report([`- ${marker}`, `- ${whole}`]));
	assert.equal(r.status, 1, r.out);
	assert.ok(r.out.includes(b7(r.file, marker)), r.out);
	assert.ok(r.out.includes(b7(r.file, whole)), r.out);
});

test("a fenced P1 example under Findings is not a finding", () => {
	const r = lint(report([`- ${COMPLETE_P1}`, "", "```markdown", "- [P1] example without the field", "```", "~~~", "- [P0] another example", "~~~"]));
	assert.equal(r.status, 0, r.out);
});

test("a Findings heading inside a code fence does not count as the section", () => {
	const r = lint(["# Review", "", "```markdown", "## Findings", "- No P0 or P1 findings.", "```", ""].join("\n"));
	assert.equal(r.status, 2, r.out);
	assert.match(r.out, /Findings/);
});


// Verdict consistency (agents/reviewer.md:41): NEEDS-CHANGES requires at least one open P0 or P1;
// with only P2 findings the verdict is APPROVE.
test("NEEDS-CHANGES without a P0/P1 finding exits 1", () => {
	const r = lint(report(["- No P0 or P1 findings."], ["- [P2] spec /repo/a:1 — naming"], { verdict: "NEEDS-CHANGES" }));
	assert.equal(r.status, 1, r.out);
	assert.ok(r.out.includes(`${r.file}: verdict NEEDS-CHANGES, but Findings has no P0 or P1 finding`), r.out);
});

test("APPROVE with a P0/P1 finding exits 1", () => {
	const r = lint(report([`- ${COMPLETE_P1}`], undefined, { verdict: "**APPROVE**" }));
	assert.equal(r.status, 1, r.out);
	assert.ok(r.out.includes(`${r.file}: verdict APPROVE, but Findings has 1 P0/P1 finding(s)`), r.out);
});

test("a fenced P1 example does not count for the verdict", () => {
	const r = lint(report(["- No P0 or P1 findings.", "```", "- [P1] example", "```"], undefined, { verdict: "APPROVE" }));
	assert.equal(r.status, 0, r.out);
});

// Lens shapes, keyed on the lens doc named under ## Scope (reviewer.md: every lens is listed there).
const lens = (doc: string) => ["bin/wt", `Lens: ~/.pi/agent/docs/${doc}`];

test("agent-docs lens: a report without the Cut / Keep table exits 1, with it exits 0", () => {
	const bad = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("agent-docs-review.md") }));
	assert.equal(bad.status, 1, bad.out);
	assert.match(bad.out, /Scope names agent-docs-review\.md, but no table header has the columns line range, action, tokens/);
	const good = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("agent-docs-review.md"), extra: ["## Cut / Keep", "| Line range | Action | Tokens |", "|---|---|---|", "| 1-4 | keep | 40 |", ""] }));
	assert.equal(good.status, 0, good.out);
});

const BREAK_OK = "[P1] break /repo/bin/wt:9 — exits 0 on a bad name. Command: `bin/wt new ../x`. Output: exit 0. Required: exit 2. Reachable: wt new from any shell";
test("break lens: missing Intent and Dropped sections, and a break finding without its run, exit 1", () => {
	const noRun = "[P1] break /repo/bin/wt:9 — exits 0 on a bad name. Reachable: wt new from any shell";
	const r = lint(report([`- ${noRun}`], undefined, { scope: lens("break-review.md") }));
	assert.equal(r.status, 1, r.out);
	assert.match(r.out, /no ## Intent section/);
	assert.match(r.out, /no ## Dropped \(not reproduced\) section/);
	assert.ok(r.out.includes(`break finding '${noRun}' lacks its \`command\`, Output: or Required: field`), r.out);
});

test("break lens: a complete report exits 0", () => {
	const r = lint(report([`- ${BREAK_OK}`], undefined, { scope: lens("break-review.md"), extra: ["## Intent", "wt new rejects bad names.", "", "## Dropped (not reproduced)", "- None.", ""] }));
	assert.equal(r.status, 0, r.out);
});

const FIG_HEAD = ["## Figures", "| page | label | printed | rebuilt (full precision) | source | PASS/FAIL |", "|---|---|---|---|---|---|"];
const FAIL_FINDING = "- [P1] data-audit artifact:deck — net return printed 5.2%, rebuilt 5.14%. Reachable: page 2 of the deck";
test("data-audit lens: wrong header, wrong totals and a FAIL without a finding exit 1", () => {
	const header = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("data-audit-review.md"), extra: ["## Figures", "| page | label | value |", "|---|---|---|", ""] }));
	assert.equal(header.status, 1, header.out);
	assert.match(header.out, /## Figures header is "page\|label\|value"/);
	const rows = [...FIG_HEAD, "| 1 | AUM | 120 | 120.4 | db | PASS |", "| 2 | net return | 5.2% | 5.14% | db | FAIL |", "", "PASS 2, FAIL 0", ""];
	const r = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("data-audit-review.md"), extra: rows }));
	assert.equal(r.status, 1, r.out);
	assert.match(r.out, /Figures totals say PASS 2, FAIL 0, but the rows hold PASS 1, FAIL 1/);
	assert.match(r.out, /FAIL figure "net return" has no finding under ## Findings/);
});

test("data-audit lens: a complete report exits 0", () => {
	const rows = [...FIG_HEAD, "| 1 | AUM | 120 | 120.4 | db | PASS |", "| 2 | net return | 5.2% | 5.14% | db | FAIL |", "", "Totals: PASS 1, FAIL 1", ""];
	const r = lint(report([FAIL_FINDING], undefined, { scope: lens("data-audit-review.md"), extra: rows }));
	assert.equal(r.status, 0, r.out);
});

const CLAIM_HEAD = ["## Claims", "| claim (short) | report location | source opened | verdict: supported / partly / not supported / not found |", "|---|---|---|---|"];
test("research lens: a missing Claims table, a bad verdict and an empty source cell exit 1", () => {
	const none = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("research-review.md") }));
	assert.equal(none.status, 1, none.out);
	assert.match(none.out, /no ## Claims section/);
	const r = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("research-review.md"), extra: [...CLAIM_HEAD, "| X is free | §2 | https://x.dev/pricing | maybe |", "| Y has an API | §3 |  | supported |", ""] }));
	assert.equal(r.status, 1, r.out);
	assert.match(r.out, /claim row verdict "maybe" is not one of supported, partly, not supported, not found/);
	assert.match(r.out, /claim row has an empty source opened cell: \| Y has an API/);
});

test("research lens: a complete report exits 0", () => {
	const r = lint(report(["- No P0 or P1 findings."], undefined, { scope: lens("research-review.md"), extra: [...CLAIM_HEAD, "| X is free | §2 | https://x.dev/pricing | not supported |", ""] }));
	assert.equal(r.status, 0, r.out);
});

// Review of 1a7b963 (P2): a review of the lens docs lists them as reviewed files; only the Lens item picks a lens shape.
test("lens docs listed under Scope as reviewed files, not as the lens, ask for no lens sections", () => {
	const files = ["docs/break-review.md", "docs/data-audit-review.md", "docs/research-review.md", "/Users/x/.pi/agent/docs/agent-docs-review.md"].map((f) => "- Reviewed: " + f);
	const r = lint(report(["- No P0 or P1 findings."], undefined, { scope: [...files, "- Lenses: code-review (~/.pi/agent/skills/code-review/SKILL.md)"] }));
	assert.equal(r.status, 0, r.out);
	// The same doc on the Lenses line still picks its shape.
	const lensed = lint(report(["- No P0 or P1 findings."], undefined, { scope: [...files, "- Lenses: break (~/.pi/agent/docs/break-review.md)"] }));
	assert.equal(lensed.status, 1, lensed.out);
	assert.match(lensed.out, /Scope names break-review\.md, but the report has no ## Intent section/);
	assert.doesNotMatch(lensed.out, /data-audit-review|research-review|agent-docs-review/);
});


// Severity note (report only): a P2 note under ## Notes worded the way reviewer.md "Severity and
// verdict" rates P1 gets one note line; exit code and other lines stay. Owner brief 2026-12-08.
function noteLine(file: string, note: string, said: string[]) {
	// The lint cuts the note's absolute path to file:line before it takes the first 60 characters.
	const first60 = Array.from(note.replace(/([\s`(<"'[])\/[^\]\s`()<>"']*\//, "$1")).slice(0, 60).join("");
	return `${file}: note: P2 '${first60}' says "${said.join('", "')}". A wrong result on an accepted input is P1 (reviewer.md "Severity and verdict"). Rate it again, or add "Severity kept: <reason>" to the note.`;
}
const OK_LINE = "no P0/P1 finding lacks a Reachable field; verdict and report shape match";
const TYPO_NOTE = "[P2] code-review:spec /repo/scripts/sync.ts:299 — a mistyped `--chek` silently runs write mode. Fix: reject unknown arguments.";

test("a P2 note with P1 wording gets a note line before the OK line and still exits 0", () => {
	const r = lint(report(["- No P0 or P1 findings."], [`- ${TYPO_NOTE}`]));
	assert.equal(r.status, 0, r.out);
	const lines = r.out.trimEnd().split("\n");
	assert.deepEqual(lines, [noteLine(r.file, TYPO_NOTE, ["silently", "runs write"]), `${r.file}: ${OK_LINE}`]);
});

test("a P2 note with a Severity kept field gets no note line; an empty one does", () => {
	const r = lint(report(["- No P0 or P1 findings."], [`- ${TYPO_NOTE} Severity kept: the write equals a normal import.`]));
	assert.equal(r.status, 0, r.out);
	assert.doesNotMatch(r.out, /note:/);
	const empty = `${TYPO_NOTE} **Severity kept:**`;
	const e = lint(report(["- No P0 or P1 findings."], [`- ${empty}`]));
	assert.ok(e.out.includes(noteLine(e.file, empty, ["silently", "runs write"])), e.out);
});

test("a P2 note without a listed phrase gets no note line", () => {
	const r = lint(report(["- No P0 or P1 findings."], ["- [P2] thermo-nuclear /repo/a.ts:3 — duplicated lookup; maintainability only."]));
	assert.equal(r.status, 0, r.out);
	assert.doesNotMatch(r.out, /note:/);
});

test("a phrase only inside inline code or a code fence gets no note line", () => {
	const r = lint(report(["- No P0 or P1 findings."], ["- [P2] spec /repo/a.ts:3 — the flag `--silently` is undocumented.", "  ```", "  it silently runs and leaves the stage folder behind", "  ```"]));
	assert.equal(r.status, 0, r.out);
	assert.doesNotMatch(r.out, /note:/);
});

test("the same phrase in a P1 finding under Findings gets no note line", () => {
	const r = lint(report([`- [P1] spec /repo/scripts/sync.ts:299 — a mistyped flag silently runs write mode. Reachable: bun scripts/sync.ts --chek`]));
	assert.equal(r.status, 0, r.out);
	assert.doesNotMatch(r.out, /note:/);
});

test("a phrase on a continuation line of the note counts, matched case-insensitively", () => {
	const first = "**[P2]** security /repo/scripts/sync.ts:285 — no try/finally around the stage writes.";
	const r = lint(report(["- No P0 or P1 findings."], [`- ${first}`, "  A failed write Leaves the `.sync-stage-x` folder Behind."]));
	assert.equal(r.status, 0, r.out);
	assert.ok(r.out.includes(noteLine(r.file, `${first}`, ["Leaves the folder Behind"])), r.out);
});

test("a negated phrase gets no note line", () => {
	const r = lint(report(["- No P0 or P1 findings."], ["- [P2] spec /repo/a.ts:3 — no wrong output; a leak, not data loss; not a false pass."]));
	assert.equal(r.status, 0, r.out);
	assert.doesNotMatch(r.out, /note:/);
});

// Review severity-lint-20261208: an article or a far negation must not hide a hit.
test("an article or a negation further away does not hide a phrase", () => {
	const cases: Array<[string, string]> = [
		["The data loss happens on a retry.", "data loss"],
		["These overwrites reach the shipped folder.", "overwrites"],
		["It not only silently writes but also reports success.", "silently"],
		["A run with no backup overwrites the file.", "overwrites"],
	];
	for (const [sentence, said] of cases) {
		const note = `[P2] spec /repo/a.ts:3 — ${sentence}`;
		const r = lint(report(["- No P0 or P1 findings."], [`- ${note}`]));
		assert.equal(r.status, 0, r.out);
		assert.ok(r.out.includes(noteLine(r.file, note, [said])), `${sentence}\n${r.out}`);
	}
});

test("a tab or a unit separator in the first line of a note stays in the quoted text", () => {
	for (const sep of ["\t", "\x1f"]) {
		const note = `[P2] spec /repo/a.ts:3 —${sep}a typo silently writes.`;
		const r = lint(report(["- No P0 or P1 findings."], [`- ${note}`]));
		assert.equal(r.status, 0, r.out);
		assert.deepEqual(r.out.trimEnd().split("\n"), [noteLine(r.file, note, ["silently"]), `${r.file}: ${OK_LINE}`], JSON.stringify(r.out));
	}
});

test("an absolute path in backticks, brackets or quotes is cut to file:line too", () => {
	for (const [a, z] of [["`", "`"], ["(", ")"], ["'", "'"], ['"', '"'], ["[", "]"], ["<", ">"]]) {
		const note = `[P2] spec ${a}/repo/scripts/sync.ts:299${z} — a typo silently writes.`;
		const r = lint(report(["- No P0 or P1 findings."], [`- ${note}`]));
		assert.equal(r.status, 0, r.out);
		assert.ok(r.out.includes(noteLine(r.file, note, ["silently"])), r.out);
		assert.doesNotMatch(r.out.split("\n")[0], /\/repo\/scripts/);
	}
});

test("a failing report keeps its exit code and its lines and gains the note line", () => {
	const r = lint(report([`- ${MISSING}`], [`- ${TYPO_NOTE}`]));
	assert.equal(r.status, 1, r.out);
	assert.ok(r.out.includes(b7(r.file, MISSING)), r.out);
	assert.ok(r.out.includes(noteLine(r.file, TYPO_NOTE, ["silently", "runs write"])), r.out);
});

// Metamorphic property: inserting a listed phrase into one P2 note changes neither the exit code nor
// any line other than the added note lines. Hegel is not a dependency of this repository; a seeded
// generator stands in (as in tests/oxlint-scope.test.ts).
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}
// One sentence per P1_WORDING entry of bin/review-lint.
const PHRASES = [
	"It silently runs write mode.",
	"That is a false pass.",
	"The stage folder is left behind.",
	"A failed write leaves the stage folder behind.",
	"The stage folder is left in the root.",
	"A failed write leaves a folder in the repository root.",
	"The stage folder stays in the repository root.",
	"It overwrites skills/.",
	"It rewrites skills/.",
	"It regenerates skills/.",
	"A typo runs a full write.",
	"It writes instead of checking.",
	"It writes and exits 0.",
	"It prints wrong output.",
	"It causes data loss.",
	"It corrupts the index.",
];
type Gen = { findings: string[]; notes: string[]; noteAt: number[]; opts: { verdict?: string; scope?: string[]; extra?: string[] } };
function genReport(seed: number): Gen {
	const r = rng(seed);
	const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
	const findings: string[] = [];
	for (let i = 0, n = Math.floor(r() * 4); i < n; i++) {
		const sev = pick(["[P0]", "[P1]", "**[P1]**"]);
		const tag = pick(["spec", "security", "break"]);
		const reach = pick(["", " Reachable: wt new calls it", " Reachable:", " Command: `wt new x`. Output: exit 0. Required: exit 2. Reachable: any shell"]);
		findings.push(`- ${sev} ${tag} /repo/f${i}.ts:${i + 1} — wrong exit code.${reach}`);
		if (r() < 0.3) findings.push("  - Reachable on this host: wt new at /repo/bin/wt:201");
	}
	if (findings.length === 0) findings.push("- No P0 or P1 findings.");
	const notes: string[] = [];
	const noteAt: number[] = [];
	for (let i = 0, n = 1 + Math.floor(r() * 4); i < n; i++) {
		noteAt.push(notes.length);
		notes.push(`- ${pick(["[P2]", "**[P2]**"])} ${pick(["spec", "thermo-nuclear"])} /repo/n${i}.ts:${i + 7} — ${pick(["duplicated lookup.", "a cut of 3 lines.", "the name `x` is unclear."])}`);
		if (r() < 0.4) notes.push("  Maintainability only.");
	}
	if (r() < 0.3) notes.push("- A note without a severity.");
	const verdict = pick([undefined, "APPROVE", "NEEDS-CHANGES", "**APPROVE**"]);
	const doc = pick([undefined, "break-review.md", "agent-docs-review.md", "data-audit-review.md", "research-review.md"]);
	const scope = doc ? ["bin/wt", `- Lenses: ~/.pi/agent/docs/${doc}`] : undefined;
	const extra = r() < 0.5 ? [] : pick([["## Intent", "x", "", "## Dropped (not reproduced)", "- None.", ""], ["## Cut / Keep", "| Line range | Action | Tokens |", "|---|---|---|", "| 1-4 | keep | 40 |", ""]]);
	return { findings, notes, noteAt, opts: { verdict, scope, extra } };
}

test("inserting a listed phrase into a P2 note adds only note lines (seeded metamorphic property)", () => {
	for (let seed = 1; seed <= 60; seed++) {
		const g = genReport(seed);
		const r = rng(seed * 7919);
		const at = g.noteAt[Math.floor(r() * g.noteAt.length)];
		const notes2 = [...g.notes];
		const onCont = notes2[at + 1]?.startsWith("  ") && r() < 0.5;
		const phrase = PHRASES[Math.floor(r() * PHRASES.length)];
		if (onCont) notes2[at + 1] += ` ${phrase}`;
		else notes2[at] += ` ${phrase}`;
		const a = lint(report(g.findings, g.notes, g.opts));
		const b = lint(report(g.findings, notes2, g.opts));
		const norm = (x: { file: string; out: string }) => x.out.split(x.file).join("<R>");
		const ctx = `seed ${seed}, phrase ${phrase}\n${norm(a)}\n---\n${norm(b)}`;
		assert.notEqual(a.status, 2, ctx);
		assert.equal(b.status, a.status, ctx);
		assert.equal(norm(b).split("\n").filter((l) => !l.startsWith("<R>: note:")).join("\n"), norm(a), ctx);
		assert.doesNotMatch(norm(a), /note:/, ctx);
		assert.equal(norm(b).split("\n").filter((l) => l.startsWith("<R>: note:")).length, 1, ctx);
	}
});

test("PHRASES holds one sentence per P1_WORDING entry, and each sentence is flagged", () => {
	const script = readFileSync(LINT, "utf8");
	const table = script.slice(script.indexOf("P1_WORDING=(") + 12, script.indexOf("\n)\n", script.indexOf("P1_WORDING=(")));
	const entries = table.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("'"));
	assert.equal(entries.length, PHRASES.length, "the table and PHRASES differ in length");
	for (const phrase of PHRASES) {
		const r = lint(report(["- No P0 or P1 findings."], [`- [P2] spec /repo/a.ts:3 — the lookup is duplicated. ${phrase}`]));
		assert.equal(r.status, 0, r.out);
		assert.equal(r.out.split("\n").filter((l) => l.includes(": note: ")).length, 1, `${phrase}\n${r.out}`);
	}
});
