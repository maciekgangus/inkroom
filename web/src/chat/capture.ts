import type { Stroke } from "../board/board";
import { renderRegion } from "../board/export";
import type { ImageCache } from "../board/image-cache";
import { worldBounds } from "../board/transform";
import type { Rect } from "../board/viewport";
import type { Place, Shot } from "./scene-compile";

/** What the server takes: at most this many pixels on a side and bytes in the picture. */
const MAX_SIDE = 1600;
const MAX_URL = 5_000_000;
const PAD = 16;

/** Elements within a region as a picture on white, in the order the board draws them. */
function picture(
	strokes: Stroke[],
	region: Rect,
	images: ImageCache | null,
): string {
	const canvas = renderRegion(strokes, region, "plain", images, {
		maxSide: MAX_SIDE,
	});
	const png = canvas.toDataURL("image/png");
	// A photo can be too heavy as PNG.
	return png.length <= MAX_URL ? png : canvas.toDataURL("image/jpeg", 0.85);
}

const meets = (a: Rect, b: Rect) =>
	a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;

/** A region of the board, with where it is and what it shows (R-157). */
export function captureRegion(
	strokes: Stroke[],
	region: Rect,
	images: ImageCache | null,
): Shot {
	const shown = strokes.filter((s) => meets(worldBounds(s), region));
	return {
		image: picture(strokes, region, images),
		place: placeOf(region, shown),
	};
}

/** The selected elements alone. */
export function captureSelection(
	all: Stroke[],
	selected: Stroke[],
	bounds: Rect | null,
	images: ImageCache | null,
): Shot | null {
	if (!bounds || selected.length === 0) return null;
	const ids = new Set(selected.map((s) => s.id));
	const region = {
		minX: bounds.minX - PAD,
		minY: bounds.minY - PAD,
		maxX: bounds.maxX + PAD,
		maxY: bounds.maxY + PAD,
	};
	return {
		image: picture(
			all.filter((s) => ids.has(s.id)),
			region,
			images,
		),
		place: placeOf(region, selected),
	};
}

/**
 * The place of a picture of `region` showing `els`: the task they show when every one of them
 * that has a task shares it, and the first of them to follow when it moves.
 */
export function placeOf(region: Rect, els: Stroke[]): Place {
	const place: Place = {
		x: region.minX,
		y: region.minY,
		w: region.maxX - region.minX,
		h: region.maxY - region.minY,
	};
	const tasks = new Set(els.flatMap((e) => (e.task ? [e.task] : [])));
	if (tasks.size === 1) place.task = [...tasks][0];
	const first = els[0];
	if (first)
		place.ref = { id: first.id, x: first.points[0][0], y: first.points[0][1] };
	return place;
}
