// bin/proto-serve: the command. The header of bin/proto-serve is the contract; lifecycle.ts holds the states,
// folder.ts the allow rules and refusals, server.ts the static server, host.ts its Host rule, guard.ts the share
// job's guard, sys.ts every spawned command with its time limit. Background jobs run under bin/pibg, so they
// outlive the tool call and stop when the pi session quits (env-wrap runs "pibg stop --mine"); this file signals
// only processes left in a share job's recorded process group after that job is gone (endShare, endGroup in sys.ts). Every command runs under one flock of the session's record folder (lock()), which covers each
// page name and each port: two calls at once run one after the other.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir, homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFolder, checkPlace, projectRoot } from "./folder.ts";
import { all, apply, create, live, read, sessionDir, type Rec } from "./lifecycle.ts";
import { endGroup, Fail, jobs, LIMIT, pibg, portHolder, portInServeConfig, portMapped, psField, run, running, serveStatus, startOf, waitPortGone } from "./sys.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "server.ts");
const GUARD = join(HERE, "guard.ts");

const say = (s: string) => process.stdout.write(s + "\n");
const warn = (s: string) => process.stderr.write("proto-serve: " + s + "\n");
/** The message of a caught error (every throw in these files is an Error). */
const msg = (e: Error) => e.message;
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Problems that do not stop the command but make it exit 1 (a share that may stay on the tailnet). */
const problems: string[] = [];

const session = process.env.PI_SESSION_ID ?? "";
const tmp = (process.env.TMPDIR || tmpdir()).replace(/\/+$/, "");
const home = process.env.HOME || homedir();

function logTail(job: string, n = 6): string {
	try {
		return readFileSync(join(tmp, "pi-pibg", session, job + ".log"), "utf8").trim().split("\n").slice(-n).join(" | ");
	} catch {
		return "(no log)";
	}
}
/** Stops a job of this session; throws when the job list still shows it afterwards (never taken as stopped on faith). */
function stopJob(job: string | undefined) {
	if (!job || !running(job)) return;
	const r = pibg("stop", job);
	if (running(job)) throw new Fail(`${job} still runs after pibg stop: ${(r.out + r.err).trim() || r.failure}`);
}

// --- Ports: the allow rule. A port is shared only when every listener on it is a process of one of this
// session's own pibg jobs (its process group is the job's group); the kernel tells the listener (lsof) and its
// group (ps), pibg's records tell the job. A name or number the caller gives proves nothing. The share's guard
// (guard.ts) keeps checking the same rule while the share runs.
/** The job of this session that owns every listener on the port, or throws a plain refusal. */
function ownerJob(port: number): string {
	const h = portHolder(port);
	if (h.kind === "empty") throw new Fail(`refused: no process of yours listens on port ${port}`);
	if (h.kind === "foreign") throw new Fail(`refused: port ${port} belongs to ${h.comm || "a process"} (pid ${h.pid}), which is no background job of this session; proto-serve shares only this session's own servers (start a dev server with "pibg start <name> -- <command>", then share its port)`);
	return h.job;
}

// --- Tailscale: read only, except the one foreground "tailscale serve" job this tool starts per share.
function tailscaleJson(args: string[], ms: number = LIMIT.tailscale): any {
	const r = run("tailscale", args, ms);
	if (!r.ok) throw new Fail(`tailscale ${args.join(" ")} failed: ${(r.err || r.out).trim() || r.failure}`);
	try {
		return JSON.parse(r.out || "{}");
	} catch {
		throw new Fail(`tailscale ${args.join(" ")} gave no JSON`);
	}
}
/** Polls tailscale serve status --json up to ms until the port is mapped exactly. A failed, slow or non-JSON
 * status call counts as "not yet"; at the deadline, or when the share job is gone, the answer is false. */
function waitMapped(port: number, ms: number, job: string): boolean {
	const end = Date.now() + ms;
	for (;;) {
		const cfg = serveStatus(Math.max(1000, Math.min(LIMIT.tailscale, end - Date.now())));
		if (cfg && portMapped(cfg, port)) return true;
		if (Date.now() >= end || !running(job)) return false;
		sleep(250);
	}
}

const hostsFile = (name: string) => join(dir(), name + ".hosts");
/** The replace handover file of a page (guard.ts header): the old server's group while the tool waits for it. */
const handoverFile = (name: string) => join(dir(), name + ".handover");

/** Shares a serving page on the tailnet. The record names the share job (share-started) before pibg is asked to
 * start it; from then on every error stops the job, checks the job list, and only then drops it from the record
 * (endShare). When the job cannot be stopped, the record keeps naming it and the command fails, naming
 * "pibg stop proto-<name>.share". */
function share(rec: Rec, push: boolean): Rec {
	const port = rec.port as number;
	const owner = ownerJob(port);
	if (rec.kind === "folder" && owner !== rec.serverJob) throw new Fail(`refused: port ${port} is held by ${owner}, not by this page's server ${rec.serverJob}`);
	const st = tailscaleJson(["status", "--json"]);
	if (st.BackendState !== "Running") throw new Fail(`Tailscale is not running (state ${st.BackendState ?? "unknown"}); the page stays local`);
	const dns = String(st.Self?.DNSName ?? "").replace(/\.$/, "");
	const ipv4 = ((st.Self?.TailscaleIPs ?? []) as string[]).map(String).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
	const host = dns || ipv4[0] || "";
	if (!host) throw new Fail("Tailscale gives no name or address for this Mac");
	if (portInServeConfig(tailscaleJson(["serve", "status", "--json"]), port)) throw new Fail(`port ${port} is already shared on your tailnet by something else; proto-serve leaves it alone`);
	if (rec.kind === "folder") {
		// The Host rule's tailnet names (host.ts), read now, once; the server reads this file at each request.
		const f = hostsFile(rec.name);
		writeFileSync(f + ".tmp", [dns, ...ipv4].filter(Boolean).join("\n") + "\n", { mode: 0o600 });
		renameSync(f + ".tmp", f);
	}
	const job = `proto-${rec.name}.share`;
	apply(dir(), rec.name, { type: "share-started", shareJob: job, owner });
	let out: Rec;
	try {
		// Foreground serve (no --bg): its config lives while this job runs and goes when it ends, so stopping the job
		// (or the session's end) takes back exactly this share. HTTP, not HTTPS: this tailnet has no HTTPS
		// certificates. The guard runs it and ends it when the port leaves the owner job (guard.ts).
		const hand = rec.kind === "folder" ? ["--handover", handoverFile(rec.name)] : [];
		const r = pibg("start", job, "--", process.execPath, GUARD, String(port), owner, ...hand, "--", "tailscale", "serve", `--http=${port}`, `http://127.0.0.1:${port}`);
		if (!r.ok) throw new Fail(`could not start the share: ${(r.out + r.err).trim() || r.failure}`);
		// The job's process group (its leader is the guard) and the guard's start time: where leftovers are looked for.
		const group = jobs().get(job);
		if (group !== undefined) {
			const since = startOf(group);
			if (Number.isFinite(since)) apply(dir(), rec.name, { type: "share-running", group, since });
		}
		if (!waitMapped(port, 5000, job)) throw new Fail(`the share never showed in tailscale serve status within 5 s (${logTail(job)})`);
		out = apply(dir(), rec.name, { type: "share-confirmed", tailnet: `http://${host}:${port}/` });
	} catch (e) {
		const back = endShare(rec.name, "share-lost", `not shared: ${msg(e as Error)}`);
		throw e instanceof Fail ? new Fail(`${e.message}; ${back ? "taken back" : "NOT taken back: the share may still be open"}`) : e;
	}
	if (push) notify(rec.name, out.tailnet as string);
	return out;
}

/** How long the port may take to leave tailscale serve status after the share's processes ended (the real one:
 * under 1 s, live try 1). */
const GONE_WAIT_MS = 5000;
/** Ends the share the record names: stops its job and checks from the job list that it is gone; ends every process
 * still in the job's recorded process group (endGroup, sys.ts: the real tailscale is a shell script whose binary
 * outlives a killed shell); then reads tailscale serve status. Only a read that does not show the port writes
 * share-ended or share-lost. When the status still shows the port, or no read succeeded, the record goes to
 * maybe-shared (share-stuck) with the problem and the hint, the command exits 1, and a later stop or list tries
 * again. Returns false then, and when the job cannot be stopped or the job list cannot be read (the record keeps
 * naming the job, with a problem that names the command that ends it). */
function endShare(name: string, type: "share-ended" | "share-lost", reason?: string): boolean {
	const cur = read(dir(), name);
	const job = cur?.shareJob;
	if (!cur || !job) return true;
	try {
		stopJob(job);
	} catch (e) {
		problems.push(`the share ${job} may still be on your tailnet (${msg(e as Error)}); end it with: pibg stop ${job}`);
		return false;
	}
	let left: number[] = [];
	if (cur.shareGroup !== undefined && cur.shareSince !== undefined) {
		try {
			left = endGroup(cur.shareGroup, { since: cur.shareSince });
		} catch (e) {
			left = [-1];
			problems.push(`could not end what is left of ${job} in its process group ${cur.shareGroup}: ${msg(e as Error)}`);
		}
	}
	const gone = cur.port ? waitPortGone(cur.port, GONE_WAIT_MS) : true;
	if (!gone || left.length > 0) {
		const what = !gone ? `port ${cur.port} still shows in tailscale serve status, or the status could not be read, after ${job} ended and its process group ${cur.shareGroup ?? "(not recorded)"} was ended` : `processes ${left.join(", ")} of ${job}'s process group ${cur.shareGroup} still run`;
		const hint = `the share may still be open; check "tailscale serve status --json" and "ps -A -o pid,pgid,command" (process group ${cur.shareGroup ?? "not recorded"}), then run proto-serve stop ${name} again`;
		apply(dir(), name, { type: "share-stuck", reason: `${what}; ${hint}` });
		problems.push(`${name}: ${what}; ${hint}`);
		return false;
	}
	apply(dir(), name, { type, reason });
	return true;
}

function notify(title: string, url: string) {
	const r = run("moshi-hook", ["notify", "--source", "proto-serve", "--title", title, `Open on your tailnet: ${url}`], LIMIT.push);
	if (!r.ok) warn(`push not sent: ${r.failure} ${r.err.trim()}`.trim());
}

function openBrowser(url: string) {
	const r = run("open", [url], LIMIT.open);
	if (!r.ok) warn(`could not open the browser: ${r.failure} ${r.err.trim()}`.trim());
}

let dirCache = "";
function dir(): string {
	if (!session) throw new Fail("PI_SESSION_ID is not set; run proto-serve from a pi bash tool call");
	return (dirCache ||= sessionDir(tmp, session));
}

// The session lock: a perl child takes flock(2) on the record folder and holds it until this process ends (its
// stdin closes then, also on a crash or a kill -9 of this process, which frees the lock at once). Only the perl
// child holds the folder open, so no started job does.
// Stop must always be able to run: every call a holder makes has a time limit (sys.ts LIMIT) and every wait loop a
// deadline, so a holder ends in bounded time. The longest command, a start --replace whose new server and share
// both fail and are taken back with every call running into its limit, stays under about 4 minutes; a waiting call
// gives up after LOCK_WAIT_S, which is longer. Stop itself needs no answer from Tailscale to end a share: it stops
// the share job through pibg and checks pibg's job list; the serve-status check after it is bounded at 5 s.
const LOCK_WAIT_S = 300;
const LOCK = `use Fcntl qw(:flock); open(my $f, "<", $ARGV[0]) or exit 2; my $end = time + ${LOCK_WAIT_S}; until (flock($f, LOCK_EX | LOCK_NB)) { exit 1 if time >= $end; select(undef, undef, undef, 0.05) } $| = 1; print "locked\\n"; 1 while <STDIN>; exit 0`;
function lock(folder: string): Promise<void> {
	return new Promise((res, rej) => {
		const p = spawn("perl", ["-e", LOCK, folder], { stdio: ["pipe", "pipe", "inherit"] });
		p.stdout.once("data", (b) => (String(b).startsWith("locked") ? res() : rej(new Fail("the session lock gave no answer"))));
		p.once("exit", () => rej(new Fail(`another proto-serve call of this session held the lock for ${LOCK_WAIT_S} s`)));
		p.once("error", (e) => rej(new Fail(`cannot take the session lock: ${e.message}`)));
	});
}

/** Brings a record in line with its jobs: a server job gone means died; a dev server gone, or a port held by
 * anything outside the owner job, ends the share; a share job gone means share-lost. */
function reconcile(rec: Rec): Rec {
	let r = rec;
	const sharing = (x: Rec) => x.state === "shared" || x.state === "sharing";
	const serverDue = r.state === "serving" || sharing(r) || (r.state === "maybe-shared" && r.back === "serving");
	if (r.kind === "folder" && serverDue && !running(r.serverJob)) {
		r = apply(dir(), r.name, { type: "died", reason: `the server ended: ${logTail(r.serverJob as string)}` });
	}
	if (sharing(r) && r.port) {
		const foreign = portHolder(r.port, r.owner).kind === "foreign";
		// A dev server's share is for that job only: when the job is gone or another process holds the port, it goes.
		if (r.kind === "port" && (foreign || !running(r.owner))) return stopRecLocked(r);
		if (foreign) {
			endShare(r.name, "share-lost", `port ${r.port} is held by a process outside ${r.owner}`);
			r = read(dir(), r.name) as Rec;
		}
	}
	if (r.state === "maybe-shared") {
		// Try again: leftovers of the share's group, then a status read (endShare).
		endShare(r.name, r.back === "stopping" ? "share-ended" : "share-lost", r.back === "serving" ? "the share that might have stayed open is gone" : undefined);
		r = read(dir(), r.name) as Rec;
		if (r.state === "stopping") r = stopRecLocked(r);
		return r;
	}
	if (r.shareJob && (r.state === "failed" || !running(r.shareJob))) {
		endShare(r.name, r.state === "failed" ? "share-ended" : "share-lost", r.state === "failed" ? undefined : `the share job ended: ${logTail(r.shareJob)}`);
		r = read(dir(), r.name) as Rec;
	}
	return r;
}

/** Stop: the share first (checked gone from the job list), then the server; "stopped" only after both. */
function stopRecLocked(rec: Rec): Rec {
	if (rec.state === "stopped") return rec;
	const r = apply(dir(), rec.name, { type: "stop" });
	// The server keeps running while the share may be open: tailscale serve then forwards to it, not to whatever
	// would take a freed port.
	if (!endShare(r.name, "share-ended")) throw new Fail(`${r.name} is not stopped: its share may still be open (proto-serve list); its server keeps the port`);
	if (r.kind === "folder") stopJob(r.serverJob);
	return apply(dir(), r.name, { type: "stopped" });
}
const stopRec = stopRecLocked;

function find(key: string): Rec {
	const recs = all(dir());
	const hit = recs.find((r) => r.name === key) ?? recs.find((r) => live(r.state) && String(r.port) === key);
	if (!hit) throw new Fail(`no page named ${key} in this session (proto-serve list)`);
	return hit;
}

const line = (r: Rec) => [r.name, r.state, r.local ?? "-", r.tailnet ?? "-", r.kind === "folder" ? r.folder : "(dev server)", r.reason ? "# " + r.reason : ""].join("\t").trimEnd();

function portAnswers(port: number): Promise<boolean> {
	return new Promise((res) => {
		const s = connect({ host: "127.0.0.1", port });
		const done = (v: boolean) => { s.destroy(); res(v); };
		s.once("connect", () => done(true)).once("error", () => done(false)).setTimeout(1000, () => done(false));
	});
}

type Opts = { flags: Set<string>; name?: string; port?: number; args: string[] };
function parse(argv: string[]): Opts {
	const o: Opts = { flags: new Set(), args: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--name") o.name = argv[++i];
		else if (a === "--port") o.port = Number(argv[++i]);
		else if (a.startsWith("--")) o.flags.add(a);
		else o.args.push(a);
	}
	return o;
}
const KNOWN = new Set(["--replace", "--no-share", "--no-open", "--no-push", "--all"]);

function usage(): never {
	const text = readFileSync(join(HERE, "..", "..", "proto-serve"), "utf8").split("\n").filter((l) => l.startsWith("#") && !l.startsWith("#!")).map((l) => l.replace(/^# ?/, ""));
	process.stderr.write(text.join("\n") + "\n");
	process.exit(2);
}

function start(o: Opts): number {
	if (o.args.length !== 1) usage();
	// First line, the allow rule for the place; second line, the older refusals of the folder's contents.
	let real: string;
	try {
		real = realpathSync(o.args[0]);
	} catch {
		throw new Fail(`refused: ${o.args[0]} does not exist`);
	}
	const project = projectRoot(process.env.PI_WORKSPACE || gitTop(), home);
	const place = checkPlace(real, home, project);
	if (place) throw new Fail(`refused: ${o.args[0]}: ${place}`);
	const v = checkFolder(real, home);
	if (!v.ok) throw new Fail(`refused: ${v.reason}`);
	const name = o.name ?? (basename(v.real).replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "").slice(0, 64) || "page");
	const job = `proto-${name}`;
	const noShare = o.flags.has("--no-share");
	const push = !o.flags.has("--no-push");
	let old = read(dir(), name);
	if (old && live(old.state)) old = reconcile(old);
	if (old && old.state === "maybe-shared") throw new Fail(`${name}: its share may still be open (${old.reason ?? ""}); proto-serve stop ${name} tries again`);
	const replacing = !!old && (old.state === "serving" || old.state === "shared");
	if (replacing && !o.flags.has("--replace")) throw new Fail(`${name} is ${old!.state} at ${old!.local ?? "?"}; pass --replace or stop it`);
	// --replace keeps the port and the share: only the server job is swapped.
	const keep = replacing && old!.kind === "folder" && (o.port === undefined || o.port === old!.port);
	let port = o.port ?? 0;
	if (keep) {
		port = old!.port as number;
		const r = apply(dir(), name, { type: "replace", folder: v.real, serverJob: job });
		// While the old server ends (pibg stop returns once its process group is empty), the share's guard counts its
		// group as the page's (guard.ts header); the file names this process, so a tool that dies leaves it void.
		const oldGroup = r.shareJob && running(r.shareJob) ? jobs().get(old!.serverJob as string) : undefined;
		const hand = handoverFile(name);
		if (oldGroup !== undefined) {
			writeFileSync(hand + ".tmp", JSON.stringify({ group: oldGroup, pid: process.pid, start: psField(process.pid, "lstart") }) + "\n", { mode: 0o600 });
			renameSync(hand + ".tmp", hand);
		}
		try {
			stopJob(old!.serverJob);
		} finally {
			rmSync(hand, { force: true });
		}
		if (noShare && r.shareJob) endShare(name, "share-ended");
	} else {
		if (old && live(old.state)) stopRec(old);
		create(dir(), { name, kind: "folder", folder: v.real, serverJob: job });
		rmSync(hostsFile(name), { force: true });
	}
	const ready = join(dir(), name + ".ready");
	rmSync(ready, { force: true });
	/** A half-failed start: take back the kept share and the server, then record failed. */
	const failStart = (reason: string): never => {
		endShare(name, "share-ended");
		try {
			stopJob(job);
		} catch (e) {
			problems.push(`${msg(e as Error)}; end it with: pibg stop ${job}`);
		}
		apply(dir(), name, { type: "start-failed", reason });
		throw new Fail(`${name} failed to start: ${reason}`);
	};
	const r = pibg("start", job, "--", process.execPath, SERVER, v.real, String(port), ready, hostsFile(name));
	if (!r.ok) failStart((r.out + r.err).trim() || (r.failure as string));
	const end = Date.now() + 10000;
	while (!existsSync(ready) && running(job) && Date.now() < end) sleep(100);
	if (!existsSync(ready)) failStart(running(job) ? "the server did not listen within 10 s" : logTail(job));
	const p = Number(readFileSync(ready, "utf8"));
	let rec = apply(dir(), name, { type: "ready", port: p, local: `http://127.0.0.1:${p}/` });
	if (rec.state === "shared") {
		// The kept share: still the tool's job, still mapped in Tailscale? Then one push for the new round.
		const cfg = running(rec.shareJob) ? serveStatus() : null;
		if (cfg && portMapped(cfg, p)) { if (push) notify(name, rec.tailnet as string); }
		else {
			// The kept share is gone: what is left of it is ended and the status read (endShare); only then a new one.
			endShare(name, "share-lost", "the kept share was gone");
			rec = read(dir(), name) as Rec;
		}
	}
	if (rec.state === "serving" && !noShare) {
		try {
			rec = share(rec, push);
		} catch (e) {
			if (!(e instanceof Fail)) throw e;
			rec = read(dir(), name) as Rec;
			warn(rec.state === "maybe-shared" ? `the share failed and may still be open: ${e.message}` : `not shared on the tailnet: ${e.message}`);
		}
	}
	// The browser opens on the first start only; after --replace the owner reloads the tab he has.
	if (!replacing && !o.flags.has("--no-open")) openBrowser(rec.local as string);
	say(`${rec.name}: ${rec.state}`);
	say(`local: ${rec.local}`);
	say(`tailnet: ${rec.state === "maybe-shared" ? `${rec.tailnet ?? "http://<this Mac>:" + rec.port + "/"} (may still be open)` : rec.tailnet ?? "-"}`);
	return rec.state === "maybe-shared" ? 1 : 0;
}

function gitTop(): string | undefined {
	const r = run("git", ["rev-parse", "--show-toplevel"], LIMIT.local);
	return r.ok ? r.out.trim() : undefined;
}

async function main(argv: string[]): Promise<number> {
	const [cmd, ...rest] = argv;
	const o = parse(rest);
	for (const f of o.flags) if (!KNOWN.has(f)) throw new Fail(`unknown flag ${f}`);
	if (o.name !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(o.name)) throw new Fail("--name takes letters, digits, '.', '_' or '-'");
	if (o.port !== undefined && !(Number.isInteger(o.port) && o.port >= 1024 && o.port <= 65535)) throw new Fail("--port takes a number from 1024 to 65535");
	if (!["start", "share", "unshare", "list", "stop"].includes(cmd)) usage();
	await lock(dir());
	switch (cmd) {
		case "start":
			return start(o);
		case "share": {
			if (o.args.length !== 1) usage();
			const key = o.args[0];
			let rec = all(dir()).find((r) => r.name === key || (live(r.state) && String(r.port) === key));
			if (rec && live(rec.state)) rec = reconcile(rec);
			if (rec && rec.state === "shared") { say(`${rec.name}: already shared at ${rec.tailnet}`); return 0; }
			if (rec && rec.state === "maybe-shared") throw new Fail(`${rec.name}: its last share may still be open: ${rec.reason ?? ""}`);
			if (rec && rec.state === "serving") rec = share(rec, !o.flags.has("--no-push"));
			else {
				const port = Number(key);
				if (!/^\d+$/.test(key) || port < 1 || port > 65535) throw new Fail(`no live page named ${key}; give a page name or a local port`);
				ownerJob(port);
				if (!(await portAnswers(port))) throw new Fail(`nothing answers on 127.0.0.1:${port}`);
				const name = `port-${port}`;
				create(dir(), { name, kind: "port", port });
				rec = apply(dir(), name, { type: "ready", port, local: `http://127.0.0.1:${port}/` });
				try {
					rec = share(rec, !o.flags.has("--no-push"));
				} catch (e) {
					try {
						stopRec(read(dir(), name) as Rec);
					} catch (e2) {
						problems.push(msg(e2 as Error));
					}
					throw e;
				}
			}
			say(`${rec.name}: ${rec.state}`);
			say(`tailnet: ${rec.tailnet}`);
			break;
		}
		case "unshare": {
			if (o.args.length !== 1) usage();
			const rec = reconcile(find(o.args[0]));
			if (rec.kind === "port") { stopRec(rec); say(`${rec.name}: share taken back`); break; }
			if (rec.state === "maybe-shared") throw new Fail(`${rec.name}: the share may still be open: ${rec.reason ?? ""}`);
			if (rec.state !== "shared" && rec.state !== "sharing") { say(`${rec.name}: not shared`); break; }
			if (!endShare(rec.name, "share-ended")) throw new Fail(`${rec.name}: the share was not taken back`);
			say(`${rec.name}: share taken back, still at ${rec.local}`);
			break;
		}
		case "list": {
			const recs = all(dir()).map((r) => {
				if (!live(r.state)) return r;
				try {
					return reconcile(r);
				} catch (e) {
					if (!(e instanceof Fail)) throw e;
					problems.push(msg(e));
					return read(dir(), r.name) ?? r;
				}
			});
			if (recs.length === 0) say("no pages in this session");
			for (const r of recs) say(line(r));
			if (recs.some((r) => r.state === "maybe-shared")) return 1;
			break;
		}
		case "stop": {
			const targets = o.flags.has("--all") ? all(dir()).filter((r) => live(r.state)) : o.args.length === 1 ? [find(o.args[0])] : usage();
			for (const r of targets) {
				try {
					say(`${stopRec(r).name}: stopped`);
				} catch (e) {
					problems.push(msg(e as Error));
				}
			}
			if (targets.length === 0) say("nothing to stop");
			break;
		}
	}
	return 0;
}

main(process.argv.slice(2)).then(
	(c) => {
		for (const p of problems) warn(p);
		process.exit(problems.length > 0 ? 1 : c);
	},
	(e) => {
		for (const p of problems) warn(p);
		warn(e instanceof Error ? e.message : String(e));
		process.exit(1);
	},
);
