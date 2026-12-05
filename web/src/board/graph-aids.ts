/**
 * What graph mode shows over a coordinate plane (R-161), on the live layer and only here: faint
 * rings on the places a point snaps to, and the one under the pointer with its name.
 */
import type { Stroke } from "./board";
import { pointText, SPOT_NAMES, type Spot, spotsOf } from "./plane-points";
import { PLANE_CELL } from "./shape-parts";
import { TEXT_FONT_FAMILY } from "./text-wrap";
import { centerOf, rotatePoint } from "./transform";

type Vec = [number, number];

/** The colours and the zoom the aids are drawn with. */
export interface AidStyle {
	accent: string;
	paper: string;
	ink: string;
	/** Screen px per board unit. */
	scale: number;
}

/** The window of x on the sheet, in the plane's units, and half of its height. */
export function sheetWindow(el: Stroke) {
	const [a, b] = el.points;
	const cell = el.cell ?? PLANE_CELL;
	const view = el.view ?? [0, 0];
	const hw = Math.abs(b[0] - a[0]) / 2 / cell;
	const hh = Math.abs(b[1] - a[1]) / 2 / cell;
	return { cell, view, hw, hh, lo: view[0] - hw, hi: view[0] + hw };
}

/** Where a place of the plane (its units) is on the board, with the sheet's turn applied. */
export function boardAt(el: Stroke, x: number, y: number): Vec {
	const { cell, view } = sheetWindow(el);
	const [cx, cy] = centerOf(el);
	const p: Vec = [cx + (x - view[0]) * cell, cy - (y - view[1]) * cell];
	return el.rot ? rotatePoint(p, [cx, cy], el.rot) : p;
}

/** True when a place of the plane is on its sheet. */
export function onWindow(el: Stroke, x: number, y: number): boolean {
	const w = sheetWindow(el);
	return x >= w.lo && x <= w.hi && Math.abs(y - w.view[1]) <= w.hh;
}

// Worked out once per version of the plane: the live layer repaints often.
const cache = new WeakMap<Stroke, Spot[]>();
function placesOf(el: Stroke): Spot[] {
	let out = cache.get(el);
	if (!out) {
		const w = sheetWindow(el);
		out = spotsOf(el.fns ?? [], w.lo, w.hi).filter((s) =>
			onWindow(el, s.x, s.y),
		);
		cache.set(el, out);
	}
	return out;
}

export function drawGraphAids(
	ctx: CanvasRenderingContext2D,
	el: Stroke,
	hot: Spot | null,
	style: AidStyle,
): void {
	const unit = 1 / style.scale;
	ctx.save();
	ctx.setLineDash([]);
	ctx.strokeStyle = style.ink;
	ctx.lineWidth = 1.2 * unit;
	ctx.globalAlpha = 0.45;
	for (const s of placesOf(el)) {
		const [x, y] = boardAt(el, s.x, s.y);
		ctx.beginPath();
		ctx.arc(x, y, 3.5 * unit, 0, Math.PI * 2);
		ctx.stroke();
	}
	ctx.globalAlpha = 1;
	if (hot) {
		const [x, y] = boardAt(el, hot.x, hot.y);
		// The same ring and chip as on a solid (R-133).
		ctx.beginPath();
		ctx.arc(x, y, 11 * unit, 0, Math.PI * 2);
		ctx.fillStyle = style.accent;
		ctx.globalAlpha = 0.13;
		ctx.fill();
		ctx.globalAlpha = 1;
		ctx.strokeStyle = style.accent;
		ctx.lineWidth = 2 * unit;
		ctx.stroke();
		const text = `${SPOT_NAMES[hot.kind]} ${pointText(hot.x, hot.y, el.pi === true)}`;
		ctx.font = `500 ${13 * unit}px ${TEXT_FONT_FAMILY}`;
		const w = ctx.measureText(text).width + 16 * unit;
		const tx = x - w / 2;
		// Above the place, clear of a finger.
		const ty = y - 54 * unit;
		ctx.fillStyle = style.paper;
		ctx.lineWidth = unit;
		ctx.beginPath();
		if (typeof ctx.roundRect === "function")
			ctx.roundRect(tx, ty, w, 28 * unit, 12 * unit);
		else ctx.rect(tx, ty, w, 28 * unit);
		ctx.fill();
		ctx.stroke();
		ctx.fillStyle = style.ink;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		ctx.fillText(text, tx + 8 * unit, ty + 14 * unit);
	}
	ctx.restore();
}
