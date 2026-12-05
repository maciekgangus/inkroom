import { describe, expect, test } from "vitest";
import { arrowHeads, headLength } from "./arrow";
import type { Stroke } from "./board";
import { strokeBounds } from "./bounds";

const line = (extra: Partial<Stroke> = {}): Stroke => ({
	id: "l",
	authorId: "a",
	color: "#111",
	size: 2,
	z: 0,
	kind: "line",
	points: [
		[0, 0, 0.5],
		[200, 0, 0.5],
	],
	...extra,
});

describe("arrow heads on a line (R-156)", () => {
	test("a plain line has none", () => {
		expect(arrowHeads(line())).toEqual([]);
	});

	test("at the end: one head whose tip is the end and whose wings point back", () => {
		const heads = arrowHeads(line({ arrow: "end" }));
		expect(heads).toHaveLength(1);
		const [w1, tip, w2] = heads[0];
		expect(tip).toEqual([200, 0]);
		expect(w1[0]).toBeLessThan(200);
		expect(w2[0]).toBeLessThan(200);
		expect(w1[1]).toBeCloseTo(-w2[1]);
	});

	test("on both ends: a head at the start too, pointing the other way", () => {
		const heads = arrowHeads(line({ arrow: "both" }));
		expect(heads).toHaveLength(2);
		expect(heads[1][1]).toEqual([0, 0]);
		expect(heads[1][0][0]).toBeGreaterThan(0);
	});

	test("the head grows with the line width, but never past a good part of the line", () => {
		expect(headLength(line({ size: 8 }))).toBeGreaterThan(
			headLength(line({ size: 2 })),
		);
		const short = line({
			arrow: "end",
			size: 20,
			points: [
				[0, 0, 0.5],
				[20, 0, 0.5],
			],
		});
		expect(headLength(short)).toBeLessThanOrEqual(20 * 0.45);
	});

	test("the box of an arrow takes its head in", () => {
		const plain = strokeBounds(line());
		const arrow = strokeBounds(line({ arrow: "end" }));
		expect(arrow.maxY).toBeGreaterThan(plain.maxY);
		expect(arrow.maxX).toBeGreaterThanOrEqual(plain.maxX);
	});
});
