import type { Stroke } from "../board/board";
import { renderRegion } from "../board/export";
import type { ImageCache } from "../board/image-cache";
import type { Rect } from "../board/viewport";

/** What the server takes: at most this many pixels on a side and bytes in the picture. */
const MAX_SIDE = 1600;
const MAX_URL = 5_000_000;
const PAD = 16;

/** Elements within a region as a picture on white, in the order the board draws them. */
export function captureRegion(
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

/** The selected elements alone. */
export function captureSelection(
	all: Stroke[],
	selected: Stroke[],
	bounds: Rect | null,
	images: ImageCache | null,
): string | null {
	if (!bounds || selected.length === 0) return null;
	const ids = new Set(selected.map((s) => s.id));
	return captureRegion(
		all.filter((s) => ids.has(s.id)),
		{
			minX: bounds.minX - PAD,
			minY: bounds.minY - PAD,
			maxX: bounds.maxX + PAD,
			maxY: bounds.maxY + PAD,
		},
		images,
	);
}
