import { describe, expect, test } from "vitest";
import { DEFAULT_CAM, defaultSolid, type SpaceSolid, type V3 } from "./space";
import {
	angleParts,
	type Con,
	ctxOf,
	dragOn,
	drawingOf,
	eyeOf,
	onPos,
	removeCon,
	sanitizeCons,
	sectionOf,
	snap,
} from "./space-cons";

const cube = (a: number): SpaceSolid => ({ ...defaultSolid("cube"), d: [a] });
const mid = (id: string, a: string, b: string): Con => ({
	id,
	color: "#d6455d",
	kind: "pt",
	on: { e: [a, b], t: 0.5 },
	name: id,
});

describe("constructions on a solid (R-133)", () => {
	test("the middle of an edge stays the middle when the size changes", () => {
		const K = mid("K", "A", "B");
		const on = K.kind === "pt" ? K.on : { c: 0 as const, a: 0 };
		expect(onPos(ctxOf(cube(4), [K]), on)).toEqual([2, 0, 0]);
		expect(onPos(ctxOf(cube(6), [K]), on)).toEqual([3, 0, 0]);
	});

	test("the cube's diagonal makes arctg(√2/2) ≈ 35.26° with its base", () => {
		const cons: Con[] = [
			{ id: "s", color: "#d6455d", kind: "seg", a: "A", b: "G" },
			{ id: "l", color: "#d6455d", kind: "lp", s: "s", f: 0, name: "α" },
		];
		expect(angleParts(ctxOf(cube(4), cons), cons[1])?.deg).toBeCloseTo(
			35.26,
			2,
		);
	});

	test("a cube is cut in a triangle, a rectangle or a hexagon", () => {
		const c = ctxOf(cube(4), [
			mid("K", "A", "B"),
			mid("L", "B", "C"),
			mid("M", "G", "H"),
		]);
		const at = (r: string) =>
			(c.verts.get(r) ??
				onPos(
					c,
					(c.cons.find((x) => x.id === r) as unknown as { on: never }).on,
				)) as V3;
		expect(sectionOf(c, at("B"), at("D"), at("E"))).toHaveLength(3);
		expect(sectionOf(c, at("A"), at("C"), at("G"))).toHaveLength(4);
		expect(sectionOf(c, at("K"), at("L"), at("M"))).toHaveLength(6);
	});

	test("a pyramid's face against its base, and a regular tetrahedron's dihedral angle", () => {
		const d: Con = {
			id: "d",
			color: "#d6455d",
			kind: "dih",
			f: [0, 2],
			name: "α",
		};
		const pyr: SpaceSolid = { ...defaultSolid("pyr4"), d: [4, 5] };
		const a = angleParts(ctxOf(pyr, [d]), d);
		expect(a?.deg).toBeCloseTo((Math.atan(2.5) * 180) / Math.PI, 2);
		expect(a?.A[0]).toBeCloseTo(0, 6); // the base's arm ends at O, as textbooks draw it
		const tet: SpaceSolid = { ...defaultSolid("tetra"), d: [4] };
		expect(angleParts(ctxOf(tet, [d]), d)?.deg).toBeCloseTo(70.53, 2);
	});

	test("a segment inside the solid is dashed, one on a face in front is seen", () => {
		const view = (a: string, b: string) => {
			const cons: Con[] = [{ id: "s", color: "#d6455d", kind: "seg", a, b }];
			const c = ctxOf(cube(4), cons);
			const e = eyeOf(DEFAULT_CAM, { x0: 0, y0: 0, w: 480, h: 480 }, c.g);
			return drawingOf(c, e, { values: false, k: 1, ink: "#000" }).lines.map(
				(l) => l.hid,
			);
		};
		expect(view("A", "G")).toEqual([true]);
		expect(view("E", "G")).toEqual([false]);
	});

	test("a press snaps to the middle of an edge, or to a third of it nearby", () => {
		const c = ctxOf(cube(4), []);
		const e = eyeOf(DEFAULT_CAM, { x0: 0, y0: 0, w: 480, h: 480 }, c.g);
		const A = e.view.proj(c.verts.get("A") as V3);
		const B = e.view.proj(c.verts.get("B") as V3);
		const m = snap(c, e, (A[0] + B[0]) / 2 + 4, (A[1] + B[1]) / 2 + 3, 22);
		expect(m?.label).toBe("środek AB");
		const t = snap(
			c,
			e,
			A[0] + (B[0] - A[0]) / 3 + 2,
			A[1] + (B[1] - A[1]) / 3,
			22,
		);
		expect(t?.on).toEqual({ e: ["A", "B"], t: 1 / 3 });
	});

	test("a dragged point slides along its own edge, snapping to a third, never onto a vertex", () => {
		const c = ctxOf(cube(4), [mid("P", "A", "B")]);
		const e = eyeOf(DEFAULT_CAM, { x0: 0, y0: 0, w: 480, h: 480 }, c.g);
		const A = e.view.proj(c.verts.get("A") as V3);
		const B = e.view.proj(c.verts.get("B") as V3);
		const on = { e: ["A", "B"] as [string, string], t: 0.5 };
		// Near a third, 9 px off the edge: on the edge at exactly 1/3.
		const third = dragOn(
			c,
			e,
			on,
			"P",
			A[0] +
				(B[0] - A[0]) / 3 -
				((B[1] - A[1]) / Math.hypot(B[0] - A[0], B[1] - A[1])) * 9 +
				2,
			A[1] +
				(B[1] - A[1]) / 3 +
				((B[0] - A[0]) / Math.hypot(B[0] - A[0], B[1] - A[1])) * 9,
		);
		expect(third?.on).toEqual({ e: ["A", "B"], t: 1 / 3 });
		expect(third?.label).toBe("|AP| : |PB| = 1 : 2");
		// Far past B: held just short of it.
		const past = dragOn(
			c,
			e,
			on,
			"P",
			B[0] + (B[0] - A[0]),
			B[1] + (B[1] - A[1]),
		);
		expect(past?.on).toEqual({ e: ["A", "B"], t: 0.99 });
	});

	test("a point on a face is dragged over that face only", () => {
		const c = ctxOf(cube(4), []);
		const e = eyeOf(DEFAULT_CAM, { x0: 0, y0: 0, w: 480, h: 480 }, c.g);
		const top =
			c.g.type === "poly"
				? c.g.F.findIndex(
						(f) =>
							f.length === 4 &&
							f.every((i) => (c.g.type === "poly" ? c.g.V[i][2] : 0) === 4),
					)
				: -1;
		const H = e.view.proj(c.verts.get("H") as V3);
		const F = e.view.proj(c.verts.get("F") as V3);
		const on = { f: top, w: [0.25, 0.25, 0.25, 0.25] };
		const r = dragOn(c, e, on, "P", (H[0] + F[0]) / 2, (H[1] + F[1]) / 2);
		expect(
			r && onPos(c, r.on)?.map((v) => Math.round(v * 1000) / 1000),
		).toEqual([0, 0, 4]);
		// Far off the face: nothing, so the point stays where it was.
		expect(dragOn(c, e, on, "P", -2000, -2000)).toBeNull();
	});

	test("erasing a point erases what stands on it", () => {
		const cons: Con[] = [
			mid("K", "A", "B"),
			{ id: "s", color: "#d6455d", kind: "seg", a: "K", b: "G" },
			{ id: "l", color: "#d6455d", kind: "lp", s: "s", f: 0, name: "α" },
			{ id: "t", color: "#d6455d", kind: "seg", a: "A", b: "C" },
		];
		expect(removeCon(cons, "K").map((x) => x.id)).toEqual(["t"]);
	});

	test("what comes from the network is made safe", () => {
		const raw = [
			{ id: "a", color: "#d6455d", kind: "seg", a: "A", b: "G" },
			{ id: "b", color: "red", kind: "seg", a: "A", b: "G" },
			{ id: "c", color: "#d6455d", kind: "boom" },
			{
				id: "d",
				color: "#d6455d",
				kind: "pt",
				on: { e: ["A", "B"], t: 7 },
				name: "P",
			},
			...Array.from({ length: 80 }, (_, i) => ({
				id: `x${i}`,
				color: "#d6455d",
				kind: "seg",
				a: "A",
				b: "B",
			})),
		];
		const out = sanitizeCons(raw);
		expect(out.map((x) => x.id).slice(0, 2)).toEqual(["a", "d"]);
		expect(out[1]).toMatchObject({ on: { t: 1 } });
		expect(out).toHaveLength(64);
		expect(sanitizeCons("nope")).toEqual([]);
	});
});

describe("constructions on a changed solid (R-134)", () => {
	test("a point in the middle of an edge follows a moved corner", () => {
		const K = mid("K", "A", "B");
		const s: SpaceSolid = {
			...cube(4),
			shape: {
				base: [
					[2, -2],
					[2, 4],
					[-2, 2],
					[-2, -2],
				],
				h: 4,
			},
		};
		const on = K.kind === "pt" ? K.on : { c: 0 as const, a: 0 };
		expect(onPos(ctxOf(s, [K]), on)).toEqual([2, 1, 0]);
	});

	test("an oblique pyramid has the foot of its height as a named point H", () => {
		const s: SpaceSolid = {
			...defaultSolid("pyr4"),
			shape: { apex: [1, 0], h: 5 },
		};
		const c = ctxOf(s, []);
		expect(c.named.get("H")).toEqual([1, 0, 0]);
		expect(c.verts.get("S")).toEqual([1, 0, 5]);
		// Over the middle of the base or over a vertex, the foot has its own name already.
		expect(
			ctxOf({ ...s, shape: { apex: [0, 0], h: 5 } }, []).named.has("H"),
		).toBe(false);
	});
});
