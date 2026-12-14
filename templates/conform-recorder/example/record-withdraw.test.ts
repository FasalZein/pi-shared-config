// Records real runs of example/withdraw.ts as traces for everystate conform (run by ../conform-check.ts,
// which sets CONFORM_TRACE_DIR). It drives the real withdraw() with three concurrent callers against a
// test-side database. Each database call does its effect and records its observation in one synchronous
// block, after a wait, so the trace order is the order the effects happened, and the recorded state is
// read from the database (the balance), never from the program. The test does not judge the outcome:
// conform does.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Trace } from "../recorder.ts";
import { type Accounts, withdraw } from "./withdraw.ts";

// The model's constants (Withdraw.cfg): the recorded run must start where the model does.
const CALLERS = ["c1", "c2", "c3"];
const START = 100;
const AMOUNT = 40;
const DIR = process.env.CONFORM_TRACE_DIR;

interface Database {
	balance: number;
}
type Pause = (op: "read" | "write") => Promise<void>;

function accountsFor(db: Database, caller: string, trace: Trace, pause: Pause): Accounts {
	return {
		async read() {
			await pause("read");
			const balance = db.balance;
			trace.step("Read", [caller], { balance: db.balance });
			return balance;
		},
		async compareAndSet(expected, next) {
			await pause("write");
			if (db.balance !== expected) {
				trace.step("Retry", [caller], { balance: db.balance });
				return false;
			}
			db.balance = next;
			trace.step("Write", [caller], { balance: db.balance });
			return true;
		},
		async write(next) {
			await pause("write");
			db.balance = next;
			trace.step("Write", [caller], { balance: db.balance });
		},
	};
}

/** A small seeded generator, so a failing run can be repeated by its seed. */
function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function record(name: string, pause: Pause) {
	if (!DIR) throw new Error("CONFORM_TRACE_DIR is not set: run this through conform-check.ts");
	mkdirSync(DIR, { recursive: true });
	const db: Database = { balance: START };
	const trace = Trace.start(join(DIR, name + ".jsonl"), { balance: db.balance });
	try {
		await Promise.all(CALLERS.map((c) => withdraw(accountsFor(db, c, trace, pause), AMOUNT)));
	} finally {
		trace.close();
	}
}

test("overlap: every caller reads before any writes", () => record("overlap", (op) => sleep(op === "read" ? 0 : 5)));

test("random waits, 12 seeded runs", async () => {
	for (let seed = 1; seed <= 12; seed++) {
		const r = rng(seed);
		await record(`random-${seed}`, () => sleep(Math.floor(r() * 3)));
	}
});
