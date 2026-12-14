// conform-check.ts: the check side of the recorder. Runs the recording test, then everystate conform on each
// trace with a time bound, and prints one plain line per trace. Exit 0 only when there is at least one trace
// and every trace conforms; a trace with zero steps, or whose steps carry no variable in "state", is not a pass.
//
//   node conform-check.ts --spec SPEC.tla [--config SPEC.cfg] --conform-timeout SECONDS [--hidden N] [--stutter]
//        (--traces DIR | --record-timeout SECONDS [--keep DIR] -- RECORDING COMMAND...)
//
// The two limits have no default: measure one run of the recording command and one conform run, and pass
// bounds taken from those measurements (the check refuses to run without them).
// With a recording command, the check makes a fresh folder of its own (mkdtemp under $TMPDIR), runs the
// command with CONFORM_TRACE_DIR set to it (the one way the folder reaches the command), checks the traces
// in it and removes it at the end; a failing command fails the check. The command runs in a process group
// of its own: at the record limit, at its exit and when the check gets SIGTERM, SIGINT or SIGHUP, the whole
// group is ended before the folder goes. --keep DIR copies the traces into DIR
// (which must not exist yet, or be empty) before the folder goes. Without a command, --traces DIR names
// traces recorded earlier; the check only reads them. EVERYSTATE names the binary (default:
// everystate on PATH). Runs under node (type stripping) and bun.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

export interface Options {
	spec: string;
	config: string | null;
	traces: string;
	keep: string | null;
	timeoutSeconds: number;
	recordTimeoutSeconds: number;
	hidden: number;
	stutter: boolean;
	command: string[];
}

export interface Verdict {
	pass: boolean;
	line: string;
}

export function parseArgs(argv: readonly string[]): Options {
	const opts: Options = { spec: "", config: null, traces: "", keep: null, timeoutSeconds: 0, recordTimeoutSeconds: 0, hidden: 0, stutter: false, command: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const value = () => {
			const v = argv[++i];
			if (v === undefined) throw new Error(`${a} needs a value`);
			return v;
		};
		const count = () => {
			const v = value();
			if (!/^\d+$/.test(v)) throw new Error(`${a} needs a whole number, got ${v}`);
			return Number(v);
		};
		if (a === "--") {
			opts.command = argv.slice(i + 1);
			break;
		} else if (a === "--spec") opts.spec = value();
		else if (a === "--config") opts.config = value();
		else if (a === "--traces") opts.traces = value();
		else if (a === "--keep") opts.keep = value();
		else if (a === "--conform-timeout") opts.timeoutSeconds = count();
		else if (a === "--record-timeout") opts.recordTimeoutSeconds = count();
		else if (a === "--hidden") opts.hidden = count();
		else if (a === "--stutter") opts.stutter = true;
		else throw new Error(`unknown argument ${a}`);
	}
	if (!opts.spec) throw new Error("--spec SPEC.tla is required");
	const measure = "measure one run and pass a bound taken from it";
	if (opts.timeoutSeconds < 1) throw new Error(`--conform-timeout SECONDS (at least 1) is required: time one everystate conform run on a trace, ${measure}`);
	if (opts.command.length > 0 && opts.recordTimeoutSeconds < 1) throw new Error(`--record-timeout SECONDS (at least 1) is required with a recording command: time one run of it, ${measure}`);
	if (opts.command.length === 0 && opts.recordTimeoutSeconds > 0) throw new Error("--record-timeout needs a recording command");
	if (opts.command.length > 0 && opts.traces) throw new Error("--traces is for traces recorded earlier; with a recording command the check records into a fresh folder of its own (use --keep DIR to keep the traces)");
	if (opts.command.length === 0 && !opts.traces) throw new Error("give a recording command after --, or --traces DIR with traces recorded earlier");
	if (opts.command.length === 0 && opts.keep) throw new Error("--keep needs a recording command");
	return opts;
}

/** A trace the check read itself; a trace it cannot read is { unreadable: why } and gets no verdict. */
type Reading = Census | { readonly unreadable: string };
interface Census {
	steps: number;
	withState: number;
	/** Steps with no "action" (they match any action). */
	noAction: number;
	/** Steps whose state names fewer variables than the first line's state. */
	fewerVars: number;
	firstVars: string[];
}

/** A trace line as the recorder writes it (conform itself judges the values). */
type TraceValue = string | number | boolean | readonly TraceValue[] | TraceState;
interface TraceState {
	readonly [variable: string]: TraceValue;
}
interface TraceLine {
	readonly action?: string;
	readonly state?: TraceState;
}
/** What one trace line says about itself: whether it names an action, and its state's variables (null: no state). */
interface LineFacts {
	readonly hasAction: boolean;
	readonly vars: string[] | null;
}
const isPlainObject = (v: TraceLine | TraceState | null | undefined) => v !== null && v !== undefined && Object.prototype.toString.call(v) === "[object Object]";
/** The facts of one line, or null when the line is not one JSON object. */
function lineFacts(text: string): LineFacts | null {
	let obs: TraceLine | null;
	try {
		obs = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isPlainObject(obs) || obs === null) return null;
	return { hasAction: "action" in obs, vars: obs.state !== undefined && isPlainObject(obs.state) ? Object.keys(obs.state) : null };
}

/** Reads a trace as the recorder writes it: JSON Lines, one JSON object per line (blank lines skipped).
 *  Anything else (a JSON array, a byte-order mark, a torn line) is unreadable: the check gives a verdict only
 *  on a trace it has read itself. Counts the steps and the steps whose "state" holds at least one variable.
 *  Line 1 is the initial state unless it names an action, in which case it is a step; an empty state counts
 *  as no state. */
export function census(text: string): Reading {
	if (text.startsWith("\uFEFF")) return { unreadable: "starts with a byte-order mark" };
	const lines = text.split("\n").map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => l.trim() !== "");
	let steps = 0;
	let withState = 0;
	let noAction = 0;
	let fewerVars = 0;
	let firstVars: string[] = [];
	for (const [i, { l, n }] of lines.entries()) {
		const facts = lineFacts(l);
		if (facts === null) return { unreadable: `line ${n} is not one JSON object` };
		const { hasAction, vars } = facts;
		if (i === 0) {
			firstVars = (vars ?? []).sort();
			if (!hasAction) continue;
		} else if (!hasAction) noAction++;
		steps++;
		if (vars !== null && vars.length > 0) withState++;
		if (i > 0 && vars !== null && firstVars.some((v) => !vars.includes(v))) fewerVars++;
	}
	return { steps, withState, noAction, fewerVars, firstVars };
}

/** The verdict line for one everystate conform result. */
export function verdictFor(name: string, steps: number, exitCode: number | null, output: string, timedOut: boolean, timeoutSeconds: number): Verdict {
	const first = (re: RegExp) => output.split("\n").find((l) => re.test(l))?.trim() ?? output.trim().split("\n")[0] ?? "";
	if (timedOut) return { pass: false, line: `no verdict: ${name}: everystate gave no answer within ${timeoutSeconds} s` };
	switch (exitCode) {
		case 0:
			return { pass: true, line: `conforms: ${name} (${steps} steps)` };
		case 20: {
			const m = /line (\d+)/.exec(output);
			const failing = output.split("\n").find((l) => /^\s*line \d+: \{/.test(l))?.trim();
			return { pass: false, line: `does not conform: ${name}: line ${m ? m[1] : "?"} is the first that fails${failing ? ": " + failing.replace(/^line \d+: /, "") : ""}` };
		}
		case 21:
			return { pass: false, line: `malformed: ${name}: ${first(/Error/)}` };
		case 22:
			return { pass: false, line: `no verdict: ${name}: too many candidate states (exit 22; raise -limit or record more state)` };
		case 12:
			return { pass: false, line: `invariant violated: ${name}: the recorded run breaks an invariant of the config (exit 12)` };
		default:
			return { pass: false, line: `error: ${name}: everystate exit ${exitCode}: ${first(/Error/)}` };
	}
}

/** Checks one trace file: refuses empty and stateless traces, then asks conform. */
export function checkTrace(file: string, opts: Options): Verdict & { warnings: string[] } {
	const name = basename(file);
	const c = census(readFileSync(file, "utf8"));
	if ("unreadable" in c) {
		return { pass: false, line: `malformed: ${name}: ${c.unreadable} (the check reads JSON Lines only: one object per line, no JSON array, no byte-order mark); not a pass`, warnings: [] };
	}
	const warnings: string[] = [];
	if (c.noAction > 0) warnings.push(`warning: ${name}: ${c.noAction} of ${c.steps} steps carry no action (they match any action)`);
	if (c.fewerVars > 0) {
		warnings.push(`warning: ${name}: ${c.fewerVars} of ${c.steps} steps name fewer variables than the first line (${c.firstVars.join(", ")}); left-out variables are unconstrained`);
	}
	return { ...checkConform(file, name, c, opts), warnings };
}

function checkConform(file: string, name: string, c: Census, opts: Options): Verdict {
	if (c.steps === 0) return { pass: false, line: `empty: ${name}: zero steps (only the initial state, or nothing); not a pass` };
	if (c.withState === 0) return { pass: false, line: `no state: ${name}: no step after the initial state carries a variable in "state", so conform could match anything; not a pass` };
	const args = ["conform", "-trace", file];
	if (opts.config) args.push("-config", opts.config);
	if (opts.hidden > 0) args.push("-hidden", String(opts.hidden));
	if (opts.stutter) args.push("-stutter");
	args.push(opts.spec);
	const r = spawnSync(process.env.EVERYSTATE || "everystate", args, { encoding: "utf8", timeout: opts.timeoutSeconds * 1000, killSignal: "SIGKILL" });
	if (r.error && "code" in r.error && r.error.code === "ENOENT") return { pass: false, line: `blocked: everystate is not on PATH (set EVERYSTATE); no verdict for ${name}` };
	const timedOut = r.error !== undefined && "code" in r.error && r.error.code === "ETIMEDOUT";
	if (!timedOut && r.status === null) return { pass: false, line: `error: ${name}: everystate did not finish: ${r.error?.message ?? "killed by " + r.signal}` };
	return verdictFor(name, c.steps, r.status, (r.stdout ?? "") + (r.stderr ?? ""), timedOut, opts.timeoutSeconds);
}

const errCode = (e: unknown) => (e !== null && typeof e === "object" && "code" in e ? String((e as { code?: unknown }).code) : undefined);
/** Whether any process of group pgid still runs. */
function groupAlive(pgid: number): boolean {
	try {
		process.kill(-pgid, 0);
		return true;
	} catch (e) {
		return errCode(e) === "EPERM";
	}
}
/** Sends SIGKILL to the whole group, then waits (at most boundMs) until none of it runs; true when it is gone.
 *  The wait yields to the event loop, so node can reap the group's leader (a zombie still counts as running). */
async function endGroup(pgid: number, boundMs: number): Promise<boolean> {
	try {
		process.kill(-pgid, "SIGKILL");
	} catch {
		// ESRCH: the group is already gone
	}
	const deadline = Date.now() + boundMs;
	while (groupAlive(pgid)) {
		if (Date.now() >= deadline) return false;
		await new Promise((done) => setTimeout(done, 2));
	}
	return true;
}
/** Removes the check's own folder; a failure is a warning line, never a thrown error. */
function removeFolder(dir: string, say: (l: string) => void): void {
	try {
		rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
	} catch (e) {
		say(`warning: could not remove ${dir}: ${e instanceof Error ? e.message : String(e)}`);
	}
}

interface Recording {
	code: number | null;
	signal: string | null;
	error: Error | undefined;
	timedOut: boolean;
	stdout: string;
	stderr: string;
}
/** Runs the recording command in a process group of its own; ends the whole group at the limit and at its exit. */
async function record(opts: Options, env: Readonly<Record<string, string | undefined>>, say: (l: string) => void, started: (pgid: number) => void): Promise<Recording> {
	const limitMs = opts.recordTimeoutSeconds * 1000;
	const child = spawn(opts.command[0], opts.command.slice(1), { stdio: ["ignore", "pipe", "pipe"], env, detached: true });
	const r: Recording = { code: null, signal: null, error: undefined, timedOut: false, stdout: "", stderr: "" };
	child.stdout.setEncoding("utf8").on("data", (s: string) => (r.stdout += s));
	child.stderr.setEncoding("utf8").on("data", (s: string) => (r.stderr += s));
	const closed = new Promise<void>((done) => child.once("close", () => done()));
	if (child.pid !== undefined) started(child.pid);
	const pgid = child.pid;
	const timer = setTimeout(() => {
		r.timedOut = true;
		if (pgid !== undefined) void endGroup(pgid, limitMs);
	}, limitMs);
	await new Promise<void>((done) => {
		child.once("error", (e) => {
			r.error = e;
			done();
		});
		child.once("exit", (code, signal) => {
			r.code = code;
			r.signal = signal;
			done();
		});
	});
	clearTimeout(timer);
	if (pgid !== undefined && !r.timedOut && groupAlive(pgid)) {
		say("warning: processes the recording command started were still running at its exit; the check ended them (every process that records must close its trace and exit first)");
	}
	if (pgid !== undefined && !(await endGroup(pgid, limitMs))) say(`warning: the recording command's process group ${pgid} still runs after SIGKILL`);
	// The pipes close once no process holds them; one that left the group (setsid) may hold them: wait at most the record limit.
	await Promise.race([closed, new Promise((done) => setTimeout(done, limitMs).unref())]);
	child.stdout.destroy();
	child.stderr.destroy();
	return r;
}

/** The whole check: returns the lines it printed and whether it passed. */
export async function run(opts: Options): Promise<Verdict> {
	const out: string[] = [];
	const say = (l: string) => {
		out.push(l);
		console.log(l);
	};
	if (opts.command.length === 0) return checkFolder(resolve(opts.traces), opts, say, out);
	const keep = opts.keep === null ? null : resolve(opts.keep);
	if (keep !== null && existsSync(keep) && readdirSync(keep).length > 0) {
		say(`conform-check: --keep ${keep} already holds files; give an empty or new folder; no verdict`);
		return { pass: false, line: out.join("\n") };
	}
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "conform-traces-")));
	let pgid: number | null = null;
	const signals = { SIGTERM: 15, SIGINT: 2, SIGHUP: 1 } as const;
	// A stop under way: run() awaits it, so killing the group (which ends the recording) never lets run() return first.
	let stopping: Promise<void> | null = null;
	const onSignal = async (sig: keyof typeof signals) => {
		const ended = pgid === null || (await endGroup(pgid, opts.recordTimeoutSeconds * 1000));
		say(`conform-check: stopped by ${sig}${pgid === null ? "" : ended ? "; the recording command's process group was ended" : "; the recording command's process group still runs"}; no verdict`);
		removeFolder(dir, say);
		process.exit(128 + signals[sig]);
	};
	const handlers = Object.keys(signals).map((s) => {
		const sig = s as keyof typeof signals;
		const h = () => {
			stopping ??= onSignal(sig);
		};
		process.on(sig, h);
		return [sig, h] as const;
	});
	try {
		say(`conform-check: recording: ${opts.command.join(" ")}`);
		// NODE_TEST_CONTEXT goes: inside a node test run, a nested `node --test` would only report to its parent.
		const env = { ...process.env, CONFORM_TRACE_DIR: dir };
		delete env.NODE_TEST_CONTEXT;
		const r = await record(opts, env, say, (p) => (pgid = p));
		if (stopping !== null) await stopping; // exits the process
		if (r.code !== 0) {
			process.stdout.write(r.stdout);
			process.stderr.write(r.stderr);
			if (r.timedOut) say(`conform-check: the recording command did not finish within ${opts.recordTimeoutSeconds} s (killed); no verdict`);
			else if (r.code === null) say(`conform-check: the recording command did not run to an exit (${r.error?.message ?? "killed by " + r.signal}); no verdict`);
			else say(`conform-check: the recording command failed (exit ${r.code}); no verdict`);
			return { pass: false, line: out.join("\n") };
		}
		if (keep !== null) {
			mkdirSync(keep, { recursive: true });
			for (const f of readdirSync(dir)) if (f.endsWith(".jsonl") || f.endsWith(".jsonl.partial")) cpSync(join(dir, f), join(keep, f));
		}
		return checkFolder(dir, opts, say, out);
	} finally {
		removeFolder(dir, say);
		for (const [sig, h] of handlers) process.off(sig, h);
	}
}

function checkFolder(dir: string, opts: Options, say: (l: string) => void, out: string[]): Verdict {
	const entries = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)) : [];
	const partial = entries.filter((e) => e.name.endsWith(".jsonl.partial")).map((e) => e.name);
	const traces = entries.filter((e) => e.isFile() && e.name.endsWith(".jsonl")).map((e) => e.name);
	for (const e of entries) {
		if (!partial.includes(e.name) && !traces.includes(e.name)) say(`warning: ${e.name}: not read by the check (${e.isDirectory() ? "a folder" : "not a closed .jsonl trace file"}); a trace there is not judged`);
	}
	let pass = partial.length === 0 && traces.length > 0;
	for (const f of partial) say(`not closed: ${f}: the recorder never closed this trace; not a pass`);
	if (traces.length === 0) say(`conform-check: no traces in ${dir}; not a pass`);
	let good = 0;
	for (const f of traces) {
		const v = checkTrace(join(dir, f), opts);
		for (const w of v.warnings) say(w);
		say(v.line);
		if (v.pass) good++;
		else pass = false;
	}
	say(`conform-check: ${good} of ${traces.length} traces conform to ${basename(opts.spec)}: ${pass ? "PASS" : "FAIL"}`);
	return { pass, line: out.join("\n") };
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) {
	const fail = (e: unknown) => {
		console.error(`conform-check: ${e instanceof Error ? e.message : String(e)}`);
		process.exit(2);
	};
	try {
		run(parseArgs(process.argv.slice(2))).then((v) => process.exit(v.pass ? 0 : 1), fail);
	} catch (e) {
		fail(e);
	}
}
