import { ARROWS, type Arrow } from "./arrow";
import type { Stroke } from "./board";
import { clamp } from "./clamp";
import { type PlaneFn, sanitizeFns } from "./functions";
import { type PlanePoint, sanitizePlanePoints } from "./plane-points";
import { CELL_MAX, CELL_MIN, clampView, type PlaneView } from "./plane-view";
import { hasInside, isPolygonKind, isSheetKind } from "./shapes";
import {
	camOf,
	optionsOf,
	type SceneOptions,
	type SpaceSolid,
	sanitizeSolid,
	solidOf,
} from "./space";
import { fontSizeFor, fontSizeOf } from "./text";
import { FONT_KEYS, type FontKey, fontKeyOf } from "./text-wrap";
import { MIN_AREA_WIDTH } from "./transform";

export type Dash = "solid" | "dashed" | "dotted" | "natural";

/** Changes to apply to elements; each only touches the kinds it makes sense for. */
export interface StylePatch {
	color?: string;
	/** Line width in px (1 to 50). */
	size?: number;
	/** Font size in px (4 to 400), for texts only. */
	fontSize?: number;
	/** Font family of a text (R-101). */
	font?: FontKey;
	/** Width of a text area in board units (R-101); makes a text at a point an area. */
	width?: number;
	dash?: Dash;
	/** The heads of a line (R-156); "none" takes them away. */
	arrow?: Arrow | "none";
	/** A colour, or null to remove the fill. */
	fill?: string | null;
	opacity?: number;
	/** Numbers on the marks of a coordinate system. */
	numbered?: boolean;
	/** For a coordinate plane (R-084): the grid on or off, the axes on or off, the size of a cell. */
	grid?: boolean;
	showAxes?: boolean;
	cell?: number;
	/** For a coordinate plane: the numbers 1 2 3, the multiples of π, or none (R-084). */
	numbering?: "numbers" | "pi" | "none";
	/** For a coordinate plane (R-092): the whole list of its function graphs, replacing the old one. */
	fns?: PlaneFn[];
	/** For a coordinate plane (R-162): the whole list of the points on its graphs. */
	fnPoints?: PlanePoint[];
	/** For a coordinate plane (R-126): the point of the plane in the middle of its sheet. */
	view?: PlaneView;
	/** For a 3D sheet (R-132): its solid, replacing the old one (kind, sizes and colour). */
	solid?: SpaceSolid;
	/** For a 3D sheet: the names of the vertices, the hidden edges and the faces on or off. */
	labels?: boolean;
	hidden?: boolean;
	faces?: boolean;
}

const isShape = (el: Stroke) =>
	el.kind === "rect" ||
	el.kind === "circle" ||
	el.kind === "ellipse" ||
	isPolygonKind(el.kind);
/** A freehand stroke: no kind, or the explicit stroke kind. */
export const isFreehand = (el: Stroke) => !el.kind || el.kind === "stroke";
const isDashable = (el: Stroke) =>
	el.kind === "line" || (isShape(el) && !isSheetKind(el.kind));

/** Lines and shapes take solid, dashed and dotted; freehand strokes all four (R-037). */
function dashFits(el: Stroke, dash: Dash): boolean {
	if (isDashable(el)) return dash !== "natural";
	return isFreehand(el);
}

/** The styles the line style row offers for a selection, solid first. */
export function dashOptions(els: Stroke[]): Dash[] {
	const options: Dash[] = ["solid"];
	if (els.some((e) => isDashable(e) || isFreehand(e)))
		options.push("dashed", "dotted");
	if (els.some(isFreehand)) options.push("natural");
	return options;
}

/** The element with the patch applied where it applies (see ADR 0008). */
export function applyStyle(el: Stroke, patch: StylePatch): Stroke {
	const out: Stroke = { ...el };
	if (patch.color !== undefined && el.kind !== "image") out.color = patch.color;
	if (patch.size !== undefined && el.kind !== "image") {
		// A line may be finer than a pixel; a text keeps whole sizes (its size makes the font).
		out.size =
			el.kind === "text"
				? clamp(patch.size, 1, 50)
				: clamp(patch.size, 0.25, 50);
		if (el.kind === "text") out.fontSize = fontSizeFor(out.size);
	}
	if (patch.fontSize !== undefined && el.kind === "text")
		out.fontSize = clamp(patch.fontSize, 4, 400);
	if (patch.font !== undefined && el.kind === "text") {
		// Inter is the default and is not stored.
		if (patch.font === "sans" || !FONT_KEYS.includes(patch.font))
			delete out.font;
		else out.font = patch.font;
	}
	if (patch.width !== undefined && el.kind === "text")
		out.width = Math.max(MIN_AREA_WIDTH, patch.width);
	if (patch.dash !== undefined && dashFits(el, patch.dash)) {
		if (patch.dash === "solid") delete out.dash;
		else out.dash = patch.dash;
	}
	if (patch.arrow !== undefined && el.kind === "line") {
		if (ARROWS.includes(patch.arrow as Arrow)) out.arrow = patch.arrow as Arrow;
		else delete out.arrow;
	}
	if (patch.fill !== undefined && isShape(el) && hasInside(el.kind)) {
		if (patch.fill === null) delete out.fill;
		else out.fill = patch.fill;
	}
	if (isSheetKind(el.kind)) {
		// On is the usual state, so only "off" is stored (R-084, R-132).
		if (patch.grid !== undefined) {
			if (patch.grid) delete out.grid;
			else out.grid = false;
		}
		if (patch.showAxes !== undefined) {
			if (patch.showAxes) delete out.showAxes;
			else out.showAxes = false;
		}
	}
	if (el.kind === "space") {
		for (const key of ["labels", "hidden", "faces"] as const) {
			if (patch[key] === undefined) continue;
			if (patch[key]) delete out[key];
			else out[key] = false;
		}
		const solid = patch.solid && sanitizeSolid(patch.solid);
		if (solid) out.solids = [solid];
	}
	if (el.kind === "plane") {
		if (patch.cell !== undefined)
			out.cell = clamp(patch.cell, CELL_MIN, CELL_MAX);
		const v = patch.view;
		if (v && Number.isFinite(v[0]) && Number.isFinite(v[1])) {
			// The origin in the middle is the usual view, so it is not stored.
			if (v[0] === 0 && v[1] === 0) delete out.view;
			else out.view = clampView(v);
		}
		if (patch.fns !== undefined) {
			const fns = sanitizeFns(patch.fns);
			if (fns?.length === 0) delete out.fns;
			else if (fns) out.fns = fns;
		}
		if (patch.fnPoints !== undefined) {
			const fnPoints = sanitizePlanePoints(patch.fnPoints);
			if (fnPoints?.length === 0) delete out.fnPoints;
			else if (fnPoints) out.fnPoints = fnPoints;
		}
		if (patch.fns !== undefined && out.fnPoints) {
			// A point goes with the graph it was put on (R-162).
			const ids = new Set(out.fns?.map((f) => f.id));
			const kept = out.fnPoints.filter(
				(m) => ids.has(m.f) && (!m.g || ids.has(m.g)),
			);
			if (kept.length === 0) delete out.fnPoints;
			else if (kept.length < out.fnPoints.length) out.fnPoints = kept;
		}
		if (patch.numbering !== undefined) {
			if (patch.numbering === "none") delete out.numbered;
			else out.numbered = true;
			if (patch.numbering === "pi") out.pi = true;
			else delete out.pi;
		}
	}
	if (
		patch.numbered !== undefined &&
		(el.kind === "axes" || isSheetKind(el.kind))
	) {
		if (patch.numbered) out.numbered = true;
		else delete out.numbered;
	}
	if (patch.opacity !== undefined) {
		const o = clamp(patch.opacity, 0, 1);
		if (o >= 1) delete out.opacity;
		else out.opacity = o;
	}
	return out;
}

/** What the properties panel may offer for a selection. */
export function capabilities(els: Stroke[]) {
	return {
		// A 3D sheet's colours are its solid's, set in its own part of the menu (R-132).
		color: els.some((e) => e.kind !== "image" && e.kind !== "space"),
		size: els.some((e) => e.kind !== "image" && e.kind !== "space"),
		dash: dashOptions(els).length > 1,
		/** A line is selected: its heads can be set (R-156). */
		arrow: els.some((e) => e.kind === "line"),
		fill: els.some((e) => isShape(e) && hasInside(e.kind)),
		text: els.some((e) => e.kind === "text"),
		/** A coordinate system is selected: its marks can be numbered. */
		numbers: els.some((e) => e.kind === "axes" || e.kind === "plane"),
		/** A coordinate plane is selected: its grid, axes and cell can be set (R-084). */
		plane: els.some((e) => e.kind === "plane"),
		/** A 3D sheet is selected: its solid, view and switches can be set (R-132). */
		space: els.some((e) => e.kind === "space"),
		/** Only texts are selected: the size slider is then a font size. */
		textOnly: els.length > 0 && els.every((e) => e.kind === "text"),
	};
}

/** The values the panel shows: those of the first selected element. */
export function styleOf(els: Stroke[]): {
	color: string;
	size: number;
	fontSize: number;
	font: FontKey;
	dash: Dash;
	arrow: Arrow | "none";
	fill: string | null;
	opacity: number;
	numbered: boolean;
} {
	const e = els[0];
	return {
		color: e.color,
		size: e.size,
		fontSize: e.kind === "text" ? fontSizeOf(e) : 0,
		font: fontKeyOf(e.font),
		dash: e.dash ?? "solid",
		arrow: els.find((x) => x.kind === "line")?.arrow ?? "none",
		fill: e.fill ?? null,
		opacity: e.opacity ?? 1,
		numbered: e.numbered === true,
	};
}

/** The settings of the first selected coordinate plane, with their usual values (R-084). */
export function planeOf(els: Stroke[]): {
	cell: number;
	grid: boolean;
	showAxes: boolean;
	numbering: "numbers" | "pi" | "none";
	fns: PlaneFn[];
	fnPoints: PlanePoint[];
	view: PlaneView;
} {
	const e = els.find((x) => x.kind === "plane");
	return {
		cell: e?.cell ?? 40,
		grid: e?.grid !== false,
		showAxes: e?.showAxes !== false,
		numbering: !e?.numbered ? "none" : e.pi ? "pi" : "numbers",
		fns: e?.fns ?? [],
		fnPoints: e?.fnPoints ?? [],
		view: e?.view ?? [0, 0],
	};
}

/** The solid and the switches of the first selected 3D sheet, with their usual values (R-132). */
export function spaceOf(
	els: Stroke[],
): SceneOptions & { solid: SpaceSolid; persp: boolean } {
	const e = els.find((x) => x.kind === "space") ?? {};
	return {
		solid: solidOf(e),
		...optionsOf(e),
		persp: camOf((e as Stroke).cam).persp === true,
	};
}
