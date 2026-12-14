---- MODULE Withdraw ----
\* The model of example/withdraw.ts: each caller withdraws once. Read and the compare-and-set are the two
\* steps a caller takes against the database; pc and seen are the program's own locals (not recorded).
EXTENDS Integers
CONSTANTS Callers, Start, Amount
VARIABLES balance, pc, seen
vars == <<balance, pc, seen>>

Init == /\ balance = Start
        /\ pc = [c \in Callers |-> "read"]
        /\ seen = [c \in Callers |-> 0]

\* accounts.read(); a balance below the amount ends the call without a write.
Read(c) == /\ pc[c] = "read"
           /\ seen' = [seen EXCEPT ![c] = balance]
           /\ pc' = [pc EXCEPT ![c] = IF balance >= Amount THEN "write" ELSE "done"]
           /\ UNCHANGED balance

\* compareAndSet succeeded: the balance is still the one this caller read.
Write(c) == /\ pc[c] = "write"
            /\ balance = seen[c]
            /\ balance' = balance - Amount
            /\ pc' = [pc EXCEPT ![c] = "done"]
            /\ UNCHANGED seen

\* compareAndSet failed: the balance moved; read again.
Retry(c) == /\ pc[c] = "write"
            /\ balance # seen[c]
            /\ pc' = [pc EXCEPT ![c] = "read"]
            /\ UNCHANGED <<balance, seen>>

Next == \E c \in Callers : Read(c) \/ Write(c) \/ Retry(c)
Spec == Init /\ [][Next]_vars

NoOverdraft == balance >= 0
====
