/**
 * Background runs (spec docs/specs/background-runs.md): the jobs tool, the /jobs command and alt+j (the panel:
 * panel.ts, view.ts, render.ts, logview.ts), the jobs line under the input, and the messages at a job's end and after a quiet spell. Where a later turn exists (an interactive
 * session that does not close itself at the end of its turn), session_start loads the engine (engine.ts, which
 * needs xstate), turns hand-over on and gives the engine its message sink; env-wrap's bash tool then runs
 * commands through it. Elsewhere the engine is not loaded and env-wrap keeps pi's own bash. Report only:
 * nothing here blocks a call.
 */
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { scrubJob, scrubJobSync } from "../base64-scrub.ts";
import { constants as osConstants } from "node:os";
import { truncateTail } from "@earendil-works/pi-coding-agent";
import type { Engine, JobView, Message, WaitResult } from "./engine.ts";
import { deps } from "./deps.ts";
import { jobsLine as drawJobsLine, screenLine } from "./render.ts";
import { describeBashTool, ENGINE_KEY, ENGINE_VERSION, muteEngine, noLaterTurn } from "./shared.ts";
import { age, howEnded, MOVE_KEY, oneLine } from "./view.ts";
import { readEndAsync } from "./logview.ts";
import { adapt, type EngineFace, MISSING_V1, restartSentence } from "./compat.ts";

export { age, MOVE_KEY, noLaterTurn, screenLine };
/** The one quiet line of the move key when no bash call waits in the foreground. */
const MOVE_FEATURE = "the ctrl+alt+b move key";
export const NOTHING_TO_MOVE = "No command runs in the foreground: nothing to move.";
/** The key that opens the jobs panel from the editor: free in pi 1.9.0's defaults and in the owner's other extensions (alt+g, alt+l, ctrl+shift+y, alt+shift+d); alt+<letter> arrives as ESC + letter in every common terminal and through tmux. */
export const PANEL_KEY = "alt+j";

export const MESSAGE_TYPE = "background-runs";
const WIDGET = "background-runs";
/** Jobs line and panel refresh: the age is shown in whole seconds. */
const TICK_MS = 1000;
const WARNED = Symbol.for("pi.background-runs.xstate-warned");

/**
 * The ways pi comes back to rest (docs/extensions.md): a run ends (agent_end, final only when idle; agent_settled,
 * also after an abort), a compaction ends without a run around it (session_compact, session_compact_failed), /tree
 * navigation ends (session_tree, its branch summary). A session switch (/new, /resume, fork, reload) comes back
 * through the next instance's session_start, which sets the sink and so flushes. One rule at each (atRest): once pi
 * is idle (ctx.isIdle(), pi's one derived fact: no run, no retry, no compaction), offer the held messages; the sink
 * checks it again before each message.
 */
export const REST_EVENTS = ["agent_end", "agent_settled", "session_compact", "session_compact_failed", "session_tree"] as const;

const state = (j: JobView, now: number) => {
	if (j.phase === "ended" || j.phase === "done") {
		const how0 = j.stoppedBy ? "stopped (" + j.stoppedBy + ")" : j.exitCode !== null ? "exit " + j.exitCode : "killed " + (j.exitSignal ?? "");
		const how = j.lingering ? how0 + ", group runs" : how0;
		return j.phase === "ended" && !j.reported ? how + ", message pending" : how;
	}
	if (j.phase === "quiet") return "quiet " + age(now - j.lastOutputAt);
	return j.phase === "stopping" ? "stopping" : "running";
};

/** The jobs line without colours (tests and callers without a theme); the widget draws the themed one. */
export function jobsLine(jobs: JobView[], now: number, width = 200, seenAt = 0, last: (id: string) => string = () => ""): string | undefined {
	const plain = { fg: (_c: string, s: string) => s, bold: (s: string) => s, inverse: (s: string) => s, underline: (s: string) => s, match: (s: string) => s, scrub: scrubJobSync, visibleWidth, truncateToWidth, wrap: (s: string) => [s] };
	return drawJobsLine(jobs, now, width, { seenAt, keyName: PANEL_KEY, last }, plain);
}

export function describe(engine: Pick<EngineFace, "tail">, j: JobView, lines: number): string {
	const now = Date.now();
	const tail = engine.tail(j.id, lines, lines * 200);
	return `${j.id}: ${state(j, now)}, age ${age((j.endedAt ?? now) - j.startedAt)}\ncommand: ${j.command}\ncwd: ${j.cwd}\nlog: ${j.logPath}\nlast lines:\n${tail || "(no output)"}`;
}

/** jobs wait bounds, in seconds (pi-async-bash's bash_job wait: default 30 s, at most 600 s). */
const WAIT_DEFAULT_S = 30;
const WAIT_MAX_S = 600;
/** The sentence every "use wait only when needed" text shares (the bash and jobs descriptions, the hand-over notice). */
export const WAIT_HINT = (id: string) =>
	`Only if your next step needs its result, wait for it with the jobs tool (action "wait", id "${id}"; in a script: await tools.jobs({ action: "wait", id: "${id}" })); otherwise go on and let the message arrive.`;

const JOBS_PARAMS = {
	type: "object",
	properties: {
		action: {
			type: "string",
			enum: ["list", "status", "wait", "stop"],
			description:
				"list: all jobs of this pi process; status: one job with its last lines; wait: wait up to `seconds` for one job's end and get its result (only when the next step needs it); stop: stop one job (SIGTERM to its group, SIGKILL after 5 s)",
		},
		id: { type: "string", description: "Job id (status, wait, stop)" },
		lines: { type: "number", description: "Last lines for status (default 20)" },
		seconds: { type: "number", description: "wait: at most this many seconds (default 30, at most 600; a larger value is capped). Escape or a script's end ends the wait, never the job." },
	},
	required: ["action"],
} as const;
const JOBS_OUTPUT = {
	type: "object",
	properties: {
		output: { type: "string", description: "The result text (for wait: the job's output, with the notice when it still runs)" },
		status: { type: "string", description: 'wait and status: "running" (it has not finished; a message arrives when it ends) or "ended"' },
		job_id: { type: "string" },
		exit_code: { type: "number", description: "Exit code, when the job ended (128 + n for a signal)" },
		stopped_by: { type: "string", description: "Who stopped it, when it was stopped: agent, owner, quit or timeout" },
		log_path: { type: "string", description: "The job's full output" },
		truncated: { type: "boolean", description: "output is cut to its last lines (the log holds all)" },
		wall_time_seconds: { type: "number", description: "How long the job has run (or ran)" },
		capped: { type: "boolean", description: "wait: the requested seconds were more than 600 and were capped" },
		waited: { type: "string", description: 'wait: how the wait ended: "ended" (the job ended), "bound" (the seconds ran out) or "cancelled" (Escape or the script ended)' },
		reported_by: { type: "string", description: "wait and status of an ended job: what reported its end to you: wait, status or message (its end message)" },
		output_error: { type: "string", description: "The log could not be read (the error code); read the log at log_path. The end message still comes." },
	},
	required: ["output"],
} as const;

/** Bytes read from a log's end for a wait result: more than pi keeps (50 KB), so truncateTail makes the cut, as on pi's own output. */
const WAIT_READ_BYTES = 200 * 1024;
/**
 * The log's end as pi's bash tool cuts a foreground result (truncateTail: last 2000 lines or 50 KB), from a bounded
 * read of the log's last WAIT_READ_BYTES off the event loop (review of jobs-wait, P1: a whole-file read failed over
 * 2 GiB and blocked pi below). truncated: the log holds more than the result shows. error: the read failed.
 */
async function foregroundCut(logPath: string): Promise<{ text: string; truncated: boolean; error?: string }> {
	const r = await readEndAsync(logPath, WAIT_READ_BYTES);
	if (r.error) return { text: "", truncated: true, error: r.error };
	const t = truncateTail(r.text);
	return { text: t.content.replace(/\n$/, ""), truncated: t.truncated || r.bytes < r.size };
}

/** The exit code a script sees, for wait and status alike: 128 + n for a signal, as pi's bash reports it. */
const exitCodeOf = (j: JobView) => j.exitCode ?? (j.exitSignal ? 128 + (signalNumbers[j.exitSignal] ?? 0) : 1);
/** wait, status and stop on a bash call that still waits in the foreground: refused (its own call returns the result). */
export const FOREGROUND_REFUSAL = (id: string) =>
	"Job " + id + " still runs in the foreground: its own bash call returns its result. wait, status and stop are for background jobs.";

/**
 * The text and fields of a wait result (before the scrub). readOk false: the log could not be read; the result
 * says so and names the log, and the caller makes no report (the end message still goes out with the last lines).
 */
export async function waitResult(r: Exclude<WaitResult, { kind: "unknown" }>, waitedS: number, capped: boolean, now = Date.now()) {
	const j = r.job;
	const cut = await foregroundCut(j.logPath);
	const secs = Math.round(((j.endedAt ?? now) - j.startedAt) / 100) / 10;
	const cap = capped ? ` (The wait was capped at ${WAIT_MAX_S} s.)` : "";
	const unread = cut.error ? ` Its output could not be read (${cut.error}); read the log: ${j.logPath}.` : "";
	const errField = cut.error ? { output_error: cut.error } : {};
	const waited = r.kind === "ended" ? "ended" : r.kind === "aborted" ? "cancelled" : "bound";
	if (r.kind === "ended") {
		const notice = `Job ${j.id} ended: ${howEnded(j, "model")}, after ${age(secs * 1000)}.${cut.truncated && !cut.error ? " Output cut to its last lines." : ""}${unread} Full output: ${j.logPath}${cap}`;
		const output = (cut.text ? cut.text + "\n\n" : "") + notice;
		return { output, readOk: !cut.error, fields: { status: "ended", waited, job_id: j.id, exit_code: exitCodeOf(j), ...(j.stoppedBy ? { stopped_by: j.stoppedBy } : {}), log_path: j.logPath, truncated: cut.truncated, wall_time_seconds: secs, capped, ...errField } };
	}
	const why = r.kind === "aborted" ? "The wait was cancelled; the job was not touched." : `Waited ${Math.round(waitedS)} s.`;
	const notice = `Job ${j.id} is still running after ${age(secs * 1000)}: it has not finished. ${why}${cap}${unread} Wait again, or go on: a message arrives when it ends. Log: ${j.logPath}`;
	const output = (cut.text ? cut.text + "\n\n" : "") + notice;
	return { output, readOk: !cut.error, fields: { status: "running", waited, job_id: j.id, log_path: j.logPath, truncated: cut.truncated, wall_time_seconds: secs, capped, ...errField } };
}
const signalNumbers = osConstants.signals as Record<string, number>;

/** The engine module, with this module's query string (a fresh instance when pi or a test re-imports with one). */
async function loadEngineModule(): Promise<typeof import("./engine.ts")> {
	const here = import.meta.url;
	return here ? await import(new URL("./engine.ts" + new URL(here).search, here).href) : await import("./engine.ts");
}
/**
 * pi is idle in this ctx. A stale ctx (after the session's shutdown, a reload or a session switch; pi 1.9.0 throws
 * "This extension ctx is stale ...") is not at rest: nothing goes out through it, and the next instance's
 * session_start takes the held messages. Found in the live check of 2026-12-14: the throw from a deferred check
 * after a print run's shutdown was uncaught and ended pi -p with exit 1.
 */
function atRestNow(ctx: ExtensionContext): boolean {
	try {
		return ctx.isIdle?.() ?? true;
	} catch {
		return false;
	}
}

const SEEN_KEY = Symbol.for("pi.background-runs.seen-at.v1");
const HIDDEN_KEY = Symbol.for("pi.background-runs.hidden.v1");
type Store = { [SEEN_KEY]?: number; [HIDDEN_KEY]?: string[] };
/** When the owner last opened the panel or sent a prompt: ends before it are seen. Process-wide, so /reload keeps it. */
const seenAt = () => (globalThis as Store)[SEEN_KEY] ?? 0;
const markSeen = () => void ((globalThis as Store)[SEEN_KEY] = Date.now());
/** Finished jobs the owner cleared from the panel, for the process (a reload keeps them cleared). */
const hiddenJobs = () => ((globalThis as Store)[HIDDEN_KEY] ??= []);

/** The engine of this pi process, if one was made, through compat.ts's surface (it may be an older engine's object). */
const heldEngine = (): EngineFace | undefined => {
	const e = (globalThis as { [ENGINE_KEY]?: Engine })[ENGINE_KEY];
	return e ? adapt(e) : undefined;
};
const NOTICED = Symbol.for("pi.background-runs.older-engine-noticed.v1");

/** Folders of pi processes that no longer run (a crash or kill -9 skips the quit), removed at startup. */
export function removeDeadFolders(root = join(tmpdir(), "pi-background-runs")) {
	let names: string[];
	try {
		names = readdirSync(root);
	} catch {
		return;
	}
	for (const n of names) {
		if (!/^[1-9][0-9]*$/.test(n) || Number(n) === process.pid) continue;
		try {
			process.kill(Number(n), 0);
		} catch (e) {
			// ESRCH: no such process; EPERM means a process of another user runs with that pid: keep it.
			if ((e as NodeJS.ErrnoException).code === "ESRCH") rmSync(join(root, n), { recursive: true, force: true });
		}
	}
}

export default function backgroundRuns(pi: ExtensionAPI) {
	let off: (() => void) | undefined;
	let tick: ReturnType<typeof setInterval> | undefined;
	let closePanel: (() => void) | undefined;
	let redraw: (() => void) | undefined;
	/** This instance's sink may send: true from its session_start to its session_shutdown (closure-hegel P3). */
	let live = false;
	/** Shutdowns of this instance so far: a session_start that awaited across one does nothing after its await. */
	let shutdowns = 0;
	const text = async (t: string, fields: Record<string, unknown> = {}) => {
		const s = (await scrubJob(t)).text;
		return { content: [{ type: "text" as const, text: s }], details: undefined, structuredContent: { output: s, ...fields } };
	};

	pi.registerTool({
		name: "jobs",
		label: "jobs",
		description:
			"Background jobs: bash commands that moved to the background (after 30 s, or with background: true) in an interactive session with background runs. list, status (last lines and log path), wait or stop one. A job's end comes as a message by itself; do not poll. Use wait only when your next step needs the result (it waits up to `seconds`, default 30, at most 600, and gives what a foreground bash call would have; the end message is then not sent); otherwise go on and let the message arrive. In a script: check `status` of the bash result, then await tools.jobs({ action: \"wait\", id }).",
		promptSnippet: "jobs: list, check, wait for or stop background bash jobs (their end arrives as a message)",
		parameters: JOBS_PARAMS as never,
		outputSchema: JOBS_OUTPUT as never,
		async execute(_id: string, params: { action: string; id?: string; lines?: number; seconds?: number }, signal?: AbortSignal) {
			const engine = heldEngine();
			if (!engine) return text("Background runs are off in this session: bash commands run in the foreground.");
			if (params.action === "list") {
				const now = Date.now();
				const jobs = engine.list().filter((j) => j.phase !== "done" && j.phase !== "foreground");
				return text(jobs.length ? jobs.map((j) => `${j.id}  ${state(j, now)}  ${age((j.endedAt ?? now) - j.startedAt)}  ${oneLine(j.command)}  log: ${j.logPath}`).join("\n") : "No background jobs.");
			}
			const j = params.id ? engine.get(params.id) : undefined;
			if (!j) return text(`No job with id ${JSON.stringify(params.id ?? "")}. Use action "list".`);
			if (j.phase === "foreground") return text(FOREGROUND_REFUSAL(j.id), { status: "foreground", job_id: j.id });
			if (params.action === "status") {
				const ended = j.phase === "ended" || j.phase === "done";
				const s = (await scrubJob(describe(engine, j, params.lines ?? 20))).text;
				// An ended job whose message is still held: this status, once it reaches the model (not aborted), makes its one report.
				const reported = ended && !signal?.aborted && engine.claimByStatus(j.id);
				const after = engine.get(j.id) ?? j;
				const note = reported ? "\n(This status reports its end: no end message follows.)" : "";
				const fields = { status: ended ? "ended" : "running", job_id: j.id, log_path: j.logPath, ...(ended ? { exit_code: exitCodeOf(j), reported_by: after.reportedBy ?? undefined } : {}) };
				return { content: [{ type: "text" as const, text: s + note }], details: undefined, structuredContent: { output: s + note, ...fields } };
			}
			if (params.action === "wait") {
				if (!engine.caps.wait) return text(restartSentence("jobs wait"), { status: "unavailable", job_id: j.id });
				const asked = params.seconds ?? WAIT_DEFAULT_S;
				if (typeof asked !== "number" || !Number.isFinite(asked) || asked <= 0) throw new Error(`Invalid seconds: must be a positive finite number (default ${WAIT_DEFAULT_S}, at most ${WAIT_MAX_S}).`);
				const capped = asked > WAIT_MAX_S;
				const secs = Math.min(asked, WAIT_MAX_S);
				// The deliver callback builds the result; the engine holds the end message until it returns and makes the
				// report only for a result that reached a call that is not aborted (review of jobs-wait, P2).
				let reply: { output: string; fields: Record<string, unknown>; readOk: boolean } | undefined;
				const { result, claimed } = await engine.wait(j.id, secs * 1000, signal, async (r: WaitResult) => {
					if (r.kind === "unknown") return false;
					const w = await waitResult(r, secs, capped);
					reply = { output: (await scrubJob(w.output)).text, fields: w.fields, readOk: w.readOk };
					// An unreadable log makes no report, so the end message still brings the last lines.
					return w.readOk && !signal?.aborted;
				});
				if (result.kind === "unknown" || !reply) return text(`No job with id ${JSON.stringify(j.id)}. Use action "list".`);
				if (result.kind !== "ended") return { content: [{ type: "text" as const, text: reply.output }], details: undefined, structuredContent: { output: reply.output, ...reply.fields } };
				const note = !reply.readOk ? " Its end message still comes, with its last lines." : claimed ? "" : " Its end was already reported to you.";
				const by = engine.get(j.id)?.reportedBy ?? undefined;
				return { content: [{ type: "text" as const, text: reply.output + note }], details: undefined, structuredContent: { output: reply.output + note, ...reply.fields, reported_by: by } };
			}
			if (params.action === "stop") return text(engine.stop(j.id, "agent") ? `Stopping ${j.id}: SIGTERM sent to its process group, SIGKILL after 5 s; its end message follows.` : `${j.id} is not running (${state(j, Date.now())}).`);
			return text(`Unknown action ${JSON.stringify(params.action)}: list, status, wait or stop.`);
		},
	} as never);

	pi.registerCommand("jobs", {
		description: "Background jobs: list, show output, stop",
		handler: async (_args: string, ctx: ExtensionContext) => {
			const engine = heldEngine();
			if (!engine || ctx.mode !== "tui") {
				ctx.ui.notify(scrubJobSync((engine?.list() ?? []).map((j) => j.id + " " + state(j, Date.now())).join("\n") || "No background jobs."), "info");
				return;
			}
			await showPanel(ctx, engine);
		},
	} as never);

	/** Open the panel once (a second alt+j while it is open does nothing); opening marks every end as seen. */
	const showPanel = async (ctx: ExtensionContext, engine: EngineFace) => {
		if (closePanel) return;
		markSeen();
		redraw?.();
		try {
			// The panel needs xstate: loaded on first use, as the engine is (pi starts without xstate).
			const { openPanel } = await import("./panel.ts");
			await openPanel(ctx, engine, { keyName: PANEL_KEY, hidden: hiddenJobs(), onClose: (close) => (closePanel = close), onNothingToMove: () => ctx.ui.notify(engine.caps.move ? NOTHING_TO_MOVE : restartSentence(MOVE_FEATURE), "info") });
		} finally {
			closePanel = undefined;
			markSeen();
			redraw?.();
		}
	};
	pi.registerShortcut(PANEL_KEY as never, {
		description: "Background jobs panel",
		handler: async (ctx: ExtensionContext) => {
			const engine = heldEngine();
			if (!engine || ctx.mode !== "tui") return void ctx.ui.notify("Background runs are off in this session: bash commands run in the foreground.", "info");
			await showPanel(ctx, engine);
		},
	} as never);
	// ctrl+alt+b (owner decision 2026-12-14): every bash call of this pi process that waits in the foreground moves to
	// the background at once, as at the 30 s budget; its result says the owner moved it. Free in pi 1.9.0's defaults
	// (alt+b and ctrl+b are other keys) and in the owner's other extensions; it arrives as ESC + ctrl+b in legacy
	// terminals and through tmux (whose prefix is ctrl+b alone), as CSI 98;7u with the kitty protocol. It never stops
	// or restarts a job. A success draws nothing more: the jobs line changes at once (engine.onChange).
	pi.registerShortcut(MOVE_KEY as never, {
		description: "Move the running foreground command to the background",
		handler: async (ctx: ExtensionContext) => {
			const engine = heldEngine();
			if (!engine || !engine.handoffEnabled) return void ctx.ui.notify("Background runs are off in this session: bash commands run in the foreground.", "info");
			if (!engine.caps.move) return void ctx.ui.notify(restartSentence(MOVE_FEATURE), "info");
			if (engine.moveToBackground().length === 0) ctx.ui.notify(NOTHING_TO_MOVE, "info");
		},
	} as never);
	// A prompt the owner sends marks every end so far as seen: the jobs line drops ended jobs.
	pi.on("input" as "agent_end", async (event: unknown) => {
		if ((event as { source?: string }).source !== "extension") {
			markSeen();
			redraw?.();
		}
	});

	pi.on("session_start", async (event, ctx) => {
		if (event.reason === "startup") setImmediate(() => removeDeadFolders());
		if (noLaterTurn(ctx.mode)) {
			const held = heldEngine();
			if (held) held.handoffEnabled = false;
			return;
		}
		let engine: EngineFace;
		const at = shutdowns;
		try {
			engine = adapt((await loadEngineModule()).processEngine());
		} catch (err) {
			// A shutdown during the load: the ctx is stale (review of 2026-12-14, P2); the next instance warns.
			if (shutdowns !== at) return;
			// xstate is not installed in the checkout pi loads extensions from: env-wrap keeps pi's own bash.
			const g = globalThis as { [WARNED]?: boolean };
			if (!g[WARNED]) {
				g[WARNED] = true;
				ctx.ui.notify(
					"background-runs: the engine did not load (" + (err instanceof Error ? err.message.split("\n")[0] : String(err)) + "); bash runs in the foreground as before. Fix: xstate is missing; run `bun install` in ~/.pi/agent.",
					"warning",
				);
			}
			return;
		}
		// A shutdown (reload, quit, a session switch) during the load: this ctx is stale and hand-over stays off;
		// the next instance's session_start turns it on with its own ctx.
		if (shutdowns !== at) return;
		engine.handoffEnabled = true;
		live = true;
		// An engine made by an older module (this pi ran before the update and then /reload): its jobs keep running on
		// it; the features it lacks say so when used. One notice per pi process.
		const g = globalThis as { [NOTICED]?: boolean };
		if (engine.caps.version < ENGINE_VERSION && !g[NOTICED]) {
			g[NOTICED] = true;
			ctx.ui.notify(restartSentence(MISSING_V1), "info");
		}
		// The bash tool's texts for a session with hand-over: no default limit, the move at 30 s, background: true.
		describeBashTool(true);
		// A message goes out only while the agent is idle; held messages flush at agent_end and agent_settled.
		// claim is absent on a version 1 engine: its flush records the report itself after the sink took the message.
		engine.setSink(async (m: Message, claim?: () => boolean) => {
			const idle = () => atRestNow(ctx);
			if (!idle()) return false;
			const s = await scrubJob(m.text, m.details as never);
			// A shutdown during the scrub's await: this instance must not send; the message waits for the next sink.
			if (!idle() || !live) return false;
			// The job's one report, made right before pi gets the message: a wait or a status during the scrub's await
			// reported it already, and then nothing is sent.
			if (m.kind === "ended" && claim && !claim()) return true;
			pi.sendMessage({ customType: MESSAGE_TYPE, content: s.text, display: true, details: s.details }, { triggerTurn: true, deliverAs: "steer" });
			return true;
		});
		let shown = false;
		const draw = () => {
			const now = Date.now();
			const opts = { seenAt: seenAt(), keyName: PANEL_KEY, last: (id: string) => engine.lastLine(id) };
			// Anything to show at a wide width: then the widget draws at the real width on each render.
			const any = drawJobsLine(engine.list(), now, 400, opts, deps(ctx.ui.theme as never)) !== undefined;
			if (!any) {
				if (shown) ctx.ui.setWidget(WIDGET, undefined, { placement: "belowEditor" });
				shown = false;
				return;
			}
			shown = true;
			ctx.ui.setWidget(
				WIDGET,
				((_tui: unknown, theme: never) => ({
					render: (width: number) => [drawJobsLine(engine.list(), Date.now(), width, opts, deps(theme)) ?? ""],
					invalidate() {},
				})) as never,
				{ placement: "belowEditor" },
			);
		};
		redraw = draw;
		off = engine.onChange(draw);
		tick = setInterval(draw, TICK_MS);
		tick.unref();
		draw();
	});

	// One rule: offer held messages when pi is idle at the event, or right after its handlers return (pi emits
	// session_compact and session_tree while it still counts as compacting, and clears that state just after).
	const atRest = async (ctx: ExtensionContext) => {
		const idle = () => atRestNow(ctx);
		if (idle()) return void (await heldEngine()?.flush());
		setImmediate(() => {
			if (idle()) void heldEngine()?.flush();
		});
	};
	for (const ev of REST_EVENTS) pi.on(ev as "agent_settled", async (_event: unknown, ctx: ExtensionContext) => atRest(ctx));

	pi.on("session_shutdown", async (event) => {
		shutdowns++;
		live = false;
		closePanel?.();
		closePanel = undefined;
		off?.();
		off = undefined;
		if (tick) clearInterval(tick);
		tick = undefined;
		redraw = undefined;
		const engine = heldEngine();
		if (!engine) return;
		// Only a live instance turns hand-over on; messages wait in the engine until the next instance sets its sink.
		muteEngine();
		// Quit stops every job; reload, new, resume and fork keep them (owner item 4).
		if (event.reason === "quit") await engine.stopAll();
	});
}
