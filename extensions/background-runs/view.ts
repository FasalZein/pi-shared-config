/**
 * Types and pure helpers of the jobs panel and the jobs line (no xstate: index.ts loads this file at startup).
 * The panel's view state is the XState 5 machine in panel-machine.ts (docs/state-machines.md §23).
 */
import type { JobView } from "./engine.ts";
/** The second stop key must come within this time of the first (the armed state times out). */
export const ARM_MS = 3000;
/** Finished jobs kept in the list (oldest end dropped first); the engine keeps them all for the session. */
export const MAX_FINISHED = 50;
/** List width in the side-by-side layout, and the terminal width from which the list sits beside the output. */
export const SIDE_LIST_W = 46;
export const SIDE_MIN_W = 140;

export type Key =
	| "up"
	| "down"
	| "lineUp"
	| "lineDown"
	| "pageUp"
	| "pageDown"
	| "top"
	| "bottom"
	| "search"
	| "next"
	| "prev"
	| "wrap"
	| "stop"
	| "clear"
	| "help"
	| "move"
	| "cancel"
	| "confirm"
	| "backspace"
	| { char: string };

export type Effect = { type: "stop"; id: string } | { type: "move" } | { type: "search"; id: string; term: string } | { type: "close" };

/** What render.ts draws: a plain value derived from a machine snapshot (viewOf). */
export interface View {
	w: number;
	h: number;
	now: number;
	jobs: JobView[];
	hidden: string[];
	sel: string | null;
	total: number;
	top: number;
	follow: boolean;
	wrap: boolean;
	entry: string | null;
	term: string | null;
	matches: number[];
	mi: number;
	searching: boolean;
	armed: { id: string } | null;
	help: boolean;
}

export const isRunning = (j: JobView) => j.phase === "background" || j.phase === "quiet" || j.phase === "stopping";
/** A bash call that waits for it in the foreground (the owner's move key moves it to the background). */
export const isForeground = (j: JobView) => j.phase === "foreground";
/** The key that moves every foreground bash call to the background at once (owner decision 2026-12-14, pi-async-bash's key). */
export const MOVE_KEY = "ctrl+alt+b";
/** A foreground call shows on the jobs line once it has run this long: pi's own bash row shows it before, and quick commands never flicker on the line. */
export const FG_SHOW_MS = 5000;
/** The one rule for showing a foreground call, on the line and in the panel's list. */
export const fgShown = (j: JobView, now: number) => isForeground(j) && now - j.startedAt >= FG_SHOW_MS;
export const isFinished = (j: JobView) => j.phase === "ended";
export const stoppable = (j: JobView | undefined) => !!j && (j.phase === "background" || j.phase === "quiet");

/**
 * The list from the engine's jobs: foreground calls (from FG_SHOW_MS, as on the line; one listed before stays) and
 * background jobs together, newest start first (a call that moves keeps its row and place), cleared ones out,
 * finished ones bounded.
 */
export function listed(all: JobView[], hidden: string[], now: number, shown: readonly string[] = []): JobView[] {
	const run = all.filter((j) => isRunning(j) || fgShown(j, now) || (isForeground(j) && shown.includes(j.id))).sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? -1 : 1));
	const fin = all
		.filter((j) => isFinished(j) && !hidden.includes(j.id))
		.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
		.slice(0, MAX_FINISHED);
	return [...run, ...fin];
}

export interface Layout {
	side: boolean;
	listW: number;
	outW: number;
	listRows: number;
	outRows: number;
}
/** Side by side from SIDE_MIN_W columns; else the list above the output, at most a third of the height. */
export function layout(w: number, h: number, n: number): Layout {
	if (w >= SIDE_MIN_W) {
		const rows = Math.max(1, h - 3);
		// The list takes 40% of the width (at least SIDE_LIST_W), so commands show more of themselves.
		const listW = Math.max(SIDE_LIST_W, Math.floor(w * 0.4));
		return { side: true, listW, outW: Math.max(1, w - listW - 3), listRows: rows + 1, outRows: rows };
	}
	const listRows = Math.max(1, Math.min(Math.max(1, n), Math.floor((h - 3) / 3)));
	return { side: false, listW: w, outW: w, listRows, outRows: Math.max(1, h - 3 - listRows) };
}
export const outRows = (c: { w: number; h: number; jobs: JobView[] }) => layout(c.w, c.h, c.jobs.length).outRows;
export const maxTop = (c: { w: number; h: number; jobs: JobView[]; total: number }) => Math.max(0, c.total - outRows(c));

// ---- texts shared by the status line and the panel ----

/**
 * The one duration format for the screen and the model (the jobs line, the panel, end and quiet messages, wait,
 * status and list results): whole seconds, "40 s", "2 min 5 s", "1 h 3 min".
 */
export function age(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return s + " s";
	if (s < 3600) return Math.floor(s / 60) + " min " + (s % 60) + " s";
	return Math.floor(s / 3600) + " h " + Math.floor((s % 3600) / 60) + " min";
}
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** A short name: the first command of a chain (split at && ; ||) that is not cd, export or set, its first three words, at most 28 characters. */
export function shortName(command: string): string {
	const parts = oneLine(command).split(/\s*(?:&&|;|\|\|)\s*/).filter(Boolean);
	const body = parts.map((p) => p.replace(/^(do|then|else)\s+/, ""));
	const pick = body.find((p) => !/^(cd|export|set|source|for|while|until|if|done|fi)\b/.test(p)) ?? body[0] ?? "";
	const words = pick.split(" ").slice(0, 3).join(" ");
	return words.length > 28 ? words.slice(0, 27) + "…" : words;
}
export type Tone = "accent" | "warning" | "success" | "error" | "muted";
export interface Mark {
	mark: string;
	word: string;
	tone: Tone;
}
/** State as a mark, a word and a tone: never colour alone. */
export function markOf(j: JobView, now: number): Mark {
	if (j.phase === "quiet") return { mark: "◌", word: "quiet " + age(now - j.lastOutputAt), tone: "warning" };
	if (j.phase === "stopping") return { mark: "◍", word: "stopping", tone: "warning" };
	if (j.phase === "foreground") return { mark: "▶", word: "foreground", tone: "accent" };
	if (j.phase === "ended" || j.phase === "done") {
		if (j.stoppedBy) return { mark: "■", word: j.stoppedBy === "timeout" ? "time limit" : "stopped", tone: j.stoppedBy === "timeout" ? "error" : "muted" };
		if (j.exitCode === 0) return { mark: "✓", word: "exit 0", tone: "success" };
		return { mark: "✗", word: j.exitCode !== null ? "exit " + j.exitCode : "killed " + (j.exitSignal ?? ""), tone: "error" };
	}
	return { mark: "●", word: "running", tone: "accent" };
}
type EndFacts = Pick<JobView, "stoppedBy" | "exitCode" | "exitSignal" | "lingering">;
/**
 * How a job ended, in one place: "model" for the wait result and the end message ("stopped by owner (SIGTERM)",
 * "exit code 3", "killed by SIGKILL"); "owner" for the panel's detail line ("exit 143, stopped by you").
 */
export function howEnded(j: EndFacts, voice: "model" | "owner" = "owner"): string {
	if (voice === "model") return j.stoppedBy ? `stopped by ${j.stoppedBy}` + (j.exitSignal ? ` (${j.exitSignal})` : "") : j.exitCode !== null ? `exit code ${j.exitCode}` : `killed by ${j.exitSignal}`;
	const by = j.stoppedBy === "owner" ? "stopped by you" : j.stoppedBy === "agent" ? "stopped by the agent" : j.stoppedBy === "timeout" ? "stopped at its time limit" : j.stoppedBy ? "stopped (" + j.stoppedBy + ")" : "ended by itself";
	const code = j.exitCode !== null ? "exit " + j.exitCode : j.exitSignal ? j.exitSignal : "";
	return [code, by, j.lingering ? "its group still runs" : ""].filter(Boolean).join(", ");
}
