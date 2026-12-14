/**
 * The background-runs engine (spec docs/specs/background-runs.md). It spawns each bash command in a process
 * group of its own, owned by the pi process, with its output in a log file; it feeds the job's machine
 * (machine.ts) with events from timers, the process and the callers, and runs the machine's effects.
 * No pi import: index.ts wires it to pi, the tests drive it directly (timers, spawn and the group probe can be
 * injected). Only sessions with hand-over on use it (env-wrap keeps pi's own bash elsewhere).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { closeSync, fstatSync, mkdirSync, openSync, readSync, rmSync } from "node:fs";
import { access } from "node:fs/promises";
import { constants as osConstants, tmpdir } from "node:os";
import { join } from "node:path";
import { type Effect, type JobActor, type JobContext, type JobSnapshot, type Phase, phaseOf, type StopBy, startJob } from "./machine.ts";
import { ENGINE_KEY, type ExecOptions } from "./shared.ts";

export type { ExecOptions } from "./shared.ts";
export { isHandedOff } from "./shared.ts";

/** Hand-over budget: owner decision 2026-12-09 ("After 30 seconds"), pi-async-bash's default. */
export const HANDOFF_MS = 30_000;
/** Quiet limit: owner decision 2026-12-09 ("after 10 quiet minutes"), pi-background's value. */
export const QUIET_MS = 600_000;
/** SIGTERM to SIGKILL grace: the 5 s of env-wrap session-jobs (extensions/env-wrap/jobs.ts GRACE_MS) and pibg. */
export const KILL_GRACE_MS = 5_000;
/** Log poll interval: pi's bash output throttle, BASH_UPDATE_THROTTLE_MS = 100 (dist/core/tools/renderers/bash.js), times 2.5 to keep the poll cheap. */
export const POLL_MS = 250;
/** Tail size in messages and status: pi-async-bash's 20 lines / 2 KB (research finding 10). */
export const TAIL_LINES = 20;
export const TAIL_BYTES = 2048;
/** One log read: 64 KiB, the chunk size of a pipe's data event that pi's own bash reads (review 1 Q2). */
export const READ_CHUNK = 65_536;
/** pi's bash timeout limit (dist/core/tools/bash.js MAX_TIMEOUT_MS, Node's largest timer delay). */
const MAX_TIMEOUT_MS = 2_147_483_647;

export interface Message {
	kind: "ended" | "quiet";
	id: string;
	/** When the machine made it (engine clock); delivery may come later, when the agent is idle. */
	at: number;
	text: string;
	details: { id: string; command: string; logPath: string; exitCode: number | null; exitSignal: string | null; stoppedBy: StopBy | null; seconds: number; lingering: boolean };
}
export interface JobView {
	id: string;
	command: string;
	cwd: string;
	logPath: string;
	pid: number;
	phase: Phase;
	startedAt: number;
	endedAt: number | null;
	exitCode: number | null;
	exitSignal: string | null;
	stoppedBy: StopBy | null;
	lastOutputAt: number;
	lingering: boolean;
	/** Ended and its end message delivered (the machine's ended.reported); false while the message is held. */
	reported: boolean;
}
/** A message sink: true when pi took the message (the agent was idle); false keeps it for the next flush. */
export type Sink = (m: Message) => boolean | Promise<boolean>;
type Handle = { unref?: () => void } | number | undefined;
export interface Timers {
	setTimeout(f: () => void, ms: number): Handle;
	clearTimeout(h: Handle): void;
	setInterval(f: () => void, ms: number): Handle;
	clearInterval(h: Handle): void;
	setImmediate(f: () => void): void;
}
/** The child the engine needs: a pid, and exit and error events. */
export interface Child {
	pid?: number;
	once(event: "exit", f: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
	once(event: "error", f: (err: Error) => void): unknown;
}
export type Spawn = (shell: string, args: string[], o: { cwd: string; env?: NodeJS.ProcessEnv; detached: true; stdio: ["ignore", number, number] }) => Child;
export interface EngineOptions {
	dir: string;
	handoffMs?: number;
	quietMs?: number;
	killGraceMs?: number;
	pollMs?: number;
	now?: () => number;
	/** Group signal; the tests count calls through it. */
	signal?: (pid: number, sig: NodeJS.Signals) => void;
	timers?: Timers;
	spawn?: Spawn;
	/** Does any member of the process group run? */
	groupAlive?: (pgid: number) => boolean;
}
export type ExecResult = { exitCode: number };

/** Thrown by exec when the job moved to the background; env-wrap turns it into the call's result. */
export class HandedOff extends Error {
	readonly job: JobView;
	readonly tail: string;
	constructor(job: JobView, tail: string) {
		super("handed-off:" + job.id);
		this.job = job;
		this.tail = tail;
	}
}

/** The last `lines` lines of text, at most `bytes` UTF-8 bytes, cut at a line start where possible. */
export function tailOf(text: string, lines = TAIL_LINES, bytes = TAIL_BYTES): string {
	const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
	let out = trimmed.split("\n").slice(-lines).join("\n");
	const buf = Buffer.from(out, "utf8");
	if (buf.length > bytes) {
		let cut = buf.subarray(buf.length - bytes).toString("utf8");
		if (cut.startsWith("\uFFFD")) cut = cut.replace(/^\uFFFD+/, "");
		const nl = cut.indexOf("\n");
		out = nl >= 0 && nl < cut.length - 1 ? cut.slice(nl + 1) : cut;
	}
	return out;
}

/** pi's resolveTimeoutMs (dist/core/tools/bash.js), with its messages. */
export function resolveTimeoutMs(timeout: number | undefined): number | undefined {
	if (timeout === undefined) return undefined;
	if (!Number.isFinite(timeout) || timeout <= 0) throw new Error("Invalid timeout: must be a finite number of seconds");
	const ms = timeout * 1000;
	if (ms > MAX_TIMEOUT_MS) throw new Error(`Invalid timeout: maximum is ${MAX_TIMEOUT_MS / 1000} seconds`);
	return ms;
}

/** 128 + the signal's number, as pi's bash reports a signal death (os.constants.signals). */
export function signalExitCode(signal: string | null): number {
	return signal ? 128 + (osConstants.signals[signal as keyof typeof osConstants.signals] ?? 0) : 1;
}

const fmtSeconds = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";
};

const realTimers: Timers = {
	setTimeout: (f, ms) => setTimeout(f, ms),
	clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
	setInterval: (f, ms) => setInterval(f, ms),
	clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
	setImmediate: (f) => void setImmediate(f),
};
const unref = (h: Handle) => {
	if (typeof h === "object") h?.unref?.();
};

interface Live {
	actor: JobActor;
	readFd?: number;
	offset: number;
	poll?: Handle;
	killTimer?: Handle;
	onData?: (data: Buffer) => void;
	exited: Promise<void>;
	resolveExited: () => void;
}

export class Engine {
	readonly dir: string;
	/** Automatic and requested hand-over; the background-runs extension turns it on where a later turn exists. */
	handoffEnabled = false;
	handoffMs: number;
	quietMs: number;
	killGraceMs: number;
	pollMs: number;
	private now: () => number;
	private sig: (pid: number, sig: NodeJS.Signals) => void;
	private t: Timers;
	private spawnFn: Spawn;
	private groupAlive: (pgid: number) => boolean;
	private jobs = new Map<string, Live>();
	private seq = 0;
	private sink?: Sink;
	private pending: { m: Message; live: Live }[] = [];
	private flushing = false;
	private flushAgain = false;
	private listeners = new Set<() => void>();

	constructor(o: EngineOptions) {
		this.dir = o.dir;
		this.handoffMs = o.handoffMs ?? HANDOFF_MS;
		this.quietMs = o.quietMs ?? QUIET_MS;
		this.killGraceMs = o.killGraceMs ?? KILL_GRACE_MS;
		this.pollMs = o.pollMs ?? POLL_MS;
		this.now = o.now ?? Date.now;
		this.t = o.timers ?? realTimers;
		this.spawnFn = o.spawn ?? ((shell, args, so) => nodeSpawn(shell, args, so));
		this.sig =
			o.signal ??
			((pid, s) => {
				try {
					process.kill(-pid, s);
				} catch {
					// the group is gone
				}
			});
		this.groupAlive =
			o.groupAlive ??
			((pgid) => {
				try {
					process.kill(-pgid, 0);
					return true;
				} catch (e) {
					return (e as NodeJS.ErrnoException).code === "EPERM";
				}
			});
	}

	/** Where messages go; held messages flush to a new sink (a reloaded extension instance). */
	setSink(sink: Sink | undefined) {
		this.sink = sink;
		if (sink) void this.flush();
	}
	/** Messages waiting for an idle agent (or for a sink). */
	held(): number {
		return this.pending.length;
	}
	/** Offer held messages to the sink in order; a message the sink refuses stays first in line. */
	async flush(): Promise<void> {
		if (this.flushing) {
			this.flushAgain = true;
			return;
		}
		this.flushing = true;
		try {
			do {
				this.flushAgain = false;
				while (this.pending.length > 0 && this.sink) {
					const p = this.pending[0];
					// A quiet warning held while the agent was busy is dropped once its job has ended (closure decision 5):
					// "still running" would be false, and the end message follows.
					const ph = phaseOf(p.live.actor.getSnapshot());
					if (p.m.kind === "quiet" && (ph === "ended" || ph === "done")) {
						this.pending.shift();
						continue;
					}
					let ok = false;
					try {
						ok = await this.sink(p.m);
					} catch {
						ok = false;
					}
					if (!ok) break;
					this.pending.shift();
					// REPORTED follows a real delivery only (review 1 P1 1, parent decision 10).
					if (p.m.kind === "ended") p.live.actor.send({ type: "REPORTED", at: this.now() });
				}
			} while (this.flushAgain);
		} finally {
			this.flushing = false;
		}
	}
	onChange(f: () => void): () => void {
		this.listeners.add(f);
		return () => this.listeners.delete(f);
	}

	list(): JobView[] {
		return [...this.jobs.values()].map((l) => this.view(l.actor.getSnapshot()));
	}
	get(id: string): JobView | undefined {
		const l = this.jobs.get(id);
		return l && this.view(l.actor.getSnapshot());
	}
	running(): JobView[] {
		return this.list().filter((j) => j.phase === "background" || j.phase === "quiet" || j.phase === "stopping");
	}
	tail(id: string, lines = TAIL_LINES, bytes = TAIL_BYTES): string {
		const l = this.jobs.get(id);
		return l ? tailOf(readLog(l.actor.getSnapshot().context.logPath, 64 * bytes), lines, bytes) : "";
	}
	/** Resolves when the job's process has exited (at once for an unknown id). */
	whenExited(id: string): Promise<void> {
		return this.jobs.get(id)?.exited ?? Promise.resolve();
	}

	/** Stop a job (agent, owner, quit). Returns false when the job is not running. */
	stop(id: string, by: StopBy): boolean {
		const l = this.jobs.get(id);
		if (!l) return false;
		const before = l.actor.getSnapshot();
		l.actor.send({ type: "STOP", by, at: this.now() });
		return l.actor.getSnapshot() !== before && phaseOf(l.actor.getSnapshot()) === "stopping";
	}
	/** Quit: stop every running job and wait for the ends, at most the kill grace plus one poll. */
	async stopAll(): Promise<void> {
		const waits: Promise<void>[] = [];
		for (const [id, l] of this.jobs) {
			const p = phaseOf(l.actor.getSnapshot());
			if (p === "background" || p === "quiet" || p === "foreground") this.stop(id, "quit");
			if (phaseOf(l.actor.getSnapshot()) === "stopping") waits.push(l.exited);
		}
		if (waits.length === 0) return;
		await Promise.race([
			Promise.all(waits),
			new Promise<void>((r) => unref(this.t.setTimeout(r, this.killGraceMs + this.pollMs))),
		]);
	}
	/** Synchronous last resort at process exit: SIGKILL to every group not yet ended. */
	killAll() {
		for (const l of this.jobs.values()) {
			const p = phaseOf(l.actor.getSnapshot());
			if (p !== "ended" && p !== "done") this.sig(l.actor.getSnapshot().context.pid, "SIGKILL");
		}
	}

	/** The bash tool's exec: pi's BashOperations.exec contract, plus the hand-over. */
	async exec(command: string, cwd: string, o: ExecOptions): Promise<ExecResult> {
		const timeoutMs = resolveTimeoutMs(o.timeout);
		if (o.signal?.aborted) throw new Error("aborted");
		try {
			await access(cwd);
		} catch {
			throw new Error(`Working directory does not exist: ${cwd}\nCannot execute bash commands.`);
		}
		// The await above is the one window before the abort listener exists (review of 2026-12-14, P1): an abort
		// that landed in it ends the call here, before any process starts. Everything from here to the listener
		// is synchronous, and the listener checks the signal again once attached.
		if (o.signal?.aborted) throw new Error("aborted");
		mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		const id = "bg" + ++this.seq + "-" + process.pid.toString(36);
		const logPath = join(this.dir, id + ".log");
		const wfd = openSync(logPath, "w", 0o600);
		let child: Child;
		try {
			child = this.spawnFn(o.shell ?? "/bin/bash", ["-c", command], { cwd, env: o.env, detached: true, stdio: ["ignore", wfd, wfd] });
		} catch (err) {
			rmSync(logPath, { force: true });
			throw err;
		} finally {
			closeSync(wfd);
		}
		const spawnError = new Promise<Error>((res) => child.once("error", res));
		if (child.pid === undefined) {
			rmSync(logPath, { force: true });
			throw await spawnError;
		}
		const pid = child.pid;
		let resolveExited = () => {};
		const exited = new Promise<void>((r) => {
			resolveExited = r;
		});
		const live = { offset: 0, exited, resolveExited, onData: o.onData, readFd: openSync(logPath, "r") } as Live;
		live.actor = startJob({ id, command: o.label ?? command, cwd, logPath, pid, startedAt: this.now() }, (e, ctx) => this.effect(live, e, ctx));
		this.jobs.set(id, live);
		live.actor.subscribe(() => {
			for (const f of this.listeners) f();
		});
		live.poll = this.t.setInterval(() => this.pollOnce(live), this.pollMs);
		let timeoutTimer: Handle;
		child.once("exit", (code, signal) => {
			this.pollOnce(live);
			this.t.clearInterval(live.poll);
			if (live.killTimer !== undefined) this.t.clearTimeout(live.killTimer);
			if (timeoutTimer !== undefined) this.t.clearTimeout(timeoutTimer);
			if (live.readFd !== undefined) closeSync(live.readFd);
			live.readFd = undefined;
			// The shell led the group; a member it started may run on (review 1 P2 engine.ts:348).
			live.actor.send({ type: "EXIT", code, signal, at: this.now(), lingering: this.groupAlive(pid) });
			live.resolveExited();
		});

		// The call waits for: the end, the budget, an abort, or its timeout.
		return await new Promise<ExecResult>((resolve, reject) => {
			let settled = false;
			let reason: "abort" | "timeout" | null = null;
			let handTimer: Handle;
			const cleanup = () => {
				settled = true;
				if (handTimer !== undefined) this.t.clearTimeout(handTimer);
				o.signal?.removeEventListener("abort", onAbort);
			};
			/** A command that ended in the foreground leaves no job and no log behind (review 1 P1 3). */
			const forget = () => {
				this.jobs.delete(id);
				rmSync(logPath, { force: true });
				for (const f of this.listeners) f();
			};
			const onAbort = () => {
				if (settled) return;
				reason = "abort";
				live.actor.send({ type: "STOP", by: "abort", at: this.now() });
			};
			o.signal?.addEventListener("abort", onAbort, { once: true });
			// An abort before the listener existed (as pi's own local operations check after their spawn).
			if (o.signal?.aborted) onAbort();
			const handOff = () => {
				if (settled || phaseOf(live.actor.getSnapshot()) !== "foreground") return;
				live.actor.send({ type: "HANDOFF", at: this.now() });
				cleanup();
				live.onData = undefined;
				const v = this.get(id);
				if (!v) return reject(new Error("job vanished"));
				reject(new HandedOff(v, this.tail(id)));
			};
			if (o.background && o.handoff) this.t.setImmediate(handOff);
			else if (o.handoff) handTimer = this.t.setTimeout(handOff, this.handoffMs);
			if (timeoutMs !== undefined) {
				// The call's own deadline holds in the background too (parent decision 7); it stops the job.
				timeoutTimer = this.t.setTimeout(() => {
					if (!settled) reason = "timeout";
					live.actor.send({ type: "STOP", by: "timeout", at: this.now() });
				}, timeoutMs);
				unref(timeoutTimer);
			}
			exited.then(() => {
				if (settled) return;
				cleanup();
				const c = live.actor.getSnapshot().context;
				forget();
				if (reason === "abort") return reject(new Error("aborted"));
				if (reason === "timeout") return reject(new Error("timeout:" + o.timeout));
				resolve({ exitCode: c.exitCode ?? signalExitCode(c.exitSignal) });
			});
			spawnError.then((err) => {
				if (settled) return;
				cleanup();
				forget();
				reject(err);
			});
		});
	}

	private pollOnce(l: Live) {
		if (l.readFd === undefined) return;
		const size = fstatSync(l.readFd).size;
		let read = 0;
		while (l.offset < size) {
			const buf = Buffer.alloc(Math.min(READ_CHUNK, size - l.offset));
			const n = readSync(l.readFd, buf, 0, buf.length, l.offset);
			if (n <= 0) break;
			l.offset += n;
			read += n;
			l.onData?.(buf.subarray(0, n));
		}
		if (read > 0) {
			l.actor.send({ type: "OUTPUT", at: this.now() });
			return;
		}
		const s = l.actor.getSnapshot();
		if (s.matches({ background: "active" }) && this.now() - s.context.lastOutputAt >= this.quietMs) l.actor.send({ type: "QUIET", at: this.now() });
	}

	private effect(l: Live, e: Effect, ctx: JobContext) {
		if (e.type === "signal") this.sig(ctx.pid, e.signal);
		else if (e.type === "armKill") {
			l.killTimer = this.t.setTimeout(() => l.actor.send({ type: "KILL_DUE", at: this.now() }), this.killGraceMs);
			unref(l.killTimer);
		} else if (e.type === "message") {
			this.pending.push({ m: this.message(e.kind, ctx), live: l });
			// After the machine's step: flush runs on a later microtask, so REPORTED is a step of its own.
			queueMicrotask(() => void this.flush());
		}
	}

	private message(kind: "ended" | "quiet", c: JobContext): Message {
		const now = this.now();
		const seconds = Math.round(((c.endedAt ?? now) - c.startedAt) / 1000);
		const details = { id: c.id, command: c.command, logPath: c.logPath, exitCode: c.exitCode, exitSignal: c.exitSignal, stoppedBy: c.stoppedBy, seconds, lingering: c.lingering };
		const tail = tailOf(readLog(c.logPath, 64 * TAIL_BYTES));
		if (kind === "quiet") {
			const text = `Background job ${c.id} has written no output for ${fmtSeconds(now - c.lastOutputAt)} (still running, started ${fmtSeconds(now - c.startedAt)} ago).\nCommand: ${c.command}\nLog: ${c.logPath}\nLast lines:\n${tail || "(no output)"}\nCheck it, or stop it with the jobs tool (action "stop", id "${c.id}").`;
			return { kind, id: c.id, at: now, text, details };
		}
		const how = c.stoppedBy ? `stopped by ${c.stoppedBy}` + (c.exitSignal ? ` (${c.exitSignal})` : "") : c.exitCode !== null ? `exit code ${c.exitCode}` : `killed by ${c.exitSignal}`;
		const group = c.lingering
			? `\nIts shell ended, but processes of its group (pgid ${c.pid}) still run; env-wrap's session jobs stop them when pi quits, or stop them now with: kill -TERM -- -${c.pid}`
			: "";
		const text = `Background job ${c.id} ended: ${how}, after ${fmtSeconds((c.endedAt ?? now) - c.startedAt)}.${group}\nCommand: ${c.command}\nLog: ${c.logPath}\nLast lines:\n${tail || "(no output)"}`;
		return { kind, id: c.id, at: now, text, details };
	}

	private view(s: JobSnapshot): JobView {
		const c = s.context;
		return { id: c.id, command: c.command, cwd: c.cwd, logPath: c.logPath, pid: c.pid, phase: phaseOf(s), startedAt: c.startedAt, endedAt: c.endedAt, exitCode: c.exitCode, exitSignal: c.exitSignal, stoppedBy: c.stoppedBy, lastOutputAt: c.lastOutputAt, lingering: c.lingering, reported: s.matches({ ended: "reported" }) };
	}
}

function readLog(path: string, maxBytes: number): string {
	try {
		const fd = openSync(path, "r");
		try {
			const size = fstatSync(fd).size;
			const len = Math.min(size, maxBytes);
			const buf = Buffer.alloc(len);
			readSync(fd, buf, 0, len, size - len);
			return buf.toString("utf8");
		} finally {
			closeSync(fd);
		}
	} catch {
		return "";
	}
}

/** Records and logs of this pi process: $TMPDIR/pi-background-runs/<pi pid>/ (mode 0700, logs 0600). */
export const runsRoot = () => join(tmpdir(), "pi-background-runs");
export const defaultEngine = () => new Engine({ dir: join(runsRoot(), String(process.pid)) });

type Holder = { [ENGINE_KEY]?: Engine };
/** The engine of this pi process: one across /reload, so a reloaded extension takes its jobs back. */
export function processEngine(make: () => Engine = defaultEngine): Engine {
	const g = globalThis as Holder;
	if (!g[ENGINE_KEY]) {
		const engine = make();
		g[ENGINE_KEY] = engine;
		// pi exiting by any path (quit handled earlier by stopAll; a signal, a lost terminal): no running job outlives it.
		process.once("exit", () => engine.killAll());
	}
	return g[ENGINE_KEY];
}
