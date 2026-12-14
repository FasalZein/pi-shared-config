/**
 * Base64 scrub (spec F23, decisions W28, W19, W35).
 *
 * A model-issued tool result whose text holds a base64 run of at least 4 KB
 * gets that run replaced by the Appendix B6 placeholder. Base64 costs about
 * 1 token per character: 14 such prints added about 540k tokens in one
 * project (retro WW-N1).
 *
 * Untouched: nested results (parentToolCallId set; their output reaches the
 * model only through the parent call's result, which is scrubbed itself) and
 * image blocks (type "image"), which pi sends as real images.
 *
 * Secret scrub (incident 2026-11-24T12:19:02Z): every tool result, nested ones
 * included, loses each exact occurrence of a secret value (env-wrap/secrets.ts:
 * values of secret-named variables in the pi env and in loaded .envrc envs).
 * It covers the text blocks, structuredContent (what a codemode script reads)
 * and details (persisted in the session log). When it throws, the result is
 * withheld and replaced by a one-line note (fail closed).
 *
 * It registers no tool and no prompt hook: always-loaded tokens are 0.
 */
import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "@earendil-works/pi-coding-agent";
import {
	currentSecretValues,
	hasSecretAssignment,
	listProcessEnvs,
	MIN_SECRET_CHARS,
	PROCESS_LISTING,
	type SecretNamePolicy,
	SecretValues,
	scrubSecrets,
	scrubSecretsDeep,
	secretNamePolicy,
	secretValuesFor,
	someString,
} from "./env-wrap/secrets.ts";

/** The env of every process of this user, as secret-named pairs under the given name rule. */
type ListEnvs = (policy: SecretNamePolicy) => Promise<Iterable<readonly [string, string]>>;
const listAll: ListEnvs = (policy) => listProcessEnvs(PROCESS_LISTING, policy);

const MIN_RUN_CHARS = 4096;
const CHARS_PER_KB = 1024;

// Every maximal run of the standard base64 alphabet, with its padding. Matching
// all runs and filtering by length keeps the scan linear; a {4096,} quantifier
// would rescan each shorter run from every start position.
const RUN = /[A-Za-z0-9+/]+={0,2}/g;

/**
 * Real encoded data mixes upper case, lower case and digits. This keeps long
 * hex dumps (one case only) and runs of one letter as they are.
 */
function looksEncoded(run: string): boolean {
	return /[A-Z]/.test(run) && /[a-z]/.test(run) && /[0-9]/.test(run);
}

/** Spec Appendix B6, with {N} as the run's size in whole KB (1024 characters). */
export function placeholderFor(chars: number): string {
	const n = Math.round(chars / CHARS_PER_KB);
	return `[${n} KB of base64 image data removed from text output. Show an image with image(x) and print only text. Why: ~/.pi/agent/skills/principle-guard-the-context-window/SKILL.md]`;
}

/** The pure decision: text with each base64 run of at least 4 KB replaced by the placeholder. */
export function scrubText(text: string): string {
	if (text.length < MIN_RUN_CHARS) return text;
	return text.replace(RUN, (run) => (run.length >= MIN_RUN_CHARS && looksEncoded(run) ? placeholderFor(run.length) : run));
}

/** The one-line note that replaces a tool result when the secret scrub throws (fail closed). */
export const scrubFailedNote = (err: unknown): string =>
	"[tool result withheld: the secret scrub failed (" +
	(err instanceof Error ? err.name + ": " + err.message : String(err)).replace(/\s+/g, " ").slice(0, 200) +
	"), so the output could not be checked for secret values. Rerun with less output.]";

type Event = Pick<ToolResultEvent, "content" | "structuredContent" | "details" | "parentToolCallId">;

/** One line added to a result whose process listing failed. */
export const listingFailedNote = (err: unknown): string =>
	"[secret scrub: the process listing failed (" +
	(err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 200) +
	"); values of NAME_TOKEN=... style assignments of " + MIN_SECRET_CHARS + "+ characters were replaced by name]";

/**
 * The patch for one tool result: base64 runs (top-level calls) and secret values (every call); undefined when nothing changed.
 * byName: the process listing failed, so secret-style assignment values are replaced by name too (scrubAssignments).
 */
export function scrubResult(event: Event, values: SecretValues = currentSecretValues(), byName = false): ToolResultEventResult | undefined {
	let changed = false;
	const content = event.content.map((block) => {
		if (block.type !== "text") return block;
		const text = scrubSecrets(event.parentToolCallId ? block.text : scrubText(block.text), values, byName);
		if (text === block.text) return block;
		changed = true;
		return { ...block, text };
	});
	const structuredContent = scrubSecretsDeep(event.structuredContent, values, byName);
	const details = scrubSecretsDeep(event.details, values, byName);
	if (!changed && structuredContent === event.structuredContent && details === event.details) return undefined;
	// pi drops structuredContent when content is replaced without it (docs/extensions.md, tool_result),
	// and codemode scripts read it, so the patch always carries it, scrubbed. The model reads content only.
	const patch: ToolResultEventResult = {};
	if (changed) patch.content = content;
	if (structuredContent !== undefined) patch.structuredContent = structuredContent;
	if (details !== event.details) patch.details = details;
	return patch;
}

/**
 * The full scrub of one result. A result that holds a secret-style assignment
 * (NAME_TOKEN=...) may show the env of another process (ps -E, env of a
 * daemon), so it first lists the env of every process of this user and adds
 * those values; a result without one starts no process. When the listing
 * fails, that result gets its assignment values replaced by name and one note
 * line. No cache: each such result runs one listing. One secret-name rule
 * (one list revision) decides the whole result, across the listing's await.
 */
export async function scrubToolResult(event: Event, listEnvs: ListEnvs = listAll): Promise<ToolResultEventResult | undefined> {
	const policy = secretNamePolicy();
	const texts = event.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
	if (!someString([texts, event.structuredContent, event.details], (s) => hasSecretAssignment(s, policy))) return scrubResult(event, secretValuesFor(policy));
	let listed: Iterable<readonly [string, string]>;
	try {
		listed = await listEnvs(policy);
	} catch (err) {
		const patch: ToolResultEventResult = scrubResult(event, secretValuesFor(policy), true) ?? {};
		patch.content = [...(patch.content ?? event.content), { type: "text", text: listingFailedNote(err) }];
		if (patch.structuredContent === undefined && event.structuredContent !== undefined) patch.structuredContent = event.structuredContent;
		return patch;
	}
	return scrubResult(event, secretValuesFor(policy, process.env, listed));
}

type JobDetails = ToolResultEvent["details"];
const joined = (blocks: ToolResultEvent["content"]) => blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
/**
 * Background runs (docs/specs/background-runs.md): job text that reaches the model or the screen outside a tool
 * result (the end message, the quiet warning) or inside one when this extension is not loaded (the hand-over
 * result, the jobs tool) gets the same scrub as a tool result: scrubToolResult on a one-block result. Fails
 * closed: a scrub error replaces the text by the note and drops the details.
 */
export async function scrubJob(text: string, details?: JobDetails): Promise<{ text: string; details: JobDetails }> {
	try {
		const patch = await scrubToolResult({ content: [{ type: "text", text }], structuredContent: undefined, details });
		return { text: patch?.content ? joined(patch.content) : text, details: patch && "details" in patch ? patch.details : details };
	} catch (err) {
		return { text: scrubFailedNote(err), details: undefined };
	}
}
/** The same scrub without the process listing, for text drawn on the screen each second (the /jobs panel). */
export function scrubJobSync(text: string): string {
	try {
		const patch = scrubResult({ content: [{ type: "text", text }], structuredContent: undefined, details: undefined });
		return patch?.content ? joined(patch.content) : text;
	} catch (err) {
		return scrubFailedNote(err);
	}
}

// pi wiring: event plumbing only below.

export default function base64Scrub(pi: ExtensionAPI, listEnvs?: ListEnvs) {
	pi.on("tool_result", async (event) => {
		try {
			return await scrubToolResult(event, listEnvs);
		} catch (err) {
			// Fail closed: pi's runner would pass the unscrubbed result on after a throw. A content
			// patch without structuredContent makes pi drop it, so a codemode script gets the note too.
			return { content: [{ type: "text", text: scrubFailedNote(err) }], details: {} };
		}
	});
}
