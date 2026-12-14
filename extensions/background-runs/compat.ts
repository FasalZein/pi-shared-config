/**
 * The one place that reads the engine's version (shared.ts ENGINE_VERSION) and decides what the extension may use.
 * The engine lives on globalThis across /reload, so after an update a running pi gives the new extension code an
 * engine made by an older module. adapt() wraps any engine in the surface of the current one: what the older engine
 * can do works as it did (hand-over, end messages, quiet warnings, list, status, stop, the line, the panel), JobView
 * fields it lacks read as null, a foreground call it cannot describe is not listed, and each missing feature is
 * named by caps so the caller answers with restartSentence. It never replaces the engine object (its jobs run on).
 * No xstate here: index.ts loads this file at startup.
 */
import type { Engine, JobView, Message, WaitResult } from "./engine.ts";
import { ENGINE_VERSION } from "./shared.ts";

export interface Caps {
	/** The engine's version (1 when it has no field). */
	version: number;
	/** jobs wait. */
	wait: boolean;
	/** The owner's move key (moveToBackground). */
	move: boolean;
	/** Foreground calls on the line and in the panel (their autoMoveAt and timeoutAt). */
	foreground: boolean;
	/** Reports by status and the sink's claim (the one-report rule of version 2). */
	claim: boolean;
	/** The last output line on the jobs line (main d28d7e4 added lastLine to version 1 engines). */
	lastLine: boolean;
}

/** The sentence for a feature an older engine lacks. */
export const restartSentence = (feature: string) => "background-runs was updated; restart pi to use " + feature + ". Running jobs are kept.";
/** The features a version 1 engine lacks, for the one notice at reload. */
export const MISSING_V1 = "jobs wait, the ctrl+alt+b move key and the foreground row";

type Any = Record<string, unknown>;
const fn = (e: Any, k: string) => typeof e[k] === "function";

export function capsOf(engine: object): Caps {
	const e = engine as Any;
	const version = typeof e.version === "number" ? e.version : 1;
	const v2 = version >= 2;
	return { version, wait: v2 && fn(e, "wait"), move: v2 && fn(e, "moveToBackground"), foreground: v2, claim: v2 && fn(e, "claimByStatus"), lastLine: fn(e, "lastLine") };
}

/** The surface of the current engine, over an engine of any version. */
export interface EngineFace {
	readonly caps: Caps;
	readonly raw: Engine;
	handoffEnabled: boolean;
	setSink(sink: ((m: Message, claim?: () => boolean) => boolean | Promise<boolean>) | undefined): void;
	flush(): Promise<void>;
	held(): number;
	onChange(f: () => void): () => void;
	list(): JobView[];
	get(id: string): JobView | undefined;
	tail(id: string, lines?: number, bytes?: number): string;
	lastLine(id: string): string;
	stop(id: string, by: "agent" | "owner"): boolean;
	stopAll(): Promise<void>;
	/** False on an engine without status reports (its end message then still comes). */
	claimByStatus(id: string): boolean;
	/** [] on an engine without the move. */
	moveToBackground(): string[];
	wait: Engine["wait"];
}

/** A JobView with every current field: missing or non-numeric ones read as null (never undefined, never NaN). */
export function normal(j: JobView): JobView {
	const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
	const x = j as JobView & Any;
	return { ...j, reportedBy: (x.reportedBy as JobView["reportedBy"]) ?? null, autoMoveAt: num(x.autoMoveAt), timeoutAt: num(x.timeoutAt) };
}

const faces = new WeakMap<object, EngineFace>();
export function adapt(engine: Engine): EngineFace {
	const known = faces.get(engine);
	if (known) return known;
	const caps = capsOf(engine);
	// A version 1 engine lists foreground calls with none of the fields the line and the panel need: not shown.
	const keep = (j: JobView) => caps.foreground || j.phase !== "foreground";
	const face: EngineFace = {
		caps,
		raw: engine,
		get handoffEnabled() {
			return engine.handoffEnabled;
		},
		set handoffEnabled(v: boolean) {
			engine.handoffEnabled = v;
		},
		setSink: (sink) => engine.setSink(sink as never),
		flush: () => engine.flush(),
		held: () => engine.held(),
		onChange: (f) => engine.onChange(f),
		list: () => engine.list().filter(keep).map(normal),
		get: (id) => {
			const j = engine.get(id);
			return j && normal(j);
		},
		tail: (id, lines, bytes) => engine.tail(id, lines, bytes),
		lastLine: (id) => (caps.lastLine ? engine.lastLine(id) : ""),
		stop: (id, by) => engine.stop(id, by),
		stopAll: () => engine.stopAll(),
		claimByStatus: (id) => (caps.claim ? engine.claimByStatus(id) : false),
		moveToBackground: () => (caps.move ? engine.moveToBackground() : []),
		wait: (id, ms, signal, deliver) => {
			if (caps.wait) return engine.wait(id, ms, signal, deliver);
			throw new Error(restartSentence("jobs wait"));
		},
	};
	faces.set(engine, face);
	return face;
}
export type { WaitResult };
export { ENGINE_VERSION };
