import type { Point, Stroke } from "../board/board";

/** The longest id a client may give an element (the server refuses longer ones too). */
const MAX_ID = 64;
/** A live stroke is a preview of a stroke being drawn: it is not allowed to grow past this. */
export const MAX_LIVE_POINTS = 100_000;

/** A point as it travels: `[x, y, pressure]`, all finite numbers. */
export function isPoint(p: unknown): p is Point {
	return (
		Array.isArray(p) &&
		p.length >= 3 &&
		Number.isFinite(p[0]) &&
		Number.isFinite(p[1]) &&
		Number.isFinite(p[2])
	);
}

/** The usable points of a list from the network; anything else is left out. */
export function cleanPoints(list: unknown): Point[] {
	return Array.isArray(list) ? list.filter(isPoint) : [];
}

/**
 * Whether an element from the network is safe to give to the board: an id of a sane length and a
 * list of real points. Everyone in the room is not to be trusted to send what the app would.
 */
export function isSaneStroke(s: unknown): s is Stroke {
	if (typeof s !== "object" || s === null) return false;
	const { id, points } = s as { id?: unknown; points?: unknown };
	return (
		typeof id === "string" &&
		id.length > 0 &&
		id.length <= MAX_ID &&
		Array.isArray(points) &&
		points.every(isPoint)
	);
}
