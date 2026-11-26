/**
 * Secret names, secret values and the value scrub of tool results.
 *
 * Incident 2026-11-24T12:19:02Z: `pgrep -fl` on macOS printed the env of pi
 * processes, secret values included, into a tool result. The scrub works on
 * values, not on name patterns: a value is secret when a variable with a name
 * ending in one of SECRET_ENDINGS holds it, in the pi process env or in an
 * .envrc env that env-wrap loaded (holdSecretValues). Every exact occurrence
 * of such a value is replaced, in any surrounding text; text with none of the
 * values comes back unchanged. SECRET_KEEP (core.ts) only decides what a bash
 * call may read; its values are scrubbed like the others.
 *
 * SECRET_ENDINGS is the one source of secret name endings: env-wrap drops such
 * names from the env of agent bash calls (core.ts) and the scrub collects
 * their values here.
 */

import { spawn } from "node:child_process";

export const SECRET_ENDINGS = ["_API_KEY", "_TOKEN", "_SECRET", "_PASSWORD"] as const;

const NAME_TEST = new RegExp("(?:" + SECRET_ENDINGS.join("|") + ")$");

/** True for a name that ends in one of SECRET_ENDINGS. */
export const isSecretName = (name: string): boolean => NAME_TEST.test(name);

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

/** Secret value -> one name that holds it. Built only by secretValuesFrom, so the name and length rules always hold. */
export class SecretValues {
	readonly byValue: ReadonlyMap<string, string>;
	private constructor(byValue: ReadonlyMap<string, string>) {
		this.byValue = byValue;
	}

	/**
	 * The secret values among these (name, value) pairs: secret names only,
	 * values of at least MIN_SECRET_CHARS. A comma-separated value (a list of
	 * keys, as EXA_API_KEY holds) also adds each element that meets the length.
	 */
	static from(...sources: Pairs[]): SecretValues {
		const out = new Map<string, string>();
		const add = (value: string, name: string) => {
			if (value.length >= MIN_SECRET_CHARS && !out.has(value)) out.set(value, name);
		};
		for (const pairs of sources)
			for (const [name, value] of pairs) {
				if (value == null || !isSecretName(name)) continue;
				add(value, name);
				if (value.includes(",")) for (const part of value.split(",")) add(part.trim(), name);
			}
		return new SecretValues(out);
	}
}

export const secretValuesFrom = SecretValues.from;

// (name, value) pairs env-wrap loaded from .envrc files. Held on globalThis
// because pi can load env-wrap and base64-scrub as separate module instances
// of this file.
const HELD = Symbol.for("pi-agent/env-wrap/secret-values");
const held = (): Map<string, readonly [string, string]> => {
	const g = globalThis as { [HELD]?: Map<string, readonly [string, string]> };
	g[HELD] ??= new Map();
	return g[HELD];
};

/** env-wrap calls this with every .envrc env it loads; the secret values among them get scrubbed from then on. */
export function holdSecretValues(vars: Record<string, string | null>): void {
	for (const [name, value] of Object.entries(vars)) if (value != null && isSecretName(name)) held().set(name + "\0" + value, [name, value]);
}

/** The secret values to scrub now: the pi process env, the held .envrc values, and any extra pairs (a process listing). */
export const currentSecretValues = (env: Record<string, string | undefined> = process.env, ...extra: Pairs[]): SecretValues =>
	secretValuesFrom(Object.entries(env), held().values(), ...extra);

// A secret-style assignment: a whole name with a secret ending, then "=".
const ASSIGNMENT_NAME = "(?<![A-Za-z0-9_])([A-Za-z0-9_]*(?:" + SECRET_ENDINGS.join("|") + "))=";
const ASSIGNMENT_TEST = new RegExp(ASSIGNMENT_NAME);
const ASSIGNMENT = new RegExp(ASSIGNMENT_NAME + "(\\S+)", "g");

/** True when the text holds a secret-style assignment (NAME_TOKEN=...): it may show the env of another process. */
export const hasSecretAssignment = (text: string): boolean => ASSIGNMENT_TEST.test(text);

/**
 * The fallback when the process listing failed: the value of every
 * secret-style assignment (up to the next whitespace) of at least
 * MIN_SECRET_CHARS becomes "[redacted <NAME>]".
 */
export const scrubAssignments = (text: string): string =>
	text.replace(ASSIGNMENT, (all, name: string, value: string) => (value.length >= MIN_SECRET_CHARS ? name + "=" + placeholder(name) : all));

/** NAME=value pairs in a process-environment listing (one process per line, words split by whitespace). */
export function parseEnvListing(listing: string): [string, string][] {
	const out: [string, string][] = [];
	for (const m of listing.matchAll(/(?<!\S)([A-Za-z_][A-Za-z0-9_]*)=(\S+)/g)) if (isSecretName(m[1])) out.push([m[1], m[2]]);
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
export function listProcessEnvs(command: readonly string[] = PROCESS_LISTING): Promise<[string, string][]> {
	if (process.platform !== "darwin" && command === PROCESS_LISTING)
		return Promise.reject(new Error("no process-environment listing on " + process.platform));
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		const child = spawn(command[0], command.slice(1), { stdio: ["ignore", "pipe", "ignore"] });
		child.stdout.on("data", (c: Buffer) => chunks.push(c));
		child.on("error", reject);
		child.on("close", (code, signal) => {
			if (code === 0) resolve(parseEnvListing(Buffer.concat(chunks).toString("utf8")));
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
	return byName ? scrubAssignments(known) : known;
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
