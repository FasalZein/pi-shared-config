/**
 * Approval notes (spec docs/specs/approval-notes.md). Report only: at a git push that the agent
 * runs through the bash tool, at any depth, it may add notes to the tool result:
 * - Note 1: no recorded yes of the owner since the last push act (AGENTS.md "Approval and report").
 * - Note 2: a pushed commit changed a one-way-door path (docs/one-way-doors.json) and the session
 *   launched no reviewer after it (AGENTS.md "Review").
 * It never blocks or changes a command and never returns an error. It appends custom session
 * entries (customType "approval-notes"); every decision reads those entries and the stored
 * assistant messages, through the pure core below (decideCall, decideResult). Root sessions only:
 * pi loads ~/.pi/agent/extensions/*.ts in the root, and every file under agents/ names its own
 * extension list (pi-subagents then passes --no-extensions), and none names this file.
 *
 * Event and entry shapes come from pi and other extensions; they are decoded once, at the handler
 * boundary, into the typed records below (decodeEntries, decodeRecord, the decode* helpers).
 */
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseSegments } from "./shell-guard.ts";

/**
 * Time limit of one git read, in milliseconds. Measured 2026-12-08: every read this extension runs
 */
export const GIT_READ_TIMEOUT_MS = 2000;
export const ENTRY_TYPE = "approval-notes";

// ---------------------------------------------------------------------------------------------
// Decoding. pi events and session entries are JSON data; these helpers read one field at a time
// and give a typed value or undefined.

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;
export interface JsonObject {
	readonly [key: string]: JsonValue | undefined;
}
export type Raw = JsonValue | undefined;

// Object.prototype.toString reads the internal tag and calls no method of v, so it never throws on a
// JSON value (String(v) and Number(v) call v.toString and v.valueOf, which a JSON object can shadow).
const tag = (v: Raw) => Object.prototype.toString.call(v);
export const asString = (v: Raw): string | undefined => (tag(v) === "[object String]" ? (v as string) : undefined);
export const asNumber = (v: Raw): number | undefined => (tag(v) === "[object Number]" ? (v as number) : undefined);
export const asArray = (v: Raw): readonly JsonValue[] | undefined => (Array.isArray(v) ? v : undefined);
export const asObject = (v: Raw): JsonObject | undefined => (v !== null && v !== undefined && !Array.isArray(v) && Object(v) === v ? (v as JsonObject) : undefined);
export const field = (v: Raw, key: string): Raw => asObject(v)?.[key];
export const asStrings = (v: Raw): string[] | undefined => {
	const items = asArray(v);
	if (!items) return undefined;
	const out = items.map(asString);
	return out.every((s) => s !== undefined) ? out.filter((s): s is string => s !== undefined) : undefined;
};
const stringsIn = (v: Raw): string[] => (asArray(v) ?? []).map(asString).filter((s): s is string => s !== undefined);
const parseJson = (text: string): Raw => JSON.parse(text);

// ---------------------------------------------------------------------------------------------
// Pure core: no I/O, no clock. Inputs are decoded session items and the facts of one push act.

export type Question = { text: string; labels: string[]; answer?: string; note?: string };
export type AskForm = { title?: string; context?: string; questions: Question[] };
export type AskRecord = AskForm & { kind: "answer"; at: string };
export type TypedRecord = { kind: "typed"; text: string; at: string };
export type LaunchRecord = { kind: "launch"; agents: string[]; at: string };
export type PushCallRecord = { kind: "push-call"; id: string; at: string; repos: string[]; note1: boolean };
export type PushOutcomeRecord = { kind: "push-outcome"; id: string; ok: boolean; moved: string[]; notes: string[] };
export type ApprovalRecord = AskRecord | TypedRecord | LaunchRecord | PushCallRecord | PushOutcomeRecord;

/** A session entry as the core reads it: an assistant text or a record; key orders it in the file. */
export type Item = { key: string; kind: "assistant"; text: string } | { key: string; kind: "record"; record: ApprovalRecord };

export function messageText(content: Raw): string {
	const direct = asString(content);
	if (direct !== undefined) return direct;
	return (asArray(content) ?? [])
		.map((b) => (field(b, "type") === "text" ? (asString(field(b, "text")) ?? "") : ""))
		.join("\n");
}

function decodeQuestion(v: Raw): Question | undefined {
	const text = asString(field(v, "text"));
	if (text === undefined) return undefined;
	return { text, labels: stringsIn(field(v, "labels")), answer: asString(field(v, "answer")), note: asString(field(v, "note")) };
}

/** An approval-notes record from the data of a custom entry; a shape that does not fit gives undefined. */
export function decodeRecord(data: Raw): ApprovalRecord | undefined {
	const at = asString(field(data, "at")) ?? "";
	const id = asString(field(data, "id"));
	switch (field(data, "kind")) {
		case "typed": {
			const text = asString(field(data, "text"));
			return text === undefined ? undefined : { kind: "typed", text, at };
		}
		case "answer": {
			const qs = asArray(field(data, "questions"));
			if (!qs) return undefined;
			const questions = qs.map(decodeQuestion).filter((q): q is Question => q !== undefined);
			return { kind: "answer", title: asString(field(data, "title")), context: asString(field(data, "context")), questions, at };
		}
		case "launch":
			return { kind: "launch", agents: stringsIn(field(data, "agents")), at };
		case "push-call":
			return id === undefined ? undefined : { kind: "push-call", id, at, repos: stringsIn(field(data, "repos")), note1: field(data, "note1") === true };
		case "push-outcome":
			return id === undefined ? undefined : { kind: "push-outcome", id, ok: field(data, "ok") === true, moved: stringsIn(field(data, "moved")), notes: stringsIn(field(data, "notes")) };
		default:
			return undefined;
	}
}

/** Session entries (getEntries or getBranch) to the items the core reads, in order. */
export function decodeEntries(entries: readonly Raw[] | undefined): Item[] {
	const items: Item[] = [];
	(entries ?? []).forEach((e, i) => {
		const key = asString(field(e, "id")) ?? "#" + i;
		const type = field(e, "type");
		if (type === "message" && field(field(e, "message"), "role") === "assistant") items.push({ key, kind: "assistant", text: messageText(field(field(e, "message"), "content")) });
		else if (type === "custom" && field(e, "customType") === ENTRY_TYPE) {
			const record = decodeRecord(field(e, "data"));
			if (record) items.push({ key, kind: "record", record });
		}
	});
	return items;
}

const PUSH_WORD = /\b(push|pushed|pushing|land|landing)\b/i;
const REFUSALS = new Set(["no", "not", "never", "nothing", "without", "wait", "hold", "stop", "skip", "later", "cancel", "nope", "dont", "cant", "wont"]);
const AFFIRMATIVES = ["yes", "y", "ok", "okay", "sure", "go", "go ahead", "do it", "ship it"];
const ANSWER_START = /^\s*(yes|ok|approve|go)\b/i;
const FENCE = /^\s*(```|~~~)/;

export const namesPush = (text: string) => PUSH_WORD.test(text);
const words = (text: string) => text.replace(/\u2019/g, "'").toLowerCase().match(/[a-z']+/g) ?? [];
export const refuses = (text: string) => words(text).some((w) => REFUSALS.has(w) || w.endsWith("n't"));

export type Sentence = { text: string; question: boolean };
/** Sentences of a typed message: fenced code blocks and lines starting with > are skipped; a sentence ends at . ! ? ; or a newline. */
export function sentences(text: string): Sentence[] {
	const kept: string[] = [];
	let fenced = false;
	for (const line of text.replace(/\u2019/g, "'").split("\n")) {
		if (FENCE.test(line)) {
			fenced = !fenced;
			continue;
		}
		if (fenced || /^\s*>/.test(line)) continue;
		kept.push(line);
	}
	const out: Sentence[] = [];
	for (const m of kept.join("\n").matchAll(/([^.!?;\n]*)([.!?;\n]|$)/g)) {
		if (m[1].trim()) out.push({ text: m[1].trim(), question: m[2] === "?" });
		if (m[0] === "") break;
	}
	return out;
}

function startsAffirmative(sentence: string): boolean {
	const w = words(sentence).join(" ");
	return AFFIRMATIVES.some((a) => w === a || w.startsWith(a + " "));
}

/** Is the typed record a yes? lastAssistant: the text of the last assistant message before it. */
export function typedYes(text: string, lastAssistant: string | undefined): boolean {
	const all = sentences(text);
	if (all.some((s) => namesPush(s.text) && !refuses(s.text) && !s.question)) return true;
	const first = all[0];
	return !!first && !first.question && !refuses(first.text) && startsAffirmative(first.text) && !!lastAssistant && namesPush(lastAssistant);
}

/** Is the answered form a yes? */
export function answerYes(a: AskForm): boolean {
	const formNames = namesPush(a.title ?? "") || namesPush(a.context ?? "");
	return a.questions.some((q) => {
		if (!(namesPush(q.text) || q.labels.some(namesPush) || (a.questions.length === 1 && formNames))) return false;
		const parts = [...q.labels, q.answer ?? "", q.note ?? ""].filter((p) => p.trim());
		if (!parts.length || parts.some(refuses)) return false;
		return parts.some((p) => ANSWER_START.test(p) || namesPush(p));
	});
}

export type CallInput = { entries: Item[]; branch: Item[]; id: string; at: string; repos: string[] };
export type CallDecision = { note1: boolean; record: PushCallRecord };

/**
 * Note 1 at tool_call. entries: the whole session file in order; branch: the current branch in order.
 * The window starts after the newest push-call in entries whose outcome succeeded or is missing.
 */
export function decideCall(input: CallInput): CallDecision {
	const outcomes: Map<string, boolean> = new Map();
	for (const e of input.entries) if (e.kind === "record" && e.record.kind === "push-outcome") outcomes.set(e.record.id, e.record.ok);
	const position: Map<string, number> = new Map();
	let start = -1;
	input.entries.forEach((e, i) => {
		position.set(e.key, i);
		if (e.kind === "record" && e.record.kind === "push-call" && outcomes.get(e.record.id) !== false) start = i;
	});
	let yes = false;
	let lastAssistant: string | undefined;
	for (const e of input.branch) {
		if (e.kind === "assistant") {
			lastAssistant = e.text;
			continue;
		}
		const r = e.record;
		if (r.kind !== "typed" && r.kind !== "answer") continue;
		const at = position.get(e.key);
		if (at === undefined || at <= start) continue;
		if (r.kind === "typed" ? typedYes(r.text, lastAssistant) : answerYes(r)) yes = true;
	}
	const record: PushCallRecord = { kind: "push-call", id: input.id, at: input.at, repos: input.repos, note1: !yes };
	return { note1: !yes, record };
}

/** A risky commit: pushed, no merge, and it changed a file under one of the listed pathspecs. time: committer time in seconds. */
export type Risky = { sha: string; time: number; pathspecs: string[] };
export type RepoFacts = { repo: string; unresolved?: boolean; entry?: string[]; risky: Risky[] };

export const NOTE_1 =
	'approval-notes: this push had no recorded yes from the owner since the last push. AGENTS.md "Approval and report" asks the owner before each push. In your next message, tell the owner that you pushed without their yes.';
export const note2 = (repo: string, paths: string[]) =>
	"approval-notes: this push to " + repo + " holds commits that change one-way-door paths (" + paths.join(", ") + '), and this session launched no reviewer after those commits. AGENTS.md "Review" asks for a reviewer on such a change. Tell the owner, or launch the reviewer now.';
export const noteUnresolved = (what: string) =>
	"approval-notes: the repository of this push could not be told (" + what + "), so the one-way-door check did not run for it.";
export const noteList = (why: string) => "approval-notes: docs/one-way-doors.json could not be read (" + why + "), so the one-way-door check did not run.";
export const noteFailure = (why: string) => "approval-notes failed: " + why + ". The command ran unchanged.";

export type ResultInput = {
	branch: Item[];
	call: { id: string; note1: boolean };
	ok: boolean;
	moved: string[];
	repos: RepoFacts[];
	listError?: string;
	failures?: string[];
};
export type ResultDecision = { notes: string[]; record: PushOutcomeRecord };

/** Notes and the outcome record at tool_result. */
export function decideResult(input: ResultInput): ResultDecision {
	const notes: string[] = [];
	if (input.call.note1) notes.push(NOTE_1);
	for (const f of input.failures ?? []) notes.push(noteFailure(f));
	if (input.listError !== undefined) notes.push(noteList(input.listError));
	const launches: number[] = [];
	for (const e of input.branch) if (e.kind === "record" && e.record.kind === "launch" && e.record.agents.includes("reviewer")) launches.push(Date.parse(e.record.at));
	for (const repo of input.repos) {
		if (repo.unresolved) {
			notes.push(noteUnresolved(repo.repo));
			continue;
		}
		if (input.listError !== undefined || !repo.entry || !repo.risky.length) continue;
		const newest = Math.max(...repo.risky.map((c) => c.time));
		if (launches.some((t) => t >= (newest + 1) * 1000)) continue;
		const paths = repo.entry.filter((p) => repo.risky.some((c) => c.pathspecs.includes(p)));
		notes.push(note2(repo.repo, paths));
	}
	// A push act succeeded when it moved a remote-tracking ref or its bash call ended with no error and exit 0.
	const record: PushOutcomeRecord = { kind: "push-outcome", id: input.call.id, ok: input.ok || input.moved.length > 0, moved: input.moved, notes };
	return { notes, record };
}

// ---------------------------------------------------------------------------------------------
// Reading the command. Words and segments come from shell-guard's parseSegments.

type Word = { text: string; start: number; dynamic?: boolean };
/** wide: --all, --mirror, --tags, --branches, or a refspec that cannot be read from the command (every ref of the remote can move). */
export type PushCommand = { dir: string | undefined; remote?: string; refspecs: string[]; dryRun: boolean; wide?: boolean; why?: string };

const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = new Set(["nohup", "sudo", "command", "exec", "time", "nice", "builtin"]);
const PUSH_VALUED = new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
const base = (w: string) => w.slice(w.lastIndexOf("/") + 1);
const isDynamic = (w: Word) => !!w.dynamic || /[$`]/.test(w.text);

/** Index of the command word after assignments and wrappers; gitDirSet: a GIT_DIR or GIT_WORK_TREE assignment came first. */
type CommandStart = { i: number; gitDirSet: boolean };
function commandStart(ws: Word[]): CommandStart {
	let i = 0;
	let gitDirSet = false;
	for (;;) {
		while (i < ws.length && ASSIGNMENT.test(ws[i].text)) {
			if (/^GIT_(DIR|WORK_TREE)=/.test(ws[i].text)) gitDirSet = true;
			i++;
		}
		const w = ws[i] ? base(ws[i].text) : "";
		if (w === "env") {
			i++;
			while (i < ws.length && (ws[i].text.startsWith("-") || ASSIGNMENT.test(ws[i].text))) {
				if (/^GIT_(DIR|WORK_TREE)=/.test(ws[i].text)) gitDirSet = true;
				i += ws[i].text === "-u" || ws[i].text === "-C" ? 2 : 1;
			}
		} else if (w === "timeout" || w === "gtimeout") {
			i++;
			while (i < ws.length && ws[i].text.startsWith("-")) i += /^-(s|k)$/.test(ws[i].text) ? 2 : 1;
			i++;
		} else if (WRAPPERS.has(w)) {
			i++;
			while (i < ws.length && ws[i].text.startsWith("-")) i++;
		} else return { i, gitDirSet };
	}
}

type HeredocScript = { at: number; body: string };
/** Heredoc bodies fed to a shell; at: the offset of the shell word in source. */
const heredocShells = (source: string): HeredocScript[] => {
	const bodies: HeredocScript[] = [];
	const re = /(^|[\s;&|(])((?:sh|bash|zsh|dash)\b[^\n]*?<<-?\s*(['"]?)([A-Za-z_][\w]*)\3[^\n]*\n([\s\S]*?)\n[\t ]*\4[\t ]*(?:\n|$))/g;
	for (const m of source.matchAll(re)) bodies.push({ at: (m.index ?? 0) + m[1].length, body: m[5] });
	return bodies;
};

/** Every git push in a command, with the directory that cd and -C tracking give for it. */
export function findPushes(command: string, cwd: string | undefined, home = homedir(), nesting = 0): PushCommand[] {
	const found: PushCommand[] = [];
	if (nesting > 4) return found;
	const dirs = new Map<number, string | undefined>();
	const dirAt = (depth: number): string | undefined => {
		for (let d = depth; d >= 0; d--) if (dirs.has(d)) return dirs.get(d);
		return cwd;
	};
	/** The directory in effect at each command word, by its offset in command (for heredoc scripts). */
	const dirAtWord: Map<number, string | undefined> = new Map();
	for (const seg of parseSegments(command)) {
		for (const d of Array.from(dirs.keys())) if (d > seg.depth) dirs.delete(d);
		const ws = seg.words as Word[];
		const { i, gitDirSet } = commandStart(ws);
		const cmd = ws[i] ? base(ws[i].text) : "";
		const args = ws.slice(i + 1);
		const dir = dirAt(seg.depth);
		if (ws[i] && seg.source === command) dirAtWord.set(ws[i].start, dir);
		if (cmd === "cd") {
			const t = args.find((a) => a.text !== "--");
			let next: string | undefined;
			if (!t) next = home;
			else if (isDynamic(t) && !/^(~|\$HOME|\$\{HOME\})(\/|$)/.test(t.text)) next = undefined;
			else {
				const p = t.text.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
				next = isAbsolute(p) ? resolve(p) : dir === undefined ? undefined : resolve(dir, p);
			}
			dirs.set(seg.depth, next);
		} else if (cmd === "eval") {
			found.push(...findPushes(args.map((a) => a.text).join(" "), dir, home, nesting + 1));
		} else if (SHELLS.has(cmd)) {
			const flag = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.text));
			const script = flag >= 0 ? args[flag + 1] : undefined;
			if (script && !script.dynamic) found.push(...findPushes(script.text, dir, home, nesting + 1));
		} else if (cmd === "git") {
			let repo = gitDirSet ? undefined : dir;
			let why = gitDirSet ? "GIT_DIR or GIT_WORK_TREE is set" : dir === undefined ? "a cd to a directory that cannot be read from the command" : undefined;
			let j = 0;
			while (j < args.length && args[j].text.startsWith("-")) {
				const a = args[j].text;
				if (a === "-C") {
					const d = args[j + 1];
					if (!d || isDynamic(d) || (repo === undefined && !isAbsolute(d.text))) {
						repo = undefined;
						why = "git -C with a directory that cannot be read from the command";
					} else repo = resolve(repo ?? "/", d.text);
					j += 2;
				} else if (a === "-c") j += 2;
				else if (a.startsWith("--git-dir") || a.startsWith("--work-tree")) {
					repo = undefined;
					why = "--git-dir or --work-tree";
					j += a.includes("=") ? 1 : 2;
				} else j++;
			}
			if (args[j]?.text !== "push") continue;
			const rest = args.slice(j + 1);
			let dryRun = false;
			let remote: string | undefined;
			let wide = false;
			const positional: Word[] = [];
			for (let k = 0; k < rest.length; k++) {
				const a = rest[k].text;
				if (a === "--") {
					positional.push(...rest.slice(k + 1));
					break;
				}
				if (PUSH_VALUED.has(a)) {
					if (a === "--repo") remote = rest[k + 1]?.text;
					k++;
				} else if (a.startsWith("--repo=")) remote = a.slice(7);
				else if (a === "--dry-run") dryRun = true;
				else if (a.startsWith("--")) {
					if (/^--(all|mirror|tags|branches)$/.test(a)) wide = true;
				}
				else if (/^-[A-Za-z]+$/.test(a)) {
					if (a.includes("n")) dryRun = true;
					if (a.endsWith("o")) k++;
				} else positional.push(rest[k]);
			}
			if (remote === undefined) remote = positional.shift()?.text;
			if (positional.some((w) => isDynamic(w) || w.text.includes("*"))) wide = true;
			const push: PushCommand = { dir: repo, remote, refspecs: positional.map((w) => w.text), dryRun, wide };
			if (repo === undefined) push.why = why;
			found.push(push);
		}
	}
	for (const h of heredocShells(command)) found.push(...findPushes(h.body, dirAtWord.has(h.at) ? dirAtWord.get(h.at) : cwd, home, nesting + 1));
	return found;
}

// ---------------------------------------------------------------------------------------------
// Git reads: reading commands only, bounded in time, no network.

export class GitTimeout extends Error {}

export function gitRead(dir: string, args: string[], timeoutMs = GIT_READ_TIMEOUT_MS): string {
	try {
		return execFileSync("git", ["-C", dir, ...args], {
			encoding: "utf8",
			timeout: timeoutMs,
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
			maxBuffer: 64 * 1024 * 1024,
		});
	} catch (err) {
		const e = err as { code?: string; signal?: string };
		if (e.code === "ETIMEDOUT" || e.signal === "SIGTERM") throw new GitTimeout("git " + args.join(" ") + " passed the time limit of " + timeoutMs + " ms");
		throw err;
	}
}
const gitTry = (dir: string, args: string[]): string | undefined => {
	try {
		return gitRead(dir, args).trim();
	} catch (err) {
		if (err instanceof GitTimeout) throw err;
		return undefined;
	}
};

function canonical(p: string): string {
	const rest: string[] = [];
	for (let head = p; ; ) {
		try {
			return join(realpathSync(head), ...rest);
		} catch {
			const parent = dirname(head);
			if (parent === head) return p;
			rest.unshift(basename(head));
			head = parent;
		}
	}
}
const tempRoots = () => [...new Set([tmpdir(), "/tmp"].map((p) => canonical(p.replace(/\/+$/, ""))))];

/** A local path for a URL, when it is one: an absolute or relative path or file://. */
function urlPath(url: string, dir: string): string | undefined {
	if (url.startsWith("file://")) return decodeURIComponent(url.slice(7));
	if (/^[\w.+-]+:\/\//.test(url) || /^[^/]+@[^/]+:/.test(url) || /^[^/.][^/]*:/.test(url)) return undefined;
	return resolve(dir, url);
}

type Destination = { remote?: string; urls: string[]; unresolved?: string };

function destination(p: PushCommand, root: string): Destination {
	const remotes = (gitTry(root, ["remote"]) ?? "").split("\n").filter(Boolean);
	let remote = p.remote;
	if (remote === undefined) {
		const branch = gitTry(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
		const cfg = (k: string) => gitTry(root, ["config", "--get", k]) || undefined;
		remote = (branch && cfg("branch." + branch + ".pushRemote")) || cfg("remote.pushDefault") || (branch && cfg("branch." + branch + ".remote")) || "origin";
	}
	if (remotes.includes(remote)) {
		const urls = (gitTry(root, ["remote", "get-url", "--push", "--all", remote]) ?? "").split("\n").filter(Boolean);
		const found: Destination = { remote, urls };
		if (!urls.length) found.unresolved = "remote " + remote + " has no URL";
		return found;
	}
	if (/[$`]/.test(remote)) return { urls: [], unresolved: "a destination that cannot be read from the command" };
	return { urls: [remote] };
}

const underTemp = (url: string, dir: string, temps: string[]) => {
	const path = urlPath(url, dir);
	if (path === undefined) return false;
	const c = canonical(path);
	return temps.some((t) => c === t || c.startsWith(t + "/"));
};

export type OneWayDoors = { entries: Map<string, string[]> } | { error: string };

export function readList(path: string, home = homedir()): OneWayDoors {
	let raw: string;
	try {
		raw = readFileSync(path, "utf8");
	} catch (err) {
		return { error: (err as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable: " + errText(err) };
	}
	let data: Raw;
	try {
		data = parseJson(raw);
	} catch (err) {
		return { error: "malformed: " + errText(err) };
	}
	const repos = asObject(field(data, "repositories"));
	if (!repos) return { error: "malformed: repositories is not an object" };
	const entries: Map<string, string[]> = new Map();
	for (const key of Object.keys(repos)) {
		const specs = asStrings(repos[key]);
		if (!specs || !specs.length || specs.some((v) => !v.trim())) return { error: "malformed: the value of " + key + " is not a list of pathspecs" };
		const expanded = key.replace(/^~(?=\/|$)/, home).replace(/\/+$/, "");
		entries.set(canonical(expanded), specs);
	}
	return { entries };
}

/** The git common dir of the repository at root (a linked worktree shares its main checkout's). */
const commonDir = (root: string): string | undefined => gitTry(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);

/** The main checkout of the repository that holds dir (a linked worktree maps to it). */
function mainCheckout(root: string, common: string | undefined): string {
	if (common && basename(common) === ".git") return canonical(dirname(common));
	return canonical(root);
}

type Snapshot = Map<string, string>;
const trackingRefs = (root: string): Snapshot => {
	const out = gitTry(root, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/"]) ?? "";
	const refs: Snapshot = new Map();
	for (const line of out.split("\n").filter(Boolean)) {
		const [ref, sha] = line.split(" ");
		refs.set(ref, sha);
	}
	return refs;
};

/** The subject git writes in a tracking ref's reflog for an update a push made (git 2.56; pinned by a test). */
export const PUSH_REFLOG = "update by push";
/** One reflog entry of a ref, read through git: old and new value, time in seconds, subject. */
type ReflogEntry = { old: string; new: string; time: number; subject: string };
const ZERO = "0".repeat(40);
/**
 * The same reflog entry: new value, time and subject. git shows no old value (log -g prints the new one);
 * the old value is taken from the next older entry, which changes when an older entry expires, so it is
 * not part of the match.
 */
const sameEntry = (a: ReflogEntry, b: ReflogEntry) => a.new === b.new && a.time === b.time && a.subject === b.subject;

/** The newest entries of ref's reflog, newest first, read with git (works for the files and reftable formats). */
function reflog(root: string, ref: string, count: number): ReflogEntry[] {
	const out = gitTry(root, ["log", "-g", "-n", String(count + 1), "--date=unix", "--format=%H%x09%gd%x09%gs", ref]) ?? "";
	const rows = out.split("\n").filter(Boolean).map((line) => {
		const [sha, selector, ...subject] = line.split("\t");
		return { sha, time: Number(/@\{(\d+)\}$/.exec(selector)?.[1] ?? "0"), subject: subject.join("\t") };
	});
	return rows.slice(0, count).map((r, i) => ({ old: rows[i + 1]?.sha ?? ZERO, new: r.sha, time: r.time, subject: r.subject }));
}

/** A tracking ref this push can update: src is the local source of its value, when one can be named. */
type Candidate = { ref: string; src?: string; last?: ReflogEntry };

/** The tracking refs a push command can update, with their sources (spec "Pushed commits"). */
function candidates(root: string, push: PushCommand, remote: string, refs: Snapshot): Candidate[] {
	const prefix = "refs/remotes/" + remote + "/";
	const branch = gitTry(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
	if (push.wide) return Array.from(refs.keys()).filter((r) => r.startsWith(prefix) && !r.endsWith("/HEAD")).map((ref) => ({ ref, src: push.refspecs.length ? undefined : "refs/heads/" + ref.slice(prefix.length) }));
	if (!push.refspecs.length) {
		if (!branch) return [];
		const target = gitTry(root, ["rev-parse", "--symbolic-full-name", "@{push}"]);
		return [{ ref: target && target.startsWith(prefix) ? target : prefix + branch, src: "HEAD" }];
	}
	const out: Candidate[] = [];
	for (const spec of push.refspecs) {
		const [src, dst] = spec.replace(/^\+/, "").includes(":") ? spec.replace(/^\+/, "").split(":", 2) : [spec.replace(/^\+/, ""), spec.replace(/^\+/, "")];
		if (!src || !dst) continue;
		let name = dst === "HEAD" ? branch : dst.replace(/^refs\/heads\//, "");
		if (!name || name.startsWith("refs/")) continue;
		if (dst === src && !src.startsWith("refs/") && /^[0-9a-f]{7,40}$/.test(src)) name = undefined;
		if (name) out.push({ ref: prefix + name, src });
	}
	return out;
}

/** At tool_call: the newest reflog entry of each candidate. */
function snapshotCandidates(root: string, cands: Candidate[]): Candidate[] {
	return cands.map((c) => ({ ...c, last: reflog(root, c.ref, 1)[0] }));
}

/** How many reflog entries the result reads back to find the snapshot's newest entry. */
const REFLOG_WINDOW = 100;

/**
 * The refs this push act moved and its risky commits. A candidate ref counts through the "update by
 * push" reflog entries newer than the entry that was newest at the snapshot, whose new value equals
 * the source in this repository now. A fetch or pull writes "fetch ..." or "pull ...", and another
 * writer's push to another ref or of another value is not a candidate's entry. When the ref has no
 * reflog, or the snapshot's entry is gone (rewritten or expired), its whole move counts only when the
 * bash call ended with exit 0 and no error (exitOk).
 */
type PushedCommits = { moved: string[]; risky: Risky[] };
function riskyCommits(root: string, remote: string | undefined, cands: Candidate[], before: Snapshot, after: Snapshot, pathspecs: string[] | undefined, exitOk: boolean): PushedCommits {
	const moved: string[] = [];
	const ranges: string[][] = [];
	const prefix = remote ? "refs/remotes/" + remote + "/" : undefined;
	const held = Array.from(before).filter(([r]) => !prefix || r.startsWith(prefix)).map(([, s]) => s);
	const range = (old: string | undefined, next: string) => (old && old !== ZERO ? [old + ".." + next] : [next, "--not", ...held]);
	for (const c of cands) {
		const now = after.get(c.ref);
		const entries = reflog(root, c.ref, REFLOG_WINDOW);
		const at = c.last ? entries.findIndex((e) => sameEntry(e, c.last as ReflogEntry)) : entries.length;
		if (at < 0 || (!entries.length && !c.last)) {
			// No reflog, or the snapshot's entry is gone: the exit code decides, as for a ref with no reflog.
			if (exitOk && now && now !== before.get(c.ref)) {
				moved.push(c.ref);
				ranges.push(range(before.get(c.ref), now));
			}
			continue;
		}
		const source = c.src ? gitTry(root, ["rev-parse", "--verify", "-q", c.src + "^{commit}"]) : undefined;
		const pushes = entries.slice(0, at).filter((e) => e.subject.startsWith(PUSH_REFLOG) && (source === undefined || e.new === source));
		if (!pushes.length) continue;
		moved.push(c.ref);
		for (const e of pushes) ranges.push(range(e.old, e.new));
	}
	if (!remote && exitOk) ranges.push(["HEAD", "--not", "--remotes"]);
	if (!pathspecs) return { moved, risky: [] };
	const byCommit: Map<string, Risky> = new Map();
	for (const r of ranges)
		for (const spec of pathspecs) {
			const out = gitTry(root, ["log", "--no-merges", "--no-renames", "--format=%H %ct", ...r, "--", spec]) ?? "";
			for (const line of out.split("\n").filter(Boolean)) {
				const [sha, ct] = line.split(" ");
				const c = byCommit.get(sha) ?? { sha, time: Number(ct), pathspecs: [] };
				if (!c.pathspecs.includes(spec)) c.pathspecs.push(spec);
				byCommit.set(sha, c);
			}
		}
	return { moved, risky: Array.from(byCommit.values()) };
}

// ---------------------------------------------------------------------------------------------
// Handlers.

type PushTarget = { root?: string; remote?: string; unresolved?: string; key?: string; before?: Snapshot; cands?: Candidate[] };
type Pending = { note1: boolean; failures: string[]; pushes: PushTarget[]; parent?: string };

export type Options = { listPath?: string; home?: string; now?: () => Date; temps?: string[] };

/** The decoded tool_call event. */
type CallEvent = { toolName: string; toolCallId: string; parent?: string; command?: string; agents: string[] };
/** The decoded tool_result event. */
type ResultEvent = {
	toolName: string;
	toolCallId: string;
	parent?: string;
	ok: boolean;
	content: readonly JsonValue[];
	structured: Raw;
	answer?: AskForm;
	agents: string[];
};

const agentsOf = (v: Raw): string[] => [asString(field(v, "agent")), ...(asArray(field(v, "children")) ?? []).map((c) => asString(field(c, "agent")))].filter((a): a is string => a !== undefined);

function decodeCallEvent(event: Raw): CallEvent {
	const input = field(event, "input");
	return {
		toolName: asString(field(event, "toolName")) ?? "",
		toolCallId: asString(field(event, "toolCallId")) ?? "",
		parent: asString(field(event, "parentToolCallId")),
		command: asString(field(input, "command")),
		agents: agentsOf(input),
	};
}

/** An answered ask_user form from its result details (pi-ask AskResult); a cancelled or failed form gives undefined. */
function decodeAnswer(details: Raw, input: Raw): AskForm | undefined {
	const answers = asObject(field(details, "answers"));
	if (!answers || field(details, "cancelled") === true || field(details, "error") !== undefined) return undefined;
	const questions: Question[] = [];
	for (const q of asArray(field(details, "questions")) ?? []) {
		const id = asString(field(q, "id"));
		const answer = id === undefined ? undefined : answers[id];
		if (answer === undefined) continue;
		const text = [asString(field(q, "label")), asString(field(q, "prompt"))].filter(Boolean).join(" ");
		questions.push({ text, labels: stringsIn(field(answer, "labels")), answer: asString(field(answer, "customText")), note: asString(field(answer, "note")) });
	}
	if (!questions.length) return undefined;
	return { title: asString(field(details, "title")), context: asString(field(input, "context")), questions };
}

function decodeResultEvent(event: Raw): ResultEvent {
	const toolName = asString(field(event, "toolName")) ?? "";
	const isError = field(event, "isError") === true;
	const structured = field(event, "structuredContent");
	const exit = asNumber(field(structured, "exit_code"));
	const details = field(event, "details");
	return {
		toolName,
		toolCallId: asString(field(event, "toolCallId")) ?? "",
		parent: asString(field(event, "parentToolCallId")),
		ok: !isError && (exit === undefined || exit === 0),
		content: asArray(field(event, "content")) ?? [],
		structured,
		answer: toolName === "ask_user" && !isError ? decodeAnswer(details, field(event, "input")) : undefined,
		agents: toolName === "subagent" || toolName === "subagent_resume" ? agentsOf(details) : [],
	};
}

const DEFAULT_LIST = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "one-way-doors.json");
const errText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
/** The part of pi's ExtensionContext this extension reads. */
type Ctx = { cwd?: string; sessionManager?: { getEntries?: () => readonly Raw[]; getBranch?: () => readonly Raw[] } };
type Patch = { content: JsonValue[]; structuredContent: Raw };

export function createApprovalNotes(options: Options = {}) {
	return function approvalNotes(pi: ExtensionAPI) {
		const pending: Map<string, Pending> = new Map();
		/** Notes of nested pushes, by the outer tool call id, for the outer result (F9). */
		const outer: Map<string, string[]> = new Map();
		const now = () => (options.now ? options.now() : new Date()).toISOString();
		const append = (data: ApprovalRecord) => {
			try {
				pi.appendEntry(ENTRY_TYPE, data);
			} catch {
				// A record that cannot be written leaves the decision to the next push's reading.
			}
		};
		const entriesOf = (ctx: Ctx | undefined) => decodeEntries(ctx?.sessionManager?.getEntries?.());
		const branchOf = (ctx: Ctx | undefined) => decodeEntries(ctx?.sessionManager?.getBranch?.());

		pi.on("input", (event) => {
			const text = asString(field(event as Raw, "text"));
			if (field(event as Raw, "source") === "interactive" && text !== undefined) append({ kind: "typed", text, at: now() });
			return undefined;
		});

		const onCall = (ev: CallEvent, ctx: Ctx | undefined) => {
			if (ev.toolName === "subagent" || ev.toolName === "subagent_resume") {
				if (ev.agents.length) append({ kind: "launch", agents: ev.agents, at: now() });
				return;
			}
			const command = ev.command;
			if (ev.toolName !== "bash" || command === undefined || !/push/.test(command)) return;
			const cwd = ctx?.cwd ?? process.cwd();
			const p: Pending = { note1: false, failures: [], pushes: [], parent: ev.parent };
			let triggered = false;
			try {
				const temps = options.temps ?? tempRoots();
				for (const push of findPushes(command, cwd, options.home ?? homedir())) {
					if (push.dryRun) continue;
					if (push.dir === undefined) {
						triggered = true;
						p.pushes.push({ unresolved: push.why ?? "unknown directory" });
						continue;
					}
					const root = gitTry(push.dir, ["rev-parse", "--show-toplevel"]);
					if (!root) {
						triggered = true;
						p.pushes.push({ unresolved: push.dir + " is not in a git repository" });
						continue;
					}
					const dest = destination(push, root);
					if (!dest.unresolved && dest.urls.every((u) => underTemp(u, root, temps))) continue;
					triggered = true;
					const common = commonDir(root);
					const before = trackingRefs(root);
					const cands = dest.remote ? snapshotCandidates(root, candidates(root, push, dest.remote, before)) : [];
					p.pushes.push({ root, remote: dest.remote, unresolved: dest.unresolved ? root + ": " + dest.unresolved : undefined, key: mainCheckout(root, common), before, cands });
				}
			} catch (err) {
				triggered = true;
				p.failures.push(errText(err));
			}
			if (!triggered) return;
			// Read and append in one step, with no await between (spec F11).
			const repos = Array.from(new Set(p.pushes.map((x) => x.key ?? x.unresolved ?? "")));
			const { note1, record } = decideCall({ entries: entriesOf(ctx), branch: branchOf(ctx), id: ev.toolCallId, at: now(), repos });
			p.note1 = note1;
			append(record);
			pending.set(ev.toolCallId, p);
		};

		// Every throw stays inside: pi turns a throw from tool_call into a block of the call.
		pi.on("tool_call", (event, ctx) => {
			try {
				onCall(decodeCallEvent(event as Raw), ctx as Ctx);
			} catch (err) {
				try {
					const id = asString(field(event as Raw, "toolCallId"));
					if (id !== undefined) pending.set(id, { note1: false, failures: [errText(err)], pushes: [], parent: asString(field(event as Raw, "parentToolCallId")) });
				} catch {
					// Report only: never a block.
				}
			}
			return undefined;
		});

		const finish = (id: string, p: Pending, ok: boolean, ctx: Ctx | undefined): string[] => {
			pending.delete(id);
			const failures = [...p.failures];
			const failed = (cause: unknown) => {
				// One note per failure: a read that times out at tool_call often times out again here.
				if (!failures.includes(errText(cause))) failures.push(errText(cause));
			};
			const repos: RepoFacts[] = [];
			const moved: string[] = [];
			let listError: string | undefined;
			try {
				const list = readList(options.listPath ?? DEFAULT_LIST, options.home ?? homedir());
				if ("error" in list) listError = list.error;
				const byRepo: Map<string, RepoFacts> = new Map();
				for (const x of p.pushes) {
					if (x.unresolved || !x.root || !x.key) {
						repos.push({ repo: x.unresolved ?? "unknown", unresolved: true, risky: [] });
						continue;
					}
					const entry = "entries" in list ? list.entries.get(x.key) : undefined;
					const facts: RepoFacts = byRepo.get(x.key) ?? { repo: x.key, entry, risky: [] };
					byRepo.set(x.key, facts);
					const r = riskyCommits(x.root, x.remote, x.cands ?? [], x.before ?? new Map(), trackingRefs(x.root), entry, ok);
					moved.push(...r.moved);
					for (const c of r.risky) if (!facts.risky.some((o) => o.sha === c.sha)) facts.risky.push(c);
				}
				repos.push(...byRepo.values());
			} catch (err) {
				failed(err);
			}
			const { notes, record } = decideResult({ branch: branchOf(ctx), call: { id, note1: p.note1 }, ok, moved: Array.from(new Set(moved)), repos, listError, failures });
			append(record);
			return notes;
		};

		pi.on("tool_result", (event, ctx) => {
			let ev: ResultEvent | undefined;
			let notes: string[] = [];
			try {
				ev = decodeResultEvent(event as Raw);
				if (ev.answer) append({ kind: "answer", ...ev.answer, at: now() });
				if (ev.agents.length) append({ kind: "launch", agents: ev.agents, at: now() });
				const p = pending.get(ev.toolCallId);
				if (p) {
					notes = finish(ev.toolCallId, p, ev.ok, ctx as Ctx);
					if (p.parent && notes.length) outer.set(p.parent, [...(outer.get(p.parent) ?? []), ...notes]);
				}
				// Nested pushes whose result never came (blocked): close them as failed at the outer result.
				for (const [id, q] of pending) if (q.parent === ev.toolCallId) finish(id, q, false, ctx as Ctx);
				const nested = outer.get(ev.toolCallId);
				if (nested) {
					outer.delete(ev.toolCallId);
					notes = [...nested, ...notes];
				}
			} catch (err) {
				notes = [...notes, noteFailure(errText(err))];
			}
			if (!notes.length) return undefined;
			const raw = field(event as Raw, "structuredContent");
			const content: JsonValue[] = [...notes.map((text) => ({ type: "text", text })), ...(asArray(field(event as Raw, "content")) ?? [])];
			const structured = asObject(raw);
			const patch: Patch = { content, structuredContent: structured ? { ...structured, approval_notes: notes.join("\n") } : raw };
			return patch as never;
		});

		// A call blocked by another extension gets no tool_result (pi-agent-core agent-loop.js): its
		// push-call record is closed as failed, so it holds no window open (spec F10).
		pi.on("tool_execution_end", (event, ctx) => {
			const id = asString(field(event as Raw, "toolCallId"));
			const p = id === undefined ? undefined : pending.get(id);
			if (id !== undefined && p) {
				try {
					finish(id, p, false, ctx as Ctx);
				} catch {
					// Report only.
				}
			}
			return undefined;
		});
	};
}

export default createApprovalNotes();
