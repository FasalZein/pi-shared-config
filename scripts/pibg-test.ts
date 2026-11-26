import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Process tests for bin/pibg of this checkout (spec F27, W32). Each test uses its own
// TMPDIR, so the pid records land in <root>/pi-pibg/<PI_SESSION_ID>/.
const PIBG = join(dirname(fileURLToPath(import.meta.url)), "../bin/pibg");
// A command whose process group holds three processes: sh and two sleeps.
const TREE = ["sh", "-c", "sleep 300 & sleep 300"];

type Run = { status: number | null; stdout: string; stderr: string };

function setup(t: { after: (fn: () => void) => void }) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pibg-test-")));
	const groups = new Set<number>();
	const pibg = (session: string, ...args: string[]): Run => {
		const env = { ...process.env, TMPDIR: root, PI_SESSION_ID: session };
		const r = spawnSync(PIBG, args, { env, encoding: "utf8" });
		return { status: r.status, stdout: r.stdout, stderr: r.stderr };
	};
	const start = (session: string, name: string, cmd = TREE) => {
		const r = pibg(session, "start", name, "--", ...cmd);
		assert.equal(r.status, 0, r.stderr);
		const pid = Number(readFileSync(join(root, "pi-pibg", session, name + ".pid"), "utf8").split("\n")[0]);
		groups.add(pid);
		return pid;
	};
	// An unrelated process in a group of its own, as another agent's server would be.
	const unrelated = () => {
		const child = spawn("sleep", ["300"], { detached: true, stdio: "ignore" });
		child.unref();
		groups.add(child.pid!);
		return child.pid!;
	};
	const pibgAsync = (session: string, ...args: string[]) => {
		const child = spawn(PIBG, args, { env: { ...process.env, TMPDIR: root, PI_SESSION_ID: session } });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (d) => (stdout += d));
		child.stderr.on("data", (d) => (stderr += d));
		return new Promise<Run>((resolve) => child.on("close", (status) => resolve({ status, stdout, stderr })));
	};
	/** A process group the test started through pibg, for cleanup. */
	const track = (pid: number) => groups.add(pid);
	t.after(() => {
		for (const g of groups) {
			try {
				process.kill(-g, "SIGKILL");
			} catch {
				// already gone
			}
		}
		// An exit monitor (its own process group) can still write its .exit file while the folder is
		// removed; retry instead of failing the cleanup with ENOTEMPTY.
		rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	});
	return { root, pibg, pibgAsync, start, track, unrelated };
}

/** The pids of the processes in process group g (ps -A, not pibg's own view). */
function members(g: number): number[] {
	const out = spawnSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8" }).stdout;
	return out
		.split("\n")
		.map((l) => l.trim().split(/\s+/))
		.filter(([, pgid, stat]) => Number(pgid) === g && !stat?.startsWith("Z"))
		.map(([pid]) => Number(pid));
}
const alive = (pid: number) => spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim().replace(/^Z.*/, "") !== "";

test("start writes a pid record under the session's temp folder and runs the command in its own process group", (t) => {
	const { root, pibg, start } = setup(t);
	const pid = start("s1", "web");
	const record = readFileSync(join(root, "pi-pibg", "s1", "web.pid"), "utf8").split("\n");
	assert.match(record[1], /\d\d:\d\d:\d\d/, "start time from ps");
	assert.equal(record[2], "sh -c sleep\\ 300\\ \\&\\ sleep\\ 300");
	const group = members(pid);
	assert.equal(group.length, 3, "sh and both sleeps share the group");
	assert.ok(group.includes(pid), "the command's pid is the group id");
	assert.notEqual(pid, process.pid);
	// A running name is refused; the first process keeps running.
	const again = pibg("s1", "start", "web", "--", "sleep", "1");
	assert.equal(again.status, 1);
	assert.match(again.stderr, /web already runs/);
	assert.equal(members(pid).length, 3);
});

test("start reports a command that ends at once and keeps no record", (t) => {
	const { root, pibg } = setup(t);
	const r = pibg("s1", "start", "bad", "--", "sh", "-c", "echo boom >&2; exit 3");
	assert.equal(r.status, 1);
	assert.match(r.stderr, /bad ended at once with exit code 3/);
	assert.match(r.stderr, /boom/);
	assert.equal(existsSync(join(root, "pi-pibg", "s1", "bad.pid")), false);
});

test("stop ends that process group and only that group", (t) => {
	const { root, pibg, start, unrelated } = setup(t);
	const web = start("s1", "web");
	const api = start("s1", "api");
	const other = unrelated();
	const r = pibg("s1", "stop", "web");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /stopped web \(process group \d+\)/);
	assert.deepEqual(members(web), []);
	assert.equal(members(api).length, 3, "the second pibg process stays");
	assert.ok(alive(other), "the unrelated process stays");
	assert.equal(existsSync(join(root, "pi-pibg", "s1", "web.pid")), false);
});

test("stop uses SIGKILL when the group ignores SIGTERM", { timeout: 30_000 }, (t) => {
	const { pibg, start } = setup(t);
	const g = start("s1", "stubborn", ["sh", "-c", "trap '' TERM; sleep 300 & trap '' TERM; wait"]);
	const r = pibg("s1", "stop", "stubborn");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /SIGKILL after 5 s/);
	assert.deepEqual(members(g), []);
});

test("stop --mine ends every process of this session and none of another session", (t) => {
	const { pibg, start, unrelated } = setup(t);
	const a = start("s1", "a");
	const b = start("s1", "b");
	const c = start("s2", "a");
	const other = unrelated();
	const r = pibg("s1", "stop", "--mine");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /stopped a /);
	assert.match(r.stdout, /stopped b /);
	assert.deepEqual(members(a), []);
	assert.deepEqual(members(b), []);
	assert.equal(members(c).length, 3, "session s2 keeps its process of the same name");
	assert.ok(alive(other));
	assert.equal(pibg("s1", "stop", "--mine").stdout, "pibg: no processes in this session\n");
});

test("list prints this session's running processes only", (t) => {
	const { root, pibg, start } = setup(t);
	const web = start("s1", "web");
	const job = start("s1", "job", ["sleep", "1"]);
	start("s2", "x");
	spawnSync("sleep", ["1.2"]);
	assert.equal(alive(job), false);
	const r = pibg("s1", "list");
	assert.equal(r.status, 0, r.stderr);
	const log = join(root, "pi-pibg", "s1", "web.log");
	assert.equal(r.stdout, "web\t" + web + "\tsh -c sleep\\ 300\\ \\&\\ sleep\\ 300\t" + log + "\n");
	assert.equal(pibg("s3", "list").stdout, "");
});

test("stop never signals a process the session did not start", (t) => {
	const { root, pibg, unrelated } = setup(t);
	const dir = join(root, "pi-pibg", "s1");
	mkdirSync(dir, { recursive: true });
	// A record whose pid now belongs to another process: the start time differs.
	const other = unrelated();
	writeFileSync(join(dir, "old.pid"), other + "\nMon Jan  1 00:00:00 2024\nsleep 300\n");
	const r = pibg("s1", "stop", "old");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /old already ended; pid \d+ now belongs to another process, which pibg left alone/);
	assert.ok(alive(other));
	assert.equal(existsSync(join(dir, "old.pid")), false);
	// A record whose process has ended.
	const ended = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
	writeFileSync(join(dir, "gone.pid"), ended + "\nMon Jan  1 00:00:00 2024\nsleep 300\n");
	assert.equal(pibg("s1", "stop", "gone").stdout, "pibg: gone already ended\n");
	// An unknown name, and names that would leave the session folder.
	const unknown = pibg("s1", "stop", "nope");
	assert.equal(unknown.status, 1);
	assert.equal(unknown.stderr, "pibg: no process named nope in this session\n");
	assert.equal(pibg("s1", "stop", "../s2/a").status, 1);
	assert.equal(pibg("s1", "list").stdout, "");
});

// Review of ca1584c, PID_ZERO and PID_ONE_DRY_SIGNAL: 0 and 1 became kill -- -0 (the caller's group) and
// kill -- -1 (every process of the user). A stub kill records its arguments and sends nothing.
test("stop sends no signal for a pid that is not a plain decimal from 2 to the largest pid", (t) => {
	const { root } = setup(t);
	const dir = join(root, "pi-pibg", "s1");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const calls = join(root, "kill-calls");
	const stub = 'kill() { echo "$*" >> "$KILL_LOG"; return 1; }; export -f kill; exec /bin/bash "$1" stop x';
	const pid1Start = spawnSync("ps", ["-o", "lstart=", "-p", "1"], { encoding: "utf8" }).stdout.trim().replace(/\s+/g, " ");
	for (const value of ["0", "1", "00", "01", "+5", "-1", "0x10", "1e3", " 7", "100000", "99999999999999999999"]) {
		writeFileSync(join(dir, "x.pid"), value + "\n" + (value === "1" ? pid1Start : "") + "\nfixture\n");
		const r = spawnSync("/bin/bash", ["-c", stub, "probe", PIBG], { env: { ...process.env, TMPDIR: root, PI_SESSION_ID: "s1", KILL_LOG: calls }, encoding: "utf8" });
		assert.equal(r.status, 1, value + ": " + r.stdout + r.stderr);
		assert.match(r.stderr, /holds no valid pid .*sent no signal/, value);
		assert.equal(existsSync(calls) ? readFileSync(calls, "utf8") : "", "", value + ": kill was called");
		assert.equal(existsSync(join(dir, "x.pid")), false, value + ": the bad record is removed");
	}
});

// Review of ca1584c, CONCURRENT_STARTS: eight starts of one name all succeeded; seven stayed untracked.
test("concurrent starts of one name: exactly one succeeds and every live process has a record", { timeout: 60_000 }, async (t) => {
	const { root, pibgAsync, track, pibg } = setup(t);
	const runs = await Promise.all(Array.from({ length: 8 }, () => pibgAsync("race", "start", "same", "--", "sleep", "300")));
	const pids = runs.map((r) => Number(/\(pid (\d+)/.exec(r.stdout)?.[1])).filter(Boolean);
	pids.forEach(track);
	assert.equal(runs.filter((r) => r.status === 0).length, 1, JSON.stringify(runs));
	assert.equal(pids.length, 1);
	for (const r of runs.filter((r) => r.status !== 0)) assert.match(r.stderr, /same already runs/);
	assert.equal(Number(readFileSync(join(root, "pi-pibg", "race", "same.pid"), "utf8").split("\n")[0]), pids[0]);
	assert.equal(pibg("race", "stop", "--mine").status, 0);
	assert.deepEqual(pids.filter(alive), []);
	// The stopped job's exit code (same.exit) stays for a later pibg wait.
	assert.deepEqual(readdirSync(join(root, "pi-pibg", "race")).sort(), ["same.exit", "same.log"], "no record, temp file or lock is left");
});

// Review of ca1584c, START_STOP_RACE: a stop that read the old record removed the record of a newer start.
test("a start during a stop of the same name waits; the new record stays and list shows it", { timeout: 60_000 }, async (t) => {
	const { root, pibg, pibgAsync, start, track } = setup(t);
	const old = start("s1", "x", ["sh", "-c", "trap '' TERM; exec sleep 300"]);
	const stopping = pibgAsync("s1", "stop", "x");
	await new Promise((r) => setTimeout(r, 250));
	process.kill(old, "SIGKILL");
	const next = pibg("s1", "start", "x", "--", "sleep", "300");
	const pid = Number(/\(pid (\d+)/.exec(next.stdout)?.[1]);
	track(pid);
	const stopped = await stopping;
	assert.equal(stopped.status, 0, stopped.stderr);
	assert.equal(next.status, 0, next.stderr);
	assert.ok(alive(pid));
	assert.equal(Number(readFileSync(join(root, "pi-pibg", "s1", "x.pid"), "utf8").split("\n")[0]), pid);
	assert.match(pibg("s1", "list").stdout, new RegExp("^x\t" + pid + "\t"));
});

/** Start a stop of name x that holds the lock: x ignores SIGTERM, so stop waits up to 5 s for it. */
async function lockHolder(s: ReturnType<typeof setup>, session: string) {
	const old = s.start(session, "x", ["sh", "-c", "trap '' TERM; exec sleep 300"]);
	const stop = spawn(PIBG, ["stop", "x"], { env: { ...process.env, TMPDIR: s.root, PI_SESSION_ID: session }, stdio: "ignore" });
	const closed = new Promise((r) => stop.on("close", r));
	await new Promise((r) => setTimeout(r, 400));
	return { old, holder: stop.pid!, closed };
}

// Review of e5f7853, stale-lock recovery: after a lock holder was killed, three of eight starts succeeded
// and two processes stayed without a record.
test("after a lock holder is killed, exactly one of eight starts succeeds and nothing is left untracked", { timeout: 80_000 }, async (t) => {
	const s = setup(t);
	for (let round = 0; round < 4; round++) {
		const session = "stale" + round;
		const registry = join(s.root, session + "-children");
		const { old, holder, closed } = await lockHolder(s, session);
		process.kill(holder, "SIGKILL");
		await closed;
		process.kill(old, "SIGKILL");
		await new Promise((r) => setTimeout(r, 15));
		const runs = await Promise.all(Array.from({ length: 8 }, () => s.pibgAsync(session, "start", "x", "--", "sh", "-c", 'echo $$ >> "$1"; exec sleep 300', "probe", registry)));
		const children = existsSync(registry) ? readFileSync(registry, "utf8").trim().split("\n").map(Number) : [];
		children.forEach(s.track);
		assert.equal(runs.filter((r) => r.status === 0).length, 1, "round " + round + ": " + JSON.stringify(runs));
		assert.equal(children.length, 1, "round " + round + ": started " + children.join(","));
		assert.equal(s.pibg(session, "stop", "--mine").status, 0);
		assert.deepEqual(children.filter(alive), [], "round " + round);
		// x.exit: the stopped job's exit code, kept for a later pibg wait.
		assert.deepEqual(readdirSync(join(s.root, "pi-pibg", session)).sort(), ["x.exit", "x.log"], "no record, lock or temporary file is left");
	}
});

test("a call that waits for a held lock ends in bounded time", { timeout: 80_000 }, async (t) => {
	const s = setup(t);
	const { old, holder, closed } = await lockHolder(s, "w");
	process.kill(holder, "SIGSTOP");
	try {
		const begin = Date.now();
		const r = spawnSync(PIBG, ["start", "x", "--", "sleep", "300"], { env: { ...process.env, TMPDIR: s.root, PI_SESSION_ID: "w" }, encoding: "utf8", timeout: 70_000 });
		const ms = Date.now() - begin;
		assert.equal(r.status, 1, r.stdout + r.stderr);
		assert.match(r.stderr, /another pibg call holds/);
		assert.ok(ms >= 25_000 && ms < 45_000, ms + " ms");
		assert.ok(alive(old), "the waiting start signalled nothing");
	} finally {
		process.kill(holder, "SIGKILL");
		await closed;
	}
});

// Review of ca1584c, START_SYMLINKS and DIRECTORY_SYMLINK: start wrote through a record and a log symlink.
test("start refuses a record or log symlink and a symlinked folder; the linked files stay unchanged", (t) => {
	const { root, pibg } = setup(t);
	const dir = join(root, "pi-pibg", "links");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	for (const kind of ["pid", "log"]) {
		const target = join(root, kind + "-target");
		writeFileSync(target, "original\n");
		symlinkSync(target, join(dir, "x." + kind));
		const r = pibg("links", "start", "x", "--", "sh", "-c", "echo appended; exec sleep 300");
		assert.equal(r.status, 1, r.stdout);
		assert.match(r.stderr, /is a symlink; pibg does not follow it/);
		assert.equal(readFileSync(target, "utf8"), "original\n");
		rmSync(join(dir, "x." + kind));
	}
	// A dangling log link: noclobber's exclusive create must not create its target either.
	symlinkSync(join(root, "dangling"), join(dir, "y.log"));
	assert.equal(pibg("links", "start", "y", "--", "sleep", "300").status, 1);
	assert.equal(existsSync(join(root, "dangling")), false);
	// A session folder that is a symlink to another session's folder.
	symlinkSync(dir, join(root, "pi-pibg", "alias"));
	for (const args of [["start", "z", "--", "sleep", "300"], ["stop", "x"], ["list"]]) {
		const r = pibg("alias", ...args);
		assert.equal(r.status, 1, args.join(" "));
		assert.match(r.stderr, /is a symlink, not a folder, or belongs to another user/);
	}
	assert.deepEqual(readdirSync(dir).sort(), ["y.log"]);
});

test("start creates the session folder with mode 700", (t) => {
	const { root, start } = setup(t);
	start("fresh", "x", ["sleep", "300"]);
	assert.equal(statSync(join(root, "pi-pibg", "fresh")).mode & 0o777, 0o700);
	assert.equal(statSync(join(root, "pi-pibg")).mode & 0o777, 0o700);
});

test("pibg refuses to run without a session id", () => {
	const env = { ...process.env };
	delete env.PI_SESSION_ID;
	const r = spawnSync(PIBG, ["list"], { env, encoding: "utf8" });
	assert.equal(r.status, 1);
	assert.match(r.stderr, /PI_SESSION_ID is not set/);
});

// Slice session-jobs-2: pibg applies the identity rule of extensions/env-wrap/jobs.ts.
/** A leaderless group the test owns: its leader exits, one sleep stays. Returns [pgid, sleep pid]. */
async function leaderless(s: ReturnType<typeof setup>): Promise<[number, number]> {
	const f = join(s.root, "ll-" + Math.random().toString(36).slice(2));
	const child = spawn("/bin/sh", ["-c", "sleep 300 > /dev/null 2>&1 & echo $! > " + f], { detached: true, stdio: "ignore" });
	s.track(child.pid!);
	await new Promise((r) => child.on("close", r));
	return [child.pid!, Number(readFileSync(f, "utf8").trim())];
}

test("a failing ps query sends no signal and keeps the record", (t) => {
	const s = setup(t);
	const pid = s.start("s1", "web");
	const bin = join(s.root, "shim");
	mkdirSync(bin);
	writeFileSync(join(bin, "ps"), "#!/bin/sh\nexit 1\n");
	chmodSync(join(bin, "ps"), 0o755);
	const r = spawnSync(PIBG, ["stop", "--mine"], { env: { ...process.env, PATH: bin + ":" + process.env.PATH, TMPDIR: s.root, PI_SESSION_ID: "s1" }, encoding: "utf8" });
	assert.equal(r.status, 1, r.stdout + r.stderr);
	assert.match(r.stderr, /ps failed.*sent no signal/);
	assert.equal(members(pid).length, 3, "the group runs on");
	assert.ok(existsSync(join(s.root, "pi-pibg", "s1", "web.pid")), "the record stays");
	assert.equal(s.pibg("s1", "stop", "web").status, 0, "an ordinary stop still works");
	assert.deepEqual(members(pid), []);
});

test("a stale record naming another leaderless group (an old record without witnesses) sends no signal", async (t) => {
	const s = setup(t);
	const [pgid, member] = await leaderless(s);
	assert.equal(alive(pgid), false, "the leader exited");
	const dir = join(s.root, "pi-pibg", "s1");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	writeFileSync(join(dir, "old.pid"), pgid + "\nMon Jan  1 00:00:00 2024\nsleep 300\n");
	const r = s.pibg("s1", "stop", "--mine");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /now belongs to another process, which pibg left alone/);
	assert.ok(alive(member), "the foreign leaderless group runs on");
	assert.equal(s.pibg("s1", "list").stdout, "");
});

test("a pibg job whose leader exited stops through its recorded member witnesses", (t) => {
	const s = setup(t);
	const pid = s.start("s1", "fork", ["sh", "-c", "sleep 300 & sleep 300 & sleep 1"]);
	const rec = readFileSync(join(s.root, "pi-pibg", "s1", "fork.pid"), "utf8").trim().split("\n");
	assert.ok(rec.length >= 5, "the record holds witness lines: " + rec.join(" | "));
	spawnSync("sleep", ["1.5"]);
	assert.equal(alive(pid), false, "the leader exited");
	assert.equal(members(pid).length, 2);
	const r = s.pibg("s1", "stop", "fork");
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /stopped fork/);
	assert.deepEqual(members(pid), []);
});

// Slice pibg-wait: one blocking call for a background job.
/** A wait child that the test can signal. */
function waiter(s: ReturnType<typeof setup>, session: string, name: string) {
	const child = spawn(PIBG, ["wait", name], { env: { ...process.env, TMPDIR: s.root, PI_SESSION_ID: session } });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (d) => (stdout += d));
	child.stderr.on("data", (d) => (stderr += d));
	const done = new Promise<Run & { signal: NodeJS.Signals | null }>((resolve) => child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr })));
	return { child, done };
}

test("wait blocks until the job ends, prints its exit code and the end of its log, and exits with that code", { timeout: 30_000 }, async (t) => {
	const s = setup(t);
	const begin = Date.now();
	s.start("s1", "job", ["sh", "-c", "echo first; sleep 2; echo last; exit 7"]);
	const r = await s.pibgAsync("s1", "wait", "job");
	assert.ok(Date.now() - begin >= 2000, "returned before the job ended: " + (Date.now() - begin) + " ms");
	assert.equal(r.status, 7, r.stdout + r.stderr);
	assert.match(r.stdout, /job ended with exit code 7/);
	assert.match(r.stdout, /first\nlast\n/);
});

test("a wait cut off by SIGTERM or SIGINT leaves the job running; a later wait continues", { timeout: 30_000 }, async (t) => {
	const s = setup(t);
	const pid = s.start("s1", "job", ["sh", "-c", "sleep 3; echo finished; exit 5"]);
	for (const sig of ["SIGTERM", "SIGINT"] as const) {
		const w = waiter(s, "s1", "job");
		await new Promise((r) => setTimeout(r, 400));
		w.child.kill(sig);
		const r = await w.done;
		assert.notEqual(r.status, 5, sig + ": the wait did not end early: " + JSON.stringify(r));
		assert.ok(alive(pid), sig + ": the job still runs");
	}
	const r = await s.pibgAsync("s1", "wait", "job");
	assert.equal(r.status, 5, r.stdout + r.stderr);
	assert.match(r.stdout, /finished/);
});

test("a wait on a job that already ended returns the recorded result, also more than once", { timeout: 30_000 }, async (t) => {
	const s = setup(t);
	const pid = s.start("s1", "job", ["sh", "-c", "sleep 0.5; echo out; exit 4"]);
	spawnSync("sleep", ["1.5"]);
	assert.equal(alive(pid), false);
	for (let i = 0; i < 2; i++) {
		const r = s.pibg("s1", "wait", "job");
		assert.equal(r.status, 4, r.stdout + r.stderr);
		assert.match(r.stdout, /job ended with exit code 4/);
		assert.match(r.stdout, /out/);
	}
	// A stopped job: wait reports the code of the signal that ended it (128 + SIGTERM).
	s.start("s1", "srv", ["sleep", "300"]);
	assert.equal(s.pibg("s1", "stop", "srv").status, 0);
	const r = s.pibg("s1", "wait", "srv");
	assert.equal(r.status, 143, r.stdout + r.stderr);
	// A new start of the name forgets the old result.
	s.start("s1", "job", ["sh", "-c", "sleep 1; exit 2"]);
	assert.equal(s.pibg("s1", "wait", "job").status, 2);
});

test("a wait on a name that never ran in this session fails and names the operation and the name", (t) => {
	const s = setup(t);
	s.start("s2", "other", ["sleep", "300"]);
	for (const session of ["s1", "s2"]) {
		const r = s.pibg(session, "wait", "nope");
		assert.equal(r.status, 1);
		assert.equal(r.stderr, "pibg wait: no job named nope in this session\n");
	}
	assert.equal(s.pibg("s1", "wait", "other").status, 1, "another session's job is not this session's");
});
