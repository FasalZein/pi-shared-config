// run-clock: one line on the first top-level tool result of each turn that tells a bounded child the
// real elapsed and remaining time of its run (spec: an owner report,
// part 4). Builders guessed their run time at about twice the truth and cut work "for time" with most of
// it left (builders-not-done.md finding 1).
//
// The clock is the one the parent enforces: pi-subagents sets PI_SUBAGENT_TIMEOUT (whole seconds),
// PI_SUBAGENT_TIMEOUT_STARTED_AT (epoch ms) and PI_SUBAGENT_TIMEOUT_WARN_THRESHOLD in every bounded child
// (src/launch/prep.ts, background.ts, interactive.ts). A resume sets a fresh start time
// (src/runtime/resume-service.ts) and the wrap-up restart keeps the original (src/runtime/timeout-wrap-up.ts),
// so the variables are read on every result, never cached. Missing or invalid variables: no line (a root
// session, an interactive agent, an agent with no limit). The threshold "off" gives no line either:
// pi-subagents then gives the child no clock contract and the parent makes no wrap-up interrupt.
//
// Owner rules: the line is added after the existing content; content, structuredContent and isError stay
// as they are; nothing blocks; a failure inside becomes one note line.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_TIMEOUT_WARN_THRESHOLD = 80;

/** Copy of pi-subagents' parseTimeoutWarnThreshold (src/tools/timeout-reminders.ts); tests/run-clock-props.test.ts compares the two. */
export function parseTimeoutWarnThreshold(raw: string | undefined): number | null {
	if (!raw) return null;
	const normalized = raw.trim().toLowerCase();
	if (!normalized || normalized === "false" || normalized === "off") return null;
	if (normalized === "true") return DEFAULT_TIMEOUT_WARN_THRESHOLD;
	const match = normalized.match(/^(\d+(?:\.\d+)?)%?$/);
	if (!match) return null;
	const threshold = Math.floor(Number.parseFloat(match[1]));
	return threshold >= 1 && threshold <= 99 ? threshold : null;
}

/** Copy of pi-subagents' parseTimeoutSeconds: only whole positive seconds count. */
export function parseTimeoutSeconds(raw: string | undefined): number | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	const seconds = Number(trimmed);
	return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

/** Copy of pi-subagents' private parseStartedAt, without its Date.now() fallback: no start time, no line. */
export function parseStartedAt(raw: string | undefined): number | null {
	if (!raw) return null;
	const value = Number(raw.trim());
	return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export type Clock = {
	/** Whole seconds since the start, clamped to 0..timeout. */
	elapsed: number;
	/** timeout - elapsed. */
	remaining: number;
	timeout: number;
	/** Seconds from the start to the wrap-up interrupt, rounded up. */
	interruptAt: number;
	/** Seconds until the interrupt, or null when it is due (now at or past the threshold). */
	interruptIn: number | null;
};

/** The pure core: the clock at now, or null without a limit. The interrupt point is the parent's: start + timeout * threshold%. */
export function clockAt(now: number, startedAt: number | null, timeoutSeconds: number | null, threshold: number | null): Clock | null {
	if (startedAt === null || timeoutSeconds === null || threshold === null) return null;
	if (!Number.isFinite(now)) return null;
	const timeoutMs = timeoutSeconds * 1000;
	const sinceMs = Math.min(Math.max(now - startedAt, 0), timeoutMs);
	const elapsed = Math.floor(sinceMs / 1000);
	const interruptMs = (timeoutMs * threshold) / 100;
	const interruptAt = Math.ceil(interruptMs / 1000);
	return {
		elapsed,
		remaining: timeoutSeconds - elapsed,
		timeout: timeoutSeconds,
		interruptAt,
		interruptIn: sinceMs >= interruptMs ? null : interruptAt - elapsed,
	};
}

/** 45s, 12m, 12m 05s: minutes and zero-padded seconds, as the parent's agent detail shows its limits. */
export function formatDuration(seconds: number): string {
	const m = Math.floor(seconds / 60);
	const s = seconds % 60;
	if (m === 0) return `${s}s`;
	if (s === 0) return `${m}m`;
	return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function formatClock(c: Clock): string {
	const interrupt =
		c.interruptIn === null
			? "Wrap-up interrupt due now"
			: `Wrap-up interrupt at ${formatDuration(c.interruptAt)}, in ${formatDuration(c.interruptIn)}`;
	return `Clock: ${formatDuration(c.elapsed)} elapsed of ${formatDuration(c.timeout)}. ${interrupt}; hard stop at ${formatDuration(c.timeout)}, in ${formatDuration(c.remaining)}.`;
}

/** The variables run-clock reads, by the names pi-subagents exports from src/tools/timeout-reminders.ts (tests/run-clock.test.ts compares them). */
export const CLOCK_VARS = {
	timeout: "PI_SUBAGENT_TIMEOUT",
	startedAt: "PI_SUBAGENT_TIMEOUT_STARTED_AT",
	threshold: "PI_SUBAGENT_TIMEOUT_WARN_THRESHOLD",
} as const;

/** The line for now and this environment, or undefined when the session has no limit. */
export function clockLine(now: number, env: Record<string, string | undefined>): string | undefined {
	const c = clockAt(
		now,
		parseStartedAt(env[CLOCK_VARS.startedAt]),
		parseTimeoutSeconds(env[CLOCK_VARS.timeout]),
		parseTimeoutWarnThreshold(env[CLOCK_VARS.threshold]),
	);
	return c ? formatClock(c) : undefined;
}

export default function runClock(pi: ExtensionAPI) {
	// Per turn, not per call: parallel calls share one turn, and nested results of a codemode script never
	// reach the model. Lost on a restart, which costs at most one extra line.
	let shownThisTurn = false;
	pi.on("turn_end", () => {
		shownThisTurn = false;
	});
	pi.on("tool_result", (event) => {
		if (shownThisTurn || event.parentToolCallId !== undefined) return undefined;
		if (!Array.isArray(event.content)) return undefined;
		let line: string | undefined;
		try {
			line = clockLine(Date.now(), process.env);
		} catch (err) {
			line = `run-clock note failed: ${err instanceof Error ? err.message : String(err)}`;
		}
		if (line === undefined) return undefined;
		shownThisTurn = true;
		// Replacing content without structuredContent drops it (pi docs/extensions.md, tool_result), so it goes back as it came.
		return { content: [...event.content, { type: "text" as const, text: line }], structuredContent: event.structuredContent };
	});
}
