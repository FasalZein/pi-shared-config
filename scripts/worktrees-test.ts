import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Tests for bin/worktrees-landed and worktrees-idle. Each test
// builds temp git repos. A fake `devenv` on PATH records its calls and, as
// devenv 2.4 does, reaches the services only at the path where they started
// (state/svcdir): there it kills the fake service; at any other path (a
// renamed worktree) it prints "No process manager is running" and exits 1; a fake `gh` answers `pr list --state merged --head <br>`
// from state/prs-<br> (one merged PR head commit per line; no file: no merged
// PR), so no network is used. Test hook: when state/spawn-on-<tool> names a
// directory, that fake tool starts `sleep 300` there once (a process that
// begins to use the worktree after the first classification). When
// state/run-on-<tool> exists, that fake tool runs it once with sh (a change
// that completes before the last check).
const BIN = join(dirname(fileURLToPath(import.meta.url)), "../bin");
const SPAWN_HOOK = `spawn() {
  f="$WT_TEST_STATE/spawn-on-$1"; [ -f "$f" ] || return 0
  d=$(cat "$f"); rm -f "$f"
  # cd before the fork: the process uses the directory when this tool exits.
  (cd "$d" && { sleep 300 </dev/null >/dev/null 2>&1 & echo $! >> "$WT_TEST_STATE/spawned"; })
}
run_hook() {
  f="$WT_TEST_STATE/run-on-$1"; [ -f "$f" ] || return 0
  mv "$f" "$f.ran" && sh "$f.ran" >/dev/null 2>&1
}
`;
const FAKE_DEVENV = `#!/bin/sh
echo "$PWD $*" >> "$WT_TEST_STATE/devenv-calls"
if [ ! -f "$WT_TEST_STATE/svcdir" ] || [ "$(pwd -P)" != "$(cat "$WT_TEST_STATE/svcdir")" ]; then
  echo "× No process manager is running. Start processes first with \`devenv up -d\`" >&2; exit 1
fi
kill "$(cat "$WT_TEST_STATE/svcpid")" 2>/dev/null
exit 0
`;
const FAKE_GH = `#!/bin/sh
${SPAWN_HOOK}spawn gh
run_hook gh
head= json=
while [ $# -gt 0 ]; do case "$1" in --head) head=$2; shift;; --json) json=$2; shift;; esac; shift; done
f="$WT_TEST_STATE/prs-$head"
case "$json" in
  number) if [ -f "$f" ]; then wc -l < "$f" | tr -d ' '; else echo 0; fi;;
  headRefOid) [ -f "$f" ] && cat "$f";;
esac
exit 0
`;

// A stand-in for a devenv Postgres: holds a file under .devenv/state, listens
// on a localhost TCP port and on a Unix socket, and starts a worker child that
// connects to its own port (as Postgres's background workers do). It prints
// the port once the worker is connected.
const WORKER = `const c = require("net").connect(+process.argv[1], "127.0.0.1", () => console.log("ok"));
c.on("close", () => process.exit(0)); c.on("error", () => process.exit(0));`;
const SERVICE = `const fs = require("fs"), net = require("net"), cp = require("child_process");
const [lock, sock, worker] = process.argv.slice(1);
fs.openSync(lock, "a");
const conns = [];
const tcp = net.createServer((c) => conns.push(c)).listen(0, "127.0.0.1", () => {
  net.createServer((c) => conns.push(c)).listen(sock, () => {
    const port = tcp.address().port;
    const w = cp.spawn(process.execPath, ["-e", worker, String(port)], { stdio: ["ignore", "pipe", "ignore"] });
    w.stdout.once("data", () => console.log(port));
  });
});`;
// A client with its cwd outside the worktree: a TCP port or a socket path.
const CLIENT = `const t = process.argv[1];
const c = /^[0-9]+$/.test(t) ? require("net").connect(+t, "127.0.0.1") : require("net").connect(t);
c.on("connect", () => console.log("ready")); c.on("close", () => process.exit(0)); c.on("error", () => process.exit(1));`;

type Run = { status: number | null; stdout: string; stderr: string };

function setup() {
	// realpath: lsof and git print /private/var/... for macOS temp dirs.
	const root = realpathSync(mkdtempSync(join(tmpdir(), "worktrees-test-")));
	const bin = join(root, "bin");
	const state = join(root, "state");
	for (const d of [bin, state]) mkdirSync(d);
	writeFileSync(join(bin, "devenv"), FAKE_DEVENV);
	writeFileSync(join(bin, "gh"), FAKE_GH);
	chmodSync(join(bin, "devenv"), 0o755);
	chmodSync(join(bin, "gh"), 0o755);
	const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, WT_TEST_STATE: state };
	const git = (cwd: string, ...args: string[]) => {
		const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
		assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
		return r.stdout;
	};
	const origin = join(root, "origin.git");
	const main = join(root, "main");
	git(root, "init", "-q", "--bare", "-b", "main", origin);
	git(root, "clone", "-q", origin, main);
	git(main, "config", "user.email", "t@t");
	git(main, "config", "user.name", "t");
	writeFileSync(join(main, "a.txt"), "one\n");
	writeFileSync(join(main, "devenv.nix"), "{ }\n");
	writeFileSync(join(main, ".gitignore"), ".devenv/\n");
	git(main, "add", "-A");
	git(main, "commit", "-qm", "init");
	git(main, "push", "-q", "origin", "main");
	git(main, "remote", "set-head", "origin", "main");
	// The main checkout works on an integration branch, as some projects do.
	git(main, "checkout", "-qb", "integration");
	const worktree = (name: string, commit: boolean, detached = false) => {
		const wt = join(root, name);
		if (detached) git(main, "worktree", "add", "-q", "--detach", wt, "integration");
		else git(main, "worktree", "add", "-q", "-b", name, wt, "integration");
		if (commit) {
			writeFileSync(join(wt, `${name}.txt`), `${name}\n`);
			git(wt, "add", "-A");
			git(wt, "commit", "-qm", name);
		}
		return wt;
	};
	// Landed by a remote fact: merged into the main checkout's branch and pushed
	// to origin/HEAD. A merge that is not pushed is "unpushed" and kept.
	const landRemote = (ref: string) => {
		git(main, "merge", "-q", "--ff-only", ref);
		git(main, "push", "-q", "origin", "integration:main");
	};
	const run = (tool: string, args: string[], cwd = root): Run => {
		const r = spawnSync(join(BIN, tool), args, { cwd, env, encoding: "utf8" });
		return { status: r.status, stdout: r.stdout, stderr: r.stderr };
	};
	const procs: ChildProcess[] = [];
	// holdFile: a background process opens a file under <dir>/.devenv/state
	// with its cwd outside the worktree, as a devenv Postgres does with its data.
	const holdFile = async (dir: string) => {
		mkdirSync(join(dir, ".devenv/state"), { recursive: true });
		const child = spawn("sh", ["-c", 'exec 3>>"$1"; echo ready; exec sleep 300', "sh", join(dir, ".devenv/state/pg.lock")], { cwd: root });
		procs.push(child);
		await new Promise<void>((resolve) => child.stdout?.once("data", () => resolve()));
		writeFileSync(join(state, "svcpid"), String(child.pid));
		writeFileSync(join(state, "svcdir"), realpathSync(dir));
		return child;
	};
	const firstLine = (child: ChildProcess) => new Promise<string>((resolve) => child.stdout?.once("data", (d) => resolve(String(d).trim())));
	// service: the SERVICE stand-in for the devenv services of dir.
	const service = async (dir: string) => {
		mkdirSync(join(dir, ".devenv/state"), { recursive: true });
		const sock = join(root, `svc-${procs.length}.sock`);
		const child = spawn(process.execPath, ["-e", SERVICE, join(dir, ".devenv/state/pg.lock"), sock, WORKER], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
		procs.push(child);
		const port = Number(await firstLine(child));
		writeFileSync(join(state, "svcpid"), String(child.pid));
		writeFileSync(join(state, "svcdir"), realpathSync(dir));
		return { child, port, sock };
	};
	const client = async (target: number | string) => {
		const child = spawn(process.execPath, ["-e", CLIENT, String(target)], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
		procs.push(child);
		assert.equal(await firstLine(child), "ready");
		return child;
	};
	const useCwd = (dir: string) => {
		const child = spawn("sleep", ["300"], { cwd: dir });
		procs.push(child);
		return child;
	};
	const devenvCalls = () => (existsSync(join(state, "devenv-calls")) ? readFileSync(join(state, "devenv-calls"), "utf8").split("\n").filter(Boolean) : []);
	const spawned = () => (existsSync(join(state, "spawned")) ? readFileSync(join(state, "spawned"), "utf8").split("\n").filter(Boolean).map(Number) : []);
	const cleanup = () => {
		for (const p of procs) p.kill("SIGKILL");
		for (const pid of spawned()) {
			try {
				process.kill(pid, "SIGKILL");
			} catch {}
		}
		rmSync(root, { recursive: true, force: true });
	};
	const flag = (name: string, content = "") => writeFileSync(join(state, name), content);
	return { root, landRemote, main, git, flag, worktree, run, holdFile, service, client, useCwd, devenvCalls, spawned, cleanup };
}

// stateOf: the STATE column of the row whose PATH is wt.
const stateOf = (out: string, wt: string) => out.split("\n").find((l) => l.endsWith(` ${wt}`))?.split(/\s+/)[0];
const exited = (child: ChildProcess) => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", () => resolve())));

test("fresh: a worktree without a commit yet is never landed or removed", (t) => {
	const h = setup();
	t.after(h.cleanup);
	// Both are clean and contained in the main checkout's branch tip.
	const fresh = h.worktree("fresh", false);
	const freshDetached = h.worktree("fresh-detached", false, true);
	const doneDetached = h.worktree("done-detached", true, true);
	h.landRemote(h.git(doneDetached, "rev-parse", "HEAD").trim());

	const r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, fresh), "fresh", r.stdout);
	assert.equal(stateOf(r.stdout, freshDetached), "fresh", r.stdout);
	assert.equal(stateOf(r.stdout, doneDetached), "landed", r.stdout);
	assert.ok(existsSync(fresh) && existsSync(freshDetached), r.stdout);
	assert.ok(!existsSync(doneDetached), r.stdout);
});

test("landed rules: origin/HEAD counts, the main checkout branch alone is unpushed (owner decision 2026-11-24), detached main, dirty, local; --remove deletes merged local branches only", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const viaOrigin = h.worktree("via-origin", true);
	h.git(viaOrigin, "push", "-q", "origin", "via-origin:main");
	const viaMain = h.worktree("via-main", true);
	h.git(h.main, "merge", "-q", "--ff-only", "via-main");
	const local = h.worktree("local-only", true);
	const dirty = h.worktree("dirty", false);
	writeFileSync(join(dirty, "untracked.txt"), "x\n");

	let r = h.run("worktrees-landed", [h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, viaOrigin), "landed");
	assert.equal(stateOf(r.stdout, viaMain), "unpushed", "contained in the main checkout's branch only: not a remote fact");
	assert.equal(stateOf(r.stdout, local), "local");
	assert.equal(stateOf(r.stdout, dirty), "dirty");
	assert.equal(stateOf(r.stdout, h.main), undefined, "the main checkout is not listed");

	// A detached main checkout gives no branch rule.
	h.git(h.main, "checkout", "-q", "--detach");
	r = h.run("worktrees-landed", [h.main]);
	assert.equal(stateOf(r.stdout, viaMain), "local");
	assert.equal(stateOf(r.stdout, viaOrigin), "landed");
	h.git(h.main, "checkout", "-q", "integration");

	h.git(viaMain, "push", "-q", "origin", "via-main");
	// Unpushed: --remove keeps it.
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(stateOf(r.stdout, viaMain), "unpushed", r.stdout);
	assert.ok(existsSync(viaMain), r.stdout);
	// via-origin is in origin/HEAD but not in the main checkout's HEAD: removed, and git branch -d keeps its branch.
	assert.ok(!existsSync(viaOrigin), r.stdout);
	assert.match(r.stdout, /kept branch via-origin: git branch -d refused/);
	// Push it to origin/HEAD (a merge with via-origin there); the main
	// checkout's branch still lacks via-origin.
	h.git(h.main, "checkout", "-q", "--detach", "origin/main");
	h.git(h.main, "merge", "-q", "--no-edit", "via-main");
	h.git(h.main, "push", "-q", "origin", "HEAD:main");
	h.git(h.main, "checkout", "-q", "integration");
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.ok(!existsSync(viaOrigin) && !existsSync(viaMain), r.stdout);
	assert.ok(existsSync(local) && existsSync(dirty), r.stdout);
	const branches = h.git(h.main, "branch", "--format=%(refname:short)");
	// via-origin is in origin/HEAD but not in the main checkout's HEAD: git branch -d keeps it.
	for (const b of ["via-origin", "local-only", "dirty"]) assert.match(branches, new RegExp(`^${b}$`, "m"));
	assert.doesNotMatch(branches, /^via-main$/m);
	assert.match(r.stdout, /deleted branch via-main/);
	assert.match(r.stdout, /remote branch origin\/via-main remains/, "remote branches are never deleted");
	assert.match(h.git(h.main, "ls-remote", "--heads", "origin"), /refs\/heads\/via-main$/m);
	assert.deepEqual(h.devenvCalls(), [], "no devenv services ran");
});

test("devenv services: not busy, idle detection; --remove keeps a landed worktree whose services run, --stop stops them, then --remove removes it (closure review P1)", async (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.worktree("svc", true);
	h.landRemote("svc");
	const svc = await h.holdFile(wt);

	let r = h.run("worktrees-landed", [h.main]);
	assert.equal(stateOf(r.stdout, wt), "landed", r.stdout);
	assert.match(r.stdout, /note: devenv services run here \(1 processes hold files under \.devenv\)/);
	r = h.run("worktrees-idle", [h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, wt), "idle", r.stdout);

	// Another process with its cwd inside: in use, busy, and never touched.
	const user = h.useCwd(wt);
	r = h.run("worktrees-idle", [h.main, "--stop"]);
	assert.equal(stateOf(r.stdout, wt), "in-use", r.stdout);
	assert.match(r.stdout, new RegExp(`used by ${user.pid} sleep 300`));
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(stateOf(r.stdout, wt), "busy", r.stdout);
	assert.ok(existsSync(wt));
	assert.deepEqual(h.devenvCalls(), []);
	user.kill("SIGKILL");
	await exited(user);

	// Landed and idle with services: the sweep never stops them; it keeps the worktree.
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, wt), "landed", r.stdout);
	assert.match(r.stdout, /kept: devenv services run \(1 processes\); worktrees-idle --stop stops them when idle, then a sweep removes it/);
	assert.ok(existsSync(wt), r.stdout);
	assert.deepEqual(h.devenvCalls(), [], "the sweep runs no devenv");
	assert.equal(svc.exitCode, null, "the service still runs");

	// Idle: --stop runs `devenv processes down` at the path, where the services started.
	r = h.run("worktrees-idle", [h.main, "--stop"]);
	assert.equal(stateOf(r.stdout, wt), "idle", r.stdout);
	assert.match(r.stdout, /stopped devenv services in /, r.stdout);
	assert.deepEqual(h.devenvCalls(), [`${wt} processes down`]);
	await exited(svc);
	r = h.run("worktrees-idle", [h.main]);
	assert.equal(stateOf(r.stdout, wt), undefined, "no services, not listed");

	// Then the next sweep removes it.
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /removed /, r.stdout);
	assert.ok(!existsSync(wt), r.stdout);
	assert.equal(h.devenvCalls().length, 1, h.devenvCalls().join("\n"));
	assert.doesNotMatch(h.git(h.main, "branch", "--format=%(refname:short)"), /^svc$/m);
});

test("a live client of a service (TCP or Unix socket) makes the worktree in use; connections inside the service tree do not", async (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.worktree("db", true);
	h.landRemote("db");
	const svc = await h.service(wt);

	// No client, only the worker's connection inside the service tree: idle.
	let r = h.run("worktrees-idle", [h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout.split("\n")[0], /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, "first line: UTC time of the run");
	assert.equal(stateOf(r.stdout, wt), "idle", r.stdout);

	for (const target of [svc.port, svc.sock]) {
		const c = await h.client(target);
		r = h.run("worktrees-idle", [h.main, "--stop"]);
		assert.equal(stateOf(r.stdout, wt), "in-use", `${target}: ${r.stdout}`);
		assert.match(r.stdout, new RegExp(`used by ${c.pid} `), r.stdout);
		assert.equal(r.stdout.match(/used by /g)?.length, 1, `only the client is listed: ${r.stdout}`);
		r = h.run("worktrees-landed", [h.main, "--remove"]);
		assert.equal(stateOf(r.stdout, wt), "busy", r.stdout);
		assert.ok(existsSync(wt));
		assert.deepEqual(h.devenvCalls(), [], "services never stopped while a client is connected");
		c.kill("SIGKILL");
		await exited(c);
	}

	// The client left: idle again, and --stop stops the services.
	r = h.run("worktrees-idle", [h.main, "--stop"]);
	assert.equal(stateOf(r.stdout, wt), "idle", r.stdout);
	assert.deepEqual(h.devenvCalls(), [`${wt} processes down`]);
	await exited(svc.child);
});

test("worktrees-landed refuses a path that is not a git repo, even from inside another repo (#18)", (t) => {
	const h = setup();
	t.after(h.cleanup);
	// A landed worktree of the repo in the current directory: a sweep there would remove it.
	const wt = h.worktree("landed-elsewhere", true);
	h.landRemote("landed-elsewhere");
	const notRepo = join(h.root, "not-a-repo");
	mkdirSync(notRepo);

	const r = h.run("worktrees-landed", [notRepo, "--remove"], h.main);
	assert.equal(r.status, 2, `stdout: ${r.stdout}\nstderr: ${r.stderr}`);
	assert.equal(r.stderr, `not a git repo: ${notRepo}\n`);
	assert.equal(r.stdout, "", "no table: nothing ran on the current directory's repo");
	assert.ok(existsSync(wt), "the current directory's repo is not swept");
});

test("worktrees-idle lists the main checkout too", async (t) => {
	const h = setup();
	t.after(h.cleanup);
	await h.holdFile(h.main);
	const r = h.run("worktrees-idle", [h.main]);
	assert.equal(stateOf(r.stdout, h.main), "idle", r.stdout);
	assert.deepEqual(h.devenvCalls(), [], "read-only without --stop");
});

test("--remove re-checks: a process that starts after the first classification keeps a worktree without services (#20)", async (t) => {
	const h = setup();
	t.after(h.cleanup);
	// Landed by a merged PR (squash merge: no branch contains the commit); the
	// gh call runs after the first classification and starts the process.
	const wt = h.worktree("late-user", true);
	h.git(wt, "push", "-q", "origin", "late-user");
	h.flag("prs-late-user", `${h.git(wt, "rev-parse", "HEAD").trim()}\n`);
	h.flag("spawn-on-gh", wt);

	let r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, wt), "landed", r.stdout);
	const [user] = h.spawned();
	assert.ok(user, "the fake gh started a process");
	assert.match(r.stdout, new RegExp(`kept: in use by ${user} `), r.stdout);
	assert.ok(existsSync(wt), r.stdout);
	assert.deepEqual(h.devenvCalls(), []);

	// Once the process is gone, the next sweep removes it.
	process.kill(user, "SIGKILL");
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.match(r.stdout, /removed /, r.stdout);
	assert.ok(!existsSync(wt), r.stdout);
});

test("merged PR proves landed only for its head commit: a reused branch with new commits is pushed (#20)", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const head = (wt: string) => h.git(wt, "rev-parse", "HEAD").trim();
	const commitPush = (wt: string, name: string) => {
		writeFileSync(join(wt, `${name}.txt`), `${name}\n`);
		h.git(wt, "add", "-A");
		h.git(wt, "commit", "-qm", name);
		h.git(wt, "push", "-q", "origin", "HEAD");
	};
	// reused: PR merged at c1, then c2 pushed to the same branch name.
	const reused = h.worktree("reused", false);
	h.git(reused, "push", "-q", "-u", "origin", "reused");
	commitPush(reused, "c1");
	h.flag("prs-reused", `${head(reused)}\n`);
	commitPush(reused, "c2");
	// exact: HEAD is the merged PR's head commit.
	const exact = h.worktree("exact", true);
	h.git(exact, "push", "-q", "origin", "exact");
	h.flag("prs-exact", `${head(exact)}\n`);
	// behind: HEAD is an ancestor of the merged PR's head commit.
	const behind = h.worktree("behind", false);
	h.git(behind, "push", "-q", "-u", "origin", "behind");
	commitPush(behind, "b1");
	commitPush(behind, "b2");
	h.flag("prs-behind", `${head(behind)}\n`);
	h.git(behind, "reset", "-q", "--hard", "HEAD~1");

	const r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, reused), "pushed", r.stdout);
	assert.ok(existsSync(reused), r.stdout);
	assert.equal(stateOf(r.stdout, exact), "landed", r.stdout);
	assert.equal(stateOf(r.stdout, behind), "landed", r.stdout);
	assert.ok(!existsSync(exact) && !existsSync(behind), r.stdout);
});

test("a slice landed only in the unpushed main checkout branch is unpushed and kept; a main checkout that detaches cannot undo a remote fact (owner decision 2026-11-24)", async (t) => {
	const h = setup();
	t.after(h.cleanup);
	const local = h.worktree("only-local-main", true);
	h.git(h.main, "merge", "-q", "--ff-only", "only-local-main");
	let r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, local), "unpushed", r.stdout);
	assert.ok(existsSync(local), r.stdout);
	assert.deepEqual(h.devenvCalls(), []);

	// A push of the integration branch to origin makes it landed (read-only run).
	h.git(h.main, "push", "-q", "origin", "integration");
	r = h.run("worktrees-landed", [h.main]);
	assert.equal(stateOf(r.stdout, local), "landed", r.stdout);

	// Pushed to origin/HEAD, then the main checkout detaches: the slice stays
	// in origin/HEAD, so it is still landed and removed.
	h.git(h.main, "push", "-q", "origin", "integration:main");
	h.git(h.main, "checkout", "-q", "--detach", "origin/main");
	r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, local), "landed", r.stdout);
	assert.match(r.stdout, /removed /, r.stdout);
	assert.ok(!existsSync(local), r.stdout);
});

test("a session that enters after the first snapshot keeps its devenv services (#52, second finding)", async (t) => {
	const h = setup();
	t.after(h.cleanup);
	// Landed by a merged PR; the gh call in the first pass (after the first
	// snapshot) starts a process with its cwd in the worktree.
	const wt = h.worktree("svc-late", true);
	h.git(wt, "push", "-q", "origin", "svc-late");
	h.flag("prs-svc-late", `${h.git(wt, "rev-parse", "HEAD").trim()}\n`);
	const svc = await h.holdFile(wt);
	h.flag("spawn-on-gh", wt);

	const r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, wt), "landed", r.stdout);
	const [user] = h.spawned();
	assert.ok(user, "the fake gh started a process");
	assert.match(r.stdout, new RegExp(`kept: in use by ${user} `), r.stdout);
	assert.deepEqual(h.devenvCalls(), [], "services not stopped");
	assert.equal(svc.exitCode, null, "the service still runs");
	assert.ok(existsSync(wt), r.stdout);
});

test("a renamed worktree that another tool removes during the check is reported gone, not stranded (closure review P2)", (t) => {
	const h = setup();
	t.after(h.cleanup);
	// Landed by a merged PR, so every git_state calls gh. The hook re-arms
	// itself for the first two gh calls (first pass, check at the path); at the
	// third (check at the private name) it removes the renamed worktree, as wt
	// land does when it finds the worktree by its branch.
	const wt = h.worktree("gone", true);
	h.git(wt, "push", "-q", "origin", "gone");
	h.flag("prs-gone", `${h.git(wt, "rev-parse", "HEAD").trim()}\n`);
	const st = join(h.root, "state");
	h.flag("hook-gone", `n=$(($(cat '${st}/n' 2>/dev/null || echo 0) + 1)); echo $n > '${st}/n'
if [ $n -lt 3 ]; then cp '${st}/hook-gone' '${st}/run-on-gh'; exit 0; fi
for q in '${h.root}'/.gone.removing.*; do git -C '${h.main}' worktree remove --force "$q"; done
`);
	h.flag("run-on-gh", readFileSync(join(st, "hook-gone"), "utf8"));

	const r = h.run("worktrees-landed", [h.main, "--remove"]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(stateOf(r.stdout, wt), "landed", r.stdout);
	assert.equal(readFileSync(join(st, "n"), "utf8").trim(), "3", "the hook ran at the third gh call");
	assert.match(r.stdout, /gone: \S+\/\.gone\.removing\.\d+ was removed meanwhile by another tool/, r.stdout);
	assert.doesNotMatch(r.stdout, /stranded/, r.stdout);
	assert.ok(!existsSync(wt), r.stdout);
});
