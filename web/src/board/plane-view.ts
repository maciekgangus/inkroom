/**
 * The view of the graph on a coordinate plane (R-126): which point of the plane is in the middle
 * of its sheet, and how a drag, a pinch or the wheel on the sheet changes it and the cell.
 */
import type { Stroke } from "./board";
import { clamp } from "./clamp";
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
