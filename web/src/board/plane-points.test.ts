import { describe, expect, test } from "vitest";
import { type FnKind, newFn, type PlaneFn } from "./functions";
import {
	MAX_PLANE_POINTS,
	nextPlaneName,
	type PlanePoint,
	pointAt,
	pointFrom,
	pointText,
	sanitizePlanePoints,
	snapOnGraph,
	spotsOf,
} from "./plane-points";

const fn = (k: FnKind, c: number[], id = "f"): PlaneFn => ({
	...newFn(k, id, "#d32f2f"),
	c,
});
const of = (fns: PlaneFn[], kind: string, lo = -6, hi = 6) =>
	spotsOf(fns, lo, hi)
		.filter((s) => s.kind === kind)
		.map((s) => [+s.x.toFixed(4), +s.y.toFixed(4)]);

describe("the places a point snaps to (R-161)", () => {
	test("a parabola: two zeros, its vertex and the y intercept", () => {
		const f = [fn("quad", [1, 0, -4])];
		expect(of(f, "zero")).toEqual([
			[-2, 0],
			[2, 0],
		]);
		expect(of(f, "min")).toEqual([[0, -4]]);
		expect(of(f, "max")).toEqual([]);
		expect(of(f, "y")).toEqual([[0, -4]]);
	});

	test("the canonical form has the same places", () => {
		const f = [{ ...fn("quad", [-1, 1, 4]), canon: true }];
		expect(of(f, "zero")).toEqual([
			[-1, 0],
			[3, 0],
		]);
		expect(of(f, "max")).toEqual([[1, 4]]);
	});

	test("a cubic: three zeros, a maximum and a minimum", () => {
		const f = [fn("cubic", [1, 0, -4, 0])];
		expect(of(f, "zero")).toEqual([
			[-2, 0],
			[0, 0],
			[2, 0],
		]);
		expect(of(f, "max")[0][0]).toBeCloseTo(-1.1547, 3);
		expect(of(f, "min")[0][0]).toBeCloseTo(1.1547, 3);
	});

	test("a double zero of a cubic is found", () => {
		// (x − 1)²(x + 2) = x³ − 3x + 2
		expect(of([fn("cubic", [1, 0, -3, 2])], "zero").map((p) => p[0])).toEqual([
			-2, 1,
		]);
	});

	test("an absolute value, a root, a logarithm and a homography", () => {
		expect(of([fn("abs", [1, 1, -2])], "zero")).toEqual([
			[-1, 0],
			[3, 0],
		]);
		expect(of([fn("abs", [1, 1, -2])], "min")).toEqual([[1, -2]]);
		expect(of([fn("sqrt", [1, -4, -1])], "zero")).toEqual([[-3, 0]]);
		expect(of([fn("sqrt", [1, -4, -1])], "start")).toEqual([[-4, -1]]);
		expect(of([fn("log", [1, 2])], "zero")).toEqual([[1, 0]]);
		expect(of([fn("log", [1, 2])], "y")).toEqual([]);
		expect(of([fn("hom", [1, 1, 1])], "zero")).toEqual([[0, 0]]);
		expect(of([fn("hom", [1, 0, 0])], "zero")).toEqual([]);
	});

	test("a sine in the window: zeros, maxima and minima", () => {
		const f = [fn("sin", [2, 1, 0, 0])];
		expect(of(f, "zero", -4, 4).map((p) => p[0])).toEqual([-3.1416, 0, 3.1416]);
		expect(of(f, "max", -4, 4)).toEqual([[1.5708, 2]]);
		expect(of(f, "min", -4, 4)).toEqual([[-1.5708, -2]]);
	});

	test("two graphs cross; the pole of a homography is not a crossing", () => {
		const f = [fn("quad", [1, 0, 0], "p"), fn("linear", [1, 2], "l")];
		expect(of(f, "cross")).toEqual([
			[-1, 1],
			[2, 4],
		]);
		const g = [fn("hom", [1, 0, 0], "h"), fn("linear", [0, 0], "z")];
		expect(of(g, "cross")).toEqual([]);
	});

	test("touching graphs cross once, the same graph twice does not", () => {
		const f = [fn("quad", [1, 0, 0], "p"), fn("linear", [2, -1], "l")];
		expect(of(f, "cross")).toEqual([[1, 1]]);
		const same = [fn("linear", [1, 0], "a"), fn("linear", [1, 0], "b")];
		expect(of(same, "cross")).toEqual([]);
	});
});

describe("a point on a graph keeps its place (R-161)", () => {
	const quad = (c: number[]) => [fn("quad", c)];
	const zeroPoint = (n: number): PlanePoint => {
		const s = spotsOf(quad([1, 0, -4]), -6, 6).filter((q) => q.kind === "zero");
		return pointFrom(s[n], "p", "A");
	};

	test("a zero stays that zero when the coefficients change", () => {
		const right = zeroPoint(1);
		// (x − 5)² − 4: the zeros move to 3 and 7
		const moved = quad([1, -10, 21]);
		expect(pointAt(right, moved)?.x).toBeCloseTo(7);
		expect(pointAt(zeroPoint(0), moved)?.x).toBeCloseTo(3);
	});

	test("it hides while the place is gone and comes back with it", () => {
		const p = zeroPoint(0);
		expect(pointAt(p, quad([1, 0, 1]))).toBeNull();
		expect(pointAt(p, quad([1, 0, -9]))?.x).toBeCloseTo(-3);
	});

	test("an ordinary point keeps its x", () => {
		const p: PlanePoint = { id: "p", name: "A", f: "f", kind: "x", x: 1.5 };
		expect(pointAt(p, quad([1, 0, 0]))).toEqual({ x: 1.5, y: 2.25 });
		expect(pointAt(p, quad([2, 0, 0]))?.y).toBe(4.5);
	});

	test("a point of a removed function is nowhere", () => {
		expect(pointAt(zeroPoint(0), [])).toBeNull();
	});

	test("a zero of a sine stays the same one when the sine is stretched", () => {
		const f = [fn("sin", [1, 1, 0, 0])];
		const s = spotsOf(f, 3, 3.3).find((q) => q.kind === "zero");
		const p = pointFrom(s as never, "p", "A");
		expect(pointAt(p, [fn("sin", [1, 2, 0, 0])])?.x).toBeCloseTo(Math.PI / 2);
	});

	test("a crossing follows the graphs", () => {
		const fns = [fn("linear", [1, 0], "a"), fn("linear", [-1, 2], "b")];
		const p = pointFrom(
			spotsOf(fns, -6, 6).find((q) => q.kind === "cross") as never,
			"p",
			"A",
		);
		const moved = [fns[0], fn("linear", [-1, 4], "b")];
		expect(pointAt(p, moved)?.x).toBeCloseTo(2);
	});
});

describe("snapping a press (R-161)", () => {
	const fns = [fn("quad", [1, 0, -4])];
	const snap = (x: number, y: number, extra = {}) =>
		snapOnGraph({ fns, x, y, reach: 0.3, lo: -6, hi: 6, step: 0.5, ...extra });

	test("near a zero it takes the zero", () => {
		expect(snap(2.15, 0.1)).toMatchObject({ kind: "zero", x: 2, y: 0 });
	});

	test("the zero of a graph that is also its extremum wins as a zero", () => {
		const s = snapOnGraph({
			fns: [fn("quad", [1, 0, 0])],
			x: 0.05,
			y: 0.05,
			reach: 0.3,
			lo: -6,
			hi: 6,
			step: 0.5,
		});
		expect(s?.kind).toBe("zero");
	});

	test("elsewhere on the graph x goes to the step", () => {
		expect(snap(2.55, 2.4)).toMatchObject({ kind: "x", x: 2.5, y: 2.25 });
	});

	test("away from the graph there is nothing", () => {
		expect(snap(4, -3)).toBeNull();
	});

	test("a point dragged along its graph ignores the others", () => {
		const two = [...fns, fn("linear", [0, 3], "l")];
		const s = snapOnGraph({
			fns: two,
			x: 1,
			y: 3,
			reach: 0.3,
			lo: -6,
			hi: 6,
			step: 0.5,
			only: "f",
		});
		expect(s).toBeNull();
	});
});

describe("how a point is written (R-161)", () => {
	test("exact values plainly, others rounded and marked", () => {
		expect(pointText(-2, 0, false)).toBe("(−2, 0)");
		expect(pointText(1.5, 2.25, false)).toBe("(1,5; 2,25)");
		expect(pointText(Math.SQRT2, 0, false)).toBe("≈ (1,41; 0)");
	});

	test("in π numbering x is written in π", () => {
		expect(pointText(Math.PI / 2, 1, true)).toBe("(π/2, 1)");
		expect(pointText(-Math.PI, 0, true)).toBe("(−π, 0)");
		expect(pointText((2 * Math.PI) / 3, 0, true)).toBe("(2π/3, 0)");
		expect(pointText(0, 0, true)).toBe("(0, 0)");
	});

	test("the next free letter", () => {
		expect(nextPlaneName([])).toBe("A");
		const used = [{ name: "A" }, { name: "C" }] as PlanePoint[];
		expect(nextPlaneName(used)).toBe("B");
	});
});

describe("points from outside", () => {
	const good: PlanePoint = {
		id: "p",
		name: "A",
		f: "f",
		kind: "zero",
		x: 1,
		n: 0,
	};

	test("a good list passes, a broken one does not", () => {
		expect(sanitizePlanePoints([good])).toEqual([good]);
		expect(sanitizePlanePoints([{ ...good, kind: "boom" }])).toBeNull();
		expect(sanitizePlanePoints([{ ...good, x: Number.NaN }])).toBeNull();
		expect(sanitizePlanePoints([{ ...good, name: "x".repeat(20) }])).toBeNull();
		expect(
			sanitizePlanePoints(Array(MAX_PLANE_POINTS + 1).fill(good)),
		).toBeNull();
	});
});
