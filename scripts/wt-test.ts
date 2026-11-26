import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Tests for ~/.pi/agent/bin/wt. Each test builds a temp repo with a bare repo
// as origin. A fake `devenv` records its calls; a fake `gh` prints the merged
// PR count from a state file (default 0), so no network is used.
// The fake `devenv direnv-export` (the prewarm) records its start, waits up to
// 10 s for a "release" file, records its end and exits 1: a wt that waited for
// it would stall, and its failure must not reach wt.
const WT = join(dirname(fileURLToPath(import.meta.url)), "../bin/wt");
const FAKE_DEVENV = `#!/bin/sh
echo "$PWD $*" >> "$WT_TEST_STATE/devenv-calls"
[ "$1" = direnv-export ] || exit 0
echo "$PWD caller=$_DEVENV_CALLER" >> "$WT_TEST_STATE/prewarm-started"
i=0; while [ ! -e "$WT_TEST_STATE/release" ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i + 1)); done
echo "$PWD" >> "$WT_TEST_STATE/prewarm-ended"
exit 1
`;
const FAKE_GH = '#!/bin/sh\necho "$*" >> "$WT_TEST_STATE/gh-calls"\ncat "$WT_TEST_STATE/merged" 2>/dev/null || echo 0\n';
// A fake wt-clonefile (the real one is one clonefile(2) call, nix-platform):
// records each call, refuses an existing DST as clonefile(2) does, and clones
// with /bin/cp -c (devenv shells put GNU cp first). With the state file
// clone-fail-at = N, call N leaves a partial DST and exits 1.
const FAKE_CLONEFILE = `#!/bin/sh
echo "$1 $2" >> "$WT_TEST_STATE/clone-calls"
n=$(wc -l < "$WT_TEST_STATE/clone-calls" | tr -d ' ')
if [ "$n" = "$(cat "$WT_TEST_STATE/clone-fail-at" 2>/dev/null)" ]; then
  mkdir -p "$2" && echo partial > "$2/partial"; exit 1
fi
[ ! -e "$2" ] || exit 1
exec /bin/cp -c -R "$1" "$2"
`;

type Run = { status: number | null; stdout: string; stderr: string };

// setup options: wtRoot "set" (default) points WT_ROOT at <root>/wtroot,
// "unset" and "empty" test the fallback path. mainAt puts the main checkout
// at <root>/<mainAt> (default "main"); a mainAt under home/ also sets HOME to
// <root>/home for wt, so <root>/home/Dev is the Dev folder.
type SetupOpts = { wtRoot?: "set" | "unset" | "empty"; mainAt?: string };
// The fixture origin's raw URL. issue-update reads it for the repository
// identity (ALIAS maps to github.com in the ssh configuration that
// ISSUE_UPDATE_SSH_CONFIG names); url.<bare>.insteadOf sends git to the bare repo.
const ORIGIN_URL = "git@alias:o/r.git";
const SESSION = "wt-test-session";

function setup(opts: SetupOpts = {}) {
	// realpath: git prints /private/var/... for macOS temp dirs.
	const root = realpathSync(mkdtempSync(join(tmpdir(), "wt-test-")));
	// Never the real WT_ROOT (~/Worktrees): a temp folder inside the test root.
	const wtroot = join(root, "wtroot");
	const bin = join(root, "bin");
	const state = join(root, "state");
	for (const d of [bin, state]) mkdirSync(d);
	writeFileSync(join(bin, "devenv"), FAKE_DEVENV);
	writeFileSync(join(bin, "gh"), FAKE_GH);
	writeFileSync(join(bin, "wt-clonefile"), FAKE_CLONEFILE);
	for (const f of ["devenv", "gh", "wt-clonefile"]) chmodSync(join(bin, f), 0o755);
	const env: NodeJS.ProcessEnv = {
		...process.env,
		PATH: `${bin}:${process.env.PATH}`,
		WT_TEST_STATE: state,
	};
	delete env.WT_ROOT;
	if ((opts.wtRoot ?? "set") === "set") env.WT_ROOT = wtroot;
	if (opts.wtRoot === "empty") env.WT_ROOT = "";
	// Always a temp HOME: a land of a numbered branch writes an update record
	// under $HOME/.pi/artifacts (#70), never into the real one.
	env.HOME = join(root, "home");
	mkdirSync(env.HOME);
	writeFileSync(join(root, "ssh_config"), "Host alias\n  HostName github.com\n  User git\n");
	env.ISSUE_UPDATE_SSH_CONFIG = join(root, "ssh_config");
	env.PI_SESSION_ID = SESSION;
	const git = (cwd: string, ...args: string[]) => {
		const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
		assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
		return r.stdout.trim();
	};
	const origin = join(root, "origin.git");
	const main = join(root, opts.mainAt ?? "main");
	git(root, "init", "-q", "--bare", "-b", "main", origin);
	git(root, "clone", "-q", origin, main);
	git(main, "remote", "set-url", "origin", ORIGIN_URL);
	git(main, "config", `url.${origin}.insteadOf`, ORIGIN_URL);
	git(main, "config", "user.email", "t@t");
	git(main, "config", "user.name", "t");
	writeFileSync(join(main, "a.txt"), "one\n");
	writeFileSync(join(main, ".gitignore"), ".devenv/\n");
	git(main, "add", "-A");
	git(main, "commit", "-qm", "init");
	git(main, "push", "-q", "origin", "main");
	git(main, "remote", "set-head", "origin", "main");
	git(main, "checkout", "-qb", "integration");
	const commit = (dir: string, file: string, text: string) => {
		writeFileSync(join(dir, file), text);
		git(dir, "add", "-A");
		git(dir, "commit", "-qm", `${file}: ${text.trim()}`);
	};
	// run: wt (or another copy of it) with cwd root (or another folder).
	const run = (args: string[], cwd = root, wt = WT): Run => {
		const r = spawnSync(wt, args, { cwd, env, encoding: "utf8" });
		return { status: r.status, stdout: r.stdout, stderr: r.stderr };
	};
	// wtNew: create a slice with wt new and return its path (last stdout line).
	const wtNew = (branch: string, repo = main) => {
		const r = run(["new", branch, repo]);
		assert.equal(r.status, 0, r.stderr);
		return r.stdout.trim().split("\n").at(-1) ?? "";
	};
	const branches = (ref = "refs/heads") => git(main, "for-each-ref", "--format=%(refname:short)", ref).split("\n");
	const remoteBranches = () => git(main, "ls-remote", "--heads", "origin").split("\n").map((l) => l.replace(/^.*refs\/heads\//, ""));
	const lock = join(main, ".git/wt-land.lock");
	const cleanup = () => rmSync(root, { recursive: true, force: true });
	return { root, wtroot, env, main, origin, state, git, commit, run, wtNew, branches, remoteBranches, lock, cleanup };
}

test("new: path from the integration tip, sweep, duplicate issue refusal, detached main refusal", (t) => {
	const h = setup();
	t.after(h.cleanup);
	// A landed worktree from an earlier slice: wt new sweeps it.
	const old = join(h.root, "old");
	h.git(h.main, "worktree", "add", "-q", "-b", "old", old, "integration");
	h.commit(old, "old.txt", "old\n");
	h.git(h.main, "merge", "-q", "--ff-only", "old");
	// Landed is a remote fact: the sweep removes only what origin/HEAD holds.
	h.git(h.main, "push", "-q", "origin", "integration:main");

	const r = h.run(["new", "feat/12-first", h.main]);
	assert.equal(r.status, 0, r.stderr);
	const wt = join(h.wtroot, "main/feat-12-first");
	assert.equal(r.stdout.trim(), wt, "stdout is only the path");
	assert.equal(h.git(wt, "branch", "--show-current"), "feat/12-first");
	assert.equal(h.git(wt, "rev-parse", "HEAD"), h.git(h.main, "rev-parse", "integration"));
	assert.ok(!existsSync(old), r.stderr);
	assert.match(r.stderr, /removed .*\/old/);

	// Same leading issue number, other type prefix: refused with the existing path.
	const dup = h.run(["new", "fix/12-second", h.main]);
	assert.notEqual(dup.status, 0);
	assert.equal(dup.stdout.trim().split("\n").at(-1), wt);
	assert.match(dup.stderr, /a worktree for issue 12 exists \(branch feat\/12-first\)/);
	assert.ok(!h.branches().includes("fix/12-second"));
	// 120 is a different issue.
	assert.equal(h.wtNew("120-other"), join(h.wtroot, "main/120-other"));

	h.git(h.main, "checkout", "-q", "--detach");
	const det = h.run(["new", "13-x", h.main]);
	assert.notEqual(det.status, 0);
	assert.match(det.stderr, /is detached/);
	assert.ok(!h.branches().includes("13-x"));
});

test("new: WT_ROOT unset or empty keeps the fallback path <main-parent>/<repo>-wt/<branch>", (t) => {
	for (const wtRoot of ["unset", "empty"] as const) {
		const h = setup({ wtRoot });
		t.after(h.cleanup);
		const wt = h.wtNew("feat/12-x");
		assert.equal(wt, join(h.root, "main-wt/feat-12-x"), wtRoot);
		assert.equal(h.git(wt, "branch", "--show-current"), "feat/12-x");
		assert.ok(!existsSync(h.wtroot), wtRoot);
	}
});

test("new: a repo under HOME/Dev gets WT_ROOT/<path relative to Dev>/<branch>; same-named repos do not collide", (t) => {
	const h = setup({ mainAt: "home/Dev/A/app" });
	t.after(h.cleanup);
	const other = join(h.root, "home/Dev/B/app");
	h.git(h.root, "clone", "-q", h.origin, other);
	const a = h.wtNew("feat/12-x");
	const b = h.wtNew("feat/12-x", other);
	assert.equal(a, join(h.wtroot, "A/app/feat-12-x"));
	assert.equal(b, join(h.wtroot, "B/app/feat-12-x"));
	assert.equal(h.git(a, "branch", "--show-current"), "feat/12-x");
	assert.equal(h.git(b, "branch", "--show-current"), "feat/12-x");
	assert.equal(h.git(a, "rev-parse", "--path-format=absolute", "--git-common-dir"), join(h.main, ".git"));
	assert.equal(h.git(b, "rev-parse", "--path-format=absolute", "--git-common-dir"), join(other, ".git"));
});

test("a worktree under WT_ROOT: wt check passes, worktrees-landed and worktrees-idle list it, wt land lands and removes it", async (t) => {
	const h = setup();
	const procs: ChildProcess[] = [];
	t.after(() => {
		for (const p of procs) p.kill("SIGKILL");
		h.cleanup();
	});
	const tool = (name: string) => {
		const r = spawnSync(join(dirname(WT), name), [h.main], { cwd: h.root, env: h.env, encoding: "utf8" });
		assert.equal(r.status, 0, r.stderr);
		return r.stdout;
	};
	// stateOf: the STATE column of the row whose PATH is wt.
	const stateOf = (out: string, wt: string) => out.split("\n").find((l) => l.endsWith(` ${wt}`))?.split(/\s+/)[0];
	const wt = h.wtNew("feat/9-root");
	assert.equal(wt, join(h.wtroot, "main/feat-9-root"));
	const r = h.run(["check", wt]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(r.stdout, `ok: ${wt} on feat/9-root\n`);
	h.commit(wt, "b.txt", "slice\n");
	assert.equal(stateOf(tool("worktrees-landed"), wt), "local");
	// A devenv service holds a file under .devenv, as a test Postgres does.
	mkdirSync(join(wt, ".devenv/state"), { recursive: true });
	const svc = spawn("sh", ["-c", 'exec 3>>"$1"; echo ready; exec sleep 300', "sh", join(wt, ".devenv/state/pg.lock")], { cwd: h.root });
	procs.push(svc);
	await new Promise<void>((resolve) => svc.stdout?.once("data", () => resolve()));
	assert.equal(stateOf(tool("worktrees-idle"), wt), "idle");
	svc.kill("SIGKILL");
	await new Promise<void>((resolve) => (svc.exitCode !== null || svc.signalCode !== null ? resolve() : svc.once("exit", () => resolve())));

	const land = h.run(["land", "feat/9-root", h.main]);
	assert.equal(land.status, 0, land.stderr);
	assert.match(land.stdout, new RegExp(`removed ${wt}\n`));
	assert.ok(!existsSync(wt));
	assert.ok(!h.branches().includes("feat/9-root"));
	assert.ok(existsSync(join(h.main, "b.txt")));
});

test("new: wt.setup runs in the new worktree; a failing setup fails and keeps the worktree", (t) => {
	const h = setup();
	t.after(h.cleanup);
	h.git(h.main, "config", "wt.setup", 'pwd > "$WT_TEST_STATE/setup-cwd"');
	const wt = h.wtNew("1-ok");
	assert.equal(readFileSync(join(h.state, "setup-cwd"), "utf8").trim(), wt);

	h.git(h.main, "config", "wt.setup", "echo setting up; exit 3");
	const r = h.run(["new", "2-fail", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /wt.setup failed \(exit 3\); kept .*wtroot\/main\/2-fail for inspection/);
	assert.ok(existsSync(join(h.wtroot, "main/2-fail")), "kept for inspection");
	assert.ok(!r.stdout.includes("main/2-fail"), "no path on stdout for a failed setup");
});

// lines <file>: lines of a state file; [] when it does not exist.
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
// waitFor: poll up to 15 s for a background prewarm to reach a state.
function waitFor(what: string, ok: () => boolean) {
	const deadline = Date.now() + 15_000;
	while (!ok()) {
		assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
	}
}

test("new: prewarms devenv in the background for a devenv repo only; stdout stays the path", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const started = join(h.state, "prewarm-started");
	const ended = join(h.state, "prewarm-ended");
	// No .envrc: skipped.
	let r = h.run(["new", "1-plain", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(r.stdout, `${join(h.wtroot, "main/1-plain")}\n`);
	assert.doesNotMatch(r.stderr, /prewarm/);
	// An .envrc without devenv: skipped.
	h.commit(h.main, ".envrc", "export FOO=1\n");
	r = h.run(["new", "2-direnv", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.doesNotMatch(r.stderr, /prewarm/);

	h.commit(h.main, ".envrc", 'eval "$(devenv direnvrc)"\nuse devenv\n');
	const wt = join(h.wtroot, "main/3-devenv");
	r = h.run(["new", "3-devenv", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(r.stdout, `${wt}\n`, "stdout is only the path");
	assert.match(r.stderr, /prewarming the devenv cache in .*wtroot\/main\/3-devenv in the background \(log .*\.git\/wt-prewarm\/3-devenv\.log\)/);
	waitFor("the prewarm start", () => lines(started).length > 0);
	// wt returned while the prewarm still runs: it did not wait for it.
	assert.deepEqual(lines(ended), []);
	assert.deepEqual(lines(started), [`${wt} caller=direnv`], "only the devenv repo, in the new worktree, as direnv calls it");
	writeFileSync(join(h.state, "release"), "");
	waitFor("the prewarm end", () => lines(ended).length > 0);
	assert.equal(h.git(wt, "status", "--porcelain"), "", "the prewarm leaves the worktree clean");
});

test("land: prewarms the main checkout only when the merge changed a devenv file", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const started = join(h.state, "prewarm-started");
	writeFileSync(join(h.state, "release"), "");
	h.commit(h.main, "a.txt", "plain\n");
	let wt = h.wtNew("1-plain");
	h.commit(wt, "b.txt", "slice\n");
	let r = h.run(["land", "1-plain", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.doesNotMatch(r.stderr, /prewarm/, "no .envrc yet");

	wt = h.wtNew("2-envrc");
	h.commit(wt, ".envrc", "use devenv\n");
	r = h.run(["land", "2-envrc", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /^merged 2-envrc into integration\n/, "stdout unchanged");
	assert.doesNotMatch(r.stdout, /prewarm/);
	assert.match(r.stderr, /prewarming the devenv cache in .*\/main in the background/);
	waitFor("the main prewarm", () => lines(started).length > 0);
	assert.deepEqual(lines(started), [`${h.main} caller=direnv`]);

	// A merge that leaves devenv files alone: no prewarm of the main checkout
	// (wt new still prewarms the new worktree, which now has the .envrc).
	wt = h.wtNew("3-other");
	waitFor("the worktree prewarm", () => lines(started).length > 1);
	h.commit(wt, "c.txt", "other\n");
	r = h.run(["land", "3-other", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.doesNotMatch(r.stderr, /prewarm/);
});

test("land: merges into the integration branch with --no-ff, then deletes the worktree and both branches", (t) => {
	const h = setup();
	t.after(h.cleanup);
	h.git(h.main, "config", "wt.landCheck", 'git log -1 --format=%s > "$WT_TEST_STATE/checked"; pwd >> "$WT_TEST_STATE/checked"');
	const wt = h.wtNew("feat/7-slice");
	h.commit(wt, "b.txt", "slice\n");
	h.git(wt, "push", "-q", "origin", "feat/7-slice");
	// The integration branch moved on after the slice was created.
	h.commit(h.main, "c.txt", "other slice\n");
	const integTip = h.git(h.main, "rev-parse", "HEAD");
	const sliceTip = h.git(wt, "rev-parse", "HEAD");

	const r = h.run(["land", "feat/7-slice", h.main]);
	assert.equal(r.status, 0, r.stderr);
	// landCheck ran in the slice on the merged tree (a merge commit is its HEAD).
	assert.deepEqual(readFileSync(join(h.state, "checked"), "utf8").trim().split("\n"), ["Merge commit '" + integTip + "' into feat/7-slice", wt]);
	assert.deepEqual(h.git(h.main, "rev-list", "--parents", "-n1", "HEAD").split(" ").slice(1, 2), [integTip], "--no-ff merge on the old tip");
	assert.equal(h.git(h.main, "merge-base", "--is-ancestor", sliceTip, "HEAD"), "");
	for (const f of ["a.txt", "b.txt", "c.txt"]) assert.ok(existsSync(join(h.main, f)), f);
	assert.ok(!existsSync(wt), r.stdout);
	assert.ok(!h.branches().includes("feat/7-slice"));
	assert.ok(!h.remoteBranches().includes("feat/7-slice"));
	assert.ok(!existsSync(h.lock), "lock released");
	assert.match(r.stdout, /merged feat\/7-slice into integration\n.*removed .*\ndeleted branch feat\/7-slice\ndeleted origin\/feat\/7-slice/s);
});

test("land: a conflict aborts the slice merge and changes nothing", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("3-conflict");
	h.commit(wt, "a.txt", "slice\n");
	h.commit(h.main, "a.txt", "integration\n");
	const before = [h.git(wt, "rev-parse", "HEAD"), h.git(h.main, "rev-parse", "HEAD")];

	const r = h.run(["land", "3-conflict", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /rebase or resolve the slice, then land again/);
	assert.deepEqual([h.git(wt, "rev-parse", "HEAD"), h.git(h.main, "rev-parse", "HEAD")], before);
	assert.equal(h.git(wt, "status", "--porcelain"), "", "merge aborted, slice clean");
	assert.ok(!existsSync(join(h.main, ".git/worktrees/3-conflict/MERGE_HEAD")));
	assert.ok(existsSync(wt) && h.branches().includes("3-conflict"));
	assert.ok(!existsSync(h.lock), "lock released");
});

test("land: a failing wt.landCheck leaves the integration branch, worktree and branch in place", (t) => {
	const h = setup();
	t.after(h.cleanup);
	h.git(h.main, "config", "wt.landCheck", "exit 4");
	const wt = h.wtNew("4-check");
	h.commit(wt, "b.txt", "slice\n");
	const integTip = h.git(h.main, "rev-parse", "HEAD");

	const r = h.run(["land", "4-check", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /wt.landCheck failed \(exit 4\)/);
	assert.equal(h.git(h.main, "rev-parse", "HEAD"), integTip);
	assert.ok(existsSync(wt) && h.branches().includes("4-check"));
	assert.ok(!existsSync(h.lock), "lock released");
});

test("land: a lock held by a live pid refuses; a dead pid's lock is taken over", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("5-lock");
	h.commit(wt, "b.txt", "slice\n");
	mkdirSync(h.lock);
	writeFileSync(join(h.lock, "pid"), `${process.pid}\n`);
	writeFileSync(join(h.lock, "branch"), "9-other\n");
	const integTip = h.git(h.main, "rev-parse", "HEAD");

	let r = h.run(["land", "5-lock", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, new RegExp(`held by pid ${process.pid} \\(branch 9-other\\)`));
	assert.equal(readFileSync(join(h.lock, "pid"), "utf8").trim(), String(process.pid), "the holder's lock stays");
	assert.equal(h.git(h.main, "rev-parse", "HEAD"), integTip);
	assert.ok(existsSync(wt));

	// A pid that has exited: the lock is stale.
	const dead = spawnSync("true").pid;
	writeFileSync(join(h.lock, "pid"), `${dead}\n`);
	r = h.run(["land", "5-lock", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stderr, new RegExp(`taking over stale land lock \\(pid ${dead} is gone\\)`));
	assert.ok(!existsSync(wt) && !existsSync(h.lock));
});

test("land: refuses a dirty main checkout, a dirty slice and a slice without commits", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("6-dirty");
	h.commit(wt, "b.txt", "slice\n");
	const integTip = h.git(h.main, "rev-parse", "HEAD");
	writeFileSync(join(h.main, "scratch.txt"), "x\n");
	let r = h.run(["land", "6-dirty", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /main checkout .* has uncommitted changes/);
	assert.equal(h.git(h.main, "rev-parse", "HEAD"), integTip);
	assert.equal(h.git(wt, "rev-list", "--count", "integration..HEAD"), "1", "slice not merged");
	assert.ok(existsSync(wt) && !existsSync(h.lock));
	rmSync(join(h.main, "scratch.txt"));

	writeFileSync(join(wt, "b.txt"), "edited\n");
	r = h.run(["land", "6-dirty", h.main]);
	assert.match(r.stderr, /slice worktree .* has uncommitted changes/);
	h.git(wt, "checkout", "--", "b.txt");

	h.wtNew("7-empty");
	r = h.run(["land", "7-empty", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /7-empty has no commits beyond integration/);
	assert.ok(!existsSync(h.lock));
});

// landStash: with git config wt.landStash true, a dirty main checkout is
// stashed under the land lock and restored (F10). dirtyMain leaves an
// unstaged edit, a staged new file and an untracked file in the main checkout
// and returns its git status (h.git trims the leading space).
const dirtyMain = (h: ReturnType<typeof setup>) => {
	h.git(h.main, "config", "wt.landStash", "true");
	writeFileSync(join(h.main, "a.txt"), "mine\n");
	writeFileSync(join(h.main, "staged.txt"), "staged\n");
	h.git(h.main, "add", "staged.txt");
	writeFileSync(join(h.main, "untracked.txt"), "untracked\n");
	const status = h.git(h.main, "status", "--porcelain");
	assert.equal(status, "M a.txt\nA  staged.txt\n?? untracked.txt");
	return status;
};
const stashes = (h: ReturnType<typeof setup>) => h.git(h.main, "stash", "list", "--format=%gd %H").split("\n").filter(Boolean);
const text = (file: string) => readFileSync(file, "utf8");

test("land: wt.landStash puts the main checkout's tracked, staged and untracked changes back after the land", (t) => {
	const h = setup();
	t.after(h.cleanup);
	// landCheck records the main checkout's state while the land runs.
	h.git(h.main, "config", "wt.landCheck", 'git -C "$WT_MAIN" status --porcelain > "$WT_TEST_STATE/main-during"');
	h.env.WT_MAIN = h.main;
	const wt = h.wtNew("8-stash");
	h.commit(wt, "b.txt", "slice\n");
	const before = dirtyMain(h);

	const r = h.run(["land", "8-stash", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(text(join(h.state, "main-during")), "", "the main checkout was clean during the land");
	assert.match(r.stdout, /^merged 8-stash into integration\n/);
	assert.equal(text(join(h.main, "b.txt")), "slice\n");
	assert.equal(h.git(h.main, "status", "--porcelain"), before, "same changes, same index state");
	assert.equal(text(join(h.main, "a.txt")), "mine\n");
	assert.equal(text(join(h.main, "untracked.txt")), "untracked\n");
	assert.deepEqual(stashes(h), [], "the stash is dropped");
	assert.ok(!existsSync(wt) && !existsSync(h.lock));
});

test("land: wt.landStash with a restore conflict exits non-zero, keeps the stash and names its ref and files", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("9-conflict");
	h.commit(wt, "a.txt", "slice\n");
	const sliceTip = h.git(wt, "rev-parse", "HEAD");
	dirtyMain(h);

	const r = h.run(["land", "9-conflict", h.main]);
	assert.notEqual(r.status, 0);
	assert.equal(h.git(h.main, "merge-base", "--is-ancestor", sliceTip, "integration"), "", "the slice landed");
	assert.ok(!existsSync(wt), "the land finished its cleanup");
	const kept = stashes(h);
	assert.equal(kept.length, 1, "the stash is kept");
	const [ref, sha] = kept[0].split(" ");
	assert.equal(h.git(h.main, "show", `${sha}:a.txt`), "mine", "the stash holds the edit");
	assert.ok(r.stderr.includes(ref) && r.stderr.includes(sha), r.stderr);
	assert.match(r.stderr, /^ {2}a\.txt$/m, "the conflicted file is listed");
	assert.ok(!existsSync(h.lock));
});

test("land: wt.landStash restores the stash when the land fails after the stash and before the merge", (t) => {
	const h = setup();
	t.after(h.cleanup);
	h.git(h.main, "config", "wt.landCheck", 'git -C "$WT_MAIN" status --porcelain > "$WT_TEST_STATE/main-during"; exit 4');
	h.env.WT_MAIN = h.main;
	const wt = h.wtNew("10-fail");
	h.commit(wt, "b.txt", "slice\n");
	const integTip = h.git(h.main, "rev-parse", "HEAD");
	const before = dirtyMain(h);

	const r = h.run(["land", "10-fail", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /wt.landCheck failed \(exit 4\)/);
	assert.equal(text(join(h.state, "main-during")), "", "the stash ran before wt.landCheck");
	assert.equal(h.git(h.main, "rev-parse", "HEAD"), integTip);
	assert.equal(h.git(h.main, "status", "--porcelain"), before);
	assert.equal(text(join(h.main, "untracked.txt")), "untracked\n");
	assert.deepEqual(stashes(h), []);
	assert.ok(existsSync(wt) && !existsSync(h.lock));
});

// fakeGit: a git wrapper first on PATH that runs <body> before the real git
// for one "git stash <sub>" call (once), so a test can put another session's
// stash push, or a signal, at an exact point of wt land. Review of ccacf94.
const REAL_GIT = spawnSync("/bin/bash", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const fakeGit = (h: ReturnType<typeof setup>, sub: string, body: string) => {
	h.env.REAL_GIT = REAL_GIT;
	h.env.WT_MAIN = h.main;
	const p = join(h.root, "bin/git");
	writeFileSync(p, `#!/bin/bash
if [ "$1 $2" = "stash ${sub}" ] && [ ! -e "$WT_TEST_STATE/fired" ]; then
  : > "$WT_TEST_STATE/fired"
  ${body}
fi
exec "$REAL_GIT" "$@"
`);
	chmodSync(p, 0o755);
};
// otherSession: what the wrapper runs for another session's stash push.
const otherSession = 'echo other > "$WT_MAIN/other.txt"; "$REAL_GIT" -C "$WT_MAIN" stash push -q -u -m concurrent';
const subjects = (h: ReturnType<typeof setup>) => h.git(h.main, "stash", "list", "--format=%gs").split("\n").filter(Boolean);

test("land: wt.landStash review P1, another session's stash pushed right after wt's push is neither restored nor dropped", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("11-capture");
	h.commit(wt, "b.txt", "slice\n");
	const before = dirtyMain(h);
	fakeGit(h, "push", `"$REAL_GIT" "$@"; rc=$?; ${otherSession}; exit $rc`);

	const r = h.run(["land", "11-capture", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(h.git(h.main, "status", "--porcelain"), before, "wt's own changes are back");
	assert.equal(text(join(h.main, "a.txt")), "mine\n");
	assert.deepEqual(subjects(h), ["On integration: concurrent"], "the other stash stays, wt's is dropped");
	assert.equal(h.git(h.main, "show", "stash@{0}^3:other.txt"), "other");
});

test("land: wt.landStash review P1, another session's stash pushed before wt's restore is not dropped", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("12-drop");
	h.commit(wt, "b.txt", "slice\n");
	const before = dirtyMain(h);
	fakeGit(h, "apply", otherSession);

	const r = h.run(["land", "12-drop", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(h.git(h.main, "status", "--porcelain"), before);
	assert.deepEqual(subjects(h), ["On integration: concurrent"], "the other stash stays, wt's is dropped");
	assert.equal(h.git(h.main, "show", "stash@{0}^3:other.txt"), "other");
});

test("land: wt.landStash review P1, SIGTERM right after the stash push restores the changes", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("13-signal");
	h.commit(wt, "b.txt", "slice\n");
	const integTip = h.git(h.main, "rev-parse", "HEAD");
	const before = dirtyMain(h);
	fakeGit(h, "push", '"$REAL_GIT" "$@"; rc=$?; kill -TERM "$PPID"; sleep 0.2; exit $rc');

	const r = h.run(["land", "13-signal", h.main]);
	assert.notEqual(r.status, 0);
	assert.equal(h.git(h.main, "rev-parse", "HEAD"), integTip, "no land");
	assert.equal(h.git(h.main, "status", "--porcelain"), before, "the changes are back");
	assert.equal(text(join(h.main, "untracked.txt")), "untracked\n");
	assert.deepEqual(stashes(h), []);
	assert.match(r.stderr, /restored the main checkout's changes/);
	assert.ok(existsSync(wt) && !existsSync(h.lock));
});

test("land: wt.landStash review 2 P1, SIGTERM after a drop of another session's stash still stores it back", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("14-drop-signal");
	h.commit(wt, "b.txt", "slice\n");
	dirtyMain(h);
	// Between wt's lookup and its drop, another session pushes (with the
	// restored changes and other.txt); wt's drop then removes that entry, and
	// a SIGTERM to wt follows at once.
	fakeGit(h, "drop", `${otherSession}; "$REAL_GIT" rev-parse refs/stash > "$WT_TEST_STATE/other-sha"; "$REAL_GIT" "$@"; rc=$?; kill -TERM "$(cat "$WT_MAIN/.git/wt-land.lock/pid")"; sleep 0.1; exit $rc`);

	const r = h.run(["land", "14-drop-signal", h.main]);
	assert.notEqual(r.status, 0, "the signal still ends the run with a failure");
	const other = text(join(h.state, "other-sha")).trim();
	assert.deepEqual(stashes(h), [`stash@{0} ${other}`], "the other session's stash is back; wt's own is dropped");
	assert.deepEqual(subjects(h), ["On integration: concurrent"]);
	assert.equal(h.git(h.main, "show", "stash@{0}^3:other.txt"), "other");
	assert.equal(h.git(h.main, "show", "stash@{0}:a.txt"), "mine");
	assert.match(r.stderr, /SIGTERM/);
	assert.ok(!existsSync(h.lock));
});

test("land: wt.landStash, a failed store-back of another session's stash exits non-zero and prints the repair command", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = h.wtNew("15-store-fails");
	h.commit(wt, "b.txt", "slice\n");
	dirtyMain(h);
	fakeGit(h, "drop", `${otherSession}; "$REAL_GIT" rev-parse refs/stash > "$WT_TEST_STATE/other-sha"`);
	// Every git stash store fails.
	const p = join(h.root, "bin/git");
	writeFileSync(p, read(p).replace("exec ", '[ "$1 $2" = "stash store" ] && exit 1\nexec '));

	const r = h.run(["land", "15-store-fails", h.main]);
	assert.notEqual(r.status, 0, r.stderr);
	const other = text(join(h.state, "other-sha")).trim();
	assert.match(r.stderr, new RegExp(`storing it back failed[^\\n]*\\n  git -C \\S+ stash store -m .* ${other}\\n`));
	assert.deepEqual(subjects(h).length, 1, "wt's own stash is kept");
	assert.match(subjects(h)[0], /wt land 15-store-fails: main checkout changes/);
	assert.ok(!existsSync(h.lock));
});

test("retire: refuses without a merged PR or with unlanded worktrees; then starts the next integration branch", (t) => {
	const h = setup();
	t.after(h.cleanup);
	h.commit(h.main, "c.txt", "integration work\n");
	h.git(h.main, "push", "-q", "origin", "integration");

	let r = h.run(["retire", "integration-2", h.main]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /no merged PR has head integration/);
	assert.match(readFileSync(join(h.state, "gh-calls"), "utf8"), /pr list --state merged --head integration/);

	// A PR is reported merged but origin/HEAD does not contain the branch yet.
	writeFileSync(join(h.state, "merged"), "1\n");
	r = h.run(["retire", "integration-2", h.main]);
	assert.match(r.stderr, /integration is not contained in origin\/main/);

	// The PR merges with a merge commit on origin main.
	h.git(h.main, "fetch", "-q", "origin");
	const merge = h.git(h.main, "commit-tree", "integration^{tree}", "-p", "origin/main", "-p", "integration", "-m", "Merge pull request #1");
	h.git(h.main, "push", "-q", "origin", `${merge}:refs/heads/main`);

	// A linked worktree with work not in origin/HEAD blocks the retire.
	const wt = h.wtNew("8-open");
	h.commit(wt, "d.txt", "open\n");
	r = h.run(["retire", "integration-2", h.main]);
	assert.match(r.stderr, /linked worktrees hold work that is not in origin\/main:\n {2}8-open /);
	assert.equal(h.git(h.main, "branch", "--show-current"), "integration");
	h.git(h.main, "worktree", "remove", "--force", wt);

	writeFileSync(join(h.main, "scratch.txt"), "x\n");
	r = h.run(["retire", "integration-2", h.main]);
	assert.match(r.stderr, /main checkout .* has uncommitted changes/);
	rmSync(join(h.main, "scratch.txt"));

	r = h.run(["retire", "integration-2", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(h.git(h.main, "branch", "--show-current"), "integration-2");
	assert.equal(h.git(h.main, "rev-parse", "HEAD"), merge);
	assert.equal(spawnSync("git", ["-C", h.main, "rev-parse", "--abbrev-ref", "@{upstream}"]).status, 128, "no upstream: it must not push to main");
	assert.ok(!h.branches().includes("integration"));
	assert.ok(!h.remoteBranches().includes("integration"));
	assert.ok(h.remoteBranches().includes("main"));
});

// gitDir <worktree>: the worktree's own git dir, where wt keeps its records.
const gitDir = (h: ReturnType<typeof setup>, wt: string) => h.git(wt, "rev-parse", "--path-format=absolute", "--absolute-git-dir");
test("check: review F5, the main checkout fails with a non-zero exit", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const r = h.run(["check", h.main]);
	assert.notEqual(r.status, 0);
	assert.equal(r.stdout, "");
	assert.match(r.stderr, /is the main checkout, not a slice worktree/);
});

test("check: passes a set-up slice; fails the main checkout, a missing branch and a setup that failed or did not finish", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const plain = h.wtNew("12-plain");
	let r = h.run(["check", plain]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(r.stdout, `ok: ${plain} on 12-plain\n`, "no wt.setup: no record needed");

	h.git(plain, "checkout", "-q", "--detach");
	r = h.run(["check", plain]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /is detached/);
	h.git(plain, "checkout", "-q", "--orphan", "gone");
	r = h.run(["check", plain]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /is on gone, which does not exist/);

	h.git(h.main, "config", "wt.setup", "true");
	const ok = h.wtNew("13-ok");
	assert.equal(h.run(["check", ok]).status, 0);
	h.git(h.main, "config", "wt.setup", "exit 5");
	assert.notEqual(h.run(["new", "14-fail", h.main]).status, 0);
	r = h.run(["check", join(h.wtroot, "main/14-fail")]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /wt.setup failed in .*14-fail \(exit 5\)/);

	// A wt new whose setup still runs or was killed: no "ok" record yet.
	writeFileSync(join(gitDir(h, ok), "wt-setup"), "running 4242\n");
	r = h.run(["check", ok]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /wt.setup has not finished in .*13-ok \(started by wt pid 4242\)/);

	// A worktree made without wt new in a repo with wt.setup.
	const byHand = join(h.root, "by-hand");
	h.git(h.main, "worktree", "add", "-q", "-b", "15-hand", byHand, "integration");
	r = h.run(["check", byHand]);
	assert.notEqual(r.status, 0);
	assert.match(r.stderr, /has no wt.setup record; create worktrees with wt new/);
});

// pnpmRepo: a pnpm workspace in the main checkout with installed (fake)
// node_modules: the root one with a nested .pnpm node_modules, one for the
// tracked workspace package packages/a, and one for an untracked folder that a
// new worktree does not have. Its wt.setup records each call and which
// node_modules folders existed when it started.
function pnpmRepo(h: ReturnType<typeof setup>) {
	h.git(h.main, "config", "wt.setup", 'echo "$PWD" >> "$WT_TEST_STATE/setup-calls"; for d in node_modules packages/a/node_modules; do [ -e "$d" ] && echo "$d"; done > "$WT_TEST_STATE/setup-saw"; true');
	mkdirSync(join(h.main, "packages/a"), { recursive: true });
	writeFileSync(join(h.main, "packages/a/package.json"), "{}\n");
	writeFileSync(join(h.main, ".gitignore"), ".devenv/\nnode_modules/\n");
	h.commit(h.main, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
	const put = (rel: string, text: string) => {
		mkdirSync(dirname(join(h.main, rel)), { recursive: true });
		writeFileSync(join(h.main, rel), text);
	};
	put("node_modules/dep/index.js", "root dep\n");
	put("node_modules/.pnpm/dep@1/node_modules/dep/index.js", "store dep\n");
	put("packages/a/node_modules/lib/index.js", "a lib\n");
	put("untracked/node_modules/x/index.js", "x\n");
}
const read = (file: string) => readFileSync(file, "utf8");
// saw: the node_modules folders wt.setup found at its start (an empty file: none).
const saw = (h: ReturnType<typeof setup>) => lines(join(h.state, "setup-saw")).filter(Boolean);
const skipLines = (stderr: string) => stderr.split("\n").filter((l) => /^wt: skipped .*clone/.test(l));

test("new: clones the main checkout's node_modules folders when pnpm-lock.yaml matches, then runs wt.setup once", (t) => {
	const h = setup();
	t.after(h.cleanup);
	pnpmRepo(h);
	const wt = join(h.wtroot, "main/1-clone");
	const r = h.run(["new", "1-clone", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.equal(r.stdout, `${wt}\n`, "stdout is only the path");
	assert.equal(read(join(wt, "node_modules/dep/index.js")), "root dep\n");
	assert.equal(read(join(wt, "node_modules/.pnpm/dep@1/node_modules/dep/index.js")), "store dep\n");
	assert.equal(read(join(wt, "packages/a/node_modules/lib/index.js")), "a lib\n");
	assert.ok(!existsSync(join(wt, "untracked")), "no clone for a workspace folder the worktree lacks");
	// One call per top node_modules folder: not the nested .pnpm one.
	assert.deepEqual(lines(join(h.state, "clone-calls")).sort(), [
		`${h.main}/node_modules ${wt}/node_modules`,
		`${h.main}/packages/a/node_modules ${wt}/packages/a/node_modules`,
	]);
	assert.deepEqual(lines(join(h.state, "setup-calls")), [wt], "wt.setup ran once, in the worktree");
	assert.deepEqual(saw(h), ["node_modules", "packages/a/node_modules"], "clone before wt.setup");
	assert.match(r.stderr, new RegExp(`^wt: cloned 2 directories from ${h.main}`, "m"));
	assert.deepEqual(skipLines(r.stderr), []);
	assert.equal(h.git(wt, "status", "--porcelain"), "");
	assert.equal(h.run(["check", wt]).status, 0);

	// Isolation: writes in the clone leave the main checkout alone.
	writeFileSync(join(wt, "node_modules/dep/index.js"), "changed\n");
	writeFileSync(join(wt, "node_modules/dep/new.js"), "new\n");
	assert.equal(read(join(h.main, "node_modules/dep/index.js")), "root dep\n");
	assert.ok(!existsSync(join(h.main, "node_modules/dep/new.js")));
});

test("new: no clone when the main checkout's pnpm-lock.yaml differs (uncommitted edit) or it has no node_modules", (t) => {
	const h = setup();
	t.after(h.cleanup);
	pnpmRepo(h);
	writeFileSync(join(h.main, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# local edit\n");
	let r = h.run(["new", "1-differs", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.deepEqual(saw(h), [], "no node_modules before wt.setup");
	assert.equal(lines(join(h.state, "setup-calls")).length, 1);
	assert.deepEqual(skipLines(r.stderr).length, 1, r.stderr);
	assert.match(r.stderr, /skipped .*clone.*pnpm-lock.yaml differs/);
	assert.deepEqual(lines(join(h.state, "clone-calls")), []);

	h.git(h.main, "checkout", "--", "pnpm-lock.yaml");
	rmSync(join(h.main, "node_modules"), { recursive: true });
	r = h.run(["new", "2-no-modules", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.deepEqual(saw(h), []);
	assert.match(r.stderr, /skipped .*clone.*has no node_modules/);
	assert.deepEqual(lines(join(h.state, "clone-calls")), []);
});

test("new: wt-clonefile missing from PATH or failing on the second folder falls back to wt.setup with no partial clone", (t) => {
	const h = setup();
	t.after(h.cleanup);
	pnpmRepo(h);
	const path = h.env.PATH ?? "";
	// Without wt-clonefile anywhere on PATH (also the real one, once installed).
	h.env.PATH = path.split(":").filter((d) => !existsSync(join(d, "wt-clonefile"))).join(":");
	const check = (r: Run, wt: string) => {
		assert.equal(r.status, 0, r.stderr);
		assert.equal(r.stdout.trim().split("\n").at(-1), wt);
		assert.equal(skipLines(r.stderr).length, 1, r.stderr);
		assert.deepEqual(saw(h), [], "no node_modules before wt.setup");
		assert.equal(lines(join(h.state, "setup-calls")).at(-1), wt, "wt.setup ran");
		for (const d of ["node_modules", "packages/a/node_modules"]) assert.ok(!existsSync(join(wt, d)), d);
		assert.equal(h.git(wt, "status", "--porcelain"), "");
	};
	let wt = join(h.wtroot, "main/1-missing");
	let r = h.run(["new", "1-missing", h.main]);
	check(r, wt);
	assert.match(r.stderr, /wt-clonefile is not on PATH/);

	h.env.PATH = path;
	writeFileSync(join(h.state, "clone-fail-at"), "2\n");
	wt = join(h.wtroot, "main/2-fails");
	r = h.run(["new", "2-fails", h.main]);
	check(r, wt);
	assert.equal(lines(join(h.state, "clone-calls")).length, 2, "stops at the failed call");
	assert.match(r.stderr, /wt-clonefile failed/);
});

test("new: clones .devenv without its run link only when devenv.nix and devenv.lock match and .envrc uses devenv", (t) => {
	const h = setup();
	t.after(h.cleanup);
	writeFileSync(join(h.state, "release"), "");
	writeFileSync(join(h.main, "devenv.nix"), "{ }\n");
	writeFileSync(join(h.main, "devenv.lock"), "{}\n");
	h.commit(h.main, ".envrc", "use devenv\n");
	mkdirSync(join(h.main, ".devenv"));
	writeFileSync(join(h.main, ".devenv/nix-eval-cache.db"), "cache\n");
	symlinkSync("/tmp/devenv-source-runtime", join(h.main, ".devenv/run"));
	const linkExists = (p: string) => {
		try {
			lstatSync(p);
			return true;
		} catch {
			return false;
		}
	};

	let wt = h.wtNew("1-match");
	assert.equal(read(join(wt, ".devenv/nix-eval-cache.db")), "cache\n", "eval cache kept");
	assert.ok(!linkExists(join(wt, ".devenv/run")), "run link removed");
	assert.ok(linkExists(join(h.main, ".devenv/run")), "source run link kept");

	for (const f of ["devenv.nix", "devenv.lock"]) {
		writeFileSync(join(h.main, f), "# local edit\n");
		const r = h.run(["new", `${f.replace(".", "-")}-differs`, h.main]);
		assert.equal(r.status, 0, r.stderr);
		wt = r.stdout.trim().split("\n").at(-1) ?? "";
		assert.ok(!existsSync(join(wt, ".devenv/nix-eval-cache.db")), f);
		assert.match(r.stderr, /skipped .*\.devenv clone.*differs/, f);
		h.git(h.main, "checkout", "--", f);
	}

	h.commit(h.main, ".envrc", "export X=1\n");
	const r = h.run(["new", "3-no-devenv", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.ok(!existsSync(join(r.stdout.trim(), ".devenv")));
	assert.deepEqual(skipLines(r.stderr), []);
});

test("help: describes the dependency clone and its conditions", () => {
	const r = spawnSync(WT, ["--help"], { encoding: "utf8" });
	assert.equal(r.status, 0);
	for (const s of ["wt-clonefile", "pnpm-lock.yaml", "node_modules", "devenv.lock", "use devenv", ".devenv/run"]) assert.ok(r.stdout.includes(s), s);
});


// Update records (#70, spec docs/specs/issue-update-flow.md "Change in bin/wt").
// records: the record files in <HOME>/.pi/artifacts/issue-updates.
const recordDir = (h: ReturnType<typeof setup>) => join(h.env.HOME ?? "", ".pi/artifacts/issue-updates");
const records = (h: ReturnType<typeof setup>) => {
	const d = recordDir(h);
	return existsSync(d) && lstatSync(d).isDirectory() ? readdirSync(d).filter((f) => f.endsWith(".json")) : [];
};
// sliceWithCommit: a slice with one commit, ready to land.
const sliceWithCommit = (h: ReturnType<typeof setup>, branch: string) => {
	const wt = h.wtNew(branch);
	h.commit(wt, `${branch.replace(/\//g, "-")}.txt`, `${branch}\n`);
	return wt;
};
// binCopy: a copy of bin/ in a temp folder; edit(copy) changes it; returns the copy's wt.
const binCopy = (h: ReturnType<typeof setup>, name: string, edit: (copy: string) => void) => {
	const copy = join(h.root, name);
	cpSync(dirname(WT), copy, { recursive: true });
	edit(copy);
	return join(copy, "wt");
};
const writeExec = (file: string, body: string) => {
	writeFileSync(file, body);
	chmodSync(file, 0o755);
};
const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

test("land: a numbered branch leaves the owed update record of its landing", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const check = 'test -f a.txt';
	h.git(h.main, "config", "wt.landCheck", check);
	sliceWithCommit(h, "feat/7-slice");
	h.commit(h.main, "c.txt", "other slice\n");
	const base = h.git(h.main, "rev-parse", "integration");

	const r = h.run(["land", "feat/7-slice", h.main]);
	assert.equal(r.status, 0, r.stderr);
	const merge = h.git(h.main, "rev-parse", "integration");
	const file = join(recordDir(h), `o__r__7__${merge.slice(0, 7)}.json`);
	assert.ok(existsSync(file), `${file}: ${r.stderr}`);
	const rec = JSON.parse(readFileSync(file, "utf8"));
	assert.equal(rec.repo, "o/r");
	assert.equal(rec.issue, 7);
	assert.equal(rec.branch, "feat/7-slice");
	assert.equal(rec.integration, "integration");
	assert.equal(rec.base, base);
	assert.equal(rec.merge, merge);
	assert.equal(rec.landcheck, check);
	assert.equal(rec.session, SESSION);
	assert.equal(rec.state, "owed");
	assert.deepEqual(records(h), [`o__r__7__${merge.slice(0, 7)}.json`], "one record");
	assert.doesNotMatch(r.stderr, /no update record/);
});

test("land: a branch without a leading issue number writes no record", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const wt = sliceWithCommit(h, "plain-slice");
	const r = h.run(["land", "plain-slice", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.ok(!existsSync(wt));
	assert.deepEqual(records(h), []);
	assert.doesNotMatch(r.stderr, /no update record/, "owe is not called");
});

test("land: a record that cannot be written prints one line and the land finishes", (t) => {
	const h = setup();
	t.after(h.cleanup);
	mkdirSync(dirname(recordDir(h)), { recursive: true });
	writeFileSync(recordDir(h), "a file in the place of the folder\n");
	const wt = sliceWithCommit(h, "feat/7-slice");
	const sliceTip = h.git(wt, "rev-parse", "HEAD");

	const r = h.run(["land", "feat/7-slice", h.main]);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stderr, /^wt: no update record for #7 \(issue-update owe exit [1-9][0-9]*\)$/m);
	assert.equal(h.git(h.main, "merge-base", "--is-ancestor", sliceTip, "integration"), "", "merged");
	assert.ok(!existsSync(wt), "worktree removed");
	assert.ok(!h.branches().includes("feat/7-slice"));
	assert.ok(!existsSync(h.lock));
});

test("land: from a cwd in another repository, the record names the repository argument's identity", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const other = join(h.root, "other");
	h.git(h.root, "init", "-q", other);
	h.git(other, "remote", "add", "origin", "git@alias:x/y.git");
	sliceWithCommit(h, "9-cross");

	const r = h.run(["land", "9-cross", h.main], other);
	assert.equal(r.status, 0, r.stderr);
	const merge = h.git(h.main, "rev-parse", "integration");
	assert.deepEqual(records(h), [`o__r__9__${merge.slice(0, 7)}.json`]);
});

test("land: an issue-update that hangs with a child is ended at the bound; lock, stash and exit stay right", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const pidFile = join(h.state, "owe-child.pid");
	const wtCopy = binCopy(h, "bin-slow", (copy) =>
		writeExec(join(copy, "issue-update"), `#!/bin/bash\nsleep 30 &\necho $! > "$WT_TEST_STATE/owe-child.pid"\nwait\n`),
	);
	const wt = sliceWithCommit(h, "feat/7-slow");
	h.git(h.main, "config", "wt.landStash", "true");
	writeFileSync(join(h.main, "a.txt"), "mine\n");

	const start = Date.now();
	const r = h.run(["land", "feat/7-slow", h.main], h.root, wtCopy);
	const took = Date.now() - start;
	assert.equal(r.status, 0, r.stderr);
	assert.ok(took < 15_000, `wt land took ${took} ms`);
	assert.match(r.stderr, /^wt: no update record for #7 \(issue-update owe exit 124\)$/m);
	const pid = Number(readFileSync(pidFile, "utf8").trim());
	assert.ok(pid > 0, "the slow issue-update started its child");
	assert.ok(!alive(pid), `the child ${pid} is gone`);
	assert.ok(!existsSync(h.lock), "land lock released");
	assert.equal(text(join(h.main, "a.txt")), "mine\n", "the stashed change is back");
	assert.deepEqual(stashes(h), []);
	assert.ok(!existsSync(wt), "the land finished its cleanup");
});

test("land: an issue-update that fails or is missing, or a missing run-bounded, prints the line and the land finishes", (t) => {
	const h = setup();
	t.after(h.cleanup);
	const cases: [string, string, (copy: string) => void, number][] = [
		["21-fails", "bin-fails", (c) => writeExec(join(c, "issue-update"), "#!/bin/bash\nexit 1\n"), 1],
		["22-no-helper", "bin-no-helper", (c) => rmSync(join(c, "issue-update")), 127],
		["23-no-bound", "bin-no-bound", (c) => rmSync(join(c, "lib/run-bounded")), 127],
	];
	for (const [branch, name, edit, code] of cases) {
		const wtCopy = binCopy(h, name, edit);
		const wt = sliceWithCommit(h, branch);
		const r = h.run(["land", branch, h.main], h.root, wtCopy);
		assert.equal(r.status, 0, `${branch}: ${r.stderr}`);
		const issue = branch.split("-")[0];
		assert.match(r.stderr, new RegExp(`^wt: no update record for #${issue} \\(issue-update owe exit ${code}\\)$`, "m"), branch);
		assert.match(r.stdout, new RegExp(`merged ${branch} into integration\\n`), branch);
		assert.ok(!existsSync(wt), branch);
		assert.ok(!existsSync(h.lock), branch);
	}
	assert.deepEqual(records(h), []);
});

