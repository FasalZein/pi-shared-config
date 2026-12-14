/**
 * Secret names, secret values and the value scrub of tool results.
 *
 * Incident 2026-11-24T12:19:02Z: `pgrep -fl` on macOS printed the env of pi
 * processes, secret values included, into a tool result. The scrub works on
 * values, not on name patterns: a value is secret when a variable with a
 * secret name holds it, in the pi process env or in an .envrc env that
 * env-wrap loaded (holdSecretValues). Every exact occurrence
 * of such a value is replaced, in any surrounding text; text with none of the
 * values comes back unchanged. SECRET_KEEP (core.ts) only decides what a bash
 * call may read; its values are scrubbed like the others.
 *
 * A name is secret when it ends in one of SECRET_ENDINGS or is on the login
 * secrets list (secretNamesFile: every name on it, whatever its ending).
 * SecretNamePolicy is the one rule, one immutable revision per operation (a
 * spawn, a tool result): env-wrap drops such names from the env of agent bash
 * calls (core.ts) and the scrub collects their values here.
 */

import { spawn } from "node:child_process";
import { type BigIntStats, closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";

export const SECRET_ENDINGS = ["_API_KEY", "_TOKEN", "_SECRET", "_PASSWORD"] as const;

const NAME_TEST = new RegExp("(?:" + SECRET_ENDINGS.join("|") + ")$");

/** The env variable that names another list file (tests). */
export const SECRET_NAMES_FILE_VAR = "PI_SECRET_NAMES_FILE";

/**
 * The login secrets list: an env file whose lines are NAME=<reference> (references,
 * never values), so reading it loads no secret value. PI_SECRET_NAMES_FILE names it;
 * without one, only the SECRET_ENDINGS rule applies.
 */
export const secretNamesFile = (): string => process.env[SECRET_NAMES_FILE_VAR] || "";

/** Names a list never makes secret: dropping them from agent bash would break the shell and command lookup. */
export const NEVER_SECRET_NAMES: readonly string[] = ["PATH", "HOME", "SHELL", "USER", "TMPDIR"];

/** The assigned names in an env file's text; values are never kept. */
export function parseSecretNames(text: string): string[] {
	const names: string[] = [];
	for (const m of text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)=/gm)) names.push(m[1]);
	return names;
}

/** One immutable revision of the secret-name rule: a SECRET_ENDINGS ending, or a listed name (NEVER_SECRET_NAMES excepted). */
export class SecretNamePolicy {
	readonly listed: ReadonlySet<string>;
	constructor(listed: Iterable<string>) {
		const names = new Set(listed);
		for (const n of NEVER_SECRET_NAMES) names.delete(n);
		this.listed = names;
	}
	isSecret(name: string): boolean {
		return NAME_TEST.test(name) || this.listed.has(name);
	}
}

/** The rule without a list: a missing or unreadable list file. */
export const ENDINGS_ONLY = new SecretNamePolicy([]);

const revision = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
let policyCache: { key: string; policy: SecretNamePolicy } | undefined;

/** The rule from one read of the list file; stable: its revision did not change during the read. */
export type PolicyRead = { policy: SecretNamePolicy; stable: boolean };

/** One read through one descriptor. */
function readPolicy(file: string): PolicyRead {
	let fd: number;
	try {
		// O_NONBLOCK: a FIFO at the path must not block pi; it fails the isFile check below.
		fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
	} catch {
		// Missing, or no read access now (also for a file read before): the endings rule.
		return { policy: ENDINGS_ONLY, stable: true };
	}
	try {
		const before = fstatSync(fd, { bigint: true });
		if (!before.isFile()) return { policy: ENDINGS_ONLY, stable: true };
		const key = file + "\0" + revision(before);
		if (policyCache?.key === key) return { policy: policyCache.policy, stable: true };
		const policy = new SecretNamePolicy(parseSecretNames(readFileSync(fd, "utf8")));
		const stable = revision(fstatSync(fd, { bigint: true })) === revision(before);
		if (stable) policyCache = { key, policy };
		return { policy, stable };
	} catch {
		// A read error on an open file: the endings rule for this operation, nothing cached.
		return { policy: ENDINGS_ONLY, stable: false };
	} finally {
		closeSync(fd);
	}
}

/**
 * The rule now, for one operation: the list file is opened once, and its
 * cached names are reused only for the same device, inode, size, mtime and
 * ctime of the open descriptor. Only a read during which that revision did not
 * change is used and cached; a changing file is read up to three times, and
 * when no read was stable the operation gets ENDINGS_ONLY, as for a missing or
 * unreadable file (no error). read: the single-read step (tests replace it).
 */
export function secretNamePolicy(file: string = secretNamesFile(), read: (file: string) => PolicyRead = readPolicy): SecretNamePolicy {
	for (let attempt = 0; attempt < 3; attempt++) {
		const r = read(file);
		if (r.stable) return r.policy;
	}
	return ENDINGS_ONLY;
}

/** True for a secret name under the given rule (default: the rule now). */
export const isSecretName = (name: string, policy: SecretNamePolicy = secretNamePolicy()): boolean => policy.isSecret(name);

/**
 * A value shorter than this is never replaced. Derivation (2026-11-24, real
 * values measured by length and corpus hit count only, never printed: 6 values
 * from the agent bash env, 2 env-wrap cache entries, 943 .env/.envrc files
 * under ~/Dev and ~/Worktrees; corpus: 303 MB of tracked text in 41 repos):
 * every secret-named value of 8 characters or less occurs in ordinary text
 * 223 to 14,756 times (dev defaults and placeholders), while every value of
 * 9 characters or more occurs at most 9 times. Replacing the short ones would
 * rewrite ordinary output; they also are not secrets in practice.
 */
export const MIN_SECRET_CHARS = 9;

type Pairs = Iterable<readonly [string, string | null | undefined]>;

/** Secret value -> one name that holds it, under one name rule. Built only through SecretValues.withPolicy, so the name and length rules always hold. */
export class SecretValues {
	readonly byValue: ReadonlyMap<string, string>;
	/** The name rule the values were chosen by; the listing-failed scrub uses it too. */
	readonly policy: SecretNamePolicy;
	private constructor(byValue: ReadonlyMap<string, string>, policy: SecretNamePolicy) {
		this.byValue = byValue;
		this.policy = policy;
	}

	/** withPolicy under the rule now. */
	static from(...sources: Pairs[]): SecretValues {
		return SecretValues.withPolicy(secretNamePolicy(), ...sources);
	}

	/**
	 * The secret values among these (name, value) pairs: secret names only,
	 * values of at least MIN_SECRET_CHARS. A comma-separated value (a list of
	 * keys, as EXA_API_KEY holds) also adds each element that meets the length.
	 */
	static withPolicy(policy: SecretNamePolicy, ...sources: Pairs[]): SecretValues {
		const out = new Map<string, string>();
		const add = (value: string, name: string) => {
			if (value.length >= MIN_SECRET_CHARS && !out.has(value)) out.set(value, name);
		};
		for (const pairs of sources)
			for (const [name, value] of pairs) {
				if (value == null || !policy.isSecret(name)) continue;
				add(value, name);
				if (value.includes(",")) for (const part of value.split(",")) add(part.trim(), name);
			}
		return new SecretValues(out, policy);
	}
}

export const secretValuesFrom = SecretValues.from;

/** direnv's own state variables: they change on every load and hold no secret. */
export const DIRENV_STATE_KEYS: readonly string[] = ["DIRENV_DIR", "DIRENV_FILE", "DIRENV_DIFF", "DIRENV_WATCHES"];
const NOT_HELD = new Set([...NEVER_SECRET_NAMES, ...DIRENV_STATE_KEYS]);

/** The most .envrc files whose values are held; the least recently held goes first. */
export const MAX_HELD_ENVRCS = 64;

/** One loaded env of one .envrc: name -> value, null values and NOT_HELD names left out. */
type Generation = ReadonlyMap<string, string>;
type HeldEnv = { current: Generation; previous?: Generation };

// The held envs, per .envrc, in the order they were last held. On globalThis
// because pi can load env-wrap and base64-scrub as separate module instances
// of this file.
const HELD = Symbol.for("pi-agent/env-wrap/held-envs");
const held = (): Map<string, HeldEnv> => {
	const g = globalThis as { [HELD]?: Map<string, HeldEnv> };
	g[HELD] ??= new Map();
	return g[HELD];
};

const sameGeneration = (a: Generation, b: Generation) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/**
 * env-wrap calls this with every env it selects for an .envrc (memory, disk or
 * direnv). Each scrub picks the secret pairs under its own name rule, so a list
 * change counts for an env loaded before it, warm or cold alike.
 *
 * Lifetime, per .envrc (source): the same env again changes nothing. A
 * different env becomes current and the old current stays as previous, so the
 * output of a command that started under it is still covered; the one before
 * is dropped. An unload (the env now empty, or a name unset) is such a change;
 * a second empty load drops the previous env too. At most MAX_HELD_ENVRCS
 * .envrc files are held. PATH, HOME, SHELL, USER, TMPDIR and direnv's state
 * keys are never held.
 */
export function holdSecretValues(vars: Record<string, string | null>, source = ""): void {
	const next = new Map<string, string>();
	for (const [name, value] of Object.entries(vars)) if (value != null && !NOT_HELD.has(name)) next.set(name, value);
	const all = held();
	const before = all.get(source);
	all.delete(source);
	let entry: HeldEnv;
	if (!before) entry = { current: next };
	else if (!sameGeneration(before.current, next)) entry = { current: next, previous: before.current };
	else entry = next.size === 0 ? { current: next } : before;
	all.set(source, entry);
	for (const oldest of all.keys()) {
		if (all.size <= MAX_HELD_ENVRCS) break;
		all.delete(oldest);
	}
}

function* heldPairs(): Iterable<readonly [string, string]> {
	for (const { current, previous } of held().values()) {
		yield* current;
		if (previous) yield* previous;
	}
}

/** The number of held (name, value) pairs, every generation counted. */
export const heldPairCount = (): number => [...heldPairs()].length;

/** The secret values to scrub under this rule: the pi process env, the held .envrc values, and any extra pairs (a process listing). */
export const secretValuesFor = (policy: SecretNamePolicy, env: Record<string, string | undefined> = process.env, ...extra: Pairs[]): SecretValues =>
	SecretValues.withPolicy(policy, Object.entries(env), heldPairs(), ...extra);

/** secretValuesFor under the rule now. */
export const currentSecretValues = (env: Record<string, string | undefined> = process.env, ...extra: Pairs[]): SecretValues =>
	secretValuesFor(secretNamePolicy(), env, ...extra);

// A candidate assignment: a whole word of name characters, then "=". The name rule decides the rest.
const ASSIGNMENT_NAME = "(?<![A-Za-z0-9_])([A-Za-z0-9_]+)=";
const VALUE = /\S+/y;

/** True when the text holds a secret-style assignment (NAME_TOKEN=..., or a listed name): it may show the env of another process. */
export function hasSecretAssignment(text: string, policy: SecretNamePolicy = secretNamePolicy()): boolean {
	for (const m of text.matchAll(new RegExp(ASSIGNMENT_NAME, "g"))) if (policy.isSecret(m[1])) return true;
	return false;
}

/**
 * The fallback when the process listing failed: the value of every
 * secret-style assignment (up to the next whitespace) of at least
 * MIN_SECRET_CHARS becomes "[redacted <NAME>]". Scanning goes on after a
 * secret assignment's value, and right after the "=" of any other one.
 */
export function scrubAssignments(text: string, policy: SecretNamePolicy = secretNamePolicy()): string {
	const re = new RegExp(ASSIGNMENT_NAME, "g");
	let out = "";
	let done = 0;
	for (let m = re.exec(text); m; m = re.exec(text)) {
		if (!policy.isSecret(m[1])) continue;
		VALUE.lastIndex = re.lastIndex;
		const value = VALUE.exec(text)?.[0] ?? "";
		if (value.length >= MIN_SECRET_CHARS) {
			out += text.slice(done, re.lastIndex) + placeholder(m[1]);
			done = re.lastIndex + value.length;
		}
		re.lastIndex += value.length;
	}
	return done === 0 ? text : out + text.slice(done);
}

/** NAME=value pairs with a secret name in a process-environment listing (one process per line, words split by whitespace). */
export function parseEnvListing(listing: string, policy: SecretNamePolicy = secretNamePolicy()): [string, string][] {
	const out: [string, string][] = [];
	for (const m of listing.matchAll(/(?<!\S)([A-Za-z_][A-Za-z0-9_]*)=(\S+)/g)) if (policy.isSecret(m[1])) out.push([m[1], m[2]]);
	return out;
}

/** The command that lists the environment of every process of this user. */
export const PROCESS_LISTING: readonly string[] = ["ps", "-Eww", "-x", "-o", "command="];

/**
 * The secret-named (name, value) pairs of all processes of this user, from one
 * run of `command` (macOS: `ps -Eww -x`, which prints each process's
 * environment after its arguments). Rejects when the command cannot run or
 * exits non-zero. Other platforms: macOS's ps form does not exist there (Linux
 * procps has no -E), so this rejects with "no process-environment listing on
 * <platform>"; the scrub then takes its listing-failed path (assignment values
 * replaced by name, plus a note) and still replaces every known value.
 * A value that holds whitespace is learned only up to the first whitespace.
 */
export function listProcessEnvs(command: readonly string[] = PROCESS_LISTING, policy: SecretNamePolicy = secretNamePolicy()): Promise<[string, string][]> {
	if (process.platform !== "darwin" && command === PROCESS_LISTING)
		return Promise.reject(new Error("no process-environment listing on " + process.platform));
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		const child = spawn(command[0], command.slice(1), { stdio: ["ignore", "pipe", "ignore"] });
		child.stdout.on("data", (c: Buffer) => chunks.push(c));
		child.on("error", reject);
		child.on("close", (code, signal) => {
			if (code === 0) resolve(parseEnvListing(Buffer.concat(chunks).toString("utf8"), policy));
			else reject(new Error(command.join(" ") + " exited " + (code ?? signal)));
		});
	});
}

const placeholder = (name: string) => "[redacted " + name + "]";
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The forms of a value to search for: the value itself, its JSON string
 * escaping one and two levels deep, and its URL encoding (each only when it
 * differs from the value).
 */
function forms(value: string): string[] {
	const json = JSON.stringify(value).slice(1, -1);
	return [...new Set([value, json, JSON.stringify(json).slice(1, -1), encodeURIComponent(value)])];
}

type Matcher = { needles: string[]; re: RegExp; nameOf: Map<string, string> };
let cache: { key: string; matcher: Matcher } | undefined;

function matcherFor(values: SecretValues): Matcher {
	const key = [...values.byValue].map(([v, n]) => n + "\0" + v).join("\0\0");
	if (cache?.key === key) return cache.matcher;
	const nameOf = new Map<string, string>();
	for (const [value, name] of values.byValue) for (const f of forms(value)) if (!nameOf.has(f)) nameOf.set(f, name);
	// Longest first, so a value that contains another one is replaced whole.
	const needles = [...nameOf.keys()].sort((a, b) => b.length - a.length);
	const re = new RegExp(needles.map(escapeRe).join("|") || "(?!)", "g");
	const matcher = { needles, re, nameOf };
	cache = { key, matcher };
	return matcher;
}

/**
 * The text with every occurrence of a secret value replaced by "[redacted <name>]";
 * with byName (the listing failed) also every secret-style assignment value (scrubAssignments).
 */
export function scrubSecrets(text: string, values: SecretValues, byName = false): string {
	const m = matcherFor(values);
	const known = m.needles.some((n) => text.includes(n)) ? text.replace(m.re, (hit) => placeholder(m.nameOf.get(hit) ?? "secret")) : text;
	return byName ? scrubAssignments(known, values.policy) : known;
}

/** True when some string or object key in this plain value satisfies test. */
export function someString(value: unknown, test: (s: string) => boolean): boolean {
	if (typeof value === "string") return test(value);
	if (Array.isArray(value)) return value.some((v) => someString(v, test));
	if (value === null || typeof value !== "object") return false;
	return Object.entries(value).some(([k, v]) => test(k) || someString(v, test));
}

/**
 * scrubSecrets over every string and object key in plain objects and arrays.
 * Returns the same reference when nothing changed.
 */
export function scrubSecretsDeep<T>(value: T, values: SecretValues, byName = false): T {
	if (typeof value === "string") return scrubSecrets(value, values, byName) as T;
	if (Array.isArray(value)) {
		const out = value.map((v) => scrubSecretsDeep(v, values, byName));
		return (out.some((v, i) => v !== value[i]) ? out : value) as T;
	}
	if (value === null || typeof value !== "object") return value;
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return value;
	let changed = false;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		const key = scrubSecrets(k, values, byName);
		const next = scrubSecretsDeep(v, values, byName);
		if (key !== k || next !== v) changed = true;
		out[key] = next;
	}
	return (changed ? out : value) as T;
}
