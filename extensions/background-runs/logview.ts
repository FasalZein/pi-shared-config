/**
 * Bounded reads of a job's log for the panel: an incremental line index (one offset per INDEX_STEP lines, so a
 * log of millions of lines costs kilobytes), windows of lines, the tail, and an incremental plain-text search.
 * Each call reads at most a fixed number of bytes whatever the line lengths, so a keypress never waits on a
 * whole-file read; a line longer than LINE_CAP bytes is cut with CUT_MARK.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { open } from "node:fs/promises";

export const INDEX_STEP = 256;
/** Bytes one scan or search step reads at most (one panel pump), and the time it may take. */
export const SCAN_BUDGET = 64 * 1024 * 1024;
export const STEP_MS = 15;
/** Longest line kept for the screen; the rest of a longer line is not read. */
export const LINE_CAP = 8192;
/** A line start this many bytes past the previous mark gets a mark of its own (LogIndex). */
export const MARK_BYTES = 65_536;
export const MAX_MATCHES = 10_000;
const CHUNK = 65_536;

function withFd<T>(path: string, f: (fd: number, size: number) => T): T | undefined {
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return undefined;
	}
	try {
		return f(fd, fstatSync(fd).size);
	} finally {
		closeSync(fd);
	}
}

export class LogIndex {
	readonly path: string;
	/** Bytes scanned. */
	scanned = 0;
	/** Newlines seen. */
	newlines = 0;
	/**
	 * Marks: markLine[k] starts at byte markOff[k]. A line start is marked every INDEX_STEP lines, and also when it
	 * lies MARK_BYTES or more past the previous mark, so between two marks lie at most INDEX_STEP lines and, apart
	 * from the last line before the next mark, fewer than MARK_BYTES bytes. A read then never scans more than
	 * MARK_BYTES + LINE_CAP bytes per mark it passes, whatever the line lengths (review of jobs-wait, P2).
	 */
	markLine: number[] = [0];
	markOff: number[] = [0];
	/** The last scanned byte was not a newline: a partial last line counts as a line. */
	partial = false;
	gone = false;
	/** The last window read, reused while the index has not grown (every redraw asks for the same window). */
	private cache: { from: number; count: number; scanned: number; lines: string[] } | undefined;
	constructor(path: string) {
		this.path = path;
	}
	total(): number {
		return this.newlines + (this.partial ? 1 : 0);
	}
	/** Scan at most budget new bytes; true when bytes are left. */
	scan(budget = SCAN_BUDGET): boolean {
		const r = withFd(this.path, (fd, size) => {
			let left = budget;
			const t0 = Date.now();
			const buf = Buffer.allocUnsafe(CHUNK);
			while (this.scanned < size && left > 0 && Date.now() - t0 < STEP_MS) {
				const n = readSync(fd, buf, 0, Math.min(CHUNK, size - this.scanned, left), this.scanned);
				if (n <= 0) break;
				for (let i = buf.indexOf(10); i >= 0 && i < n; i = buf.indexOf(10, i + 1)) {
					this.newlines++;
					const at = this.scanned + i + 1;
					if (this.newlines % INDEX_STEP === 0 || at - (this.markOff.at(-1) ?? 0) >= MARK_BYTES) {
						this.markLine.push(this.newlines);
						this.markOff.push(at);
					}
				}
				this.partial = buf[n - 1] !== 10;
				this.scanned += n;
				left -= n;
			}
			return this.scanned < size;
		});
		if (r === undefined) this.gone = true;
		return r ?? false;
	}
	/** The last mark at or before line. */
	private markAt(line: number): number {
		let lo = 0;
		let hi = this.markLine.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (this.markLine[mid] <= line) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	}
	/**
	 * Lines [from, from + count) of the indexed part. A line longer than LINE_CAP bytes is cut there and ends in
	 * CUT_MARK. Reads at most (count + 1) x (MARK_BYTES + LINE_CAP) bytes; the same window again reads nothing.
	 */
	read(from: number, count: number): string[] {
		const total = this.total();
		if (count <= 0 || from >= total) return [];
		const c = this.cache;
		if (c && c.from === from && c.count === count && c.scanned === this.scanned) return c.lines;
		const out: string[] = [];
		const end = this.scanned;
		withFd(this.path, (fd) => {
			let mi = this.markAt(from);
			let line = this.markLine[mi];
			let pos = this.markOff[mi];
			const emit = (b: Buffer, cut: boolean) => {
				if (line >= from) out.push(cutText(b, cut));
			};
			while (pos < end && line < from + count && line < total) {
				while (mi + 1 < this.markLine.length && this.markLine[mi + 1] <= line) mi++;
				const next = mi + 1 < this.markLine.length ? mi + 1 : -1;
				if (next >= 0 && this.markLine[next] === line + 1) {
					// The line's end is known: read only its first LINE_CAP bytes (and one more, to cut on a character boundary).
					const len = this.markOff[next] - 1 - pos;
					if (line >= from) emit(readAt(fd, pos, Math.min(len, LINE_CAP + 1)), len > LINE_CAP);
					pos = this.markOff[next];
					line++;
					continue;
				}
				// Lines that start before markOff[mi] + MARK_BYTES: their ends lie in this block (or at the next mark).
				const limit = Math.min(end, Math.max(pos + 1, this.markOff[mi] + MARK_BYTES), next >= 0 ? this.markOff[next] : end);
				const block = readAt(fd, pos, limit - pos);
				let start = 0;
				for (let i = block.indexOf(10); i >= 0 && line < from + count; i = block.indexOf(10, start)) {
					emit(block.subarray(start, Math.min(i, start + LINE_CAP + 1)), i - start > LINE_CAP);
					line++;
					start = i + 1;
				}
				if (line >= from + count) break;
				pos += start;
				if (start < block.length) {
					// A line with no end in the block: it ends at the next mark, or it is the partial last line.
					const lineEnd = next >= 0 && this.markLine[next] === line + 1 ? this.markOff[next] - 1 : end;
					const len = lineEnd - pos;
					emit(start + LINE_CAP + 1 <= block.length ? block.subarray(start, start + LINE_CAP + 1) : readAt(fd, pos, Math.min(len, LINE_CAP + 1)), len > LINE_CAP);
					line++;
					pos = next >= 0 && this.markLine[next] === line ? this.markOff[next] : end;
				}
			}
		});
		this.cache = { from, count, scanned: this.scanned, lines: out };
		return out;
	}
}

function readAt(fd: number, pos: number, len: number): Buffer {
	const buf = Buffer.allocUnsafe(Math.max(0, len));
	const n = len > 0 ? readSync(fd, buf, 0, len, pos) : 0;
	return buf.subarray(0, n);
}
/** A line longer than LINE_CAP bytes is cut and ends in this mark. */
export const CUT_MARK = "…";
/** The longest prefix of b of at most LINE_CAP bytes that ends on a UTF-8 character boundary. */
function capBytes(b: Buffer): Buffer {
	if (b.length <= LINE_CAP) return b;
	let end = LINE_CAP;
	// Back off continuation bytes (10xxxxxx) so the cut never splits a character.
	while (end > 0 && (b[end] & 0xc0) === 0x80) end--;
	return b.subarray(0, end);
}
function cutText(b: Buffer, cut: boolean): string {
	return cut ? capBytes(b).toString("utf8") + CUT_MARK : b.toString("utf8");
}
/**
 * The one rule for a long line on the screen, following and scrolled back alike: over LINE_CAP bytes (UTF-8), it is
 * cut on a character boundary and ends in CUT_MARK.
 */
export function capLine(line: string): string {
	if (line.length * 3 <= LINE_CAP) return line;
	const b = Buffer.from(line, "utf8");
	return b.length > LINE_CAP ? cutText(b, true) : line;
}

/** The last bytes of a log, read at their position (never the whole file); error set when the read failed. */
export function readEnd(path: string, maxBytes: number): { text: string; size: number; bytes: number; error?: string } {
	try {
		const r = withFdOrThrow(path, (fd, size) => {
			const len = Math.min(size, maxBytes);
			const b = readAt(fd, size - len, len);
			return { text: b.toString("utf8"), size, bytes: b.length };
		});
		return r;
	} catch (e) {
		return { text: "", size: 0, bytes: 0, error: (e as NodeJS.ErrnoException).code ?? String(e) };
	}
}
/** readEnd off the event loop's critical path (fs/promises: the read runs in libuv's pool). */
export async function readEndAsync(path: string, maxBytes: number): Promise<{ text: string; size: number; bytes: number; error?: string }> {
	let h: import("node:fs/promises").FileHandle | undefined;
	try {
		h = await open(path, "r");
		const size = (await h.stat()).size;
		const len = Math.min(size, maxBytes);
		const buf = Buffer.alloc(len);
		const { bytesRead } = await h.read(buf, 0, len, size - len);
		return { text: buf.subarray(0, bytesRead).toString("utf8"), size, bytes: bytesRead };
	} catch (e) {
		return { text: "", size: 0, bytes: 0, error: (e as NodeJS.ErrnoException).code ?? String(e) };
	} finally {
		await h?.close().catch(() => {});
	}
}
function withFdOrThrow<T>(path: string, f: (fd: number, size: number) => T): T {
	const fd = openSync(path, "r");
	try {
		return f(fd, fstatSync(fd).size);
	} finally {
		closeSync(fd);
	}
}

/** The last count lines of a file, from at most bytes at its end (follow mode: no index needed). */
export function tailLines(path: string, count: number, bytes = 256 * 1024): string[] | undefined {
	return withFd(path, (fd, size) => {
		const len = Math.min(size, bytes);
		const buf = Buffer.allocUnsafe(len);
		const n = readSync(fd, buf, 0, len, size - len);
		let text = buf.subarray(0, n).toString("utf8");
		if (text.endsWith("\n")) text = text.slice(0, -1);
		if (n === 0) return [];
		const lines = text.split("\n");
		if (len < size) lines.shift();
		return lines.slice(-count).map(capLine);
	});
}

/** Case-insensitive unless the term has an upper-case letter (less's smartcase). */
export function matcher(term: string): (line: string) => boolean {
	if (term !== term.toLowerCase()) return (l) => l.includes(term);
	const t = term.toLowerCase();
	return (l) => l.toLowerCase().includes(t);
}

/** An incremental search over a log: step() reads at most budget bytes; matches are line numbers. */
export class LogSearch {
	readonly path: string;
	readonly term: string;
	private test: (line: string) => boolean;
	private pos = 0;
	private line = 0;
	private rest = "";
	matches: number[] = [];
	done = false;
	private clean: (s: string) => string;
	constructor(path: string, term: string, clean: (s: string) => string) {
		this.clean = clean;
		this.path = path;
		this.term = term;
		this.test = matcher(term);
		const t = term === term.toLowerCase() ? term.toLowerCase() : term;
		this.latinTerm = Buffer.from(t, "utf8").toString("latin1");
		this.ascii = !/[^\x20-\x7e]/.test(term);
	}
	private latinTerm: string;
	/** The fast path compares latin1 text, which is exact for ASCII terms only. */
	private ascii: boolean;
	step(budget = SCAN_BUDGET): void {
		if (this.done) return;
		const r = withFd(this.path, (fd, size) => {
			let left = budget;
			const t0 = Date.now();
			const buf = Buffer.allocUnsafe(CHUNK);
			const lower = this.term === this.term.toLowerCase();
			while (this.pos < size && left > 0 && this.matches.length < MAX_MATCHES && Date.now() - t0 < STEP_MS) {
				const n = readSync(fd, buf, 0, Math.min(CHUNK, size - this.pos, left), this.pos);
				if (n <= 0) break;
				this.pos += n;
				left -= n;
				const text = this.rest + buf.subarray(0, n).toString("latin1");
				// Fast path: a chunk whose raw text cannot hold the term (no escape sequence or carriage return to strip
				// either) only advances the line count.
				const hay = lower ? text.toLowerCase() : text;
				if (this.ascii && !hay.includes(this.latinTerm) && !text.includes("\u001b") && !text.includes("\r")) {
					const last = text.lastIndexOf("\n");
					if (last >= 0) {
						for (let i = text.indexOf("\n"); i >= 0 && i <= last; i = text.indexOf("\n", i + 1)) this.line++;
						this.rest = text.slice(last + 1).slice(-LINE_CAP);
					} else this.rest = text.slice(-LINE_CAP);
					continue;
				}
				const parts = text.split("\n");
				this.rest = (parts.pop() ?? "").slice(-LINE_CAP);
				for (const p of parts) {
					if (this.test(this.clean(Buffer.from(p.slice(0, LINE_CAP), "latin1").toString("utf8")))) this.matches.push(this.line);
					this.line++;
				}
			}
			return this.pos >= size || this.matches.length >= MAX_MATCHES;
		});
		if (r === undefined || r) {
			if (this.rest && this.test(this.clean(Buffer.from(this.rest, "latin1").toString("utf8"))) && this.matches.length < MAX_MATCHES) this.matches.push(this.line);
			this.done = true;
		}
	}
}
