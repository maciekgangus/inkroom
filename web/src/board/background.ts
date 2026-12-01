import type { Viewport } from "./viewport";

/** The board's shared backdrop (ADR 0010). */
export const BACKGROUNDS = ["plain", "dots", "grid", "lines"] as const;
export type Background = (typeof BACKGROUNDS)[number];

export const isBackground = (v: unknown): v is Background =>
	BACKGROUNDS.includes(v as Background);

const SPACING = 24; // board units between dots
/** Board units between the lines of the grid: big cells, as in IDROO. */
export const GRID_SPACING = 40;
/** A cluster is a block of this many cells in a row and a column, set off by stronger lines. */
export const GRID_CLUSTER = 2;
/** How strongly the lines between the cells of a cluster show against the lines round it. */
const CELL_STRENGTH = 0.5;
const LINE_SPACING = 32;
/** The closest two grid lines may get on screen (CSS px) before the finer level is gone. */
export const GRID_MIN_SCREEN = 12;

/** One level of the grid: its spacing in board units and how strongly it is drawn (0 to 1). */
export interface GridLevel {
	spacing: number;
	alpha: number;
}

/**
 * The grid levels to draw at a zoom (R-032). The main level always stays 2 to 4 times the
 * minimum spacing apart on screen; zooming out drops every other line, zooming in adds finer
 * ones, and the next finer level (half the spacing) fades in as the main one grows. Spacings
 * are the base raster times a power of two, so each level is a subset of the finer ones and
 * objects that sit on a line keep sitting on one.
 */
export function gridLevels(kind: Background, scale: number): GridLevel[] {
	if (kind === "plain") return [];
	const base =
		kind === "lines" ? LINE_SPACING : kind === "grid" ? GRID_SPACING : SPACING;
	const k = Math.ceil(Math.log2((GRID_MIN_SCREEN * 2) / (base * scale)));
	const main = base * 2 ** k;
	const alpha = (main * scale) / 2 / GRID_MIN_SCREEN - 1;
	const levels: GridLevel[] = [{ spacing: main, alpha: 1 }];
	if (alpha > 0.01)
		levels.push({ spacing: main / 2, alpha: Math.min(1, alpha) });
	return levels;
}

/** The spacing of the cluster lines of the grid at a zoom (every few lines of the main level), else null. */
export function clusterSpacing(kind: Background, scale: number): number | null {
	if (kind !== "grid") return null;
	return gridLevels(kind, scale)[0].spacing * GRID_CLUSTER;
}

/**
 * The repeat period of the background pattern in board units at `scale`: one full cluster
 * for grid, one main spacing for dots/lines, and 0 for plain.
 */
export function backgroundPeriod(kind: Background, scale: number): number {
	const levels = gridLevels(kind, scale);
	if (levels.length === 0) return 0;
	return kind === "grid" ? levels[0].spacing * GRID_CLUSTER : levels[0].spacing;
}

/**
 * Extra CSS px added to the background canvas beyond the viewport so a 1-period modular pan
 * translation in [-periodPx, 0] always covers the whole screen without repainting.
 */
export function backgroundPad(kind: Background): { px: number; py: number } {
	if (kind === "plain") return { px: 0, py: 0 };
	const base = GRID_MIN_SCREEN * 4 + 4;
	if (kind === "lines") return { px: 0, py: base };
	if (kind === "dots") return { px: base, py: base };
	const grid = GRID_MIN_SCREEN * 4 * GRID_CLUSTER + 4;
	return { px: grid, py: grid };
}

/**
 * Maps a viewport world origin coordinate (`viewport.x` or `viewport.y`) into a
 * device-pixel-snapped CSS translation in `[-period * scale, 0]`, eliminating per-frame
 * canvas repaints during panning with zero cumulative drift.
 */
export function backgroundPanOffset(
	origin: number,
	scale: number,
	period: number,
	dpr: number,
): number {
	const periodPx = period * scale;
	if (periodPx <= 0) return 0;
	const offset = -origin * scale;
	const m = ((offset % periodPx) + periodPx) % periodPx;
	const neg = m === 0 ? 0 : m - periodPx;
	return Math.round(neg * dpr) / dpr + 0;
}

/** The multiples of `spacing` in [from, to], each computed from its index so nothing drifts. */
export function gridPositions(
	spacing: number,
	from: number,
	to: number,
): number[] {
	const out: number[] = [];
	for (
		let i = Math.ceil(from / spacing - 1e-9);
		i * spacing <= to + spacing * 1e-9;
		i++
	) {
		out.push(i * spacing + 0); // + 0 turns -0 into 0
	}
	return out;
}

/**
 * Reusable 1-row scratch canvas for fast O(W + H) dot-grid painting when many dots are visible.
 */
let dotRow: HTMLCanvasElement | null = null;

function drawDotsRow(
	ctx: CanvasRenderingContext2D,
	xs: number[],
	ys: number[],
	sx: (wx: number) => number,
	sy: (wy: number) => number,
	w: number,
	dpr: number,
	r: number,
	color: string,
): boolean {
	if (
		xs.length * ys.length <= 256 ||
		ys.length <= 1 ||
		typeof ctx.drawImage !== "function" ||
		typeof document === "undefined"
	)
		return false;
	const pxW = Math.ceil(w * dpr + r);
	const rowH = Math.ceil(r * 2) + 4;
	if (pxW <= 0 || pxW > 8192) return false;
	dotRow ??= document.createElement("canvas");
	if (dotRow.width !== pxW || dotRow.height !== rowH) {
		dotRow.width = pxW;
		dotRow.height = rowH;
	}
	const rctx = dotRow.getContext("2d");
	if (!rctx) return false;
	const cy = Math.floor(rowH / 2) + 0.5;
	rctx.clearRect(0, 0, pxW, rowH);
	rctx.fillStyle = color;
	rctx.beginPath();
	for (const gx of xs) {
		const x = sx(gx);
		rctx.moveTo(x + r, cy);
		rctx.arc(x, cy, r, 0, Math.PI * 2);
	}
	rctx.fill();
	for (const gy of ys) ctx.drawImage(dotRow, 0, sy(gy) - cy);
	return true;
}

/**
 * Draws the grid on the background layer (or canvas), snapping lines to the device pixel grid
 * so they stay crisp and never drift against elements. `dpr` is the pixel ratio; `w` and `h`
 * are the size in CSS px.
 */
export function drawBackground(
	ctx: CanvasRenderingContext2D,
	kind: Background,
	viewport: Viewport,
	w: number,
	h: number,
	dpr: number,
	color: string,
	/** The colour of the cluster lines of the grid; the cell lines' colour if left out. */
	clusterColor: string = color,
): void {
	const levels = gridLevels(kind, viewport.scale);
	if (levels.length === 0) return;
	const { x, y, scale } = viewport;
	const sx = (wx: number) => Math.round((wx - x) * scale * dpr) + 0.5;
	const sy = (wy: number) => Math.round((wy - y) * scale * dpr) + 0.5;
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineWidth = Math.max(1, Math.round(dpr));
	// Finest level first, so the main level is painted on top at full strength.
	for (const { spacing, alpha } of levels.toReversed()) {
		const xs = gridPositions(spacing, x, x + w / scale);
		const ys = gridPositions(spacing, y, y + h / scale);
		// On the grid the cells are lighter than the clusters drawn over them below.
		ctx.globalAlpha = kind === "grid" ? alpha * CELL_STRENGTH : alpha;
		if (kind === "dots") {
			const r = 1.5 * dpr;
			if (!drawDotsRow(ctx, xs, ys, sx, sy, w, dpr, r, color)) {
				ctx.beginPath();
				for (const gx of xs) {
					for (const gy of ys) {
						ctx.moveTo(sx(gx) + r, sy(gy));
						ctx.arc(sx(gx), sy(gy), r, 0, Math.PI * 2);
					}
				}
				ctx.fill();
			}
			continue;
		}
		ctx.beginPath();
		if (kind === "grid") {
			for (const gx of xs) {
				ctx.moveTo(sx(gx), 0);
				ctx.lineTo(sx(gx), h * dpr);
			}
		}
		for (const gy of ys) {
			ctx.moveTo(0, sy(gy));
			ctx.lineTo(w * dpr, sy(gy));
		}
		ctx.stroke();
	}
	const cluster = clusterSpacing(kind, scale);
	if (cluster) {
		// Darker than the cells, but as thin: a graph is drawn along these lines (R-032).
		ctx.globalAlpha = 1;
		ctx.strokeStyle = clusterColor;
		ctx.lineWidth = Math.max(1, Math.round(dpr));
		ctx.beginPath();
		for (const gx of gridPositions(cluster, x, x + w / scale)) {
			ctx.moveTo(sx(gx), 0);
			ctx.lineTo(sx(gx), h * dpr);
		}
		for (const gy of gridPositions(cluster, y, y + h / scale)) {
			ctx.moveTo(0, sy(gy));
			ctx.lineTo(w * dpr, sy(gy));
		}
		ctx.stroke();
	}
	ctx.restore();
}
