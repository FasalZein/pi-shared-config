import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { currentHome, findOnPath } from "./lib/env.ts";
import { parseSegments } from "./env-wrap/shell-segments.ts";

// Commit gate, report only (owner decisions 2026-11-24). When an agent's bash call runs
// `git commit` and HEAD moves, this runs `ts-gate` (nix-platform packages/ts-gate: Oxlint with the
// landmines recommended rules) on the commit's TypeScript files and appends the findings on the
// lines the commit adds to the tool result. It never blocks: the commit has already happened.
// Silent when ts-gate is not on PATH and when the
// commit adds no TypeScript line. A repository whose own Oxlint config loads landmines is
// skipped with one line: the project config wins. The owner's own shell is not involved.

const TS_FILES = ["*.ts", "*.tsx", "*.mts", "*.cts"];
/** git's empty tree: the base of a root commit. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const PROJECT_CONFIGS = [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts", "oxlint.config.js", "oxlint.config.mjs"];
/** One line of `oxlint --format=unix`: path:line:col: message [Severity/plugin(rule)]. */
const UNIX_LINE = /^(.+?):(\d+):(\d+): (.*) \[\w+\/([\w-]+)\(([\w-]+)\)\]$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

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
	let file: string | undefined;
	for (const line of diff.split("\n")) {
		if (line.startsWith("+++ ")) {
			file = line.startsWith("+++ b/") ? line.slice(6) : undefined;
			continue;
		}
		const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
		if (!hunk || file === undefined) continue;
		const start = Number(hunk[1]);
		const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
		let lines = added.get(file);
		if (!lines) added.set(file, (lines = new Set()));
		for (let n = start; n < start + count; n++) lines.add(n);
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
 * The report for the commits between before and after in the repository at top, or undefined
 * when there is nothing to say. before: HEAD before the command (undefined in a fresh repository).
 */
export async function gateCommit(top: string, before: string | undefined, after: string, bin: string, signal?: AbortSignal): Promise<string | undefined> {
	let base = EMPTY_TREE;
	if (before !== undefined && spawnSync("git", ["-C", top, "merge-base", "--is-ancestor", before, after]).status === 0) base = before;
	else base = gitOut(top, ["rev-parse", "-q", "--verify", `${after}^`]) ?? EMPTY_TREE;
	const diff = gitOut(top, ["-c", "core.quotePath=off", "diff", "--unified=0", "--no-color", "--no-ext-diff", "--diff-filter=d", base, after, "--", ...TS_FILES]);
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
	const pending = new Map<string, { bin: string; repos: Snapshot[] }>();
	pi.on("tool_call", (event, ctx) => {
		try {
			if (event.toolName !== "bash") return;
			const command = (event.input as { command?: unknown }).command;
			if (typeof command !== "string" || !command.includes("commit")) return;
			const bin = findOnPath("ts-gate", process.env.PATH ?? "");
			if (bin === undefined) return;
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
				const report = await gateCommit(top, head, after, p.bin, ctx?.signal);
				if (report !== undefined) reports.push(report);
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
