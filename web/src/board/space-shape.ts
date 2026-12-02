/**
 * The handles that change a 3D solid's shape (R-134, ADR 0039): where they stand and what a drag
 * of one makes of the solid. Pure functions on the solid and the ray of the pointer, no canvas.
 *
 * With "Prawidłowa" on, the handles set the sizes (the solid stays regular). Off, the apex of a
 * pyramid or a cone moves over the base and the corners of a prism's or a pyramid's base move on
 * the floor; the solids without a free shape keep their size handles either way.
 */
import { clamp } from "./clamp";
import {
	APEX_KINDS,
	BASE_CORNERS,
	convexBase,
	DIM_MAX,
	DIM_MIN,
	geometryOf,
	regularShape,
	type SpaceShape,
	type SpaceSolid,
	type V3,
} from "./space";

export interface Handle {
	/** "h" the height, "b<i>" a corner of the base, "t<i>" of the top, "a" the apex, "r0"/"r1" a rim. */
	id: string;
	P: V3;
	/** What it is called in the hint: a vertex's name, H, r… */
	name: string;
}

export interface Ray {
	o: V3;
	w: V3;
}

export interface Drag {
	solid: SpaceSolid;
	/** The bubble shown while dragging: "H = 5", "spodek wysokości w A", "∠C = 90°". */
	label: string;
	/** A right angle just taken at a corner: the corner before, the corner and the one after. */
	right?: [V3, V3, V3];
}

/** Whether a solid has a free shape at all (the others have only their sizes). */
export const canFree = (s: SpaceSolid): boolean =>
	!!BASE_CORNERS[s.k] || APEX_KINDS.includes(s.k);

const STEP = 0.5;
const snapSize = (v: number) =>
	clamp(Math.round(v / STEP) * STEP, DIM_MIN, DIM_MAX);
const fmt = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");
const avg = (P: V3[]): V3 => {
	const s = P.reduce<V3>(
		(a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]],
		[0, 0, 0],
	);
	return [s[0] / P.length, s[1] / P.length, s[2] / P.length];
};

/** The handles of a solid; `toward` is the direction to the viewer (a rim's handle faces it). */
export function handlesOf(
	s: SpaceSolid,
	regular: boolean,
	toward: V3,
): Handle[] {
	const g = geometryOf(s);
	const out: Handle[] = [];
	if (!regular && canFree(s)) {
		if (g.type === "poly" && BASE_CORNERS[s.k]) {
			const n = BASE_CORNERS[s.k] ?? 0;
			for (let i = 0; i < n; i++)
				out.push({ id: `b${i}`, P: g.V[i], name: g.labels[i] });
		}
		if (APEX_KINDS.includes(s.k)) {
			const P =
				g.type === "poly"
					? g.V[g.V.length - 1]
					: g.type === "round"
						? g.top
						: null;
			if (P)
				out.push({
					id: "a",
					P,
					name: g.type === "poly" ? g.labels[g.labels.length - 1] : "S",
				});
		}
		return out;
	}
	const facing = Math.atan2(toward[1], toward[0]);
	const rim = (id: string, r: number, z: number, at: V3 = [0, 0, z]) =>
		out.push({
			id,
			P: [at[0] + r * Math.cos(facing), at[1] + r * Math.sin(facing), z],
			name: "r",
		});
	switch (g.type) {
		case "poly": {
			const top = g.V.filter((p) => Math.abs(p[2] - g.topZ) < 1e-9);
			if (s.k === "octa") {
				for (let i = 0; i < 4; i++)
					out.push({ id: `b${i}`, P: g.V[i], name: g.labels[i] });
				out.push({ id: "h", P: g.V[4], name: g.labels[4] });
				break;
			}
			const n = s.k === "frustum4" ? 4 : (BASE_CORNERS[s.k] ?? 0);
			for (let i = 0; i < n; i++)
				out.push({ id: `b${i}`, P: g.V[i], name: g.labels[i] });
			if (s.k === "frustum4")
				for (let i = 0; i < 4; i++)
					out.push({ id: `t${i}`, P: g.V[4 + i], name: g.labels[4 + i] });
			const apex = top.length === 1;
			out.push({
				id: "h",
				P: apex ? top[0] : avg(top),
				name: apex ? g.labels[g.V.indexOf(top[0])] : "H",
			});
			break;
		}
		case "round":
			rim("r0", g.r1, 0);
			if (s.k === "conefr") rim("r1", g.r2, g.h, g.top);
			out.push({ id: "h", P: g.top, name: g.r2 > 0 ? "H" : "S" });
			break;
		case "sphere":
			out.push({ id: "h", P: [0, 0, 2 * g.r], name: "r" });
	}
	return out;
}

/** Where the ray meets the level plane at height z; null when it runs along it. */
function onLevel(ray: Ray, z: number): [number, number] | null {
	if (Math.abs(ray.w[2]) < 1e-6) return null;
	const t = (z - ray.o[2]) / ray.w[2];
	return [ray.o[0] + ray.w[0] * t, ray.o[1] + ray.w[1] * t];
}

/** The height on the upright line through P nearest to the ray; null when looking along it. */
function onUpright(ray: Ray, P: V3): number | null {
	const { o, w } = ray;
	const a = w[0] * w[0] + w[1] * w[1] + w[2] * w[2];
	const b = w[2];
	const den = a - b * b;
	if (den < 1e-6 * a) return null;
	const r: V3 = [o[0] - P[0], o[1] - P[1], o[2] - P[2]];
	const d = w[0] * r[0] + w[1] * r[1] + w[2] * r[2];
	return P[2] + (a * r[2] - b * d) / den;
}

/** A size set by a handle: d changed at `i`, snapped and held in range. */
function withSize(s: SpaceSolid, i: number, v: number): SpaceSolid {
	return { ...s, d: s.d.map((x, j) => (j === i ? snapSize(v) : x)) };
}

/** What a drag of a handle to the pointer's ray makes of the solid; null when it cannot move. */
export function dragHandle(
	s: SpaceSolid,
	id: string,
	regular: boolean,
	ray: Ray,
	tol: number,
): Drag | null {
	if (!regular && canFree(s)) return dragFree(s, id, ray, tol);
	const h = handlesOf(s, true, [1, 0, 0]).find((x) => x.id === id);
	if (!h) return null;
	if (id === "h") {
		const z = onUpright(ray, h.P);
		if (z === null) return null;
		const sq = Math.sqrt(2 / 3);
		const set: Partial<Record<SpaceSolid["k"], [number, number, string]>> = {
			cube: [0, z, "a"],
			cuboid: [2, z, "H"],
			prism3: [1, z, "H"],
			prism6: [1, z, "H"],
			pyr4: [1, z, "H"],
			pyr6: [1, z, "H"],
			tetra: [0, z / sq, "a"],
			frustum4: [2, z, "H"],
			octa: [0, z / Math.SQRT2, "a"],
			cylinder: [1, z, "H"],
			cone: [1, z, "H"],
			conefr: [2, z, "H"],
			sphere: [0, z / 2, "r"],
		};
		const [i, v, name] = set[s.k] ?? [0, z, "a"];
		const solid = withSize(s, i, v);
		return { solid, label: `${name} = ${fmt(solid.d[i])}` };
	}
	const xy = onLevel(ray, h.P[2]);
	if (!xy) return null;
	const R = Math.hypot(xy[0], xy[1]);
	const edge = (n: number) => 2 * R * Math.sin(Math.PI / n);
	if (id === "r0" || id === "r1") {
		const i = id === "r0" ? 0 : 1;
		const solid = withSize(s, i, R);
		const name = s.k === "conefr" ? (i ? "r" : "R") : "r";
		return { solid, label: `${name} = ${fmt(solid.d[i])}` };
	}
	if (s.k === "cuboid") {
		const a = snapSize(2 * Math.abs(xy[1]));
		const b = snapSize(2 * Math.abs(xy[0]));
		return {
			solid: { ...s, d: [a, b, s.d[2]] },
			label: `a = ${fmt(a)}, b = ${fmt(b)}`,
		};
	}
	const [i, v, name]: [number, number, string] =
		s.k === "cube"
			? [0, Math.abs(xy[0]) + Math.abs(xy[1]), "a"]
			: s.k === "octa"
				? [0, R * Math.SQRT2, "a"]
				: s.k === "frustum4"
					? id.startsWith("t")
						? [1, edge(4), "b"]
						: [0, edge(4), "a"]
					: [0, edge(BASE_CORNERS[s.k] ?? 4), "a"];
	const solid = withSize(s, i, v);
	return { solid, label: `${name} = ${fmt(solid.d[i])}` };
}

/** A drag of the apex or of a corner of the base: the solid gets (or keeps) its own shape. */
function dragFree(
	s: SpaceSolid,
	id: string,
	ray: Ray,
	tol: number,
): Drag | null {
	const shape: SpaceShape | null = s.shape ?? regularShape(s);
	if (!shape) return null;
	const g = geometryOf(s);
	const names = g.type === "poly" ? g.labels : [];
	// A shape with only its apex moved stands on the regular base of the sizes.
	const B = shape.base ?? regularShape(s)?.base;
	if (id === "a") {
		const xy = onLevel(ray, shape.h);
		if (!xy) return null;
		const spots: [number, number, string][] = [];
		if (B) {
			const O = avg(B.map((p): V3 => [p[0], p[1], 0]));
			spots.push([O[0], O[1], "O"]);
			B.forEach((p, i) => {
				spots.push([p[0], p[1], names[i]]);
			});
			B.forEach((p, i) => {
				const q = B[(i + 1) % B.length];
				spots.push([
					(p[0] + q[0]) / 2,
					(p[1] + q[1]) / 2,
					`środku ${names[i]}${names[(i + 1) % B.length]}`,
				]);
			});
		} else spots.push([0, 0, "O"]);
		let at: [number, number] = xy;
		let label = "spodek wysokości";
		const hit = spots.find((p) => Math.hypot(p[0] - xy[0], p[1] - xy[1]) < tol);
		if (hit) {
			at = [hit[0], hit[1]];
			label = `spodek wysokości w ${hit[2]}`;
		} else at = gridded(xy, tol);
		at = [clamp(at[0], -DIM_MAX, DIM_MAX), clamp(at[1], -DIM_MAX, DIM_MAX)];
		return { solid: { ...s, shape: { ...shape, apex: at } }, label };
	}
	const i = Number(id.slice(1));
	if (!B || !id.startsWith("b") || !(i >= 0 && i < B.length)) return null;
	const xy = onLevel(ray, 0);
	if (!xy) return null;
	const n = B.length;
	const prev = B[(i - 1 + n) % n];
	const next = B[(i + 1) % n];
	// A right angle at the corner: the corner on the circle over the two next to it (Thales).
	const mx = (prev[0] + next[0]) / 2;
	const my = (prev[1] + next[1]) / 2;
	const rho = Math.hypot(next[0] - prev[0], next[1] - prev[1]) / 2;
	const dm = Math.hypot(xy[0] - mx, xy[1] - my);
	let at: [number, number];
	let right = false;
	if (dm > 1e-9 && Math.abs(dm - rho) < tol) {
		at = [mx + ((xy[0] - mx) * rho) / dm, my + ((xy[1] - my) * rho) / dm];
		right = true;
	} else at = gridded(xy, tol);
	at = [clamp(at[0], -DIM_MAX, DIM_MAX), clamp(at[1], -DIM_MAX, DIM_MAX)];
	const base = B.map((p, j): [number, number] => (j === i ? at : p));
	if (!convexBase(base)) return null;
	const name = names[i] ?? "";
	return {
		solid: { ...s, shape: { ...shape, base } },
		label: right ? `∠${name} = 90°` : `róg ${name}`,
		...(right
			? {
					right: [
						[prev[0], prev[1], 0],
						[at[0], at[1], 0],
						[next[0], next[1], 0],
					] as [V3, V3, V3],
				}
			: {}),
	};
}

/** A point caught by the grid of halves when it is that near, otherwise where it is. */
function gridded(xy: [number, number], tol: number): [number, number] {
	const gx = Math.round(xy[0] / STEP) * STEP;
	const gy = Math.round(xy[1] / STEP) * STEP;
	return Math.hypot(gx - xy[0], gy - xy[1]) < tol ? [gx, gy] : xy;
}
