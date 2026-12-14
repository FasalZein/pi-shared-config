/**
 * Drawing for the jobs line and the jobs panel, from the view state (view.ts) and bounded log reads. Pure apart
 * from those reads: theme, redaction and width functions are passed in, so tests can call it without pi.
 * Every job text goes through scrub (base64-scrub's redaction) and screenLine (no control sequence survives).
 */
import { stripVTControlCharacters } from "node:util";
import type { JobView } from "./engine.ts";
import { matcher } from "./logview.ts";
import { age, fgShown, howEnded, isFinished, isForeground, isRunning, layout, MOVE_KEY, markOf, oneLine, type Tone, type View } from "./view.ts";

/** A job's name: its command as the agent wrote it, on one line, redacted and without control sequences. */
const nameOf = (j: JobView, scrub: (s: string) => string) => clean1(oneLine(j.command), scrub);
/**
 * Names cut to width each; where two cut names read the same, both get their job id in front (the id tells
 * them apart; it is shown only then, so the command keeps the room).
 */
export function names(jobs: JobView[], width: (j: JobView) => number, d: Deps): Map<string, string> {
	const cut = (j: JobView, s: string) => d.truncateToWidth(s, Math.max(1, width(j)), "…");
	const first = new Map(jobs.map((j) => [j.id, cut(j, nameOf(j, d.scrub))]));
	const seen = new Map<string, number>();
	for (const n of first.values()) seen.set(n, (seen.get(n) ?? 0) + 1);
	return new Map(jobs.map((j) => [j.id, (seen.get(first.get(j.id) ?? "") ?? 0) > 1 ? cut(j, j.id + " " + nameOf(j, d.scrub)) : (first.get(j.id) ?? "")]));
}

export interface Deps {
	fg(tone: Tone | "dim" | "text", s: string): string;
	bold(s: string): string;
	inverse(s: string): string;
	underline(s: string): string;
	/** A search match: the current one, or another (pi's transcript search styles). */
	match(s: string, current: boolean): string;
	scrub(s: string): string;
	visibleWidth(s: string): number;
	truncateToWidth(s: string, w: number, ellipsis?: string, pad?: boolean): string;
	wrap(s: string, w: number): string[];
}
export interface Source {
	/** Lines [from, from + count) of the job's log, raw. */
	read(id: string, from: number, count: number): string[];
	/** The last count lines, raw; undefined when the log file is gone. */
	tail(id: string, count: number): string[] | undefined;
}

/** A log line for the screen: the text after its last carriage return (the final state of a progress bar), no escape or control sequence, tabs to spaces at 8 columns. Colours are dropped. */
export function screenLine(s: string): string {
	const last = (s.endsWith("\r") ? s.slice(0, -1) : s).split("\r").pop() ?? "";
	// biome-ignore lint: C0 controls except tab, after the escape sequences are gone
	const plain = stripVTControlCharacters(last).replace(/\u001b/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
	if (!plain.includes("\t")) return plain;
	let out = "";
	for (const ch of plain) out += ch === "\t" ? " ".repeat(8 - (out.length % 8)) : ch;
	return out;
}
/** Raw lines to screen lines, redacted as one text (a secret split over lines is still found). */
export const cleanLines = (raw: string[], scrub: (s: string) => string) => (raw.length ? scrub(raw.join("\n")).split("\n").map(screenLine) : []);
const clean1 = (s: string, scrub: (s: string) => string) => screenLine(scrub(s));

/** Fit pieces into width, dropping from the end of the list (lowest priority last). */
function fitHints(hints: string[], width: number, d: Deps, sep = "  "): string {
	let out = "";
	for (const h of hints) {
		const next = out ? out + sep + h : h;
		if (d.visibleWidth(next) > width) break;
		out = next;
	}
	return out;
}

// ---------------- the jobs line ----------------

export interface LineOpts {
	/** Ended jobs that ended after this time stay on the line (the panel was opened or a prompt sent since). */
	seenAt: number;
	keyName: string;
	/** The move key's name (default MOVE_KEY). */
	moveKey?: string;
	last(id: string): string;
}

/** The foreground calls the line shows: those that have run FG_SHOW_MS or more. */
export const shownForeground = (jobs: JobView[], now: number) => jobs.filter((j) => fgShown(j, now));

/**
 * "moves in N s" (the soonest automatic move), or "time limit in N s" when a call's own timeout comes first; "" when
 * neither will come (a call with no move and no limit).
 */
export function nextEvent(fg: JobView[], now: number): { text: string; tone: Tone } | undefined {
	const moves = fg.map((j) => j.autoMoveAt).filter((t): t is number => t !== null);
	const limits = fg.map((j) => j.timeoutAt ?? null).filter((t): t is number => t !== null);
	const move = moves.length ? Math.min(...moves) : null;
	const limit = limits.length ? Math.min(...limits) : null;
	if (limit !== null && (move === null || limit <= move)) return { text: "time limit in " + age(Math.max(0, limit - now) + 999), tone: "warning" };
	if (move !== null) return { text: "moves in " + age(Math.max(0, move - now) + 999), tone: "muted" };
	return undefined;
}

/**
 * The jobs line under the input; undefined when there is nothing to show. Never wider than width, never wrapped.
 * A foreground call (a bash call the session waits on, shown from FG_SHOW_MS) leads the line, apart from the
 * background jobs, and is the last to fold: the background part degrades first (its own order below, down to
 * counts), then the foreground command is cut (to 20 columns while the background counts stay), then the
 * background part goes, then the command is cut to 12, then the move hint shrinks to the key alone, then the
 * countdown goes, then the command; the mark, the age and the key stay.
 */
export function jobsLine(jobs: JobView[], now: number, width: number, o: LineOpts, d: Deps): string | undefined {
	const fg = shownForeground(jobs, now);
	if (fg.length === 0) return backgroundLine(jobs, now, width, o, d);
	if (width < 4) return undefined;
	const key = o.moveKey ?? MOVE_KEY;
	const oldest = Math.min(...fg.map((j) => j.startedAt));
	const mark = d.fg("accent", "▶") + " ";
	const what = fg.length === 1 ? nameOf(fg[0], d.scrub) : fg.length + " commands";
	const ageS = d.fg("muted", age(now - oldest));
	const ev = nextEvent(fg, now);
	const evS = ev ? d.fg(ev.tone, " · " + ev.text) : "";
	const hintLong = key + " to background";
	const bgFull = backgroundLine(jobs, now, 400, o, d);
	const sep = d.fg("dim", "  │  ");
	const build = (nameW: number | null, hint: string, withEv: boolean) =>
		mark + (nameW === null ? "" : d.truncateToWidth(what, Math.max(1, nameW), "…") + " ") + ageS + (withEv ? evS : "") + (nameW === null ? " " : "   ") + d.fg("dim", hint);
	const fixedW = (hint: string, withEv: boolean) => d.visibleWidth(build(0, hint, withEv)) - d.visibleWidth(d.truncateToWidth(what, 1, "…"));
	const whatW = d.visibleWidth(what);
	const BG_MIN = 16;
	type Cand = { nameW: number | null; hint: string; ev: boolean; bg: boolean };
	const cands: Cand[] = [];
	const cut = (min: number, hint: string, ev: boolean, bg: boolean) => {
		const w = width - fixedW(hint, ev) - (bg ? 5 + BG_MIN : 0);
		if (w >= min) cands.push({ nameW: Math.min(w, whatW), hint, ev, bg });
	};
	if (bgFull) {
		cut(whatW, hintLong, true, true);
		cut(Math.min(20, whatW), hintLong, true, true);
	}
	cut(whatW, hintLong, true, false);
	cut(Math.min(12, whatW), hintLong, true, false);
	cut(Math.min(12, whatW), key, true, false);
	cut(Math.min(12, whatW), key, false, false);
	const c = cands[0] ?? { nameW: null, hint: key, ev: false, bg: false };
	const head = build(c.nameW, c.hint, c.ev);
	if (!c.bg || !bgFull) return d.truncateToWidth(head, width, "");
	const rest = backgroundLine(jobs, now, width - d.visibleWidth(head) - 5, o, d) ?? "";
	return d.truncateToWidth(head + (rest ? sep + rest : ""), width, "");
}

/**
 * The background jobs' part of the line; undefined when there is nothing to show.
 * Degradation: last output lines shrink and go first, then the commands are cut (each to an equal share, at least
 * 12 columns), then the jobs fold to counts per state, then the key hint goes.
 */
function backgroundLine(jobs: JobView[], now: number, width: number, o: LineOpts, d: Deps): string | undefined {
	const shown = jobs.filter((j) => isRunning(j) || (isFinished(j) && ((j.endedAt ?? 0) > o.seenAt || !j.reported)));
	if (shown.length === 0 || width < 4) return undefined;
	const hint = d.fg("dim", o.keyName + " jobs");
	const hintW = d.visibleWidth(o.keyName + " jobs") + 3;
	const sep = d.fg("dim", "  ·  ");
	const sepW = 5 * (shown.length - 1);
	const room = width - hintW;
	const parts = shown.map((j) => {
		const m = markOf(j, now);
		const held = isFinished(j) && !j.reported ? " · message held" : "";
		const tail = " " + d.fg(m.tone, m.word) + (isRunning(j) ? d.fg("muted", " " + age(now - j.startedAt)) : "") + d.fg("muted", held);
		return { j, mark: d.fg(m.tone, m.mark) + " ", tail, fixedW: 2 + d.visibleWidth(tail), full: d.visibleWidth(nameOf(j, d.scrub)), last: isRunning(j) ? clean1(o.last(j.id), d.scrub).trim() : "" };
	});
	const draw = (nameW: (j: JobView) => number, lastW: number) => {
		const nm = names(shown, nameW, d);
		return parts.map((p) => p.mark + nm.get(p.j.id) + p.tail + (lastW >= 12 && p.last ? "  " + d.fg("dim", d.truncateToWidth(p.last, lastW, "…")) : "")).join(sep);
	};
	const fixed = sepW + parts.reduce((n, p) => n + p.fixedW, 0);
	const fullNames = parts.reduce((n, p) => n + p.full, 0);
	const withLast = parts.filter((p) => p.last).length;
	if (fixed + fullNames <= room) {
		const each = withLast ? Math.floor((room - fixed - fullNames - withLast * 2) / withLast) : 0;
		return d.truncateToWidth(draw(() => 1000, each) + "   " + hint, width, "");
	}
	// Cut the commands to an equal share of the room (at least 12 columns each).
	const share = Math.floor((room - fixed) / parts.length);
	if (share >= 12) return d.truncateToWidth(draw(() => share, 0) + "   " + hint, width, "");
	// Fold to counts per state word.
	const counts = new Map<string, { n: number; tone: Tone; mark: string }>();
	for (const p of parts) {
		const m = markOf(p.j, now);
		const word = isRunning(p.j) ? (p.j.phase === "background" ? "running" : p.j.phase === "quiet" ? "quiet" : "stopping") : m.tone === "error" ? "failed" : m.tone === "success" ? "done" : "stopped";
		const c = counts.get(word) ?? { n: 0, tone: m.tone, mark: m.mark };
		c.n++;
		counts.set(word, c);
	}
	const folded = [...counts].map(([w, c]) => d.fg(c.tone, c.mark) + " " + c.n + " " + d.fg(c.tone, w)).join(sep);
	if (d.visibleWidth(folded) <= room) return d.truncateToWidth(folded + "   " + hint, width, "");
	return d.truncateToWidth(folded, width, "");
}

// ---------------- the panel ----------------

export interface PanelInfo {
	keyName: string;
	/** Log file gone (removed with the folder of a dead pi, or by the system). */
	gone(id: string): boolean;
}

const fmtClock = (t: number) => new Date(t).toTimeString().slice(0, 8);
const n0 = (n: number) => n.toLocaleString("en-US");

/** Matches marked as pi's own transcript search marks them: the current one bold and inverse, the others underlined. */
function highlight(line: string, term: string | null, current: boolean, d: Deps): string {
	if (!term) return line;
	const test = matcher(term);
	if (!test(line)) return line;
	const exact = term !== term.toLowerCase();
	const hay = exact ? line : line.toLowerCase();
	const needle = exact ? term : term.toLowerCase();
	const mark = (s: string) => d.match(s, current);
	let out = "";
	let i = 0;
	for (;;) {
		const at = hay.indexOf(needle, i);
		if (at < 0 || needle.length === 0) break;
		out += line.slice(i, at) + mark(line.slice(at, at + needle.length));
		i = at + needle.length;
	}
	return out + line.slice(i);
}

function listRow(j: JobView, label: string, selected: boolean, armed: boolean, now: number, w: number, d: Deps): string {
	const m = markOf(j, now);
	const t = isRunning(j) ? age(now - j.startedAt) : age((j.endedAt ?? now) - j.startedAt);
	const word = armed ? "x again stops" : m.word + (isFinished(j) && !j.reported ? ", held" : "");
	const left = (selected ? d.fg("accent", "› ") : "  ") + d.fg(armed ? "warning" : m.tone, m.mark + " ");
	const name = d.truncateToWidth(label, listNameW(w), "", true);
	const row = left + (selected ? d.bold(name) : name) + d.fg(armed ? "warning" : m.tone, " " + word.padEnd(13)) + d.fg("muted", " " + t.padStart(6));
	return d.truncateToWidth(row, w, "", true);
}

/** The name column takes the room the row has: the row less the mark, the state word and the age. */
const listNameW = (w: number) => Math.max(4, w - 4 - 22);

function detail(j: JobView, now: number, d: Deps): string {
	const parts = [j.id, oneLine(j.command)];
	if (isFinished(j)) parts.push(howEnded(j), "ended " + fmtClock(j.endedAt ?? now), "took " + age((j.endedAt ?? now) - j.startedAt));
	else parts.push("started " + fmtClock(j.startedAt));
	if (isFinished(j) && !j.reported) parts.push("end message held until the agent is idle");
	if (isForeground(j)) {
		const ev = nextEvent([j], now);
		parts.push("a bash call waits for it", ...(ev ? [ev.text] : []), MOVE_KEY + " moves it to the background");
	}
	return clean1(parts.join(" · "), d.scrub);
}

function helpLines(keyName: string): string[] {
	return [
		"Keys",
		"  up / down     select a job",
		"  j / k         scroll one line",
		"  pgup / pgdn   scroll one page",
		"  g / G         top / bottom (home / end, ctrl+home / ctrl+end)",
		"                the bottom follows new output again",
		"  /             search; enter runs it (also ctrl+shift+f)",
		"  n / N         next / previous match (enter / shift+enter)",
		"  w             wrap long lines",
		"  x x           stop the selected job (twice within 3 s)",
		"  c             clear finished jobs from the list",
		"  " + MOVE_KEY.padEnd(14) + "move every foreground command to the background",
		"  escape        close help, clear the search, close the panel",
		"",
		keyName + " or /jobs opens this panel.",
	];
}

/** The output view's lines for the selected job (exactly rows lines, each within w). */
function outputLines(v: View, j: JobView | undefined, src: Source, info: PanelInfo, rows: number, w: number, d: Deps): string[] {
	const pad = (ls: string[]) => [...ls, ...Array(Math.max(0, rows - ls.length)).fill("")].slice(0, rows).map((l) => d.truncateToWidth(l, w, "", true));
	if (!j) return pad([d.fg("muted", "No background jobs. A bash command moves here after 30 s, or at once with background: true.")]);
	if (info.gone(j.id)) return pad([d.fg("warning", "The log file is gone: " + clean1(j.logPath, d.scrub)), d.fg("muted", "It is removed when pi starts again after this pi process ended, or when the system clears its temp folder.")]);
	let raw: string[];
	if (v.follow) raw = src.tail(j.id, rows) ?? [];
	else raw = src.read(j.id, v.top, rows);
	if (raw.length === 0 && v.total === 0) return pad([d.fg("muted", isRunning(j) || isForeground(j) ? "No output yet." : "No output.")]);
	// The log line number of the first raw line: the tail sits at the log's end.
	const first = v.follow ? Math.max(0, v.total - raw.length) : v.top;
	const cur = v.mi >= 0 ? v.matches[v.mi] : -1;
	const lines = cleanLines(raw, d.scrub).map((l, i) => highlight(l, v.term, first + i === cur, d));
	if (!v.wrap) return pad(lines.map((l) => d.truncateToWidth(l, w, d.fg("dim", "›"))));
	const out: string[] = [];
	for (const l of lines) out.push(...(l === "" ? [""] : d.wrap(l, w)));
	return pad(v.follow ? out.slice(-rows) : out.slice(0, rows));
}

function footer(v: View, j: JobView | undefined, w: number, d: Deps): string {
	if (v.entry !== null) return d.truncateToWidth(d.fg("accent", "/") + clean1(v.entry, (s) => s) + d.fg("accent", "▏") + d.fg("dim", "   enter search · escape cancel"), w, "");
	const state: string[] = [];
	if (v.armed && j) state.push(d.fg("warning", "■ x again stops " + d.truncateToWidth(nameOf(j, d.scrub), 30, "…") + " · any other key cancels"));
	else if (j) {
		if (v.follow) state.push(d.fg("success", "● following"));
		else state.push(d.fg("warning", "‖ paused") + d.fg("muted", " · " + n0(Math.max(0, v.total - v.top - (layout(v.w, v.h, v.jobs.length).outRows))) + " lines below · G follows"));
		if (v.term !== null) {
			const t = clean1(v.term, d.scrub);
			if (v.matches.length === 0) state.push(v.searching ? d.fg("muted", "searching “" + t + "”…") : d.fg("error", "no match for “" + t + "”"));
			else state.push(d.fg("accent", (v.mi + 1) + "/" + n0(v.matches.length) + (v.searching ? "+" : "")) + d.fg("muted", " “" + t + "” · n N"));
		}
		if (v.wrap) state.push(d.fg("muted", "wrap"));
	}
	const left = state.join(d.fg("dim", "  ·  "));
	const room = w - d.visibleWidth(left) - 3;
	const move = v.jobs.some(isForeground) ? [MOVE_KEY + " background"] : [];
	const hints = v.help ? ["escape back"] : [...move, "? keys", "/ search", "x x stop", "c clear", "w wrap", "escape close"];
	const h = room > 6 ? fitHints(hints, room, d, " · ") : "";
	return d.truncateToWidth(left + (h ? "   " + d.fg("dim", h) : ""), w, "");
}

/** The whole panel: exactly v.h lines (at least 1), none wider than v.w. */
export function renderPanel(v: View, src: Source, info: PanelInfo, d: Deps): string[] {
	const w = Math.max(1, v.w);
	const L = layout(w, v.h, v.jobs.length);
	const j = v.jobs.find((x) => x.id === v.sel);
	const run = v.jobs.filter(isRunning).length;
	const fgN = v.jobs.filter(isForeground).length;
	const fin = v.jobs.length - run - fgN;
	const head = d.fg("accent", "Background jobs") + d.fg("muted", "  " + (fgN ? fgN + " in the foreground · " : "") + run + " running" + (fin ? " · " + fin + " finished" : ""));
	// List window: keep the selection visible.
	const idx = Math.max(0, v.jobs.findIndex((x) => x.id === v.sel));
	const rowsFor = L.listRows;
	const first = Math.min(Math.max(0, idx - Math.floor(rowsFor / 2)), Math.max(0, v.jobs.length - rowsFor));
	const listW = L.side ? L.listW : w;
	const label = names(v.jobs, () => listNameW(listW), d);
	const list = v.jobs.slice(first, first + rowsFor).map((x) => listRow(x, label.get(x.id) ?? "", x.id === v.sel, v.armed?.id === x.id, v.now, listW, d));
	if (v.jobs.length === 0) list.push(d.fg("muted", "  none"));
	if (v.jobs.length > rowsFor) list[list.length - 1] = d.truncateToWidth(list[list.length - 1], listW - 8, "", true) + d.fg("dim", (first + rowsFor) + "/" + v.jobs.length).padStart(0);
	while (list.length < rowsFor) list.push("");
	const det = j ? d.fg("muted", d.truncateToWidth(detail(j, v.now, d), L.outW, "…")) : "";
	const out = outputLines(v, j, src, info, L.outRows, L.outW, d);
	const lines: string[] = [d.truncateToWidth(head, w, "")];
	if (v.help) {
		// Help takes the whole body, so the full key list fits 80 by 24.
		lines.push(...helpLines(info.keyName).map((l, i) => d.truncateToWidth(i === 0 ? d.fg("accent", l) : l, w, "…")));
	} else if (L.side) {
		const right = [det, ...out];
		const bar = d.fg("dim", " │ ");
		for (let i = 0; i < Math.max(list.length, right.length); i++) lines.push(d.truncateToWidth(d.truncateToWidth(list[i] ?? "", L.listW, "", true) + bar + d.truncateToWidth(right[i] ?? "", L.outW, "", true), w, ""));
	} else {
		lines.push(...list.map((l) => d.truncateToWidth(l, w, "")));
		lines.push(det ? d.fg("dim", "─ ") + d.truncateToWidth(det, w - 2, "") : d.fg("dim", "─".repeat(Math.min(w, 40))));
		lines.push(...out);
	}
	lines.push(footer(v, j, w, d));
	const h = Math.max(1, v.h);
	while (lines.length < h) lines.splice(lines.length - 1, 0, "");
	if (lines.length > h) lines.splice(h - 1, lines.length - h);
	return lines.slice(0, h).map((l) => d.truncateToWidth(l, w, ""));
}
