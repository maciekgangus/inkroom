import type { Rect } from "./viewport";

/** The sides of an A4 sheet, in points (1/72 inch). */
export const A4_SHORT = 595.28;
export const A4_LONG = 841.89;
/** The empty edge of a sheet: 1 cm. */
export const MARGIN = 28.35;
/** Points per board unit at 100% (a board unit is a CSS pixel, 1/96 inch). */
const FULL = 0.75;
/** The smallest scale, so handwriting stays readable on paper (40%). */
const SMALLEST = 0.3;
/** Room round the content of a page, in board units. */
const PAD = 6;
/** Room round the content of the single page export, in board units. */
const SINGLE_PAD = 40;

/**
 * One page of the PDF: the board's `region` is drawn `scale` points per board unit with its top
 * left corner `margin` points from the page's top left, and nothing outside it shows.
 */
export interface PdfPage {
	width: number;
	height: number;
	scale: number;
	margin: number;
	region: Rect;
}

/** A stretch of one axis printed on one page; `cut` marks an edge that cuts through content. */
export interface Band {
	lo: number;
	hi: number;
	cutLo: boolean;
	cutHi: boolean;
}

/** The spans merged where they overlap or touch, in order. */
function merge(spans: [number, number][]): [number, number][] {
	const sorted = spans.toSorted((a, b) => a[0] - b[0]);
	const out: [number, number][] = [];
	for (const [lo, hi] of sorted) {
		const last = out[out.length - 1];
		if (last && lo <= last[1]) last[1] = Math.max(last[1], hi);
		else out.push([lo, hi]);
	}
	return out;
}

/**
 * Splits the content of one axis (the spans of the elements on it) into bands at most `length`
 * long. A band ends in an empty gap between content where it can: the widest gap once the band
 * is half full, else the last gap in it; only content longer than a band is cut through. Empty
 * stretches between bands are left out.
 */
export function splitAxis(spans: [number, number][], length: number): Band[] {
	const blocks = merge(spans);
	const out: Band[] = [];
	if (blocks.length === 0) return out;
	const end = blocks[blocks.length - 1][1];
	const slack = length * 1e-9;
	let i = 0;
	let start = blocks[0][0];
	let cutLo = false;
	for (;;) {
		const limit = start + length;
		if (end <= limit + slack) {
			out.push({ lo: start, hi: end, cutLo, cutHi: false });
			return out;
		}
		let best = -1;
		let bestFull = false;
		for (let j = i; j < blocks.length - 1 && blocks[j][1] <= limit; j++) {
			const full = blocks[j][1] >= start + length / 2;
			const wider =
				best < 0 ||
				blocks[j + 1][0] - blocks[j][1] >=
					blocks[best + 1][0] - blocks[best][1];
			if (!bestFull || (full && wider)) best = j;
			bestFull ||= full;
		}
		if (best >= 0) {
			out.push({ lo: start, hi: blocks[best][1], cutLo, cutHi: false });
			i = best + 1;
			start = blocks[i][0];
			cutLo = false;
		} else {
			out.push({ lo: start, hi: limit, cutLo, cutHi: true });
			start = limit;
			cutLo = true;
			while (blocks[i][1] <= start) i++;
		}
	}
}

function union(boxes: Rect[]): Rect {
	return {
		minX: Math.min(...boxes.map((b) => b.minX)),
		minY: Math.min(...boxes.map((b) => b.minY)),
		maxX: Math.max(...boxes.map((b) => b.maxX)),
		maxY: Math.max(...boxes.map((b) => b.maxY)),
	};
}

/**
 * The content (the elements' boxes) on A4 sheets, for printing and keeping (R-014): at 100% or
 * smaller to fit the width, never below 40%; the sheet turned to the content's shape. Content
 * wider than a sheet is split into columns, each read top to bottom before the next.
 */
export function a4Pages(boxes: Rect[]): PdfPage[] {
	if (boxes.length === 0) return [];
	const all = union(boxes);
	const landscape = all.maxX - all.minX > all.maxY - all.minY;
	const [width, height] = landscape ? [A4_LONG, A4_SHORT] : [A4_SHORT, A4_LONG];
	const fitW = width - 2 * MARGIN;
	const fitH = height - 2 * MARGIN;
	const wide = all.maxX - all.minX + 2 * PAD;
	const scale = Math.min(FULL, Math.max(SMALLEST, fitW / wide));
	const pages: PdfPage[] = [];
	const columns = splitAxis(
		boxes.map((b) => [b.minX, b.maxX]),
		fitW / scale - 2 * PAD,
	);
	for (const col of columns) {
		const inside = boxes.filter((b) => b.maxX >= col.lo && b.minX <= col.hi);
		const rows = splitAxis(
			inside.map((b) => [b.minY, b.maxY]),
			fitH / scale - 2 * PAD,
		);
		for (const row of rows) {
			pages.push({
				width,
				height,
				scale,
				margin: MARGIN,
				region: {
					minX: col.lo - (col.cutLo ? 0 : PAD),
					maxX: col.hi + (col.cutHi ? 0 : PAD),
					minY: row.lo - (row.cutLo ? 0 : PAD),
					maxY: row.hi + (row.cutHi ? 0 : PAD),
				},
			});
		}
	}
	return pages;
}

/** All the content on one page its own size, 1 point per board unit. */
export function singlePage(boxes: Rect[]): PdfPage[] {
	if (boxes.length === 0) return [];
	const all = union(boxes);
	const region = {
		minX: all.minX - SINGLE_PAD,
		minY: all.minY - SINGLE_PAD,
		maxX: all.maxX + SINGLE_PAD,
		maxY: all.maxY + SINGLE_PAD,
	};
	return [
		{
			width: region.maxX - region.minX,
			height: region.maxY - region.minY,
			scale: 1,
			margin: 0,
			region,
		},
	];
}
