/**
 * The ready constructions, angles, marks of equal lengths and measures of a flat figure (R-158,
 * ADR 0056). Everything is added as marks that refer to the figure, so it follows its changes.
 * Pure functions, no canvas.
 */
import { GRID_SPACING } from "./background";
import type { Stroke } from "./board";
import {
	angleName,
	type Figure,
	figureOf,
	layoutOf,
	MAX_MARKS,
	type Mark,
	type MarkOn,
	markAt,
	marksOf,
	nameFor,
	newPoint,
	project,
	removeMark,
	resolver,
	snapAt,
	type Target,
} from "./fig-marks";
import { distToSegment } from "./hit";
import { pointInPolygon } from "./shapes";
import { centerOf, rotatePoint, toLocal } from "./transform";

type Vec = [number, number];

export type ConName =
	| "diag"
	| "alt"
	| "med"
	| "bis"
	| "perp"
	| "midline"
	| "radius"
	| "diameter"
	| "chord"
	| "tangent";

type PickKind = "vertex" | "place" | "side" | "arc";

/** Each construction: its name and what is to be touched for it, with the words that ask. */
export const CONSTRUCTIONS: Record<
	ConName,
	{ label: string; picks: [PickKind, string][] }
> = {
	diag: {
		label: "Przekątna",
		picks: [
			["vertex", "dotknij wierzchołka"],
			["vertex", "dotknij drugiego wierzchołka"],
		],
	},
	alt: {
		label: "Wysokość",
		picks: [
			["place", "dotknij wierzchołka"],
			["side", "dotknij boku, na który opada"],
		],
	},
	med: {
		label: "Środkowa",
		picks: [
			["place", "dotknij wierzchołka"],
			["side", "dotknij boku, do którego środka idzie"],
		],
	},
	bis: {
		label: "Dwusieczna",
		picks: [["vertex", "dotknij wierzchołka kąta"]],
	},
	perp: { label: "Symetralna", picks: [["side", "dotknij boku"]] },
	midline: {
		label: "Linia środkowa",
		picks: [
			["side", "dotknij boku"],
			["side", "dotknij drugiego boku"],
		],
	},
	radius: { label: "Promień", picks: [["arc", "dotknij okręgu"]] },
	diameter: { label: "Średnica", picks: [["arc", "dotknij okręgu"]] },
	chord: {
		label: "Cięciwa",
		picks: [
			["arc", "dotknij okręgu"],
			["arc", "dotknij okręgu w drugim miejscu"],
		],
	},
	tangent: { label: "Styczna", picks: [["arc", "dotknij punktu styczności"]] },
};

/** The constructions a figure offers. */
export function toolsFor(el: Stroke): ConName[] {
	const fig = figureOf(el);
	if (!fig) return [];
	if (!fig.axes) return ["diag", "alt", "med", "bis", "perp", "midline"];
	// The diameter of a half or a quarter is one of its sides already.
	return fig.corners.length
		? ["radius", "chord", "tangent"]
		: ["radius", "diameter", "chord", "tangent"];
}

const turned = (el: Stroke, p: Vec): Vec =>
	el.rot ? rotatePoint(p, centerOf(el), el.rot) : p;
const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The straight side under a board position. */
export function edgeAt(el: Stroke, at: Vec, radius: number): number | null {
	const fig = figureOf(el);
	if (!fig) return null;
	const p = toLocal(el, at);
	let best: { e: number; d: number } | null = null;
	for (const [e, edge] of fig.edges.entries()) {
		if (!edge.straight) continue;
		const a = edge.at(0);
		const b = edge.at(1);
		const d = distToSegment(p[0], p[1], a[0], a[1], b[0], b[1]);
		if (d <= radius && (!best || d < best.d)) best = { e, d };
	}
	return best?.e ?? null;
}

/** The refs of the two ends of a side. */
const sideRefs = (fig: Figure, e: number): [string, string] => [
	`v${e}`,
	`v${(e + 1) % fig.corners.length}`,
];

type Pick = { target: Target } | { side: number };

function pickAt(
	el: Stroke,
	fig: Figure,
	kind: PickKind,
	at: Vec,
	radius: number,
): Pick | null {
	if (kind === "side") {
		const side = edgeAt(el, at, radius);
		return side === null ? null : { side };
	}
	const target = snapAt(el, at, radius);
	if (!target) return null;
	if (kind === "vertex") return target.ref?.startsWith("v") ? { target } : null;
	if (kind === "place") return target.ref ? { target } : null;
	const p = toLocal(el, target.pos);
	const onArc = fig.edges.some((edge) => {
		if (edge.straight) return false;
		for (let i = 0; i <= 360; i++)
			if (dist(edge.at(i / 360), p) < 3) return true;
		return false;
	});
	return onArc ? { target } : null;
}

/** The marks of a figure while a construction adds to them. */
class Draft {
	marks: Mark[];
	constructor(
		readonly el: Stroke,
		readonly fig: Figure,
		private newId: () => string,
		/** The colour of the points added. */
		private color?: string,
	) {
		this.marks = marksOf(el);
	}

	get now(): Stroke {
		return { ...this.el, marks: this.marks };
	}

	/** Where a ref is, before the element's turn. */
	pos(ref: string): Vec {
		return resolver(this.el, this.fig, this.marks).ref(ref) as Vec;
	}

	add(m: Mark): string {
		this.marks = [...this.marks, m];
		return m.id;
	}

	/** The ref of a place: the vertex, centre or point that is there, else a new point. */
	point(on: MarkOn, helper = false): string | null {
		const at = resolver(this.el, this.fig, this.marks);
		const p = at.on(on);
		if (!p) return null;
		const refs = [
			...this.fig.corners.map((_, i) => `v${i}`),
			...(this.fig.centre ? ["o"] : []),
			...this.marks.flatMap((m) =>
				m.kind === "pt" && !("v" in m.on) && !("o" in m.on) ? [m.id] : [],
			),
		];
		const same = refs.find((r) => dist(this.pos(r), p) < 0.5);
		if (same) return same;
		return this.add(
			newPoint(
				this.newId(),
				on,
				helper ? "" : nameFor(this.marks, on),
				this.color,
			),
		);
	}

	of(target: Target): string | null {
		return target.ref ?? this.point(target.on);
	}

	segment(a: string, b: string, color?: string): string {
		const there = this.marks.find(
			(m) =>
				m.kind === "seg" &&
				((m.a === a && m.b === b) || (m.a === b && m.b === a)),
		);
		if (there) return there.id;
		return this.add({
			id: this.newId(),
			kind: "seg",
			a,
			b,
			...(color ? { color } : {}),
		});
	}

	/** An angle at the middle ref; null when it has no size or is marked already. */
	angle(
		p: [string, string, string],
		extra: { color?: string; name?: string; of?: string },
	): string | null {
		const [a, v, b] = p.map((r) => this.pos(r));
		if (dist(a, v) < 0.5 || dist(b, v) < 0.5 || dist(a, b) < 0.5) return null;
		const dir = (q: Vec) => Math.atan2(q[1] - v[1], q[0] - v[0]);
		const same = (x: number, y: number) =>
			Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y))) < 1e-3;
		const marked = this.marks.some((m) => {
			if (m.kind !== "ang" || dist(this.pos(m.p[1]), v) > 0.5) return false;
			const [c, d] = [dir(this.pos(m.p[0])), dir(this.pos(m.p[2]))];
			return (
				(same(c, dir(a)) && same(d, dir(b))) ||
				(same(c, dir(b)) && same(d, dir(a)))
			);
		});
		if (marked) return null;
		const cos =
			((a[0] - v[0]) * (b[0] - v[0]) + (a[1] - v[1]) * (b[1] - v[1])) /
			(dist(a, v) * dist(b, v));
		const right = Math.abs(cos) < 0.01;
		return this.add({
			id: this.newId(),
			kind: "ang",
			p,
			// A right angle has its sign and needs no letter.
			name: extra.name ?? (right ? "" : angleName(this.marks)),
			...(extra.color ? { color: extra.color } : {}),
			...(extra.of ? { of: extra.of } : {}),
		});
	}

	done(id: string): Done | null {
		return this.marks.length > MAX_MARKS ? null : { marks: this.marks, id };
	}
}

export interface Done {
	marks: Mark[];
	/** What is to be selected. */
	id: string;
}

export type Built = Done | { more: true } | { error: string };

const full = { error: "Za dużo konstrukcji na tej figurze" };

/**
 * Makes a ready construction of the places touched so far: asks for more of them, says what is
 * wrong with the last one, or gives the marks with the construction.
 */
export function construct(
	el: Stroke,
	name: ConName,
	ats: Vec[],
	radius: number,
	newId: () => string,
	color: string,
): Built {
	const fig = figureOf(el);
	if (!fig) return { error: "" };
	const { picks } = CONSTRUCTIONS[name];
	const got: Pick[] = [];
	for (const [i, at] of ats.entries()) {
		const p = pickAt(el, fig, picks[i][0], at, radius);
		if (!p) return { error: `Tu nie można: ${picks[i][1]}` };
		got.push(p);
	}
	if (got.length < picks.length) return { more: true };
	const d = new Draft(el, fig, newId, color);
	const target = (i: number) => (got[i] as { target: Target }).target;
	const side = (i: number) => (got[i] as { side: number }).side;
	const line = (a: string | null, b: string | null): Built => {
		if (!a || !b || a === b) return { error: "To miejsca w tym samym punkcie" };
		return d.done(d.segment(a, b, color)) ?? full;
	};

	if (name === "diag") {
		const [a, b] = [target(0), target(1)].map((t) => t.ref as string);
		const [i, j] = [a, b].map((r) => Number(r.slice(1)));
		const n = fig.corners.length;
		if ([0, 1, n - 1].includes((((i - j) % n) + n) % n))
			return { error: "Przekątna łączy wierzchołki, które nie sąsiadują" };
		return line(a, b);
	}
	if (name === "alt" || name === "med") {
		const from = target(0).ref as string;
		const e = side(1);
		const [a, b] = sideRefs(fig, e);
		const p = d.pos(from);
		if (dist(project(p, d.pos(a), d.pos(b)).pos, p) < 0.5)
			return { error: "Ten punkt leży na tym boku: dotknij innego boku" };
		if (name === "med") return line(from, d.point({ e, t: 0.5 }));
		const foot = d.point({ foot: [from, e] });
		if (!foot) return full;
		const id = d.segment(from, foot, color);
		const f = d.pos(foot);
		const far = dist(d.pos(a), f) > dist(d.pos(b), f) ? a : b;
		d.angle([from, foot, far], { color, of: id });
		return d.done(id) ?? full;
	}
	if (name === "bis") {
		const v = target(0).ref as string;
		const i = Number(v.slice(1));
		const n = fig.corners.length;
		const end = d.point({ bis: i });
		if (!end) return { error: "Tu nie ma dwusiecznej" };
		const id = d.segment(v, end, color);
		for (const arm of [`v${(i + n - 1) % n}`, `v${(i + 1) % n}`])
			d.angle([arm, v, end], { color, name: "", of: id });
		return d.done(id) ?? full;
	}
	if (name === "perp") {
		const e = side(0);
		const mid = d.point({ e, t: 0.5 });
		const end = d.point({ nor: e }, true);
		if (!mid || !end) return full;
		const id = d.segment(mid, end, color);
		d.angle([sideRefs(fig, e)[0], mid, end], { color, of: id });
		return d.done(id) ?? full;
	}
	if (name === "midline") {
		if (side(0) === side(1)) return { error: "Dotknij dwóch różnych boków" };
		return line(
			d.point({ e: side(0), t: 0.5 }),
			d.point({ e: side(1), t: 0.5 }),
		);
	}
	const p = d.of(target(0));
	if (!p) return full;
	if (name === "radius") return line(fig.centre ? "o" : "v0", p);
	if (name === "diameter") return line(p, d.point({ opp: p }));
	if (name === "chord") return line(p, d.of(target(1)));
	return line(d.point({ tan: [p, 1] }, true), d.point({ tan: [p, -1] }, true));
}

/** An angle of three places: an arm, the vertex, the other arm. */
export function angleFromPlaces(
	el: Stroke,
	places: Target[],
	newId: () => string,
	color: string,
): Done | null {
	const fig = figureOf(el);
	if (!fig || places.length !== 3) return null;
	const d = new Draft(el, fig, newId, color);
	const refs: string[] = [];
	for (const t of places) {
		const r = d.of(t);
		if (!r) return null;
		refs.push(r);
	}
	const id = d.angle(refs as [string, string, string], { color });
	return id ? d.done(id) : null;
}

export interface Line {
	a: string;
	b: string;
}

/** The segment under a board position, else the side. */
export function lineAt(el: Stroke, at: Vec, radius: number): Line | null {
	const fig = figureOf(el);
	if (!fig) return null;
	const hit = markAt(el, at, radius);
	const m = marksOf(el).find((x) => x.id === hit);
	if (m?.kind === "seg") return { a: m.a, b: m.b };
	const e = edgeAt(el, at, radius);
	if (e === null) return null;
	const [a, b] = sideRefs(fig, e);
	return { a, b };
}

/** The angle between two segments or sides with a shared end; null without one. */
export function angleFromLines(
	el: Stroke,
	one: Line,
	other: Line,
	newId: () => string,
	color: string,
): Done | null {
	const v = [one.a, one.b].find((r) => r === other.a || r === other.b);
	if (!v) return null;
	const arm = (l: Line) => (l.a === v ? l.b : l.a);
	return angleFromPlaces(
		el,
		[arm(one), v, arm(other)].map((ref) => ({
			ref,
			on: { v: 0 },
			pos: [0, 0],
		})),
		newId,
		color,
	);
}

/**
 * The strokes of equal length on the segment, or on the part of a side between its points, under
 * a board position: one, two, three, none. A part of a side that only carried them goes with them.
 */
export function tickAt(
	el: Stroke,
	at: Vec,
	radius: number,
	newId: () => string,
): Done | null {
	const fig = figureOf(el);
	if (!fig) return null;
	const d = new Draft(el, fig, newId);
	let id = markAt(el, at, radius);
	if (d.marks.find((m) => m.id === id)?.kind !== "seg") {
		const e = edgeAt(el, at, radius);
		if (e === null) return null;
		const [a, b] = sideRefs(fig, e);
		const ends: [Vec, Vec] = [d.pos(a), d.pos(b)];
		const along = [
			{ ref: a, t: 0 },
			...d.marks.flatMap((m) => {
				if (m.kind !== "pt" || "v" in m.on) return [];
				const p = d.pos(m.id);
				const q = project(p, ...ends);
				return dist(p, q.pos) < 0.5 && q.t > 1e-3 && q.t < 1 - 1e-3
					? [{ ref: m.id, t: q.t }]
					: [];
			}),
			{ ref: b, t: 1 },
		].sort((x, y) => x.t - y.t);
		const { t } = project(toLocal(el, at), ...ends);
		const i = Math.max(
			1,
			along.findIndex((q) => q.t >= Math.min(t, 1)),
		);
		id = d.segment(along[i - 1].ref, along[i].ref);
	}
	const m = d.marks.find((x) => x.id === id);
	if (m?.kind !== "seg") return null;
	if (m.ticks === 3) {
		const { ticks: _, ...plain } = m;
		if (!m.color && !m.label && !m.dashed)
			return { marks: removeMark(d.marks, m.id), id: "" };
		d.marks = d.marks.map((x) => (x === m ? plain : x));
	} else {
		const ticks = ((m.ticks ?? 0) + 1) as 1 | 2 | 3;
		d.marks = d.marks.map((x) => (x === m ? { ...m, ticks } : x));
	}
	return d.done(m.id);
}

export interface Measure {
	pos: Vec;
	text: string;
}

const number = (v: number): string =>
	String(Math.round(v * 10) / 10).replace(".", ",");
/** How far inside a side or beside a vertex a measure stands, in board units. */
const IN = 12;
const CORNER = 36;
const APART = 28;

/** Lengths, in squares of the grid, and angles of a figure: a private look, never stored. */
export function measuresOf(el: Stroke): Measure[] {
	const fig = figureOf(el);
	if (!fig) return [];
	const out: Measure[] = [];
	const { segments, angles } = layoutOf(el);
	// A tangent goes on without end: its drawn length says nothing.
	const tangents = new Set(
		marksOf(el).flatMap((m) =>
			m.kind === "pt" && "tan" in m.on ? [m.id] : [],
		),
	);
	const endless = new Set(
		marksOf(el).flatMap((m) =>
			m.kind === "seg" && tangents.has(m.a) && tangents.has(m.b) ? [m.id] : [],
		),
	);
	const length = (a: Vec, b: Vec, towards: number) => {
		const d = dist(a, b);
		if (d < 1) return;
		out.push({
			pos: [
				(a[0] + b[0]) / 2 - (towards * IN * (b[1] - a[1])) / d,
				(a[1] + b[1]) / 2 + (towards * IN * (b[0] - a[0])) / d,
			],
			text: number(d / GRID_SPACING),
		});
	};
	const corners = fig.corners.map((c) => turned(el, c));
	const sides = fig.edges.flatMap((e) =>
		e.straight
			? [[turned(el, e.at(0)), turned(el, e.at(1))] as [Vec, Vec]]
			: [],
	);
	const inside = (p: Vec) => pointInPolygon(corners, p[0], p[1]);
	for (const [a, b] of sides) {
		const d = dist(a, b) || 1;
		const probe: Vec = [
			(a[0] + b[0]) / 2 - (b[1] - a[1]) / d,
			(a[1] + b[1]) / 2 + (b[0] - a[0]) / d,
		];
		length(a, b, fig.axes || inside(probe) ? 1 : -1);
	}
	const isSide = (a: Vec, b: Vec) =>
		sides.some(
			([c, d]) =>
				(dist(a, c) < 0.5 && dist(b, d) < 0.5) ||
				(dist(a, d) < 0.5 && dist(b, c) < 0.5),
		);
	for (const s of segments)
		if (!isSide(s.a, s.b) && !endless.has(s.id)) length(s.a, s.b, 1);
	// The angle of a corner, unless angles are marked there: then theirs say it.
	const marked = (v: Vec) => angles.some((g) => dist(g.at, v) < 0.5);
	if (!fig.axes)
		corners.forEach((v, i) => {
			if (marked(v)) return;
			const n = corners.length;
			const [a, b] = [corners[(i + n - 1) % n], corners[(i + 1) % n]].map((q) =>
				Math.atan2(q[1] - v[1], q[0] - v[0]),
			);
			let sweep = Math.atan2(Math.sin(b - a), Math.cos(b - a));
			let mid = a + sweep / 2;
			const probe: Vec = [v[0] + Math.cos(mid), v[1] + Math.sin(mid)];
			if (!inside(probe)) {
				sweep = 2 * Math.PI - Math.abs(sweep);
				mid += Math.PI;
			}
			out.push({
				pos: [v[0] + CORNER * Math.cos(mid), v[1] + CORNER * Math.sin(mid)],
				text: `${Math.round((Math.abs(sweep) * 180) / Math.PI)}°`,
			});
		});
	for (const g of angles) {
		const mid = g.from + g.sweep / 2;
		let r = g.r + CORNER * 0.75;
		const at = (): Vec => [
			g.at[0] + r * Math.cos(mid),
			g.at[1] + r * Math.sin(mid),
		];
		// Further out, past what is written there already.
		const taken = [
			...out.map((q) => q.pos),
			...angles.filter((q) => q.name).map((q) => q.labelAt),
		];
		while (r < 200 && taken.some((q) => dist(q, at()) < APART)) r += 8;
		out.push({ pos: at(), text: `${Math.round(g.degrees)}°` });
	}
	const { axes } = fig;
	if (axes && Math.abs(axes.rx - axes.ry) < 0.5) {
		const c = turned(el, axes.c);
		out.push({
			pos: [c[0], c[1] + IN * 1.5],
			text: `r = ${number(axes.rx / GRID_SPACING)}`,
		});
	}
	return out;
}
