import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashToolDefinition, getAgentDir } from "@earendil-works/pi-coding-agent";
import { type Env, EnvWrap } from "./core.ts";
import { CALL_VAR, cleanupDead, ensureJobsDir, JOBS_VAR, jobsDir, onQuit, pruneJobs, RECORD_LINE } from "./jobs.ts";

// Replaces the built-in bash tool with the same definition plus a spawn hook:
// each call runs in the direnv/devenv env of its worktree (see core.ts). The
// command text in the transcript stays unchanged.
//
// Session jobs (jobs.ts): every bash call's process group is recorded under
// its session, and the groups that still run stop when the session quits.
// Contract (quote this):
//   Each agent bash call gets PI_SESSION_JOBS, the absolute path of its
//   session's job folder. pi records every bash call's process group there.
//   A program that detaches into a process group of its own (spawn with
//   detached: true, set -m) registers it: it writes the file
//   "$PI_SESSION_JOBS/<pgid>" with two lines, the pgid and the output of
//   `LC_ALL=C TZ=UTC0 ps -o lstart= -p <pgid>` (the group leader's start
//   time). Write a temporary file whose name is not all digits, then rename it.
//   When the session quits, pi sends SIGTERM to every recorded group whose
//   leader still runs with that start time, and SIGKILL after 5 s if the
//   leader still holds it. Any other group is skipped (pid reuse, or the
//   leader exited). Without PI_SESSION_JOBS, do not register.

/** pi's bash spawn env before PI_* keys (mirrors getShellEnv in dist/utils/shell.js). */
function piShellEnv(bin: string): Env {
	const path = process.env.PATH ?? "";
	return { ...process.env, PATH: path.split(":").includes(bin) ? path : [bin, path].filter(Boolean).join(":") };
}

export default function envWrap(pi: ExtensionAPI) {
	const bin = join(getAgentDir(), "bin");
	const wrap = new EnvWrap({ stateDir: join(getAgentDir(), "state", "env-wrap"), bin });
	const builtin = createBashToolDefinition(process.cwd());
	pi.registerTool({
		...builtin,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const cwd = ctx?.cwd || process.cwd();
			// prepare() checks the cache against this env; spawn() re-checks against the real one.
			const call = await wrap.prepare(cwd, params.command, piShellEnv(bin), { signal, timeoutSeconds: params.timeout });
			const jobs = jobsDir(ctx?.sessionManager?.getSessionId() ?? process.env.PI_SESSION_ID);
			const record = jobs !== undefined && ensureJobsDir(jobs) ? jobs : undefined;
			const token = randomBytes(8).toString("hex");
			const settings = pi.getSettings();
			const bash = createBashToolDefinition(cwd, {
				commandPrefix: settings.shellCommandPrefix ?? undefined,
				shellPath: settings.shellPath ?? undefined,
				spawnHook: (spawnContext) => {
					const s = call.spawn(spawnContext.command, spawnContext.env);
					if (!record) return { ...spawnContext, ...s };
					return { ...spawnContext, command: RECORD_LINE + "\n" + s.command, env: { ...s.env, [JOBS_VAR]: record, [CALL_VAR]: token } };
				},
			});
			try {
				return await bash.execute(toolCallId, params, signal, onUpdate, ctx);
			} finally {
				// Best effort: a cleanup or prune error never replaces the command's result, and the prune still runs.
				try {
					call.cleanup();
				} catch {
					// the per-call file stays; it holds no secret names (filtered) but can hold cached env values (mode 600)
				}
				try {
					if (record) pruneJobs(record, token);
				} catch {
					// the records stay; the next call or the quit handles them
				}
			}
		},
	});

	// Crash cleanup of folders whose owner pi process is gone, at startup only (owner rules: reload, new,
	// resume and fork stop nothing). Deferred and not awaited: its ps spawn and a stop's grace must not
	// delay the session start.
	pi.on("session_start", (event) => {
		if (event.reason === "startup") setImmediate(() => cleanupDead(join(bin, "pibg")).catch(() => {}));
	});

	// "quit" only: reload, new, resume and fork keep the jobs, and so does the reasonless coordinator stop.
	// The quit covers every session this pi process ran (the folders it owns).
	pi.on("session_shutdown", async (event, ctx) => {
		if (event.reason === "quit") await onQuit(ctx.sessionManager.getSessionId(), join(bin, "pibg"));
	});
}
