/**
 * What env-wrap and background-runs share without loading the engine (and so without xstate): the key of the
 * process-wide engine and the shape of a hand-over. env-wrap imports only this file, so pi starts when xstate is
 * not installed (review 1 P1 6).
 */

/**
 * The engine's surface version, raised whenever the engine's public surface changes (methods, JobView fields, the
 * sink's arguments). An engine object without the field is version 1 (main 47894e0 to d28d7e4). The engine lives
 * across /reload, so newer extension code meets older engines: compat.ts is the one place that reads this number
 * and decides what is available (docs/specs/background-runs.md, "Engines older than the extension").
 * 2: wait(id, ms, signal, deliver), moveToBackground, foreground, claimByStatus, the sink's claim argument, JobView
 *    reportedBy, autoMoveAt and timeoutAt (branch jobs-wait, 2026-12-14).
 */
export const ENGINE_VERSION = 2;
/** The process-wide engine on globalThis: one across /reload, so a reloaded extension takes its jobs back. */
export const ENGINE_KEY = Symbol.for("pi.background-runs.engine.v1");

export interface HandedOffJob {
	id: string;
	logPath: string;
	command: string;
	startedAt: number;
}
/** What env-wrap needs of the engine. */
export interface EngineHandle {
	handoffEnabled: boolean;
	setSink(sink: undefined): void;
	exec(command: string, cwd: string, o: ExecOptions): Promise<{ exitCode: number }>;
	whenExited(id: string): Promise<void>;
}
export interface ExecOptions {
	onData?: (data: Buffer) => void;
	signal?: AbortSignal;
	timeout?: number;
	env?: NodeJS.ProcessEnv;
	/** Hand over at the budget. */
	handoff: boolean;
	/** Hand over at once. */
	background: boolean;
	shell?: string;
	/** The command as the agent wrote it, for messages, the line and the panel (the spawned text carries env-wrap's lines). */
	label?: string;
}

/** The engine of this pi process, when the background-runs extension made one and hand-over is on. */
export function liveEngine(): EngineHandle | undefined {
	const e = (globalThis as { [ENGINE_KEY]?: EngineHandle })[ENGINE_KEY];
	return e?.handoffEnabled ? e : undefined;
}

/**
 * A session with no later turn: not the interactive TUI (pi -p, --mode json or rpc, read from ctx.mode), or a
 * helper that pi-subagents closes at the end of its turn (PI_SUBAGENT_AUTO_EXIT=1, the variable pi-subagents sets
 * at launch, src/launch/launch-coordinator.ts, and reads in src/tools/child-tool-policy.ts).
 */
export function noLaterTurn(mode: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
	return mode !== "tui" || env.PI_SUBAGENT_AUTO_EXIT === "1";
}

const DESCRIBER_KEY = Symbol.for("pi.background-runs.bash-describer.v1");
/**
 * env-wrap's way to register its bash tool again with the texts of a session with hand-over on or off. env-wrap
 * sets it when it loads (every extension loads before any session_start); background-runs calls it once it turned
 * hand-over on, so the tool and parameter descriptions say what is true in the session they are shown in.
 */
export function setBashDescriber(describe: ((handover: boolean) => void) | undefined): void {
	(globalThis as { [DESCRIBER_KEY]?: (handover: boolean) => void })[DESCRIBER_KEY] = describe;
}
/** Re-describe env-wrap's bash tool, when env-wrap is loaded. */
export function describeBashTool(handover: boolean): void {
	(globalThis as { [DESCRIBER_KEY]?: (handover: boolean) => void })[DESCRIBER_KEY]?.(handover);
}

/**
 * Hand-over off and the message sink gone; held messages wait for the next instance's sink. Every session_shutdown
 * of background-runs calls it, and env-wrap calls it first at quit, so whichever extension's handler runs first, no
 * job stopped at quit (by env-wrap's session jobs or by the engine) sends pi a message while it quits.
 */
export function muteEngine(): void {
	const e = (globalThis as { [ENGINE_KEY]?: EngineHandle })[ENGINE_KEY];
	if (!e) return;
	e.handoffEnabled = false;
	e.setSink(undefined);
}

/** The error exec throws when the job moved to the background; matched by shape (after /reload the engine's class is the old module's). */
export interface HandedOff extends Error {
	job: HandedOffJob;
	tail: string;
	/** timer: the 30 s budget; request: background: true; owner: the owner's move (engine.moveToBackground). Absent from an engine made before this field (a reload keeps the old module). */
	by?: "timer" | "request" | "owner";
}
export function isHandedOff(e: unknown): e is HandedOff {
	return e instanceof Error && e.message.startsWith("handed-off:") && typeof (e as HandedOff).job === "object";
}
