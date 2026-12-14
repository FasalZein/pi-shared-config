import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashToolDefinition, createLocalBashOperations, getAgentDir } from "@earendil-works/pi-coding-agent";
import { type HandedOff, isHandedOff, liveEngine, muteEngine, noLaterTurn, setBashDescriber } from "../background-runs/shared.ts";
import { scrubJob } from "../base64-scrub.ts";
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

// Background runs (docs/specs/background-runs.md): where the background-runs extension turned hand-over on (an
// interactive session that can get a later message), commands run through its engine, a process group of its own
// owned by the pi process; a command still running at 30 s, or one called with background: true, returns a job id
// and runs on. Everywhere else (pi -p, json, rpc, an auto-exit helper, a session without the extension, or
// without xstate installed) env-wrap keeps pi's own bash operations and the engine is not in the path.

/** The call's result for a command that moved to the background; its text passes base64-scrub's redaction. */
export async function handedOffResult(e: HandedOff, requested: boolean, timeout: number | undefined) {
	const j = e.job;
	const by = e.by ?? (requested ? "request" : "timer");
	const why = by === "owner" ? "Moved to the background by the owner" : by === "request" ? "Started in the background" : "Still running after 30 s: moved to the background";
	const seconds = (Date.now() - j.startedAt) / 1000;
	const deadline = timeout === undefined ? "" : ` It is still stopped at your timeout of ${timeout} s, in ${Math.max(0, Math.round(timeout - seconds))} s.`;
	const raw = `${e.tail ? e.tail + "\n\n" : ""}${why} as job ${j.id}. It has not finished. Log: ${j.logPath}\nA message arrives when it ends, and a warning if it writes nothing for 10 minutes.${deadline} Only if your next step needs its result, wait for it with the jobs tool (action "wait", id "${j.id}"; in a script: await tools.jobs({ action: "wait", id: "${j.id}" })); otherwise go on and let the message arrive. Stop it with the jobs tool (action "stop", id "${j.id}").`;
	const text = await scrubJob(raw);
	// `output` carries the notice too: a codemode script sees only this object, and a script that prints `output`
	// must not show a cut output with no word that the command is still running (seen in a session, 2026-12-14).
	const structuredContent = { output: text.text, truncated: false, status: "running", job_id: j.id, log_path: j.logPath, wall_time_seconds: Math.round(seconds * 10) / 10 };
	return { content: [{ type: "text" as const, text: text.text }], details: undefined, structuredContent };
}

/**
 * The time limit of a bash call that sets no `timeout`, in seconds, where hand-over is off.
 * Owner decision 2026-12-14 (asked in a form): "120 seconds" (not chosen: 300, 600, no default).
 * Docs: docs/owner-decisions.md. A call that sets `timeout` keeps its own value, larger or smaller.
 * Where hand-over is on (owner decision of the same day: background runs land) a call without `timeout` has no
 * limit: it moves to the background at 30 s and the quiet warning covers a hung one (docs/specs/background-runs.md).
 */
export const DEFAULT_TIMEOUT_SECONDS = 120;

/** The error text when the default limit, not the call's own `timeout`, ended a command. shellNote is pi's ". The shell exited ..." sentence, when pi gave one. */
export function defaultCutMessage(seconds: number, shellNote = ""): string {
	return "The command had no time limit, and the default limit of " + seconds + " seconds ended it" + (shellNote || ".") + " Set `timeout` to the seconds it needs.";
}

type BashDefinition = ReturnType<typeof createBashToolDefinition>;

/** A copy of a TypeBox schema with one key changed and every own key kept (`~kind` and `~optional` are non-enumerable; a spread drops them). */
function copyWith<T extends object, K extends keyof T>(schema: T, key: K, value: T[K]): T {
	const copy: T = Object.defineProperties(Object.create(Object.getPrototypeOf(schema)), Object.getOwnPropertyDescriptors(schema));
	copy[key] = value;
	return copy;
}

/** copyWith for the `description` key, which TypeBox's schema types leave out. */
function withDescription<T extends object>(schema: T, description: string): T {
	const descriptors = { ...Object.getOwnPropertyDescriptors(schema), description: { value: description, enumerable: true, writable: true, configurable: true } };
	return Object.defineProperties(Object.create(Object.getPrototypeOf(schema)), descriptors);
}

/** An optional boolean in TypeBox's shape (`~kind` and `~optional` non-enumerable, as Type.Optional(Type.Boolean()) makes them). */
function optionalBoolean(description: string) {
	return Object.defineProperties({ type: "boolean", description }, { "~kind": { value: "Boolean" }, "~optional": { value: true } });
}

/** What the bash tool and its parameters say, in a session with hand-over on or off. */
export const BASH_TEXTS = {
	on: {
		tail: " Optionally provide a timeout in seconds; without one the command has no time limit. A command still running after 30 seconds moves to the background and returns a job id; its end comes as a message, and a warning if it writes nothing for 10 minutes. A timeout you set still holds after the move; with a timeout of 30 seconds or less the command never moves and ends at the timeout. The jobs tool lists and stops background jobs; its action wait gives a job's result, but use it only when your next step needs that result (in a script: check the result's status, then await tools.jobs({ action: \"wait\", id: job_id })); otherwise go on and let the message arrive.",
		timeout: "Timeout in seconds (optional; no limit when not set; it still holds after the command moves to the background)",
		background: "Run in the background at once: return a job id and log path; a message arrives when it ends.",
	},
	off: {
		tail: (s: number) => " Optionally provide a timeout in seconds; without one, the command ends after the default of " + s + " seconds. Commands run in the foreground in this session.",
		timeout: (s: number) => "Timeout in seconds (optional; default " + s + " seconds when not set)",
		background: "Not available in this session: the command runs in the foreground and the result says so.",
	},
} as const;

/**
 * The built-in definition with the texts of this session (hand-over on or off), the `background` parameter and
 * the job fields of a hand-over result; every other part of pi's schema unchanged.
 */
export function describeBash(builtin: BashDefinition, seconds: number, handover: boolean): BashDefinition {
	const params = builtin.parameters;
	const t = handover
		? { tail: BASH_TEXTS.on.tail, timeout: BASH_TEXTS.on.timeout, background: BASH_TEXTS.on.background }
		: { tail: BASH_TEXTS.off.tail(seconds), timeout: BASH_TEXTS.off.timeout(seconds), background: BASH_TEXTS.off.background };
	const timeout = withDescription(params.properties.timeout, t.timeout);
	const properties = copyWith(copyWith(params.properties, "timeout", timeout), "background" as never, optionalBoolean(t.background) as never);
	const description = builtin.description.replace(/ ?Optionally provide a timeout in seconds\.$/, t.tail);
	const out = builtin.outputSchema as { properties: Record<string, unknown>; required?: string[] };
	const outputSchema = {
		...out,
		properties: {
			...out.properties,
			status: { type: "string", description: '"running" when the command moved to the background: it has not finished, output holds only what it wrote so far and the notice, and a message arrives when it ends. Do not run it again.' },
			job_id: { type: "string", description: "Background job id, when it moved to the background" },
			log_path: { type: "string", description: "The background job's full output" },
		},
		required: (out.required ?? []).filter((k) => k !== "exit_code"),
	} as typeof builtin.outputSchema;
	return { ...builtin, description, parameters: copyWith(params, "properties", properties), outputSchema };
}

export default function envWrap(pi: ExtensionAPI) {
	createEnvWrap({ defaultTimeoutSeconds: DEFAULT_TIMEOUT_SECONDS })(pi);
}

/** The extension with its default limit as a seam (tests pass a small one; the default export ships 120). */
export function createEnvWrap(opts: { defaultTimeoutSeconds: number }) {
	return (pi: ExtensionAPI) => register(pi, opts.defaultTimeoutSeconds);
}

function register(pi: ExtensionAPI, defaultSeconds: number) {
	const bin = join(getAgentDir(), "bin");
	// agent-path holds tools for agents only (the grep swap); the owner's PATH has bin but not agent-path.
	const wrap = new EnvWrap({ stateDir: join(getAgentDir(), "state", "env-wrap"), bin, agentPath: join(getAgentDir(), "agent-path") });
	const builtin = createBashToolDefinition(process.cwd());
	const tool = (handover: boolean): Parameters<ExtensionAPI["registerTool"]>[0] => ({
		...describeBash(builtin, defaultSeconds, handover),
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			// The engine where the background-runs extension turned hand-over on in this session; undefined elsewhere.
			const engine = liveEngine();
			const requested = (params as { background?: boolean }).background === true;
			let handed: string | undefined;
			const cwd = ctx?.cwd || process.cwd();
			// No own `timeout`: where hand-over is off, the default limit applies to the command only (the env load
			// keeps the call's own limit, none without one: a cold devenv load can take minutes). Where hand-over is
			// on, no limit: the command moves to the background at 30 s (docs/owner-decisions.md, 2026-12-14).
			const own = params.timeout !== undefined;
			const timeout = own || engine ? params.timeout : defaultSeconds;
			// prepare() checks the cache against this env; spawn() re-checks against the real one.
			const call = await wrap.prepare(cwd, params.command, piShellEnv(bin), { signal, timeoutSeconds: params.timeout });
			const jobs = jobsDir(ctx?.sessionManager?.getSessionId() ?? process.env.PI_SESSION_ID);
			const record = jobs !== undefined && ensureJobsDir(jobs) ? jobs : undefined;
			const token = randomBytes(8).toString("hex");
			const settings = pi.getSettings();
			// pi's own local backend; the wrapper only notes that its timer (not an abort or an error) ended the call.
			const local = createLocalBashOperations({ shellPath: settings.shellPath ?? undefined });
			let timedOut = false;
			const bash = createBashToolDefinition(cwd, {
				operations: engine
					? { exec: (command, execCwd, o) => engine.exec(command, execCwd, { ...o, handoff: true, background: requested, label: params.command, shell: settings.shellPath ?? undefined }) }
					: {
							exec: async (command, execCwd, options) => {
								try {
									return await local.exec(command, execCwd, options);
								} catch (err) {
									if (err instanceof Error && err.message.startsWith("timeout:")) timedOut = true;
									throw err;
								}
							},
						},
				commandPrefix: settings.shellCommandPrefix ?? undefined,
				shellPath: settings.shellPath ?? undefined,
				spawnHook: (spawnContext) => {
					const s = call.spawn(spawnContext.command, spawnContext.env);
					if (!record) return { ...spawnContext, ...s };
					return { ...spawnContext, command: RECORD_LINE + "\n" + s.command, env: { ...s.env, [JOBS_VAR]: record, [CALL_VAR]: token } };
				},
			});
			try {
				const result = await bash.execute(toolCallId, { ...params, timeout }, signal, onUpdate, ctx);
				if (!requested || engine) return result;
				// The request ran in the foreground; the note gives the true reason (closure review P2).
				const why = noLaterTurn((ctx as { mode?: string } | undefined)?.mode)
					? "no later turn to report to"
					: "background runs are off: the background-runs extension or its engine is not loaded";
				const note = `background: not available in this session (${why}); the command ran in the foreground.`;
				return { ...result, content: [...result.content, { type: "text" as const, text: note }] };
			} catch (err) {
				if (isHandedOff(err)) {
					handed = err.job.id;
					return await handedOffResult(err, requested, params.timeout);
				}
				// pi ends its timeout error with "Command timed out after <s> seconds[. The shell exited ...]".
				// Only a default cut gets the new text; an own timeout keeps pi's message unchanged.
				if (own || engine || !timedOut || !(err instanceof Error)) throw err;
				const head = "Command timed out after " + timeout + " seconds";
				const at = err.message.lastIndexOf(head);
				if (at < 0) throw err;
				const rest = err.message.slice(at + head.length);
				throw new Error(err.message.slice(0, at) + defaultCutMessage(defaultSeconds, rest));
			} finally {
				// Best effort: a cleanup or prune error never replaces the command's result, and the prune still runs.
				// A job that moved on may not have read its per-call file or written its record yet (background: true
				// returns at once): the file and the prune wait for the job's end, the end of the call as today.
				const cleanup = () => {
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
				};
				if (handed && engine) void engine.whenExited(handed).then(cleanup);
				else cleanup();
			}
		},
	});
	// Registered with the texts of a session without hand-over; the background-runs extension calls the describer
	// once it turned hand-over on (its session_start), so the tool says what is true in this session.
	pi.registerTool(tool(false));
	setBashDescriber((handover) => pi.registerTool(tool(handover)));

	// Crash cleanup of folders whose owner pi process is gone, at startup only (owner rules: reload, new,
	// resume and fork stop nothing). Deferred and not awaited: its ps spawn and a stop's grace must not
	// delay the session start.
	pi.on("session_start", (event) => {
		if (event.reason === "startup") setImmediate(() => cleanupDead(join(bin, "pibg")).catch(() => {}));
	});

	// "quit" only: reload, new, resume and fork keep the jobs, and so does the reasonless coordinator stop.
	// The quit covers every session this pi process ran (the folders it owns).
	pi.on("session_shutdown", async (event, ctx) => {
		if (event.reason !== "quit") return;
		// Quit has one owner of messages: the engine's sink goes quiet before session jobs signal any group.
		muteEngine();
		await onQuit(ctx.sessionManager.getSessionId(), join(bin, "pibg"));
	});
}
