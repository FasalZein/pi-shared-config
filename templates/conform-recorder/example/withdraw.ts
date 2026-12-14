// The product code of the worked example: withdraw from one shared balance. Two callers can run it at once,
// and there is an await between the read and the write, so a plain write would lose an update. The write is
// a compare-and-set that retries when the balance moved since the read.

/** The database the program talks to, through async calls as a driver would. */
export interface Accounts {
	read(): Promise<number>;
	/** Sets the balance to next only when it still is expected; says whether it did. */
	compareAndSet(expected: number, next: number): Promise<boolean>;
	/** A plain write. withdraw must not use it: between its read and this write another caller may write. */
	write(next: number): Promise<void>;
}

/** Withdraws amount when the balance covers it; returns whether it did. */
export async function withdraw(accounts: Accounts, amount: number): Promise<boolean> {
	for (;;) {
		const balance = await accounts.read();
		if (balance < amount) return false;
		if (await accounts.compareAndSet(balance, balance - amount)) return true;
	}
}
