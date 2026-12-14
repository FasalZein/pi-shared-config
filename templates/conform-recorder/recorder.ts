// recorder.ts: writes a recorded run of real code as a trace for `everystate conform -trace TRACE SPEC`.
// Copy this one file into a repository's verification folder; it has no dependency beyond node:fs and runs
// under bun and node (erasable TypeScript only). README.md beside it says how to wire it into a check.
//
// A trace is JSON Lines, one observation per line: {"action": name, "params": [...], "state": {...}}.
// Trace.start writes the first line, the initial state; each step() after it appends one whole line with
// one write(2) on a file opened O_APPEND. In one process, lines land in the order step() was called. From
// two processes (Trace.join), plain step() keeps only whole lines and each process's own order: across
// processes a line's place is the order of the writes, not of the effects. For effect order across
// processes, every process records through stepLocked(), which holds PATH.lock around "do the effect, read
// the state, append". The file is written as PATH.partial and renamed to PATH by the starter's close(), so
// a trace that exists under its name is closed and complete (once every joiner has closed first).
import { closeSync, existsSync, linkSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync, writeSync } from "node:fs";

/** A value conform can match against a TLA+ value. Arrays are sequences (or sets), Sets are sets, Maps are
 *  functions (keys: strings or safe integers), plain objects are records, strings are strings or model values. */
export type ModelValue = number | string | boolean | readonly ModelValue[] | ReadonlySet<ModelValue> | ReadonlyMap<string | number, ModelValue> | ModelRecord;
export interface ModelRecord {
	readonly [field: string]: ModelValue;
}
/** Values of some or all spec variables after a step, by variable name. */
export interface ModelState {
	readonly [variable: string]: ModelValue;
}

/** Thrown for a value conform cannot match; nothing is written. `where` names the place, e.g. state.queue[2]. */
export class UnmappableValue extends Error {
	readonly where: string;
	readonly reason: string;
	constructor(where: string, reason: string) {
		super(`${where}: ${reason}; everystate conform cannot match it, so the recorder refuses it`);
		this.name = "UnmappableValue";
		this.where = where;
		this.reason = reason;
	}
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const kind = (value: ModelValue) => Object.prototype.toString.call(value).slice(8, -1);

/** The JSON text of one model value, as conform matches it. Throws UnmappableValue (never writes it wrong). */
export function modelJson(value: ModelValue, where: string): string {
	return mapValue(value, where, new Set());
}

function mapValue(value: ModelValue, where: string, open: Set<ModelValue>): string {
	if (value === undefined) throw new UnmappableValue(where, "undefined");
	if (value === null) throw new UnmappableValue(where, "null");
	if (value === true || value === false) return value ? "true" : "false";
	const k = kind(value);
	if (k === "Number") {
		const n = Number(value);
		if (Number.isNaN(n)) throw new UnmappableValue(where, "NaN");
		if (!Number.isFinite(n)) throw new UnmappableValue(where, `an infinite number (${n})`);
		if (!Number.isInteger(n)) throw new UnmappableValue(where, `a float (${n})`);
		if (!Number.isSafeInteger(n)) throw new UnmappableValue(where, `an integer beyond 2^53 (${n})`);
		return String(n === 0 ? 0 : n);
	}
	if (k === "String") {
		const s = String(value);
		if (!s.isWellFormed()) throw new UnmappableValue(where, "a string with a lone surrogate");
		return JSON.stringify(s);
	}
	if (k === "BigInt") throw new UnmappableValue(where, "a bigint (pass a safe integer number)");
	if (k === "Symbol") throw new UnmappableValue(where, "a symbol");
	if (k.endsWith("Function")) throw new UnmappableValue(where, "a function");
	if (open.has(value)) throw new UnmappableValue(where, "a cycle (the value contains itself)");
	open.add(value);
	try {
		if (Array.isArray(value)) {
			const items: string[] = [];
			for (let i = 0; i < value.length; i++) {
				if (!(i in value)) throw new UnmappableValue(`${where}[${i}]`, "a hole in a sparse array");
				items.push(mapValue(value[i], `${where}[${i}]`, open));
			}
			return "[" + items.join(",") + "]";
		}
		if (value instanceof Set) {
			// A TLA+ set has no order and no duplicates: equal elements (by mapped value) are written once, sorted.
			const items = new Set<string>();
			let i = 0;
			for (const v of value) items.add(mapValue(v, `${where}{${i++}}`, open));
			return "[" + [...items].sort().join(",") + "]";
		}
		if (value instanceof Map) {
			const entries = new Map<string, string>();
			for (const [key, v] of value) {
				const kk = kind(key);
				const text = kk === "String" ? String(key) : kk === "Number" && Number.isSafeInteger(Number(key)) ? String(Number(key)) : null;
				if (text === null) throw new UnmappableValue(`${where}<key>`, `a map key of kind ${kk === "Number" ? "non-integer number" : kk} (keys must be strings or safe integers)`);
				if (entries.has(text)) throw new UnmappableValue(`${where}<${text}>`, "two map keys that are both written as " + JSON.stringify(text));
				entries.set(text, mapValue(v, `${where}<${text}>`, open));
			}
			return objectText(entries, where, true);
		}
		const proto = Object.getPrototypeOf(value);
		if (proto !== Object.prototype && proto !== null) {
			throw new UnmappableValue(where, `an object of class ${proto?.constructor?.name ?? k} (use an array, Set, Map or plain object)`);
		}
		if (Object.getOwnPropertySymbols(value).length > 0) throw new UnmappableValue(where, "a record with symbol keys");
		const entries = new Map<string, string>();
		for (const [field, v] of Object.entries(value)) entries.set(field, mapValue(v, `${where}.${field}`, open));
		return objectText(entries, where, false);
	} finally {
		open.delete(value);
	}
}

function objectText(entries: Map<string, string>, where: string, isMap: boolean): string {
	// conform reads the key "..." as "at least these keys"; a real field of that name would be misread.
	if (entries.has("...")) throw new UnmappableValue(where, `a ${isMap ? "map key" : "record field"} named "..." (conform reads it as a wildcard)`);
	const keys = [...entries.keys()].sort();
	return "{" + keys.map((key) => JSON.stringify(key) + ":" + entries.get(key)).join(",") + "}";
}

/** One observation line (with its newline). action null: the initial state. state null: not read (left open). */
export function observationLine(action: string | null, params: readonly ModelValue[], state: ModelState | null): string {
	const parts: string[] = [];
	if (action !== null) {
		if (!NAME.test(action)) throw new UnmappableValue("action", `${JSON.stringify(action)} is not a TLA+ action name`);
		parts.push(`"action":${JSON.stringify(action)}`);
		if (!Array.isArray(params)) throw new UnmappableValue("params", "not an array");
		parts.push(`"params":${modelJson(params, "params")}`);
	} else if (params.length > 0) throw new UnmappableValue("params", "params on the initial state");
	if (state !== null) {
		if (state === undefined || Array.isArray(state) || kind(state) !== "Object") throw new UnmappableValue("state", "not a record of variables");
		const vars = Object.keys(state);
		if (vars.length === 0) throw new UnmappableValue("state", "no variables (omit the state when it was not read)");
		for (const v of vars) if (!NAME.test(v)) throw new UnmappableValue("state", `${JSON.stringify(v)} is not a TLA+ variable name`);
		parts.push(`"state":${modelJson(state, "state")}`);
	}
	return "{" + parts.join(",") + "}\n";
}

/** What stepLocked's callback returns: the step's action, params and (optionally) the state read after it. */
export interface Observation {
	readonly action: string;
	readonly params: readonly ModelValue[];
	readonly state?: ModelState;
}

/** The one field of a node system error read here (a type of its own: no @types/node needed). */
type SystemError = { readonly code?: string };
const PAUSE = new Int32Array(new SharedArrayBuffer(4));
const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as SystemError).code === "EPERM";
	}
};
const holder = (file: string) => {
	try {
		return Number(readFileSync(file, "utf8"));
	} catch {
		return 0; // gone (or not written yet): not known to be dead
	}
};
/** Creates file holding this pid; true if this process now holds it. The pid is written to FILE.<pid> first
 *  and linked to FILE (link fails with EEXIST when FILE exists), so FILE never exists without its pid. */
function tryCreate(file: string): boolean {
	const source = `${file}.${process.pid}`;
	writeFileSync(source, String(process.pid));
	try {
		linkSync(source, file);
		return true;
	} catch (e) {
		if ((e as SystemError).code === "EEXIST") return false;
		throw e;
	} finally {
		unlinkSync(source);
	}
}
/** Takes the lock file, taking over one whose holder is dead; throws after maxWaitMs. A takeover runs under
 *  a second lock (LOCK.break) and re-reads the holder there, so two waiters never remove a live lock. */
function takeLock(lock: string, maxWaitMs: number): void {
	const deadline = Date.now() + maxWaitMs;
	for (;;) {
		if (tryCreate(lock)) return;
		const pid = holder(lock);
		if (pid > 0 && !alive(pid)) {
			const brk = lock + ".break";
			if (tryCreate(brk)) {
				try {
					if (holder(lock) === pid) rmSync(lock, { force: true });
				} finally {
					unlinkSync(brk);
				}
				continue;
			}
			const b = holder(brk);
			if (b > 0 && !alive(b)) rmSync(brk, { force: true }); // a breaker died between create and unlink
		}
		if (Date.now() >= deadline) {
			if (pid > 0 || !existsSync(lock)) throw new Error(`${lock}: held by process ${pid} for more than ${maxWaitMs} ms`);
			let text = "";
			try {
				text = readFileSync(lock, "utf8");
			} catch {
				// gone meanwhile
			}
			throw new Error(`${lock}: holds no process id (${JSON.stringify(text.slice(0, 40))}) after ${maxWaitMs} ms, so it was not written by stepLocked (which links a lock into place with its pid); not taken over: remove it`);
		}
		Atomics.wait(PAUSE, 0, 0, 1);
	}
}

export class Trace {
	readonly path: string;
	readonly #partial: string;
	readonly #owner: boolean;
	#fd: number | null;

	private constructor(path: string, owner: boolean) {
		this.path = path;
		this.#partial = path + ".partial";
		this.#owner = owner;
		this.#fd = openSync(this.#partial, "a");
	}

	/** Starts the trace at PATH (any old PATH is removed): writes the initial state as the first line. */
	static start(path: string, initial: ModelState): Trace {
		const line = observationLine(null, [], initial);
		rmSync(path, { force: true });
		writeFileSync(path + ".partial", line);
		return new Trace(path, true);
	}

	/** Appends to a trace another process started (its PATH.partial must hold the initial state). close() it
	 *  before the starter closes. */
	static join(path: string): Trace {
		const partial = path + ".partial";
		if (!existsSync(partial) || readFileSync(partial, "utf8").length === 0) throw new Error(`${partial}: no started trace to join`);
		return new Trace(path, false);
	}

	/** Appends one observation after a step: the action's model name, its parameters, and the model variables
	 *  read from the real state after it (omit state when it was not read; conform leaves it open). */
	step(action: string, params: readonly ModelValue[], state?: ModelState): void {
		if (this.#fd === null) throw new Error(`${this.path}: step after close`);
		const bytes = Buffer.from(observationLine(action, params, state ?? null), "utf8");
		const written = writeSync(this.#fd, bytes, 0, bytes.length);
		if (written !== bytes.length) throw new Error(`${this.path}: short write (${written} of ${bytes.length} bytes)`);
	}

	/** Takes PATH.lock, runs observe() (do the effect and read the state from outside, synchronously), appends
	 *  its observation, and releases the lock: no other process that also uses stepLocked can get between the
	 *  effect, the read and the write, so lines across processes are in effect order. Waits at most maxWaitMs
	 *  for the lock (throws after); a lock left by a dead process is taken over, a lock file without a pid never is. Nothing is written if observe
	 *  throws or its observation is refused. */
	stepLocked(maxWaitMs: number, observe: () => Observation): void {
		if (this.#fd === null) throw new Error(`${this.path}: step after close`);
		if (!Number.isFinite(maxWaitMs) || maxWaitMs < 0) throw new Error(`${this.path}: maxWaitMs must be a number of milliseconds >= 0`);
		const lock = this.path + ".lock";
		takeLock(lock, maxWaitMs);
		try {
			const o = observe();
			this.step(o.action, o.params, o.state);
		} finally {
			unlinkSync(lock);
		}
	}

	/** Closes the file; the starter's close renames PATH.partial to PATH, so the trace is complete. */
	close(): void {
		if (this.#fd === null) throw new Error(`${this.path}: closed twice`);
		closeSync(this.#fd);
		this.#fd = null;
		if (this.#owner) renameSync(this.#partial, this.path);
	}
}
