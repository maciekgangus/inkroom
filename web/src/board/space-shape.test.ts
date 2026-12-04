import { describe, expect, test } from "vitest";
import { defaultSolid, type SpaceSolid, type V3 } from "./space";
import { dragHandle, handlesOf } from "./space-shape";

/** A ray straight down onto the point (x, y) of the floor plan. */
const down = (x: number, y: number) => ({
	o: [x, y, 50] as V3,
	w: [0, 0, -1] as V3,
});
/** A level ray from the front through (y, z) of the plane x = 0. */
const level = (y: number, z: number) => ({
	o: [50, y, z] as V3,
	w: [-1, 0, 0] as V3,
});
const toward: V3 = [1, 0, 0];

describe("the handles of a regular solid (R-134)", () => {
	test("the apex of a pyramid pulled up sets H, snapped to halves", () => {
		const pyr = defaultSolid("pyr4");
		expect(handlesOf(pyr, true, toward).find((h) => h.id === "h")?.P).toEqual([
			0, 0, 5,
		]);
		const r = dragHandle(pyr, "h", true, level(0, 6.2), 0.2);
		expect(r?.solid.d).toEqual([4, 6]);
		expect(r?.label).toBe("H = 6");
		expect(r?.solid.shape).toBeUndefined();
	});

	test("a corner of a cuboid's base sets a and b on their own", () => {
		const r = dragHandle(
			defaultSolid("cuboid"),
			"b1",
			true,
			down(2.1, 2.9),
			0.2,
		);
		expect(r?.solid.d).toEqual([6, 4, 4]);
		expect(r?.label).toBe("a = 6, b = 4");
	});

	test("a corner of a regular base sets its edge, the solid stays regular", () => {
		// A square of side 3 has its corners 3/√2 from the middle.
		const R = 3 / Math.SQRT2;
		const r = dragHandle(defaultSolid("pyr4"), "b0", true, down(R, 0), 0.2);
		expect(r?.solid.d[0]).toBeCloseTo(3, 9);
		expect(r?.label).toBe("a = 3");
	});

	test("the rim of a cone faces the viewer and sets its radius", () => {
		const cone = defaultSolid("cone");
		const rim = handlesOf(cone, true, [0, 1, 0.3]).find((h) => h.id === "r0");
		expect(rim?.P[0]).toBeCloseTo(0, 9);
		expect(rim?.P[1]).toBeCloseTo(2, 9);
		const r = dragHandle(cone, "r0", true, down(0, 3.1), 0.2);
		expect(r?.solid.d).toEqual([3, 5]);
		expect(r?.label).toBe("r = 3");
	});

	test("sizes stay between 0.5 and 8", () => {
		const r = dragHandle(defaultSolid("pyr4"), "h", true, level(0, 40), 0.2);
		expect(r?.solid.d[1]).toBe(8);
	});

	test("a sphere, a cylinder or a frustum has only its sizes, free or not", () => {
		for (const k of ["sphere", "cylinder", "frustum4", "octa"] as const) {
			const s = defaultSolid(k);
			expect(handlesOf(s, false, toward)).toEqual(handlesOf(s, true, toward));
		}
	});
});

describe("the handles of a free solid (R-134)", () => {
	test("the apex moves over the base and catches its corner A", () => {
		const pyr = defaultSolid("pyr4"); // A at (√2·2, -…): the corner at the front, on the left
		const A = handlesOf(pyr, false, toward).find((h) => h.id === "b0")?.P;
		if (!A) throw new Error("no corner A");
		const r = dragHandle(pyr, "a", false, down(A[0] + 0.1, A[1] - 0.1), 0.3);
		expect(r?.solid.shape?.apex?.[0]).toBeCloseTo(A[0], 9);
		expect(r?.solid.shape?.apex?.[1]).toBeCloseTo(A[1], 9);
		expect(r?.solid.shape?.h).toBe(5);
		expect(r?.label).toBe("spodek wysokości w A");
	});

	test("the apex catches the middle of the base and the middle of an edge", () => {
		const pyr: SpaceSolid = {
			...defaultSolid("pyr4"),
			shape: { apex: [1, 1], h: 5 },
		};
		expect(dragHandle(pyr, "a", false, down(0.05, 0.1), 0.3)?.label).toBe(
			"spodek wysokości w O",
		);
		const B = handlesOf(pyr, false, toward).find((h) => h.id === "b1")?.P;
		const A = handlesOf(pyr, false, toward).find((h) => h.id === "b0")?.P;
		if (!A || !B) throw new Error("no corners");
		const r = dragHandle(
			pyr,
			"a",
			false,
			down((A[0] + B[0]) / 2 + 0.1, (A[1] + B[1]) / 2),
			0.3,
		);
		expect(r?.label).toBe("spodek wysokości w środku AB");
	});

	test("a corner of a prism's base moves on the floor; near a right angle it takes it", () => {
		const s: SpaceSolid = {
			...defaultSolid("prism3"),
			shape: {
				base: [
					[2, -2],
					[2, 2],
					[-2, 0],
				],
				h: 4,
			},
		};
		// A right angle at C needs C on the circle over AB: (0, 0) is on it.
		const r = dragHandle(s, "b2", false, down(0.1, 0.12), 0.3);
		const base = r?.solid.shape?.base;
		if (!base) throw new Error("no base");
		const [A, B, C] = base;
		const v1 = [A[0] - C[0], A[1] - C[1]];
		const v2 = [B[0] - C[0], B[1] - C[1]];
		expect(v1[0] * v2[0] + v1[1] * v2[1]).toBeCloseTo(0, 9);
		expect(r?.label).toBe("∠C = 90°");
		expect(r?.right).toBeDefined();
		expect(r?.solid.shape?.h).toBe(4);
	});

	test("a corner snaps to the grid of halves when no right angle is near", () => {
		const r = dragHandle(
			defaultSolid("cube"),
			"b0",
			false,
			down(2.6, -2.12),
			0.2,
		);
		expect(r?.solid.shape?.base?.[0]).toEqual([2.5, -2]);
		expect(r?.solid.shape?.h).toBe(4);
	});

	test("a move that would fold the base in is refused", () => {
		expect(
			dragHandle(defaultSolid("cube"), "b0", false, down(0, 0), 0.2),
		).toBeNull();
	});

	test("the base plane seen edge-on gives nothing to move in", () => {
		expect(
			dragHandle(defaultSolid("cube"), "b0", false, level(0, 0), 0.2),
		).toBeNull();
	});
});
