import { execFile, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { currentHome, findOnPath } from "./lib/env.ts";
import { parseSegments } from "./shell-guard.ts";

// Commit gate, report only (owner decisions 2026-11-24). When an agent's bash call runs
// `git commit` and HEAD moves, this runs `ts-gate` (nix-platform packages/ts-gate: Oxlint with the
// landmines recommended rules) on the commit's TypeScript files and appends the findings on the
// lines the commit adds to the tool result. It never blocks: the commit has already happened.
// The landmines part is silent when ts-gate is not on PATH
// and when the commit adds no TypeScript line. A repository whose own Oxlint config loads landmines is
// skipped with one line: the project config wins. The owner's own shell is not involved.
// Two more reports need no ts-gate binary: added JS/TS lines that skip or focus a test or silence a linter or
// a type error (none of the landmines rules flags these), and one line per verify skill whose covered files
// the commit changes (the skill's `git diff <sync> -- <files>` line, read as bin/verify-drift reads it).

const TS_FILES = ["*.ts", "*.tsx", "*.mts", "*.cts"];
/** git's empty tree: the base of a root commit. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const PROJECT_CONFIGS = [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts", "oxlint.config.js", "oxlint.config.mjs"];
/** One line of `oxlint --format=unix`: path:line:col: message [Severity/plugin(rule)]. */
const UNIX_LINE = /^(.+?):(\d+):(\d+): (.*) \[\w+\/([\w-]+)\(([\w-]+)\)\]$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const CODE_FILES = [...TS_FILES, "*.js", "*.jsx", "*.mjs", "*.cjs"];
/** Each pattern's first group is the name the report gives it. */
const SILENCERS: RegExp[] = [
	/\b(?:it|test|describe|suite|context|bench|specify)(?:\.(?:concurrent|sequential|serial|each|failing|skipIf|runIf))*(\.(?:skip|only|todo))\b/g,
	/(?<![\w$.])(x(?:it|describe|test))\s*\(/g,
	/(?:\/\/|\/\*)[^\n]*?\b((?:eslint|oxlint)-disable)/g,
	/(?:\/\/\/?|\/\*+|^\s*\*)\s*(@ts-(?:ignore|nocheck|expect-error))\b/g,
];
const SILENCER_MESSAGE = "turns off a test or a check; fix the cause instead (AGENTS.md Verification integrity 1), or give the reason it stays in the final report.";
const BRIEFS = "~/.pi/agent/templates/verification-briefs.md";

/** The directories in which the command runs `git commit`: cd targets and `git -C` are followed. */
export function commitDirs(command: string, cwd: string): string[] {
	const dirs = new Set<string>();
	let dir = cwd;
	for (const { words } of parseSegments(command)) {
		let i = 0;
		while (i < words.length && ASSIGNMENT.test(words[i].text)) i++;
		const cmd = words[i]?.text;
		if (cmd === "cd") {
			const target = words[i + 1];
			if (target && !target.dynamic) dir = resolve(dir, target.text.replace(/^~(?=\/|$)/, currentHome()));
			continue;
		}
		if (cmd === undefined || cmd.slice(cmd.lastIndexOf("/") + 1) !== "git") continue;
		let repo = dir;
		i++;
		while (i < words.length && words[i].text.startsWith("-")) {
			const a = words[i].text;
			if (a === "-C" && words[i + 1]) repo = resolve(repo, words[i + 1].text);
			i += a === "-C" || a === "-c" ? 2 : 1;
		}
		if (words[i]?.text === "commit") dirs.add(repo);
	}
	return [...dirs];
}

function gitOut(dir: string, args: string[]): string | undefined {
	const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
	return r.status === 0 ? r.stdout.trim() : undefined;
}

type Snapshot = { top: string; head: string | undefined };

function snapshot(dir: string): Snapshot | undefined {
	if (!existsSync(dir)) return undefined;
	const top = gitOut(dir, ["rev-parse", "--show-toplevel"]);
	if (top === undefined) return undefined;
	return { top, head: gitOut(top, ["rev-parse", "-q", "--verify", "HEAD"]) };
}

/** Added line numbers per file, from `git diff --unified=0` output. */
export function addedLines(diff: string): Map<string, Set<number>> {
	const added = new Map<string, Set<number>>();
	for (const [file, lines] of addedText(diff)) added.set(file, new Set(lines.keys()));
	return added;
}

/**
 * Added lines per file with their text, from `git diff --unified=0` output. A `+++ ` line names the file
 * only in a file header (between `diff --git` and the first hunk); in a hunk it is an added line.
 */
export function addedText(diff: string): Map<string, Map<number, string>> {
	const added = new Map<string, Map<number, string>>();
	let file: string | undefined;
	let header = false;
	let next = 0;
	for (const line of diff.split("\n")) {
		if (line.startsWith("diff --git ")) {
			header = true;
			file = undefined;
			continue;
		}
		if (header) {
			if (line.startsWith("+++ ")) file = line.startsWith("+++ b/") ? line.slice(6) : undefined;
			if (!line.startsWith("@@")) continue;
		}
		const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
		if (hunk) {
			header = false;
			next = Number(hunk[1]);
			if (file !== undefined && !added.has(file)) added.set(file, new Map());
			continue;
		}
		if (file !== undefined && line.startsWith("+")) added.get(file)?.set(next++, line.slice(1));
	}
	return added;
}

function run(bin: string, args: string[], cwd: string, signal?: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return new Promise((done) => {
		execFile(bin, args, { cwd, maxBuffer: Infinity, signal }, (error, stdout, stderr) => {
			const code = error === null ? 0 : typeof error.code === "number" ? error.code : null;
			done({ code, stdout: String(stdout), stderr: String(stderr) || (error?.message ?? "") });
		});
	});
}

/**
 * The reports for the commits between before and after in the repository at top, in this order: landmines
 * findings (only with a ts-gate binary), silencers, verified-code notices. before: HEAD before the command
 * (undefined in a fresh repository).
 */
export async function gateCommit(top: string, before: string | undefined, after: string, bin: string | undefined, signal?: AbortSignal): Promise<string[]> {
	let base = EMPTY_TREE;
	if (before !== undefined && spawnSync("git", ["-C", top, "merge-base", "--is-ancestor", before, after]).status === 0) base = before;
	else base = gitOut(top, ["rev-parse", "-q", "--verify", `${after}^`]) ?? EMPTY_TREE;
	const reports = [bin === undefined ? undefined : await landmines(top, base, after, bin, signal), silencers(top, base, after), ...verifiedCode(top, base, after)];
	return reports.filter((r) => r !== undefined);
}

function diffAdded(top: string, base: string, after: string, globs: string[]): string | undefined {
	return gitOut(top, ["-c", "core.quotePath=off", "diff", "--unified=0", "--no-color", "--no-ext-diff", "--diff-filter=d", base, after, "--", ...globs]);
}

/** One line per added JS/TS line that skips or focuses a test or silences a linter or a type error. */
export function silencers(top: string, base: string, after: string): string | undefined {
	const diff = diffAdded(top, base, after, CODE_FILES);
	if (diff === undefined) return `ts-gate failed: git diff ${base} ${after} in ${top}`;
	const findings: string[] = [];
	for (const [file, lines] of addedText(diff)) {
		for (const [n, text] of lines) {
			const hits: { at: number; name: string }[] = [];
			for (const re of SILENCERS) for (const m of text.matchAll(re)) hits.push({ at: m.index + m[0].indexOf(m[1]), name: m[1] });
			if (hits.length === 0) continue;
			hits.sort((a, b) => a.at - b.at);
			const names = [...new Set(hits.map((h) => h.name))].sort();
			findings.push(`${file}:${n}:${hits[0].at + 1} silencer/${names.join(",")}: ${SILENCER_MESSAGE}`);
		}
	}
	if (findings.length === 0) return undefined;
	const k = findings.length;
	return [`ts-gate: ${k} test or check silencer${k === 1 ? "" : "s"} on lines that commit ${after.slice(0, 12)} adds (report only, the commit stands):`, ...findings].join("\n");
}

/**
 * One line per verify skill (.pi/skills/*\/SKILL.md, .agents/skills/*\/SKILL.md with a "Sync commit:" line)
 * whose covered files the commit changes. The covered files are the paths on the skill's
 * "git diff <sync> -- <files>" line, as bin/verify-drift reads them; a skill it cannot read is its finding.
 */
export function verifiedCode(top: string, base: string, after: string): string[] {
	const notices: string[] = [];
	for (const dir of [".pi/skills", ".agents/skills"]) {
		let names: string[];
		try {
			names = readdirSync(join(top, dir)).sort();
		} catch {
			continue;
		}
		for (const name of names) {
			const rel = `${dir}/${name}/SKILL.md`;
			const path = join(top, rel);
			if (!existsSync(path)) continue;
			const text = readFileSync(path, "utf8");
			const sync = /Sync commit: `([0-9a-f]{7,40})`/.exec(text)?.[1];
			if (sync === undefined) continue;
			const files = new RegExp(`git diff ${sync} -- ([^\`]*)\``).exec(text)?.[1].trim().split(/\s+/).filter(Boolean) ?? [];
			if (files.length === 0) continue;
			const changed = gitOut(top, ["-c", "core.quotePath=off", "diff", "--name-only", "--no-ext-diff", base, after, "--", ...files]);
			if (!changed) continue;
			notices.push(`ts-gate: commit ${after.slice(0, 12)} changes ${changed.split("\n").join(" ")}, which ${rel} covers: read ${path} and run its check. Briefs: ${BRIEFS}.`);
		}
	}
	return notices;
}

async function landmines(top: string, base: string, after: string, bin: string, signal?: AbortSignal): Promise<string | undefined> {
	const diff = diffAdded(top, base, after, TS_FILES);
	if (diff === undefined) return `ts-gate failed: git diff ${base} ${after} in ${top}`;
	const added = addedLines(diff);
	const files = [...added].filter(([f, lines]) => lines.size > 0 && existsSync(join(top, f))).map(([f]) => f);
	if (files.length === 0) return undefined;
	for (const name of PROJECT_CONFIGS) {
		const config = join(top, name);
		if (existsSync(config) && readFileSync(config, "utf8").includes("@interfere/landmines")) {
			return `ts-gate: skipped, ${name} loads landmines (the project's own Oxlint config wins).`;
		}
	}
	const r = await run(bin, ["--format=unix", ...files], top, signal);
	if (r.code !== 0 && r.code !== 1) return `ts-gate failed (exit ${r.code}) on ${files.join(" ")} in ${top}: ${r.stderr.trim()}`;
	const findings: string[] = [];
	for (const line of r.stdout.split("\n")) {
		const m = UNIX_LINE.exec(line);
		if (m && added.get(m[1])?.has(Number(m[2]))) findings.push(`${m[1]}:${m[2]}:${m[3]} ${m[5]}/${m[6]}: ${m[4]}`);
	}
	if (findings.length === 0) return undefined;
	const n = findings.length;
	return [`ts-gate: ${n} landmines finding${n === 1 ? "" : "s"} on lines that commit ${after.slice(0, 12)} adds (report only, the commit stands):`, ...findings].join("\n");
}

/** The gate never stops a commit: a failure inside a handler leaves the call and its result unchanged, and shows as a notice. */
function notifyFailure(ctx: { ui?: { notify(message: string, type?: "info" | "warning" | "error"): void } } | undefined, handler: string, err: unknown) {
	try {
		ctx?.ui?.notify(`ts-gate failed in ${handler}: ${err instanceof Error ? err.message : String(err)}`, "error");
	} catch {
		// No UI to show it in (a stale or headless context): the result stays unchanged either way.
	}
}

export default function tsGate(pi: ExtensionAPI) {
	const pending = new Map<string, { bin: string | undefined; repos: Snapshot[] }>();
	pi.on("tool_call", (event, ctx) => {
		try {
			if (event.toolName !== "bash") return;
			const command = (event.input as { command?: unknown }).command;
			if (typeof command !== "string" || !command.includes("commit")) return;
			const bin = findOnPath("ts-gate", process.env.PATH ?? "");
			const repos = new Map<string, Snapshot>();
			for (const dir of commitDirs(command, ctx?.cwd ?? process.cwd())) {
				const s = snapshot(dir);
				if (s) repos.set(s.top, s);
			}
			if (repos.size > 0) pending.set(event.toolCallId, { bin, repos: [...repos.values()] });
		} catch (err) {
			notifyFailure(ctx, "tool_call", err);
		}
	});
	pi.on("tool_result", async (event, ctx) => {
		try {
			const p = pending.get(event.toolCallId);
			if (p === undefined) return;
			pending.delete(event.toolCallId);
			const reports: string[] = [];
			for (const { top, head } of p.repos) {
				const after = gitOut(top, ["rev-parse", "-q", "--verify", "HEAD"]);
				if (after === undefined || after === head) continue;
				reports.push(...(await gateCommit(top, head, after, p.bin, ctx?.signal)));
			}
			if (reports.length === 0) return;
			const content = [...event.content, ...reports.map((text) => ({ type: "text" as const, text }))];
			// pi drops structuredContent when a patch replaces content without it (docs/extensions.md,
			// tool_result), and a codemode script reads a nested bash call from it. Keep every field as
			// the tool wrote it; the report goes in its own field, so `output` stays the command's output.
			const structured = event.structuredContent;
			if (structured === undefined) return { content };
			if (structured === null || typeof structured !== "object" || Array.isArray(structured)) return { content, structuredContent: structured };
			return { content, structuredContent: { ...structured, ts_gate: reports.join("\n\n") } };
		} catch (err) {
			notifyFailure(ctx, "tool_result", err);
			return undefined;
		}
	});
}
