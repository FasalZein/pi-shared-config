// Helpers that several extensions share. pi loads extensions/*.ts and extensions/*/index.ts only
// (pi docs/extensions.md, "Discovery goes one level deep"), and this folder has no index.ts, so pi
// never loads this file as an extension.
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

/**
 * The home that bash expands `~` to: $HOME when set, else the account's home. This is Node's os.homedir()
 * rule; Bun's os.homedir() keeps the HOME of process start, so it is spelled out here.
 */
export function currentHome(): string {
	return process.env.HOME || homedir();
}

/** The nearest .envrc at or above dir (the filesystem root is not checked). */
export function findEnvrc(dir: string): string | undefined {
	for (let d = dir; dirname(d) !== d; d = dirname(d)) {
		const rc = join(d, ".envrc");
		try {
			if (statSync(rc).isFile()) return rc;
		} catch {
			// No .envrc here: look one level up.
		}
	}
	return undefined;
}

/** The first executable file `name` in the folders of `path` (a PATH value), as the shell finds it. */
export function findOnPath(name: string, path: string): string | undefined {
	for (const dir of path.split(delimiter)) {
		if (!dir) continue;
		const file = join(dir, name);
		if (!existsSync(file) || !statSync(file).isFile()) continue;
		try {
			accessSync(file, constants.X_OK);
			return file;
		} catch {
			// Present but not executable: the shell would skip it too.
		}
	}
	return undefined;
}
