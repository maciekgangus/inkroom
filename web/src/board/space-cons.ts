/**
 * Constructions on a 3D solid (R-133, ADR 0038, a prototype for now): points, segments, angles,
 * polygons and sections kept as references to the solid and worked out again for every frame, so
 * they turn with it, stay exact when its sizes change and are dashed where it hides them. Pure
 * functions, no canvas; the units of the sheet are board units, `unit` is one screen pixel in them.
 */
import {
	type Box,
	DIM_MAX,
	type Geometry,
	geometryOf,
	makeView,
	occluded,
	type Pts,
	type SpaceCam,
	type SpaceSolid,
	type V3,
	type View,
} from "./space";

// ---------- vectors ----------
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const lerp3 = (a: V3, b: V3, t: number): V3 => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
];
const near = (a: V3, b: V3) => len(sub(a, b)) < 1e-6;

// ---------- data ----------
/** A point: a vertex's name, a named point's (O, O₁, S) or the id of a point of the user. */
export type Ref = string;
/** Where a point of the user lies on the solid. */
export type On =
	| { e: [string, string]; t: number }
	| { f: number; w: number[] }
	| { c: 0 | 1; a: number };
interface Base {
	id: string;
	color: string;
}
export type Con = Base &
	(
		| { kind: "pt"; on: On; name: string }
		| { kind: "seg"; a: Ref; b: Ref }
		| { kind: "ang"; p: Ref[]; name: string }
		| { kind: "lp"; s: string; f: number; name: string }
		| { kind: "dih"; f: number[]; name: string }
		| { kind: "poly"; p: Ref[] }
		| { kind: "cut"; p: Ref[] }
	);

/** A solid with its constructions, ready to look things up in. */
export interface Ctx {
	solid: SpaceSolid;
	g: Geometry;
	cons: Con[];
	verts: Map<string, V3>;
	named: Map<string, V3>;
}

export function ctxOf(solid: SpaceSolid, cons: Con[]): Ctx {
	const g = geometryOf(solid);
	const verts = new Map<string, V3>();
	const named = new Map<string, V3>();
	if (g.type === "poly") {
		g.labels.forEach((l, i) => {
			verts.set(l, g.V[i]);
		});
		const avg = (P: V3[]) =>
			mul(
				P.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
				1 / P.length,
			);
		const bottom = g.V.filter((p) => Math.abs(p[2]) < 1e-9);
		const top = g.V.filter((p) => Math.abs(p[2] - g.topZ) < 1e-9);
		if (bottom.length >= 3) named.set("O", avg(bottom));
		else named.set("O", avg(g.V)); // the octahedron: its middle
		if (top.length >= 3) named.set("O₁", avg(top));
		// The foot of an oblique pyramid's height (R-134), unless it falls in O or on a vertex.
		const a = solid.shape?.apex;
		if (a) {
			const foot: V3 = [a[0], a[1], 0];
			const O = named.get("O");
			if (!(O && near(O, foot)) && !g.V.some((v) => near(v, foot)))
				named.set("H", foot);
		}
	} else for (const [n, p] of g.named) named.set(n, p);
	return { solid, g, cons, verts, named };
}

const ROUND_PLANES = 32; // as in space.ts: the caps follow the strips of the side

export function onPos(c: Ctx, on: On): V3 | null {
	const { g } = c;
	if ("e" in on) {
		const a = c.verts.get(on.e[0]);
		const b = c.verts.get(on.e[1]);
		return a && b ? lerp3(a, b, on.t) : null;
	}
	if ("f" in on) {
		if (g.type !== "poly") return null;
		const f = g.F[on.f];
		if (!f || f.length !== on.w.length) return null;
		let P: V3 = [0, 0, 0];
		f.forEach((vi, i) => {
			P = add(P, mul(g.V[vi], on.w[i]));
		});
		return P;
	}
	if (g.type !== "round") return null;
	const r = on.c ? g.r2 : g.r1;
	if (r <= 0) return null;
	return [r * Math.cos(on.a), r * Math.sin(on.a), on.c ? g.h : 0];
}

export function posOf(c: Ctx, ref: Ref): V3 | null {
	const v = c.verts.get(ref) ?? c.named.get(ref);
	if (v) return v;
	const p = c.cons.find((x) => x.id === ref);
	return p && p.kind === "pt" ? onPos(c, p.on) : null;
}

export const nameOf = (c: Ctx, ref: Ref): string => {
	const p = c.cons.find((x) => x.id === ref);
	return p && p.kind === "pt" ? p.name : ref;
};

/** A face's name as a textbook writes it: from its first letter, the smaller neighbour next. */
export function faceName(c: Ctx, fi: number): string {
	const { g } = c;
	if (g.type !== "poly")
		return fi === ROUND_PLANES ? "dolna podstawa" : "górna podstawa";
	const L = g.F[fi].map((i) => g.labels[i]);
	const n = L.length;
	let s = 0;
	for (let i = 1; i < n; i++) if (L[i] < L[s]) s = i;
	const fwd = L[(s + 1) % n] < L[(s - 1 + n) % n];
	const out: string[] = [];
	for (let i = 0; i < n; i++) out.push(L[(s + (fwd ? i : -i) + n * 2) % n]);
	return out.join("");
}

// ---------- the eye: the view and its rays ----------
const DIST = 18; // as in space.ts

export interface Eye {
	view: View;
	/** The ray of a point of the sheet: from in front of everything, away from the viewer. */
	ray(sx: number, sy: number): { o: V3; w: V3 };
	center: [number, number];
}

export function eyeOf(cam: SpaceCam, box: Box, g: Geometry): Eye {
	const view = makeView(cam, box, g);
	const target: V3 = [0, 0, Math.min(g.topZ, DIM_MAX) / 2];
	const cx = box.x0 + box.w / 2;
	const cy = box.y0 + box.h / 2;
	const c = view.proj(target);
	return {
		view,
		center: [c[0], c[1]],
		ray(sx, sy) {
			const X = (sx - cx) / view.scale - cam.pan[0];
			const Y = -(sy - cy) / view.scale - cam.pan[1];
			if (cam.persp) {
				const eye = add(target, mul(view.d, DIST));
				const w = norm(
					add(
						mul(view.d, -1),
						add(mul(view.r, X / DIST), mul(view.u, Y / DIST)),
					),
				);
				return { o: eye, w };
			}
			const o = add(
				add(add(target, mul(view.r, X)), mul(view.u, Y)),
				mul(view.d, 60),
			);
			return { o, w: mul(view.d, -1) };
		},
	};
}

const scr = (e: Eye, P: V3): [number, number] => {
	const p = e.view.proj(P);
	return [p[0], p[1]];
};

/** Whether a point is seen: the ray to the camera, a hair in front of the surface, is free. */
export function seen(c: Ctx, e: Eye, P: V3): boolean {
	return !occluded(c.g, add(P, mul(e.view.dirAt(P), 1e-5)), e.view);
}

type Run = { hid: boolean; pts: Pts };
/** A polyline of the world in runs that are seen or hidden. */
function runsAlong(c: Ctx, e: Eye, P: V3[], step = 0.08): Run[] {
	const out: Run[] = [];
	let cur: Run | null = null;
	for (let i = 0; i + 1 < P.length; i++) {
		const n = Math.max(1, Math.ceil(len(sub(P[i + 1], P[i])) / step));
		for (let j = 0; j < n; j++) {
			const a = lerp3(P[i], P[i + 1], j / n);
			const b = lerp3(P[i], P[i + 1], (j + 1) / n);
			const hid = !seen(c, e, lerp3(a, b, 0.5));
			if (!cur || cur.hid !== hid) {
				const s = scr(e, a);
				cur = { hid, pts: [s[0], s[1]] };
				out.push(cur);
			}
			const s = scr(e, b);
			cur.pts.push(s[0], s[1]);
		}
	}
	return out;
}

// ---------- edges and faces to pick ----------
interface EdgeLine {
	a: V3;
	b: V3;
	on: (t: number) => On;
	la: string;
	lb: string;
}
const RING = 96;

function edgeLines(c: Ctx): EdgeLine[] {
	const { g } = c;
	if (g.type === "poly")
		return g.edges.map((ed) => {
			const la = g.labels[ed.a];
			const lb = g.labels[ed.b];
			return {
				a: g.V[ed.a],
				b: g.V[ed.b],
				on: (t) => ({ e: [la, lb], t }),
				la,
				lb,
			};
		});
	if (g.type !== "round") return [];
	const out: EdgeLine[] = [];
	for (const ci of [0, 1] as const) {
		const r = ci ? g.r2 : g.r1;
		if (r <= 0) continue;
		const z = ci ? g.h : 0;
		for (let i = 0; i < RING; i++) {
			const a0 = (i / RING) * 2 * Math.PI;
			const a1 = ((i + 1) / RING) * 2 * Math.PI;
			out.push({
				a: [r * Math.cos(a0), r * Math.sin(a0), z],
				b: [r * Math.cos(a1), r * Math.sin(a1), z],
				on: (t) => ({ c: ci, a: a0 + (a1 - a0) * t }),
				la: "",
				lb: "",
			});
		}
	}
	return out;
}

export interface FaceHit {
	f: number;
	P: V3;
	t: number;
}
/** The faces (or the caps of a round solid) under a point of the sheet, the nearest first. */
export function facesAt(c: Ctx, e: Eye, sx: number, sy: number): FaceHit[] {
	const { g } = c;
	const { o, w } = e.ray(sx, sy);
	const out: FaceHit[] = [];
	if (g.type === "poly") {
		g.planes.forEach(({ n, d }, fi) => {
			const den = dot(n, w);
			if (Math.abs(den) < 1e-9) return;
			const t = (d - dot(n, o)) / den;
			const P = add(o, mul(w, t));
			if (g.planes.every((p, j) => j === fi || dot(p.n, P) <= p.d + 1e-6))
				out.push({ f: fi, P, t });
		});
	} else if (g.type === "round") {
		for (const [fi, z, r] of [
			[ROUND_PLANES, 0, g.r1],
			[ROUND_PLANES + 1, g.h, g.r2],
		]) {
			if (r <= 0 || Math.abs(w[2]) < 1e-9) continue;
			const t = (z - o[2]) / w[2];
			const P = add(o, mul(w, t));
			if (Math.hypot(P[0], P[1]) <= r + 1e-6) out.push({ f: fi, P, t });
		}
	}
	return out.sort((a, b) => a.t - b.t);
}

function weightsOf(c: Ctx, fi: number, P: V3): number[] | null {
	const { g } = c;
	if (g.type !== "poly") return null;
	const f = g.F[fi];
	for (let k = 1; k + 1 < f.length; k++) {
		const A = g.V[f[0]];
		const v0 = sub(g.V[f[k]], A);
		const v1 = sub(g.V[f[k + 1]], A);
		const v2 = sub(P, A);
		const d00 = dot(v0, v0);
		const d01 = dot(v0, v1);
		const d11 = dot(v1, v1);
		const d20 = dot(v2, v0);
		const d21 = dot(v2, v1);
		const den = d00 * d11 - d01 * d01;
		const v = (d11 * d20 - d01 * d21) / den;
		const u = (d00 * d21 - d01 * d20) / den;
		if (v >= -1e-6 && u >= -1e-6 && v + u <= 1 + 1e-6) {
			const w = f.map(() => 0);
			w[0] = 1 - v - u;
			w[k] = v;
			w[k + 1] = u;
			return w;
		}
	}
	return null;
}

// ---------- snapping ----------
export interface Pick {
	ref?: Ref;
	on?: On;
	P: V3;
	x: number;
	y: number;
	label: string;
	/** Weaker kinds give way to stronger ones in the same reach. */
	prio: number;
	seen: boolean;
}

const LETTERS = "PQRKLMNTUWXYZ";
const GREEK = "αβγδεφψω";

export function nextPointName(c: Ctx): string {
	const used = new Set([...c.verts.keys(), ...c.named.keys()]);
	for (const x of c.cons) if (x.kind === "pt") used.add(x.name);
	for (const l of LETTERS) if (!used.has(l)) return l;
	for (let i = 1; ; i++)
		for (const l of LETTERS) if (!used.has(l + i)) return l + i;
}
export function nextAngleName(c: Ctx): string {
	const used = new Set<string>();
	for (const x of c.cons)
		if (x.kind === "ang" || x.kind === "lp" || x.kind === "dih")
			used.add(x.name);
	for (const l of GREEK) if (!used.has(l)) return l;
	return `${GREEK[0]}${used.size}`;
}

/** The places a construction snaps to, wherever the view puts them. */
export function candidates(c: Ctx, e: Eye): Pick[] {
	const out: Pick[] = [];
	const push = (P: V3, label: string, prio: number, ref?: Ref, on?: On) => {
		const [x, y] = scr(e, P);
		out.push({ P, x, y, label, prio, ref, on, seen: seen(c, e, P) });
	};
	for (const [n, P] of c.verts) push(P, n, 0, n);
	for (const [n, P] of c.named) push(P, n, 0, n);
	for (const x of c.cons)
		if (x.kind === "pt") {
			const P = onPos(c, x.on);
			if (P) push(P, x.name, 1, x.id);
		}
	const { g } = c;
	if (g.type === "poly") {
		for (const ed of g.edges)
			push(
				lerp3(g.V[ed.a], g.V[ed.b], 0.5),
				`środek ${g.labels[ed.a]}${g.labels[ed.b]}`,
				2,
				undefined,
				{ e: [g.labels[ed.a], g.labels[ed.b]], t: 0.5 },
			);
		g.F.forEach((f, fi) => {
			const w = f.map(() => 1 / f.length);
			const P = onPos(c, { f: fi, w });
			if (P)
				push(P, `środek ściany ${faceName(c, fi)}`, 3, undefined, { f: fi, w });
		});
	} else if (g.type === "round") {
		for (const ci of [0, 1] as const) {
			if ((ci ? g.r2 : g.r1) <= 0) continue;
			for (let i = 0; i < 8; i++) {
				const on: On = { c: ci, a: (i * Math.PI) / 4 };
				const P = onPos(c, on);
				if (P)
					push(
						P,
						ci ? "na okręgu górnej podstawy" : "na okręgu podstawy",
						2,
						undefined,
						on,
					);
			}
		}
	}
	// A place already taken by a point of the user is that point, not a second one.
	return out.filter((p) => p.ref || !out.some((q) => q.ref && near(q.P, p.P)));
}

const FRACS: [number, number][] = [
	[1, 2],
	[1, 3],
	[2, 3],
	[1, 4],
	[3, 4],
	[1, 5],
	[2, 5],
	[3, 5],
	[4, 5],
	[1, 6],
	[5, 6],
];
const fmt = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");

/** The place along an edge nearest the ray of (sx, sy), 0 to 1; null when they are parallel. */
function rayT(e: Eye, ed: EdgeLine, sx: number, sy: number): number | null {
	const { o, w } = e.ray(sx, sy);
	const d1 = sub(ed.b, ed.a);
	const r = sub(ed.a, o);
	const a = dot(d1, d1);
	const b = dot(d1, w);
	const cc = dot(w, w);
	const den = a * cc - b * b;
	if (Math.abs(den) < 1e-12) return null;
	return Math.min(1, Math.max(0, (b * dot(w, r) - cc * dot(d1, r)) / den));
}

/** A place along an edge, snapped to 1/2, 1/3, 1/4… within 7 px, else to hundredths. */
function fracT(
	e: Eye,
	ed: EdgeLine,
	t: number,
	unit: number,
): { t: number; frac: [number, number] | null } {
	const [ax, ay] = scr(e, ed.a);
	const [bx, by] = scr(e, ed.b);
	const L = Math.hypot(bx - ax, by - ay);
	let frac: [number, number] | null = null;
	let fd = 7 * unit;
	if (ed.la)
		for (const f of FRACS) {
			const d = Math.abs(t - f[0] / f[1]) * L;
			if (d < fd) {
				fd = d;
				frac = f;
			}
		}
	return { t: frac ? frac[0] / frac[1] : Math.round(t * 100) / 100, frac };
}

const edgeLabel = (
	ed: EdgeLine,
	N: string,
	t: number,
	frac: [number, number] | null,
) =>
	!ed.la
		? "na okręgu"
		: frac
			? `|${ed.la}${N}| : |${N}${ed.lb}| = ${frac[0]} : ${frac[1] - frac[0]}`
			: `|${ed.la}${N}| = ${fmt(t)}·|${ed.la}${ed.lb}|`;

/**
 * Where a point of the user goes when it is dragged to (sx, sy): it stays on what it lies on,
 * sliding along its edge (snapped to 1/2, 1/3…), over its face or round its circle. Null when the
 * pointer is off its face (the point then stays where it was last).
 */
export function dragOn(
	c: Ctx,
	e: Eye,
	on: On,
	name: string,
	sx: number,
	sy: number,
	unit = 1,
): { on: On; label: string } | null {
	const { g } = c;
	if ("e" in on) {
		const [p, q] = on.e;
		const ed = edgeLines(c).find(
			(x) => (x.la === p && x.lb === q) || (x.la === q && x.lb === p),
		);
		if (!ed) return null;
		const t0 = rayT(e, ed, sx, sy);
		if (t0 === null) return null;
		const s = fracT(e, ed, t0, unit);
		// Not onto a vertex: there the vertex is the point.
		const t = Math.min(0.99, Math.max(0.01, s.t));
		return { on: ed.on(t), label: edgeLabel(ed, name, t, s.frac) };
	}
	const { o, w } = e.ray(sx, sy);
	if ("f" in on) {
		if (g.type !== "poly" || !g.planes[on.f]) return null;
		const { n, d } = g.planes[on.f];
		const den = dot(n, w);
		if (Math.abs(den) < 1e-9) return null;
		const P = add(o, mul(w, (d - dot(n, o)) / den));
		const wts = weightsOf(c, on.f, P);
		return wts
			? { on: { f: on.f, w: wts }, label: `na ścianie ${faceName(c, on.f)}` }
			: null;
	}
	if (g.type !== "round" || Math.abs(w[2]) < 1e-9) return null;
	const z = on.c ? g.h : 0;
	const r = on.c ? g.r2 : g.r1;
	const P = add(o, mul(w, (z - o[2]) / w[2]));
	let a = Math.atan2(P[1], P[0]);
	// Eighths of the circle catch it, as the places to snap to do.
	const k = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
	if (Math.abs(a - k) * r * e.view.scale < 7 * unit) a = k;
	return {
		on: { c: on.c, a },
		label: on.c ? "na okręgu górnej podstawy" : "na okręgu podstawy",
	};
}

/**
 * Where a press at (sx, sy) lands: the strongest place within `R` (sheet units), else a point on an
 * edge (its fraction snapped to 1/2, 1/3, 1/4… within 7 px), else a point on the face under it.
 */
export function snap(
	c: Ctx,
	e: Eye,
	sx: number,
	sy: number,
	R: number,
	unit = 1,
	cands = candidates(c, e),
): Pick | null {
	let best: Pick | null = null;
	let bs = Number.POSITIVE_INFINITY;
	for (const p of cands) {
		const d = Math.hypot(p.x - sx, p.y - sy);
		// Middles reach less far: near them the edge's own fractions (1/3, 1/4) must stay reachable.
		if (d > (p.prio >= 2 ? R * 0.45 : R)) continue;
		const s = d + (p.prio * 5 - (p.seen ? 1 : 0)) * unit;
		if (s < bs) {
			bs = s;
			best = p;
		}
	}
	if (best) return best;
	// On an edge: the point of the edge nearest the ray (exact in perspective too).
	let be: { ed: EdgeLine; t: number; d: number } | null = null;
	for (const ed of edgeLines(c)) {
		const t = rayT(e, ed, sx, sy);
		if (t === null) continue;
		const [x, y] = scr(e, lerp3(ed.a, ed.b, t));
		const d =
			Math.hypot(x - sx, y - sy) -
			(seen(c, e, lerp3(ed.a, ed.b, t)) ? 2 * unit : 0);
		if (d < R * 0.75 && (!be || d < be.d)) be = { ed, t, d };
	}
	if (be) {
		const { ed } = be;
		const { t, frac } = fracT(e, ed, be.t, unit);
		const P = lerp3(ed.a, ed.b, t);
		const [x, y] = scr(e, P);
		const label = edgeLabel(ed, nextPointName(c), t, frac);
		return { on: ed.on(t), P, x, y, label, prio: 4, seen: seen(c, e, P) };
	}
	const hit = facesAt(c, e, sx, sy)[0];
	if (hit && c.g.type === "poly") {
		const wts = weightsOf(c, hit.f, hit.P);
		if (wts) {
			const [x, y] = scr(e, hit.P);
			return {
				on: { f: hit.f, w: wts },
				P: hit.P,
				x,
				y,
				label: `na ścianie ${faceName(c, hit.f)}`,
				prio: 5,
				seen: seen(c, e, hit.P),
			};
		}
	}
	return null;
}

/** A pick as a point to refer to: an existing one at that place, or a new point of the user. */
export function refOf(
	c: Ctx,
	p: Pick,
	color: string,
	id: () => string,
): { ref: Ref; add?: Con } {
	if (p.ref) return { ref: p.ref };
	for (const [n, P] of [...c.verts, ...c.named])
		if (near(P, p.P)) return { ref: n };
	for (const x of c.cons)
		if (x.kind === "pt") {
			const P = onPos(c, x.on);
			if (P && near(P, p.P)) return { ref: x.id };
		}
	const pt: Con = {
		id: id(),
		color,
		kind: "pt",
		on: p.on as On,
		name: nextPointName(c),
	};
	return { ref: pt.id, add: pt };
}

export const pickPos = (c: Ctx, p: Pick): V3 | null =>
	p.ref ? posOf(c, p.ref) : p.on ? onPos(c, p.on) : null;

// ---------- what is worked out ----------
export function commonEdge(c: Ctx, f1: number, f2: number): [V3, V3] | null {
	const { g } = c;
	if (g.type !== "poly") return null;
	const e = g.edges.find((x) => x.faces.includes(f1) && x.faces.includes(f2));
	return e ? [g.V[e.a], g.V[e.b]] : null;
}

/** A section of the solid by a plane: its corners in order, or null when it misses. */
export function sectionOf(c: Ctx, A: V3, B: V3, C: V3): V3[] | null {
	const n = cross(sub(B, A), sub(C, A));
	if (len(n) < 1e-9) return null;
	const nn = norm(n);
	const d0 = dot(nn, A);
	const { g } = c;
	const segs: [V3, V3][] = [];
	if (g.type === "poly")
		for (const e of g.edges) segs.push([g.V[e.a], g.V[e.b]]);
	else if (g.type === "round") {
		const ring = (r: number, z: number, a: number): V3 => [
			r * Math.cos(a),
			r * Math.sin(a),
			z,
		];
		for (let i = 0; i < RING; i++) {
			const a0 = (i / RING) * 2 * Math.PI;
			const a1 = ((i + 1) / RING) * 2 * Math.PI;
			segs.push([ring(g.r1, 0, a0), ring(g.r1, 0, a1)]);
			if (g.r2 > 0) segs.push([ring(g.r2, g.h, a0), ring(g.r2, g.h, a1)]);
			segs.push([ring(g.r1, 0, a0), g.r2 > 0 ? ring(g.r2, g.h, a0) : g.top]);
		}
	} else return null;
	const pts: V3[] = [];
	const put = (P: V3) => {
		if (!pts.some((q) => len(sub(q, P)) < 1e-7)) pts.push(P);
	};
	for (const [a, b] of segs) {
		const sa = dot(nn, a) - d0;
		const sb = dot(nn, b) - d0;
		if (Math.abs(sa) < 1e-9) put(a);
		if (Math.abs(sb) < 1e-9) put(b);
		if (sa * sb < 0 && Math.abs(sa) > 1e-9 && Math.abs(sb) > 1e-9)
			put(lerp3(a, b, sa / (sa - sb)));
	}
	if (pts.length < 3) return null;
	const m = mul(
		pts.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
		1 / pts.length,
	);
	const u = norm(sub(pts[0], m));
	const v = cross(nn, u);
	return pts
		.map((p) => ({ p, a: Math.atan2(dot(sub(p, m), v), dot(sub(p, m), u)) }))
		.sort((x, y) => x.a - y.a)
		.map((x) => x.p);
}

/** What makes up an angle: its vertex and its two arms, and the lines drawn to show it. */
export interface AngleParts {
	V: V3;
	A: V3;
	B: V3;
	deg: number;
	/** Lines drawn along with it: thin helpers and main lines. */
	aux: [V3, V3][];
	main: [V3, V3][];
	/** A right angle shown by its square, with its corner and the two directions. */
	right: { V: V3; a: V3; b: V3 }[];
}

const deg = (a: V3, b: V3) =>
	(Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) * 180) / Math.PI;

export function angleParts(c: Ctx, x: Con): AngleParts | null {
	const { g } = c;
	if (x.kind === "ang") {
		const [A, V, B] = x.p.map((r) => posOf(c, r));
		if (!A || !V || !B || near(A, V) || near(B, V)) return null;
		return {
			V,
			A,
			B,
			deg: deg(sub(A, V), sub(B, V)),
			aux: [],
			main: [
				[V, A],
				[V, B],
			],
			right: [],
		};
	}
	if (x.kind === "lp") {
		const s = c.cons.find((y) => y.id === x.s);
		const pl = g.type === "sphere" ? undefined : g.planes[x.f];
		if (s?.kind !== "seg" || !pl) return null;
		const A = posOf(c, s.a);
		const B = posOf(c, s.b);
		if (!A || !B) return null;
		const sA = dot(pl.n, A) - pl.d;
		const sB = dot(pl.n, B) - pl.d;
		if (Math.abs(sA - sB) < 1e-9) return null; // parallel: no angle to show
		const X = lerp3(A, B, sA / (sA - sB));
		const [P, sP] = Math.abs(sA) > Math.abs(sB) ? [A, sA] : [B, sB];
		const F = sub(P, mul(pl.n, sP));
		const aux: [V3, V3][] = [[P, F]];
		if (!near(X, F)) aux.push([X, F]);
		// The line goes on beyond the segment to meet the plane: shown thin.
		const t = sA / (sA - sB);
		if (t < -1e-6) aux.push([A, X]);
		if (t > 1 + 1e-6) aux.push([B, X]);
		const right = near(X, F) ? [] : [{ V: F, a: sub(P, F), b: sub(X, F) }];
		return near(X, F)
			? { V: X, A: P, B: P, deg: 90, aux, main: [], right }
			: {
					V: X,
					A: P,
					B: F,
					deg: deg(sub(P, X), sub(F, X)),
					aux,
					main: [],
					right,
				};
	}
	if (x.kind === "dih") {
		if (g.type !== "poly") return null;
		const ce = commonEdge(c, x.f[0], x.f[1]);
		if (!ce) return null;
		const M = lerp3(ce[0], ce[1], 0.5);
		const t = norm(sub(ce[1], ce[0]));
		const ends = x.f.map((fi) => {
			const f = g.F[fi];
			const C = mul(
				f.reduce((s, i) => add(s, g.V[i]), [0, 0, 0] as V3),
				1 / f.length,
			);
			let u = sub(C, M);
			u = norm(sub(u, mul(t, dot(u, t))));
			// From M across the face, at right angles to the edge, to the face's other side.
			let best = Number.POSITIVE_INFINITY;
			let hitV: V3 | null = null;
			for (let k = 0; k < f.length; k++) {
				const p = g.V[f[k]];
				const q = g.V[f[(k + 1) % f.length]];
				const px = dot(sub(p, M), t);
				const qx = dot(sub(q, M), t);
				const py = dot(sub(p, M), u);
				const qy = dot(sub(q, M), u);
				if (px * qx > 1e-12 || Math.abs(px - qx) < 1e-12) continue;
				const r = px / (px - qx);
				const y = py + r * (qy - py);
				if (y > 1e-6 && y < best) {
					best = y;
					hitV = r < 1e-6 ? p : r > 1 - 1e-6 ? q : null;
				}
			}
			return { fi, u, E: add(M, mul(u, best)), vertex: hitV };
		});
		// The base meets the foot of the apex, as textbooks draw the angle of a pyramid's face.
		for (const [i, j] of [
			[0, 1],
			[1, 0],
		]) {
			if (ends[i].fi !== 0 || !ends[j].vertex) continue;
			const pl = g.planes[0];
			const foot = sub(
				ends[j].vertex as V3,
				mul(pl.n, dot(pl.n, ends[j].vertex as V3) - pl.d),
			);
			const y = dot(sub(foot, M), ends[i].u);
			if (y > 1e-6 && y < len(sub(ends[i].E, M)) - 1e-6) ends[i].E = foot;
		}
		return {
			V: M,
			A: ends[0].E,
			B: ends[1].E,
			deg: deg(ends[0].u, ends[1].u),
			aux: [],
			main: [
				[M, ends[0].E],
				[M, ends[1].E],
			],
			right: [],
		};
	}
	return null;
}

/** The ids a construction stands on: erasing one of them erases it too. */
function refsOf(x: Con): string[] {
	switch (x.kind) {
		case "seg":
			return [x.a, x.b];
		case "ang":
		case "poly":
		case "cut":
			return x.p;
		case "lp":
			return [x.s];
		default:
			return [];
	}
}
export function removeCon(cons: Con[], id: string): Con[] {
	const gone = new Set([id]);
	for (let changed = true; changed; ) {
		changed = false;
		for (const x of cons)
			if (!gone.has(x.id) && refsOf(x).some((r) => gone.has(r))) {
				gone.add(x.id);
				changed = true;
			}
	}
	return cons.filter((x) => !gone.has(x.id));
}

// ---------- the drawing of the constructions ----------
export interface Drawing {
	fills: { pts: Pts; color: string }[];
	lines: { pts: Pts; hid: boolean; color: string; thin: boolean }[];
	dots: { x: number; y: number; seen: boolean; color: string }[];
	texts: {
		text: string;
		x: number;
		y: number;
		color: string;
		seen: boolean;
		italic: boolean;
	}[];
	/** Where each construction can be touched, for the eraser and the tools. */
	hits: { id: string; kind: "pt" | "line" | "anchor" | "area"; pts: Pts }[];
}

const fmtLen = fmt;
const fmtDeg = (d: number) => `${fmt(d)}°`;

export function drawingOf(
	c: Ctx,
	e: Eye,
	o: { values: boolean; k: number; ink: string },
): Drawing {
	const D: Drawing = { fills: [], lines: [], dots: [], texts: [], hits: [] };
	const { k } = o;
	const line = (P: V3[], color: string, thin: boolean) => {
		for (const r of runsAlong(c, e, P)) D.lines.push({ ...r, color, thin });
	};
	const off = (x: number, y: number, dist: number): [number, number] => {
		let dx = x - e.center[0];
		let dy = y - e.center[1];
		const l = Math.hypot(dx, dy);
		if (l < 1e-6) [dx, dy] = [0, -1];
		else [dx, dy] = [dx / l, dy / l];
		return [x + dx * dist, y + dy * dist];
	};
	const usedNamed = new Set<string>();
	for (const x of c.cons) {
		for (const r of refsOf(x))
			if (c.g.type === "poly" && c.named.has(r)) usedNamed.add(r);
		if (x.kind === "seg") {
			const A = posOf(c, x.a);
			const B = posOf(c, x.b);
			if (!A || !B) continue;
			line([A, B], x.color, false);
			const [ax, ay] = scr(e, A);
			const [bx, by] = scr(e, B);
			D.hits.push({ id: x.id, kind: "line", pts: [ax, ay, bx, by] });
			if (o.values) {
				const l = Math.hypot(bx - ax, by - ay) || 1;
				let nx = -(by - ay) / l;
				let ny = (bx - ax) / l;
				const mx = (ax + bx) / 2;
				const my = (ay + by) / 2;
				if ((mx - e.center[0]) * nx + (my - e.center[1]) * ny < 0)
					[nx, ny] = [-nx, -ny];
				D.texts.push({
					text: fmtLen(len(sub(B, A))),
					x: mx + nx * 13 * k,
					y: my + ny * 13 * k,
					color: x.color,
					seen: true,
					italic: false,
				});
			}
		} else if (x.kind === "poly" || x.kind === "cut") {
			const P = x.p.map((r) => posOf(c, r));
			if (P.some((p) => !p)) continue;
			const poly =
				x.kind === "cut"
					? sectionOf(c, P[0] as V3, P[1] as V3, P[2] as V3)
					: (P as V3[]);
			if (!poly) continue;
			const pts: Pts = [];
			for (const p of poly) pts.push(...scr(e, p));
			D.fills.push({ pts, color: x.color });
			D.hits.push({ id: x.id, kind: "area", pts });
			line([...poly, poly[0]], x.color, x.kind === "cut");
		} else if (x.kind === "ang" || x.kind === "lp" || x.kind === "dih") {
			const a = angleParts(c, x);
			if (!a) continue;
			for (const [P, Q] of a.main) line([P, Q], x.color, false);
			for (const [P, Q] of a.aux) line([P, Q], x.color, true);
			const rho = Math.max(
				0.3,
				Math.min(0.75, 0.28 * Math.min(len(sub(a.A, a.V)), len(sub(a.B, a.V)))),
			);
			for (const rt of a.right) {
				const s = Math.min(rho * 0.6, 0.35);
				const ua = mul(norm(rt.a), s);
				const ub = mul(norm(rt.b), s);
				line(
					[add(rt.V, ua), add(add(rt.V, ua), ub), add(rt.V, ub)],
					x.color,
					true,
				);
			}
			const ua = norm(sub(a.A, a.V));
			const ub = norm(sub(a.B, a.V));
			const right = Math.abs(a.deg - 90) < 1e-6;
			if (right && !near(a.A, a.B)) {
				const s = Math.min(rho * 0.6, 0.35);
				line(
					[
						add(a.V, mul(ua, s)),
						add(a.V, mul(add(ua, ub), s)),
						add(a.V, mul(ub, s)),
					],
					x.color,
					true,
				);
			} else if (!near(a.A, a.B)) {
				const th = (a.deg * Math.PI) / 180;
				const e2 = norm(sub(ub, mul(ua, dot(ua, ub))));
				const arc: V3[] = [];
				for (let i = 0; i <= 24; i++) {
					const t = (th * i) / 24;
					arc.push(
						add(
							a.V,
							add(mul(ua, rho * Math.cos(t)), mul(e2, rho * Math.sin(t))),
						),
					);
				}
				line(arc, x.color, true);
			}
			const mid = norm(add(ua, ub));
			const T = add(a.V, mul(mid, rho * (right ? 1.25 : 1.6)));
			const [tx, ty] = scr(e, T);
			const [vx, vy] = scr(e, a.V);
			D.texts.push({
				text: o.values ? `${x.name} = ${fmtDeg(a.deg)}` : x.name,
				x: tx + (o.values ? (tx - vx) * 0.6 : 0),
				y: ty + (o.values ? (ty - vy) * 0.6 : 0),
				color: x.color,
				seen: seen(c, e, a.V),
				italic: true,
			});
			D.hits.push({ id: x.id, kind: "anchor", pts: [vx, vy, tx, ty] });
		}
	}
	// Points last, over their lines.
	for (const x of c.cons) {
		if (x.kind !== "pt") continue;
		const P = onPos(c, x.on);
		if (!P) continue;
		const [sx, sy] = scr(e, P);
		const s = seen(c, e, P);
		D.dots.push({ x: sx, y: sy, seen: s, color: x.color });
		const [lx, ly] = off(sx, sy, 15 * k);
		D.texts.push({
			text: x.name,
			x: lx,
			y: ly,
			color: x.color,
			seen: s,
			italic: false,
		});
		D.hits.push({ id: x.id, kind: "pt", pts: [sx, sy] });
	}
	for (const n of usedNamed) {
		const P = c.named.get(n) as V3;
		const [sx, sy] = scr(e, P);
		const s = seen(c, e, P);
		D.dots.push({ x: sx, y: sy, seen: s, color: o.ink });
		D.texts.push({
			text: n,
			x: sx + 12 * k,
			y: sy + 12 * k,
			color: o.ink,
			seen: s,
			italic: false,
		});
	}
	return D;
}

const segDist = (
	x: number,
	y: number,
	ax: number,
	ay: number,
	bx: number,
	by: number,
) => {
	const dx = bx - ax;
	const dy = by - ay;
	const l2 = dx * dx + dy * dy;
	const t = l2
		? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2))
		: 0;
	return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
const inside = (x: number, y: number, pts: Pts) => {
	let ins = false;
	for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
		const [xi, yi, xj, yj] = [pts[i], pts[i + 1], pts[j], pts[j + 1]];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
			ins = !ins;
	}
	return ins;
};

/** The construction under a touch: points first, then angles, lines and areas. */
export function hitAt(
	D: Drawing,
	x: number,
	y: number,
	unit: number,
	only?: (kind: string) => boolean,
): string | null {
	const order: [Drawing["hits"][number]["kind"], number][] = [
		["pt", 16],
		["anchor", 20],
		["line", 12],
	];
	for (const [kind, r] of order) {
		let best: string | null = null;
		let bd = r * unit;
		for (const h of D.hits) {
			if (h.kind !== kind || (only && !only(kind))) continue;
			const d =
				kind === "pt"
					? Math.hypot(h.pts[0] - x, h.pts[1] - y)
					: kind === "anchor"
						? Math.min(
								Math.hypot(h.pts[0] - x, h.pts[1] - y),
								Math.hypot(h.pts[2] - x, h.pts[3] - y),
							)
						: segDist(x, y, h.pts[0], h.pts[1], h.pts[2], h.pts[3]);
			if (d < bd) {
				bd = d;
				best = h.id;
			}
		}
		if (best) return best;
	}
	if (only && !only("area")) return null;
	for (let i = D.hits.length - 1; i >= 0; i--) {
		const h = D.hits[i];
		if (h.kind === "area" && inside(x, y, h.pts)) return h.id;
	}
	return null;
}

/** The solid's edge under a touch, as two vertex names (to measure along it). */
export function edgeAt(
	c: Ctx,
	e: Eye,
	x: number,
	y: number,
	R: number,
): [string, string] | null {
	const { g } = c;
	if (g.type !== "poly") return null;
	let best: [string, string] | null = null;
	let bd = R;
	for (const ed of g.edges) {
		const [ax, ay] = scr(e, g.V[ed.a]);
		const [bx, by] = scr(e, g.V[ed.b]);
		const d = segDist(x, y, ax, ay, bx, by);
		if (d < bd) {
			bd = d;
			best = [g.labels[ed.a], g.labels[ed.b]];
		}
	}
	return best;
}

/** The outline of a face (or a cap) on the sheet, to light it up while it is chosen. */
export function faceOutline(c: Ctx, e: Eye, fi: number): Pts {
	const { g } = c;
	const pts: Pts = [];
	if (g.type === "poly") {
		for (const i of g.F[fi] ?? []) pts.push(...scr(e, g.V[i]));
	} else if (g.type === "round") {
		const top = fi === ROUND_PLANES + 1;
		const r = top ? g.r2 : g.r1;
		for (let i = 0; i < 72; i++) {
			const a = (i / 72) * 2 * Math.PI;
			pts.push(...scr(e, [r * Math.cos(a), r * Math.sin(a), top ? g.h : 0]));
		}
	}
	return pts;
}

// ---------- from the network ----------
/** The most constructions a sheet keeps (ADR 0038). */
export const MAX_CONS = 64;
const isStr = (v: unknown): v is string =>
	typeof v === "string" && v.length <= 40;
const isNum = (v: unknown): v is number =>
	typeof v === "number" && Number.isFinite(v);
const strs = (v: unknown, n: number) =>
	Array.isArray(v) && v.length >= n && v.length <= 12 && v.every(isStr);

/**
 * The constructions of a sheet as they came from the network or a paste, made safe (like
 * `sanitizeFns`): unknown kinds and broken entries are left out, at most MAX_CONS are kept.
 */
export function sanitizeCons(raw: unknown): Con[] {
	if (!Array.isArray(raw)) return [];
	const out: Con[] = [];
	for (const r of raw) {
		if (out.length === MAX_CONS) break;
		if (!r || typeof r !== "object") continue;
		const x = r as Record<string, unknown>;
		if (
			!isStr(x.id) ||
			typeof x.color !== "string" ||
			!/^#[0-9a-f]{6}$/i.test(x.color)
		)
			continue;
		const base = { id: x.id, color: x.color };
		const name = isStr(x.name) ? x.name : "";
		if (x.kind === "pt") {
			const on = x.on as Record<string, unknown> | undefined;
			if (!on || typeof on !== "object") continue;
			let ok: On | null = null;
			if (strs(on.e, 2) && (on.e as string[]).length === 2 && isNum(on.t))
				ok = { e: on.e as [string, string], t: Math.min(1, Math.max(0, on.t)) };
			else if (
				isNum(on.f) &&
				Array.isArray(on.w) &&
				on.w.length <= 12 &&
				on.w.every(isNum)
			)
				ok = { f: on.f, w: on.w as number[] };
			else if ((on.c === 0 || on.c === 1) && isNum(on.a))
				ok = { c: on.c, a: on.a };
			if (ok) out.push({ ...base, kind: "pt", on: ok, name });
		} else if (x.kind === "seg" && isStr(x.a) && isStr(x.b))
			out.push({ ...base, kind: "seg", a: x.a, b: x.b });
		else if (x.kind === "ang" && strs(x.p, 3))
			out.push({
				...base,
				kind: "ang",
				p: (x.p as string[]).slice(0, 3),
				name,
			});
		else if (x.kind === "lp" && isStr(x.s) && isNum(x.f))
			out.push({ ...base, kind: "lp", s: x.s, f: x.f, name });
		else if (
			x.kind === "dih" &&
			Array.isArray(x.f) &&
			x.f.length === 2 &&
			x.f.every(isNum)
		)
			out.push({ ...base, kind: "dih", f: x.f as number[], name });
		else if (x.kind === "poly" && strs(x.p, 3))
			out.push({ ...base, kind: "poly", p: x.p as string[] });
		else if (x.kind === "cut" && strs(x.p, 3))
			out.push({ ...base, kind: "cut", p: (x.p as string[]).slice(0, 3) });
	}
	return out;
}

/** The constructions of a sheet, made safe once per version of the element. */
const consCache = new WeakMap<object, Con[]>();
export function consOf(el: { cons?: unknown }): Con[] {
	let c = consCache.get(el);
	if (!c) {
		c = sanitizeCons(el.cons);
		consCache.set(el, c);
	}
	return c;
}
