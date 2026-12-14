/**
 * The jobs panel's view state (docs/state-machines.md §23): one XState 5 machine (panelMachine). Its modes are
 * states in four parallel regions: scroll (following, scrolled back), search (none, entry, results), stop (idle,
 * armed, with its timeout as a delayed transition) and help (off, on); the move key (ctrl+alt+b) emits its effect in any mode and changes nothing else; the numbers (selection, scroll position,
 * width, height, log lines, matches) are its context; every key, job change, output count, search result, tick and
 * resize is an event. It does no I/O: its steps emit effects (stop a job, start a search, close) that panel.ts runs.
 * viewOf turns a snapshot into the plain View that render.ts draws. Loaded only with the panel (it needs xstate).
 */
import { and, assign, emit, not, type SnapshotFrom, setup, stateIn } from "xstate";
import type { JobView } from "./engine.ts";
import { ARM_MS, type Effect, isFinished, type Key, listed, maxTop, outRows, stoppable, type View } from "./view.ts";

export type PanelEvent =
	| { type: "KEY"; key: Key }
	| { type: "JOBS"; jobs: JobView[] }
	| { type: "LINES"; id: string; total: number }
	| { type: "MATCHES"; id: string; term: string; lines: number[]; done: boolean }
	| { type: "TICK"; now: number }
	| { type: "RESIZE"; w: number; h: number };

export interface PanelContext {
	w: number;
	h: number;
	now: number;
	jobs: JobView[];
	hidden: string[];
	sel: string | null;
	total: number;
	/** First log line shown while scrolled back (in following the view sits on the last page). */
	top: number;
	wrap: boolean;
	entry: string;
	term: string | null;
	matches: number[];
	mi: number;
	searching: boolean;
	armedId: string | null;
}
export interface PanelInput {
	w: number;
	h: number;
	now: number;
	jobs: JobView[];
	hidden?: string[];
}

/** The list after a job change: a foreground row already listed stays (no row appears and vanishes). */
const relist = (c: PanelContext, jobs: JobView[]) => listed(jobs, c.hidden, c.now, c.jobs.map((j) => j.id));
const isKey = (e: PanelEvent, ...ks: string[]) => e.type === "KEY" && typeof e.key === "string" && ks.includes(e.key);
const keyG =
	(...ks: string[]) =>
	({ event }: { event: PanelEvent }) =>
		isKey(event, ...ks);
const curOf = (c: PanelContext) => c.jobs.find((j) => j.id === c.sel);
const firstSel = (jobs: JobView[], sel: string | null) => (sel !== null && jobs.some((j) => j.id === sel) ? sel : (jobs[0]?.id ?? null));
const pageOf = (c: PanelContext) => Math.max(1, outRows(c) - 1);
const clampTop = (c: PanelContext, t: number) => Math.min(Math.max(0, Math.floor(t)), maxTop(c));
const jumpTop = (c: PanelContext, line: number) => clampTop(c, line - Math.floor(outRows(c) / 3));
const neighbour = (c: PanelContext, d: number) => {
	const i = c.jobs.findIndex((j) => j.id === c.sel);
	return c.jobs[i + d]?.id;
};
const cleared = (c: PanelContext) => {
	const fin = c.jobs.filter(isFinished).map((j) => j.id);
	return { hidden: [...c.hidden, ...fin].slice(-1000), jobs: c.jobs.filter((j) => !fin.includes(j.id)) };
};
/** A new selection starts at the bottom, following, with no search and no armed stop. */
const fresh = (sel: string | null) => ({ sel, total: 0, top: 0, term: null, matches: [], mi: -1, searching: false, entry: "", armedId: null });

export const panelMachine = setup({
	types: { context: {} as PanelContext, events: {} as PanelEvent, input: {} as PanelInput, emitted: {} as Effect },
	delays: { arm: ARM_MS },
	guards: {
		inEntry: stateIn("#entry"),
		inHelp: stateIn("#helpOn"),
		inResults: stateIn("#results"),
		free: and([not(stateIn("#entry")), not(stateIn("#helpOn"))]),
		atBottom: ({ context }) => context.top >= maxTop(context),
		selChanges: ({ context, event }) => event.type === "JOBS" && firstSel(relist(context, event.jobs), context.sel) !== context.sel,
		clearDropsSel: ({ context }) => firstSel(cleared(context).jobs, context.sel) !== context.sel,
		canUp: ({ context, event }) => isKey(event, "up") && neighbour(context, -1) !== undefined,
		canDown: ({ context, event }) => isKey(event, "down") && neighbour(context, 1) !== undefined,
		upDown: keyG("up", "down"),
		clearKey: keyG("clear"),
		cancel: keyG("cancel"),
		scrollKey: keyG("lineUp", "lineDown", "pageUp", "pageDown", "top"),
		upward: keyG("lineUp", "pageUp", "top"),
		bottomKey: keyG("bottom"),
		jumpKey: ({ context, event }) => isKey(event, "next", "prev") && context.matches.length > 0,
		firstMatch: ({ context, event }) => event.type === "MATCHES" && event.id === context.sel && event.term === context.term && context.mi < 0 && event.lines.length > 0,
		ourMatches: ({ context, event }) => event.type === "MATCHES" && event.id === context.sel && event.term === context.term,
		searchKey: ({ context, event }) => isKey(event, "search") && context.sel !== null,
		charKey: ({ event }) => event.type === "KEY" && typeof event.key === "object",
		backspace: keyG("backspace"),
		confirmTerm: ({ context, event }) => isKey(event, "confirm") && context.entry !== "" && context.sel !== null,
		confirm: keyG("confirm"),
		stopKey: keyG("stop"),
		canArm: ({ context, event }) => isKey(event, "stop") && stoppable(curOf(context)),
		secondStop: ({ context, event }) => isKey(event, "stop") && context.armedId === context.sel && stoppable(curOf(context)),
		/** Keys that disarm in the stop region; up, down and clear disarm through the panel-wide transitions; the move key leaves an armed stop as it is. */
		otherKey: ({ event }) => event.type === "KEY" && !isKey(event, "stop", "up", "down", "clear", "move"),
		armedGone: ({ context }) => context.armedId !== context.sel || !stoppable(curOf(context)),
		helpKey: keyG("help"),
		helpOrCancel: keyG("help", "cancel"),
		wrapKey: keyG("wrap"),
		moveKey: keyG("move"),
	},
	actions: {
		setJobs: assign(({ context, event }) => {
			if (event.type !== "JOBS") return {};
			const jobs = relist(context, event.jobs);
			const sel = firstSel(jobs, context.sel);
			return sel === context.sel ? { jobs } : { jobs, ...fresh(sel) };
		}),
		selectUp: assign(({ context }) => fresh(neighbour(context, -1) ?? context.sel)),
		selectDown: assign(({ context }) => fresh(neighbour(context, 1) ?? context.sel)),
		clear: assign(({ context }) => {
			const c = cleared(context);
			const sel = firstSel(c.jobs, context.sel);
			return sel === context.sel ? c : { ...c, ...fresh(sel) };
		}),
		scrollFromBottom: assign(({ context, event }) => {
			const mt = maxTop(context);
			const k = event.type === "KEY" ? event.key : "";
			return { top: clampTop(context, k === "top" ? 0 : k === "pageUp" ? mt - pageOf(context) : mt - 1) };
		}),
		scroll: assign(({ context, event }) => {
			const k = event.type === "KEY" ? event.key : "";
			const d = k === "lineUp" ? -1 : k === "lineDown" ? 1 : k === "pageUp" ? -pageOf(context) : k === "pageDown" ? pageOf(context) : 0;
			return { top: k === "top" ? 0 : clampTop(context, context.top + d) };
		}),
		startEntry: assign({ entry: "", term: null, matches: [], mi: -1, searching: false }),
		typeChar: assign(({ context, event }) => (event.type === "KEY" && typeof event.key === "object" ? { entry: (context.entry + event.key.char).slice(0, 200) } : {})),
		backspace: assign(({ context }) => ({ entry: context.entry.slice(0, -1) })),
		startSearch: assign(({ context }) => ({ term: context.entry, entry: "", matches: [], mi: -1, searching: true })),
		emitSearch: emit(({ context }) => ({ type: "search" as const, id: context.sel ?? "", term: context.term ?? "" })),
		clearSearch: assign({ entry: "", term: null, matches: [], mi: -1, searching: false }),
		takeMatches: assign(({ context, event }, p: { following: boolean }) => {
			if (event.type !== "MATCHES") return {};
			const base = { matches: event.lines, searching: !event.done };
			if (context.mi >= 0 || event.lines.length === 0) return base;
			// The first jump: in following, the latest match found; scrolled back, the first match at or below the top.
			const top = clampTop(context, context.top);
			const i = p.following ? event.lines.length - 1 : Math.max(0, event.lines.findIndex((l) => l >= top));
			return { ...base, mi: i, top: jumpTop(context, event.lines[i]) };
		}),
		jump: assign(({ context, event }) => {
			const n = context.matches.length;
			const mi = context.mi < 0 ? 0 : (context.mi + (isKey(event, "next") ? 1 : n - 1)) % n;
			return { mi, top: jumpTop(context, context.matches[mi]) };
		}),
		arm: assign(({ context }) => ({ armedId: context.sel })),
		disarm: assign({ armedId: null }),
		emitStop: emit(({ context }) => ({ type: "stop" as const, id: context.armedId ?? "" })),
		emitClose: emit({ type: "close" as const }),
		/** The move key: the engine moves every foreground call; the selection, scroll, search and stop stay (§23). */
		emitMove: emit({ type: "move" as const }),
		toggleWrap: assign(({ context }) => ({ wrap: !context.wrap })),
	},
}).createMachine({
	id: "panel",
	context: ({ input }) => {
		const hidden = input.hidden ?? [];
		const jobs = listed(input.jobs, hidden, input.now);
		return { w: Math.max(1, Math.floor(input.w)), h: Math.max(1, Math.floor(input.h)), now: input.now, jobs, hidden, wrap: false, ...fresh(jobs[0]?.id ?? null) };
	},
	initial: "open",
	states: {
		open: {
			type: "parallel",
			on: {
				JOBS: [{ guard: "selChanges", target: [".scroll.following", ".search.none", ".stop.idle"], actions: "setJobs" }, { actions: "setJobs" }],
				LINES: { actions: assign(({ context, event }) => (event.id === context.sel ? { total: Math.max(0, Math.floor(event.total)) } : {})) },
				TICK: { actions: assign(({ event }) => ({ now: event.now })) },
				RESIZE: { actions: assign(({ event }) => ({ w: Math.max(1, Math.floor(event.w)), h: Math.max(1, Math.floor(event.h)) })) },
				KEY: [
					// In every mode (search entry and help too): the selection stays; the row changes state in place at the next JOBS.
					{ guard: "moveKey", actions: "emitMove" },
					{ guard: and(["free", "canUp"]), target: [".scroll.following", ".search.none", ".stop.idle"], actions: "selectUp" },
					{ guard: and(["free", "canDown"]), target: [".scroll.following", ".search.none", ".stop.idle"], actions: "selectDown" },
					{ guard: and(["free", "upDown"]), target: ".stop.idle", actions: "disarm" },
					{ guard: and(["free", "clearKey", "clearDropsSel"]), target: [".scroll.following", ".search.none", ".stop.idle"], actions: "clear" },
					{ guard: and(["free", "clearKey"]), target: ".stop.idle", actions: ["clear", "disarm"] },
				],
			},
			states: {
				scroll: {
					initial: "following",
					states: {
						following: {
							id: "following",
							on: {
								KEY: [
									{ guard: and(["free", "upward"]), target: "scrolled", actions: "scrollFromBottom" },
									{ guard: and(["free", "jumpKey"]), target: "scrolled" },
								],
								MATCHES: { guard: "firstMatch", target: "scrolled" },
							},
						},
						scrolled: {
							always: { guard: "atBottom", target: "following" },
							on: {
								KEY: [
									{ guard: and(["free", "bottomKey"]), target: "following" },
									{ guard: and(["free", "scrollKey"]), actions: "scroll" },
								],
							},
						},
					},
				},
				search: {
					initial: "none",
					states: {
						none: { on: { KEY: { guard: and(["free", "searchKey"]), target: "entry", actions: "startEntry" } } },
						entry: {
							id: "entry",
							on: {
								KEY: [
									{ guard: "cancel", target: "none", actions: "clearSearch" },
									{ guard: "backspace", actions: "backspace" },
									{ guard: "confirmTerm", target: "results", actions: ["startSearch", "emitSearch"] },
									{ guard: "confirm", target: "none", actions: "clearSearch" },
									{ guard: "charKey", actions: "typeChar" },
								],
							},
						},
						results: {
							id: "results",
							on: {
								KEY: [
									{ guard: and(["free", "cancel", not(stateIn("#armed"))]), target: "none", actions: "clearSearch" },
									{ guard: and(["free", "searchKey"]), target: "entry", actions: "startEntry" },
									{ guard: and(["free", "jumpKey"]), actions: "jump" },
								],
								MATCHES: [
									{ guard: and(["ourMatches", stateIn("#following")]), actions: { type: "takeMatches", params: { following: true } } },
									{ guard: "ourMatches", actions: { type: "takeMatches", params: { following: false } } },
								],
							},
						},
					},
				},
				stop: {
					initial: "idle",
					states: {
						idle: {
							on: {
								KEY: [
									{ guard: and(["free", "canArm"]), target: "armed", actions: "arm" },
									{ guard: and(["free", "cancel", not(stateIn("#results"))]), target: "#panel.closed" },
								],
							},
						},
						armed: {
							id: "armed",
							after: { arm: { target: "idle", actions: "disarm" } },
							always: { guard: "armedGone", target: "idle", actions: "disarm" },
							on: {
								KEY: [
									{ guard: and(["free", "secondStop"]), target: "idle", actions: ["emitStop", "disarm"] },
									{ guard: and(["free", "stopKey"]), target: "idle", actions: "disarm" },
									{ guard: "otherKey", target: "idle", actions: "disarm" },
								],
							},
						},
					},
				},
				help: {
					initial: "off",
					states: {
						off: {
							on: {
								KEY: [
									{ guard: and(["free", "helpKey"]), target: "on" },
									{ guard: and(["free", "wrapKey"]), actions: "toggleWrap" },
								],
							},
						},
						on: { id: "helpOn", on: { KEY: { guard: "helpOrCancel", target: "off" } } },
					},
				},
			},
		},
		closed: { type: "final", entry: "emitClose" },
	},
});
export type PanelSnapshot = SnapshotFrom<typeof panelMachine>;

/** The plain view of a snapshot: the drawn scroll position is the last page while following. */
export function viewOf(s: PanelSnapshot): View {
	const c = s.context;
	const open = s.matches("open");
	const follow = open ? s.matches({ open: { scroll: "following" } }) : true;
	const mt = maxTop(c);
	return {
		w: c.w,
		h: c.h,
		now: c.now,
		jobs: c.jobs,
		hidden: c.hidden,
		sel: c.sel,
		total: c.total,
		top: follow ? mt : Math.min(Math.max(0, c.top), mt),
		follow,
		wrap: c.wrap,
		entry: open && s.matches({ open: { search: "entry" } }) ? c.entry : null,
		term: c.term,
		matches: c.matches,
		mi: c.mi,
		searching: c.searching,
		armed: open && s.matches({ open: { stop: "armed" } }) && c.armedId ? { id: c.armedId } : null,
		help: open && s.matches({ open: { help: "on" } }),
	};
}

