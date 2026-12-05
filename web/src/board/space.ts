/**
 * A solid in a 3D coordinate system (R-132, ADR 0036): the solids, the camera and what is seen of
 * them, as plain numbers. The renderer draws the scene worked out here; nothing in this module
 * touches a canvas, so it is tested on its own.
 *
 * The world: z points up, x towards the viewer of the front view, y to their right (right-handed);
 * one unit is one cell of the floor grid. A solid stands on the plane xy, the middle of its base
 * at the origin.
 */
import { clamp } from "./clamp";

export type V3 = [number, number, number];

export type SpaceKind =
	| "cube"
	| "cuboid"
	| "prism3"
	| "prism6"
	| "pyr4"
	| "pyr6"
	| "tetra"
	| "frustum4"
	| "octa"
	| "cylinder"
	| "cone"
	| "conefr"
	| "sphere";

/** How a sheet is looked at: shared by everyone on the board, but never an undo step. */
export interface SpaceCam {
	/** Degrees around the axis z; 0 looks from +x (the front view). */
	yaw: number;
	/** Degrees above the floor, from -90 (from below) to 90 (from the top). */
	pitch: number;
	zoom: number;
	/** Where the scene is moved to on the sheet, in grid units. */
	pan: [number, number];
	/** Perspective; missing means a parallel projection, which keeps true shapes in the views. */
	persp?: boolean;
}

/**
 * A solid's own shape (R-134, ADR 0039), when it is not the regular one of its sizes: the corners
 * of its base on the plane xy, where its apex stands over the base, and its height. The kind keeps
 * its vertices, edges and faces; only where they are changes, and every face stays flat.
 */
export interface SpaceShape {
	base?: [number, number][];
	apex?: [number, number];
	h: number;
}

/** One solid of a sheet: its kind, its sizes in grid units (see `SPACE_KINDS`) and its colour. */
export interface SpaceSolid {
	id: string;
	k: SpaceKind;
	d: number[];
	color: string;
	/** Its own shape (R-134); missing means the regular solid of its sizes. */
	shape?: SpaceShape;
}

/** The toggles of a sheet that change what the scene holds. */
export interface SceneOptions {
	grid: boolean;
	axes: boolean;
	numbered: boolean;
	labels: boolean;
	hidden: boolean;
	faces: boolean;
}

/** The solids the menu offers, in its order, each with its sizes (their names and usual values). */
export const SPACE_KINDS: {
	k: SpaceKind;
	label: string;
	dims: { label: string; def: number }[];
}[] = [
	{ k: "cube", label: "Sześcian", dims: [{ label: "Krawędź a", def: 4 }] },
	{
		k: "cuboid",
		label: "Prostopadłościan",
		dims: [
			{ label: "Krawędź a", def: 4 },
			{ label: "Krawędź b", def: 3 },
			{ label: "Wysokość H", def: 4 },
		],
	},
	{
		k: "prism3",
		label: "Graniastosłup trójkątny",
		dims: [
			{ label: "Krawędź podstawy a", def: 4 },
			{ label: "Wysokość H", def: 4 },
		],
	},
	{
		k: "prism6",
		label: "Graniastosłup sześciokątny",
		dims: [
			{ label: "Krawędź podstawy a", def: 2 },
			{ label: "Wysokość H", def: 4 },
		],
	},
	{
		k: "pyr4",
		label: "Ostrosłup czworokątny",
		dims: [
			{ label: "Krawędź podstawy a", def: 4 },
			{ label: "Wysokość H", def: 5 },
		],
	},
	{
		k: "pyr6",
		label: "Ostrosłup sześciokątny",
		dims: [
			{ label: "Krawędź podstawy a", def: 2.5 },
			{ label: "Wysokość H", def: 5 },
		],
	},
	{
		k: "tetra",
		label: "Czworościan foremny",
		dims: [{ label: "Krawędź a", def: 4.5 }],
	},
	{
		k: "frustum4",
		label: "Ostrosłup ścięty",
		dims: [
			{ label: "Krawędź dolnej podstawy a", def: 4 },
			{ label: "Krawędź górnej podstawy b", def: 2 },
			{ label: "Wysokość H", def: 3 },
		],
	},
	{
		k: "octa",
		label: "Ośmiościan foremny",
		dims: [{ label: "Krawędź a", def: 3.5 }],
	},
	{
		k: "cylinder",
		label: "Walec",
		dims: [
			{ label: "Promień r", def: 2 },
			{ label: "Wysokość H", def: 4 },
		],
	},
	{
		k: "cone",
		label: "Stożek",
		dims: [
			{ label: "Promień r", def: 2 },
			{ label: "Wysokość H", def: 5 },
		],
	},
	{
		k: "conefr",
		label: "Stożek ścięty",
		dims: [
			{ label: "Promień dolny R", def: 2.5 },
			{ label: "Promień górny r", def: 1.5 },
			{ label: "Wysokość H", def: 4 },
		],
	},
	{ k: "sphere", label: "Kula", dims: [{ label: "Promień r", def: 2.5 }] },
];

/** The range of every size, in grid units (R-132). */
export const DIM_MIN = 0.5;
export const DIM_MAX = 8;
export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 4;
const PAN_MAX = 20;
/** The most solids a sheet keeps; one for now, a list so more need no new format (ADR 0036). */
const MAX_SOLIDS = 1;

/** The solids whose base corners can be moved, with how many there are (R-134). */
export const BASE_CORNERS: Partial<Record<SpaceKind, number>> = {
	cube: 4,
	cuboid: 4,
	prism3: 3,
	prism6: 6,
	pyr4: 4,
	pyr6: 6,
	tetra: 3,
};
/** The solids whose apex can stand anywhere over the base (R-134). */
export const APEX_KINDS: SpaceKind[] = ["pyr4", "pyr6", "tetra", "cone"];
/** The shortest side a moved base keeps, in grid units. */
const SIDE_MIN = 0.25;

/** The colours a solid can take: dark enough for its edges, light enough tinted on its faces. */
export const SPACE_COLORS = [
	"#2b59c3",
	"#1f9d6b",
	"#d6455d",
	"#7a4fd6",
	"#e07a1f",
	"#3d4150",
];

/** The usual view: three quarters, a little from above. */
export const DEFAULT_CAM: SpaceCam = {
	yaw: 35,
	pitch: 24,
	zoom: 1,
	pan: [0, 0],
};

/** The ready views of the strip: front, side, top and three quarters. */
export const VIEWS = {
	front: { yaw: 0, pitch: 0 },
	side: { yaw: 90, pitch: 0 },
	top: { yaw: 0, pitch: 90 },
	iso: { yaw: 35, pitch: 24 },
} as const;

/** How many degrees one screen pixel of a drag turns the view. */
export const DEG_PER_PX = 0.42;

/** An angle in degrees brought to (-180, 180]. */
export const wrap180 = (a: number): number => {
	const w = (((a + 180) % 360) + 360) % 360;
	return w === 0 ? 180 : w - 180;
};

const num = (v: unknown, def: number): number =>
	typeof v === "number" && Number.isFinite(v) ? v : def;

/** The camera as stored, made safe: anything broken or missing takes its usual value. */
export function camOf(raw: unknown): SpaceCam {
	const c = (raw && typeof raw === "object" ? raw : {}) as Record<
		string,
		unknown
	>;
	const pan = Array.isArray(c.pan) ? c.pan : [];
	return {
		yaw: wrap180(num(c.yaw, DEFAULT_CAM.yaw)),
		pitch: clamp(num(c.pitch, DEFAULT_CAM.pitch), -90, 90),
		zoom: clamp(num(c.zoom, 1), ZOOM_MIN, ZOOM_MAX),
		pan: [
			clamp(num(pan[0], 0), -PAN_MAX, PAN_MAX),
			clamp(num(pan[1], 0), -PAN_MAX, PAN_MAX),
		],
		...(c.persp === true ? { persp: true } : {}),
	};
}

/** A new solid of a kind with its usual sizes. */
export function defaultSolid(
	k: SpaceKind = "cube",
	color = SPACE_COLORS[0],
): SpaceSolid {
	const spec = SPACE_KINDS.find((s) => s.k === k) ?? SPACE_KINDS[0];
	return { id: "s1", k: spec.k, d: spec.dims.map((p) => p.def), color };
}

/**
 * One solid as it came from the network or a paste, made safe (like `sanitizeFns`, ADR 0020): an
 * unknown kind is refused, sizes are held in range and missing ones take their usual value.
 */
export function sanitizeSolid(raw: unknown): SpaceSolid | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Record<string, unknown>;
	const spec = SPACE_KINDS.find((s) => s.k === r.k);
	if (!spec) return null;
	const d = Array.isArray(r.d) ? r.d : [];
	const shape = sanitizeShape(spec.k, r.shape);
	return {
		id: typeof r.id === "string" && r.id.length <= 32 ? r.id : "s1",
		k: spec.k,
		d: spec.dims.map((p, i) => clamp(num(d[i], p.def), DIM_MIN, DIM_MAX)),
		color:
			typeof r.color === "string" && /^#[0-9a-f]{6}$/i.test(r.color)
				? r.color.toLowerCase()
				: SPACE_COLORS[0],
		...(shape ? { shape } : {}),
	};
}

const xyOf = (v: unknown): [number, number] | null =>
	Array.isArray(v) &&
	typeof v[0] === "number" &&
	typeof v[1] === "number" &&
	Number.isFinite(v[0]) &&
	Number.isFinite(v[1])
		? [clamp(v[0], -DIM_MAX, DIM_MAX), clamp(v[1], -DIM_MAX, DIM_MAX)]
		: null;

/**
 * Whether the corners make a convex polygon going counter-clockwise, once round, with no side
 * shorter than SIDE_MIN: a base whose faces stay flat and whose solid is convex (ADR 0039).
 */
export function convexBase(B: [number, number][]): boolean {
	const n = B.length;
	if (n < 3) return false;
	let turn = 0;
	for (let i = 0; i < n; i++) {
		const a = B[i];
		const b = B[(i + 1) % n];
		const c = B[(i + 2) % n];
		const ux = b[0] - a[0];
		const uy = b[1] - a[1];
		const vx = c[0] - b[0];
		const vy = c[1] - b[1];
		if (Math.hypot(ux, uy) < SIDE_MIN) return false;
		if (ux * vy - uy * vx <= 1e-9) return false;
		turn += Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
	}
	return Math.abs(turn - 2 * Math.PI) < 1e-6;
}

/** A solid's own shape made safe; null when it does not fit its kind (the solid is regular then). */
export function sanitizeShape(k: SpaceKind, raw: unknown): SpaceShape | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Record<string, unknown>;
	const corners = BASE_CORNERS[k];
	const apexOk = APEX_KINDS.includes(k);
	if (!corners && !apexOk) return null;
	if (typeof r.h !== "number" || !Number.isFinite(r.h)) return null;
	const out: SpaceShape = { h: clamp(r.h, DIM_MIN, DIM_MAX) };
	if (r.base !== undefined) {
		if (!corners || !Array.isArray(r.base) || r.base.length !== corners)
			return null;
		const base = r.base.map(xyOf);
		if (base.some((p) => !p)) return null;
		const ok = base as [number, number][];
		if (!convexBase(ok)) return null;
		out.base = ok;
	}
	if (r.apex !== undefined) {
		const apex = apexOk ? xyOf(r.apex) : null;
		if (!apex) return null;
		out.apex = apex;
	}
	return out;
}

/** The kind's name for a solid that is no longer regular (R-134). */
const GENERAL: Partial<Record<SpaceKind, string>> = {
	cube: "Graniastosłup czworokątny",
	cuboid: "Graniastosłup czworokątny",
	prism3: "Graniastosłup trójkątny",
	prism6: "Graniastosłup sześciokątny",
	pyr4: "Ostrosłup czworokątny",
	pyr6: "Ostrosłup sześciokątny",
	tetra: "Ostrosłup trójkątny",
	cone: "Stożek",
};

/** The name of a solid as the menu shows it: a changed one by its general kind, "pochyły" if so. */
export function solidLabel(s: SpaceSolid): string {
	const spec = SPACE_KINDS.find((x) => x.k === s.k) ?? SPACE_KINDS[0];
	if (!s.shape) return spec.label;
	const name = GENERAL[s.k] ?? spec.label;
	const a = s.shape.apex;
	return a && (Math.abs(a[0]) > 1e-9 || Math.abs(a[1]) > 1e-9)
		? `${name} pochyły`
		: name;
}

/**
 * The shape of the regular solid of a kind and sizes: where a change of its shape starts from.
 * Null for the solids that have only their sizes (R-134).
 */
export function regularShape(s: SpaceSolid): SpaceShape | null {
	const corners = BASE_CORNERS[s.k];
	const apexOk = APEX_KINDS.includes(s.k);
	if (!corners && !apexOk) return null;
	const [p, q = p, r = q] = s.d;
	const h =
		s.k === "cube" || s.k === "cone"
			? s.k === "cube"
				? p
				: q
			: s.k === "cuboid"
				? r
				: s.k === "tetra"
					? p * Math.sqrt(2 / 3)
					: q;
	const out: SpaceShape = { h };
	if (corners)
		out.base = regularBase(s).map((v): [number, number] => [v[0], v[1]]);
	if (apexOk) out.apex = [0, 0];
	return out;
}

/** The list of solids made safe; null when nothing valid is left. */
export function sanitizeSolids(raw: unknown): SpaceSolid[] | null {
	if (!Array.isArray(raw)) return null;
	const out: SpaceSolid[] = [];
	for (const s of raw) {
		const ok = sanitizeSolid(s);
		if (ok) out.push(ok);
		if (out.length === MAX_SOLIDS) break;
	}
	return out.length ? out : null;
}

/** The solid a sheet shows: its first valid one, or the usual cube. */
export const solidOf = (el: { solids?: unknown }): SpaceSolid =>
	(Array.isArray(el.solids) ? sanitizeSolid(el.solids[0]) : null) ??
	defaultSolid();

/**
 * The toggles of a sheet with their usual values: on, and only "off" is stored, except the
 * numbers, stored only when on (as on the coordinate plane, R-084).
 */
export const optionsOf = (el: {
	grid?: boolean;
	showAxes?: boolean;
	numbered?: boolean;
	labels?: boolean;
	hidden?: boolean;
	faces?: boolean;
}): SceneOptions => ({
	grid: el.grid !== false,
	axes: el.showAxes !== false,
	numbered: el.numbered === true,
	labels: el.labels !== false,
	hidden: el.hidden !== false,
	faces: el.faces !== false,
});

// ---------- vectors ----------
const DEG = Math.PI / 180;
export const add = (a: V3, b: V3): V3 => [
	a[0] + b[0],
	a[1] + b[1],
	a[2] + b[2],
];
export const sub = (a: V3, b: V3): V3 => [
	a[0] - b[0],
	a[1] - b[1],
	a[2] - b[2],
];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3): number =>
	a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
export const lerp3 = (a: V3, b: V3, t: number): V3 => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
];
/** A number with at most two decimals and a decimal comma, as the sheet labels show it. */
export const fmt = (x: number) =>
	String(Math.round(x * 100) / 100).replace(".", ",");

// ---------- solids ----------
interface Plane {
	n: V3;
	d: number;
}
/** A convex polyhedron: vertices, faces (outward, counter-clockwise), edges and vertex names. */
export interface PolyGeometry {
	type: "poly";
	V: V3[];
	F: number[][];
	normals: V3[];
	planes: Plane[];
	edges: { a: number; b: number; faces: number[] }[];
	/** The faces each vertex belongs to. */
	vfaces: number[][];
	labels: string[];
	topZ: number;
	reach: number;
}
/**
 * A cylinder, a cone or a truncated cone: radii at the bottom and at the top, and the height; the
 * middle of the top, over the origin unless the cone is oblique (R-134).
 */
export interface RoundGeometry {
	type: "round";
	r1: number;
	r2: number;
	h: number;
	top: V3;
	/** The side as many flat strips and the two caps, for what hides behind it. */
	planes: Plane[];
	named: [string, V3][];
	topZ: number;
	reach: number;
}
export interface BallGeometry {
	type: "sphere";
	c: V3;
	r: number;
	named: [string, V3][];
	topZ: number;
	reach: number;
}
export type Geometry = PolyGeometry | RoundGeometry | BallGeometry;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** The radius of the circle around a regular n-gon of side a. */
const regR = (n: number, a: number) => a / (2 * Math.sin(Math.PI / n));
/** A regular n-gon at height z, counter-clockwise, its first edge AB facing the front (+x). */
const ring = (n: number, R: number, z: number): V3[] => {
	const out: V3[] = [];
	for (let k = 0; k < n; k++) {
		const t = -Math.PI / n + (k * 2 * Math.PI) / n;
		out.push([R * Math.cos(t), R * Math.sin(t), z]);
	}
	return out;
};

/** The base corners of the regular solid of a kind with corners (R-134), on the plane xy. */
function regularBase(s: SpaceSolid): V3[] {
	const [p, q = p] = s.d;
	switch (s.k) {
		case "cube":
		case "cuboid": {
			const a = p;
			const b = s.k === "cube" ? p : q;
			return [
				[b / 2, -a / 2, 0],
				[b / 2, a / 2, 0],
				[-b / 2, a / 2, 0],
				[-b / 2, -a / 2, 0],
			];
		}
		case "prism3":
		case "tetra":
			return ring(3, regR(3, p), 0);
		case "prism6":
		case "pyr6":
			return ring(6, regR(6, p), 0);
		default:
			return ring(4, regR(4, p), 0);
	}
}

function polyOf(V: V3[], F: number[][], labels: string[]): PolyGeometry {
	const normals = F.map((f) =>
		norm(cross(sub(V[f[1]], V[f[0]]), sub(V[f[2]], V[f[1]]))),
	);
	const planes = F.map((f, i) => ({
		n: normals[i],
		d: dot(normals[i], V[f[0]]),
	}));
	const vfaces: number[][] = V.map(() => []);
	const edges = new Map<string, { a: number; b: number; faces: number[] }>();
	F.forEach((f, fi) => {
		f.forEach((a, k) => {
			vfaces[a].push(fi);
			const b = f[(k + 1) % f.length];
			const key = a < b ? `${a}-${b}` : `${b}-${a}`;
			let e = edges.get(key);
			if (!e) {
				e = { a: Math.min(a, b), b: Math.max(a, b), faces: [] };
				edges.set(key, e);
			}
			e.faces.push(fi);
		});
	});
	return {
		type: "poly",
		V,
		F,
		normals,
		planes,
		edges: [...edges.values()],
		vfaces,
		labels,
		topZ: Math.max(...V.map((p) => p[2])),
		reach: Math.max(...V.map((p) => Math.hypot(p[0], p[1]))),
	};
}

/** A solid between two polygons of the same number of corners: prisms and frustums. */
function prismLike(B: V3[], T: V3[]): PolyGeometry {
	const n = B.length;
	const F = [B.map((_, i) => i).reverse(), T.map((_, i) => n + i)];
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		F.push([i, j, n + j, n + i]);
	}
	const base = LETTERS.slice(0, n).split("");
	// ABCD and EFGH; past four corners the top takes primes, as textbooks do: A′B′C′…
	const labels =
		n <= 4
			? LETTERS.slice(0, 2 * n).split("")
			: [...base, ...base.map((c) => `${c}′`)];
	return polyOf([...B, ...T], F, labels);
}

function pyramid(B: V3[], top: V3, apex = "S"): PolyGeometry {
	const n = B.length;
	const F = [B.map((_, i) => i).reverse()];
	for (let i = 0; i < n; i++) F.push([i, (i + 1) % n, n]);
	return polyOf([...B, top], F, [...LETTERS.slice(0, n).split(""), apex]);
}

function octahedron(a: number): PolyGeometry {
	const s = a / Math.SQRT2;
	const M = ring(4, s, s);
	const F: number[][] = [];
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4;
		F.push([i, j, 4], [j, i, 5]);
	}
	return polyOf([...M, [0, 0, 2 * s], [0, 0, 0]], F, "ABCDEF".split(""));
}

/** How many flat strips stand for the side of a round solid in the test of what it hides. */
const ROUND_PLANES = 32;

function round(
	r1: number,
	r2: number,
	h: number,
	top: V3 = [0, 0, h],
): RoundGeometry {
	const planes: Plane[] = [];
	const at = (t: number, r: number, z: number): V3 => [
		r * Math.cos(t),
		r * Math.sin(t),
		z,
	];
	for (let i = 0; i < ROUND_PLANES; i++) {
		const t0 = (i * 2 * Math.PI) / ROUND_PLANES;
		const t1 = ((i + 1) * 2 * Math.PI) / ROUND_PLANES;
		const a = at(t0, r1, 0);
		const b = at(t1, r1, 0);
		const c = r2 > 0 ? at(t1, r2, h) : top;
		const n = norm(cross(sub(b, a), sub(c, b)));
		planes.push({ n, d: dot(n, a) });
	}
	planes.push({ n: [0, 0, -1], d: 0 }, { n: [0, 0, 1], d: h });
	const named: [string, V3][] = [["O", [0, 0, 0]]];
	named.push(r2 > 0 ? ["O₁", top] : ["S", top]);
	// The foot of an oblique cone's height, where it does not fall in O.
	if (Math.hypot(top[0], top[1]) > 1e-9) named.push(["H", [top[0], top[1], 0]]);
	return {
		type: "round",
		r1,
		r2,
		h,
		top,
		planes,
		named,
		topZ: h,
		reach: Math.max(r1, r2),
	};
}

/** The shape of a solid from its kind and sizes, or from its own shape (R-134). */
export function geometryOf(s: SpaceSolid): Geometry {
	const [p, q = p, r = q] = s.d;
	const sh = s.shape;
	if (sh) {
		const B: V3[] = sh.base
			? sh.base.map((v): V3 => [v[0], v[1], 0])
			: regularBase(s);
		const ax = sh.apex ?? [0, 0];
		const top: V3 = [ax[0], ax[1], sh.h];
		switch (s.k) {
			case "cube":
			case "cuboid":
			case "prism3":
			case "prism6":
				return prismLike(
					B,
					B.map((v): V3 => [v[0], v[1], sh.h]),
				);
			case "pyr4":
			case "pyr6":
				return pyramid(B, top);
			case "tetra":
				return pyramid(B, top, "D");
			case "cone":
				return round(p, 0, sh.h, top);
		}
	}
	const box = (a: number, b: number, h: number) => {
		const B: V3[] = [
			[b / 2, -a / 2, 0],
			[b / 2, a / 2, 0],
			[-b / 2, a / 2, 0],
			[-b / 2, -a / 2, 0],
		];
		return prismLike(
			B,
			B.map((v): V3 => [v[0], v[1], h]),
		);
	};
	switch (s.k) {
		case "cube":
			return box(p, p, p);
		case "cuboid":
			return box(p, q, r);
		case "prism3":
		case "prism6": {
			const n = s.k === "prism3" ? 3 : 6;
			const B = ring(n, regR(n, p), 0);
			return prismLike(
				B,
				B.map((v): V3 => [v[0], v[1], q]),
			);
		}
		case "pyr4":
		case "pyr6":
			return pyramid(regularBase(s), [0, 0, q]);
		case "tetra":
			return pyramid(regularBase(s), [0, 0, p * Math.sqrt(2 / 3)], "D");
		case "frustum4":
			return prismLike(ring(4, regR(4, p), 0), ring(4, regR(4, q), r));
		case "octa":
			return octahedron(p);
		case "cylinder":
			return round(p, p, q);
		case "cone":
			return round(p, 0, q);
		case "conefr":
			return round(p, q, r);
		case "sphere":
			return {
				type: "sphere",
				c: [0, 0, p],
				r: p,
				named: [["O", [0, 0, p]]],
				topZ: 2 * p,
				reach: p,
			};
	}
}

// ---------- the camera ----------
/** How far the camera stands from the middle of the solid in perspective, in grid units. */
const DIST = 18;
/** How many grid units fit across the sheet at zoom 1. */
const UNITS_ACROSS = 15;

export interface View {
	/** Towards the camera, the screen's right and the screen's up, in the world. */
	d: V3;
	r: V3;
	u: V3;
	/** Board units per grid unit. */
	scale: number;
	/** A point of the world on the sheet: x, y and the depth towards the camera. */
	proj(P: V3): [number, number, number];
	/** The direction from a point towards the camera. */
	dirAt(P: V3): V3;
	/** How far the camera is from a point (endless in a parallel projection). */
	tmax(P: V3): number;
}

export interface Box {
	x0: number;
	y0: number;
	w: number;
	h: number;
}

/**
 * The camera as a turntable (ADR 0036): it circles the solid at `pitch` above the floor, the axis
 * z stays upright, and the view from the top is well defined (no singular look-at).
 */
export function makeView(cam: SpaceCam, box: Box, g: Geometry): View {
	const target: V3 = [0, 0, Math.min(g.topZ, DIM_MAX) / 2];
	const th = cam.yaw * DEG;
	const ph = cam.pitch * DEG;
	const d: V3 = [
		Math.cos(ph) * Math.cos(th),
		Math.cos(ph) * Math.sin(th),
		Math.sin(ph),
	];
	const r: V3 = [-Math.sin(th), Math.cos(th), 0];
	const u = cross(d, r);
	const scale = (Math.min(box.w, box.h) / UNITS_ACROSS) * cam.zoom;
	const cx = box.x0 + box.w / 2;
	const cy = box.y0 + box.h / 2;
	const eye = add(target, mul(d, DIST));
	const persp = cam.persp === true;
	return {
		d,
		r,
		u,
		scale,
		proj(P) {
			const q = sub(P, target);
			const zs = dot(q, d);
			const f = persp ? DIST / Math.max(0.5, DIST - zs) : 1;
			return [
				cx + (dot(q, r) * f + cam.pan[0]) * scale,
				cy - (dot(q, u) * f + cam.pan[1]) * scale,
				zs,
			];
		},
		dirAt: (P) => (persp ? norm(sub(eye, P)) : d),
		tmax: (P) => (persp ? len(sub(eye, P)) : Number.POSITIVE_INFINITY),
	};
}

/** Whether the (convex) solid hides point P from the camera: the ray to the camera is cut. */
export function occluded(g: Geometry, P: V3, view: View): boolean {
	const w = view.dirAt(P);
	const tmax = view.tmax(P);
	if (g.type === "sphere") {
		const m = sub(P, g.c);
		const b = dot(m, w);
		const c = dot(m, m) - g.r * g.r;
		if (c < -1e-9) return true;
		const disc = b * b - c;
		if (disc < 0) return false;
		const t = -b - Math.sqrt(disc);
		return t > 1e-6 && t < tmax;
	}
	// Cyrus–Beck: the part of the ray inside every plane of the solid.
	let tE = 1e-6;
	let tL = tmax;
	for (const { n, d } of g.planes) {
		const den = dot(n, w);
		const gap = d - dot(n, P);
		if (Math.abs(den) < 1e-12) {
			if (gap < 0) return false;
			continue;
		}
		const t = gap / den;
		if (den > 0) {
			if (t < tL) tL = t;
		} else if (t > tE) tE = t;
		if (tE > tL) return false;
	}
	return true;
}

// ---------- the scene ----------
/** A polyline on the sheet: x and y one after the other. */
export type Pts = number[];

export interface Scene {
	/** Board units per grid unit (for the size of what is drawn in the world). */
	unit: number;
	/** The size of the sheet against the usual 480: lines and letters grow with it. */
	k: number;
	/** The floor grid and the axes, in runs that are seen or hidden behind the solid. */
	lines: { kind: "minor" | "major" | "axis"; hid: boolean; pts: Pts }[];
	/** The faces turned to the viewer, each with how much light it gets (0 to 1). */
	faces: { pts: Pts; light: number }[];
	/** A sphere's disc with its highlight, shaded by a gradient instead of faces. */
	ball?: {
		x: number;
		y: number;
		r: number;
		hx: number;
		hy: number;
		light: [number, number, number];
	};
	/** The edges and outlines, in runs that are seen or hidden. */
	edges: { hid: boolean; pts: Pts }[];
	axes: SceneAxis[];
	labels: SceneLabel[];
}

export interface SceneAxis {
	name: "x" | "y" | "z";
	/** Seen end-on: a circle with a dot (pointing at the viewer) or a cross (away), as drawings do. */
	endOn?: { x: number; y: number; toward: boolean };
	/** Otherwise: the tip and the unit direction of its head on the sheet. */
	tip?: { x: number; y: number; dx: number; dy: number };
	/** The tip is behind the solid. */
	hid: boolean;
	label: { x: number; y: number };
	/** The marks 1 to 5 with their numbers: where, the mark's direction and whether hidden. */
	ticks: {
		x: number;
		y: number;
		px: number;
		py: number;
		text: string;
		hid: boolean;
	}[];
}

export interface SceneLabel {
	text: string;
	x: number;
	y: number;
	seen: boolean;
	/** A named point that is not a vertex (the middle of a base) gets a dot there. */
	dot?: { x: number; y: number };
}

/** The steps a line of the grid or an axis is cut into for the test of what hides it. */
const RUN_STEP = 0.25;
/** A face seen this close to edge-on counts as hidden (so a bracketed label stays bracketed). */
const EDGE_ON = 1e-6;

function runsOf(
	g: Geometry,
	P0: V3,
	P1: V3,
	view: View,
): { hid: boolean; pts: Pts }[] {
	const n = Math.max(1, Math.ceil(len(sub(P1, P0)) / RUN_STEP));
	const out: { hid: boolean; pts: Pts }[] = [];
	let cur: { hid: boolean; pts: Pts } | null = null;
	for (let i = 0; i < n; i++) {
		const a = lerp3(P0, P1, i / n);
		const b = lerp3(P0, P1, (i + 1) / n);
		const hid = occluded(g, lerp3(a, b, 0.5), view);
		if (!cur || cur.hid !== hid) {
			const pa = view.proj(a);
			cur = { hid, pts: [pa[0], pa[1]] };
			out.push(cur);
		}
		const pb = view.proj(b);
		cur.pts.push(pb[0], pb[1]);
	}
	return out;
}

/** A closed curve of the world cut into runs, seen where `seen` says so. */
function ringRuns(
	out: { hid: boolean; pts: Pts }[],
	view: View,
	at: (t: number) => V3,
	seen: (t: number, P: V3) => boolean,
): void {
	const K = 144;
	let cur: { hid: boolean; pts: Pts } | null = null;
	for (let i = 0; i < K; i++) {
		const t0 = (i / K) * 2 * Math.PI;
		const t1 = ((i + 1) / K) * 2 * Math.PI;
		const tm = (t0 + t1) / 2;
		const hid = !seen(tm, at(tm));
		if (!cur || cur.hid !== hid) {
			const p = view.proj(at(t0));
			cur = { hid, pts: [p[0], p[1]] };
			out.push(cur);
		}
		const p = view.proj(at(t1));
		cur.pts.push(p[0], p[1]);
	}
}

const circleAt = (t: number, r: number, z: number): V3 => [
	r * Math.cos(t),
	r * Math.sin(t),
	z,
];
/** The point of a round solid's top over the angle t: on the top circle, or the apex. */
const topAt = (g: RoundGeometry, t: number): V3 => [
	g.top[0] + g.r2 * Math.cos(t),
	g.top[1] + g.r2 * Math.sin(t),
	g.h,
];
/**
 * The outward normal of a round solid's side at the angle t: the tangent of the base circle across
 * the line up the side. One formula for the cylinder, the cones and the oblique cone (ADR 0039).
 */
const sideNormal = (g: RoundGeometry, t: number): V3 =>
	cross([-Math.sin(t), Math.cos(t), 0], sub(topAt(g, t), circleAt(t, g.r1, 0)));
/** The middle of the line up the side at the angle t. */
const sideMid = (g: RoundGeometry, t: number): V3 =>
	lerp3(circleAt(t, g.r1, 0), topAt(g, t), 0.5);

/** The edges of the solid as runs on the sheet, each seen or hidden. */
function edgesOf(g: Geometry, view: View): Scene["edges"] {
	const out: Scene["edges"] = [];
	if (g.type === "poly") {
		const front = g.F.map(
			(f, fi) => dot(g.normals[fi], view.dirAt(g.V[f[0]])) > EDGE_ON,
		);
		for (const e of g.edges) {
			const a = view.proj(g.V[e.a]);
			const b = view.proj(g.V[e.b]);
			out.push({
				hid: !e.faces.some((fi) => front[fi]),
				pts: [a[0], a[1], b[0], b[1]],
			});
		}
		return out;
	}
	if (g.type === "sphere") {
		const c = view.proj(g.c);
		const R = g.r * view.scale * perspScale(view, g.c);
		const K = 120;
		const outline: Pts = [];
		for (let i = 0; i <= K; i++) {
			const t = (i / K) * 2 * Math.PI;
			outline.push(c[0] + R * Math.cos(t), c[1] + R * Math.sin(t));
		}
		out.push({ hid: false, pts: outline });
		ringRuns(
			out,
			view,
			(t) => add(g.c, [g.r * Math.cos(t), g.r * Math.sin(t), 0]),
			(_t, P) => dot(sub(P, g.c), view.dirAt(P)) > 0,
		);
		return out;
	}
	const { r1, r2 } = g;
	const sideFront = (t: number, P: V3) =>
		dot(sideNormal(g, t), view.dirAt(P)) > EDGE_ON;
	const capB = view.dirAt([0, 0, 0])[2] < 0;
	ringRuns(
		out,
		view,
		(t) => circleAt(t, r1, 0),
		(t, P) => capB || sideFront(t, P),
	);
	if (r2 > 0) {
		const capT = view.dirAt(g.top)[2] > 0;
		ringRuns(
			out,
			view,
			(t) => topAt(g, t),
			(t, P) => capT || sideFront(t, P),
		);
	}
	// The outline lines of the side: where it turns away from the viewer.
	const K = 360;
	const side = (t: number) => dot(sideNormal(g, t), view.dirAt(sideMid(g, t)));
	let prev = side(0);
	for (let i = 1; i <= K; i++) {
		const t = (i / K) * 2 * Math.PI;
		const cur = side(t);
		// A side seen exactly along its axis (a cylinder from the top) has no outline lines.
		if (prev > EDGE_ON !== cur > EDGE_ON) {
			const t0 = ((i - 1) / K) * 2 * Math.PI;
			const ts = t0 + (t - t0) * (prev / (prev - cur));
			const a = view.proj(circleAt(ts, r1, 0));
			const b = view.proj(topAt(g, ts));
			out.push({ hid: false, pts: [a[0], a[1], b[0], b[1]] });
		}
		prev = cur;
	}
	return mergeRuns(out);
}

/**
 * Joins the runs of a circle that meet where it starts again: a circle seen whole is one run, not
 * two pieces that meet at the angle 0.
 */
function mergeRuns(runs: Scene["edges"]): Scene["edges"] {
	const out: Scene["edges"] = [];
	for (const r of runs) {
		const last = out[out.length - 1];
		if (
			last &&
			last.hid === r.hid &&
			r.pts.length > 4 &&
			last.pts.length > 4 &&
			Math.abs(last.pts[last.pts.length - 2] - r.pts[0]) < 1e-9 &&
			Math.abs(last.pts[last.pts.length - 1] - r.pts[1]) < 1e-9
		) {
			last.pts.push(...r.pts.slice(2));
		} else out.push({ hid: r.hid, pts: [...r.pts] });
	}
	return out;
}

/** How much nearer things look in perspective at P (1 in a parallel projection). */
function perspScale(view: View, P: V3): number {
	const a = view.proj(P);
	const b = view.proj(add(P, view.r));
	return Math.hypot(b[0] - a[0], b[1] - a[1]) / view.scale;
}

/** The faces turned to the viewer, each with how much light it gets, and a sphere's disc. */
function facesOf(g: Geometry, view: View): Pick<Scene, "faces" | "ball"> {
	// Light from the viewer's side, a little from above and from the left.
	const L = norm(
		add(add(mul(view.r, -0.45), mul(view.u, 0.62)), mul(view.d, 0.64)),
	);
	const light = (n: V3) => 0.5 + 0.5 * dot(n, L);
	const faces: Scene["faces"] = [];
	const face = (pts3: V3[], n: V3) => {
		const pts: Pts = [];
		for (const p of pts3) {
			const s = view.proj(p);
			pts.push(s[0], s[1]);
		}
		faces.push({ pts, light: light(n) });
	};
	if (g.type === "poly") {
		g.F.forEach((f, fi) => {
			const n = g.normals[fi];
			if (dot(n, view.dirAt(g.V[f[0]])) > EDGE_ON)
				face(
					f.map((i) => g.V[i]),
					n,
				);
		});
		return { faces };
	}
	if (g.type === "round") {
		const { r1, r2, h } = g;
		const N = 72;
		for (let i = 0; i < N; i++) {
			const t0 = (i * 2 * Math.PI) / N;
			const t1 = ((i + 1) * 2 * Math.PI) / N;
			const tm = (t0 + t1) / 2;
			const n = norm(sideNormal(g, tm));
			if (dot(n, view.dirAt(sideMid(g, tm))) > 0)
				face(
					[
						circleAt(t0, r1, 0),
						circleAt(t1, r1, 0),
						topAt(g, t1),
						topAt(g, t0),
					],
					n,
				);
		}
		const cap = (r: number, z: number, n: V3) => {
			const pts: V3[] = [];
			for (let i = 0; i < N; i++)
				pts.push(circleAt((i * 2 * Math.PI) / N, r, z));
			face(pts, n);
		};
		if (view.dirAt([0, 0, 0])[2] < 0) cap(r1, 0, [0, 0, -1]);
		if (r2 > 0 && view.dirAt(g.top)[2] > 0) cap(r2, h, [0, 0, 1]);
		return { faces };
	}
	const c = view.proj(g.c);
	const R = g.r * view.scale * perspScale(view, g.c);
	return {
		faces,
		ball: {
			x: c[0],
			y: c[1],
			r: R,
			hx: c[0] - R * 0.38,
			hy: c[1] - R * 0.42,
			light: [
				light(L),
				light(view.d),
				light(norm(add(mul(L, -1), mul(view.d, 0.4)))),
			],
		},
	};
}

const AXES: { name: "x" | "y" | "z"; dir: V3 }[] = [
	{ name: "x", dir: [1, 0, 0] },
	{ name: "y", dir: [0, 1, 0] },
	{ name: "z", dir: [0, 0, 1] },
];

/** The heads, letters and numbered marks of the axes. */
function axesOf(
	g: Geometry,
	view: View,
	ends: Record<"x" | "y" | "z", V3>,
	numbered: boolean,
	k: number,
): SceneAxis[] {
	const o = view.proj([0, 0, 0]);
	return AXES.map(({ name, dir }) => {
		const one = view.proj(dir);
		let ux = one[0] - o[0];
		let uy = one[1] - o[1];
		const unit = Math.hypot(ux, uy);
		if (unit < 6 * k) {
			return {
				name,
				endOn: { x: o[0], y: o[1], toward: dot(dir, view.d) > 0 },
				hid: false,
				label: { x: o[0] - 13 * k, y: o[1] + 14 * k },
				ticks: [],
			};
		}
		const end = ends[name];
		const tip = view.proj(end);
		const back = view.proj(sub(end, mul(dir, 0.5)));
		const dl = Math.hypot(tip[0] - back[0], tip[1] - back[1]) || 1;
		const hid = occluded(g, end, view);
		const lp = view.proj(add(end, mul(dir, 0.55)));
		const ticks: SceneAxis["ticks"] = [];
		if (numbered && unit >= 14 * k) {
			ux /= unit;
			uy /= unit;
			// The numbers stand on one side of their axis: below x and y, left of z.
			let px = -uy;
			let py = ux;
			if (name === "z") {
				if (px > 0) {
					px = -px;
					py = -py;
				}
			} else if (py < 0) {
				px = -px;
				py = -py;
			}
			for (let i = 1; i <= 5; i++) {
				const P = mul(dir, i);
				const s = view.proj(P);
				ticks.push({
					x: s[0],
					y: s[1],
					px,
					py,
					text: String(i),
					hid: occluded(g, P, view),
				});
			}
		}
		return {
			name,
			tip: {
				x: tip[0],
				y: tip[1],
				dx: (tip[0] - back[0]) / dl,
				dy: (tip[1] - back[1]) / dl,
			},
			hid,
			label: { x: lp[0], y: lp[1] },
			ticks,
		};
	});
}

/** The names of the vertices or of the named points, where they stand and whether seen. */
function labelsOf(g: Geometry, view: View, k: number): SceneLabel[] {
	const out: SceneLabel[] = [];
	if (g.type === "poly") {
		const front = g.F.map(
			(f, fi) => dot(g.normals[fi], view.dirAt(g.V[f[0]])) > EDGE_ON,
		);
		const P = g.V.map((p) => view.proj(p));
		const cx = P.reduce((s, p) => s + p[0], 0) / P.length;
		const cy = P.reduce((s, p) => s + p[1], 0) / P.length;
		// Vertices that fall on one point (a cube seen from the front) share one label, the hidden
		// ones in brackets, as in a drawing of views: "A (D)".
		const groups: { i: number; seen: string[]; hidden: string[] }[] = [];
		g.labels.forEach((name, i) => {
			const seen = g.vfaces[i].some((fi) => front[fi]);
			const same = groups.find(
				(x) => Math.hypot(P[x.i][0] - P[i][0], P[x.i][1] - P[i][1]) < 7 * k,
			);
			if (same) (seen ? same.seen : same.hidden).push(name);
			else
				groups.push({
					i,
					seen: seen ? [name] : [],
					hidden: seen ? [] : [name],
				});
		});
		for (const x of groups) {
			let dx = P[x.i][0] - cx;
			let dy = P[x.i][1] - cy;
			const l = Math.hypot(dx, dy);
			if (l < 1e-6) {
				dx = 0;
				dy = -1;
			} else {
				dx /= l;
				dy /= l;
			}
			const text = x.seen.length
				? x.seen.join(", ") +
					(x.hidden.length ? ` (${x.hidden.join(", ")})` : "")
				: x.hidden.join(", ");
			const off = (14 + (text.length > 2 ? 10 : 0)) * k;
			out.push({
				text,
				x: P[x.i][0] + dx * off,
				y: P[x.i][1] + dy * off,
				seen: x.seen.length > 0,
			});
		}
		return out;
	}
	for (const [name, P] of g.named) {
		const s = view.proj(P);
		const seen = !occluded(g, P, view);
		const above = name === "S";
		out.push({
			text: name,
			x: s[0] + (above ? 0 : 13 * k),
			y: s[1] + (above ? -14 * k : 12 * k),
			seen,
			dot: { x: s[0], y: s[1] },
		});
	}
	return out;
}

/** Everything drawn of a sheet for one camera: the work of one frame, without the canvas. */
export function sceneOf(
	solid: SpaceSolid,
	cam: SpaceCam,
	box: Box,
	o: SceneOptions,
): Scene {
	const g = geometryOf(solid);
	const view = makeView(cam, box, g);
	const k = Math.min(box.w, box.h) / 480;
	const half = Math.max(5, Math.ceil(g.reach) + 1);
	const lines: Scene["lines"] = [];
	const add2 = (kind: "minor" | "major" | "axis", a: V3, b: V3) => {
		for (const r of runsOf(g, a, b, view)) lines.push({ kind, ...r });
	};
	if (o.grid) {
		for (let i = -half; i <= half; i++) {
			if (i === 0 && o.axes) continue; // the axis is drawn there
			const kind = Math.abs(i) === half ? "major" : "minor";
			add2(kind, [i, -half, 0], [i, half, 0]);
			add2(kind, [-half, i, 0], [half, i, 0]);
		}
	}
	const tipXY = half + 1.3;
	const ends: Record<"x" | "y" | "z", V3> = {
		x: [tipXY, 0, 0],
		y: [0, tipXY, 0],
		z: [0, 0, Math.max(7.2, g.topZ + 2)],
	};
	if (o.axes) {
		add2("axis", [-half - 0.5, 0, 0], ends.x);
		add2("axis", [0, -half - 0.5, 0], ends.y);
		add2("axis", [0, 0, -2.5], ends.z);
	}
	const { faces, ball } = o.faces
		? facesOf(g, view)
		: { faces: [], ball: undefined };
	return {
		unit: view.scale,
		k,
		lines,
		faces,
		...(ball ? { ball } : {}),
		edges: o.hidden ? edgesOf(g, view) : edgesOf(g, view).filter((e) => !e.hid),
		axes: o.axes ? axesOf(g, view, ends, o.numbered, k) : [],
		labels: o.labels ? labelsOf(g, view, k) : [],
	};
}

// ---------- colour ----------
const rgbOf = (hex: string): [number, number, number] => {
	const n = Number.parseInt(hex.slice(1, 7), 16);
	return Number.isFinite(n)
		? [(n >> 16) & 255, (n >> 8) & 255, n & 255]
		: [0, 0, 0];
};
const mix = (
	a: [number, number, number],
	b: [number, number, number],
	t: number,
): [number, number, number] => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
];
const css = (c: [number, number, number]) =>
	`rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;

/** How strongly the faces cover the sheet: the axes behind them show a little (ADR 0036). */
export const FACE_COVER = 0.86;

/**
 * The colour of a face with `light` on it: the paper tinted with the solid's colour, lighter or
 * darker by the light, already laid on the paper with FACE_COVER (so faces are painted opaque and
 * no seams show between them).
 */
export function faceColor(
	base: string,
	paper: string,
	light: number,
	dark: boolean,
): string {
	const p = rgbOf(paper);
	let c = mix(p, rgbOf(base), dark ? 0.34 : 0.2);
	if (light > 0.55)
		c = mix(c, [255, 255, 255], (light - 0.55) * (dark ? 0.35 : 0.9));
	else c = mix(c, [0, 0, 0], (0.55 - light) * (dark ? 0.6 : 0.42));
	return css(mix(p, c, FACE_COVER));
}

/** The colour of the edges: the solid's own, a little darker on paper, lighter on the dark sheet. */
export function edgeColor(base: string, dark: boolean): string {
	return css(
		dark
			? mix(rgbOf(base), [255, 255, 255], 0.38)
			: mix(rgbOf(base), [0, 0, 0], 0.12),
	);
}

// ---------- turning ----------
/** The view turned by a drag of (dx, dy) screen pixels: like a turntable, the pitch held at the poles. */
export function orbit(cam: SpaceCam, dx: number, dy: number): SpaceCam {
	return {
		...cam,
		yaw: wrap180(cam.yaw - dx * DEG_PER_PX),
		pitch: clamp(cam.pitch + dy * DEG_PER_PX, -90, 90),
	};
}

/** Between two views at t (0 to 1), the yaw the short way round. */
export function lerpCam(a: SpaceCam, b: SpaceCam, t: number): SpaceCam {
	const l = (x: number, y: number) => x + (y - x) * t;
	return {
		...b,
		yaw: wrap180(a.yaw + wrap180(b.yaw - a.yaw) * t),
		pitch: l(a.pitch, b.pitch),
		zoom: l(a.zoom, b.zoom),
		pan: [l(a.pan[0], b.pan[0]), l(a.pan[1], b.pan[1])],
	};
}

/** How fast a view shown glides to the one received: the time constant, in ms (ADR 0036). */
export const GLIDE_MS = 45;

/**
 * One step of the view shown towards the view received from another person, `dt` ms later: twelve
 * updates a second look like a steady turn instead of jumps.
 */
export function glide(shown: SpaceCam, target: SpaceCam, dt: number): SpaceCam {
	return lerpCam(shown, target, 1 - Math.exp(-dt / GLIDE_MS));
}

/** Whether two views look the same (the glide is over). */
export function sameView(a: SpaceCam, b: SpaceCam): boolean {
	return (
		Math.abs(wrap180(a.yaw - b.yaw)) < 0.05 &&
		Math.abs(a.pitch - b.pitch) < 0.05 &&
		Math.abs(a.zoom - b.zoom) < 1e-3 &&
		Math.abs(a.pan[0] - b.pan[0]) < 1e-3 &&
		Math.abs(a.pan[1] - b.pan[1]) < 1e-3 &&
		!!a.persp === !!b.persp
	);
}

/**
 * Whether two versions of an element differ only in how it is looked into: the view of a 3D sheet
 * (ADR 0036), or the view and cell of a coordinate plane (R-126). Such a change is shown by gliding
 * the sheet on the live layer instead of painting the board again.
 */
export function onlyViewChanged(
	a: { kind?: string; cam?: unknown; view?: unknown; cell?: unknown },
	b: { kind?: string; cam?: unknown; view?: unknown; cell?: unknown },
): boolean {
	if (a.kind !== b.kind || (a.kind !== "space" && a.kind !== "plane"))
		return false;
	const rest = ({ cam, view, cell, ...r }: typeof a) => JSON.stringify(r);
	return rest(a) === rest(b);
}
