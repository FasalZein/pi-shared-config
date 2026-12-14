/**
 * The lifecycle of one background-runs job (spec docs/specs/background-runs.md, docs/state-machines.md §22).
 * One type for its states, one place for its steps: every write to a job goes through this machine. It does
 * no I/O; its steps emit effects that the engine (engine.ts) runs: send a signal, arm the kill timer, send a message.
 */
import { assign, createActor, emit, setup, type SnapshotFrom } from "xstate";

export type StopBy = "agent" | "owner" | "quit" | "abort" | "timeout";
export type JobEvent =
	| { type: "HANDOFF"; at: number }
	| { type: "OUTPUT"; at: number }
	| { type: "QUIET"; at: number }
	| { type: "STOP"; by: StopBy; at: number }
	| { type: "KILL_DUE"; at: number }
	| { type: "EXIT"; code: number | null; signal: string | null; at: number; lingering?: boolean }
	| { type: "REPORTED"; at: number; by?: ReportBy };

/**
 * Who gave the model an ended job's result: its end message, a jobs wait that returned it, or a jobs status call
 * after the end (the status shows the exit and the last lines, as pi-async-bash counts it). Exactly one per job.
 */
export type ReportBy = "message" | "wait" | "status";

export type Effect =
	| { type: "signal"; signal: "SIGTERM" | "SIGKILL" }
	| { type: "armKill" }
	| { type: "message"; kind: "ended" }
	| { type: "message"; kind: "quiet" };

export interface JobContext {
	id: string;
	command: string;
	cwd: string;
	logPath: string;
	pid: number;
	startedAt: number;
	handedOffAt: number | null;
	lastOutputAt: number;
	quietWarnings: number;
	stoppedBy: StopBy | null;
	exitCode: number | null;
	exitSignal: string | null;
	endedAt: number | null;
	/** At EXIT (the shell, the group's leader, ended), members of its process group still ran. */
	lingering: boolean;
	/** Who reported the end (ended.reported); null before. */
	reportedBy: ReportBy | null;
}
export type JobInput = Pick<JobContext, "id" | "command" | "cwd" | "logPath" | "pid" | "startedAt">;

export const jobMachine = setup({
	types: { context: {} as JobContext, events: {} as JobEvent, input: {} as JobInput, emitted: {} as Effect },
	guards: { hard: ({ event }) => event.type === "STOP" && (event.by === "abort" || event.by === "timeout") },
	actions: {
		recordExit: assign(({ event }) => (event.type === "EXIT" ? { exitCode: event.code, exitSignal: event.signal, endedAt: event.at, lingering: event.lingering === true } : {})),
		recordOutput: assign(({ event }) => ({ lastOutputAt: event.at })),
		recordStop: assign(({ event }) => (event.type === "STOP" ? { stoppedBy: event.by } : {})),
		term: emit({ type: "signal", signal: "SIGTERM" } as const),
		kill: emit({ type: "signal", signal: "SIGKILL" } as const),
		armKill: emit({ type: "armKill" } as const),
		tellEnded: emit({ type: "message", kind: "ended" } as const),
		tellQuiet: emit({ type: "message", kind: "quiet" } as const),
		countQuiet: assign(({ context }) => ({ quietWarnings: context.quietWarnings + 1 })),
	},
}).createMachine({
	id: "background-job",
	context: ({ input }) => ({ ...input, handedOffAt: null, lastOutputAt: input.startedAt, quietWarnings: 0, stoppedBy: null, exitCode: null, exitSignal: null, endedAt: null, lingering: false, reportedBy: null }),
	initial: "foreground",
	states: {
		// The tool call waits. Its abort or timeout stops the job, as a plain bash call (recon Q1).
		foreground: {
			on: {
				HANDOFF: { target: "background", actions: assign(({ event }) => ({ handedOffAt: event.at })) },
				OUTPUT: { actions: "recordOutput" },
				// Abort and timeout kill at once, as pi's own bash does (SIGKILL to the group, recon Q1).
				STOP: [
					{ guard: "hard", target: "stoppingForeground", actions: ["recordStop", "kill"] },
					{ target: "stoppingForeground", actions: ["recordStop", "term", "armKill"] },
				],
				EXIT: { target: "done", actions: "recordExit" },
			},
		},
		// Stopped while the call still waited: the call reports the stop, no message.
		stoppingForeground: {
			on: { KILL_DUE: { actions: "kill" }, EXIT: { target: "done", actions: "recordExit" } },
		},
		done: { type: "final" },
		background: {
			initial: "active",
			on: {
				// Escape (abort) never reaches a background job: only agent, owner, quit and timeout stop it.
				STOP: [
					{ guard: ({ event }) => event.type === "STOP" && event.by === "timeout", target: "stopping", actions: ["recordStop", "kill"] },
					{ guard: ({ event }) => event.type === "STOP" && event.by !== "abort", target: "stopping", actions: ["recordStop", "term", "armKill"] },
				],
				EXIT: { target: "ended", actions: "recordExit" },
			},
			states: {
				active: {
					on: {
						OUTPUT: { actions: "recordOutput" },
						QUIET: { target: "quiet", actions: ["countQuiet", "tellQuiet"] },
					},
				},
				// One warning per quiet spell: only new output leaves this state.
				quiet: { on: { OUTPUT: { target: "active", actions: "recordOutput" } } },
			},
		},
		stopping: {
			on: { KILL_DUE: { actions: "kill" }, OUTPUT: { actions: "recordOutput" }, EXIT: { target: "ended", actions: "recordExit" } },
		},
		ended: {
			initial: "pending",
			states: {
				// The first REPORTED wins (an end message taken by pi, a wait, a status); a later one finds no transition.
				pending: { entry: "tellEnded", on: { REPORTED: { target: "reported", actions: assign(({ event }) => (event.type === "REPORTED" ? { reportedBy: event.by ?? "message" } : {})) } } },
				reported: { type: "final" },
			},
		},
	},
});

export type JobSnapshot = SnapshotFrom<typeof jobMachine>;
export type Phase = "foreground" | "stopping" | "background" | "quiet" | "ended" | "done";

/** The phase a snapshot shows to the line, the panel and the jobs tool. */
export function phaseOf(s: JobSnapshot): Phase {
	if (s.matches("foreground")) return "foreground";
	if (s.matches("stoppingForeground") || s.matches("stopping")) return "stopping";
	if (s.matches({ background: "quiet" })) return "quiet";
	if (s.matches("background")) return "background";
	if (s.matches("ended")) return "ended";
	return "done";
}

/** A job actor whose emitted effects go to `onEffect`. */
export function startJob(input: JobInput, onEffect: (e: Effect, ctx: JobContext) => void) {
	const actor = createActor(jobMachine, { input });
	actor.on("*", (e) => onEffect(e as Effect, actor.getSnapshot().context));
	actor.start();
	return actor;
}
export type JobActor = ReturnType<typeof startJob>;
