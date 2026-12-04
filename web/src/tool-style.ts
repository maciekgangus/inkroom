import { ARROWS, type Arrow } from "./board/arrow";
import type { Settings } from "./board/controller";
import type { Dash } from "./board/style";

const KEY = "inkroom.toolStyles";

/** Quick colours on the bar when the highlighter is active, bound to keys 1–3 (R-131). */
export const HIGHLIGHTER_QUICK_COLORS = ["#facc15", "#4ade80", "#f472b6"];

/** Extra highlighter colours behind the fourth colour slot (14 hues to fill the 7×2 palette). */
export const HIGHLIGHTER_MORE_COLORS = [
	"#fb923c",
	"#38bdf8",
	"#c084fc",
	"#fb7185",
	"#a3e635",
	"#2dd4bf",
	"#818cf8",
	"#fef08a",
	"#bbf7d0",
	"#fbcfe8",
	"#fed7aa",
	"#bae6fd",
	"#e9d5ff",
	"#94a3b8",
];

/** Ready widths of the highlighter (board px; shown ×2 as 30, 50 and 90 px; R-131). */
export const HIGHLIGHTER_SIZES = [15, 25, 45];

/** Default opacity of the highlighter so underlying ink and PDFs stay readable (R-131). */
export const HIGHLIGHTER_DEFAULT_OPACITY = 0.35;

/** The tools that draw with a line, each remembering its own look (R-097, R-131). */
export type StyledTool = "pen" | "highlighter" | "line" | "shape";

const DEFAULTS: Record<StyledTool, Dash> = {
	pen: "natural", // R-073
	highlighter: "solid", // R-131
	line: "solid",
	shape: "solid",
};

/** What a tool keeps besides its line style: colour, thickness and opacity. */
interface Kept {
	dashes: Partial<Record<StyledTool, Dash>>;
	colors: Partial<Record<StyledTool, string>>;
	sizes: Partial<Record<StyledTool, number>>;
	opacities: Partial<Record<StyledTool, number>>;
	/** The heads of the line tool (R-156). */
	arrow?: Arrow;
	/** The drawing tool the page was left with. */
	last?: StyledTool;
}

let kept: Kept | undefined;

const isStyled = (tool: string): tool is StyledTool => tool in DEFAULTS;

const isColor = (c: unknown): c is string =>
	typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c);

/** The thickness slider runs from 0.25 to 50 (board units). */
const isSize = (n: unknown): n is number =>
	typeof n === "number" && n >= 0.25 && n <= 50;

/** The opacity slider runs from 1 % to 100 %. */
const isOpacity = (n: unknown): n is number =>
	typeof n === "number" && n >= 0.01 && n <= 1;

/** Lines and shapes have no natural pen (R-073); pen and highlighter allow all four styles. */
const fits = (tool: StyledTool, dash: unknown): dash is Dash =>
	dash === "solid" ||
	dash === "dashed" ||
	dash === "dotted" ||
	(dash === "natural" && (tool === "pen" || tool === "highlighter"));

function load(): Kept {
	if (kept) return kept;
	const k: Kept = { dashes: {}, colors: {}, sizes: {}, opacities: {} };
	kept = k;
	try {
		const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
		for (const tool of Object.keys(DEFAULTS) as StyledTool[]) {
			if (fits(tool, saved?.[tool])) k.dashes[tool] = saved[tool];
			if (isColor(saved?.colors?.[tool])) k.colors[tool] = saved.colors[tool];
			if (isSize(saved?.sizes?.[tool])) k.sizes[tool] = saved.sizes[tool];
			if (isOpacity(saved?.opacities?.[tool]))
				k.opacities[tool] = saved.opacities[tool];
		}
		if (typeof saved?.last === "string" && isStyled(saved.last))
			k.last = saved.last;
		if (ARROWS.includes(saved?.arrow)) k.arrow = saved.arrow;
	} catch {
		// nothing usable stored: the defaults apply
	}
	return k;
}

function save(): void {
	const k = load();
	// A plain object keeps the line styles where earlier versions wrote them.
	const out: Record<string, unknown> = { ...k.dashes };
	if (Object.keys(k.colors).length) out.colors = k.colors;
	if (Object.keys(k.sizes).length) out.sizes = k.sizes;
	if (Object.keys(k.opacities).length) out.opacities = k.opacities;
	if (k.last) out.last = k.last;
	if (k.arrow) out.arrow = k.arrow;
	try {
		localStorage.setItem(KEY, JSON.stringify(out));
	} catch {
		// it then lasts until the page is closed
	}
}

/** The line style a tool had last on this device, or its default. */
export function lineStyleFor(tool: StyledTool): Dash {
	return load().dashes[tool] ?? DEFAULTS[tool];
}

/** Remembers the line style chosen for a tool, on this device. */
export function rememberLineStyle(tool: string, dash: Dash): void {
	if (!isStyled(tool) || !fits(tool, dash)) return;
	load().dashes[tool] = dash;
	save();
}

/** The heads the line tool had last on this device (R-156). */
export function arrowFor(): Arrow | "none" {
	return load().arrow ?? "none";
}

/** Remembers the heads chosen for the line tool, on this device. */
export function rememberArrow(arrow: Arrow | "none"): void {
	const k = load();
	if (arrow !== "none" && !ARROWS.includes(arrow)) return;
	k.arrow = arrow === "none" ? undefined : arrow;
	save();
}

/** The colour a tool had last on this device (the colour as chosen, not as shown in a theme). */
export function colorFor(tool: StyledTool): string | undefined {
	return load().colors[tool];
}

/** Remembers the colour a tool draws with, on this device (R-097). */
export function rememberColor(tool: string, color: string): void {
	if (!isStyled(tool) || !isColor(color)) return;
	const k = load();
	if (k.colors[tool] === color) return;
	k.colors[tool] = color;
	save();
}

/** The thickness a tool had last on this device, if it was set. */
export function sizeFor(tool: StyledTool): number | undefined {
	return load().sizes[tool];
}

/** Remembers the thickness a tool draws with, on this device (R-097). */
export function rememberSize(tool: string, size: number): void {
	if (!isStyled(tool) || !isSize(size)) return;
	const k = load();
	if (k.sizes[tool] === size) return;
	k.sizes[tool] = size;
	save();
}

/** The opacity a tool had last on this device, if it was set. */
export function opacityFor(tool: StyledTool): number | undefined {
	return load().opacities[tool];
}

/** Remembers the opacity a tool draws with, on this device (R-097). */
export function rememberOpacity(tool: string, opacity: number): void {
	if (!isStyled(tool) || !isOpacity(opacity)) return;
	const k = load();
	if (k.opacities[tool] === opacity) return;
	k.opacities[tool] = opacity;
	save();
}

/**
 * Puts on the settings what a drawing tool had last: its line style, colour, thickness and
 * opacity. The highlighter has its own defaults and never inherits from or leaks into other tools;
 * for pen, line and shapes, `adopt` keeps what was in hand (unless coming from the highlighter,
 * which falls back to pen defaults so highlighter settings never leak).
 */
function wear(
	settings: Settings,
	tool: StyledTool,
	adopt: boolean,
	fromHighlighter = false,
): void {
	settings.lineStyle = lineStyleFor(tool);
	if (tool === "line") settings.arrow = arrowFor();
	if (tool === "highlighter") {
		settings.color = colorFor(tool) ?? HIGHLIGHTER_QUICK_COLORS[0];
		settings.size = sizeFor(tool) ?? HIGHLIGHTER_SIZES[1];
		settings.opacity = opacityFor(tool) ?? HIGHLIGHTER_DEFAULT_OPACITY;
		return;
	}
	const color = colorFor(tool);
	if (color) settings.color = color;
	else {
		const next = fromHighlighter
			? (colorFor("pen") ?? "#111111")
			: settings.color;
		settings.color = next;
		if (adopt) rememberColor(tool, next);
	}
	const size = sizeFor(tool);
	if (size !== undefined) settings.size = size;
	else {
		const next = fromHighlighter ? (sizeFor("pen") ?? 2) : settings.size;
		settings.size = next;
		if (adopt) rememberSize(tool, next);
	}
	const opacity = opacityFor(tool);
	if (opacity !== undefined) settings.opacity = opacity;
	else if (fromHighlighter) {
		const next = opacityFor("pen") ?? 1;
		settings.opacity = next;
		if (adopt) rememberOpacity(tool, next);
	} else if (adopt && settings.opacity !== undefined) {
		rememberOpacity(tool, settings.opacity);
	}
}

/**
 * Switches the tool and, for pen, highlighter, line and shapes, restores the line style, colour,
 * thickness and opacity that tool had last, so a dashed blue line, a yellow highlighter and a
 * solid red pen do not have to be set again after each switch (R-097, R-131). What is in hand
 * goes to the tool being left, and a tool used for the first time starts with what is in hand
 * (except highlighter, which always uses its own defaults).
 */
export function switchTool(settings: Settings, tool: Settings["tool"]): void {
	const from = settings.tool;
	if (isStyled(from)) {
		rememberColor(from, settings.color);
		rememberSize(from, settings.size);
		rememberOpacity(from, settings.opacity ?? 1);
	}
	const fromHighlighter =
		from === "highlighter" ||
		(!isStyled(from) && load().last === "highlighter");
	settings.tool = tool;
	if (!isStyled(tool)) return;
	wear(settings, tool, true, fromHighlighter);
	const k = load();
	if (k.last !== tool) {
		k.last = tool;
		save();
	}
}

/**
 * Sets up the settings of a page that has just opened: the drawing tool it was left with (the
 * pen when there is none) wearing what it had last. The eraser, the hand and the laser are never
 * the tool a page starts with (R-097).
 */
export function restoreStart(settings: Settings): void {
	const tool = load().last ?? "pen";
	settings.tool = tool;
	wear(settings, tool, false);
}

/** Forgets what was kept (tests); `wipe` also clears the stored copy. */
export function resetToolStyles(wipe = true): void {
	kept = undefined;
	if (!wipe) return;
	try {
		localStorage.removeItem(KEY);
	} catch {
		// nothing to remove
	}
}
