// Every command bin/proto-serve and its share guard spawn, each with a time limit, and the reads built on them
// (this session's pibg jobs, the listeners on a port and their process groups).
// Why limits: every proto-serve command runs inside the session lock (cli.ts), so one stuck call (a hung
// tailscaled, a pibg waiting on its own lock) would hold that lock and keep "proto-serve stop" from running. With a
// limit on every call and a deadline on every wait loop, each command ends in bounded time, and stop, which waits
// for the lock longer than that bound (LOCK_WAIT_S in cli.ts), always gets its turn. A call that hits its limit is
// killed (SIGKILL) and counts as failed, never as success.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export class Fail extends Error {}
const HERE = dirname(fileURLToPath(import.meta.url));
export const PIBG = join(HERE, "..", "..", "pibg");

/** Time limits in ms, one per kind of call. */
export const LIMIT = {
	/** pibg start: its own session lock waits up to 30 s, then about 0.5 s of start checks and ps calls. */
	pibgStart: 40_000,
	/** pibg stop: lock up to 30 s, SIGTERM then up to 5 s before SIGKILL, then up to 5 s for the exit monitor: 41 s. */
	pibgStop: 45_000,
	/** pibg list: takes no lock; one ps per record. */
	pibgList: 10_000,
	/** tailscale status --json and tailscale serve status --json: read-only calls to the local daemon that answer in
	 * well under a second when it is up; a hung daemon must not hold the lock. (The confirm wait passes a shorter one.) */
	tailscale: 10_000,
	/** lsof, ps, git rev-parse: local reads of the process table or the repository. */
	local: 10_000,
	/** moshi-hook notify: one push, best effort; a slow push is dropped with a warning, the page is up anyway. */
	push: 10_000,
	/** open: hands the URL to LaunchServices and returns at once. */
	open: 10_000,
} as const;

export type Ran = { ok: boolean; status: number | null; out: string; err: string; failure?: string };
/** Runs a command with a time limit; failure names why (no answer in time, not found, exit code). */
export function run(cmd: string, args: string[], ms: number): Ran & { pid?: number } {
	// LC_ALL=C: ps prints lstart in the one format Date.parse reads ("Thu Dec 10 18:42:01 2026").
	const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: ms, killSignal: "SIGKILL" });
	const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
	const failure = code === "ETIMEDOUT" ? `${cmd} gave no answer within ${ms / 1000} s` : r.error ? `${cmd}: ${r.error.message}` : r.status !== 0 ? `${cmd} ${args[0] ?? ""} exited ${r.status ?? r.signal}` : undefined;
	return { ok: !failure, status: r.status, out: r.stdout ?? "", err: r.stderr ?? "", failure, pid: r.pid };
}

export function pibg(...args: string[]): Ran {
	const ms = args[0] === "start" ? LIMIT.pibgStart : args[0] === "stop" ? LIMIT.pibgStop : LIMIT.pibgList;
	return run(PIBG, args, ms);
}

/** This session's live pibg jobs: name -> process group. pibg lists a job only when its record's pid and start
 * time (or a recorded member's) match the kernel's process table. Throws when the list cannot be read: a job is
 * never taken as gone on a failed read. */
export function jobs(): Map<string, number> {
	const r = pibg("list");
	if (!r.ok) throw new Fail(`cannot read this session's job list: ${r.failure} ${r.err.trim()}`.trim());
	const m = new Map<string, number>();
	for (const l of r.out.split("\n")) {
		const [name, pid] = l.split("\t");
		if (name && /^\d+$/.test(pid ?? "")) m.set(name, Number(pid));
	}
	return m;
}
export const running = (job: string | undefined) => !!job && jobs().has(job);

/** The pids listening on TCP port (lsof exits 1 when there are none). Throws when lsof gives no answer. */
export function listenerPids(port: number): number[] {
	const r = run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"], LIMIT.local);
	if (!r.ok && r.status !== 1) throw new Fail(`cannot list the listeners on port ${port}: ${r.failure}`);
	return [...new Set(r.out.split("\n").filter((l) => /^p\d+$/.test(l)).map((l) => Number(l.slice(1))))];
}
/** One ps field of a pid ("" when the pid is gone). Throws when ps gives no answer. */
export function psField(pid: number, field: string): string {
	const r = run("ps", ["-o", field + "=", "-p", String(pid)], LIMIT.local);
	if (r.failure && r.status === null) throw new Fail(`ps gave no answer: ${r.failure}`);
	return r.out.trim();
}

export type Holder = { kind: "empty" } | { kind: "held"; job: string } | { kind: "foreign"; pid: number; comm: string };
/** Who listens on the port: nobody, one job of this session (the owner, when given), or something else (a pid
 * outside that job's process group). A pid gone between lsof and ps listens no more and is skipped (live try 1:
 * the page's old server, ending during --replace, was taken for a stranger). extra: a process group whose
 * listeners count as the owner's (the old server's group during a replace, guard.ts). */
export function portHolder(port: number, owner?: string, extra?: number): Holder {
	const pids = listenerPids(port);
	if (pids.length === 0) return { kind: "empty" };
	const byGroup = new Map([...jobs()].map(([n, g]) => [g, n]));
	let job = "";
	for (const pid of pids) {
		const pg = psField(pid, "pgid");
		if (pg === "") continue;
		const j = owner !== undefined && extra !== undefined && Number(pg) === extra ? owner : byGroup.get(Number(pg));
		if (!j || (owner !== undefined && j !== owner) || (job && j !== job)) return { kind: "foreign", pid, comm: psField(pid, "comm") };
		job = j;
	}
	return job ? { kind: "held", job } : { kind: "empty" };
}

// --- tailscale serve status: read only.
/** tailscale serve status --json, or null when the call fails, gives no answer in time or no JSON. */
export function serveStatus(ms: number = LIMIT.tailscale): any | null {
	const r = run("tailscale", ["serve", "status", "--json"], ms);
	if (!r.ok) return null;
	try {
		return JSON.parse(r.out || "{}");
	} catch {
		return null;
	}
}
const configs = (cfg: any): any[] => [cfg, ...Object.values(cfg?.Foreground ?? {})].filter(Boolean);
/** True when this port appears anywhere in the tailnet serve config (TCP, Web or AllowFunnel). The real shape
 * (live try 1): {"Foreground":{"<id>":{"TCP":{"<port>":{"HTTP":true}},"Web":{"<dns name>:<port>":{"Handlers":
 * {"/":{"Proxy":"http://127.0.0.1:<port>"}}}}}}}. */
export function portInServeConfig(cfg: any, port: number): boolean {
	const end = (k: string) => k.endsWith(":" + port);
	return configs(cfg).some((c) => Object.hasOwn(c.TCP ?? {}, String(port)) || Object.keys(c.Web ?? {}).some(end) || Object.keys(c.AllowFunnel ?? {}).some(end));
}
/** True when a Foreground entry maps exactly this tailnet port (HTTP) to http://127.0.0.1:<port>. */
export function portMapped(cfg: any, port: number): boolean {
	return Object.values(cfg?.Foreground ?? {}).some((c: any) =>
		c?.TCP?.[String(port)]?.HTTP === true &&
		Object.entries(c.Web ?? {}).some(([k, w]: [string, any]) => k.endsWith(":" + port) && w?.Handlers?.["/"]?.Proxy === `http://127.0.0.1:${port}`));
}
export const sleepMs = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Polls tailscale serve status --json up to ms until the port is gone from it. True only after a READ that does
 * not show the port; a failed, slow or non-JSON read counts as "not yet", and the deadline answers false. */
export function waitPortGone(port: number, ms: number): boolean {
	const end = Date.now() + ms;
	for (;;) {
		const cfg = serveStatus(Math.max(1000, Math.min(LIMIT.tailscale, end - Date.now())));
		if (cfg && !portInServeConfig(cfg, port)) return true;
		if (Date.now() >= end) return false;
		sleepMs(250);
	}
}

// --- Ending a share's process group: the guard (its own group), the tool (a share job's group after the job is
// gone). The real tailscale on the owner's Mac is a shell script that runs the app's binary as a child without
// exec, so ending the share command's pid ends only the shell (live try 1); every member of the group goes.

/** SIGTERM, then this long for the group to empty, then SIGKILL. Under pibg stop's 5 s before its own SIGKILL. */
export const GROUP_TERM_WAIT_MS = 2000;
type Proc = { pid: number; ppid: number; pgid: number; zombie: boolean; start: number };
/** The process table, without the ps process that read it. Throws when ps fails. */
export function procTable(): Proc[] {
	const r = run("ps", ["-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="], LIMIT.local);
	if (!r.ok) throw new Fail(`cannot read the process table: ${r.failure}`);
	const out: Proc[] = [];
	for (const l of r.out.split("\n")) {
		const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
		if (!m || Number(m[1]) === r.pid) continue;
		out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), zombie: m[4].startsWith("Z"), start: Date.parse(m[5]) });
	}
	return out;
}
/** The guard's start time (ms, from ps lstart: whole seconds), NaN when the pid is gone. */
export const startOf = (pid: number) => Date.parse(psField(pid, "lstart"));

export type GroupRule = {
	/** pids never signalled (the guard itself). */
	exclude?: number[];
	/** The group leader's start time when the group was made. The group counts as that same group only while no
	 * process has the leader's pid or the one that has it started then (a process group id is never handed out
	 * again while any member lives), and a member counts only when it started at or after it. */
	since?: number;
};
/** The live members of group g that the rule lets this caller signal. */
export function groupMembers(g: number, rule: GroupRule = {}): number[] {
	const t = procTable();
	if (rule.since !== undefined) {
		const leader = t.find((p) => p.pid === g);
		if (leader && leader.start !== rule.since) return [];
	}
	return t.filter((p) => p.pgid === g && !p.zombie && !(rule.exclude ?? []).includes(p.pid) && (rule.since === undefined || p.start >= rule.since)).map((p) => p.pid);
}
/** Ends every member of group g the rule allows: SIGTERM, up to waitMs for them to go, then SIGKILL; the group of
 * each pid is read again right before each signal, so a pid that left the group (or was handed out again) is never
 * signalled. Returns the members still alive afterwards. Never signals a group as a whole. */
export function endGroup(g: number, rule: GroupRule = {}, waitMs = GROUP_TERM_WAIT_MS): number[] {
	if (!Number.isInteger(g) || g < 2) return [];
	const signal = (sig: NodeJS.Signals) => {
		for (const pid of groupMembers(g, rule)) {
			if (psField(pid, "pgid") !== String(g)) continue;
			try {
				process.kill(pid, sig);
			} catch {
				// gone meanwhile
			}
		}
	};
	signal("SIGTERM");
	const end = Date.now() + waitMs;
	while (groupMembers(g, rule).length > 0 && Date.now() < end) sleepMs(100);
	if (groupMembers(g, rule).length === 0) return [];
	signal("SIGKILL");
	const end2 = Date.now() + 1000;
	while (groupMembers(g, rule).length > 0 && Date.now() < end2) sleepMs(100);
	return groupMembers(g, rule);
}
