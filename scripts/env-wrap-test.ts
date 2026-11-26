import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { type Env, EnvWrap, SECRET_KEEP } from "../extensions/env-wrap/core.ts";
import { currentSecretValues } from "../extensions/env-wrap/secrets.ts";

// Tests for ~/.pi/agent/extensions/env-wrap: real direnv and bash on
// fixture worktrees. Each fixture .envrc appends a line to a count file when
// direnv evaluates it, so a cache hit shows as "no new line". No sleeps.

function setup(t: { after(fn: () => void): void }) {
	// realpath: direnv reports /private/var/... for macOS temp dirs.
	const root = realpathSync(mkdtempSync(join(tmpdir(), "env-wrap-test-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const env: Env = {
		...process.env,
		XDG_DATA_HOME: join(root, "data"),
		XDG_CONFIG_HOME: join(root, "config"),
		DIRENV_CONFIG: join(root, "config", "direnv"),
	};
	// The suite may run inside a direnv env; fixtures start clean.
	for (const k of ["DIRENV_DIR", "DIRENV_FILE", "DIRENV_DIFF", "DIRENV_WATCHES", "WT_VALUE"]) delete env[k];
	const direnv = (args: string[], cwd = root) => {
		const r = spawnSync("direnv", args, { cwd, env: env as NodeJS.ProcessEnv, encoding: "utf8" });
		assert.equal(r.status, 0, r.stderr);
		return r.stdout;
	};
	const worktree = (name: string, value: string, opts: { allow?: boolean; extra?: string } = {}) => {
		const dir = join(root, name);
		mkdirSync(join(dir, "bin"), { recursive: true });
		writeFileSync(join(dir, "devenv.nix"), value);
		const rc = ["watch_file devenv.nix", "PATH_add bin", 'export WT_VALUE="$(cat devenv.nix)"', "echo x >> '" + join(root, "count-" + name) + "'"];
		if (opts.extra) rc.push(opts.extra);
		writeFileSync(join(dir, ".envrc"), rc.join("\n") + "\n");
		if (opts.allow !== false) direnv(["allow", dir]);
		return dir;
	};
	const count = (name: string) => {
		const f = join(root, "count-" + name);
		return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).length : 0;
	};
	const plain = join(root, "plain");
	mkdirSync(plain);
	const wrap = () => new EnvWrap({ stateDir: join(root, "state"), home: root });
	const run = async (w: EnvWrap, cwd: string, command: string, base: Env = env, spawnEnv: Env = base) => {
		const p = await w.prepare(cwd, command, base);
		const s = p.spawn(command, spawnEnv);
		const r = spawnSync("/bin/bash", ["-c", s.command], { cwd, env: s.env as NodeJS.ProcessEnv, encoding: "utf8" });
		p.cleanup();
		return { status: r.status, stdout: r.stdout, stderr: r.stderr };
	};
	return { root, env, direnv, worktree, count, plain, wrap, run };
}

const VALUE = 'printf %s "${WT_VALUE-unset}"';

test("a worktree with an env: the command sees it, also from a subdirectory", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const w = s.wrap();
	const r = await s.run(w, a, VALUE);
	assert.deepEqual(r, { status: 0, stdout: "A", stderr: "" });
	mkdirSync(join(a, "sub"));
	assert.equal((await s.run(w, join(a, "sub"), VALUE)).stdout, "A");
	assert.equal(s.count("a"), 1);
});

test("a worktree without an env runs with the base env and no direnv state", async (t) => {
	const s = setup(t);
	const r = await s.run(s.wrap(), s.plain, VALUE + '; printf " %s" "${DIRENV_FILE-none}"');
	assert.deepEqual(r, { status: 0, stdout: "unset none", stderr: "" });
});

test("cache hit: a second call and a new pi process reuse the export", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	assert.equal((await s.run(s.wrap(), a, VALUE)).stdout, "A");
	const w = s.wrap();
	assert.equal((await s.run(w, a, VALUE)).stdout, "A");
	assert.equal((await s.run(w, a, VALUE)).stdout, "A");
	assert.equal(s.count("a"), 1);
});

test("a devenv.nix edit refreshes the cached env once", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const w = s.wrap();
	assert.equal((await s.run(w, a, VALUE)).stdout, "A");
	writeFileSync(join(a, "devenv.nix"), "A2");
	assert.equal((await s.run(w, a, VALUE)).stdout, "A2");
	assert.equal((await s.run(s.wrap(), a, VALUE)).stdout, "A2");
	assert.equal(s.count("a"), 2);
});

test("cd into another worktree in the same call switches the env", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const b = s.worktree("b", "B");
	const literal = "printf '%s,' \"$WT_VALUE\"; cd " + b + " && printf '%s,' \"$WT_VALUE\"; cd " + s.plain + " && " + VALUE;
	const w = s.wrap();
	const r = await s.run(w, a, literal);
	assert.equal(r.stderr, "");
	assert.equal(r.stdout, "A,B,unset");
	await s.run(w, a, literal);
	// Literal targets load from the cache: each .envrc ran once in total.
	assert.deepEqual([s.count("a"), s.count("b")], [1, 1]);
});

test("a computed cd applies only a fresh cache entry and never runs direnv on the target .envrc", async (t) => {
	// Owner rule 2026-11-17T13:33Z: a computed cd never runs direnv or devenv.
	// The count file is the marker: it grows only when direnv evaluates the .envrc.
	const s = setup(t);
	const a = s.worktree("a", "A");
	const c = s.worktree("c", "C");
	const w = s.wrap();
	const dynamic = 'd="' + c + '"; cd "$d" && ' + VALUE + "; cd .. && cd " + a + " && printf ',%s' \"$WT_VALUE\"";
	const note = "env-wrap: " + c + ": computed cd target, its env is not loaded (no fresh cache entry). Use a literal path: cd " + c + "\n";
	// No cache entry for c: A's env is unloaded, c's is not loaded, one note, no evaluation.
	assert.deepEqual(await s.run(w, a, dynamic), { status: 0, stdout: "unset,A", stderr: note });
	assert.equal(s.count("c"), 0);
	// A literal cd fills the cache; a computed cd in a later call (new process too) applies it.
	assert.equal((await s.run(w, a, "cd " + c + " && " + VALUE)).stdout, "C");
	assert.equal(s.count("c"), 1);
	for (const fresh of [w, s.wrap()]) assert.deepEqual(await s.run(fresh, a, dynamic), { status: 0, stdout: "C,A", stderr: "" });
	assert.equal(s.count("c"), 1);
	// A stale entry (watched file changed) is not applied and is not refreshed.
	writeFileSync(join(c, "devenv.nix"), "C2");
	assert.deepEqual(await s.run(w, a, dynamic), { status: 0, stdout: "unset,A", stderr: note });
	assert.equal(s.count("c"), 1);
});

test("review P1: after a spawn-env drift, a computed return to the cwd (variable, pushd, popd) does not run direnv on it", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const other: Env = { ...s.env, PATH: "/other/bin:" + s.env.PATH };
	const cmd =
		"cd " + s.plain + ' && d="' + a + '"; cd "$d" && ' + VALUE + "; cd " + s.plain + ' && pushd "$d" >/dev/null && ' + VALUE + "; pushd " + s.plain + " >/dev/null && popd >/dev/null && " + VALUE;
	const r = await s.run(s.wrap(), a, cmd, s.env, other);
	assert.equal(r.stdout, "unsetunsetunset");
	// prepare() evaluates a once (cache miss), the drifted cwd load once more; the three computed returns never.
	assert.equal(s.count("a"), 2);
	const note = "env-wrap: " + a + ": computed cd target, its env is not loaded (no fresh cache entry). Use a literal path: cd " + a;
	assert.equal(r.stderr.split("\n").filter((l) => l === note).length, 3, r.stderr);
});

test("review P1: a literal cd that prepare() cannot resolve still loads through direnv, as on 9c83484", async (t) => {
	const s = setup(t);
	// Plain dir pa with an allowed .envrc in pa/sub; s.plain has no sub.
	const pa = join(s.root, "pa");
	const sub = join(pa, "sub");
	mkdirSync(sub, { recursive: true });
	const marker = join(s.root, "marker-sub");
	writeFileSync(join(sub, ".envrc"), "export WT_VALUE=S\necho x >> '" + marker + "'\n");
	s.direnv(["allow", sub]);
	const evals = () => (existsSync(marker) ? readFileSync(marker, "utf8").split("\n").filter(Boolean).length : 0);
	const w = s.wrap();
	// Subshell scope: cdTargets tracks s.plain past the subshell and looks for s.plain/sub.
	assert.deepEqual(await s.run(w, pa, "(cd " + s.plain + "); cd sub && " + VALUE), { status: 0, stdout: "S", stderr: "" });
	assert.equal(evals(), 1);
	// A relative literal cd after a computed cd.
	assert.deepEqual(await s.run(w, s.plain, 'd="' + pa + '"; cd "$d" && cd sub && ' + VALUE), { status: 0, stdout: "S", stderr: "" });
	assert.equal(evals(), 2);
	// A literal target created by the command itself (its copied .envrc is not allowed): direnv reports it, as on 9c83484.
	const late = await s.run(w, s.plain, "mkdir -p " + join(pa, "late") + " && cp " + join(sub, ".envrc") + " " + join(pa, "late") + " && cd " + join(pa, "late") + " && " + VALUE);
	assert.deepEqual({ ...late, stderr: stripVTControlCharacters(late.stderr) }, {
		status: 0,
		stdout: "unset",
		stderr: "direnv: error " + join(pa, "late", ".envrc") + " is blocked. Run `direnv allow` to approve its content\n",
	});
	// A literal cd in a shellCommandPrefix that prepare() never saw (index.ts passes the prefixed command to spawn).
	const p = await w.prepare(s.plain, VALUE, s.env);
	const sp = p.spawn("cd " + sub + "\n" + VALUE, s.env);
	const r = spawnSync("/bin/bash", ["-c", sp.command], { cwd: s.plain, env: sp.env as NodeJS.ProcessEnv, encoding: "utf8" });
	p.cleanup();
	assert.deepEqual({ stdout: r.stdout, stderr: r.stderr }, { stdout: "S", stderr: "" });
	assert.equal(evals(), 3);
});

test("secret env names are dropped from the inherited env and from .envrc values; keep-list and other names stay", async (t) => {
	const s = setup(t);
	assert.ok(SECRET_KEEP.includes("EXA_API_KEY"));
	// Fake names and values only. EXA_API_KEY stands for the keep list.
	const base: Env = { ...s.env, FAKE_INHERITED_API_KEY: "i", FAKE_INHERITED_SECRET: "i", FAKE_INHERITED_PASSWORD: "i", EXA_API_KEY: "fake-keep", FAKE_PLAIN: "p" };
	const rc = s.worktree("secrets", "x", { extra: "export FAKE_RC_TOKEN=r FAKE_RC_API_KEY=r FAKE_RC_PASSWORD=r FAKE_RC_LONG_TOKEN=fake-envrc-long-0123 FAKE_TOKEN_COUNT=7" });
	const names = ["FAKE_INHERITED_API_KEY", "FAKE_INHERITED_SECRET", "FAKE_INHERITED_PASSWORD", "FAKE_RC_TOKEN", "FAKE_RC_API_KEY", "FAKE_RC_PASSWORD", "EXA_API_KEY", "FAKE_PLAIN", "FAKE_TOKEN_COUNT"];
	const show = names.map((n) => "${" + n + "+" + n + "}").join(",");
	const kept = ",,,,,,EXA_API_KEY,FAKE_PLAIN,FAKE_TOKEN_COUNT";
	const w = s.wrap();
	// Start inside the worktree (per-call file), and cd into it from outside (computed cd: the fresh cache entry applies).
	const inside = await s.run(w, rc, 'printf %s "' + show + '"', base);
	assert.deepEqual(inside, { status: 0, stdout: kept, stderr: "" });
	const viaCd = await s.run(w, s.plain, 'printf %s "' + show + '"; d=' + JSON.stringify(rc) + '; cd "$d" && printf " %s" "' + show + '"', base);
	assert.deepEqual(viaCd, { status: 0, stdout: ",,,,,,EXA_API_KEY,FAKE_PLAIN, " + kept, stderr: "" });
	// Child processes inherit the filtered env.
	const child = await s.run(w, rc, "env | cut -d= -f1 | grep -c '^FAKE_.*_\\(API_KEY\\|TOKEN\\|SECRET\\|PASSWORD\\)$'", base);
	assert.equal(child.stdout.trim(), "0");
	// The secret values of a loaded .envrc are held for the tool-result scrub (secrets.ts).
	assert.equal(currentSecretValues({}).byValue.get("fake-envrc-long-0123"), "FAKE_RC_LONG_TOKEN");
});

test("a blocked .envrc outside git: the command runs without its env and says why; allow takes effect", async (t) => {
	const s = setup(t);
	const d = s.worktree("blocked", "X", { allow: false });
	const w = s.wrap();
	const note = "env-wrap: " + join(d, ".envrc") + " is not allowed (it is not in a git checkout), so this command runs without its env. Report this: the owner approves a repo's .envrc.\n";
	for (let call = 0; call < 2; call++) assert.deepEqual(await s.run(w, d, VALUE), { status: 0, stdout: "unset", stderr: note });
	s.direnv(["allow", d]);
	assert.deepEqual(await s.run(w, d, VALUE), { status: 0, stdout: "X", stderr: "" });
});

test("a linked worktree inherits the main checkout's approval of the same .envrc", async (t) => {
	const s = setup(t);
	const main = s.worktree("repo", "R");
	const git = (cwd: string, ...args: string[]) => {
		const flags = ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"];
		const r = spawnSync("git", [...flags, ...args], { cwd, env: s.env as NodeJS.ProcessEnv, encoding: "utf8" });
		assert.equal(r.status, 0, r.stderr);
	};
	git(main, "init", "-q");
	git(main, "add", "-A");
	git(main, "commit", "-qm", "init");
	const w = s.wrap();
	const same = join(s.root, "repo-same");
	git(main, "worktree", "add", "-q", "-b", "same", same);
	// The auto-allow prints no note (envwrap-ps-cut part B); the "not allowed" notes stay.
	assert.deepEqual(await s.run(w, same, VALUE), { status: 0, stdout: "R", stderr: "" });
	assert.deepEqual(await s.run(s.wrap(), same, VALUE), { status: 0, stdout: "R", stderr: "" });
	// A worktree outside the main checkout's parent, as wt new makes under WT_ROOT.
	const rooted = join(s.root, "wtroot", "repo", "rooted");
	git(main, "worktree", "add", "-q", "-b", "rooted", rooted);
	assert.deepEqual(await s.run(w, rooted, VALUE), { status: 0, stdout: "R", stderr: "" });
	// A worktree whose .envrc differs from the main checkout stays blocked.
	const changed = join(s.root, "repo-changed");
	git(main, "worktree", "add", "-q", "-b", "changed", changed);
	writeFileSync(join(changed, ".envrc"), readFileSync(join(changed, ".envrc"), "utf8") + "export EXTRA=1\n");
	const differs = await s.run(w, changed, VALUE);
	assert.equal(differs.stdout, "unset");
	assert.match(differs.stderr, /is not allowed \(it differs from .*\/repo\/\.envrc\)/);
	// The main checkout loses its approval: a new worktree stays blocked.
	s.direnv(["deny", main]);
	const later = join(s.root, "repo-later");
	git(main, "worktree", "add", "-q", "-b", "later", later);
	const denied = await s.run(w, later, VALUE);
	assert.equal(denied.stdout, "unset");
	assert.match(denied.stderr, /is not allowed \(.*\/repo\/\.envrc is not allowed either\)/);
});

test("a failing .envrc: full error once, then a cached reminder without re-running it", async (t) => {
	const s = setup(t);
	const d = s.worktree("broken", "X", { extra: "exit 3" });
	const w = s.wrap();
	const first = await s.run(w, d, VALUE);
	assert.equal(first.stdout, "unset");
	assert.match(first.stderr, /^env-wrap: .*\.envrc did not load; this command runs without its env:\n.*exit status 3/);
	const second = await s.run(w, d, VALUE);
	assert.equal(second.stdout, "unset");
	assert.match(second.stderr, /did not load \(cached result\).*direnv exec /);
	// Both notes say who may fix it, so agents need no global rule for it.
	for (const run of [first, second]) assert.match(run.stderr, /Fix devenv\.nix only inside your assigned slice; otherwise report it\./);
	assert.equal(s.count("broken"), 1);
});

test("pi started inside a direnv env: the inherited env is undone first", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const b = s.worktree("b", "B");
	const loaded = JSON.parse(s.direnv(["export", "json"], a)) as Record<string, string | null>;
	const inherited: Env = { ...s.env };
	for (const [k, v] of Object.entries(loaded)) {
		if (v === null) delete inherited[k];
		else inherited[k] = v;
	}
	const w = s.wrap();
	assert.equal((await s.run(w, s.plain, VALUE, inherited)).stdout, "unset");
	assert.equal((await s.run(w, b, VALUE, inherited)).stdout, "B");
	const same = await s.run(w, a, VALUE + '; printf " %s" "$PATH"', inherited);
	assert.equal(same.stdout, "A " + join(a, "bin") + ":" + s.env.PATH);
});

test("a cached env is not reused for another base env", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const path = 'printf %s "$PATH"';
	assert.equal((await s.run(s.wrap(), a, path)).stdout, join(a, "bin") + ":" + s.env.PATH);
	const other: Env = { ...s.env, PATH: "/other/bin:" + s.env.PATH };
	assert.equal((await s.run(s.wrap(), a, path, other)).stdout, join(a, "bin") + ":" + other.PATH);
	assert.equal(s.count("a"), 2);
	// prepare() and the spawn disagree on the base: load through direnv, say so.
	const w = s.wrap();
	const drift = await s.run(w, a, path, s.env, other);
	assert.equal(drift.stdout, join(a, "bin") + ":" + other.PATH);
	assert.match(drift.stderr, /spawn env differs from the cached base/);
});

test("the pi bin dir stays first on PATH, exactly once, after every env switch", async (t) => {
	const s = setup(t);
	// pi's bash env prepends its bin dir (piShellEnv in index.ts); a fixture stands in for it.
	const bin = join(s.root, "pibin");
	mkdirSync(bin);
	writeFileSync(join(bin, "pitool"), "#!/bin/sh\necho ok\n", { mode: 0o755 });
	const w = new EnvWrap({ stateDir: join(s.root, "state"), home: s.root, bin });
	// An .envrc that replaces PATH (keeps only direnv, which the cd hook needs).
	const direnvDir = spawnSync("/bin/sh", ["-c", "command -v direnv"], { env: s.env as NodeJS.ProcessEnv, encoding: "utf8" }).stdout.trim().replace(/\/direnv$/, "");
	const r = s.worktree("r", "R", { extra: 'export PATH="/usr/bin:/bin:' + direnvDir + '"' });
	const a = s.worktree("a", "A");
	const show = 'printf "%s|%s\\n" "$PATH" "$(pitool)"';
	const check = (out: string, n: number) => {
		const lines = out.trim().split("\n");
		assert.equal(lines.length, n, out);
		for (const line of lines) {
			const [path, tool] = line.split("|");
			const dirs = path.split(":");
			assert.equal(dirs[0], bin, line);
			assert.equal(dirs.filter((d) => d === bin).length, 1, line);
			assert.equal(tool, "ok", line);
		}
	};
	const base: Env = { ...s.env, PATH: bin + ":" + s.env.PATH };
	const cmd = show + "; cd " + a + " && " + show + "; cd " + s.plain + " && " + show + '; d="' + r + '"; cd "$d" && ' + show;
	const fromReplacing = await s.run(w, r, cmd, base);
	assert.equal(fromReplacing.stderr, "");
	check(fromReplacing.stdout, 4);
	// pi started in a direnv shell whose pre-direnv PATH lacks the bin dir:
	// undoing the inherited env must not drop it.
	const loaded = JSON.parse(s.direnv(["export", "json"], a)) as Record<string, string | null>;
	const inherited: Env = { ...s.env };
	for (const [k, v] of Object.entries(loaded)) {
		if (v === null) delete inherited[k];
		else inherited[k] = v;
	}
	inherited.PATH = bin + ":" + inherited.PATH;
	check((await s.run(w, s.plain, show, inherited)).stdout, 1);
	check((await s.run(w, a, show + "; cd " + r + " && " + show, inherited)).stdout, 2);
});

// envwrap-ps-cut part B: the hooks live in the per-call file; the command line holds one short lead line.
test("the spawn command holds one short lead line and the command; the per-call file is removed at cleanup", async (t) => {
	const s = setup(t);
	const a = s.worktree("a", "A");
	const w = s.wrap();
	const p = await w.prepare(a, VALUE, s.env);
	const sp = p.spawn(VALUE, s.env);
	const lines = sp.command.split("\n");
	assert.equal(lines.length, 2, "one lead line, then the command");
	assert.equal(lines[1], VALUE);
	assert.ok(lines[0].length < 200, "short lead: " + lines[0].length + " chars");
	assert.doesNotMatch(lines[0], /__envwrap/);
	const file = /^\. '([^']+)'/.exec(lines[0])![1];
	assert.ok(existsSync(file));
	const r = spawnSync("/bin/bash", ["-c", sp.command], { cwd: a, env: sp.env as NodeJS.ProcessEnv, encoding: "utf8" });
	assert.deepEqual({ status: r.status, stdout: r.stdout, stderr: r.stderr }, { status: 0, stdout: "A", stderr: "" });
	p.cleanup();
	assert.equal(existsSync(file), false);
});

// Review finding core.ts:525: the secret-name filter holds when the per-call file is gone at run time.
test("with the per-call file removed after preparation, the command sees no filtered secret name", async (t) => {
	const s = setup(t);
	// Fake names and values only. EXA_API_KEY stands for the keep list.
	const base: Env = { ...s.env, FAKE_INHERITED_API_KEY: "i", FAKE_INHERITED_TOKEN: "i", FAKE_INHERITED_SECRET: "i", EXA_API_KEY: "fake-keep", FAKE_PLAIN: "p" };
	const a = s.worktree("a", "A");
	const p = await s.wrap().prepare(a, "true", base);
	const sp = p.spawn("env | cut -d= -f1 | grep '^FAKE_\\|^EXA_API_KEY$' | sort | tr '\\n' ,", base);
	const file = /^\. '([^']+)'/.exec(sp.command)?.[1];
	if (file) rmSync(file);
	const r = spawnSync("/bin/bash", ["-c", sp.command], { cwd: a, env: sp.env as NodeJS.ProcessEnv, encoding: "utf8" });
	p.cleanup();
	assert.equal(r.stdout, "EXA_API_KEY,FAKE_PLAIN,");
});

// Review finding core.ts:522: no env value and no captured error text enters the command argument.
test("with an unwritable run folder, the command argument holds no cached value and the command runs without its env", async (t) => {
	const s = setup(t);
	const sentinel = "sentinel-" + Math.random().toString(36).slice(2);
	const a = s.worktree("a", "A", { extra: "export FAKE_CACHED=" + sentinel });
	const w = s.wrap();
	assert.equal((await s.run(w, a, VALUE)).stdout, "A", "the cache entry exists");
	const run = join(s.root, "state", "run");
	mkdirSync(run, { recursive: true });
	chmodSync(run, 0o500);
	try {
		const p = await w.prepare(a, VALUE, s.env);
		const sp = p.spawn(VALUE, s.env);
		assert.equal(sp.command.includes(sentinel), false, "no cached value in the command argument");
		const r = spawnSync("/bin/bash", ["-c", sp.command], { cwd: a, env: sp.env as NodeJS.ProcessEnv, encoding: "utf8" });
		p.cleanup();
		assert.equal(r.stdout, "unset", "runs without its env");
		assert.match(r.stderr, /env-wrap: .*runs without its env/);
	} finally {
		chmodSync(run, 0o700);
	}
});
