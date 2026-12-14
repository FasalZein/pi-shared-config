/**
 * Background runs (spec docs/specs/background-runs.md): the jobs tool, the /jobs panel, the jobs line under
 * the input, and the messages at a job's end and after a quiet spell. Where a later turn exists (an interactive
 * session that does not close itself at the end of its turn), session_start loads the engine (engine.ts, which
 * needs xstate), turns hand-over on and gives the engine its message sink; env-wrap's bash tool then runs
 * commands through it. Elsewhere the engine is not loaded and env-wrap keeps pi's own bash. Report only:
 * nothing here blocks a call.
 */
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { scrubJob, scrubJobSync } from "../base64-scrub.ts";
import type { Engine, JobView, Message } from "./engine.ts";
import { describeBashTool, ENGINE_KEY, muteEngine, noLaterTurn } from "./shared.ts";

export { noLaterTurn };

export const MESSAGE_TYPE = "background-runs";
const WIDGET = "background-runs";
/** Jobs line and panel refresh: the age is shown in whole seconds. */
const TICK_MS = 1000;
/** Output lines in the panel's output view: a screenful on a 40-row terminal, less the frame (display size). */
const PANEL_LINES = 30;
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

export function age(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return s + "s";
	if (s < 3600) return Math.floor(s / 60) + "m" + String(s % 60).padStart(2, "0") + "s";
	return Math.floor(s / 3600) + "h" + String(Math.floor((s % 3600) / 60)).padStart(2, "0") + "m";
}
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** A log line for the screen: the text after its last carriage return, without control or escape sequences. */
export function screenLine(s: string): string {
	const last = s.split("\r").pop() ?? "";
	// biome-ignore lint: C0 controls except tab, after the escape sequences are gone
	return stripVTControlCharacters(last).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}
const state = (j: JobView, now: number) => {
	if (j.phase === "ended" || j.phase === "done") {
		const how0 = j.stoppedBy ? "stopped (" + j.stoppedBy + ")" : j.exitCode !== null ? "exit " + j.exitCode : "killed " + (j.exitSignal ?? "");
		const how = j.lingering ? how0 + ", group runs" : how0;
		return j.phase === "ended" && !j.reported ? how + ", message pending" : how;
	}
	if (j.phase === "quiet") return "quiet " + age(now - j.lastOutputAt);
	return j.phase === "stopping" ? "stopping" : "running";
};

/** The jobs line: running background jobs and their age, and ended jobs whose end message is still held. */
export function jobsLine(jobs: JobView[], now: number, width = 200): string | undefined {
	const live = jobs.filter((j) => j.phase === "background" || j.phase === "quiet" || j.phase === "stopping" || (j.phase === "ended" && !j.reported));
	if (live.length === 0) return undefined;
	const parts = live.map((j) =>
		j.phase === "ended"
			? `${j.id} ended, message pending ${oneLine(j.command)}`
			: `${j.id} ${age(now - j.startedAt)}${j.phase === "quiet" ? " quiet" : j.phase === "stopping" ? " stopping" : ""} ${oneLine(j.command)}`,
	);
	return truncateToWidth(scrubJobSync("jobs: " + parts.join("  ·  ") + "   (/jobs)"), width);
}

export function describe(engine: Engine, j: JobView, lines: number): string {
	const now = Date.now();
	const tail = engine.tail(j.id, lines, lines * 200);
	return `${j.id}: ${state(j, now)}, age ${age((j.endedAt ?? now) - j.startedAt)}\ncommand: ${j.command}\ncwd: ${j.cwd}\nlog: ${j.logPath}\nlast lines:\n${tail || "(no output)"}`;
}

const JOBS_PARAMS = {
	type: "object",
	properties: {
		action: { type: "string", enum: ["list", "status", "stop"], description: "list: all jobs of this pi process; status: one job with its last lines; stop: stop one job (SIGTERM to its group, SIGKILL after 5 s)" },
		id: { type: "string", description: "Job id (status, stop)" },
		lines: { type: "number", description: "Last lines for status (default 20)" },
	},
	required: ["action"],
} as const;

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

/** The engine of this pi process, if one was made. */
const heldEngine = () => (globalThis as { [ENGINE_KEY]?: Engine })[ENGINE_KEY];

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
	/** This instance's sink may send: true from its session_start to its session_shutdown (closure-hegel P3). */
	let live = false;
	/** Shutdowns of this instance so far: a session_start that awaited across one does nothing after its await. */
	let shutdowns = 0;
	const text = async (t: string) => ({ content: [{ type: "text" as const, text: (await scrubJob(t)).text }], details: undefined });

	pi.registerTool({
		name: "jobs",
		label: "jobs",
		description:
			"Background jobs: bash commands that moved to the background (after 30 s, or with background: true) in an interactive session with background runs. list, status (last lines and log path) or stop one. A job's end comes as a message by itself; do not poll.",
		promptSnippet: "jobs: list, check or stop background bash jobs (their end arrives as a message)",
		parameters: JOBS_PARAMS as never,
		async execute(_id: string, params: { action: string; id?: string; lines?: number }) {
			const engine = heldEngine();
			if (!engine) return text("Background runs are off in this session: bash commands run in the foreground.");
			if (params.action === "list") {
				const now = Date.now();
				const jobs = engine.list().filter((j) => j.phase !== "done" && j.phase !== "foreground");
				return text(jobs.length ? jobs.map((j) => `${j.id}  ${state(j, now)}  ${age((j.endedAt ?? now) - j.startedAt)}  ${oneLine(j.command)}  log: ${j.logPath}`).join("\n") : "No background jobs.");
			}
			const j = params.id ? engine.get(params.id) : undefined;
			if (!j) return text(`No job with id ${JSON.stringify(params.id ?? "")}. Use action "list".`);
			if (params.action === "status") return text(describe(engine, j, params.lines ?? 20));
			if (params.action === "stop") return text(engine.stop(j.id, "agent") ? `Stopping ${j.id}: SIGTERM sent to its process group, SIGKILL after 5 s; its end message follows.` : `${j.id} is not running (${state(j, Date.now())}).`);
			return text(`Unknown action ${JSON.stringify(params.action)}: list, status or stop.`);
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
			await openPanel(ctx, engine, (close) => (closePanel = close));
			closePanel = undefined;
		},
	} as never);

	pi.on("session_start", async (event, ctx) => {
		if (event.reason === "startup") setImmediate(() => removeDeadFolders());
		if (noLaterTurn(ctx.mode)) {
			const held = heldEngine();
			if (held) held.handoffEnabled = false;
			return;
		}
		let engine: Engine;
		const at = shutdowns;
		try {
			engine = (await loadEngineModule()).processEngine();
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
		// The bash tool's texts for a session with hand-over: no default limit, the move at 30 s, background: true.
		describeBashTool(true);
		// A message goes out only while the agent is idle; held messages flush at agent_end and agent_settled.
		engine.setSink(async (m: Message) => {
			const idle = () => atRestNow(ctx);
			if (!idle()) return false;
			const s = await scrubJob(m.text, m.details as never);
			// A shutdown during the scrub's await: this instance must not send; the message waits for the next sink.
			if (!idle() || !live) return false;
			pi.sendMessage({ customType: MESSAGE_TYPE, content: s.text, display: true, details: s.details }, { triggerTurn: true, deliverAs: "steer" });
			return true;
		});
		const draw = () => ctx.ui.setWidget(WIDGET, ((l) => (l ? [l] : undefined))(jobsLine(engine.list(), Date.now())), { placement: "belowEditor" });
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
		const engine = heldEngine();
		if (!engine) return;
		// Only a live instance turns hand-over on; messages wait in the engine until the next instance sets its sink.
		muteEngine();
		// Quit stops every job; reload, new, resume and fork keep them (owner item 4).
		if (event.reason === "quit") await engine.stopAll();
	});
}

/** The panel: the job list, a job's output, stop. A first cut from docs/tui.md's custom-screen pattern. */
async function openPanel(ctx: ExtensionContext, engine: Engine, onClose: (close: () => void) => void) {
	await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
		let sel = 0;
		let viewing: string | undefined;
		let armed: string | undefined;
		let closed = false;
		const timer = setInterval(() => tui.requestRender(), TICK_MS);
		const offChange = engine.onChange(() => tui.requestRender());
		const close = () => {
			if (closed) return;
			closed = true;
			clearInterval(timer);
			offChange();
			done(undefined);
		};
		onClose(close);
		const jobs = () => engine.list().filter((j) => j.phase !== "done" && j.phase !== "foreground").reverse();
		const fit = (lines: string[], width: number) => lines.map((l) => truncateToWidth(l, width));
		return {
			render(width: number): string[] {
				const now = Date.now();
				const list = jobs();
				if (sel >= list.length) sel = Math.max(0, list.length - 1);
				const out: string[] = [];
				if (viewing) {
					const j = engine.get(viewing);
					if (!j) viewing = undefined;
					else {
						const head = [`${j.id}  ${state(j, now)}  ${age((j.endedAt ?? now) - j.startedAt)}`, oneLine(j.command), "log: " + j.logPath];
						const [h0, h1, h2] = scrubJobSync(head.join("\n")).split("\n");
						out.push(theme.fg("accent", h0 ?? ""), theme.fg("dim", h1 ?? ""), theme.fg("dim", h2 ?? ""), "");
						const tail = scrubJobSync(engine.tail(j.id, PANEL_LINES, PANEL_LINES * 400));
						out.push(...(tail ? tail.split("\n").map(screenLine) : [theme.fg("dim", "(no output)")]));
						out.push("", theme.fg("dim", armed === j.id ? "x again stops it · escape back" : "x stop · escape back"));
						return fit(out, width);
					}
				}
				out.push(theme.fg("accent", "Background jobs"));
				if (list.length === 0) out.push(theme.fg("dim", "  none"));
				const rows = list.map((j, i) => `${i === sel ? "> " : "  "}${j.id.padEnd(12)} ${state(j, now).padEnd(16)} ${age((j.endedAt ?? now) - j.startedAt).padEnd(7)} ${oneLine(j.command)}`);
				if (rows.length) out.push(...scrubJobSync(rows.join("\n")).split("\n").map(screenLine));
				const cur = list[sel];
				out.push("", theme.fg("dim", cur && armed === cur.id ? "x again stops it · up/down · enter output · escape close" : "up/down · enter output · x stop · escape close"));
				return fit(out, width);
			},
			handleInput(data: string): void {
				const list = jobs();
				const cur = viewing ? engine.get(viewing) : list[sel];
				if (keybindings.matches(data, "tui.select.cancel")) {
					armed = undefined;
					if (viewing) viewing = undefined;
					else return close();
				} else if (!viewing && keybindings.matches(data, "tui.select.up")) {
					sel = Math.max(0, sel - 1);
					armed = undefined;
				} else if (!viewing && keybindings.matches(data, "tui.select.down")) {
					sel = Math.min(list.length - 1, sel + 1);
					armed = undefined;
				} else if (!viewing && keybindings.matches(data, "tui.select.confirm")) {
					if (cur) viewing = cur.id;
				} else if (data === "x" && cur) {
					// Two presses: a single stray key never stops a job.
					if (armed === cur.id) {
						engine.stop(cur.id, "owner");
						armed = undefined;
					} else armed = cur.id;
				} else return;
				tui.requestRender();
			},
			invalidate() {},
		};
	});
}
