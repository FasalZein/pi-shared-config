// What bin/proto-serve may serve: the folder check at start and the path check of every request.
// Contract (header of bin/proto-serve). First line, allow rules: checkPlace (where a folder may lie) and
// servableFile (which files are ever sent). Second line, the older refusals: never a home folder or a folder that
// holds the home folder, never a folder that holds a .git entry (a repository root or a worktree, at any depth), a
// .env file, a key file or a credentials file, and never through a symlink that leaves the folder (or is broken).
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, sep } from "node:path";

/** The only file types ever sent, with their content types. Not on it: txt, md, pdf, htm, logs, data files. */
export const WEB_TYPES: ReadonlyMap<string, string> = new Map(Object.entries({
	".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif",
	".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
	".mp4": "video/mp4", ".webm": "video/webm",
}));

/** A .json name that may hold auth or settings: never sent, even beside a page. */
export const PRIVATE_JSON = /auth|setting|config|credential|secret|token|key|passw|session|cookie|account|model|env|private|oauth/i;

/** May this file (a real path) be sent? Only a WEB_TYPES extension; a .json only beside an index.html and with no
 * auth or settings name. Pure on the name, apart from the index.html look-up beside a .json. */
export function servableFile(real: string): boolean {
	const name = basename(real);
	const ext = extname(name).toLowerCase();
	if (!WEB_TYPES.has(ext) || name.startsWith(".")) return false;
	if (ext === ".json") return !PRIVATE_JSON.test(name) && existsSync(join(dirname(real), "index.html"));
	return true;
}

const realOr = (p: string) => {
	try {
		return realpathSync(p);
	} catch {
		return p;
	}
};

/** The session's working project as a real path, or null when it is none that may hold a served folder: it must lie
 * below home, not in a dot folder of home (~/.pi, ~/.config ...) and not in ~/Library. */
export function projectRoot(candidate: string | undefined, home: string): string | null {
	if (!candidate) return null;
	const p = realOr(candidate);
	const h = realOr(home);
	if (p === h || !inside(h, p)) return null;
	const top = relative(h, p).split(sep)[0];
	if (top.startsWith(".") || top === "Library") return null;
	return p;
}

/** The allow rule for a folder (a real path): under ~/.pi/artifacts, or inside the session's project (never the
 * project itself), with an index.html at its top; never ~/.pi/artifacts itself, nor a top-level folder of it that
 * holds any file not servable (more than the round). Null when allowed, else the reason. */
export function checkPlace(real: string, home: string, project: string | null): string | null {
	const artifacts = realOr(join(home, ".pi", "artifacts"));
	if (real === artifacts) return "it is ~/.pi/artifacts itself; serve the round's own folder";
	if (inside(artifacts, real)) {
		if (dirname(real) === artifacts) {
			const stack = [real];
			while (stack.length > 0) {
				const dir = stack.pop() as string;
				for (const n of readdirSync(dir)) {
					const p = join(dir, n);
					let st;
					try {
						st = statSync(p);
					} catch {
						return `it holds a broken link (${relative(real, p)})`;
					}
					if (st.isDirectory()) {
						if (!lstatSync(p).isSymbolicLink()) stack.push(p);
					}
					else if (!servableFile(p)) return `it is a top-level folder of ~/.pi/artifacts that holds more than the round (${relative(real, p)}); serve the round's own folder`;
				}
			}
		}
	} else if (!(project && real !== project && inside(project, real))) {
		return `it lies neither under ~/.pi/artifacts nor in a folder of this session's project (${project ?? "none"})`;
	}
	if (!existsSync(join(real, "index.html")) || !statSync(join(real, "index.html")).isFile()) return "it holds no index.html at its top";
	if (!statSync(real).isDirectory()) return "it is not a folder";
	return null;
}

/** Why a file name may not be served, or null. Applies at every depth. */
export function sensitiveName(name: string): string | null {
	const n = name.toLowerCase();
	if (n === ".git") return "a .git entry (a repository)";
	if (n === ".env" || n.startsWith(".env.")) return "a .env file";
	if (/\.(pem|key|p12|pfx|jks|keystore|ppk|gpg|asc|kdbx)$/.test(n)) return "a key file";
	if (/^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/.test(n)) return "a key file";
	if ([".netrc", ".npmrc", ".pypirc", ".pgpass", ".htpasswd", "credentials.json"].includes(n)) return "a credentials file";
	return null;
}

/** True when child is base or lies inside it (both real paths). */
export function inside(base: string, child: string): boolean {
	return child === base || child.startsWith(base === sep ? base : base + sep);
}

export type FolderVerdict = { ok: true; real: string } | { ok: false; reason: string };

/** The most entries the start check walks; a bigger folder is refused (a prototype round is small). */
export const MAX_ENTRIES = 20000;

/** The start check: may this folder be served? home is the owner's home folder. */
export function checkFolder(folder: string, home: string): FolderVerdict {
	let real: string;
	try {
		real = realpathSync(folder);
	} catch {
		return { ok: false, reason: `${folder} does not exist` };
	}
	if (!statSync(real).isDirectory()) return { ok: false, reason: `${folder} is not a folder` };
	let homeReal = home;
	try {
		homeReal = realpathSync(home);
	} catch {}
	if (inside(real, homeReal)) return { ok: false, reason: `${folder} is your home folder or holds it` };
	const stack = [real];
	let count = 0;
	while (stack.length > 0) {
		const dir = stack.pop() as string;
		let names: string[];
		try {
			names = readdirSync(dir);
		} catch {
			return { ok: false, reason: `cannot read ${dir}` };
		}
		for (const name of names) {
			const p = join(dir, name);
			const rel = relative(real, p);
			if (++count > MAX_ENTRIES) return { ok: false, reason: `${folder} holds more than ${MAX_ENTRIES} entries; serve the round's own folder` };
			const why = sensitiveName(name);
			if (why) return { ok: false, reason: `${folder} holds ${why} (${rel})` };
			const st = lstatSync(p);
			if (st.isSymbolicLink()) {
				let target: string;
				try {
					target = realpathSync(p);
				} catch {
					return { ok: false, reason: `${folder} holds a broken symlink (${rel})` };
				}
				if (!inside(real, target)) return { ok: false, reason: `${folder} holds a symlink that leaves it (${rel})` };
			} else if (st.isDirectory()) stack.push(p);
		}
	}
	return { ok: true, real };
}

/** The request check: the real file or folder a URL path names inside root (a real path), or null (answer 404).
 * Refuses an undecodable path, a NUL, a '..' or dot segment, a sensitive name, a path whose real path leaves root,
 * a file that is not servableFile, and a file with more than one hard link (a link to a file outside). */
export function resolveRequest(root: string, urlPath: string): string | null {
	let path = urlPath.split("?")[0].split("#")[0];
	try {
		path = decodeURIComponent(path);
	} catch {
		return null;
	}
	if (path.includes("\0") || path.includes("\\")) return null;
	const segs = path.split("/").filter((s) => s !== "");
	if (segs.some((s) => s.startsWith(".") || sensitiveName(s))) return null;
	let real: string;
	try {
		real = realpathSync(join(root, ...segs));
	} catch {
		return null;
	}
	if (!inside(root, real)) return null;
	const relSegs = relative(root, real).split(sep).filter((s) => s !== "");
	if (relSegs.some((s) => s.startsWith(".") || sensitiveName(s))) return null;
	try {
		const st = statSync(real);
		if (st.isDirectory()) return real;
		if (!st.isFile() || st.nlink > 1 || !servableFile(real)) return null;
	} catch {
		return null;
	}
	return real;
}
