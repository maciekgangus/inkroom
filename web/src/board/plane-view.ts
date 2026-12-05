/**
 * The view of the graph on a coordinate plane (R-126): which point of the plane is in the middle
 * of its sheet, and how a drag, a pinch or the wheel on the sheet changes it and the cell.
 */
import type { Stroke } from "./board";
import { clamp } from "./clamp";
import { PLANE_CELL } from "./shape-parts";
import { centerOf, toLocal } from "./transform";

type Vec = [number, number];

/** The point of the plane (in its units) shown in the middle of the sheet; missing means (0, 0). */
export type PlaneView = [number, number];

/** The size of a cell, in board units, is kept between these (the panel's slider too). */
export const CELL_MIN = 10;
export const CELL_MAX = 200;
/** How far from the origin the middle of the sheet may go, so the numbers on it stay sane. */
export const VIEW_LIMIT = 10000;

export const clampView = (v: PlaneView): PlaneView => [
	clamp(v[0], -VIEW_LIMIT, VIEW_LIMIT),
	clamp(v[1], -VIEW_LIMIT, VIEW_LIMIT),
];

/**
 * The view and the cell after a drag or a pinch on the sheet: the point of the plane that was
 * under `from` ends up under `to`, and the cell grows by `ratio` (1 for a drag). Both points are
 * offsets from the middle of the sheet in board units along the sheet's own edges (y down).
 */
export function pinchView(
	view: PlaneView,
	cell: number,
	from: Vec,
	to: Vec,
	ratio: number,
): { view: PlaneView; cell: number } {
	const x = view[0] + from[0] / cell;
	const y = view[1] - from[1] / cell;
	const next = clamp(cell * ratio, CELL_MIN, CELL_MAX);
	return {
		view: clampView([x - to[0] / next, y + to[1] / next]),
		cell: next,
	};
}

/** What of a plane changes when its graph is looked around: the view and the cell. */
export interface GraphLook {
	view: PlaneView;
	cell: number;
}

export const lookOf = (el: Stroke): GraphLook => ({
	view: el.view ?? [0, 0],
	cell: el.cell ?? PLANE_CELL,
});

/** Whether two looks at a graph are the same on the screen (the glide is over). */
export const sameLook = (a: GraphLook, b: GraphLook): boolean =>
	Math.abs(a.view[0] - b.view[0]) < 1e-3 &&
	Math.abs(a.view[1] - b.view[1]) < 1e-3 &&
	Math.abs(a.cell - b.cell) < 1e-2;

/** A step of the way from `a` to `b`, the part `k` of it; the cell grows by ratios. */
export const lerpLook = (a: GraphLook, b: GraphLook, k: number): GraphLook => ({
	view: [
		a.view[0] + (b.view[0] - a.view[0]) * k,
		a.view[1] + (b.view[1] - a.view[1]) * k,
	],
	cell: a.cell * (b.cell / a.cell) ** k,
});

/** A board point as an offset from the middle of a plane's sheet, along the sheet's edges. */
export function sheetOffset(el: Stroke, p: Vec): Vec {
	const [cx, cy] = centerOf(el);
	const [x, y] = toLocal(el, p);
	return [x - cx, y - cy];
}

/** True when a board point lies on the sheet of a plane. */
export function onSheet(el: Stroke, p: Vec): boolean {
	const [a, b] = el.points;
	if (!a || !b) return false;
	const [dx, dy] = sheetOffset(el, p);
	return (
		Math.abs(dx) <= Math.abs(b[0] - a[0]) / 2 &&
		Math.abs(dy) <= Math.abs(b[1] - a[1]) / 2
	);
}
