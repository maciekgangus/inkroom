/**
 * Points, letters and segments on a flat figure (R-157, ADR 0054): kept in the element as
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
	| { in: [number, number] };

export type Mark = { id: string; color?: string } & (
	| { kind: "pt"; on: MarkOn; name: string }
	| { kind: "seg"; a: string; b: string; dashed?: boolean; label?: string }
);

export const MAX_MARKS = 64;
const MAX_NAME = 6;
const MAX_ID = 40;
const MAX_COLOR = 32;
/** The size of a letter and how far it stands from its place, in board units. */
export const MARK_PX = 20;
const LABEL_GAP = 17;
/** Ids that would be read as a vertex or the centre. */
const RESERVED = /^(o|v\d+)$/;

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
		};
	}
	if (!POLYGONS.includes(kind)) return null;
	const corners = outlineOf(kind, [a[0], a[1]], [b[0], b[1]], el.adj, el.verts);
	if (!corners) return null;
	return {
		corners,
		edges: corners.map((p, i) => side(p, corners[(i + 1) % corners.length])),
		centre: null,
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

function cleanOn(v: unknown): MarkOn | null {
	if (!isObject(v)) return null;
	if (v.v !== undefined) return isIndex(v.v) ? { v: v.v } : null;
	if (v.e !== undefined)
		return isIndex(v.e) && isPart(v.t) ? { e: v.e, t: v.t } : null;
	if (v.o !== undefined) return v.o === 1 ? { o: 1 } : null;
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
	if (v.kind !== "seg" || !isText(v.a, MAX_ID) || !isText(v.b, MAX_ID))
		return null;
	return {
		...base,
		kind: "seg",
		a: v.a,
		b: v.b,
		...(v.dashed === true ? { dashed: true } : {}),
		...(isText(v.label, MAX_NAME) && v.label ? { label: v.label } : {}),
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

function posOn(el: Stroke, fig: Figure, on: MarkOn): Vec | null {
	if ("v" in on) return fig.corners[on.v] ?? null;
	if ("e" in on) return fig.edges[on.e]?.at(on.t) ?? null;
	if ("o" in on) return fig.centre;
	const box = geomBox(el);
	return [
		box.minX + on.in[0] * (box.maxX - box.minX),
		box.minY + on.in[1] * (box.maxY - box.minY),
	];
}

/** The place a segment's end refers to, before the element's turn. */
function posRef(
	el: Stroke,
	fig: Figure,
	marks: Mark[],
	ref: string,
): Vec | null {
	if (ref === "o") return fig.centre;
	if (/^v\d+$/.test(ref)) return fig.corners[Number(ref.slice(1))] ?? null;
	const m = marks.find((x) => x.id === ref);
	return m?.kind === "pt" ? posOn(el, fig, m.on) : null;
}

/** The marks of an element that its figure can show. */
export function marksOf(el: Stroke): Mark[] {
	if (!el.marks) return [];
	const fig = figureOf(el);
	if (!fig) return [];
	const all = sanitizeMarks(el.marks);
	const points = all.filter((m) => m.kind === "pt" && posOn(el, fig, m.on));
	return all.filter((m) =>
		m.kind === "pt"
			? points.includes(m)
			: !!posRef(el, fig, points, m.a) && !!posRef(el, fig, points, m.b),
	);
}

// ---------- where things are on the board ----------

export interface Layout {
	points: {
		id: string;
		name: string;
		color?: string;
		/** On a corner or in the centre: it has no dot of its own. */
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
		labelAt: Vec;
	}[];
}

const turned = (el: Stroke, p: Vec): Vec =>
	el.rot ? rotatePoint(p, centerOf(el), el.rot) : p;

/** Where a letter stands: outward from the middle of the figure, up and right in the middle. */
function labelPlace(el: Stroke, p: Vec, on: MarkOn): Vec {
	const c = centerOf(el);
	const dx = p[0] - c[0];
	const dy = p[1] - c[1];
	const d = Math.hypot(dx, dy);
	const [ux, uy] =
		"in" in on || "o" in on || d < 1e-6 ? [0.7, -0.7] : [dx / d, dy / d];
	const q = turned(el, p);
	const r = el.rot ?? 0;
	return [
		q[0] + LABEL_GAP * (ux * Math.cos(r) - uy * Math.sin(r)),
		q[1] + LABEL_GAP * (ux * Math.sin(r) + uy * Math.cos(r)),
	];
}

/** Everything a figure's marks draw, in board coordinates. */
export function layoutOf(el: Stroke): Layout {
	const out: Layout = { points: [], segments: [] };
	const fig = figureOf(el);
	if (!fig) return out;
	const marks = marksOf(el);
	for (const m of marks) {
		if (m.kind === "pt") {
			const p = posOn(el, fig, m.on) as Vec;
			out.points.push({
				id: m.id,
				name: m.name,
				color: m.color,
				fixed: "v" in m.on || "o" in m.on,
				pos: turned(el, p),
				labelAt: labelPlace(el, p, m.on),
			});
		} else {
			const a = turned(el, posRef(el, fig, marks, m.a) as Vec);
			const b = turned(el, posRef(el, fig, marks, m.b) as Vec);
			const len = dist(a, b) || 1;
			const mid = lerp(a, b, 0.5);
			out.segments.push({
				id: m.id,
				a,
				b,
				color: m.color,
				dashed: !!m.dashed,
				label: m.label,
				labelAt: [
					mid[0] + (LABEL_GAP * 0.8 * (b[1] - a[1])) / len,
					mid[1] - (LABEL_GAP * 0.8 * (b[0] - a[0])) / len,
				],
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

const outlineSample = (fig: Figure): Vec[] =>
	fig.edges.flatMap((e) =>
		e.straight ? [e.at(0)] : Array.from({ length: 48 }, (_, i) => e.at(i / 48)),
	);

/**
 * What a press at a board position takes: a point, a vertex or the centre within `radius`, else a
 * side or an arc (drawn to its half, thirds and quarters), else the inside of the figure.
 */
export function snapAt(el: Stroke, at: Vec, radius: number): Target | null {
	const fig = figureOf(el);
	if (!fig) return null;
	const p = toLocal(el, at);
	const marks = marksOf(el);
	const places: Target[] = [];
	for (const m of marks)
		if (m.kind === "pt" && !("v" in m.on) && !("o" in m.on))
			places.push({ ref: m.id, on: m.on, pos: posOn(el, fig, m.on) as Vec });
	fig.corners.forEach((c, i) => {
		places.push({ ref: `v${i}`, on: { v: i }, pos: c });
	});
	if (fig.centre) places.push({ ref: "o", on: { o: 1 }, pos: fig.centre });
	const done = (t: Target): Target => ({ ...t, pos: turned(el, t.pos) });
	let near: Target | null = null;
	for (const t of places)
		if (
			dist(t.pos, p) <= radius &&
			(!near || dist(t.pos, p) < dist(near.pos, p))
		)
			near = t;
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

// ---------- changes ----------

const VERTEX_LETTERS = "ABCDEFGHIJKLMNPRSTUWXYZ";
const POINT_LETTERS = "PQKLMNRSTEFGH";

function freeName(marks: Mark[], letters: string): string {
	const used = new Set(marks.map((m) => (m.kind === "pt" ? m.name : "")));
	for (const suffix of ["", "₁", "₂", "₃", "₄", "₅"])
		for (const l of letters) if (!used.has(l + suffix)) return l + suffix;
	return "";
}

const nameFor = (marks: Mark[], on: MarkOn): string =>
	"o" in on ? "O" : freeName(marks, "v" in on ? VERTEX_LETTERS : POINT_LETTERS);

/** Adds a point with the next free letter; null when the figure is full. */
export function placePoint(
	el: Stroke,
	on: MarkOn,
	newId: () => string,
): { marks: Mark[]; id: string } | null {
	const marks = marksOf(el);
	if (marks.length >= MAX_MARKS) return null;
	const id = newId();
	return {
		id,
		marks: [...marks, { id, kind: "pt", on, name: nameFor(marks, on) }],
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
			const r = placePoint({ ...el, marks }, t.on, newId);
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

/** Renames a point, or writes the label of a segment; an empty text hides it. */
export function renameMark(marks: Mark[], id: string, text: string): Mark[] {
	return marks.map((m) => {
		if (m.id !== id) return m;
		if (m.kind === "pt") return { ...m, name: written(text) };
		const { label: _, ...rest } = m;
		// A label may be a number: it keeps its digits.
		const label = text.trim().slice(0, MAX_NAME);
		return label ? { ...rest, label } : rest;
	});
}

/** Takes a mark away, with the segments that end in it. */
export function removeMark(marks: Mark[], id: string): Mark[] {
	return marks.filter(
		(m) => m.id !== id && !(m.kind === "seg" && (m.a === id || m.b === id)),
	);
}

/** The point or segment drawn at a board position, if any. */
export function markAt(el: Stroke, at: Vec, radius: number): string | null {
	const { points, segments } = layoutOf(el);
	const p = points.find(
		(q) =>
			(!q.fixed && dist(q.pos, at) <= radius) ||
			(q.name !== "" && dist(q.labelAt, at) <= radius),
	);
	if (p) return p.id;
	const s = segments.find(
		(q) =>
			distToSegment(at[0], at[1], q.a[0], q.a[1], q.b[0], q.b[1]) <= radius ||
			(q.label && dist(q.labelAt, at) <= radius),
	);
	return s?.id ?? null;
}
