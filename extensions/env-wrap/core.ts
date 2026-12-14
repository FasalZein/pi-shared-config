// env-wrap core: run each agent bash call in the direnv/devenv env of the
// worktree it runs in. pi bash calls are non-interactive, so direnv's prompt
// hook never fires. A plain `direnv exec <wt> <cmd>` costs ~0.75 s warm and
// 4-6 s cold per call, because devenv's direnvrc runs `devenv direnv-export` on
// every load. So this module caches the result of `direnv export json` per
// .envrc and reuses it while every file direnv watches is unchanged (direnv's
// own reload rule; the watch list includes .envrc, devenv.nix, devenv.yaml,
// devenv.lock, devenv.local.*, and direnv's allow/deny files). The
// nix-platform input rev is pinned in devenv.lock, so it is covered.
//
// Flow per call: prepare() finds the .envrc of the cwd and of every literal
// `cd <dir>` target in the command, and refreshes stale cache entries. spawn()
// then writes a per-call file (cd/pushd/popd hooks, the cached envs, notes, the
// cwd load) and puts only the line that sources it before the command, so the
// command line that ps shows stays short. A literal cd that prepare() could not resolve (a
// subshell, a dir the command creates) loads through `direnv export bash` in
// the shell. A computed cd (`cd "$X"` in a loop, `cd -`, popd, a pushd stack
// move) never runs direnv: apply-cached.ts applies a fresh cache entry, or the
// shell runs without that env and prints a note to use a literal path (owner
// rule 2026-11-17T13:33Z: devenv runs its enterShell tasks on every load,
// writing into the repo's .devenv). A cd is literal when its runtime argument
// equals the text of a literal cd/pushd word in the command (literalKeys).
//
// Limits: bash is the only supported shell. `git -C`, `pnpm --dir` and child
// shells do not switch env. A .envrc reached through a symlinked path loads
// through direnv after a literal cd, and after a computed cd only from a fresh
// cache entry. A computed cd to a value that a literal cd word of the same
// command also names counts as literal. Cache files hold the exported env (it can include
// .env secrets when a repo enables devenv dotenv), so they are mode 0600.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { inflateSync } from "node:zlib";
import { findEnvrc } from "../lib/env.ts";
import { parseSegments } from "../shell-guard.ts";
import { DIRENV_STATE_KEYS, holdSecretValues, SECRET_ENDINGS, type SecretNamePolicy, secretNamePolicy } from "./secrets.ts";

export type Env = Record<string, string | undefined>;
type Vars = Record<string, string | null>;

/** One cached `direnv export json` result for one .envrc. */
export type Entry = {
	version: 1;
	envrc: string;
	/** Files direnv watches (from DIRENV_WATCHES). */
	watches: string[];
	/** Stat signature of the watches; "" means: do not reuse. */
	sig: string;
	/** Base values the export was computed from (null = unset). */
	prev: Vars;
	/** Values to apply (null = unset). Empty when error is set. */
	next: Vars;
	/** The .envrc is blocked or failed: commands run without its env. */
	error?: string;
};

// direnv state variables. direnv keeps them out of DIRENV_DIFF.
// Printed with every "did not load" note: the agent reading it decides here.
const LOAD_FIX = "Fix devenv.nix only inside your assigned slice; otherwise report it.";
const STATE_KEYS = DIRENV_STATE_KEYS;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

// Secret filter, owner rule 2026-11-17T13:16Z:
// every agent bash call runs without secret env names (SecretNamePolicy in secrets.ts:
// a SECRET_ENDINGS ending or a name on the login secrets list, one rule per call), so
// a test or build log cannot print them. SECRET_KEEP is the only
// exception: the keys that a skill script or a pi started from bash reads.
// Add a name here only when such a reader needs it.
export const SECRET_KEEP = ["CONTEXT7_API_KEY", "EXA_API_KEY", "FIRECRAWL_API_KEY", "PI_IMAGEGEN_API_KEY", "TINYFISH_API_KEY", "YETA_API_KEY"] as const;
/**
 * The spawn env without secret names (same rule as __envwrap_secrets). The
 * shell starts without them, so the filter holds even when the per-call file
 * is missing or unreadable at run time; the shell scrub still runs after each
 * env switch, because an .envrc can export a secret name.
 */
const dropSecrets = (env: Env, policy: SecretNamePolicy): Env =>
	Object.fromEntries(Object.entries(env).filter(([k]) => !policy.isSecret(k) || (SECRET_KEEP as readonly string[]).includes(k)));

// cd/pushd/popd switch to the env of the nearest .envrc, as direnv's prompt
// hook does in an interactive shell. __envwrap_load (redefined per call)
// applies a prepared env. Any other .envrc loads through direnv when the switch
// is literal (__envwrap_lit=1: the cwd load, or __envwrap_islit, redefined per
// call, matched the cd/pushd argument); otherwise __envwrap_cached (defined per
// call) applies a fresh cache entry or prints a note. The unload of the previous
// env runs direnv from /, which evaluates no .envrc.
// __envwrap_bin (redefined per call when EnvWrap has a bin dir) runs after
// every switch, because the loaded env or the unload can drop that dir.
// __envwrap_secrets (secretsHook, defined per call with the current login
// secrets list) runs last, because an .envrc can export a secret name.
// Limit: it also drops such a name that the command itself exported before a cd.
const HOOK = [
	'__envwrap_load() { return 1; }',
	'__envwrap_islit() { return 1; }',
	'__envwrap_lit=0',
	// Same option skip as cdTargets; key "op" for a bare op, "op arg" otherwise.
	'__envwrap_mark() {',
	'  local op="$1" k; shift',
	'  while [ $# -gt 0 ]; do case "$1" in --) shift; break;; -?*) shift;; *) break;; esac; done',
	'  if [ $# -eq 0 ]; then k="$op"; else k="$op $1"; fi',
	'  if __envwrap_islit "$k"; then __envwrap_lit=1; else __envwrap_lit=0; fi',
	'}',
	'__envwrap_bin() { :; }',
	'__envwrap_switch() { __envwrap_env; __envwrap_bin; __envwrap_secrets; }',
	'__envwrap_env() {',
	'  local d="$PWD" rc=',
	'  while [ -n "$d" ]; do',
	'    if [ -f "$d/.envrc" ]; then rc="$d/.envrc"; break; fi',
	'    d="${d%/*}"',
	'  done',
	'  [ "$rc" = "${DIRENV_FILE-}" ] && return 0',
	'  if [ -n "${DIRENV_DIFF-}" ]; then eval "$(builtin cd / && DIRENV_LOG_FORMAT= direnv export bash)"; fi',
	'  [ -n "$rc" ] || return 0',
	'  __envwrap_load "$rc" && return 0',
	'  if [ "$__envwrap_lit" = 1 ]; then eval "$(DIRENV_LOG_FORMAT= direnv export bash)"; else __envwrap_cached "$rc"; fi',
	'  return 0',
	'}',
	'cd() { __envwrap_mark cd "$@"; builtin cd "$@" && __envwrap_switch; }',
	'pushd() { __envwrap_mark pushd "$@"; builtin pushd "$@" && __envwrap_switch; }',
	'popd() { __envwrap_lit=0; builtin popd "$@" && __envwrap_switch; }',
].join("\n");

/** Shell function that unsets every secret name (same rule as dropSecrets); listed names are plain identifiers, safe as case patterns. */
function secretsHook(listed: ReadonlySet<string>): string {
	const patterns = [...SECRET_ENDINGS.map((e) => "*" + e), ...[...listed].filter((n) => NAME.test(n))];
	return [
		"__envwrap_secrets() {",
		"  local n",
		"  for n in $(compgen -e); do",
		'    case "$n" in ' + SECRET_KEEP.join("|") + ") ;; " + patterns.join("|") + ') unset "$n" 2>/dev/null;; esac',
		"  done",
		"}",
	].join("\n");
}

/** Decode direnv's gzenv format (base64url of zlib-compressed JSON). */
function gzenv(value: string): unknown {
	return JSON.parse(inflateSync(Buffer.from(value, "base64url")).toString("utf8"));
}

/** The env before direnv: undo a DIRENV_DIFF that pi inherited from its shell. */
export function cleanBase(env: Env): Env {
	const out: Env = { ...env };
	if (env.DIRENV_DIFF) {
		try {
			const diff = gzenv(env.DIRENV_DIFF) as { p?: Record<string, string>; n?: Record<string, string> };
			const p = diff.p ?? {};
			for (const k of new Set([...Object.keys(p), ...Object.keys(diff.n ?? {})])) {
				if (Object.hasOwn(p, k)) out[k] = p[k];
				else delete out[k];
			}
		} catch {
			// Unreadable diff: keep the values, drop only the state keys.
		}
	}
	for (const k of STATE_KEYS) delete out[k];
	return out;
}

const isDir = (p: string) => {
	try {
		return statSync(p).isDirectory();
	} catch {
		return false;
	}
};

export { findEnvrc };

const SKIP = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}", "builtin", "command"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// A word with a variable, command substitution or glob is not a literal path.
const DYNAMIC = /[$`*?[]/;

/** Existing directories named by literal cd/pushd words, resolved in order. */
export function cdTargets(command: string, cwd: string, home: string): string[] {
	const out: string[] = [];
	let dir = cwd;
	for (const { words } of parseSegments(command)) {
		let i = 0;
		while (i < words.length && (SKIP.has(words[i].text) || ASSIGNMENT.test(words[i].text))) i++;
		if (words[i]?.text !== "cd" && words[i]?.text !== "pushd") continue;
		let j = i + 1;
		while (j < words.length && words[j].text.startsWith("-") && words[j].text !== "-") {
			if (words[j++].text === "--") break;
		}
		let arg = words[j]?.text ?? home;
		if (arg === "-" || DYNAMIC.test(arg)) continue;
		if (arg === "~" || arg.startsWith("~/")) arg = home + arg.slice(1);
		else if (arg.startsWith("~")) continue;
		const target = resolve(dir, arg);
		if (!isDir(target)) continue;
		dir = target;
		out.push(target);
	}
	return out;
}

/**
 * Runtime keys ("cd", "cd <arg>", "pushd <arg>") of the literal cd/pushd words
 * in a command, without resolving them, so a target that prepare() cannot see
 * still counts as literal. A bare pushd, `cd -` and pushd +N/-N move through
 * the dir stack: computed.
 */
export function literalKeys(command: string, home: string): string[] {
	const out = new Set<string>();
	for (const { words } of parseSegments(command)) {
		let i = 0;
		while (i < words.length && (SKIP.has(words[i].text) || ASSIGNMENT.test(words[i].text))) i++;
		const op = words[i]?.text;
		if (op !== "cd" && op !== "pushd") continue;
		let j = i + 1;
		while (j < words.length && words[j].text.startsWith("-") && words[j].text !== "-") {
			if (words[j++].text === "--") break;
		}
		const word = words[j];
		if (!word) {
			if (op === "cd") out.add("cd");
			continue;
		}
		let arg = word.text;
		if (arg === "-" || word.dynamic || DYNAMIC.test(arg) || (op === "pushd" && /^[+-]\d+$/.test(arg))) continue;
		if (arg === "~" || arg.startsWith("~/")) arg = home + arg.slice(1);
		else if (arg.startsWith("~")) continue;
		out.add(op + " " + arg);
	}
	return [...out];
}

function statSig(paths: string[]): string {
	return paths
		.map((p) => {
			try {
				const s = statSync(p, { bigint: true });
				return [p, s.size, s.mtimeNs, s.ctimeNs].join("\0");
			} catch {
				return p + "\0-";
			}
		})
		.join("\n");
}

/**
 * Shell function that puts dirs first on PATH, in order, each exactly once. pi
 * prepends its bin dir to the spawn env, but cleanBase restores the pre-direnv
 * PATH (which can lack it) and an .envrc can replace PATH. pi's design puts the
 * dir first, so its tools (wt, proto-serve) win over same-named tools from a devenv.
 * The agent-only dir (agent-path: the grep swap) goes before it; it is on no
 * PATH but agents' bash calls.
 */
function binHook(dirs: string[]): string {
	return [
		"__envwrap_bin() {",
		'  local p=":${PATH-}:" b',
		"  for b in " + dirs.map(q).join(" ") + "; do",
		'    while [[ "$p" == *":$b:"* ]]; do p="${p//":$b:"/:}"; done',
		"  done",
		'  p="${p#:}"; p="${p%:}"',
		'  export PATH=' + q(dirs.join(":")) + '"${p:+:$p}"',
		"}",
	].join("\n");
}

/**
 * Shell function for a .envrc that prepare() did not see: run apply-cached.ts
 * with the shell's current env and eval its output (exports, or nothing).
 */
function cachedHook(stateDir: string): string {
	const helper = join(dirname(fileURLToPath(import.meta.url)), "apply-cached.ts");
	return ["__envwrap_cached() {", "  local s", '  s="$(' + [process.execPath, helper, stateDir].map(q).join(" ") + ' "$1")" && eval "$s"', "}"].join("\n");
}

const exportLines = (e: Entry) =>
	Object.entries(e.next)
		.filter(([k]) => NAME.test(k))
		.map(([k, v]) => (v === null ? "unset " + k : "export " + k + "=" + q(v)));

const cachedFailNote = (rc: string) =>
	"env-wrap: " + rc + " did not load (cached result); this command runs without its env. To see the error: direnv exec " + dirname(rc) + " true. " + LOAD_FIX;

const prevMatches = (e: Entry, base: Env) => Object.entries(e.prev).every(([k, v]) => (base[k] ?? null) === v);

type Run = { code: number | null; stdout: string; stderr: string; spawnError?: string };

function runCmd(bin: string, args: string[], cwd: string, env: Env, signal: AbortSignal): Promise<Run> {
	return new Promise((done) => {
		let stdout = "";
		let stderr = "";
		const child = spawn(bin, args, { cwd, env: env as NodeJS.ProcessEnv, signal, stdio: ["ignore", "pipe", "pipe"] });
		child.stdout.on("data", (b) => (stdout += b));
		child.stderr.on("data", (b) => (stderr += b));
		child.on("error", (err) => done({ code: null, stdout, stderr, spawnError: err.message }));
		child.on("close", (code) => done({ code, stdout, stderr }));
	});
}

export type PrepareOptions = { signal?: AbortSignal; timeoutSeconds?: number };

/** The part of `direnv status --json` this module reads. */
type DirenvStatus = { state?: { foundRC?: { path?: string; allowed?: number } | null } };

export type Prepared = {
	/** Build the command and env for the spawn. env is pi's real spawn env. */
	spawn(command: string, env: Env): { command: string; env: Env };
	/** Remove the per-call file. */
	cleanup(): void;
};

export class EnvWrap {
	readonly stateDir: string;
	readonly direnv: string;
	readonly home: string;
	/** A dir every command gets first on PATH, exactly once (pi's agent bin). */
	readonly bin?: string;
	/** A dir only agents' bash calls get, first on PATH before bin, exactly once. */
	readonly agentPath?: string;
	private memory = new Map<string, Entry>();
	private calls = 0;

	constructor(opts: { stateDir: string; direnv?: string; home?: string; bin?: string; agentPath?: string }) {
		this.stateDir = opts.stateDir;
		this.direnv = opts.direnv ?? "direnv";
		this.home = opts.home ?? process.env.HOME ?? "/";
		this.bin = opts.bin;
		this.agentPath = opts.agentPath;
	}

	/**
	 * For a computed cd target: the shell lines that apply a fresh disk cache
	 * entry, or a note when there is none. Never runs direnv.
	 */
	cached(envrc: string, base: Env): { script: string } | { note: string } {
		const e = this.readDisk(envrc);
		if (!this.fresh(e, cleanBase(base))) {
			const dir = dirname(envrc);
			return { note: "env-wrap: " + dir + ": computed cd target, its env is not loaded (no fresh cache entry). Use a literal path: cd " + dir };
		}
		if (e.error) return { note: cachedFailNote(envrc) };
		return { script: exportLines(e).join("\n") };
	}

	private cacheFile(envrc: string) {
		return join(this.stateDir, "cache", createHash("sha256").update(envrc).digest("hex") + ".json");
	}

	private fresh(e: Entry | undefined, base: Env): e is Entry {
		return !!e && e.version === 1 && e.sig !== "" && prevMatches(e, base) && statSig(e.watches) === e.sig;
	}

	private readDisk(envrc: string): Entry | undefined {
		try {
			return JSON.parse(readFileSync(this.cacheFile(envrc), "utf8")) as Entry;
		} catch {
			return undefined;
		}
	}

	private writeDisk(e: Entry) {
		const file = this.cacheFile(e.envrc);
		mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
		const tmp = file + "." + process.pid + "." + randomBytes(4).toString("hex") + ".tmp";
		writeFileSync(tmp, JSON.stringify(e), { mode: 0o600 });
		renameSync(tmp, file);
	}

	/** Run direnv export json for one .envrc and record the result. */
	private async refresh(envrc: string, base: Env, signal: AbortSignal): Promise<Entry> {
		const r = await runCmd(this.direnv, ["export", "json"], dirname(envrc), { ...base, DIRENV_LOG_FORMAT: "" }, signal);
		let out: Vars = {};
		try {
			out = r.stdout.trim() ? (JSON.parse(r.stdout) as Vars) : {};
		} catch {
			out = {};
		}
		let watches: string[] = [];
		let sig = "";
		try {
			const list = gzenv(out.DIRENV_WATCHES ?? "") as { path: string; modtime: number; exists: boolean }[];
			watches = list.map((w) => w.path);
			sig = statSig(watches);
			// A watch that changed while direnv ran: use the result once, do not cache it.
			const changed = list.some((w) => {
				try {
					const s = statSync(w.path, { bigint: true });
					return !w.exists || Number(s.mtimeNs / 1_000_000_000n) !== w.modtime;
				} catch {
					return w.exists;
				}
			});
			if (changed) sig = "";
		} catch {
			sig = "";
		}
		const failed = r.code !== 0;
		const error = r.spawnError
			? "cannot run " + this.direnv + ": " + r.spawnError
			: failed
				? stripVTControlCharacters(r.stderr).trim() || "direnv exited " + r.code
				: undefined;
		// A blocked .envrc is checked again on every call: the main checkout's
		// approval can change without any watched file changing.
		if (error?.includes("is blocked")) sig = "";
		// A failed load records only the state keys, so it is not retried until a watch changes.
		holdSecretValues(out, envrc);
		const next: Vars = failed ? {} : out;
		const prev: Vars = {};
		for (const k of Object.keys(out)) prev[k] = base[k] ?? null;
		const entry: Entry = { version: 1, envrc, watches, sig, prev, next };
		if (error) entry.error = error;
		if (sig !== "" && !r.spawnError && !signal.aborted) this.writeDisk(entry);
		return entry;
	}

	/**
	 * Owner decision 2026-10-23: a linked worktree inherits the trust of its
	 * repo's main checkout. Allow its .envrc when the main checkout has the same
	 * .envrc at the same path and direnv reports that one as allowed.
	 * Returns why it did not allow, or "" after a successful direnv allow.
	 */
	private async allowFromMain(envrc: string, base: Env, signal: AbortSignal): Promise<string> {
		const dir = dirname(envrc);
		const git = await runCmd("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], dir, base, signal);
		if (git.code !== 0) return "it is not in a git checkout";
		const [common, top] = git.stdout.trim().split("\n");
		if (basename(common) !== ".git") return "its repo has no main checkout";
		const main = dirname(common);
		if (main === top) return "this is the repo's main checkout";
		const mainRc = join(main, relative(top, envrc));
		let same: boolean;
		try {
			same = readFileSync(mainRc, "utf8") === readFileSync(envrc, "utf8");
		} catch {
			return "the main checkout has no " + mainRc;
		}
		if (!same) return "it differs from " + mainRc;
		const status = await runCmd(this.direnv, ["status", "--json"], dirname(mainRc), base, signal);
		let allowed = false;
		try {
			const found = (JSON.parse(status.stdout) as DirenvStatus).state?.foundRC;
			// direnv AllowStatus: 0 = allowed, 1 = not allowed, 2 = denied.
			allowed = found?.path === mainRc && found.allowed === 0;
		} catch {
			allowed = false;
		}
		if (!allowed) return mainRc + " is not allowed either";
		const allow = await runCmd(this.direnv, ["allow", dir], dir, base, signal);
		return allow.code === 0 ? "" : "direnv allow failed: " + stripVTControlCharacters(allow.stderr).trim();
	}

	private async entry(envrc: string, base: Env, opts: PrepareOptions): Promise<{ entry: Entry; refreshed: boolean; note?: string }> {
		const mem = this.memory.get(envrc);
		// Every selected env, warm or cold, is held in this (the pi) process; each scrub picks its secret
		// values under the list of that moment (secrets.ts). The computed-cd helper reads cache files only.
		if (this.fresh(mem, base)) {
			holdSecretValues(mem.next, envrc);
			return { entry: mem, refreshed: false };
		}
		const disk = this.readDisk(envrc);
		if (this.fresh(disk, base)) {
			holdSecretValues(disk.next, envrc);
			this.memory.set(envrc, disk);
			return { entry: disk, refreshed: false };
		}
		const limits = [opts.signal, opts.timeoutSeconds ? AbortSignal.timeout(opts.timeoutSeconds * 1000) : undefined];
		const signal = AbortSignal.any(limits.filter((s): s is AbortSignal => !!s));
		let entry = await this.refresh(envrc, base, signal);
		let note: string | undefined;
		if (entry.error?.includes("is blocked")) {
			const reason = await this.allowFromMain(envrc, base, signal);
			if (reason) {
				note = "env-wrap: " + envrc + " is not allowed (" + reason + "), so this command runs without its env. Report this: the owner approves a repo's .envrc.";
			} else {
				entry = await this.refresh(envrc, base, signal);
			}
		}
		this.memory.set(envrc, entry);
		return { entry, refreshed: true, note };
	}

	async prepare(cwd: string, command: string, base: Env, opts: PrepareOptions = {}): Promise<Prepared> {
		// One secret-name rule for this call: the spawn env filter and the shell unset list agree.
		const policy = secretNamePolicy();
		const clean = cleanBase(base);
		const rcs = new Set<string>();
		for (const dir of [cwd, ...cdTargets(command, cwd, this.home)]) {
			const rc = findEnvrc(dir);
			if (rc) rcs.add(rc);
		}
		const notes: string[] = [];
		const entries: Entry[] = [];
		for (const rc of rcs) {
			try {
				const { entry, refreshed, note } = await this.entry(rc, clean, opts);
				entries.push(entry);
				if (note) notes.push(note);
				if (entry.error && !entry.error.includes("is blocked")) {
					notes.push(
						refreshed
							? "env-wrap: " + rc + " did not load; this command runs without its env:\n" + entry.error.trimEnd() + "\n" + LOAD_FIX
							: cachedFailNote(rc),
					);
				}
			} catch (err) {
				notes.push("env-wrap: " + rc + " did not load: " + (err instanceof Error ? err.message : String(err)) + "\n" + LOAD_FIX);
			}
		}
		let file: string | undefined;
		return {
			spawn: (cmd, env) => {
				const real = cleanBase(env);
				const branches: string[] = [];
				for (const e of entries) {
					if (e.error) {
						branches.push(q(e.envrc) + ") return 0;;");
					} else if (!prevMatches(e, real)) {
						// No branch: the cwd load and a literal cd load it through direnv; a computed cd follows the cache rule.
						notes.push("env-wrap: the spawn env differs from the cached base for " + e.envrc + "; loading it through direnv");
					} else {
						branches.push(q(e.envrc) + ")\n" + exportLines(e).join("\n") + "\n;;");
					}
				}
				const parts = [HOOK, secretsHook(policy.listed), cachedHook(this.stateDir)];
				// From cmd, not prepare's command: a shellCommandPrefix can add a literal cd.
				const keys = literalKeys(cmd, this.home);
				if (keys.length) parts.push('__envwrap_islit() { case "$1" in ' + keys.map(q).join("|") + ") return 0;; esac; return 1; }");
				const first = [this.agentPath, this.bin].filter((d): d is string => !!d);
				if (first.length) parts.push(binHook(first));
				if (branches.length) parts.push('__envwrap_load() {\ncase "$1" in\n' + branches.join("\n") + "\n*) return 1;;\nesac\n}");
				if (notes.length) parts.push("printf '%s\\n' " + notes.map(q).join(" ") + " >&2");
				parts.push("__envwrap_lit=1", "__envwrap_switch");
				const script = parts.join("\n") + "\n";
				// The script holds env values and captured error text: it goes to the file only, never into the command
				// argument (ps shows that to every process). The spawn env is filtered, so a missing file cannot leak a
				// secret name either.
				const safe = dropSecrets(real, policy);
				try {
					const dir = join(this.stateDir, "run");
					mkdirSync(dir, { recursive: true, mode: 0o700 });
					file = join(dir, process.pid + "-" + ++this.calls + "-" + randomBytes(4).toString("hex") + ".sh");
					writeFileSync(file, script, { mode: 0o600 });
				} catch {
					// Not writable: run without the env (a partial file is removed at cleanup).
					return { command: "echo 'env-wrap: cannot write the per-call file; this command runs without its env' >&2\n" + cmd, env: safe };
				}
				// When the file cannot be read, bash names it on stderr and the command runs without its env.
				return { command: ". " + q(file) + " || echo 'env-wrap: env not loaded' >&2\n" + cmd, env: safe };
			},
			cleanup: () => {
				// Best effort: a removal failure never replaces the command's result.
				try {
					if (file) rmSync(file, { force: true });
				} catch {
					// the file stays (mode 600)
				}
			},
		};
	}
}
