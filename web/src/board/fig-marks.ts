/**
 * Points, letters and segments on a flat figure (R-158, ADR 0056): kept in the element as
 * references to the figure (a vertex, a part of a side or of an arc, the centre, a place inside
 * its box) and worked out again from it, so they follow every change. Pure functions, no canvas.
 */
import type { ElementKind, Stroke } from "./board";
import { clamp } from "./clamp";
import { distToSegment } from "./hit";
import { outlineOf } from "./shape-parts";
import { pointInPolygon } from "./shapes";
import { centerOf, geomBox, rotatePoint, toLocal } from "./transform";

type Vec = [number, number];

export type MarkOn =
	| { v: number }
	| { e: number; t: number }
	| { o: 1 }
	| { in: [number, number] }
	/** The foot of the perpendicular from a place onto the line of a side. */
	| { foot: [string, number] }
	/** Where the bisector of a vertex's angle leaves the figure. */
	| { bis: number }
	/** Where the perpendicular bisector of a side leaves the figure. */
	| { nor: number }
	/** Across the centre of a round figure from another place. */
	| { opp: string }
	/** An end of the tangent at a place of an arc. */
	| { tan: [string, 1 | -1] }
	/** Where two lines cross: segments by their ids, sides as "e0", "e1"... */
	| { x: [string, string] };

export type Mark = { id: string; color?: string } & (
	| { kind: "pt"; on: MarkOn; name: string }
	| {
			kind: "seg";
			a: string;
			b: string;
			dashed?: boolean;
			label?: string;
			/** The strokes across it that mark equal lengths. */
			ticks?: 1 | 2 | 3;
	  }
	| {
			kind: "ang";
			/** An arm, the vertex, the other arm. */
			p: [string, string, string];
			name: string;
			/** Two arcs: an angle equal to another one. */
			double?: boolean;
			/** The segment it was constructed with: it goes with it. */
			of?: string;
	  }
);

export const MAX_MARKS = 64;
const MAX_NAME = 6;
const MAX_ID = 40;
const MAX_COLOR = 32;
/** The size of a letter and how far it stands from its place, in board units. */
export const MARK_PX = 16;
const LABEL_GAP = 14;
/** Ids that would be read as a vertex, the centre or a side. */
const RESERVED = /^(o|[ve]\d+)$/;
/** How far a tangent reaches on each side of its place: within the room of the letters. */
const TANGENT_HALF = 60;
const ARC = 22;
const ARC_STEP = 8;

const POLYGONS: ElementKind[] = [
	"rect",
	"trapezoid",
	"rhombus",
	"parallelogram",
	"triangle",
	"righttriangle",
	"righttrapezoid",
	"pentagon",
	"hexagon",
	"octagon",
	"star",
];

export interface Edge {
	/** The place at a part `t` (0 to 1) of the side or arc. */
	at(t: number): Vec;
	straight: boolean;
}

/** A figure before the element's turn. */
export interface Figure {
	corners: Vec[];
	edges: Edge[];
	/** The centre of a round shape that is not one of its corners. */
	centre: Vec | null;
	/** The ellipse its arc is a part of, or null for a polygon. */
	axes: { c: Vec; rx: number; ry: number } | null;
}

const lerp = (a: Vec, b: Vec, t: number): Vec => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
];
const side = (a: Vec, b: Vec): Edge => ({
	at: (t) => lerp(a, b, t),
	straight: true,
});
const curve = (at: (t: number) => Vec): Edge => ({ at, straight: false });
const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const round = (centre: Vec, rx: number, ry: number): Figure => ({
	corners: [],
	// Counterclockwise as seen, from the rightmost place.
	edges: [
		curve((t) => [
			centre[0] + rx * Math.cos(-2 * Math.PI * t),
			centre[1] + ry * Math.sin(-2 * Math.PI * t),
		]),
	],
	centre,
	axes: { c: centre, rx, ry },
});

/** The figure of an element, or null if it can have no marks. */
export function figureOf(el: Stroke): Figure | null {
	const [a, b] = el.points;
	const kind = el.kind;
	if (!a || !b || !kind) return null;
	if (kind === "circle") {
		const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
		return round([a[0], a[1]], r, r);
	}
	const x0 = Math.min(a[0], b[0]);
	const x1 = Math.max(a[0], b[0]);
	const y0 = Math.min(a[1], b[1]);
	const y1 = Math.max(a[1], b[1]);
	const cx = (x0 + x1) / 2;
	if (kind === "ellipse")
		return round([cx, (y0 + y1) / 2], (x1 - x0) / 2, (y1 - y0) / 2);
	// The same turning over as the drag gives the shape itself (R-033).
	const flip = ([x, y]: Vec): Vec => [
		b[0] < a[0] ? x0 + x1 - x : x,
		b[1] < a[1] ? y0 + y1 - y : y,
	];
	if (kind === "semicircle") {
		const l = flip([x0, y1]);
		const r = flip([x1, y1]);
		return {
			corners: [l, r],
			edges: [
				side(l, r),
				curve((t) => {
					const q = Math.PI * (2 - t);
					return flip([
						cx + ((x1 - x0) / 2) * Math.cos(q),
						y1 + (y1 - y0) * Math.sin(q),
					]);
				}),
			],
			centre: flip([cx, y1]),
			axes: { c: flip([cx, y1]), rx: (x1 - x0) / 2, ry: y1 - y0 },
		};
	}
	if (kind === "quadrant") {
		const o = flip([x0, y1]);
		const r = flip([x1, y1]);
		const u = flip([x0, y0]);
		return {
			corners: [o, r, u],
			edges: [
				side(o, r),
				curve((t) => {
					const q = (-Math.PI / 2) * t;
					return flip([
						x0 + (x1 - x0) * Math.cos(q),
						y1 + (y1 - y0) * Math.sin(q),
					]);
				}),
				side(u, o),
			],
			centre: null,
			axes: { c: o, rx: x1 - x0, ry: y1 - y0 },
		};
	}
	if (!POLYGONS.includes(kind)) return null;
	const corners = outlineOf(kind, [a[0], a[1]], [b[0], b[1]], el.adj, el.verts);
	if (!corners) return null;
	return {
		corners,
		edges: corners.map((p, i) => side(p, corners[(i + 1) % corners.length])),
		centre: null,
		axes: null,
	};
}

// ---------- the stored list ----------

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const isIndex = (v: unknown): v is number =>
	Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;
const isPart = (v: unknown): v is number =>
	typeof v === "number" && v >= 0 && v <= 1;
const isText = (v: unknown, max: number): v is string =>
	typeof v === "string" && v.length <= max;
const isRef = (v: unknown): v is string => isText(v, MAX_ID) && v !== "";

function cleanOn(v: unknown): MarkOn | null {
	if (!isObject(v)) return null;
	if (v.v !== undefined) return isIndex(v.v) ? { v: v.v } : null;
	if (v.e !== undefined)
		return isIndex(v.e) && isPart(v.t) ? { e: v.e, t: v.t } : null;
	if (v.o !== undefined) return v.o === 1 ? { o: 1 } : null;
	if (v.foot !== undefined) {
		const f = v.foot;
		return Array.isArray(f) && isRef(f[0]) && isIndex(f[1])
			? { foot: [f[0], f[1]] }
			: null;
	}
	if (v.bis !== undefined) return isIndex(v.bis) ? { bis: v.bis } : null;
	if (v.nor !== undefined) return isIndex(v.nor) ? { nor: v.nor } : null;
	if (v.opp !== undefined) return isRef(v.opp) ? { opp: v.opp } : null;
	if (v.tan !== undefined) {
		const t = v.tan;
		return Array.isArray(t) && isRef(t[0]) && (t[1] === 1 || t[1] === -1)
			? { tan: [t[0], t[1]] }
			: null;
	}
	if (v.x !== undefined) {
		const x = v.x;
		return Array.isArray(x) && x.length === 2 && x.every(isRef)
			? { x: [x[0], x[1]] }
			: null;
	}
	const p = v.in;
	return Array.isArray(p) && p.length === 2 && p.every(isPart)
		? { in: [p[0], p[1]] }
		: null;
}

function cleanMark(v: unknown): Mark | null {
	if (!isObject(v) || !isText(v.id, MAX_ID) || !v.id || RESERVED.test(v.id))
		return null;
	const base = {
		id: v.id,
		...(isText(v.color, MAX_COLOR) ? { color: v.color } : {}),
	};
	if (v.kind === "pt") {
		const on = cleanOn(v.on);
		return on && isText(v.name, MAX_NAME)
			? { ...base, kind: "pt", on, name: v.name }
			: null;
	}
	if (v.kind === "ang") {
		const p = v.p;
		return Array.isArray(p) &&
			p.length === 3 &&
			p.every(isRef) &&
			isText(v.name, MAX_NAME)
			? {
					...base,
					kind: "ang",
					p: [p[0], p[1], p[2]],
					name: v.name,
					...(v.double === true ? { double: true } : {}),
					...(isRef(v.of) ? { of: v.of } : {}),
				}
			: null;
	}
	if (v.kind !== "seg" || !isRef(v.a) || !isRef(v.b)) return null;
	return {
		...base,
		kind: "seg",
		a: v.a,
		b: v.b,
		...(v.dashed === true ? { dashed: true } : {}),
		...(isText(v.label, MAX_NAME) && v.label ? { label: v.label } : {}),
		...(v.ticks === 1 || v.ticks === 2 || v.ticks === 3
			? { ticks: v.ticks }
			: {}),
	};
}

/** The well formed entries of a list that came from outside (the clipboard, another client). */
export function sanitizeMarks(raw: unknown): Mark[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const out: Mark[] = [];
	for (const v of raw.slice(0, MAX_MARKS)) {
		const m = cleanMark(v);
		if (!m || seen.has(m.id)) continue;
		seen.add(m.id);
		out.push(m);
	}
	return out;
}

/** The foot of the perpendicular from `p` onto the line through `a` and `b`, and its part of it. */
export function project(p: Vec, a: Vec, b: Vec): { pos: Vec; t: number } {
	const l2 = dist(a, b) ** 2;
	const t = l2
		? ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2
		: 0;
	return { pos: lerp(a, b, t), t };
}

/** Where the lines through `a b` and `c d` cross, as parts of both; null for parallels. */
function crossing(a: Vec, b: Vec, c: Vec, d: Vec) {
	const r: Vec = [b[0] - a[0], b[1] - a[1]];
	const q: Vec = [d[0] - c[0], d[1] - c[1]];
	const det = r[0] * q[1] - r[1] * q[0];
	if (Math.abs(det) < 1e-9) return null;
	const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / det;
	const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / det;
	return { pos: lerp(a, b, t), t, u };
}

const within = (t: number) => t > -1e-6 && t < 1 + 1e-6;

const outlineSample = (fig: Figure): Vec[] =>
	fig.edges.flatMap((e) =>
		e.straight ? [e.at(0)] : Array.from({ length: 48 }, (_, i) => e.at(i / 48)),
	);

/** Where a ray from the outline of a figure, turned into it, leaves it again. */
function leaves(fig: Figure, from: Vec, dir: Vec): Vec | null {
	const outline = outlineSample(fig);
	const len = Math.hypot(dir[0], dir[1]);
	if (!len) return null;
	const u: Vec = [dir[0] / len, dir[1] / len];
	const inward = pointInPolygon(
		outline,
		from[0] + u[0] * 0.5,
		from[1] + u[1] * 0.5,
	)
		? 1
		: -1;
	const to: Vec = [from[0] + inward * u[0], from[1] + inward * u[1]];
	let best: { pos: Vec; t: number } | null = null;
	for (const [i, a] of outline.entries()) {
		const c = crossing(from, to, a, outline[(i + 1) % outline.length]);
		if (c && c.t > 0.5 && within(c.u) && (!best || c.t < best.t)) best = c;
	}
	return best?.pos ?? null;
}

const unit = (from: Vec, to: Vec): Vec => {
	const d = dist(from, to) || 1;
	return [(to[0] - from[0]) / d, (to[1] - from[1]) / d];
};

/**
 * Where the references of a figure's marks lead, before the element's turn. A place may hang on
 * other marks; what hangs on itself or on something that is gone leads nowhere.
 */
export function resolver(el: Stroke, fig: Figure, marks: Mark[]) {
	const byId = new Map(marks.map((m) => [m.id, m]));
	const known = new Map<string, Vec | null>();
	const n = fig.corners.length;
	const ref = (r: string): Vec | null => {
		if (r === "o") return fig.centre;
		if (/^v\d+$/.test(r)) return fig.corners[Number(r.slice(1))] ?? null;
		const done = known.get(r);
		if (done !== undefined) return done;
		known.set(r, null); // while it is worked out: a circle of references ends here
		const m = byId.get(r);
		const p = m?.kind === "pt" ? on(m.on) : null;
		known.set(r, p);
		return p;
	};
	/** The two ends of a straight side ("e0") or of a segment. */
	const line = (id: string): [Vec, Vec] | null => {
		if (/^e\d+$/.test(id)) {
			const e = fig.edges[Number(id.slice(1))];
			return e?.straight ? [e.at(0), e.at(1)] : null;
		}
		const m = byId.get(id);
		if (m?.kind !== "seg") return null;
		const a = ref(m.a);
		const b = ref(m.b);
		return a && b ? [a, b] : null;
	};
	const on = (o: MarkOn): Vec | null => {
		if ("v" in o) return fig.corners[o.v] ?? null;
		if ("e" in o) return fig.edges[o.e]?.at(o.t) ?? null;
		if ("o" in o) return fig.centre;
		if ("foot" in o) {
			const p = ref(o.foot[0]);
			const side = line(`e${o.foot[1]}`);
			return p && side ? project(p, ...side).pos : null;
		}
		if ("bis" in o) {
			const v = fig.corners[o.bis];
			if (!v || fig.axes) return null;
			const a = unit(v, fig.corners[(o.bis + n - 1) % n]);
			const b = unit(v, fig.corners[(o.bis + 1) % n]);
			return leaves(fig, v, [a[0] + b[0], a[1] + b[1]]);
		}
		if ("nor" in o) {
			const side = line(`e${o.nor}`);
			if (!side) return null;
			const [a, b] = side;
			return leaves(fig, lerp(a, b, 0.5), [b[1] - a[1], a[0] - b[0]]);
		}
		if ("opp" in o) {
			const p = ref(o.opp);
			const c = fig.axes?.c;
			return p && c ? [2 * c[0] - p[0], 2 * c[1] - p[1]] : null;
		}
		if ("tan" in o) {
			const p = ref(o.tan[0]);
			if (!p || !fig.axes) return null;
			const { c, rx, ry } = fig.axes;
			const nx = (p[0] - c[0]) / (rx * rx || 1);
			const ny = (p[1] - c[1]) / (ry * ry || 1);
			const d = Math.hypot(nx, ny);
			if (!d) return null;
			const k = (o.tan[1] * TANGENT_HALF) / d;
			return [p[0] - ny * k, p[1] + nx * k];
		}
		if ("x" in o) {
			const a = line(o.x[0]);
			const b = line(o.x[1]);
			const c = a && b && crossing(...a, ...b);
			return c && within(c.t) && within(c.u) ? c.pos : null;
		}
		const box = geomBox(el);
		return [
			box.minX + o.in[0] * (box.maxX - box.minX),
			box.minY + o.in[1] * (box.maxY - box.minY),
		];
	};
	return { ref, on, line };
}

/** The marks of an element that its figure can show. */
export function marksOf(el: Stroke): Mark[] {
	if (!el.marks) return [];
	const fig = figureOf(el);
	if (!fig) return [];
	const all = sanitizeMarks(el.marks);
	const at = resolver(el, fig, all);
	return all.filter((m) => {
		if (m.kind === "pt") return !!at.ref(m.id);
		if (m.kind === "seg") return !!at.line(m.id);
		return m.p.every((r) => at.ref(r));
	});
}

// ---------- where things are on the board ----------

export interface Layout {
	points: {
		id: string;
		name: string;
		color?: string;
		/** Without a dot of its own: on a corner, in the centre or the end of a tangent. */
		fixed: boolean;
		pos: Vec;
		labelAt: Vec;
	}[];
	segments: {
		id: string;
		a: Vec;
		b: Vec;
		color?: string;
		dashed: boolean;
		label?: string;
		ticks: number;
		labelAt: Vec;
	}[];
	angles: {
		id: string;
		at: Vec;
		/** The direction of the first arm and the turn to the other one, the shorter way. */
		from: number;
		sweep: number;
		r: number;
		degrees: number;
		right: boolean;
		double: boolean;
		name: string;
		color?: string;
		labelAt: Vec;
	}[];
	/** A side drawn on, dashed, to the foot of a perpendicular outside it. */
	extensions: [Vec, Vec][];
}

const turned = (el: Stroke, p: Vec): Vec =>
	el.rot ? rotatePoint(p, centerOf(el), el.rot) : p;

/** A point that only holds an end of a line: it has no letter and no dot. */
const isHelper = (m: Mark): boolean =>
	m.kind === "pt" && !m.name && ("nor" in m.on || "tan" in m.on);

/** Where a letter stands: outward from the middle of the figure, up and right in the middle. */
function labelPlace(el: Stroke, p: Vec, on: MarkOn): Vec {
	const c = centerOf(el);
	const dx = p[0] - c[0];
	const dy = p[1] - c[1];
	const d = Math.hypot(dx, dy);
	const [ux, uy] =
		"in" in on || "o" in on || "x" in on || d < 1e-6
			? [0.7, -0.7]
			: [dx / d, dy / d];
	const q = turned(el, p);
	const r = el.rot ?? 0;
	return [
		q[0] + LABEL_GAP * (ux * Math.cos(r) - uy * Math.sin(r)),
		q[1] + LABEL_GAP * (ux * Math.sin(r) + uy * Math.cos(r)),
	];
}

/** The turn from one direction to another, the shorter way: between -π and π. */
const turn = (from: number, to: number): number =>
	Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Whether a direction lies within an angle. */
export const inSweep = (from: number, sweep: number, dir: number): boolean => {
	const d = turn(from + sweep / 2, dir);
	return Math.abs(d) <= Math.abs(sweep) / 2 + 1e-6;
};

/** Everything a figure's marks draw, in board coordinates. */
export function layoutOf(el: Stroke): Layout {
	const out: Layout = { points: [], segments: [], angles: [], extensions: [] };
	const fig = figureOf(el);
	if (!fig) return out;
	const marks = marksOf(el);
	const at = resolver(el, fig, marks);
	const place = (r: string) => turned(el, at.ref(r) as Vec);
	for (const m of marks) {
		if (m.kind === "pt") {
			const p = at.ref(m.id) as Vec;
			out.points.push({
				id: m.id,
				name: m.name,
				color: m.color,
				fixed: "v" in m.on || "o" in m.on || isHelper(m),
				pos: turned(el, p),
				labelAt: labelPlace(el, p, m.on),
			});
			if ("foot" in m.on) {
				const side = at.line(`e${m.on.foot[1]}`) as [Vec, Vec];
				const { t } = project(p, ...side);
				if (!within(t))
					out.extensions.push([turned(el, side[t < 0 ? 0 : 1]), turned(el, p)]);
			}
		} else if (m.kind === "seg") {
			const a = place(m.a);
			const b = place(m.b);
			const len = dist(a, b) || 1;
			const mid = lerp(a, b, 0.5);
			out.segments.push({
				id: m.id,
				a,
				b,
				color: m.color,
				dashed: !!m.dashed,
				label: m.label,
				ticks: m.ticks ?? 0,
				labelAt: [
					mid[0] + (LABEL_GAP * 0.8 * (b[1] - a[1])) / len,
					mid[1] - (LABEL_GAP * 0.8 * (b[0] - a[0])) / len,
				],
			});
		} else {
			const [a, v, b] = m.p.map(place);
			const from = Math.atan2(a[1] - v[1], a[0] - v[0]);
			const sweep = turn(from, Math.atan2(b[1] - v[1], b[0] - v[0]));
			const degrees = (Math.abs(sweep) * 180) / Math.PI;
			const mid = from + sweep / 2;
			// An angle that lies over another one at the same vertex is drawn further out.
			const over = out.angles.filter(
				(q) =>
					dist(q.at, v) < 0.5 &&
					(inSweep(q.from, q.sweep * 0.98, mid) ||
						inSweep(from, sweep * 0.98, q.from + q.sweep / 2)),
			).length;
			const r =
				Math.min(ARC, 0.4 * Math.min(dist(a, v), dist(b, v))) + over * ARC_STEP;
			const gap = r + LABEL_GAP * 0.8;
			out.angles.push({
				id: m.id,
				at: v,
				from,
				sweep,
				r,
				degrees,
				right: Math.abs(degrees - 90) < 0.5,
				double: !!m.double,
				name: m.name,
				color: m.color,
				labelAt: [v[0] + gap * Math.cos(mid), v[1] + gap * Math.sin(mid)],
			});
		}
	}
	return out;
}

// ---------- snapping ----------

export interface Target {
	/** Set when there is something to join already: a vertex, the centre or a point. */
	ref?: string;
	on: MarkOn;
	/** Where it is on the board. */
	pos: Vec;
	/** For a snapped part of a straight side: how it divides it. */
	ratio?: string;
}

const FRACTIONS: [number, string][] = [
	[1 / 2, "1 : 1"],
	[1 / 3, "1 : 2"],
	[2 / 3, "2 : 1"],
	[1 / 4, "1 : 3"],
	[3 / 4, "3 : 1"],
];
const CURVE_STEPS = 360;

/** The part of an edge nearest to a point. */
function nearestOn(edge: Edge, p: Vec): { t: number; d: number } {
	if (edge.straight) {
		const a = edge.at(0);
		const b = edge.at(1);
		const l2 = dist(a, b) ** 2;
		const t = l2
			? clamp(
					((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2,
					0,
					1,
				)
			: 0;
		return { t, d: distToSegment(p[0], p[1], a[0], a[1], b[0], b[1]) };
	}
	let best = { t: 0, d: Number.POSITIVE_INFINITY };
	for (let i = 0; i <= CURVE_STEPS; i++) {
		const t = i / CURVE_STEPS;
		const d = dist(edge.at(t), p);
		if (d < best.d) best = { t, d };
	}
	return best;
}

/** The places where a segment crosses another one or a side, before the element's turn. */
function crossings(el: Stroke, fig: Figure, marks: Mark[]): Target[] {
	const at = resolver(el, fig, marks);
	const segs = marks.filter((m) => m.kind === "seg").map((m) => m.id);
	const sides = fig.edges.flatMap((e, i) => (e.straight ? [`e${i}`] : []));
	const out: Target[] = [];
	for (const [i, one] of segs.entries())
		for (const other of [...segs.slice(i + 1), ...sides]) {
			const a = at.line(one);
			const b = at.line(other);
			const c = a && b && crossing(...a, ...b);
			if (c && within(c.t) && within(c.u))
				out.push({ on: { x: [one, other] }, pos: c.pos });
		}
	return out;
}

/**
 * What a press at a board position takes: a point, a vertex or the centre within `radius`, else a
 * crossing of lines, else a side or an arc (drawn to its half, thirds and quarters), else the inside of the figure.
 */
export function snapAt(el: Stroke, at: Vec, radius: number): Target | null {
	const fig = figureOf(el);
	if (!fig) return null;
	const p = toLocal(el, at);
	const marks = marksOf(el);
	const place = resolver(el, fig, marks);
	const places: Target[] = [];
	for (const m of marks)
		if (m.kind === "pt" && !("v" in m.on) && !("o" in m.on) && !isHelper(m))
			places.push({ ref: m.id, on: m.on, pos: place.ref(m.id) as Vec });
	fig.corners.forEach((c, i) => {
		places.push({ ref: `v${i}`, on: { v: i }, pos: c });
	});
	if (fig.centre) places.push({ ref: "o", on: { o: 1 }, pos: fig.centre });
	const done = (t: Target): Target => ({ ...t, pos: turned(el, t.pos) });
	const closest = (list: Target[]) => {
		let near: Target | null = null;
		for (const t of list)
			if (
				dist(t.pos, p) <= radius &&
				(!near || dist(t.pos, p) < dist(near.pos, p))
			)
				near = t;
		return near;
	};
	const near = closest(places) ?? closest(crossings(el, fig, marks));
	if (near) return done(near);
	let best: { e: number; t: number; d: number } | null = null;
	for (const [e, edge] of fig.edges.entries()) {
		const n = nearestOn(edge, p);
		if (n.d <= radius && (!best || n.d < best.d)) best = { e, ...n };
	}
	if (best) {
		const edge = fig.edges[best.e];
		let { t } = best;
		let ratio: string | undefined;
		let reach = radius;
		for (const [f, name] of FRACTIONS) {
			const d = dist(edge.at(f), edge.at(best.t));
			if (d < reach) {
				reach = d;
				t = f;
				ratio = edge.straight ? name : undefined;
			}
		}
		return done({
			on: { e: best.e, t },
			pos: edge.at(t),
			...(ratio ? { ratio } : {}),
		});
	}
	if (!pointInPolygon(outlineSample(fig), p[0], p[1])) return null;
	const box = geomBox(el);
	return done({
		on: {
			in: [
				clamp((p[0] - box.minX) / (box.maxX - box.minX || 1), 0, 1),
				clamp((p[1] - box.minY) / (box.maxY - box.minY || 1), 0, 1),
			],
		},
		pos: p,
	});
}

/** The places shown to be taken: the corners, the centre and the middles of the sides. */
export function snapPlaces(el: Stroke): Vec[] {
	const fig = figureOf(el);
	if (!fig) return [];
	const arcs = fig.corners.length ? [0.5] : [0, 0.25, 0.5, 0.75];
	return [
		...fig.corners,
		...(fig.centre ? [fig.centre] : []),
		...fig.edges.flatMap((e) =>
			(e.straight ? [0.5] : arcs).map((t) => e.at(t)),
		),
	].map((p) => turned(el, p));
}

/** What a press would take, in words, as on a solid. */
export function tipOf(el: Stroke, t: Target): string {
	const fig = figureOf(el);
	const marks = marksOf(el);
	const letter = (test: (on: MarkOn) => boolean): string => {
		const m = marks.find((x) => x.kind === "pt" && test(x.on));
		return m?.kind === "pt" ? m.name : "";
	};
	const corner = (i: number) => letter((on) => "v" in on && on.v === i);
	const named = (what: string, name: string) =>
		name ? `${what} ${name}` : what;
	if (t.ref === "o")
		return named(
			"Środek",
			letter((on) => "o" in on),
		);
	if (t.ref?.startsWith("v"))
		return named("Wierzchołek", corner(Number(t.ref.slice(1))));
	if (t.ref) {
		const m = marks.find((x) => x.id === t.ref);
		return named("Punkt", m?.kind === "pt" ? m.name : "");
	}
	if ("x" in t.on) return "Przecięcie";
	if (!fig || !("e" in t.on)) return "Wewnątrz figury";
	if (!fig.edges[t.on.e]?.straight)
		return fig.corners.length ? "Na łuku" : "Na okręgu";
	let a = corner(t.on.e);
	let b = corner((t.on.e + 1) % fig.corners.length);
	let ratio = t.ratio;
	// A side is called AB, not BA: its ratio is then read from the other end.
	if (a && b && a > b) {
		[a, b] = [b, a];
		ratio = ratio?.split(" : ").reverse().join(" : ");
	}
	const side = a && b ? a + b : "";
	if (ratio === "1 : 1") return `Środek ${side || "boku"}`;
	if (ratio) return `Podział ${side || "boku"} ${ratio}`;
	return `Na boku${side ? ` ${side}` : ""}`;
}

// ---------- changes ----------

const VERTEX_LETTERS = "ABCDEFGHIJKLMNPRSTUWXYZ";
const POINT_LETTERS = "PQKLMNRSTEFGH";

function freeName(marks: Mark[], letters: string): string {
	const used = new Set(marks.map((m) => (m.kind === "seg" ? "" : m.name)));
	for (const suffix of ["", "₁", "₂", "₃", "₄", "₅"])
		for (const l of letters) if (!used.has(l + suffix)) return l + suffix;
	return "";
}

/** The next free greek letter for an angle. */
export const angleName = (marks: Mark[]): string => freeName(marks, "αβγδεφθ");

export const nameFor = (marks: Mark[], on: MarkOn): string =>
	"o" in on ? "O" : freeName(marks, "v" in on ? VERTEX_LETTERS : POINT_LETTERS);

/** A new point with its name. An added one takes the colour in hand; a letter of a corner or of
    the centre stays in the ink of the figure. */
export function newPoint(
	id: string,
	on: MarkOn,
	name: string,
	color?: string,
): Mark {
	return {
		id,
		kind: "pt",
		on,
		name,
		...(color && !("v" in on) && !("o" in on) ? { color } : {}),
	};
}

/** Adds a point with the next free letter; null when the figure is full. */
export function placePoint(
	el: Stroke,
	on: MarkOn,
	newId: () => string,
	color?: string,
): { marks: Mark[]; id: string } | null {
	const marks = marksOf(el);
	if (marks.length >= MAX_MARKS) return null;
	const id = newId();
	return {
		id,
		marks: [...marks, newPoint(id, on, nameFor(marks, on), color)],
	};
}

/**
 * Joins two places with a segment, putting points where there were none; null when they are the
 * same place, are joined already or the figure is full.
 */
export function addSegment(
	el: Stroke,
	from: Target,
	to: Target,
	newId: () => string,
	color: string,
): { marks: Mark[]; id: string } | null {
	let marks = marksOf(el);
	const refs: string[] = [];
	for (const t of [from, to]) {
		if (t.ref) refs.push(t.ref);
		else {
			const r = placePoint({ ...el, marks }, t.on, newId, color);
			if (!r) return null;
			marks = r.marks;
			refs.push(r.id);
		}
	}
	const [a, b] = refs;
	const joined = marks.some(
		(m) =>
			m.kind === "seg" &&
			((m.a === a && m.b === b) || (m.a === b && m.b === a)),
	);
	if (a === b || joined || marks.length >= MAX_MARKS) return null;
	const id = newId();
	return { id, marks: [...marks, { id, kind: "seg", a, b, color }] };
}

/**
 * Writes the letters of a figure's vertices, A at the lower left and then counterclockwise, and O
 * in the centre of a round one. Letters that are there stay; hidden ones come back.
 */
export function labelVertices(el: Stroke, newId: () => string): Mark[] {
	const fig = figureOf(el);
	let marks = marksOf(el);
	if (!fig) return marks;
	const at = fig.corners.map((c) => turned(el, c));
	const n = at.length;
	let start = 0;
	let area = 0;
	at.forEach((p, i) => {
		const s = at[start];
		if (p[1] > s[1] + 1e-6 || (p[1] > s[1] - 1e-6 && p[0] < s[0])) start = i;
		const q = at[(i + 1) % n];
		area += p[0] * q[1] - q[0] * p[1];
	});
	const step = area <= 0 ? 1 : -1; // with y down, a negative area turns counterclockwise
	const places: MarkOn[] = at.map((_, k) => ({
		v: (((start + step * k) % n) + n) % n,
	}));
	if (fig.centre) places.push({ o: 1 });
	for (const on of places) {
		const same = marks.find(
			(m) =>
				m.kind === "pt" &&
				("v" in on ? "v" in m.on && m.on.v === on.v : "o" in m.on),
		);
		if (same?.kind === "pt") {
			if (!same.name) marks = renameMark(marks, same.id, nameFor(marks, on));
		} else if (marks.length < MAX_MARKS)
			marks = [
				...marks,
				{ id: newId(), kind: "pt", on, name: nameFor(marks, on) },
			];
	}
	return marks;
}

/** A name as a textbook writes it: A₁ for A1, A′ for A'. */
const written = (text: string): string =>
	text
		.trim()
		.replace(/(?<=\p{L})\d+/gu, (d) =>
			[...d].map((c) => "₀₁₂₃₄₅₆₇₈₉"[Number(c)]).join(""),
		)
		.replaceAll("''", "″")
		.replaceAll("'", "′")
		.slice(0, MAX_NAME);

/** Renames a point or an angle, or writes the label of a segment; an empty text hides it. */
export function renameMark(marks: Mark[], id: string, text: string): Mark[] {
	return marks.map((m) => {
		if (m.id !== id) return m;
		if (m.kind === "pt") return { ...m, name: written(text) };
		// A label of a segment or an angle may be a number: it keeps its digits.
		const label = text.trim().slice(0, MAX_NAME);
		if (m.kind === "ang") return { ...m, name: label };
		const { label: _, ...rest } = m;
		return label ? { ...rest, label } : rest;
	});
}

/** The marks another one refers to: without any of them it cannot be. */
function needs(m: Mark): string[] {
	if (m.kind === "seg") return [m.a, m.b];
	if (m.kind === "ang") return m.of ? [...m.p, m.of] : m.p;
	if ("foot" in m.on) return [m.on.foot[0]];
	if ("opp" in m.on) return [m.on.opp];
	if ("tan" in m.on) return [m.on.tan[0]];
	return "x" in m.on ? m.on.x : [];
}

/** Takes a mark away, with everything that hangs on it. */
export function removeMark(marks: Mark[], id: string): Mark[] {
	const gone = new Set([id]);
	let left = marks.filter((m) => m.id !== id);
	for (;;) {
		const next = left.filter((m) => !needs(m).some((r) => gone.has(r)));
		if (next.length === left.length) break;
		for (const m of left) if (!next.includes(m)) gone.add(m.id);
		left = next;
	}
	// An end of a line that is gone has nothing left to hold.
	return left.filter(
		(m) =>
			!isHelper(m) ||
			left.some((s) => s.kind === "seg" && (s.a === m.id || s.b === m.id)),
	);
}

/** The point, angle or segment drawn at a board position, if any. */
export function markAt(el: Stroke, at: Vec, radius: number): string | null {
	const { points, angles, segments } = layoutOf(el);
	const p = points.find(
		(q) =>
			(!q.fixed && dist(q.pos, at) <= radius) ||
			(q.name !== "" && dist(q.labelAt, at) <= radius),
	);
	if (p) return p.id;
	const g = angles.find(
		(q) =>
			(q.name !== "" && dist(q.labelAt, at) <= radius) ||
			(Math.abs(dist(q.at, at) - q.r) <= radius / 2 &&
				inSweep(q.from, q.sweep, Math.atan2(at[1] - q.at[1], at[0] - q.at[0]))),
	);
	if (g) return g.id;
	const s = segments.find(
		(q) =>
			distToSegment(at[0], at[1], q.a[0], q.a[1], q.b[0], q.b[1]) <= radius ||
			(q.label && dist(q.labelAt, at) <= radius),
	);
	return s?.id ?? null;
}
