/**
 * Points on the function graphs of a coordinate plane (R-160): the places they snap to (zeros,
 * maxima, minima, the y intercept, crossings, the start of a root) and how a point keeps its place
 * when the coefficients change. Everything is in the plane's units and computed on the client.
 */
import { evalFn, type PlaneFn } from "./functions";

export type SpotKind = "zero" | "max" | "min" | "cross" | "start" | "y";
export type PointKind = SpotKind | "x";

/** A place on a graph a point can be put at. */
export interface Spot {
	kind: PointKind;
	f: string;
	/** The second function of a crossing. */
	g?: string;
	/** Which place of this kind it is, where that stays meaningful as coefficients change. */
	n?: number;
	x: number;
	y: number;
}

/** A point put on a graph, as the plane stores it. */
export interface PlanePoint {
	id: string;
	name: string;
	f: string;
	g?: string;
	kind: PointKind;
	/** Where it was put: what an ordinary point and a crossing go by. */
	x: number;
	n?: number;
	/** True hides its coordinates, so they can be read from the graph first. */
	hide?: boolean;
}

export const MAX_PLANE_POINTS = 32;
const MAX_NAME = 6;

export const SPOT_NAMES: Record<PointKind, string> = {
	zero: "Miejsce zerowe",
	max: "Maksimum",
	min: "Minimum",
	cross: "Przecięcie wykresów",
	start: "Początek wykresu",
	y: "Przecięcie z osią y",
	x: "Punkt",
};

/** Which place wins where several fall together: the zero of y = x² is its minimum too. */
const PRIORITY: Record<PointKind, number> = {
	zero: 0,
	max: 1,
	min: 1,
	cross: 2,
	start: 3,
	y: 4,
	x: 5,
};

/** A value a hair off a short decimal is that decimal. */
const clean = (v: number): number => {
	const r = Math.round(v * 1e6) / 1e6;
	return Math.abs(v - r) < 1e-9 ? r + 0 : v;
};

const PERIODIC = new Set(["sin", "cos", "tan"]);
/** The most periods listed in one window, so a huge frequency costs a bounded time. */
const MAX_PERIODS = 400;

interface Branch {
	/** The first argument of the family and its period, in u = bx + c. */
	u: number;
	period: number;
	/** The index of the member `k` periods on. */
	n: (k: number) => number;
}

/** The families of places of a trigonometric function of one kind. */
function branches(f: PlaneFn, kind: SpotKind): Branch[] {
	const [a, b, , d] = f.c;
	if (a === 0 || b === 0) return [];
	if (kind === "zero") {
		const r = -d / a;
		if (f.k === "tan")
			return [{ u: Math.atan(r), period: Math.PI, n: (k) => k }];
		if (Math.abs(r) > 1 + 1e-12) return [];
		const c = Math.min(1, Math.max(-1, r));
		const [p, q] =
			f.k === "sin"
				? [Math.asin(c), Math.PI - Math.asin(c)]
				: [Math.acos(c), -Math.acos(c)];
		return [
			{ u: p, period: 2 * Math.PI, n: (k) => 2 * k },
			{ u: q, period: 2 * Math.PI, n: (k) => 2 * k + 1 },
		];
	}
	if (f.k === "tan" || (kind !== "max" && kind !== "min")) return [];
	const top = f.k === "sin" ? Math.PI / 2 : 0;
	const u = (kind === "max") === a > 0 ? top : top + Math.PI;
	return [{ u, period: 2 * Math.PI, n: (k) => k }];
}

const periodicX = (f: PlaneFn, br: Branch, k: number) =>
	clean((br.u + k * br.period - f.c[2]) / f.c[1]);

function periodicSpots(
	f: PlaneFn,
	kind: SpotKind,
	lo: number,
	hi: number,
): Spot[] {
	const out: Spot[] = [];
	for (const br of branches(f, kind)) {
		const [b, c] = [f.c[1], f.c[2]];
		const ends = [b * lo + c, b * hi + c].sort((p, q) => p - q);
		const from = Math.ceil((ends[0] - br.u) / br.period - 1e-9);
		const to = Math.min(
			from + MAX_PERIODS,
			Math.floor((ends[1] - br.u) / br.period + 1e-9),
		);
		for (let k = from; k <= to; k++) {
			const x = periodicX(f, br, k);
			const y = kind === "zero" ? 0 : clean(evalFn(f, x));
			out.push({ kind, f: f.id, n: br.n(k), x, y });
		}
	}
	return out;
}

/** The roots of ax² + bx + c in order, a double one twice. */
function quadRoots(a: number, b: number, c: number): number[] {
	if (a === 0) return b === 0 ? [] : [-c / b];
	let d = b * b - 4 * a * c;
	if (Math.abs(d) < 1e-9 * Math.max(1, b * b)) d = 0;
	if (d < 0) return [];
	const s = Math.sqrt(d);
	return [(-b - s) / (2 * a), (-b + s) / (2 * a)].sort((p, q) => p - q);
}

function bisect(h: (x: number) => number, lo: number, hi: number): number {
	let a = lo;
	let b = hi;
	const sa = Math.sign(h(a));
	for (let i = 0; i < 80; i++) {
		const m = (a + b) / 2;
		const v = h(m);
		if (v === 0) return m;
		if (Math.sign(v) === sa) a = m;
		else b = m;
	}
	return (a + b) / 2;
}

function cubicRoots(f: PlaneFn): number[] {
	const [a, b, c, d] = f.c;
	if (a === 0) return quadRoots(b, c, d);
	const h = (x: number) => evalFn(f, x);
	// Every root lies within the Cauchy bound; between the turns the cubic is monotonic.
	const bound =
		1 + Math.max(Math.abs(b), Math.abs(c), Math.abs(d)) / Math.abs(a);
	const turns = quadRoots(3 * a, 2 * b, c);
	const tiny = 1e-9 * Math.max(1, Math.abs(d));
	const out: number[] = [];
	const edges = [-bound, ...turns, bound];
	for (let i = 0; i < edges.length; i++) {
		const x = edges[i];
		// A turn on the axis is a double (or triple) root.
		if (i > 0 && i < edges.length - 1 && Math.abs(h(x)) <= tiny) out.push(x);
		const next = edges[i + 1];
		if (next === undefined) break;
		const p = h(x);
		const q = h(next);
		if (Math.abs(p) > tiny && Math.abs(q) > tiny && p * q < 0)
			out.push(bisect(h, x, next));
	}
	return out.sort((p, q) => p - q);
}

/** The places of one kind of a function that is not periodic, in order of x. */
function finiteXs(f: PlaneFn, kind: SpotKind): number[] {
	const [a, b, c] = f.c;
	if (kind === "y") return [0];
	if (kind === "start") return f.k === "sqrt" && a !== 0 ? [b] : [];
	// The quadratic as ax² + bx + c, whichever form it is written in.
	const [qb, qc] = f.canon ? [-2 * a * b, a * b * b + c] : [b, c];
	if (kind === "zero") {
		switch (f.k) {
			case "linear":
				return a === 0 ? [] : [-b / a];
			case "quad":
				return quadRoots(a, qb, qc);
			case "cubic":
				return cubicRoots(f);
			case "abs": {
				if (a === 0) return [];
				const t = -c / a;
				return t < 0 ? [] : [b - t, b + t];
			}
			case "sqrt": {
				if (a === 0) return [];
				const t = -c / a;
				return t < 0 ? [] : [b + t * t];
			}
			case "log":
				return a !== 0 && b > 0 && b !== 1 ? [1] : [];
			case "hom":
				return a === 0 || c === 0 ? [] : [b - a / c];
			default:
				return [];
		}
	}
	const max = kind === "max";
	if (f.k === "quad") return a !== 0 && max === a < 0 ? [-qb / (2 * a)] : [];
	if (f.k === "abs") return a !== 0 && max === a < 0 ? [b] : [];
	if (f.k !== "cubic") return [];
	if (a === 0) return b !== 0 && max === b < 0 ? [-c / (2 * b)] : [];
	const turns = quadRoots(3 * a, 2 * b, c);
	if (turns.length < 2 || turns[1] - turns[0] < 1e-9) return [];
	return [turns[(max ? a > 0 : a < 0) ? 0 : 1]];
}

function finiteSpots(f: PlaneFn, kind: SpotKind): Spot[] {
	return finiteXs(f, kind).flatMap((raw, n) => {
		const x = clean(raw);
		const y = kind === "zero" ? 0 : clean(evalFn(f, x));
		return Number.isFinite(x) && Number.isFinite(y)
			? [{ kind, f: f.id, n, x, y }]
			: [];
	});
}

/** The x of the smallest |h| between two samples (golden section). */
function lowest(h: (x: number) => number, lo: number, hi: number): number {
	const r = (Math.sqrt(5) - 1) / 2;
	let a = lo;
	let b = hi;
	for (let i = 0; i < 60; i++) {
		const p = b - r * (b - a);
		const q = a + r * (b - a);
		if (Math.abs(h(p)) < Math.abs(h(q))) b = q;
		else a = p;
	}
	return (a + b) / 2;
}

/** Where two graphs cross or touch in a window. */
function crossings(f: PlaneFn, g: PlaneFn, lo: number, hi: number): Spot[] {
	const h = (x: number) => evalFn(f, x) - evalFn(g, x);
	const n = Math.max(200, Math.min(4000, Math.ceil((hi - lo) / 0.02)));
	const xs = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
	const vs = xs.map(h);
	const zero = (v: number) => Math.abs(v) < 1e-9;
	const found: number[] = [];
	/** Keeps a candidate where the graphs really meet: not the jump over a pole. */
	const keep = (raw: number, tolerance: number) => {
		const x = clean(Math.round(raw * 1e7) / 1e7);
		const at = Math.abs(h(x)) <= Math.abs(h(raw)) ? x : raw;
		if (!(Math.abs(h(at)) < tolerance)) return;
		if (!found.some((q) => Math.abs(q - at) < 1e-3)) found.push(at);
	};
	for (let i = 0; i <= n; i++) {
		const v = vs[i];
		if (!Number.isFinite(v)) continue;
		const p = vs[i - 1];
		const q = vs[i + 1];
		if (zero(v)) {
			// Graphs that run together over a stretch have no single point there.
			if (!(zero(p ?? Number.NaN) || zero(q ?? Number.NaN))) keep(xs[i], 1e-6);
			continue;
		}
		if (!Number.isFinite(q) || zero(q)) continue;
		if (v * q < 0) keep(bisect(h, xs[i], xs[i + 1]), 1e-5);
		else if (
			Number.isFinite(p) &&
			p * v > 0 &&
			Math.abs(v) < 0.01 &&
			Math.abs(v) <= Math.abs(p) &&
			Math.abs(v) <= Math.abs(q)
		)
			keep(lowest(h, xs[i - 1], xs[i + 1]), 1e-7);
	}
	return found.map((x) => ({
		kind: "cross" as const,
		f: f.id,
		g: g.id,
		x: clean(x),
		y: clean(evalFn(f, x)),
	}));
}

const KINDS: SpotKind[] = ["zero", "max", "min", "start", "y"];

/** Every place to snap to with x between `lo` and `hi`; one of each kind at a place. */
export function spotsOf(fns: PlaneFn[], lo: number, hi: number): Spot[] {
	const out: Spot[] = [];
	const inside = (s: Spot) => s.x >= lo - 1e-9 && s.x <= hi + 1e-9;
	fns.forEach((f, i) => {
		for (const kind of KINDS) {
			const all =
				PERIODIC.has(f.k) && kind !== "y"
					? periodicSpots(f, kind, lo, hi)
					: finiteSpots(f, kind).filter(inside);
			all.sort((p, q) => p.x - q.x);
			out.push(...all.filter((s, j) => j === 0 || s.x - all[j - 1].x > 1e-6));
		}
		for (const g of fns.slice(i + 1))
			out.push(...crossings(f, g, lo, hi).filter(inside));
	});
	return out;
}

/** How far around its old place a crossing is looked for, in units. */
const CROSS_REACH = 50;

/** Where a stored point is now; null while its function or its place is gone. */
export function pointAt(
	p: PlanePoint,
	fns: PlaneFn[],
): { x: number; y: number } | null {
	const f = fns.find((q) => q.id === p.f);
	if (!f) return null;
	if (p.kind === "x") {
		const y = evalFn(f, p.x);
		return Number.isFinite(y) ? { x: p.x, y } : null;
	}
	if (p.kind === "cross") {
		const g = fns.find((q) => q.id === p.g);
		if (!g) return null;
		const near = crossings(f, g, p.x - CROSS_REACH, p.x + CROSS_REACH).sort(
			(a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x),
		)[0];
		return near ? { x: near.x, y: near.y } : null;
	}
	if (PERIODIC.has(f.k) && p.kind !== "y") {
		const n = p.n ?? 0;
		for (const br of branches(f, p.kind)) {
			const k = (n - br.n(0)) / (br.n(1) - br.n(0));
			if (!Number.isInteger(k)) continue;
			const x = periodicX(f, br, k);
			return { x, y: p.kind === "zero" ? 0 : clean(evalFn(f, x)) };
		}
		return null;
	}
	const s = finiteSpots(f, p.kind).find((q) => q.n === (p.n ?? 0));
	return s ? { x: s.x, y: s.y } : null;
}

/** A point at a place. */
export function pointFrom(s: Spot, id: string, name: string): PlanePoint {
	return {
		id,
		name,
		f: s.f,
		...(s.g ? { g: s.g } : {}),
		kind: s.kind,
		x: s.x,
		...(s.n !== undefined ? { n: s.n } : {}),
	};
}

/** Samples along x on each side of a press when looking for the graph under it. */
const NEAR_SAMPLES = 40;

/**
 * Where a press at (x, y) puts a point: the place to snap to within `reach` (units), else on the
 * graph passing there with x on a multiple of `step`; null away from every graph. `only` keeps
 * to one function (a point dragged along its graph).
 */
export function snapOnGraph(o: {
	fns: PlaneFn[];
	x: number;
	y: number;
	reach: number;
	/** The window of x shown on the sheet. */
	lo: number;
	hi: number;
	step: number;
	only?: string;
}): Spot | null {
	const { x, y, reach, only } = o;
	const dist = (px: number, py: number) => Math.hypot(px - x, py - y);
	let best: Spot | null = null;
	let score = Number.POSITIVE_INFINITY;
	const lo = Math.max(o.lo, x - reach);
	const hi = Math.min(o.hi, x + reach);
	if (lo > hi) return null;
	for (const s of spotsOf(o.fns, lo, hi)) {
		if (only && s.f !== only && s.g !== only) continue;
		const d = dist(s.x, s.y);
		if (d > reach) continue;
		const v = d + PRIORITY[s.kind] * reach * 0.15;
		if (v < score) {
			score = v;
			best = s;
		}
	}
	if (best) return best;
	let near: { f: PlaneFn; x: number; d: number } | null = null;
	for (const f of o.fns) {
		if (only && f.id !== only) continue;
		for (let i = 0; i <= NEAR_SAMPLES * 2; i++) {
			const px = x + (reach * (i - NEAR_SAMPLES)) / NEAR_SAMPLES;
			if (px < o.lo || px > o.hi) continue;
			const d = dist(px, evalFn(f, px));
			if (d <= reach && (!near || d < near.d)) near = { f, x: px, d };
		}
	}
	if (!near) return null;
	const { f } = near;
	let px = clean(Math.round(near.x / o.step) * o.step);
	// On a steep graph the step would jump far from the finger: hundredths then.
	if (!(dist(px, evalFn(f, px)) <= reach * 2))
		px = Math.round(near.x * 100) / 100;
	const py = evalFn(f, px);
	return Number.isFinite(py)
		? { kind: "x", f: f.id, x: px, y: clean(py) }
		: null;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUWZ";

export function nextPlaneName(points: PlanePoint[]): string {
	const used = new Set(points.map((p) => p.name));
	for (let i = 0; ; i++)
		for (const l of LETTERS) {
			const name = i ? `${l}${i}` : l;
			if (!used.has(name)) return name;
		}
}

const short = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const written = (v: number) =>
	String(Math.round(v * 100) / 100 + 0)
		.replace(".", ",")
		.replace("-", "−");

/** A multiple of π/12 as a fraction of π ("2π/3"); null for anything else. */
function inPi(x: number): string | null {
	const t = (x * 12) / Math.PI;
	let k = Math.round(t);
	if (Math.abs(t - k) > 1e-6) return null;
	if (k === 0) return "0";
	let d = 12;
	for (const q of [2, 2, 3])
		if (k % q === 0 && d % q === 0) {
			k /= q;
			d /= q;
		}
	const top = k === 1 ? "π" : k === -1 ? "−π" : `${written(k)}π`;
	return d === 1 ? top : `${top}/${d}`;
}

/** The coordinates as written beside a point: "(−2, 0)", "(1,5; 2,25)", "≈ (1,41; 0)". */
export function pointText(x: number, y: number, pi: boolean): string {
	const px = pi ? inPi(x) : null;
	const a = px ?? written(x);
	const b = written(y);
	const exact = (px !== null || short(x)) && short(y);
	const sep = a.includes(",") || b.includes(",") ? "; " : ", ";
	return `${exact ? "" : "≈ "}(${a}${sep}${b})`;
}

const KIND_SET = new Set(Object.keys(PRIORITY));
const isId = (v: unknown): v is string =>
	typeof v === "string" && v !== "" && v.length <= 64;

/** Reads the points of a plane from untrusted data; null unless every one is well formed. */
export function sanitizePlanePoints(raw: unknown): PlanePoint[] | null {
	if (!Array.isArray(raw) || raw.length > MAX_PLANE_POINTS) return null;
	const out: PlanePoint[] = [];
	for (const r of raw) {
		if (typeof r !== "object" || r === null) return null;
		const { id, name, f, g, kind, x, n, hide } = r as Record<string, unknown>;
		if (!isId(id) || !isId(f) || (g !== undefined && !isId(g))) return null;
		if (typeof name !== "string" || !name.trim() || name.length > MAX_NAME)
			return null;
		if (typeof kind !== "string" || !KIND_SET.has(kind)) return null;
		if (typeof x !== "number" || !(Math.abs(x) <= 1e6)) return null;
		if (
			n !== undefined &&
			!(Number.isInteger(n) && Math.abs(n as number) <= 1e9)
		)
			return null;
		if (hide !== undefined && typeof hide !== "boolean") return null;
		out.push({
			id,
			name,
			f,
			...(g !== undefined ? { g: g as string } : {}),
			kind: kind as PointKind,
			x,
			...(n !== undefined ? { n: n as number } : {}),
			...(hide ? { hide: true } : {}),
		});
	}
	return out;
}
