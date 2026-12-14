# conform-recorder: check recorded runs of TypeScript code against a TLA+ model

`everystate conform -trace TRACE SPEC` says whether a recorded run of the real code is a behaviour of the
spec. This folder gives the TypeScript side: `recorder.ts` writes the trace from a test, `conform-check.ts`
runs the test and conform and turns the verdicts into lines, `example/` shows both on a real race.
Read `everystate conform -help` once: it states how JSON is matched to TLA+ values.

## When to use it

When a test can drive the real code one model step at a time and read the model's variables from outside
the product code after each step: a database read, a snapshot of a store, a fake device's log. Typical
place: the boundary where the code calls its database or driver. Wrap that boundary in the test, and after
each call do the effect and record the observation in one synchronous block (see
`example/record-withdraw.test.ts`). Then the trace order is the order the effects happened, even with many
overlapping async callers.

Not a fit: steps you cannot see from outside (pure in-memory transitions with no observable effect), or state
you can only read through the code under test.

## Wire it into a verify skill

1. Copy `recorder.ts` and `conform-check.ts` into the skill's verification folder (no dependency; bun or
   node 22.18+ runs them).
2. Write a recording test that imports `./recorder.ts`, starts one trace per run in
   `process.env.CONFORM_TRACE_DIR` and closes it:
   ```ts
   const trace = Trace.start(join(dir, "run-1.jsonl"), { balance: 100 }); // first line: the initial state
   trace.step("Write", ["c1"], { balance: 60 });  // action, params, variables read after the step
   trace.step("Tick", []);                        // state not read: written without "state", left open
   trace.close();                                 // only now does run-1.jsonl exist (was run-1.jsonl.partial)
   ```
   A second process appends with `Trace.join(path)`; the trace is complete only when every joiner has closed
   before the starter does. Plain `step()` from two processes gives whole lines and each process's own order,
   but not the order of the effects across processes (a line's place is when it was written). With more than
   one process, every process records through `trace.stepLocked(maxWaitMs, () => { effect; return { action,
   params, state } })`: it holds `PATH.lock` around the effect, the read and the append (synchronous code
   only), so lines are in effect order; the lock is linked into place already holding its pid, so a
   dead process's lock is taken over; a lock file without a pid did not come from stepLocked and is never
   taken over (after `maxWaitMs` the error says so: remove it). The wait ends with an error after `maxWaitMs`. The recording test must not fail on wrong behaviour; conform judges it.
3. In the skill's check:
   ```sh
   node conform-check.ts --spec Model.tla --config Model.cfg --conform-timeout 30 \
     --record-timeout 60 -- node --test record-model.test.ts
   ```
   Both limits are required and have no default: measure one recording run and one conform run, and pass
   bounds taken from those measurements (the numbers above are only an example).
   It makes a fresh folder of its own for this run, runs the test with `CONFORM_TRACE_DIR` set to it (the
   only way the test learns the folder), and removes the folder at the end, so two checks at once never see
   each other's traces. The command runs in a process group of its own; at the record limit, at its exit and
   on SIGTERM, SIGINT or SIGHUP to the check, the whole group is ended before the folder goes (only SIGKILL to
   the check can leave one `conform-traces-*` folder). Every process that records must close its trace and
   exit before the command exits. An entry in the folder the check does not read (a subfolder, another name)
   gets a `warning` line. `--keep DIR` (new or empty) keeps a copy; `--traces DIR` without a command checks
   traces recorded earlier. It prints one line per trace:
   `conforms`, `does not conform: … line N is the first that fails: …`, `malformed`, `no verdict` (exit
   22 or the time bound), `empty` (zero steps), `no state` (no step has a non-empty "state"), `not closed`,
   and `malformed` before conform runs for a trace the check cannot read itself: it reads JSON Lines only (one
   object per line), not conform's JSON-array form and not a file that starts with a byte-order mark. Line 1 is
   the initial state, or the first step when it names an action. Exit 0
   only when there is a trace and every trace conforms. A `warning` line (not a failure) names steps
   without an action (they match any action) and states naming fewer variables than the first line (the
   left-out ones are unconstrained); `--hidden` and `--stutter` also widen what passes. Options `--hidden N` and `--stutter` pass through.
4. Show the check can fail: break a guard in a copy of the code and see `does not conform` (the example's
   test (b) does it).

## Naming

- Action names are the spec's action names (`Read`, `Write`), params its arguments in order; a caller id
  that is a model value in the config (`Callers = {c1, c2}`) is the string `"c1"`.
- State keys are spec variable names. Record only what you read from outside; leave out the code's locals
  (the example leaves out `pc` and `seen`: conform searches for values that fit).
- Values: integers (safe range; everystate's evaluator overflows on a spec literal below -2^31, measured,
  which gives an `error` line, never a pass), strings (also model values), booleans, arrays (sequences, or sets), `Set`
  (written sorted, duplicates by value merged), `Map` with string or integer keys (functions), plain
  objects (records). The recorder refuses, by name and place, floats, NaN, undefined, null, bigint, class
  instances, functions, cycles, holes in sparse arrays, an empty state, a key `"..."` (conform's wildcard) and map keys that are not strings or
  integers; it never writes them wrong. A function whose domain holds tuples or records has no JSON form.
- What the JSON cannot tell apart: an integer key from a string key (`{"1":5}` matches a function on `{1}`
  and on `{"1"}`), a set from a sequence (`[1,2]` matches `{1,2}` and `<<1,2>>`; `[]` and `{}` match
  `{}` and `<<>>`), a record keyed "1","2" from a sequence, and a string from a model value. So a pass
  says nothing about the program mixing those up: a key-type or set-versus-sequence mistake never shows.
- The test must start the run where the config's constants and `Init` start.

## -hidden and -stutter

- `--hidden N`: up to N steps the trace does not log may happen before each observation. Use it when the
  code takes model steps you cannot observe (a timer, a retry inside a driver). Larger N widens the search.
- `--stutter`: an observation without an action may also be a snapshot of an unchanged state, for a
  poller that records state on a clock rather than after steps.

## What a pass shows

Only that the recorded runs are behaviours of the model: on these runs, the code took steps the model
allows, in an order it allows, with the observed values. It is no proof: runs not recorded can still
diverge, and a model that allows too much accepts wrong code. A recorder that reads state from the product's
own bookkeeping (its cache, its status field) instead of the real store proves less: it checks the code
against itself. Pair a pass with a planted break that turns it red.
