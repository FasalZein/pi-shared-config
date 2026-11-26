import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Process tests for bin/review-lint (spec F1, W7, W19). Expected texts come
// from the spec: Appendix B7 is the rejection line; Appendix A7 is the
// Reachable field the template asks for.
const LINT = join(dirname(fileURLToPath(import.meta.url)), "../bin/review-lint");

function report(findings: string[], notes: string[] = ["- None."]) {
	return [
		"# Review",
		"",
		"## Scope",
		"bin/wt",
		"",
		"## Verdict",
		"NEEDS-CHANGES",
		"",
		"## Findings",
		...findings,
		"",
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

