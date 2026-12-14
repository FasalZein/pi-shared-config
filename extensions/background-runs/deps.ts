/** Theme, redaction and width functions for render.ts, from pi's theme (no xstate: index.ts loads it at startup). */
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { scrubJobSync } from "../base64-scrub.ts";
import type { Deps } from "./render.ts";

type ThemeLike = { fg(c: string, s: string): string; bg(c: string, s: string): string; bold(s: string): string; inverse(s: string): string; underline(s: string): string };

export function deps(theme: Partial<ThemeLike> | undefined): Deps {
	return {
		fg: (c, s) => theme?.fg?.(c, s) ?? s,
		bold: (s) => theme?.bold?.(s) ?? s,
		inverse: (s) => theme?.inverse?.(s) ?? s,
		underline: (s) => theme?.underline?.(s) ?? s,
		// pi's transcript search (dist/modes/interactive/tui-renderer.js): searchMatchBg and searchMatchText, the
		// current match bold and inverse, the others underlined.
		match: (s, current) => {
			const base = theme?.bg && theme.fg ? theme.bg("searchMatchBg", theme.fg("searchMatchText", s)) : s;
			return current ? (theme?.bold?.(theme?.inverse?.(base) ?? base) ?? base) : (theme?.underline?.(base) ?? base);
		},
		scrub: scrubJobSync,
		visibleWidth,
		truncateToWidth,
		wrap: wrapTextWithAnsi,
	};
}

