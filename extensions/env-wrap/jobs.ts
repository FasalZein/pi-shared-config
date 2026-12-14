// Session jobs: every process group that a session's bash calls start ends
// when the session quits (owner rules 2026-11-17T13:32Z, design A).
//
// The registration contract is in the header of index.ts.
//
// Record format: folder ${TMPDIR}/pi-jobs/<session id>/ (TMPDIR of the pi
// process), mode 700; one file per group, named by its pgid (decimal, nothing
// else). Line 1: the pgid. Line 2: the leader start time
// (`LC_ALL=C TZ=UTC0 ps -o lstart= -p <pgid>`; empty when ps failed). Then
// zero or more lines: "call <token>" (the bash call that wrote the record is
// still in flight) or "<pid> <start time>" (a member witness). Writers publish
// whole files only: write a name that is not all digits, then rename.
// A bash call's shell is its group leader (pi spawns it detached), so it writes
// "$$"; it exits when the call ends, so its leftover jobs live on in a group
// without a leader. At the end of each call, env-wrap probes the call's own
// group with signal 0. When the group is empty, the records of empty groups
// are removed and no process is listed. Otherwise env-wrap records the call's
// surviving group members as witnesses and refreshes the witnesses of the
// other records whose identity still holds (one ps listing, as before).
// Identity: a group is ours while its leader runs with the recorded start time
// or a witness runs in the group with its recorded start time. Without that
// proof (also when the ps query fails) a group is never signalled: a leak, never
// a foreign kill. Limitation: a member forked after the last call's end and
// outliving every witness is not reached.
// Owner: the file "owner" in the folder (not all digits, so never a record)
// names the pi process that records into the folder: line 1 its pid, line 2
// its start time in the record form above. pid plus start time is the smallest
// form that survives pid reuse (one ps row; no extra file per call). A pi
// claims a folder that has no owner or a dead owner (it then also takes over
// the dead owner's records); it never replaces a live owner, and without an
// owner record it does not record at all: that call runs unrecorded (a leak,
// never a takeover). Claims are exclusive: the owner file is created with
// link(2), which fails when it exists.
// Stop: only on session_shutdown with reason "quit" (not reload, new, resume,
// fork, nor the reasonless stop that pi-subagents notes in subagents.ts:341-352).
// The quit stops every folder whose owner is this pi process (the current
// session's folder only when this process owns it), so sessions left by /new,
// /resume or /fork stop too, and a session another live pi records into does
// not.
// Crash cleanup: at session start (reason "startup"), a folder whose owner is
// gone (pid not running, or running with another start time) is first claimed:
// renamed atomically to ".reap-<session>-<hex>" (never a session id), after
// the session's pibg folder (to "reap-<session>-<hex>"). Only when the owner
// inside is still the dead one does cleanup stop the groups and pibg jobs of
// the renamed folders and delete them; otherwise it renames them back. A pi
// that opens the session meanwhile works in a fresh folder at the session path,
// so cleanup never stops its jobs. A live owner's folder, a folder without an
// owner file (written before owners existed), and every folder while ps fails
// stay as they are. A ".reap-" folder left by a cleanup that died is reaped
// again at a later start (or at its owner's quit when the owner lives).
// Groups that were never recorded (devenv daemons, herdr lanes, subagent
// children) are not touched. pibg jobs of the session stop through
// `pibg stop --mine`. Background runs (extensions/background-runs) are
// recorded here too: their shell's first line is the record line.
import { execFile, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

export const JOBS_VAR = "PI_SESSION_JOBS";
/** Per-call token: env-wrap sets it, the record line writes it and unsets it, the call's prune finds its record by it. */
export const CALL_VAR = "PI_SESSION_JOBS_CALL";
/** SIGTERM to SIGKILL grace: the same 5 s that bin/pibg uses (pibg:161-177, 50 polls of 0.1 s). */
export const GRACE_MS = 5000;
const POLL_MS = 100;
// macOS PID_MAX (xnu bsd/sys/proc_internal.h), as in bin/pibg.
const PID_MAX = 99999;
const RECORD = /^[1-9][0-9]*$/;

const validSession = (id: string | undefined): id is string => !!id && !id.includes("/") && !id.startsWith(".");
const validPgid = (n: number) => Number.isInteger(n) && n > 1 && n <= PID_MAX && n !== process.pid;
const norm = (s: string) => s.trim().split(/\s+/).join(" ");

/** The job folder of a session, or undefined for an id that is not a plain name. */
export function jobsDir(session: string | undefined, tmp = tmpdir()): string | undefined {
	return validSession(session) ? join(tmp, "pi-jobs", session) : undefined;
}

const OWNER = "owner";
let self: string | undefined;
/** This pi process as an owner file body ("<pid>\n<start time>\n"); undefined while ps fails. */
export function selfOwner(): string | undefined {
	if (self) return self;
	const r = spawnSync("ps", ["-o", "lstart=", "-p", String(process.pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC0" } });
	const started = r.status === 0 ? norm(r.stdout) : "";
	if (started) self = process.pid + "\n" + started + "\n";
	return self;
}

const readOwner = (dir: string): string | undefined => {
	try {
		return readFileSync(join(dir, OWNER), "utf8");
	} catch {
		return undefined;
	}
};

const ownDir = (dir: string) => {
	try {
		const s = lstatSync(dir);
		return s.isDirectory() && s.uid === process.getuid?.();
	} catch {
		return false;
	}
};

type Owner = { pid: number; started: string };
const parseOwner = (body: string | undefined): Owner | undefined => {
	const m = body === undefined ? null : /^(\d+)\n(.*\S)\n$/.exec(body);
	const pid = m ? Number(m[1]) : NaN;
	return m && Number.isInteger(pid) && pid > 1 && pid <= PID_MAX ? { pid, started: norm(m[2]) } : undefined;
};
/** The owner is provably gone: a successful ps query has no row for its pid with its start time. */
const ownerGone = (body: string): boolean => {
	const o = parseOwner(body);
	const table = o && procTable();
	if (!o || !table) return false;
	return table.get(o.pid)?.started !== o.started;
};
const tryRm = (f: string) => {
	try {
		rmSync(f, { force: true });
	} catch {
		// best effort
	}
};
const CLAIM_TRIES = 4;

/**
 * Create the folder (mode 700) and make sure this pi process owns it. true:
 * calls may record into it. false (record nothing): the folder is a symlink,
 * not a folder or not this user's; another live pi owns it; or ownership
 * cannot be established (ps fails, or claims keep racing).
 */
export function ensureJobsDir(dir: string): boolean {
	const me = selfOwner();
	if (!me) return false;
	const owner = join(dir, OWNER);
	for (let i = 0; i < CLAIM_TRIES; i++) {
		try {
			mkdirSync(dir, { recursive: true, mode: 0o700 });
		} catch {
			return false;
		}
		if (!ownDir(dir)) return false;
		const cur = readOwner(dir);
		if (cur === me) return true;
		if (cur !== undefined) {
			if (!ownerGone(cur)) return false;
			// Move the dead owner's file aside; when another claimant replaced it after the read, put that one back.
			const stale = join(dir, ".owner." + randomBytes(4).toString("hex") + ".stale");
			try {
				renameSync(owner, stale);
			} catch {
				continue;
			}
			let moved: string | undefined;
			try {
				moved = readFileSync(stale, "utf8");
			} catch {
				moved = undefined;
			}
			if (moved !== cur) {
				try {
					linkSync(stale, owner);
				} catch {
					// someone claimed meanwhile; the next round reads the result
				}
				tryRm(stale);
				continue;
			}
			tryRm(stale);
		}
		const tmp = join(dir, ".owner." + randomBytes(4).toString("hex") + ".tmp");
		try {
			writeFileSync(tmp, me, { mode: 0o600 });
			linkSync(tmp, owner); // exclusive: fails when another claimant was first; the next round checks
		} catch {
			// gone (cleanup renamed the folder) or taken: retry
		} finally {
			tryRm(tmp);
		}
	}
	return false;
}

/**
 * Shell line that records the calling shell's group. It runs first in the call,
 * before any env loads. It publishes atomically (temporary name, then rename),
 * and a failure never stops the user's command.
 */
export const RECORD_LINE =
	'{ printf \'%s\\n%s\\ncall %s\\n\' "$$" "$(LC_ALL=C TZ=UTC0 ps -o lstart= -p $$)" "${' + CALL_VAR + '-}" > "$' + JOBS_VAR + '/.$$.tmp" && command mv -f "$' + JOBS_VAR + '/.$$.tmp" "$' + JOBS_VAR + '/$$"; } 2>/dev/null || :; unset ' + CALL_VAR;

type Witness = { pid: number; started: string };
type Rec = { file: string; raw: string; pgid: number; started: string; call?: string; witnesses: Witness[] };

function readRecords(dir: string): Rec[] {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const out: Rec[] = [];
	for (const name of names) {
		if (!RECORD.test(name)) continue;
		const file = join(dir, name);
		try {
			if (!lstatSync(file).isFile()) continue;
			const raw = readFileSync(file, "utf8");
			const [first = "", started = "", ...rest] = raw.split("\n");
			const pgid = Number(first.trim());
			// A record that does not parse is left alone (never deleted, never signalled).
			if (first.trim() !== name || !validPgid(pgid)) continue;
			const rec: Rec = { file, raw, pgid, started: norm(started), witnesses: [] };
			for (const line of rest) {
				const call = /^call (\S+)$/.exec(line.trim());
				const w = /^(\d+) (.*\S)/.exec(line.trim());
				if (call) rec.call = call[1];
				else if (w) rec.witnesses.push({ pid: Number(w[1]), started: norm(w[2]) });
			}
			out.push(rec);
		} catch {
			// unreadable or gone: skip
		}
	}
	return out;
}

/** Remove a record only when it still holds what was read. */
function removeRead(r: Rec): void {
	try {
		if (readFileSync(r.file, "utf8") === r.raw) rmSync(r.file, { force: true });
	} catch {
		// gone
	}
}

/** Replace a record atomically with new witnesses, when it still holds what was read. */
function rewrite(r: Rec, members: Witness[]): void {
	const tmp = join(r.file, "..", "." + r.pgid + "." + randomBytes(4).toString("hex") + ".tmp");
	try {
		writeFileSync(tmp, [String(r.pgid), r.started, ...members.map((m) => m.pid + " " + m.started)].join("\n") + "\n", { mode: 0o600 });
		if (readFileSync(r.file, "utf8") === r.raw) renameSync(tmp, r.file);
	} catch {
		// gone or not writable: keep the record as it was
	} finally {
		rmSync(tmp, { force: true });
	}
}

const groupAlive = (pgid: number) => {
	try {
		process.kill(-pgid, 0);
		return true;
	} catch (err) {
		// EPERM: the group exists but is not ours to signal; it is not ours to stop either.
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
};

type Proc = { pgid: number; started: string };
/**
 * Every process of the system by pid: pgid and start time (one ps call; no
 * command lines). undefined when the query failed: ps did not exit 0, a line
 * did not parse, or the row of this process is missing. Only a successful
 * query proves that a pid is gone.
 */
const PS_ARGS = ["-A", "-o", "pid=,pgid=,lstart="];
const psEnv = () => ({ ...process.env, LC_ALL: "C", TZ: "UTC0" });
function procTable(): Map<number, Proc> | undefined {
	const r = spawnSync("ps", PS_ARGS, { encoding: "utf8", env: psEnv() });
	return r.error || r.status !== 0 ? undefined : parseTable(r.stdout);
}
/** procTable without blocking the event loop (crash cleanup runs while the session starts). */
function procTableAsync(): Promise<Map<number, Proc> | undefined> {
	return new Promise((done) => execFile("ps", PS_ARGS, { encoding: "utf8", env: psEnv(), maxBuffer: 16 << 20 }, (err, stdout) => done(err ? undefined : parseTable(stdout))));
}
function parseTable(stdout: string): Map<number, Proc> | undefined {
	const out = new Map<number, Proc>();
	for (const line of stdout.split("\n")) {
		if (!line.trim()) continue;
		const m = /^\s*(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line);
		if (!m) return undefined;
		out.set(Number(m[1]), { pgid: Number(m[2]), started: norm(m[3]) });
	}
	return out.has(process.pid) ? out : undefined;
}

const members = (pgid: number, table: Map<number, Proc>): Witness[] =>
	[...table].filter(([, p]) => p.pgid === pgid).map(([pid, p]) => ({ pid, started: p.started }));

/** The group is still the recorded one: its leader or a witness runs in it with the recorded start time. */
function owned(r: Rec, table: Map<number, Proc>): boolean {
	const same = (pid: number, started: string) => {
		const p = table.get(pid);
		return started !== "" && p !== undefined && p.pgid === r.pgid && p.started === started;
	};
	return same(r.pgid, r.started) || r.witnesses.some((w) => same(w.pid, w.started));
}

/**
 * Called after each bash call with its token. A call whose own group is empty
 * (signal 0 fails) starts no process listing: the records of empty groups go,
 * the others wait for a later call that leaves a job, or for the quit.
 * Otherwise, with one ps listing: the call's own record gets the
 * group's surviving members as witnesses (the call just ended, so they are its
 * leftovers). Other records: a group that still holds its identity gets fresh
 * witnesses; a gone or replaced group loses its record; a call still in flight
 * keeps its record. A failed ps query changes nothing.
 */
export function pruneJobs(dir: string, token?: string): void {
	const recs = readRecords(dir);
	if (!recs.length) return;
	const own = token === undefined ? undefined : recs.find((r) => r.call === token);
	if (!own || !groupAlive(own.pgid)) {
		for (const r of recs) if (!groupAlive(r.pgid)) removeRead(r);
		return;
	}
	const table = procTable();
	if (!table) return;
	for (const r of recs) {
		const now = members(r.pgid, table);
		if (!now.length) removeRead(r);
		else if (token !== undefined && r.call === token) rewrite(r, now);
		else if (r.call !== undefined) continue;
		else if (owned(r, table)) rewrite(r, now);
		else removeRead(r);
	}
}

export type StopReport = { stopped: number[]; killed: number[]; skipped: number[]; pibg?: string };

/**
 * Stop every recorded group of the folder that is provably ours (owned()):
 * SIGTERM, then SIGKILL after graceMs of wall time to a group that still runs
 * and is still provably ours. A group without that proof, or any group when
 * the ps query fails, is skipped and never signalled.
 */
export async function stopJobs(dir: string, graceMs = GRACE_MS, known?: Map<number, Proc>): Promise<StopReport> {
	const recs = readRecords(dir);
	const report: StopReport = { stopped: [], killed: [], skipped: [] };
	if (!recs.length) return report;
	const table = known ?? procTable();
	if (!table) {
		report.skipped = recs.map((r) => r.pgid);
		return report;
	}
	const ours: Rec[] = [];
	for (const r of recs) {
		if (owned(r, table)) ours.push(r);
		else {
			if (members(r.pgid, table).length) report.skipped.push(r.pgid);
			removeRead(r);
		}
	}
	const signal = (pgid: number, sig: NodeJS.Signals) => {
		try {
			process.kill(-pgid, sig);
		} catch {
			// already gone
		}
	};
	for (const r of ours) signal(r.pgid, "SIGTERM");
	const deadline = Date.now() + graceMs;
	let left = ours.filter((r) => groupAlive(r.pgid));
	while (left.length && Date.now() < deadline) {
		await new Promise((done) => setTimeout(done, POLL_MS));
		left = left.filter((r) => groupAlive(r.pgid));
	}
	// Identity again before SIGKILL: the group may have ended and its number been reused meanwhile.
	const again = left.length ? procTable() : undefined;
	for (const r of ours) {
		if (!left.includes(r)) {
			report.stopped.push(r.pgid);
			removeRead(r);
		} else if (again && owned(r, again)) {
			signal(r.pgid, "SIGKILL");
			report.killed.push(r.pgid);
			removeRead(r);
		} else {
			report.skipped.push(r.pgid);
			if (again) removeRead(r);
		}
	}
	return report;
}

/** `pibg stop --mine` for a session (pibg reads its records under TMPDIR/pi-pibg/<id>). */
export function stopPibg(pibg: string, session: string, tmp = tmpdir()): Promise<string> {
	return new Promise((done) => {
		const child = spawn(pibg, ["stop", "--mine"], { env: { ...process.env, PI_SESSION_ID: session, TMPDIR: tmp }, stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		child.stdout.on("data", (b) => (out += b));
		child.stderr.on("data", (b) => (out += b));
		child.on("error", (err) => done("pibg: " + err.message));
		child.on("close", () => done(out.trim()));
	});
}

/**
 * session_shutdown: on reason "quit" only, stop the recorded groups and the
 * session's pibg jobs at the same time. Any other reason (reload, new, resume,
 * fork, or none) leaves them running.
 */
export async function onShutdown(reason: string | undefined, session: string, pibg: string, tmp = tmpdir(), graceMs = GRACE_MS): Promise<StopReport | undefined> {
	const dir = jobsDir(session, tmp);
	const me = selfOwner();
	// Only a folder this pi process owns: another live pi's session, or an unprovable owner, is left alone.
	if (reason !== "quit" || !dir || !me || readOwner(dir) !== me) return undefined;
	const [report, pibgOut] = await Promise.all([stopJobs(dir, graceMs), stopPibg(pibg, session, tmp)]);
	removeEmpty(dir, me);
	return { ...report, pibg: pibgOut };
}

/**
 * Remove a folder that holds no record any more: its owner file only while it
 * still holds owner (another process may have claimed the folder meanwhile),
 * leftover temporary files of a crashed writer when owner is dead, then the
 * folder. A skipped record or a new registration keeps the folder.
 */
function removeEmpty(dir: string, owner: string | undefined, dead = false): void {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return;
	}
	if (names.some((n) => RECORD.test(n))) return;
	if (owner !== undefined && readOwner(dir) === owner) tryRm(join(dir, OWNER));
	// Only in a claimed reap folder: no other process writes there.
	if (dead) for (const n of names) if (/^\..*\.(tmp|stale)$/.test(n)) tryRm(join(dir, n));
	try {
		rmdirSync(dir);
	} catch {
		// not empty or gone
	}
}

/** A cleanup's claim name: not all digits, not a session id (leading dot), never followed as a session. */
const REAP = /^\.reap-(.+)-[0-9a-f]{8}$/;
/** session: the session id for a folder at its session path; undefined for a reap folder. */
type Folder = { name: string; dir: string; session?: string; owner: string | undefined };
function folders(tmp: string): Folder[] {
	const root = join(tmp, "pi-jobs");
	let names: string[];
	try {
		names = readdirSync(root);
	} catch {
		return [];
	}
	return names
		.filter((n) => validSession(n) || REAP.test(n))
		.map((name) => ({ name, dir: join(root, name), session: validSession(name) ? name : undefined }))
		.filter((f) => ownDir(f.dir))
		.map((f) => ({ ...f, owner: readOwner(f.dir) }));
}

/**
 * session_shutdown "quit": stop every folder whose owner is this pi process:
 * the current session's (when owned), sessions left by /new, /resume or /fork,
 * and reap folders a cleanup could not hand back.
 */
export async function onQuit(session: string, pibg: string, tmp = tmpdir(), graceMs = GRACE_MS): Promise<Map<string, StopReport | undefined>> {
	const out = new Map<string, StopReport | undefined>();
	const me = selfOwner();
	if (!me) return out;
	const mine = folders(tmp).filter((f) => f.owner === me);
	const sessions = new Set([session, ...mine.flatMap((f) => (f.session ? [f.session] : []))]);
	await Promise.all([
		...[...sessions].map(async (s) => out.set(s, await onShutdown("quit", s, pibg, tmp, graceMs))),
		...mine
			.filter((f) => !f.session)
			.map(async (f) => {
				await stopJobs(f.dir, graceMs);
				removeEmpty(f.dir, me);
			}),
	]);
	return out;
}

export type CleanupReport = { cleaned: string[]; live: string[]; unowned: string[]; psFailed?: true };

type Claim = { name: string; from: string; dir: string; owner: string; pibgFrom?: string; pibg?: string };
const tryRename = (from: string, to: string) => {
	try {
		renameSync(from, to);
		return true;
	} catch {
		return false;
	}
};
/**
 * Claim a dead owner's folder: rename the session's pibg folder, then the job
 * folder, to reap names, and keep them only while the owner inside is still
 * the one read before (a pi that claimed the session in between gets both
 * back). A pi that opens the session after the rename works in fresh folders.
 */
function claim(f: Folder & { owner: string }, tmp: string): Claim | undefined {
	const id = randomBytes(4).toString("hex");
	const label = f.session ?? REAP.exec(f.name)![1];
	const c: Claim = { name: f.name, from: f.dir, dir: join(tmp, "pi-jobs", ".reap-" + label + "-" + id), owner: f.owner };
	// pibg first: a pibg job needs a bash call, and a bash call needs a claimed job folder, so a pi that claims
	// the session after the job folder's rename can only have pibg jobs in a pibg folder created after this one.
	// A reap folder's session may belong to a live pi again: its pibg folder is not touched.
	if (f.session) {
		const from = join(tmp, "pi-pibg", f.session);
		const to = join(tmp, "pi-pibg", "reap-" + f.session + "-" + id);
		if (ownDir(from) && tryRename(from, to)) Object.assign(c, { pibgFrom: from, pibg: to });
	}
	if (tryRename(f.dir, c.dir) && readOwner(c.dir) === f.owner) return c;
	unclaim(c, existsSync(c.dir));
	return undefined;
}
/** Hand a claim back. A path taken again meanwhile keeps the reap folder (its owner's quit or a later start reaps it). */
function unclaim(c: Claim, renamed = true): void {
	if (renamed) tryRename(c.dir, c.from);
	if (c.pibg && c.pibgFrom) tryRename(c.pibg, c.pibgFrom);
}
/** Delete a reaped pibg folder once no pibg record is left in it. */
function removePibg(dir: string): void {
	try {
		if (!readdirSync(dir).some((n) => n.endsWith(".pid"))) rmSync(dir, { recursive: true, force: true });
	} catch {
		// gone
	}
}
const pidGone = (pid: number) => {
	try {
		process.kill(pid, 0);
		return false;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === "ESRCH";
	}
};

/**
 * Crash cleanup: stop and remove every folder whose owner pi process is gone
 * (pid not running, or running with another start time). An owner whose pid
 * does not run is dead without a ps query, so its folder is claimed before the
 * query; the others are decided by one ps query and claimed after it. A live
 * owner's folder and a folder without a valid owner file are never touched;
 * while ps fails, claims are handed back and nothing is signalled.
 */
export async function cleanupDead(pibg: string, tmp = tmpdir(), graceMs = GRACE_MS): Promise<CleanupReport> {
	const report: CleanupReport = { cleaned: [], live: [], unowned: [] };
	const owned: (Folder & Owner & { owner: string })[] = [];
	for (const f of folders(tmp)) {
		const o = parseOwner(f.owner);
		if (o && f.owner !== undefined) owned.push({ ...f, ...o, owner: f.owner });
		else report.unowned.push(f.name);
	}
	if (!owned.length) return report;
	const claims: Claim[] = [];
	const pending: typeof owned = [];
	for (const f of owned) {
		if (!pidGone(f.pid)) pending.push(f);
		else {
			const c = claim(f, tmp);
			if (c) claims.push(c);
		}
	}
	const table = await procTableAsync();
	if (!table) {
		for (const c of claims) unclaim(c);
		return { ...report, psFailed: true };
	}
	for (const f of pending) {
		if (table.get(f.pid)?.started === f.started) report.live.push(f.name);
		else {
			const c = claim(f, tmp);
			if (c) claims.push(c);
		}
	}
	// The claimed folders hold the dead owner's records only, so this table is current for them.
	await Promise.all(
		claims.map(async (c) => {
			await Promise.all([stopJobs(c.dir, graceMs, table), c.pibg ? stopPibg(pibg, basename(c.pibg), tmp) : ""]);
			removeEmpty(c.dir, c.owner, true);
			if (c.pibg) removePibg(c.pibg);
			report.cleaned.push(c.name);
		}),
	);
	return report;
}
