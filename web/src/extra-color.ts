export type ExtraColorKind = "pen" | "highlighter";

const KEYS: Record<ExtraColorKind, string> = {
	pen: "inkroom.extraColor",
	highlighter: "inkroom.highlighterExtraColor",
};

const kept: Partial<Record<ExtraColorKind, string | null>> = {};

/**
 * The colour held in the fourth slot of the colour bar (R-079, R-131): the last one picked from
 * beyond the quick colours. Pen and highlighter each keep their own fourth slot on this device.
 * Null until one was picked.
 */
export function getExtraColor(kind: ExtraColorKind = "pen"): string | null {
	if (kept[kind] !== undefined) return kept[kind] ?? null;
	try {
		const v = localStorage.getItem(KEYS[kind]);
		kept[kind] = v && /^#[0-9a-f]{3,8}$/i.test(v) ? v : null;
	} catch {
		kept[kind] = null;
	}
	return kept[kind] ?? null;
}

/** Remembers the colour of the fourth slot for the given pen or highlighter mode. */
export function setExtraColor(
	color: string,
	kind: ExtraColorKind = "pen",
): void {
	kept[kind] = color;
	try {
		localStorage.setItem(KEYS[kind], color);
	} catch {
		// it then lasts until the page is closed
	}
}

/** Forgets what was kept for both pen and highlighter (tests). */
export function resetExtraColor(): void {
	for (const kind of Object.keys(KEYS) as ExtraColorKind[]) {
		delete kept[kind];
		try {
			localStorage.removeItem(KEYS[kind]);
		} catch {
			// nothing to remove
		}
	}
}
