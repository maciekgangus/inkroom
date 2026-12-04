import { describe, expect, test } from "vitest";
import type { Stroke } from "./board";
import {
	CELL_MAX,
	CELL_MIN,
	pinchView,
	sheetOffset,
	VIEW_LIMIT,
} from "./plane-view";
import { rotatePoint } from "./transform";

describe("pinchView: moving the graph on a plane's sheet (R-126)", () => {
	test("a drag to the right by one cell brings the graph along: the middle now shows x = −1", () => {
		const r = pinchView([0, 0], 40, [0, 0], [40, 0], 1);
		expect(r.cell).toBe(40);
		expect(r.view[0]).toBeCloseTo(-1, 9);
		expect(r.view[1]).toBeCloseTo(0, 9);
	});

	test("a drag down by one cell shows what was above: the middle now shows y = 1", () => {
		const r = pinchView([0, 0], 40, [10, 10], [10, 50], 1);
		expect(r.view[0]).toBeCloseTo(0, 9);
		expect(r.view[1]).toBeCloseTo(1, 9);
	});

	test("it starts from the view the plane already has", () => {
		const r = pinchView([3, -2], 40, [0, 0], [-80, 0], 1);
		expect(r.view[0]).toBeCloseTo(5, 9);
		expect(r.view[1]).toBeCloseTo(-2, 9);
	});

	test("a pinch keeps the point under the fingers where it is and scales the cell", () => {
		// The fingers are two cells right of the middle and one up: the point (2, 1) of the plane.
		const r = pinchView([0, 0], 40, [80, -40], [80, -40], 2);
		expect(r.cell).toBe(80);
		const x = r.view[0] + 80 / r.cell;
		const y = r.view[1] - -40 / r.cell;
		expect(x).toBeCloseTo(2, 9);
		expect(y).toBeCloseTo(1, 9);
	});

	test("the cell stays between its limits and the point under the fingers still stays", () => {
		const big = pinchView([0, 0], 40, [40, 0], [40, 0], 100);
		expect(big.cell).toBe(CELL_MAX);
		expect(big.view[0] + 40 / big.cell).toBeCloseTo(1, 9);
		const small = pinchView([0, 0], 40, [40, 0], [40, 0], 0.001);
		expect(small.cell).toBe(CELL_MIN);
		expect(small.view[0] + 40 / small.cell).toBeCloseTo(1, 9);
	});

	test("the graph cannot be dragged further than a limit, so its numbers stay sane", () => {
		const r = pinchView([0, 0], 10, [0, 0], [-1e9, 1e9], 1);
		expect(r.view).toEqual([VIEW_LIMIT, VIEW_LIMIT]);
	});
});

describe("sheetOffset: where a board point is on a plane's sheet (R-126)", () => {
	const plane = (rot?: number): Stroke => ({
		id: "p",
		authorId: "a",
		color: "#111",
		size: 3,
		z: 1,
		kind: "plane",
		points: [
			[100, 100, 0.5],
			[500, 300, 0.5],
		],
		...(rot ? { rot } : {}),
	});

	test("it is measured from the middle of the sheet", () => {
		expect(sheetOffset(plane(), [300, 200])).toEqual([0, 0]);
		expect(sheetOffset(plane(), [340, 180])).toEqual([40, -20]);
	});

	test("on a turned plane it is in the sheet's own directions", () => {
		const turned = plane(Math.PI / 3);
		const local: [number, number] = [60, -30];
		const onBoard = rotatePoint(
			[300 + local[0], 200 + local[1]],
			[300, 200],
			Math.PI / 3,
		);
		const back = sheetOffset(turned, onBoard);
		expect(back[0]).toBeCloseTo(60, 9);
		expect(back[1]).toBeCloseTo(-30, 9);
	});
});
