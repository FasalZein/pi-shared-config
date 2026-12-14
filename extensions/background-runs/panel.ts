/**
 * The jobs panel (alt+j or /jobs): a custom screen with the job list and the selected job's live output. Keys
 * become view.ts keys and go as events to its XState machine (panelMachine); this file runs the effects (stop, search, close), pumps
 * bounded log reads (logview.ts) every PUMP_MS, and draws with render.ts.
 */
import { existsSync } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import type { EngineFace } from "./compat.ts";
import { LogIndex, LogSearch, tailLines } from "./logview.ts";
import { renderPanel, screenLine } from "./render.ts";
import { createActor } from "xstate";
import { deps } from "./deps.ts";
import { type PanelEvent, panelMachine, viewOf } from "./panel-machine.ts";
import { type Key, MOVE_KEY, type View } from "./view.ts";

/** Panel refresh: new output, search progress, ages, the armed timeout. */
const PUMP_MS = 100;
/** Rows pi keeps for itself around a custom screen: the jobs line, its footer's two lines and one spare (measured in pi 1.9.0 in tmux). */
const RESERVED_ROWS = 4;

type KB = { matches(data: string, id: string): boolean };

/** A raw key to a view key; undefined for keys the panel ignores. */
export function toKey(data: string, kb: KB, entry: boolean, moveKey = MOVE_KEY): Key | undefined {
	if (kb.matches(data, "tui.select.cancel")) return "cancel";
	// The move key works in every mode, the search entry too (it is never a typed character).
	if (data === moveKey || matchesKey(data, moveKey as never)) return "move";
	// pi's transcript search keys (tui.altScreen.*): enter or ctrl+g next, shift+enter or ctrl+shift+g previous,
	// ctrl+shift+f search, ctrl+home top, ctrl+end bottom; outside the search entry only.
	if (!entry) {
		if (kb.matches(data, "tui.altScreen.searchPrevious")) return "prev";
		if (kb.matches(data, "tui.altScreen.searchNext")) return "next";
		if (kb.matches(data, "tui.altScreen.search")) return "search";
		if (kb.matches(data, "tui.altScreen.top")) return "top";
		if (kb.matches(data, "tui.altScreen.bottom")) return "bottom";
		if (kb.matches(data, "tui.altScreen.lineUp")) return "lineUp";
		if (kb.matches(data, "tui.altScreen.lineDown")) return "lineDown";
	}
	if (kb.matches(data, "tui.select.confirm")) return "confirm";
	if (entry) {
		if (kb.matches(data, "tui.editor.deleteCharBackward") || data === "\x7f" || data === "\b") return "backspace";
		return data.length === 1 && data >= " " && data !== "\x7f" ? { char: data } : undefined;
	}
	if (kb.matches(data, "tui.select.up")) return "up";
	if (kb.matches(data, "tui.select.down")) return "down";
	if (kb.matches(data, "tui.select.pageUp")) return "pageUp";
	if (kb.matches(data, "tui.select.pageDown")) return "pageDown";
	if (matchesKey(data, "home")) return "top";
	if (matchesKey(data, "end")) return "bottom";
	const map: Record<string, Key> = { j: "lineDown", k: "lineUp", g: "top", G: "bottom", "/": "search", n: "next", N: "prev", w: "wrap", x: "stop", c: "clear", "?": "help", q: "cancel" };
	return map[data];
}

export interface PanelOpts {
	keyName: string;
	/** Finished jobs cleared from the list, kept across openings in this session. */
	hidden: string[];
	onClose(close: () => void): void;
	/** The move key found nothing in the foreground. */
	onNothingToMove?(): void;
}

export async function openPanel(ctx: ExtensionContext, engine: Pick<EngineFace, "list" | "get" | "stop" | "moveToBackground">, o: PanelOpts): Promise<void> {
	await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
		const rows = () => Math.max(6, ((tui as unknown as { terminal?: { rows?: number } }).terminal?.rows ?? 24) - RESERVED_ROWS);
		const cols = () => (tui as unknown as { terminal?: { columns?: number } }).terminal?.columns ?? 80;
		const actor = createActor(panelMachine, { input: { w: cols(), h: rows(), now: Date.now(), jobs: engine.list(), hidden: o.hidden } });
		actor.start();
		let v: View = viewOf(actor.getSnapshot());
		const indexes = new Map<string, LogIndex>();
		const gone = new Map<string, boolean>();
		let search: LogSearch | undefined;
		let closed = false;
		const d = deps(theme as unknown as Parameters<typeof deps>[0]);
		const indexOf = (id: string) => {
			let ix = indexes.get(id);
			if (!ix) {
				const j = engine.get(id);
				ix = new LogIndex(j?.logPath ?? "");
				indexes.set(id, ix);
			}
			return ix;
		};
		const dispatch = (e: PanelEvent) => {
			if (closed) return;
			actor.send(e);
			v = viewOf(actor.getSnapshot());
			o.hidden.splice(0, o.hidden.length, ...v.hidden);
		};
		actor.on("stop", (e) => void engine.stop(e.id, "owner"));
		// The owner's move: every foreground call moves; the next JOBS shows the rows as background jobs in place.
		actor.on("move", () => {
			if (engine.moveToBackground().length === 0) o.onNothingToMove?.();
			queueMicrotask(() => {
				dispatch({ type: "JOBS", jobs: engine.list() });
				tui.requestRender();
			});
		});
		actor.on("search", (e) => {
			const j = engine.get(e.id);
			search = j ? new LogSearch(j.logPath, e.term, screenLine) : undefined;
		});
		actor.on("close", () => setImmediate(close));
		/** One bounded step of reading (index catch-up, search); true while either has more to read. */
		const work = (): boolean => {
			if (!v.sel) return false;
			const ix = indexOf(v.sel);
			const more = ix.scan();
			dispatch({ type: "LINES", id: v.sel, total: ix.total() });
			let searching = false;
			if (search && v.term === search.term) {
				search.step();
				searching = !search.done;
				dispatch({ type: "MATCHES", id: v.sel, term: search.term, lines: search.matches, done: search.done });
			}
			return more || searching;
		};
		// A catch-up loop on macrotasks: each step reads for at most STEP_MS, and keys are handled between steps.
		let looping = false;
		const loop = () => {
			if (closed) return void (looping = false);
			const more = work();
			tui.requestRender();
			if (more) setTimeout(loop, 0);
			else looping = false;
		};
		const kick = () => {
			if (looping || closed) return;
			looping = true;
			setTimeout(loop, 0);
		};
		const pump = () => {
			if (closed) return;
			dispatch({ type: "TICK", now: Date.now() });
			dispatch({ type: "JOBS", jobs: engine.list() });
			if (v.sel) {
				const j = engine.get(v.sel);
				gone.set(v.sel, !!j && !existsSync(j.logPath));
			}
			kick();
			tui.requestRender();
		};
		const timer = setInterval(pump, PUMP_MS);
		const close = () => {
			if (closed) return;
			closed = true;
			clearInterval(timer);
			actor.stop();
			done(undefined);
		};
		o.onClose(close);
		pump();
		return {
			render(width: number): string[] {
				if (width !== v.w || rows() !== v.h) dispatch({ type: "RESIZE", w: width, h: rows() });
				return renderPanel(
					v,
					{ read: (id, from, count) => indexOf(id).read(from, count), tail: (id, count) => tailLines(engine.get(id)?.logPath ?? "", count) },
					{ keyName: o.keyName, gone: (id) => gone.get(id) ?? false },
					d,
				);
			},
			handleInput(data: string): void {
				const k = toKey(data, keybindings as KB, v.entry !== null);
				if (k === undefined) return;
				dispatch({ type: "KEY", key: k });
				kick();
				tui.requestRender();
			},
			invalidate() {},
		};
	});
}
