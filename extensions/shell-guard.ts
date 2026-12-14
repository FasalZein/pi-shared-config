import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { liveEngine } from "./background-runs/shared.ts";
import { currentHome, findEnvrc } from "./lib/env.ts";

// GNU `sed -i` gains BSD's empty suffix, and rm under the session's artifact folder runs directly
// (issue #31); each adds the spec's B9 note to the tool result. `timeout` (GNU coreutils) and
// `setsid` run as typed (owner rule 2026-11-13): `timeout` is on PATH, and a missing command
// fails with the shell's own "command not found". A whole-command `timeout N cmd` keeps its
// wrapper, and cmd gets the verdict it would get typed alone.
// The guard reads the command the way a shell does: quotes, heredoc bodies and
// comments are data, not commands. It checks the command word of every simple
// command after wrappers (env, VAR=, nohup, sudo, xargs, ...), and
// re-reads the script argument of `sh -c` / `bash -c` and `$(...)` bodies.

export type Finding =
	| { kind: "destructive"; reason: string }
	/**
	 * segment: the sed command as typed; at: where ` ''` goes (source is the string the offset indexes).
	 * exact: the GNU reading is the only one (the word after -i is an option or an s/y script), so the fix may run.
	 */
	| { kind: "bsd-sed"; segment: string; fix: string; at: { source: string; offset: number }; exact: boolean }
	/** deep: the root is one of ~, ~/Dev, ~/.pi, ~/Worktrees or a temp root, where only a depth of 2 or less passes. */
	| { kind: "wide-search"; tool: SearchTool; root: string; why: string; deep?: boolean };

/** dynamic: the word holds a command substitution (its text shows "_" there). */
type Word = { text: string; start: number; end: number; dynamic?: boolean };
/**
 * depth: subshell nesting, for cd tracking. stdin: input comes from a pipe or a `<` redirect.
 * op: the operator that ends the command (";", "&", "&&", "||", "|", "|&", "(", ")", "\n"), "" at the end of the text.
 * arith: the segment comes from the body of a `$((...))` arithmetic expansion, where `&` is a bitwise and.
 */
type Segment = { words: Word[]; source: string; depth: number; stdin: boolean; op: string; arith?: boolean };

const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
/** An s or y sed command with an optional line, $ or /regex/ address: `s/a/b/`, `1,5s|x|y|g`, `/re/s#a#b#`. */
const SED_SCRIPT = /^(?:[\d$,]+|\/[^/]*\/)?\s*[sy][^\w\s\\]/;
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Split a command string into simple commands (word lists), like a shell. */
export function parseSegments(source: string, baseDepth = 0): Segment[] {
	const segments: Segment[] = [];
	let words: Word[] = [];
	let word: Word | undefined;
	const pendingHeredocs: { tag: string; strip: boolean }[] = [];
	let depth = baseDepth;
	let stdin = false;
	const add = (ch: string, at: number) => {
		if (!word) word = { text: "", start: at, end: at };
		word.text += ch;
		word.end = at + 1;
	};
	const endWord = () => {
		if (word) words.push(word);
		word = undefined;
	};
	const endSegment = (op = "") => {
		endWord();
		if (words.length) {
			segments.push({ words, source, depth, stdin, op });
			stdin = false;
		}
		words = [];
	};
	// Returns the index of the matching close of a `$(` that opens at i.
	const closeParen = (i: number) => {
		let depth = 1;
		let quote = "";
		for (let j = i; j < source.length; j++) {
			const c = source[j];
			if (quote) {
				if (c === "\\" && quote === '"') j++;
				else if (c === quote) quote = "";
			} else if (c === "'" || c === '"') quote = c;
			else if (c === "\\") j++;
			else if (c === "(") depth++;
			else if (c === ")" && --depth === 0) return j;
		}
		return source.length;
	};
	const substitution = (i: number) => {
		// `$(...)` or backticks: parse the body as its own command list.
		if (source[i] === "`") {
			const close = source.indexOf("`", i + 1);
			const end = close < 0 ? source.length : close;
			segments.push(...parseSegments(source.slice(i + 1, end), depth + 1));
			add("_", i);
			word!.dynamic = true;
			word!.end = end + 1;
			return end;
		}
		const end = closeParen(i + 2);
		const body = parseSegments(source.slice(i + 2, end), depth + 1);
		// `$((...))` is arithmetic; its body is still read as commands, so the guard sees a `$(...)` inside it.
		if (source[i + 2] === "(") for (const s of body) s.arith = true;
		segments.push(...body);
		add("_", i);
		word!.dynamic = true;
		word!.end = end + 1;
		return end;
	};

	for (let i = 0; i < source.length; i++) {
		const c = source[i];
		if (c === "\\") {
			if (source[i + 1] !== "\n") add(source[i + 1] ?? "", i);
			i++;
		} else if (c === "'") {
			const close = source.indexOf("'", i + 1);
			const end = close < 0 ? source.length : close;
			add("", i);
			word!.text += source.slice(i + 1, end);
			word!.end = end + 1;
			i = end;
		} else if (c === '"') {
			add("", i);
			let j = i + 1;
			for (; j < source.length && source[j] !== '"'; j++) {
				if (source[j] === "\\") add(source[++j] ?? "", j);
				else if (source[j] === "`" || (source[j] === "$" && source[j + 1] === "(")) j = substitution(j);
				else add(source[j], j);
			}
			word!.end = j + 1;
			i = j;
		} else if (c === "`" || (c === "$" && source[i + 1] === "(")) {
			i = substitution(i);
		} else if (c === "#" && !word) {
			while (i + 1 < source.length && source[i + 1] !== "\n") i++;
		} else if (c === "<" && source[i + 1] === "<" && source[i + 2] !== "<") {
			// Heredoc: remember the tag; its body starts after the next newline.
			endWord();
			stdin = true;
			let j = i + 2;
			const strip = source[j] === "-";
			if (strip) j++;
			while (source[j] === " " || source[j] === "\t") j++;
			const tagMatch = /^(['"]?)([^\s'";&|<>()]+)\1/.exec(source.slice(j));
			if (tagMatch) {
				pendingHeredocs.push({ tag: tagMatch[2], strip });
				j += tagMatch[0].length;
			}
			i = j - 1;
		} else if (c === ">" || c === "<") {
			// Redirection: drop the operator, a leading fd number, and the target.
			if (word && /^\d+$/.test(word.text)) word = undefined;
			endWord();
			if (c === "<") stdin = true;
			let j = i + 1;
			if (source[j] === ">" || source[j] === "&" || source[j] === "|") j++;
			while (source[j] === " " || source[j] === "\t") j++;
			while (j < source.length && !/[\s;&|()<>]/.test(source[j])) j++;
			i = j - 1;
		} else if (c === "&" && source[i + 1] === ">") {
			endWord();
			let j = i + 2;
			if (source[j] === ">") j++;
			while (source[j] === " " || source[j] === "\t") j++;
			while (j < source.length && !/[\s;&|()<>]/.test(source[j])) j++;
			i = j - 1;
		} else if (c === "\n") {
			endSegment("\n");
			for (const { tag, strip } of pendingHeredocs.splice(0)) {
				// Skip body lines up to the line that holds only the tag.
				while (i < source.length) {
					const next = source.indexOf("\n", i + 1);
					const lineEnd = next < 0 ? source.length : next;
					const line = source.slice(i + 1, lineEnd);
					i = lineEnd;
					if ((strip ? line.replace(/^\t+/, "") : line).trim() === tag) break;
				}
			}
		} else if (";&|()".includes(c)) {
			const pair = source.slice(i, i + 2);
			const op = pair === "&&" || pair === "||" || pair === "|&" ? pair : c;
			endSegment(op);
			// `||` and `&&` are list operators; `|` and `|&` feed the next command.
			if (op.length === 2) i++;
			if (op === "|" || op === "|&") stdin = true;
			if (c === "(") depth++;
			else if (c === ")") depth = Math.max(baseDepth, depth - 1);
		} else if (c === " " || c === "\t") {
			endWord();
		} else {
			add(c, i);
		}
	}
	endSegment();
	return segments;
}

const base = (w: string) => w.slice(w.lastIndexOf("/") + 1);

/** Skip options; `valued` options consume the next word. */
function skipOptions(words: Word[], i: number, valued: Set<string>): number {
	while (i < words.length && words[i].text.startsWith("-") && words[i].text !== "--") {
		i += valued.has(words[i].text) ? 2 : 1;
	}
	return i;
}

function checkSegment(segment: Segment): Finding | undefined {
	const { words, source } = segment;
	let i = 0;
	while (i < words.length) {
		const w = words[i].text;
		const cmd = base(w);
		if (KEYWORDS.has(w) || ASSIGNMENT.test(w)) i++;
		else if (cmd === "nohup" || cmd === "exec" || cmd === "time" || cmd === "caffeinate") i = skipOptions(words, i + 1, new Set(["-a"]));
		else if (cmd === "sudo") i = skipOptions(words, i + 1, new Set(["-u", "-g"]));
		else if (cmd === "nice") i = skipOptions(words, i + 1, new Set(["-n"]));
		else if (cmd === "env") {
			i = skipOptions(words, i + 1, new Set(["-u", "-C"]));
			while (i < words.length && ASSIGNMENT.test(words[i].text)) i++;
		} else if (cmd === "xargs") i = skipOptions(words, i + 1, new Set(["-n", "-I", "-P", "-L", "-s", "-d", "-E", "-a"]));
		else if (cmd === "command") {
			if (words[i + 1]?.text === "-v" || words[i + 1]?.text === "-V") return undefined;
			i++;
		} else break;
	}
	const word = words[i];
	if (!word) return undefined;
	const cmd = base(word.text);
	if (cmd === "sed") {
		// /usr/bin/sed is BSD: it reads the word after -i as the backup suffix, so the
		// GNU form `sed -i 's/a/b/' f` fails (128 errors in 121 sessions, 2026-10-01..22).
		const k = words.findIndex((w, j) => j > i && /^-[A-Za-z]*i$/.test(w.text));
		const suffix = words[k + 1]?.text;
		if (k > i && suffix !== undefined && suffix !== "" && !suffix.startsWith(".")) {
			const last = words[words.length - 1];
			// Owner decision 2026-11-11 (#31 review round 3): only `sed -i <s or y script> <file>...` runs corrected: -i is
			// the first word after sed, the next word is an s or y script, a file operand follows, and no -e or -f stands
			// anywhere. Every other form (for example `-i -backup -e ...`, a valid BSD suffix) keeps the block.
			const rest = words.slice(i + 1).map((w) => w.text);
			const exact = k === i + 1 && words[k].text === "-i" && SED_SCRIPT.test(suffix) && words.length > k + 2 &&
				!rest.some((w) => /^-[A-Za-z]*[ef]/.test(w) || w.startsWith("--expression") || w.startsWith("--file"));
			return {
				kind: "bsd-sed",
				segment: source.slice(words[0].start, last.end),
				fix: source.slice(words[0].start, words[k].end) + " ''" + source.slice(words[k].end, last.end),
				at: { source, offset: words[k].end },
				exact,
			};
		}
	}
	if (SHELLS.has(cmd)) {
		// `bash -c 'script'`: check the script too.
		for (let j = i + 1; j < words.length && words[j].text.startsWith("-"); j++) {
			if (/^-[a-z]*c[a-z]*$/.test(words[j].text) && words[j + 1]) {
				return checkCommand(words[j + 1].text);
			}
		}
		return undefined;
	}
	return undefined;
}

export function checkCommand(command: string): Finding | undefined {
	for (const segment of parseSegments(command)) {
		const finding = checkSegment(segment);
		if (finding) return finding;
	}
	return undefined;
}


// Destructive commands (owner decision 2026-10-23; reshaped 2026-11-03, issue #3).
// Nothing here prompts. A delete, overwrite or discard runs when every target is
// inside the linked git worktree the command runs in, or inside a temp dir.
// rm and rmdir with any other target run as `trash` instead (recoverable from
// the Trash), unless a target is or holds the home dir, ~/Dev, ~/.pi, a temp root
// or the current dir. Other deletes outside are blocked with a recoverable
// alternative. Irreversible commands outside the file system are always blocked.
// Limits: the directory after cd is tracked through literal paths and
// subshells only (not through `false && cd x` or a cd inside a pipeline). A
// target with a variable counts as unknown unless the variable is $TMPDIR,
// $HOME, or was set earlier in the same command to a literal path or to a
// `$(mktemp ...)` in the temp dir.

type Dir = string | undefined;

/** The path with symlinks resolved in its existing part; the rest stays lexical. */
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

/** Root of the linked git worktree that contains dir; a main checkout gives undefined. */
export function linkedWorktree(dir: string): string | undefined {
	for (let d = canonical(dir); dirname(d) !== d; d = dirname(d)) {
		const git = join(d, ".git");
		let isFile: boolean;
		try {
			isFile = statSync(git).isFile();
		} catch {
			continue;
		}
		// A linked worktree has a .git file that points into <main>/.git/worktrees/<name>.
		return isFile && /^gitdir: .*\/worktrees\/[^/\n]+\s*$/.test(readFileSync(git, "utf8")) ? d : undefined;
	}
	return undefined;
}

const within = (p: string, root: string) => p.startsWith(root + "/");
const tempRoots = () => [...new Set([tmpdir(), "/tmp"].map(canonical))];
const VARS = /\$(?:\{(TMPDIR|HOME)\}|(TMPDIR|HOME)\b)/g;
const isDynamic = (w: Word) => !!w.dynamic || /[$`]/.test(w.text);

/** Shell variables set earlier in the command: a literal value, or MKTEMP for a new path in the temp dir. */
const MKTEMP = Symbol("mktemp");
type Vars = Map<string, string | typeof MKTEMP>;
/** artifacts: the session's artifact folders, where rm runs directly (ticket #31). */
type Env = { home: string; temps: string[]; artifacts: string[]; vars: Vars };
const VAR_REF = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;

/** Expand known variables; unknown ones stay as text, so the result still shows "$". */
function expand(text: string, { home, temps, vars }: Env): string {
	return text.replace(VAR_REF, (m, braced?: string, bare?: string) => {
		const name = (braced ?? bare)!;
		const value = vars.get(name);
		if (value === MKTEMP) return join(temps[0] ?? tmpdir(), "mktemp.XXXXXX");
		if (value !== undefined) return value;
		if (name === "HOME") return home;
		if (name === "TMPDIR") return process.env.TMPDIR ?? tmpdir();
		return m;
	});
}

const MKTEMP_FLAGS = new Set(["--directory", "--quiet", "--dry-run", "--tmpdir"]);

/** Whether an assignment's value is `$(mktemp ...)` that makes its path in the temp dir. */
function isTempMktemp(w: Word, source: string): boolean {
	const m = /^[A-Za-z_][A-Za-z0-9_]*="?(?:\$\(([^]*)\)|`([^]*)`)"?$/.exec(source.slice(w.start, w.end));
	if (!m) return false;
	const inner = parseSegments(m[1] ?? m[2]);
	if (inner.length !== 1) return false;
	const [cmd, ...args] = inner[0].words.map((x) => x.text);
	if (base(cmd) !== "mktemp") return false;
	// BSD and GNU mktemp put a template in the cwd unless -t or --tmpdir is given; no template means the temp dir.
	const tmpFlag = args.some((a) => a === "--tmpdir" || /^-[dqu]*t[dqu]*$/.test(a));
	return args.every((a) => /^-[dqut]+$/.test(a) || MKTEMP_FLAGS.has(a) || (tmpFlag && !a.startsWith("-") && !a.includes("/")));
}

function assign(w: Word, source: string, env: Env) {
	const eq = w.text.indexOf("=");
	const name = w.text.slice(0, eq);
	if (w.dynamic) {
		if (isTempMktemp(w, source)) env.vars.set(name, MKTEMP);
		else env.vars.delete(name);
		return;
	}
	const value = expand(w.text.slice(eq + 1), env);
	if (/[$`]/.test(value)) env.vars.delete(name);
	else env.vars.set(name, value);
}

/**
 * A delete target: a resolved path (for a glob, the directory it lists, and the literal start of the
 * glob component), a word the guard cannot resolve, or a glob that can reach "." or "..".
 */
type Target = { path: string; glob?: { literal: string } } | { unknown: string } | { refuse: string };

function resolveTarget(w: Word, dir: Dir, env: Env): Target {
	let t = expand(w.text, env);
	if (w.dynamic || /[$`]/.test(t)) return { unknown: w.text + " (computed)" };
	if (t === "~" || t.startsWith("~/")) t = env.home + t.slice(1);
	else if (t.startsWith("~")) return { unknown: w.text };
	if (!isAbsolute(t) && dir === undefined) return { unknown: w.text + " (directory unknown after a computed cd)" };
	const glob = t.search(/[*?[]/);
	// A glob cannot leave its literal prefix except through "..", and a dotfile glob can match ., .. and .git.
	if (glob >= 0 && (t.split("/").includes("..") || basename(t).startsWith("."))) return { refuse: w.text };
	const from = dir ?? "/";
	if (glob < 0) return { path: canonical(resolve(from, t)) };
	const prefix = t.slice(0, glob);
	const literal = prefix.slice(prefix.lastIndexOf("/") + 1);
	const path = literal === "" ? resolve(from, prefix || ".") : dirname(resolve(from, prefix));
	return { path: canonical(path), glob: { literal } };
}

const label = (w: Word, t: Target) => ("unknown" in t ? t.unknown : "refuse" in t ? t.refuse : w.text);

/** Whether the target is inside the linked worktree of dir or inside a temp dir. */
function allowedTarget(t: Target, dir: Dir, temps: string[], underRoot: boolean): boolean {
	if (!("path" in t)) return false;
	const { path, glob } = t;
	const worktree = dir === undefined ? undefined : linkedWorktree(dir);
	if (worktree && !(path === join(worktree, ".git") || within(path, join(worktree, ".git")))) {
		// A glob or a find start may be the worktree root (rm -rf *, find . -delete); the root itself stays.
		if (within(path, worktree) || ((glob || underRoot) && path === worktree)) return true;
	}
	// A glob with a literal start directly in a temp root (/tmp/run-*.log) stays inside it; /tmp/* does not.
	return temps.some((root) => within(path, root) || (!!glob?.literal && path === root));
}

/** Whether moving the target to the Trash would take a protected dir (home, ~/Dev, ~/.pi, a temp root, the cwd) with it. */
function protectedTarget(t: Target, guarded: string[]): boolean {
	if ("refuse" in t) return true;
	if (!("path" in t)) return false;
	const { path, glob } = t;
	return guarded.some((p) => {
		if (glob?.literal) return within(p, path) && p.slice(path.length + 1).startsWith(glob.literal);
		return p === path || within(p, path);
	});
}

/**
 * Direct rm grammar, matched against the raw command text (review of b4cfdac: the proof must not read the
 * guard's own parse, which differs from bash's for backslashes and here-documents):
 *
 *   command := blank* "rm" (blank+ option)* (blank+ "--")? (blank+ target)+ blank* end-of-text
 *   option  := "-" letter+
 *   target  := ("~/" | plain) plain-or-dash*      plain = [A-Za-z0-9_./@%+=:,]  (no "-" at the start)
 *
 * Every target character has no meaning to bash: no quote, backslash, $, backtick, glob, brace, space,
 * redirection, "#" or "!". So bash passes each target as the exact text, with only "~/" expanded to $HOME.
 * Nothing may follow the targets (owner decision 2026-11-11, #31 review round 3): a tail after ";", "&&" or
 * "||" can hold "&", which puts the rm in the background beside a later command that swaps a symlink. A
 * pipe, a redirection and a newline (here-document) also fall outside the grammar.
 */
const DIRECT_RM = /^[ \t]*rm((?:[ \t]+-[A-Za-z]+)*(?:[ \t]+--)?)((?:[ \t]+(?:~\/|[\w.\/@%+=:,])[\w.\/@%+=:,-]*)+)[ \t]*$/;

/** The targets of a command that matches the direct rm grammar, as bash receives them; undefined: outside it. */
function directRmTargets(command: string): string[] | undefined {
	if (/[\n\r]/.test(command)) return undefined;
	const m = DIRECT_RM.exec(command);
	return m ? m[2].trim().split(/[ \t]+/) : undefined;
}

/**
 * The artifact folder that a direct rm target is inside, or undefined. No "." or ".." part. The parent dir is
 * resolved through symlinks (the last part is removed as itself); a trailing "/" makes rm follow the last
 * part, so then the whole path is resolved.
 */
function provedArtifact(target: string, dir: string, env: Env): string | undefined {
	const t = target.startsWith("~/") ? env.home + target.slice(1) : target;
	if (t.split("/").some((part) => part === "." || part === "..")) return undefined;
	const abs = resolve(dir, t);
	const path = t.endsWith("/") ? canonical(abs) : join(canonical(dirname(abs)), basename(abs));
	return env.artifacts.find((f) => within(path, f));
}

/**
 * A replacement in the top-level command text, with the line that tells the agent what ran.
 * b9: the note is a whole Appendix B9 sentence; other notes follow "shell-guard changed this command:".
 */
type Edit = { start: number; end: number; text: string; note: string; b9?: true };

/** Spec Appendix B9: the note for a command shell-guard corrected and ran. */
const b9 = (ran: string, old: string, reason: string) => `shell-guard ran ${ran} in place of ${old}: ${reason}.`;

function optionsEnd(words: Word[], i: number): number {
	while (i < words.length && words[i].text.startsWith("-") && words[i].text.length > 1) {
		if (words[i++].text === "--") break;
	}
	return i;
}

/** Words a path-checked command deletes or overwrites; undefined: not a delete. find deletes below its start dirs. */
function deleteTargets(cmd: string, args: Word[]): Word[] | undefined {
	const texts = args.map((a) => a.text);
	if (cmd === "rm" || cmd === "rmdir" || cmd === "unlink" || cmd === "shred") return args.slice(optionsEnd(args, 0));
	if (cmd === "truncate") return args.filter((a, k) => !a.text.startsWith("-") && texts[k - 1] !== "-s" && texts[k - 1] !== "-r");
	if (cmd === "chmod" || cmd === "chown") {
		if (!texts.some((t) => t === "--recursive" || /^-[A-Za-z]*R/.test(t))) return undefined;
		return args.slice(optionsEnd(args, 0) + 1);
	}
	if (cmd === "find") {
		if (!texts.some((t) => ["-delete", "-exec", "-execdir", "-ok", "-okdir"].includes(t))) return undefined;
		const end = args.findIndex((a) => /^[-(!]/.test(a.text));
		const starts = args.slice(0, end < 0 ? args.length : end);
		return starts.length ? starts : [{ text: ".", start: 0, end: 0 }];
	}
	if (cmd === "rsync") {
		if (!texts.some((t) => t.startsWith("--delete"))) return undefined;
		const dest = args.filter((a) => !a.text.startsWith("-")).at(-1);
		return dest ? [dest] : [];
	}
	return undefined;
}

const destructive = (reason: string): Finding => ({ kind: "destructive", reason });
// 2026-11-03: `pkill -f 'vite' -P 1` stopped 196 owner and agent processes. BSD pkill and pgrep
// stop option parsing at the first pattern, so `-P` and `1` became patterns that match nearly
// every command line. Name and pattern kills cannot be scoped safely; kill by pid instead.
// Text B8 of the spec (docs/specs/workflow-program-2026-11.md, Appendix B; F27, W31), one text per kind of
// session (sessionKind): the finding carries the foreground text, blockReason gives the text of the session.
const PKILL_HEAD = "pkill and killall stop processes by name and stay blocked. ";
const LISTENER = "stop a listener with kill $(lsof -t -iTCP:<port> -sTCP:LISTEN).";
export const PKILL_B8 = {
	background: PKILL_HEAD + "Run a long job as its own bash call: it moves to the background after 30 s, or at once with `background: true`, and its end comes as a message; `jobs` lists and stops it. Stop a dev server you started with `pibg start <name>` with `pibg stop <name>`. Or " + LISTENER,
	foreground: PKILL_HEAD + "Run a long job in the foreground with a `timeout`, or " + LISTENER,
} satisfies Record<SessionKind, string>;
const KILL_BY_PID =
	"It matches processes by name or command-line pattern, so it can stop other agents' processes and the owner's apps. " +
	"Stop the processes you started by pid: save `$!` to a pid file when you start them, then `kill $(cat <pidfile>)`, " +
	"or `kill $(lsof -ti :<port>)` for a server on your own port. To find a pid, run `pgrep -l <name>`, then `ps -o pid,etime,command -p <pid>`, check it, then `kill <pid>`.";
// The hint avoids `pgrep -lf`, `ps -E` and `ps e`: on macOS they print process environments (incident
// 2026-11-24T12:19:02Z, extensions/env-wrap/secrets.ts).
const never = (what: string) =>
	destructive("`" + what + "` is blocked in agent commands because it cannot be undone. Report it, so the owner can run it.");

function gitFinding(args: Word[], dir: Dir): Finding | undefined {
	let repo = dir;
	let i = 0;
	while (i < args.length && args[i].text.startsWith("-")) {
		const a = args[i].text;
		if (a === "-C") {
			const d = args[i + 1];
			repo = !d || isDynamic(d) || (repo === undefined && !isAbsolute(d.text)) ? undefined : resolve(repo ?? "/", d.text);
			i += 2;
		} else if (a === "-c") i += 2;
		else if (a.startsWith("--git-dir") || a.startsWith("--work-tree")) {
			repo = undefined;
			i += a.includes("=") ? 1 : 2;
		} else i++;
	}
	const sub = args[i]?.text;
	const rest = args.slice(i + 1).map((w) => w.text);
	if (sub === "push" && rest.some((r) => r === "-f" || r.startsWith("--force") || (r.startsWith("+") && r.length > 1))) return never("git push --force");
	let discards = false;
	if (sub === "clean") discards = !rest.some((r) => r === "--dry-run" || /^-[A-Za-z]*n/.test(r));
	else if (sub === "reset") discards = rest.includes("--hard");
	else if (sub === "restore") discards = !(rest.some((r) => r === "--staged" || r === "-S") && !rest.some((r) => r === "--worktree" || r === "-W"));
	else if (sub === "checkout") discards = rest.some((r) => r === "--" || r === "." || r === "-f" || r === "--force");
	if (!discards || (repo !== undefined && linkedWorktree(repo))) return undefined;
	return destructive(
		"`git " + sub + "` discards changes, and " + (repo ?? "this directory") + " is not in a linked worktree. Run `git stash` first, or work in a linked worktree.",
	);
}

const DOCKER_NEVER = new Set(["rm", "container rm", "system prune", "volume prune"]);

// Whole-tree searches (owner decision 2026-10-23). Agents ran fd/rg/find over
// all of ~ or ~/Dev 32+ times in two days; one fd walk from ~/Dev visits 341k
// entries, and ~/.pi holds 327k dirs. A search whose root is /, ~, ~/Dev, ~/.pi
// or ~/.pi/artifacts needs an explicit depth limit and no flag that widens the
// walk. Subfolders (a repo, ~/.pi/artifacts/<agent>) stay allowed.
// Limits: the roots are literal words; a root with any variable other than
// $HOME/$TMPDIR counts as unknown and is allowed.
// Deep roots (owner decision 2026-12-14, "block deeper than 2 levels"): at ~, ~/Dev, ~/.pi, ~/Worktrees and
// a temp root itself, only a depth limit read as a number of 2 or less lifts the block; find ~ -maxdepth 6
// ran 107-151 s. A depth that is a variable or a substitution does not count. Other roots keep the rule
// above, and a named subfolder of a deep root is judged as before. After a computed cd the cwd is
// unknown, so only absolute and ~ roots are checked. Unknown options that take
// a value can make their value look like a root.
// The working folder as a root ($PWD, ${PWD}, "$PWD", $(pwd), `pwd`, ~+, and these followed by /sub) is the
// cwd the guard tracks (after the cds it follows), and so is `cd` to it; `timeout` with its options
// (-s/-k/--signal/--kill-after/--foreground/--preserve-status/-v) is looked through before a search, also in
// a pipeline or list (review 2026-12-14). Not covered: a root that arrives through xargs (the piped words),
// through any other variable ($D, $ROOT, a $PWD the command assigns itself) or through another command's
// output; the guard cannot know these, so such a search passes.

// grep -r/-R (owner decision 2026-12-11, "Guard grep on big folders"): BSD grep has no depth
// limit, so a recursive grep over one of these roots is always refused. Without a path, BSD grep -r
// searches the cwd even when input is piped.
type SearchTool = "fd" | "rg" | "find" | "grep" | "egrep" | "fgrep";
const GREPS = new Set<string>(["grep", "egrep", "fgrep"]);
type Option = { name: string; value?: Word };
type OptionSpec = { shortValued: string; longValued: Set<string>; stop?: Set<string> };

/** Split argv into options and positionals (getopt style: -abc clusters, --name=value, --). */
function scanOptions(args: Word[], spec: OptionSpec): { options: Option[]; positionals: Word[] } {
	const options: Option[] = [];
	const positionals: Word[] = [];
	for (let k = 0; k < args.length; k++) {
		const w = args[k];
		const t = w.text;
		if (t === "--") {
			positionals.push(...args.slice(k + 1));
			break;
		}
		if (t.startsWith("--")) {
			const eq = t.indexOf("=");
			const name = eq < 0 ? t : t.slice(0, eq);
			if (spec.stop?.has(name)) break;
			options.push({ name, value: eq >= 0 ? { ...w, text: t.slice(eq + 1) } : spec.longValued.has(name) ? args[++k] : undefined });
		} else if (t.startsWith("-") && t.length > 1) {
			for (let c = 1; c < t.length; c++) {
				const name = "-" + t[c];
				// fd -x/-X: the rest of argv is the command to run.
				if (spec.stop?.has(name)) return { options, positionals };
				if (spec.shortValued.includes(t[c])) {
					const rest = t.slice(c + 1);
					options.push({ name, value: rest ? { ...w, text: rest } : args[++k] });
					break;
				}
				options.push({ name });
			}
		} else positionals.push(w);
	}
	return { options, positionals };
}

const FD_OPTIONS: OptionSpec = {
	shortValued: "dtceESoj",
	longValued: new Set(["--max-depth", "--maxdepth", "--min-depth", "--exact-depth", "--type", "--extension", "--exclude", "--size", "--changed-within", "--changed-before", "--change-newer-than", "--change-older-than", "--newer", "--older", "--owner", "--threads", "--color", "--base-directory", "--search-path", "--ignore-file", "--path-separator", "--batch-size", "--max-buffer-time", "--max-results", "--format", "--and"]),
	stop: new Set(["-x", "-X", "--exec", "--exec-batch"]),
};
const RG_OPTIONS: OptionSpec = {
	shortValued: "ABCdEefgjmMrtT",
	longValued: new Set(["--after-context", "--before-context", "--context", "--max-depth", "--maxdepth", "--encoding", "--regexp", "--file", "--glob", "--iglob", "--threads", "--max-count", "--max-columns", "--replace", "--type", "--type-not", "--type-add", "--type-clear", "--color", "--colors", "--context-separator", "--field-match-separator", "--field-context-separator", "--dfa-size-limit", "--regex-size-limit", "--ignore-file", "--max-filesize", "--path-separator", "--pre", "--pre-glob", "--sort", "--sortr", "--engine", "--hostname-bin", "--hyperlink-format", "--generate"]),
};
const GREP_OPTIONS: OptionSpec = {
	shortValued: "ABCDdefm",
	longValued: new Set(["--after-context", "--before-context", "--devices", "--directories", "--regexp", "--file", "--max-count", "--include", "--exclude", "--exclude-dir", "--include-dir", "--label", "--binary-files"]),
};
const SEARCH_INFO = new Set(["--help", "-h", "--version", "-V", "--type-list", "--pcre2-version", "--generate"]);
const DEEP_HINT = "Search inside the repo or worktree of the task or a named subfolder, or use a depth of 2 or less (`fd -d 2`, `rg --max-depth 2`, `find -maxdepth 2`).";
const DEEP_WIDEN_HINT = DEEP_HINT + " Leave out --no-ignore and --follow on these roots.";
const GREP_DEEP_HINT = "Search a named subfolder (the repo or worktree of the task) instead, or use `rg` with `--max-depth 2` or less, or the grep tool on a subfolder; to search past sessions, use the pi-session-reader skill.";
/** The largest depth limit as a number; undefined when a value is missing, computed or not a whole number. */
function depthLimit(values: (Word | undefined)[]): number | undefined {
	let max = -1;
	for (const v of values) {
		if (!v || isDynamic(v) || !/^\d+$/.test(v.text)) return undefined;
		max = Math.max(max, Number(v.text));
	}
	return max < 0 ? undefined : max;
}
const SEARCH_HINT = "Search inside the repo or worktree of the task (or a named subfolder), or add an explicit depth limit; no --no-ignore/--follow on these roots.";
const GREP_HINT = "Search a named subfolder (the repo or worktree of the task) instead, or use `rg` with `--max-depth`, or the grep tool on a subfolder; to search past sessions, use the pi-session-reader skill.";

/** fd/rg widening flags: they walk ignored files or follow symlinks out of the tree. */
const widensWalk = (name: string) =>
	["-I", "-u", "--unrestricted", "-L", "--follow"].includes(name) || (name.startsWith("--no-ignore") && name !== "--no-ignore-messages");

/** Roots, depth limit and first widening flag of a search command; undefined: not a walk. */
/** depth: some depth limit is given; limit: its value when every depth limit reads as a whole number (the largest). */
function searchWalk(tool: SearchTool, args: Word[], readsInput: boolean): { roots: Word[]; base?: Word; depth: boolean; limit?: number; widen?: string } | undefined {
	const here: Word = { text: ".", start: 0, end: 0 };
	if (tool === "find") {
		let k = 0;
		let widen: string | undefined;
		const roots: Word[] = [];
		for (; k < args.length; k++) {
			const t = args[k].text;
			if (t === "-f" && args[k + 1]) roots.push(args[++k]);
			else if (/^-[EHLPXdsx]+$/.test(t)) widen ??= t.includes("L") ? "-L" : undefined;
			else {
				if (t === "--") k++;
				break;
			}
		}
		for (; k < args.length && !/^[-(!]/.test(args[k].text); k++) roots.push(args[k]);
		const tail = args.slice(k);
		const rest = tail.map((a) => a.text);
		if (rest.includes("-follow")) widen ??= "-follow";
		const limits = tail.flatMap((a, j) => (a.text === "-maxdepth" ? [tail[j + 1]] : []));
		return { roots: roots.length ? roots : [here], depth: limits.length > 0, limit: depthLimit(limits), widen };
	}
	if (GREPS.has(tool)) {
		const { options, positionals } = scanOptions(args, GREP_OPTIONS);
		const names = options.map((o) => o.name);
		if (names.some((n) => n === "--help" || n === "-V" || n === "--version")) return undefined;
		const recursive = options.some(
			(o) => ["-r", "-R", "--recursive", "--dereference-recursive"].includes(o.name) || ((o.name === "-d" || o.name === "--directories") && o.value?.text === "recurse"),
		);
		if (!recursive) return undefined;
		const patternGiven = names.some((n) => ["-e", "--regexp", "-f", "--file"].includes(n));
		const roots = positionals.slice(patternGiven ? 0 : 1);
		// With xargs the piped words are the paths; plain piped input is not read by grep -r (it searches the cwd).
		return { roots: roots.length || readsInput ? roots : [here], depth: false, widen: "recursive grep" };
	}
	const { options, positionals } = scanOptions(args, tool === "fd" ? FD_OPTIONS : RG_OPTIONS);
	const names = options.map((o) => o.name);
	if (names.some((n) => SEARCH_INFO.has(n))) return undefined;
	const limits = options.filter((o) => o.name === "-d" || o.name === "--max-depth" || o.name === "--maxdepth" || (tool === "fd" && o.name === "--exact-depth"));
	const depth = limits.length > 0;
	const limit = depthLimit(limits.map((o) => o.value));
	const widen = names.find(widensWalk);
	if (tool === "fd") {
		const searchPaths = options.filter((o) => o.name === "--search-path" && o.value).map((o) => o.value!);
		const roots = [...positionals.slice(1), ...searchPaths];
		const base = options.findLast((o) => o.name === "--base-directory")?.value;
		return { roots: roots.length ? roots : [here], base, depth, limit, widen };
	}
	// rg: -e/-f/--files mean every positional is a path. Without a path rg reads piped input.
	const patternGiven = names.some((n) => ["-e", "--regexp", "-f", "--file", "--files"].includes(n));
	const roots = positionals.slice(patternGiven ? 0 : 1);
	return { roots: roots.length || readsInput ? roots : [here], depth, limit, widen };
}

/** The guarded tree a root word names (as ~, / or the temp path), deep for the five deep roots, or undefined. */
function guardedRoot(w: Word, from: Dir, home: string, temps: string[], grep = false): { root: string; deep: boolean } | undefined {
	let t = w.text.replace(VARS, (_m, braced?: string, bare?: string) => ((braced ?? bare) === "HOME" ? home : (process.env.TMPDIR ?? tmpdir())));
	if (w.dynamic || /[$`]/.test(t)) return undefined;
	if (t === "~" || t.startsWith("~/")) t = home + t.slice(1);
	if (!isAbsolute(t) && from === undefined) return undefined;
	const path = canonical(resolve(from ?? "/", t));
	// grep, egrep, fgrep also at the sessions folder itself (owner decision 2026-12-11, "Guard grep on big folders").
	const named = ["", "/Dev", "/.pi", "/Worktrees", "/.pi/artifacts", ...(grep ? ["/.pi/agent/sessions"] : [])].find((sub) => path === canonical(home + sub));
	if (named !== undefined) return { root: "~" + named, deep: ["", "/Dev", "/.pi", "/Worktrees"].includes(named) };
	if (temps.includes(path)) return { root: path, deep: true };
	return path === "/" ? { root: "/", deep: false } : undefined;
}

const PWD_SUBSTITUTION = /^"?(?:\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`)/;
/**
 * A word that starts with the working folder: $PWD, ${PWD} (also in double quotes), $(pwd), `pwd` (with -L or
 * -P) or an unquoted ~+ (then / or the end). Returns the word with the folder written out, or null when the
 * folder is unknown (after a computed cd); any other word comes back as it is.
 */
function pwdWord(w: Word, source: string, dir: Dir): Word | null {
	const raw = source.slice(w.start, w.end);
	let rest: string | undefined;
	if (w.dynamic) {
		if (PWD_SUBSTITUTION.test(raw) && w.text.startsWith("_")) rest = w.text.slice(1);
	} else if (/^"?\$(?:PWD\b|\{PWD\})/.test(raw)) rest = w.text.replace(/^\$(?:PWD|\{PWD\})/, "");
	else if (/^~\+(?:\/|$)/.test(raw)) rest = w.text.slice(2);
	if (rest === undefined) return w;
	return dir === undefined ? null : { text: dir + rest, start: w.start, end: w.end };
}

function searchFinding(tool: SearchTool, args: Word[], dir: Dir, home: string, temps: string[], readsInput: boolean, source: string): Finding | undefined {
	const walk = searchWalk(tool, args, readsInput);
	if (!walk) return undefined;
	let from = dir;
	if (walk.base) {
		const b = pwdWord(walk.base, source, dir) ?? { text: "$", start: 0, end: 0, dynamic: true };
		const t = b.text === "~" || b.text.startsWith("~/") ? home + b.text.slice(1) : b.text;
		from = isDynamic(b) ? undefined : isAbsolute(t) ? t : from === undefined ? undefined : resolve(from, t);
	}
	for (const word of walk.roots) {
		const w = pwdWord(word, source, dir);
		if (!w) continue;
		const g = guardedRoot(w, from, home, temps, GREPS.has(tool));
		if (!g) continue;
		const root = g.root;
		// Only a deep finding carries the field, so other findings keep their shape.
		const deep = g.deep || undefined;
		if (walk.widen) return { kind: "wide-search", tool, root, why: walk.widen, deep };
		if (!walk.depth) return { kind: "wide-search", tool, root, why: "no depth limit", deep };
		if (!g.deep || (walk.limit !== undefined && walk.limit <= 2)) continue;
		return { kind: "wide-search", tool, root, why: walk.limit === undefined ? "a depth limit that is not a number" : `depth ${walk.limit}, more than 2 levels`, deep };
	}
	return undefined;
}

function destructiveIn(segments: Segment[], start: Dir, env: Env, top: string, edits: Edit[]): Finding | undefined {
	const { home, temps } = env;
	let dir = start;
	let depth = 0;
	const saved: { dir: Dir; vars: Vars }[] = [];
	for (const segment of segments) {
		const { words, source, depth: d, stdin } = segment;
		for (; depth < d; depth++) saved.push({ dir, vars: new Map(env.vars) });
		for (; depth > d; depth--) ({ dir, vars: env.vars } = saved.pop()!);
		let i = 0;
		let fromStdin = false;
		while (i < words.length) {
			const cmd = base(words[i].text);
			if (KEYWORDS.has(words[i].text) || ASSIGNMENT.test(words[i].text) || cmd === "builtin") i++;
			else if (cmd === "sudo") return never("sudo");
			else if (cmd === "nohup" || cmd === "exec" || cmd === "time" || cmd === "caffeinate") i = skipOptions(words, i + 1, new Set(["-a"]));
			else if (cmd === "nice") i = skipOptions(words, i + 1, new Set(["-n"]));
			else if (cmd === "env") {
				i = skipOptions(words, i + 1, new Set(["-u", "-C"]));
				while (i < words.length && ASSIGNMENT.test(words[i].text)) i++;
			} else if (cmd === "xargs") {
				fromStdin = true;
				i = skipOptions(words, i + 1, new Set(["-n", "-I", "-P", "-L", "-s", "-d", "-E", "-a"]));
			} else if (cmd === "command") {
				if (words[i + 1]?.text === "-v" || words[i + 1]?.text === "-V") break;
				i++;
			} else break;
		}
		const word = words[i];
		if (!word) {
			// A segment of only assignments sets shell variables for later segments.
			if (i === words.length) for (const w of words) if (ASSIGNMENT.test(w.text)) assign(w, source, env);
			continue;
		}
		const cmd = base(word.text);
		const args = words.slice(i + 1);
		// pibg start <name> -- <command> (bin/pibg, spec F27). The grammar is fixed: the word after the name is the
		// delimiter, so a name of "--" stays a name. The command must pass the whole guard unchanged, as if typed alone.
		if (cmd === "pibg" && args[0]?.text === "start" && args[2]?.text === "--" && args.length > 3) {
			const payload = source.slice(args[3].start, words[words.length - 1].end);
			const v = inspect(payload, dir, home, temps, env.artifacts);
			if (v.action === "block") return v.finding;
			if (v.action === "rewrite" && v.command !== payload) {
				const launch = source.slice(word.start, args[3].start);
				return destructive(
					"shell-guard would change the command after `--`, and it cannot change a command that pibg starts. " +
						"Run `" + launch + v.command + "` instead.",
				);
			}
			continue;
		}
		if (["export", "declare", "local", "readonly", "typeset"].includes(cmd)) {
			for (const w of args) if (ASSIGNMENT.test(w.text)) assign(w, source, env);
			continue;
		}
		if (cmd === "cd" || cmd === "pushd") {
			const named = args[optionsEnd(args, 0)];
			const a = named && pwdWord(named, source, dir);
			if (!named) dir = home;
			else if (!a) dir = undefined;
			else {
				const e = a.dynamic ? "$" : expand(a.text, env);
				if (a.text === "-" || /[$`]/.test(e)) dir = undefined;
				else {
					const t = e === "~" || e.startsWith("~/") ? home + e.slice(1) : e;
					dir = isAbsolute(t) ? t : dir === undefined ? undefined : resolve(dir, t);
				}
			}
			continue;
		}
		if (cmd === "popd") {
			dir = undefined;
			continue;
		}
		if (SHELLS.has(cmd) || cmd === "eval") {
			const flag = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.text));
			const script = cmd === "eval" ? args.map((a) => a.text).join(" ") : flag >= 0 ? args[flag + 1]?.text : undefined;
			const inner = script === undefined ? undefined : destructiveIn(parseSegments(script), dir, { ...env, vars: new Map() }, top, edits);
			if (inner) return inner;
			continue;
		}
		// A search behind timeout (with its options) anywhere in the command; other commands behind timeout are
		// looked into only as the whole command (timeoutPayload), so their verdicts stay as they were.
		const d0 = TIMEOUT_WORDS.has(cmd) && !word.dynamic ? timeoutDuration(words, i + 1) : undefined;
		const inner = d0 === undefined ? undefined : words[d0 + 1];
		const searchAt = inner && SEARCH_TOOLS.has(base(inner.text)) && !inner.dynamic ? d0! + 1 : SEARCH_TOOLS.has(cmd) ? i : -1;
		if (searchAt >= 0) {
			const tool = base(words[searchAt].text) as SearchTool;
			// With xargs, the piped words become paths, so there is no implicit cwd root.
			// BSD grep -r ignores piped stdin, so for grep only xargs counts.
			const s = searchFinding(tool, words.slice(searchAt + 1), dir, home, temps, GREPS.has(tool) ? fromStdin : stdin || fromStdin, source);
			if (s) return s;
		}
		const texts = args.map((a) => a.text);
		const sub = texts.filter((t) => !t.startsWith("-"));
		if (cmd === "dd" || cmd === "wipefs" || cmd.startsWith("mkfs")) return never(cmd);
		if (cmd === "kubectl" && sub[0] === "delete") return never("kubectl delete");
		if (cmd === "pkill" || cmd === "killall") return destructive(PKILL_B8.foreground);
		if (cmd === "kill" && args.some((a) => a.dynamic && /^(?:\$\(|`)\s*p(?:grep|idof)\b/.test(source.slice(a.start)))) {
			return destructive("`kill` with pids from `pgrep` or `pidof` is blocked in agent commands. " + KILL_BY_PID);
		}
		if ((cmd === "terraform" || cmd === "pulumi") && sub[0] === "destroy") return never(cmd + " destroy");
		if (cmd === "docker" && (DOCKER_NEVER.has(sub[0] ?? "") || DOCKER_NEVER.has(sub.slice(0, 2).join(" ")))) {
			return never("docker " + (sub[0] === "rm" ? "rm" : sub.slice(0, 2).join(" ")));
		}
		if (cmd === "git") {
			const g = gitFinding(args, dir);
			if (g) return g;
			continue;
		}
		const targets = deleteTargets(cmd, args);
		if (!targets) continue;
		const remote = cmd === "rsync" ? targets.find((t) => /^[^/]*:/.test(t.text)) : undefined;
		const resolved = targets.map((t) => resolveTarget(t, dir, env));
		const outside = resolved.findIndex((t) => !allowedTarget(t, dir, temps, cmd === "find"));
		if (!fromStdin && !remote && outside < 0) continue;
		if ((cmd === "rm" || cmd === "rmdir") && !fromStdin) {
			const fixed = [home, ...["Dev", ".pi", ".pi/agent", ".pi/artifacts"].map((p) => join(home, p)), ...temps].map(canonical);
			const guarded = dir === undefined ? fixed : [...fixed, canonical(dir)];
			const p = resolved.findIndex((t) => protectedTarget(t, guarded));
			if (p >= 0) {
				return destructive(
					"`" + cmd + "` is blocked for " + label(targets[p], resolved[p]) +
						": it is, or can match, your home dir, ~/Dev, ~/.pi, a temp root or the current dir (or a glob that reaches . or ..). " +
						"Name the exact files or subfolders to remove.",
				);
			}
			// The session's own artifact folder: rm runs directly; the trash took up to 246.7 s there (spec F26, WW-N10).
			// Direct only when the raw command matches the DIRECT_RM grammar (rm is the first command, so no earlier
			// command, cd, assignment or expansion changes the cwd, the environment or the file system first) and every
			// target is inside the folder. A race with another process stays possible.
			// Every other form keeps the trash rewrite or the nested block.
			const cwd = dir;
			const raws = cmd === "rm" && i === 0 && segment === segments[0] && source === top && d === 0 ? directRmTargets(top) : undefined;
			const proved = raws && cwd !== undefined ? raws.map((t) => provedArtifact(t, cwd, env)) : [];
			const folder = proved[0];
			if (folder && proved.every((f) => f !== undefined)) {
				const raw = targets.map((t) => source.slice(t.start, t.end)).join(" ");
				const ran = source.slice(words[i].start, words[words.length - 1].end);
				// An empty edit: the command stays as typed and only the note is added.
				edits.push({ start: words[i].start, end: words[i].start, text: "", note: b9("`" + ran + "`", "`trash " + raw + "`", "rm under " + folder + " runs directly"), b9: true });
				continue;
			}
			if (source !== top) {
				return destructive(
					"`" + cmd + "` inside `bash -c`, `eval` or `$(...)` with a target outside this linked worktree and temp dirs is blocked: " +
						label(targets[outside], resolved[outside]) + ". Run `trash <path>` as its own command instead (recoverable from the Trash).",
				);
			}
			// The trash script checks the cwd itself, as the shell sees it.
			edits.push(trashEdit(words, i, targets, source, fixed));
			continue;
		}
		const problem = fromStdin ? "(targets from xargs)" : remote ? remote.text : label(targets[outside], resolved[outside]);
		const alternative = fromStdin && (cmd === "rm" || cmd === "rmdir") ? "Use `xargs trash` instead" : "Use `trash <path>` instead";
		return destructive(
			"`" + cmd + "` with a target outside this linked worktree and temp dirs is blocked: " + problem +
				". " + alternative + " (recoverable from the Trash), or run it inside your own linked worktree.",
		);
	}
	return undefined;
}

const sq = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
const dq = (s: string) => '"' + s.replace(/["$`\\]/g, "\\$&") + '"';

/**
 * The bash script that runs instead of rm/rmdir. The outer shell expands the targets; the script
 * resolves each one (the path itself for a dir, else its parent dir plus the name, so a symlink
 * moves as a link) and refuses all of them when one is or holds a protected dir or the cwd.
 * $1 is 1 for rm -f, which skips missing paths like rm does.
 */
export function trashScript(guarded: string[]): string {
	return [
		"f=$1; shift; here=$(pwd -P); keep=()",
		'for p in "$@"; do',
		'  if [ ! -e "$p" ] && [ ! -L "$p" ]; then [ "$f" = 1 ] || keep+=("$p"); continue; fi',
		'  if [ -d "$p" ] && [ ! -L "$p" ]; then r=$(cd "$p" && pwd -P) || exit 1',
		'  else d=$(cd "$(dirname "$p")" && pwd -P) || exit 1; r=${d%/}/$(basename "$p"); fi',
		"  for g in " + [...guarded, "/"].map(dq).join(" ") + ' "$here"; do',
		'    case "$g/" in "${r%/}/"*) echo "shell-guard: refused to trash $p: $r is or holds $g (home, ~/Dev, ~/.pi, a temp root, / or the current dir). Name the exact files or subfolders." >&2; exit 1;; esac',
		"  done",
		'  keep+=("$p")',
		"done",
		'[ "${#keep[@]}" -eq 0 ] || exec trash "${keep[@]}"',
	].join("\n");
}

/** Replace rm/rmdir with the trash script; it runs as its own bash, so wrappers (VAR=, nohup) still apply. */
function trashEdit(words: Word[], i: number, targets: Word[], source: string, guarded: string[]): Edit {
	const end = words[words.length - 1].end;
	const raw = targets.map((t) => source.slice(t.start, t.end)).join(" ");
	const force = words.slice(i + 1, i + 1 + optionsEnd(words.slice(i + 1), 0)).some((w) => w.text === "--force" || /^-[A-Za-z]*f/.test(w.text));
	const before = source.slice(words[i].start, end);
	const text = "/bin/bash -c " + sq(trashScript(guarded)) + " shell-guard-trash " + (force ? "1" : "0") + " " + raw;
	const skip = force ? " for the paths that exist" : "";
	return {
		start: words[i].start,
		end,
		text,
		note: "`" + before + "` ran as `trash " + raw + "`" + skip + "; it refuses a target that resolves to or holds home, ~/Dev, ~/.pi, a temp root, / or the current dir.",
	};
}

export type Verdict =
	| { action: "allow" }
	| { action: "block"; finding: Finding }
	/** command: the text to run instead; note: one line per change, for the tool result. */
	| { action: "rewrite"; command: string; note: string };

const TIMEOUT_WORDS = new Set(["timeout", "gtimeout"]);
const DURATION = /^(\d+(?:\.\d+)?)[smhd]?$/;

const TIMEOUT_VALUED = new Set(["--signal", "--kill-after"]);
const TIMEOUT_FLAGS = new Set(["--preserve-status", "--foreground", "--verbose"]);
/**
 * The index of the duration word of a timeout whose options start at index i: GNU timeout's -s/--signal and
 * -k/--kill-after (with the value attached or as the next word), -f/--foreground, -p/--preserve-status,
 * -v/--verbose, short clusters and `--`. Undefined for any other option (--help, --version, unknown).
 */
function timeoutDuration(words: Word[], i: number): number | undefined {
	while (i < words.length) {
		const t = words[i].text;
		if (t === "--") return i + 1 < words.length ? i + 1 : undefined;
		if (!t.startsWith("-") || t === "-") return i;
		if (words[i].dynamic) return undefined;
		if (TIMEOUT_VALUED.has(t)) i += 2;
		else if (TIMEOUT_FLAGS.has(t) || /^--(?:signal|kill-after)=./.test(t)) i++;
		else {
			const m = /^-([fpv]*)([sk]?)(.*)$/.exec(t);
			if (!m || t.startsWith("--") || (!m[2] && m[3] !== "")) return undefined;
			i += m[2] && m[3] === "" ? 2 : 1;
		}
	}
	return undefined;
}
const SEARCH_TOOLS = new Set<string>(["fd", "rg", "find", ...GREPS]);

/**
 * Where the payload of `timeout [options] N cmd ...` as the whole command starts. The wrapper must be the first
 * word, with only the options timeoutDuration reads, a positive literal duration and nothing but spaces up to
 * cmd, and the command must be one simple command (no pipe, list, background job or newline). The guard checks
 * this payload as if typed alone and keeps the wrapper. Other timeout forms are not looked into (a search behind
 * timeout is, see destructiveIn), so their verdicts stay as they were.
 */
function timeoutPayload(command: string): number | undefined {
	const segments = parseSegments(command).filter((s) => s.source === command);
	const words = segments[0]?.words;
	if (segments.length !== 1 || !words || words.length < 3 || words[0].dynamic || !TIMEOUT_WORDS.has(base(words[0].text))) return undefined;
	if (command.slice(0, words[0].start).trim() !== "") return undefined;
	const d = timeoutDuration(words, 1);
	if (d === undefined || d + 1 >= words.length) return undefined;
	for (let k = 0; k <= d; k++) if (command.slice(words[k].end, words[k + 1].start).trim() !== "") return undefined;
	const m = words[d].dynamic ? null : DURATION.exec(words[d].text);
	if (!m || !(Number(m[1]) > 0)) return undefined;
	// After the last word only redirections (> f, 2>&1, &> f) may stand; quotes there are rejected too.
	const tail = command.slice(words[words.length - 1].end).replace(/[<>]&|&>/g, "");
	if (/[;&|()\n]/.test(tail)) return undefined;
	return words[d + 1].start;
}

/**
 * Check a bash command. Irreversible and unsafe forms block. rm/rmdir outside the worktree and
 * temp dirs become `trash`, and an exact GNU `sed -i` gains BSD's empty suffix, when the segment
 * is part of the top-level command text; nested forms still block with the fix.
 */
export function guard(command: string, cwd: string, home = currentHome(), temps = tempRoots(), artifacts: string[] = []): Verdict {
	const v = inspect(command, cwd, home, temps, artifacts);
	if (v.action !== "rewrite") return v;
	const notes = [...v.b9, ...(v.changed.length ? ["shell-guard changed this command: " + v.changed.join(" ")] : [])];
	return { action: "rewrite", command: v.command, note: notes.join(" ") };
}

/** guard() before the notes are joined: B9 sentences and other change notes. */
type Inspection =
	| { action: "allow" }
	| { action: "block"; finding: Finding }
	| { action: "rewrite"; command: string; b9: string[]; changed: string[] };

function inspect(command: string, cwd: Dir, home: string, temps: string[], artifacts: string[]): Inspection {
	const start = timeoutPayload(command);
	if (start !== undefined) {
		const inner = inspect(command.slice(start), cwd, home, temps, artifacts);
		return inner.action === "rewrite" ? { ...inner, command: command.slice(0, start) + inner.command } : inner;
	}
	const edits: Edit[] = [];
	const segments = parseSegments(command);
	for (const segment of segments) {
		const finding = checkSegment(segment);
		if (!finding) continue;
		if (finding.kind === "bsd-sed" && finding.exact && finding.at.source === command) {
			const { offset } = finding.at;
			edits.push({ start: offset, end: offset, text: " ''", note: b9("`" + finding.fix + "`", "`" + finding.segment + "`", "macOS sed needs an empty suffix after -i"), b9: true });
			continue;
		}
		return { action: "block", finding };
	}
	const finding = destructiveIn(segments, cwd, { home, temps: temps.map(canonical), artifacts: artifacts.map(canonical), vars: new Map() }, command, edits);
	if (finding) return { action: "block", finding };
	if (!edits.length) return { action: "allow" };
	let rewritten = command;
	for (const e of [...edits].sort((x, y) => y.start - x.start)) rewritten = rewritten.slice(0, e.start) + e.text + rewritten.slice(e.end);
	return { action: "rewrite", command: rewritten, b9: edits.filter((e) => e.b9).map((e) => e.note), changed: edits.filter((e) => !e.b9).map((e) => e.note) };
}

const SAFE_NAME = /^(?!\.\.?$)[\w.-]+$/;

/** The repository folder name of cwd (the main checkout for a worktree), else the cwd folder name. Same rule as child-ledger. */
function projectName(cwd: string): string {
	try {
		const common = execFileSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
		return basename(common) === ".git" ? basename(dirname(common)) : basename(common).replace(/\.git$/, "");
	} catch {
		return basename(cwd);
	}
}

/**
 * The session's artifact folders: ~/.pi/artifacts/<agent> for a child (PI_SUBAGENT_AGENT, as set by
 * pi-subagents), ~/.pi/artifacts/<project> for a parent session. A child without an agent type has none.
 */
export function artifactFolders(env: Record<string, string | undefined>, cwd: string, home: string): string[] {
	const agent = env.PI_SUBAGENT_AGENT?.trim();
	const name = agent || (env.PI_SUBAGENT_NAME ? undefined : projectName(cwd));
	return name && SAFE_NAME.test(name) ? [join(home, ".pi", "artifacts", name)] : [];
}

export function blockReason(finding: Finding, kind: SessionKind = "foreground"): string {
	if (finding.kind === "destructive") return finding.reason === PKILL_B8.foreground ? PKILL_B8[kind] : finding.reason;
	if (finding.kind === "wide-search") {
		const grep = GREPS.has(finding.tool);
		const hint = !finding.deep ? (grep ? GREP_HINT : SEARCH_HINT) : grep ? GREP_DEEP_HINT : /^(no depth limit|a depth limit|depth \d)/.test(finding.why) ? DEEP_HINT : DEEP_WIDEN_HINT;
		return `\`${finding.tool}\` would walk all of ${finding.root} (${finding.why}). ${hint}`;
	}
	return `macOS sed is BSD sed: it reads the word after \`-i\` as the backup suffix. Use \`${finding.fix}\`, or \`perl -pi -e\`.`;
}

// Notes, not blocks (owner decision 2026-11-24: no new shell-guard blocks). Each note is a line added to the
// tool result; the command runs unchanged. They replace AGENTS.md prose on background jobs and the devenv prefix.
/**
 * The kind of session for the note and block texts: "background" where the background-runs extension turned
 * hand-over on (docs/specs/background-runs.md: its session_start, under ctx.mode === "tui" and
 * PI_SUBAGENT_AUTO_EXIT not "1", noLaterTurn in extensions/background-runs/shared.ts, with its engine loaded),
 * "foreground" elsewhere (child agents closed at the end of their turn, print, json and rpc runs). One test: the
 * extension's own flag (liveEngine), the same one env-wrap's bash tool reads to hand a command over.
 */
export type SessionKind = "background" | "foreground";
export function sessionKind(handover: boolean = liveEngine() !== undefined): SessionKind {
	return handover ? "background" : "foreground";
}
export const JOB_TAIL = {
	background: "run it as its own bash call: it moves to the background after 30 s, or at once with `background: true`, and its end comes as a message; `jobs` lists and stops it.",
	foreground: "run it in the foreground with a `timeout`.",
} satisfies Record<SessionKind, string>;
const NOTE_BACKGROUND = (job: string, kind: SessionKind) =>
	"shell-guard note: `" + job + " &` runs in the background and nothing in this command waits for it; " + JOB_TAIL[kind];
/** Where background runs exist, the poll note names the way to wait for a result: jobs action wait (owner decision 2026-12-14). */
export const POLL_WAIT = " When the next step needs its result, wait with the jobs tool (action `wait`, id) instead of a loop.";
const NOTE_POLL = (loop: string, kind: SessionKind) => "shell-guard note: this `" + loop + "` loop sleeps to poll; " + JOB_TAIL[kind] + (kind === "background" ? POLL_WAIT : "");
/** Loop conditions that wait for a server to answer: it never ends, so a job's end does not fit there. */
const READINESS = new Set(["curl", "wget", "nc", "pg_isready", "redis-cli", "mysqladmin"]);
const NOTE_DEVENV = (prefix: string) =>
	"shell-guard note: `" + prefix + "` is not needed: bash calls already run in the worktree's direnv/devenv env (env-wrap, also after a literal cd). Run the command directly.";

/** The index of the command word after keywords, assignments and wrappers (nohup, env, timeout N, ...). */
function commandIndex(words: Word[]): number {
	let i = 0;
	while (i < words.length) {
		const w = words[i].text;
		const cmd = base(w);
		if (KEYWORDS.has(w) || w === "done" || ASSIGNMENT.test(w)) i++;
		else if (cmd === "nohup" || cmd === "exec" || cmd === "time" || cmd === "caffeinate" || cmd === "setsid") i = skipOptions(words, i + 1, new Set(["-a"]));
		else if (cmd === "sudo") i = skipOptions(words, i + 1, new Set(["-u", "-g"]));
		else if (cmd === "nice") i = skipOptions(words, i + 1, new Set(["-n"]));
		else if (TIMEOUT_WORDS.has(cmd)) i = skipOptions(words, i + 1, new Set(["-s", "-k", "--signal", "--kill-after"])) + 1;
		else if (cmd === "env") {
			i = skipOptions(words, i + 1, new Set(["-u", "-C"]));
			while (i < words.length && ASSIGNMENT.test(words[i].text)) i++;
		} else break;
	}
	return i;
}

/** The devenv prefix a command starts with: `devenv shell`, `direnv exec`, `nix develop -c` / `--command`. */
function devenvPrefix(words: Word[], i: number): string | undefined {
	const cmd = base(words[i]?.text ?? "");
	const next = words[i + 1]?.text;
	if (cmd === "devenv" && next === "shell") return "devenv shell";
	if (cmd === "direnv" && next === "exec") return "direnv exec";
	if (cmd === "nix" && next === "develop") {
		const flag = words.slice(i + 2).find((w) => w.text === "-c" || w.text === "--command");
		if (flag) return "nix develop " + flag.text;
	}
	return undefined;
}

/**
 * The notes for a command, read like a shell (parseSegments): (b) a job put in the background with `&` that no
 * later `wait` in the command collects; (c) a `while` or `until` loop that runs `sleep`, unless its condition reads input (`read`) or waits for a
 * server (READINESS); (d) a devenv/direnv/nix develop prefix, only where cwd has an .envrc for env-wrap to load.
 * The script of `sh -c` / `bash -c` is read the same way. kind: the text of (b) and (c) for that kind of session
 * (sessionKind).
 */
export function advice(command: string, cwd?: string, nesting = 0, kind: SessionKind = "foreground"): string[] {
	const notes: string[] = [];
	const add = (note: string) => {
		if (!notes.includes(note)) notes.push(note);
	};
	const segments = parseSegments(command);
	type Loop = { keyword: string; sleeps: boolean; exempt: boolean };
	const loops: Loop[] = [];
	const background: { index: number; job: string }[] = [];
	let lastWait = -1;
	const closeLoop = (loop: Loop) => {
		if (loop.sleeps && !loop.exempt) add(NOTE_POLL(loop.keyword, kind));
	};
	segments.forEach((segment, index) => {
		const { words, source } = segment;
		let opened: Loop | undefined;
		for (const w of words) {
			if (w.text === "while" || w.text === "until") loops.push((opened = { keyword: w.text, sleeps: false, exempt: false }));
			else if (w.text === "done") {
				const loop = loops.pop();
				if (loop) closeLoop(loop);
			} else if (!KEYWORDS.has(w.text)) break;
		}
		const i = commandIndex(words);
		const word = words[i];
		if (!word) return;
		const cmd = base(word.text);
		const args = words.slice(i + 1);
		if (opened && (cmd === "read" || READINESS.has(cmd))) opened.exempt = true;
		// A probe in the loop body (`while true; do curl ... && break; sleep 1; done`) waits for a server as well.
		if (READINESS.has(cmd)) for (const loop of loops) loop.exempt = true;
		if (cmd === "sleep") for (const loop of loops) loop.sleeps = true;
		if (cmd === "wait") lastWait = index;
		if (segment.op === "&" && !segment.arith) {
			background.push({ index, job: source.slice(words[0].start, words[words.length - 1].end) });
		}
		const prefix = devenvPrefix(words, i);
		if (prefix && cwd !== undefined && findEnvrc(cwd)) add(NOTE_DEVENV(prefix));
		if (SHELLS.has(cmd) && nesting < 4) {
			const flag = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a.text));
			const script = flag >= 0 ? args[flag + 1] : undefined;
			if (script && !script.dynamic) for (const note of advice(script.text, cwd, nesting + 1, kind)) add(note);
		}
	});
	for (const loop of loops.reverse()) closeLoop(loop);
	for (const { index, job } of background) if (index > lastWait) add(NOTE_BACKGROUND(job, kind));
	return notes;
}

const NOTE_PREFIX = "shell-guard note: ";
/** One line of a script's notes block: the start of the command (first line, at most 60 characters), then the note. */
export function scriptNoteLine(command: string, note: string): string {
	const lines = command.trim().split("\n");
	const first = lines[0].replace(/\s+/g, " ");
	const start = first.length > 60 ? first.slice(0, 60) + "…" : lines.length > 1 ? first + " …" : first;
	return "shell-guard note for `" + start + "`: " + (note.startsWith(NOTE_PREFIX) ? note.slice(NOTE_PREFIX.length) : note);
}

export default function shellGuard(pi: ExtensionAPI) {
	// tool_call may mutate event.input.command (pi docs/extensions.md, "#### tool_call"); the note
	// waits here until the matching tool_result, so the agent sees what ran.
	const notes = new Map<string, string[]>();
	// A call nested in a codemode script (pi docs/extensions.md, "Calling Other Tools": id <parent id>/<n>,
	// parentToolCallId set) reaches the model only through what the script returns, and scripts return
	// structuredContent.output. So its notes are also collected by the parent id and added as one text block
	// to the parent's own result at its tool_result (owner instruction 2026-12-14). pi raises that tool_result
	// also for a script that fails or hits its timeout_ms (the error comes back as a result); a call blocked or
	// aborted before it runs gets no tool_result, and its tool_execution_end drops what was collected.
	const commands = new Map<string, { command: string; parent: string }>();
	const scripts = new Map<string, Map<string, string>>();
	const folders = new Map<string, string[]>();
	pi.on("tool_call", (event, ctx) => {
		if (event.toolName !== "bash") return;
		const input = event.input as { command?: unknown };
		if (typeof input.command !== "string") return;
		const cwd = ctx?.cwd ?? process.cwd();
		const parent = (event as { parentToolCallId?: unknown }).parentToolCallId;
		if (typeof parent === "string" && parent) commands.set(event.toolCallId, { command: input.command, parent });
		const home = currentHome();
		let artifacts = folders.get(cwd);
		if (!artifacts) folders.set(cwd, (artifacts = artifactFolders(process.env, cwd, home)));
		const verdict = guard(input.command, cwd, home, tempRoots(), artifacts);
		// Read at each call: background-runs turns hand-over on in its session_start and off at shutdown.
		const kind = sessionKind();
		if (verdict.action === "block") return { block: true, reason: blockReason(verdict.finding, kind) };
		let advised: string[];
		try {
			advised = advice(input.command, cwd, 0, kind);
		} catch (err) {
			// A note never stops the command: the failure shows as a note of its own.
			advised = [`shell-guard note failed: ${err instanceof Error ? err.message : String(err)}`];
		}
		if (advised.length) notes.set(event.toolCallId, advised);
		if (verdict.action === "rewrite") {
			try {
				input.command = verdict.command;
			} catch {
				// A frozen input throws in strict mode; the check below turns it into a block with the corrected call.
			}
			if (input.command !== verdict.command) {
				return { block: true, reason: `shell-guard cannot change this tool call. Call bash again with command \`${verdict.command}\`.` };
			}
			notes.set(event.toolCallId, [verdict.note, ...advised]);
		}
		return undefined;
	});
	pi.on("tool_result", (event) => {
		const collected = scripts.get(event.toolCallId);
		scripts.delete(event.toolCallId);
		const nested = commands.get(event.toolCallId);
		commands.delete(event.toolCallId);
		const note = notes.get(event.toolCallId);
		notes.delete(event.toolCallId);
		if (note !== undefined && nested) {
			let lines = scripts.get(nested.parent);
			if (!lines) scripts.set(nested.parent, (lines = new Map()));
			// The same note once, with the first command that earned it.
			for (const text of note) if (!lines.has(text)) lines.set(text, scriptNoteLine(nested.command, text));
		}
		if (collected?.size) {
			// The script's own content and structuredContent stay as they are; the block comes last.
			const content = [...event.content, { type: "text" as const, text: [...collected.values()].join("\n") }];
			return event.structuredContent === undefined ? { content } : { content, structuredContent: event.structuredContent };
		}
		if (note === undefined) return;
		// Replacing content without structuredContent drops it (pi docs/extensions.md, tool_result),
		// and a codemode script then gets a string instead of the bash result object. A codemode script
		// reads a nested call from structuredContent, so the notes also go there, in a field of their own.
		const content = [...note.map((text) => ({ type: "text" as const, text })), ...event.content];
		const structured = event.structuredContent;
		if (structured === null || typeof structured !== "object" || Array.isArray(structured)) return { content, structuredContent: structured };
		return { content, structuredContent: { ...structured, shell_guard: note.join("\n") } };
	});
	// Every finalized call ends here, also one that was blocked or aborted and got no tool_result.
	pi.on("tool_execution_end", (event) => {
		notes.delete(event.toolCallId);
		commands.delete(event.toolCallId);
		scripts.delete(event.toolCallId);
	});
}
