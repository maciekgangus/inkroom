import type { Stroke } from "./board";

/** The heads a line can have (R-156); a line without `arrow` has none. */
export type Arrow = "end" | "both";
export const ARROWS: Arrow[] = ["end", "both"];

/** Half the angle between the two wings of a head. */
const WING = (28 * Math.PI) / 180;

/** How long the wings of a line's heads are: they grow with its width, up to a part of the line. */
export function headLength(s: Stroke): number {
	const [a, b] = s.points;
	const len = b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0;
	return Math.min(6 + s.size * 3, len * 0.45);
}

/** One head at `tip`, pointing away from `from`: wing, tip, wing. */
function head(
	tip: [number, number],
	from: [number, number],
	l: number,
): [number, number][] {
	const back = Math.atan2(from[1] - tip[1], from[0] - tip[0]);
	const wing = (t: number): [number, number] => [
		tip[0] + Math.cos(t) * l,
		tip[1] + Math.sin(t) * l,
	];
	return [wing(back - WING), tip, wing(back + WING)];
}

/** The heads of a line as open polylines (in its unturned geometry), drawn with its own pen. */
export function arrowHeads(s: Stroke): [number, number][][] {
	if (s.kind !== "line" || !s.arrow || s.points.length < 2) return [];
	const a: [number, number] = [s.points[0][0], s.points[0][1]];
	const b: [number, number] = [s.points[1][0], s.points[1][1]];
	const l = headLength(s);
	if (l <= 0) return [];
	const out = [head(b, a, l)];
	if (s.arrow === "both") out.push(head(a, b, l));
	return out;
}
