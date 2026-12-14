// The lifecycle of one served page of bin/proto-serve: its states, its steps and its record, in this one file.
// Every write of a record goes through create() or apply(); the CLI never writes a record itself.
// XState 5 is not installed in this repository on main (it comes with another branch), so the lifecycle stays one
// typed transition table (next) for now; move it to an XState 5 machine when that branch lands.
// The share is part of the table: "share-started" is written BEFORE the share job is asked for (pibg start), so a
// record names every share job from that moment; "share-confirmed" when tailscale serve status shows the exact
// mapping; "share-lost" (the job ended by itself, its guard ended it, or it was never confirmed) and "share-ended"
// (stop or unshare ended it) are written only AFTER the job list shows the job gone, the processes left in the
// share job's process group are ended, and a READ of tailscale serve status does not show the port. When the
// status still shows the port, or cannot be read, "share-stuck" moves the page to "maybe-shared" instead: the
// share may still be open, the record keeps naming the share job and its group, and a later stop or list tries
// again. No other step drops a share job, and "stopped" cannot happen while the record still names one.
// The property a later check (TLA+, everystate) should prove, over any interleaving of two proto-serve calls (they
// hold the session lock of cli.ts), the share's guard (guard.ts) and a job that dies at any point: a share job
// proto-<name>.share, or any process of its process group, runs only while the record <name> names it (shareJob);
// a record leaves the sharing states (shared, sharing, maybe-shared) only after a status read without the port; a
// record says stopped only when neither its server job nor its share job runs; and while a share job runs, a listener on its port outside the owner job's
// process group is ended within one guard interval (GUARD_INTERVAL_MS of guard.ts) plus one check.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";

/** sharing: a share job was asked for and is not confirmed yet (or could not be taken back).
 * maybe-shared: the share job is gone but tailscale serve status still showed the port, or could not be read: the
 * share may be open. back: the state the page returns to once a read shows the port gone. */
export const STATES = ["starting", "serving", "sharing", "shared", "maybe-shared", "stopping", "stopped", "failed"] as const;
export type State = (typeof STATES)[number];
export type Back = "starting" | "serving" | "stopping" | "failed";

export type Event =
	| { type: "ready"; port: number; local: string }
	/** --replace: a new round on the same name; the port and the share (tailnet, shareJob) are kept. */
	| { type: "replace"; folder: string; serverJob: string }
	| { type: "start-failed"; reason: string }
	/** Written before pibg start of the share job; owner: the job whose listeners the share may reach. */
	| { type: "share-started"; shareJob: string; owner: string }
	/** The share job runs: its process group (the guard's pid) and the guard's start time (ms). */
	| { type: "share-running"; group: number; since: number }
	/** The share job is gone (job list), its group's leftovers were ended, and tailscale serve status still shows
	 * the port or could not be read. */
	| { type: "share-stuck"; reason: string }
	/** tailscale serve status shows exactly this port mapped to http://127.0.0.1:<port>. */
	| { type: "share-confirmed"; tailnet: string }
	/** The share job is gone (job list), its group's leftovers ended, a status read does not show the port; nobody
	 * asked for it: it ended, its guard ended it, or it was not confirmed. */
	| { type: "share-lost"; reason?: string }
	/** The share job is gone (job list) after stop or unshare ended it, and a status read does not show the port. */
	| { type: "share-ended"; reason?: string }
	| { type: "died"; reason: string }
	| { type: "stop" }
	| { type: "stopped" };

export type Rec = {
	version: 1;
	name: string;
	/** folder: this tool's own server; port: a dev server the agent named, only shared by this tool. */
	kind: "folder" | "port";
	folder?: string;
	port?: number;
	local?: string;
	tailnet?: string;
	serverJob?: string;
	shareJob?: string;
	/** The pibg job of this session whose process group must hold every listener on the shared port. */
	owner?: string;
	/** The share job's process group and its leader's start time (ms): where its leftovers are looked for. */
	shareGroup?: number;
	shareSince?: number;
	/** maybe-shared only: the state to go back to. */
	back?: Back;
	state: State;
	reason?: string;
	updated: string;
};

export type Step = { ok: true; rec: Rec } | { ok: false; why: string };

/** The transition table. Pure: the record after the event, or why the event cannot happen in that state. */
export function next(rec: Rec, ev: Event): Step {
	const to = (state: State, patch: Partial<Rec> = {}): Step => ({ ok: true, rec: { ...rec, ...patch, state } });
	const no = (): Step => ({ ok: false, why: `${rec.name}: ${ev.type} cannot happen while ${rec.state}` });
	const shareGone = ev.type === "share-lost" || ev.type === "share-ended";
	const drop = { tailnet: undefined, shareJob: undefined, owner: undefined, shareGroup: undefined, shareSince: undefined, back: undefined };
	const stuck = (back: Back): Step => (ev.type === "share-stuck" && rec.shareJob ? to("maybe-shared", { back, reason: ev.reason }) : no());
	switch (rec.state) {
		case "starting":
			// shareJob here is a share kept by --replace (it was confirmed before, so it carries its tailnet).
			if (ev.type === "ready") return to(rec.shareJob ? "shared" : "serving", { port: ev.port, local: ev.local, reason: undefined });
			if (ev.type === "start-failed" || ev.type === "died") return to("failed", { reason: ev.reason });
			if (shareGone) return to("starting", drop);
			if (ev.type === "share-stuck") return stuck("starting");
			if (ev.type === "stop") return to("stopping");
			return no();
		case "serving":
			if (ev.type === "share-started") return to("sharing", { shareJob: ev.shareJob, owner: ev.owner, tailnet: undefined });
			if (ev.type === "replace") return to("starting", { folder: ev.folder, serverJob: ev.serverJob, reason: undefined });
			if (ev.type === "died") return to("failed", { reason: ev.reason });
			if (ev.type === "stop") return to("stopping");
			return no();
		case "sharing":
			if (ev.type === "share-running") return to("sharing", { shareGroup: ev.group, shareSince: ev.since });
			if (ev.type === "share-confirmed") return to("shared", { tailnet: ev.tailnet, reason: undefined });
			if (shareGone) return to("serving", { ...drop, reason: ev.reason });
			if (ev.type === "share-stuck") return stuck("serving");
			if (ev.type === "died") return to("failed", { reason: ev.reason });
			if (ev.type === "stop") return to("stopping");
			return no();
		case "shared":
			if (shareGone) return to("serving", { ...drop, reason: ev.reason });
			if (ev.type === "share-stuck") return stuck("serving");
			if (ev.type === "replace") return to("starting", { folder: ev.folder, serverJob: ev.serverJob, reason: undefined });
			if (ev.type === "died") return to("failed", { reason: ev.reason });
			if (ev.type === "stop") return to("stopping");
			return no();
		case "stopping":
			// stopped only once the share job is gone: share-ended (or share-lost) comes first.
			if (ev.type === "stopped") return rec.shareJob ? no() : to("stopped");
			if (shareGone) return to("stopping", drop);
			if (ev.type === "share-stuck") return stuck("stopping");
			if (ev.type === "died" || ev.type === "stop") return to("stopping");
			return no();
		case "maybe-shared": {
			// Leaves only through a read that shows the port gone (share-lost, share-ended), to where it was going.
			const back = rec.back ?? "serving";
			if (shareGone) return to(back, { ...drop, reason: ev.reason });
			if (ev.type === "share-stuck") return to("maybe-shared", { reason: ev.reason });
			if (ev.type === "stop") return to("maybe-shared", { back: "stopping" });
			if (ev.type === "died") return to("maybe-shared", { back: back === "stopping" ? "stopping" : "failed", reason: ev.reason });
			if (ev.type === "start-failed" && back === "starting") return to("maybe-shared", { back: "failed", reason: ev.reason });
			if (ev.type === "ready" && back === "starting") return to("maybe-shared", { back: "serving", port: ev.port, local: ev.local });
			return no();
		}
		case "failed":
			// A failed page may still hold a share job (its server died under it): stop or reconcile takes it back.
			if (ev.type === "stop") return to("stopping");
			if (shareGone) return to("failed", drop);
			if (ev.type === "share-stuck") return stuck("failed");
			return no();
		case "stopped":
			return no();
	}
}

/** Live states: a page in one of them may hold a server job or a share job. */
export const live = (s: State) => s !== "stopped";

// --- Records: ${TMPDIR}/pi-proto-serve/<PI_SESSION_ID>/<name>.json, mode 700 folders, written whole and renamed.

export function sessionDir(tmp: string, session: string): string {
	if (!/^[A-Za-z0-9._-]+$/.test(session) || session.startsWith(".")) throw new Error(`PI_SESSION_ID is not a plain id: ${session}`);
	const root = join(tmp, "pi-proto-serve");
	const dir = join(root, session);
	for (const d of [root, dir]) {
		mkdirSync(d, { recursive: true, mode: 0o700 });
		const st = lstatSync(d);
		if (st.isSymbolicLink() || !st.isDirectory() || st.uid !== process.getuid!()) throw new Error(`${d} is a symlink, not a folder, or not yours`);
	}
	return dir;
}

const file = (dir: string, name: string) => join(dir, name + ".json");

function write(dir: string, rec: Rec): Rec {
	const out = { ...rec, updated: new Date().toISOString() };
	const tmp = file(dir, rec.name) + ".tmp-" + process.pid;
	writeFileSync(tmp, JSON.stringify(out, null, 1) + "\n", { mode: 0o600 });
	renameSync(tmp, file(dir, rec.name));
	return out;
}

export function read(dir: string, name: string): Rec | null {
	try {
		const r = JSON.parse(readFileSync(file(dir, name), "utf8")) as Rec;
		return r && r.version === 1 && (STATES as readonly string[]).includes(r.state) ? r : null;
	} catch {
		return null;
	}
}

export function all(dir: string): Rec[] {
	return readdirSync(dir)
		.filter((f) => f.endsWith(".json"))
		.map((f) => read(dir, f.slice(0, -5)))
		.filter((r): r is Rec => r !== null)
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** A new record in state starting; replaces a stopped or failed one of the same name, never a live one. */
export function create(dir: string, init: Omit<Rec, "version" | "state" | "updated">): Rec {
	const old = read(dir, init.name);
	if (old && old.state !== "stopped" && old.state !== "failed") throw new Error(`${init.name} is ${old.state}; stop it first or pass --replace`);
	if (old && old.state === "failed" && old.shareJob) throw new Error(`${init.name} failed with its share still open; run proto-serve stop ${init.name}`);
	return write(dir, { version: 1, ...init, state: "starting", updated: "" });
}

/** The one place a step is taken: reads the record, applies the event, writes it. Throws when it cannot happen. */
export function apply(dir: string, name: string, ev: Event): Rec {
	const rec = read(dir, name);
	if (!rec) throw new Error(`no page named ${name}`);
	const s = next(rec, ev);
	if (!s.ok) throw new Error(s.why);
	return write(dir, s.rec);
}
