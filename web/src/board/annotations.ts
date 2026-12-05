/** What is written on an object goes where the object goes (R-163). */
import type { Board, Stroke } from "./board";
import { hasInside, isBlockKind } from "./shapes";
import { centerOf, elementCorners, geomBox, rotatePoint } from "./transform";

/** Pictures, sheets and closed figures; freehand strokes, lines, curves and texts take nothing. */
export function takesAnnotations(el: Stroke): boolean {
	if (isBlockKind(el.kind)) return true;
	const kind = el.kind ?? "stroke";
	if (kind === "stroke" || kind === "line" || kind === "text") return false;
	return hasInside(kind);
}

/** Whether `el` is drawn above `host` and more than half of its box lies on it. */
function liesOn(el: Stroke, host: Stroke): boolean {
	if (el.z < host.z || (el.z === host.z && el.id <= host.id)) return false;
	// In the host's own frame, where a turned host is upright.
	const pivot = centerOf(host);
	const local = elementCorners(el).map((p) =>
		rotatePoint(p, pivot, -(host.rot ?? 0)),
	);
	const xs = local.map((p) => p[0]);
	const ys = local.map((p) => p[1]);
	// The line's own width, so a perfectly straight stroke has an area too.
	const pad = Math.max(el.size / 2, 0.5);
	const minX = Math.min(...xs) - pad;
	const maxX = Math.max(...xs) + pad;
	const minY = Math.min(...ys) - pad;
	const maxY = Math.max(...ys) + pad;
	const b = geomBox(host);
	const w = Math.min(maxX, b.maxX) - Math.max(minX, b.minX);
	const h = Math.min(maxY, b.maxY) - Math.max(minY, b.minY);
	return w > 0 && h > 0 && w * h > ((maxX - minX) * (maxY - minY)) / 2;
}

/**
 * The ids of everything written on the given elements, and on what is written on them. Worked out
 * from where things are now: nothing about it is stored. The given elements are not listed.
 */
export function annotationsOf(board: Board, hosts: Stroke[]): string[] {
	const seen = new Set(hosts.map((s) => s.id));
	const found: string[] = [];
	const queue = hosts.filter(takesAnnotations);
	for (let host = queue.pop(); host; host = queue.pop()) {
		const b = geomBox(host);
		// A turned host reaches beyond its upright box, by less than its diagonal.
		const reach = host.rot ? Math.hypot(b.maxX - b.minX, b.maxY - b.minY) : 0;
		const around = {
			minX: b.minX - reach,
			minY: b.minY - reach,
			maxX: b.maxX + reach,
			maxY: b.maxY + reach,
		};
		for (const el of board.queryRect(around)) {
			if (seen.has(el.id) || !liesOn(el, host)) continue;
			seen.add(el.id);
			found.push(el.id);
			if (takesAnnotations(el)) queue.push(el);
		}
	}
	return found;
}
