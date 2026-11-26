/**
 * pi docs hint (pi-agent-config#27, spec F14, decisions W19, W35).
 *
 * Agents read pi's compiled dist/ code to learn how pi works, at a cost of
 * about 80k tokens over 5 children (spec C8). The docs folder answers most of
 * those questions. The first read or bash call in a session that names a path
 * under pi's dist/ folder gets the spec Appendix B10 hint appended to its
 * result; later calls get nothing.
 *
 * The hint goes in through tool_result, because tool_call can only block a
 * call or change its input, not add to its result (pi docs/extensions.md).
 *
 * A call nested in another tool (a codemode script) returns its result to that
 * tool, not to the model. A nested dist call therefore marks its parent call,
 * and the hint goes on the top-level result, the one the model receives.
 * Nested results finish before their parent's, so the mark moves up one level
 * per finished result (pi docs/extensions.md, Calling Other Tools).
 *
 * pi's package folder is resolved once at load, the way pi resolves it
 * (dist/config.js getPackageDir): PI_PACKAGE_DIR, else the folder above the
 * dist/ folder that holds the real pi entry script. pi rebinds extensions for
 * each new, resumed or forked session, so closure state is per session.
 *
 * It registers no tool and no prompt hook: always-loaded tokens are 0.
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { currentHome } from "./lib/env.ts";

/** Spec Appendix B10, with {docs folder} filled in. */
export function hintFor(docsDir: string): string {
	return `pi's behaviour is documented in ${docsDir}: sessions.md, session-format.md, codemode.md, skills.md, extensions.md, settings.md. Read the doc for your topic before the dist/ code. Session files: ~/.pi/agent/skills/pi-session-reader/SKILL.md.`;
}

/** pi's package folder, or null when it cannot be found. entry is the pi entry script (process.argv[1]). */
export function piPackageDir(env: NodeJS.ProcessEnv, entry: string | undefined): string | null {
	if (env.PI_PACKAGE_DIR) return env.PI_PACKAGE_DIR;
	if (!entry) return null;
	let dir: string;
	try {
		// The pi bin is a symlink into the package (~/.bun/bin/pi -> .../dist/bundle/cli.js).
		dir = dirname(realpathSync(entry));
	} catch {
		return null;
	}
	for (; dir !== dirname(dir); dir = dirname(dir)) {
		if (basename(dir) === "dist" && existsSync(join(dirname(dir), "package.json"))) return dirname(dir);
	}
	return null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Characters that can end a path word in a shell command.
const PATH_END = "(?=$|[/\\s'\"`;|&()<>])";

/**
 * The pure decision: does this read or bash call name a path under distDir?
 * Read paths resolve against cwd and expand ~. Bash commands match distDir
 * as a path word, written out in full or through ~ or $HOME.
 */
export function namesDistPath(toolName: string, input: Record<string, unknown>, distDir: string, cwd: string, home: string): boolean {
	if (toolName === "read") {
		const raw = input.path;
		if (typeof raw !== "string") return false;
		const expanded = raw === "~" || raw.startsWith("~/") ? home + raw.slice(1) : raw;
		const path = isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
		return path === distDir || path.startsWith(distDir + "/");
	}
	if (toolName === "bash") {
		const command = input.command;
		if (typeof command !== "string") return false;
		const forms = [distDir];
		if (distDir.startsWith(home + "/")) {
			const rest = distDir.slice(home.length);
			forms.push("~" + rest, "$HOME" + rest, "${HOME}" + rest);
		}
		return forms.some((f) => new RegExp(escapeRegExp(f) + PATH_END).test(command));
	}
	return false;
}

// pi wiring: event plumbing only below.

export default function piDocsHint(pi: ExtensionAPI) {
	const packageDir = piPackageDir(process.env, process.argv[1]);
	if (!packageDir) return;
	const distDir = join(packageDir, "dist");
	const hint = hintFor(join(packageDir, "docs"));
	const home = currentHome();
	let hinted = false;
	// Ids of unfinished calls that have a dist call nested somewhere under them.
	const marked = new Set<string>();

	pi.on("tool_result", (event, ctx) => {
		if (hinted) return;
		const wasMarked = marked.delete(event.toolCallId);
		if (!wasMarked && !namesDistPath(event.toolName, event.input, distDir, ctx.cwd, home)) return;
		if (event.parentToolCallId) {
			marked.add(event.parentToolCallId);
			return;
		}
		hinted = true;
		marked.clear();
		// Appending text leaves the tool's own output, and so its structured form, unchanged.
		return { content: [...event.content, { type: "text", text: hint }], structuredContent: event.structuredContent };
	});
}
