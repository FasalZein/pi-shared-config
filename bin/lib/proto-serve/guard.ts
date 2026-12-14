// The share guard of bin/proto-serve: node guard.ts <port> <owner job> [--handover <file>] -- <command...>
// It IS the share job (pibg starts it as proto-<name>.share, so it is the leader of the job's process group), and
// runs the share command (the foreground "tailscale serve --http=<port> http://127.0.0.1:<port>") as its child, in
// the same process group.
// Every GUARD_INTERVAL_MS it checks that every listener on the port is a process of the owner job, the pibg job of
// this session the share was made for (by name: --replace restarts the page's server under the same name and keeps
// its share). When a listener is outside that job's process group, or the check itself fails, it ends the share
// and exits, so tailscale serve never forwards to a process the share was not made for for longer than one
// interval plus one check. No listener at all is allowed (nothing is reached; the server may be restarting).
// --handover <file>: during a --replace the tool writes there the old server's process group, its own pid and its
// own start time, for as long as it waits for the old server to end (pibg stop returns only once that group is
// empty); while that file names a live tool process, a listener in that group counts as the owner's (the old server
// of this same page, still closing its socket). A process group id is never handed out again while any member
// lives, so that group holds only the old server's processes until it is empty, and the tool removes the file right
// after; a tool that died leaves a file the guard ignores.
// Ending the share: the real tailscale on the owner's Mac is a shell script that runs the app's binary as a child
// without exec (live try 1), so ending the child ends only the shell. The guard ends EVERY other process of its own
// process group (endGroup in sys.ts: SIGTERM, GROUP_TERM_WAIT_MS, SIGKILL, the group read again before each
// signal), then reads tailscale serve status until the port is gone (STATUS_WAIT_MS). When the port still shows or
// no read succeeded, it says so in its log and exits 7 (EXIT_STILL_SHOWN).
// Neither outlives the other: the guard ends when its child ends and ends the group when it ends; a sentinel child
// (perl, in the group) ends the rest of the group within a second when the guard is gone without ending it (kill -9
// of the guard), by the same rule, and logs what tailscale serve status shows then.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { endGroup, portHolder, psField, waitPortGone } from "./sys.ts";

/** One second: short enough that a foreign listener is reached for at most about 1 s plus one check (lsof, ps,
 * pibg list: a few hundred ms here); long enough that the checks (each a few process spawns) cost little. */
export const GUARD_INTERVAL_MS = 1000;
/** After the group is ended: how long the port may take to leave tailscale serve status (the real one: under 1 s). */
export const STATUS_WAIT_MS = 2000;
/** The exit code when the port still shows in tailscale serve status (or no read succeeded) after the group ended. */
export const EXIT_STILL_SHOWN = 7;

const argv = process.argv.slice(2);
const [portArg, owner] = argv;
let rest = argv.slice(2);
let handover = "";
let handoverGiven = false;
if (rest[0] === "--handover") {
	handoverGiven = true;
	handover = rest[1] ?? "";
	rest = rest.slice(2);
}
const [dash, ...cmd] = rest;
const port = Number(portArg);
if (!Number.isInteger(port) || port < 1 || port > 65535 || !owner || dash !== "--" || cmd.length === 0 || (handoverGiven && !handover)) {
	process.stderr.write("usage: guard.ts <port> <owner job> [--handover <file>] -- <command...>\n");
	process.exit(2);
}
const say = (s: string) => process.stderr.write(`proto-serve guard: ${s}\n`);

/** The old server's process group while a replace of this page runs (see the header), else undefined. */
function handoverGroup(): number | undefined {
	if (!handover) return undefined;
	try {
		const h = JSON.parse(readFileSync(handover, "utf8")) as { group: number; pid: number; start: string };
		if (!Number.isInteger(h.group) || h.group < 2 || !Number.isInteger(h.pid)) return undefined;
		return psField(h.pid, "lstart") === h.start ? h.group : undefined;
	} catch {
		return undefined;
	}
}

/** null when the share may go on, else why it must end. */
function check(): string | null {
	try {
		const h = portHolder(port, owner, handoverGroup());
		return h.kind === "foreign" ? `port ${port} is held by ${h.comm || "a process"} (pid ${h.pid}), outside the job ${owner} the share was made for` : null;
	} catch (e) {
		return `the owner check failed (${e instanceof Error ? e.message : String(e)})`;
	}
}

const first = check();
if (first) {
	say(`share not started: ${first}`);
	process.exit(4);
}

const myGroup = Number(psField(process.pid, "pgid"));
const child = spawn(cmd[0], cmd.slice(1), { stdio: ["ignore", "inherit", "inherit"] });
// The sentinel: waits while its parent is this guard; then ends every other process of the group (not itself, not
// its own ps or tailscale reads: their parent is the sentinel), each only while ps still shows it in the group,
// SIGTERM, 2 s, SIGKILL; then reads tailscale serve status (each read cut at 3 s) up to 2 s and logs the outcome.
const SENTINEL = String.raw`
my ($g, $pg, $port) = @ARGV;
$pg =~ /^\d+$/ && $pg > 1 or exit 2;
select(undef, undef, undef, 0.25) while getppid() == $g;
sub members { my @m; for (qx{ps -A -o pid=,ppid=,pgid=,stat=}) { my ($p, $pp, $gg, $st) = split ' '; next unless defined $st; push @m, $p if $gg == $pg && $p != $$ && $pp != $$ && $st !~ /^Z/ } return @m }
sub sig { my $s = shift; for my $p (members()) { my $now = qx{ps -o pgid= -p $p}; $now =~ s/\s//g; kill($s, $p) if $now eq $pg } }
sig('TERM');
for (1 .. 20) { last unless members(); select(undef, undef, undef, 0.1) }
sig('KILL') if members();
sub status { my $pid = open(my $fh, '-|', 'tailscale', 'serve', 'status', '--json') or return undef; my ($out, $eof, $end) = ('', 0, time + 3); my $rin = ''; vec($rin, fileno($fh), 1) = 1;
  while (!$eof && time < $end) { my $r = $rin; if (select($r, undef, undef, 0.2)) { my $n = sysread($fh, my $b, 65536); if ($n) { $out .= $b } else { $eof = 1 } } }
  kill('KILL', $pid) unless $eof; waitpid($pid, 0); my $st = $?; close($fh); return ($eof && $st == 0) ? $out : undef }
my $gone = 0;
for (1 .. 8) { my $s = status(); if (defined $s && $s !~ /"(?:[^"]*:)?$port"\s*:/) { $gone = 1; last } select(undef, undef, undef, 0.25) }
print STDERR $gone ? "proto-serve sentinel: the guard was gone; ended its share's process group $pg; port $port is gone from tailscale serve status\n"
  : "proto-serve sentinel: the guard was gone; ended its share's process group $pg; port $port STILL shows in tailscale serve status, or it could not be read\n";
exit($gone ? 0 : 7);
`;
const sentinel = spawn("perl", ["-e", SENTINEL, String(process.pid), String(myGroup), String(port)], { stdio: ["ignore", "ignore", "inherit"] });

let ending = false;
function end(why: string, code: number) {
	if (ending) return;
	ending = true;
	say(why);
	// Every process of this group but the guard: the sentinel, the share command and whatever it started.
	const left = endGroup(myGroup, { exclude: [process.pid] });
	if (left.length > 0) say(`processes ${left.join(", ")} of the share's group still run after SIGKILL`);
	if (!waitPortGone(port, STATUS_WAIT_MS)) {
		say(`port ${port} STILL shows in tailscale serve status, or the status could not be read, after the share's processes ended`);
		process.exit(EXIT_STILL_SHOWN);
	}
	say(`port ${port} is gone from tailscale serve status`);
	process.exit(code);
}

child.once("exit", (c, sig) => end(`the share command ended (${sig ?? c})`, 0));
child.once("error", (e) => end(`the share command did not start: ${e.message}`, 3));
sentinel.once("exit", () => end("the sentinel ended; ending the share", 5));
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(s, () => end(`${s}: ending the share`, 0));

const loop = () => {
	if (ending) return;
	const why = check();
	if (why) end(`ended the share: ${why}`, 6);
	else setTimeout(loop, GUARD_INTERVAL_MS);
};
setTimeout(loop, GUARD_INTERVAL_MS);
