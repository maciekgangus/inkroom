import { describe, expect, test } from "vitest";
import { stripPlace } from "./figure-strip";

const size = { w: 400, h: 150 };
const win = { w: 1000, h: 800 };

describe("where the bar of a figure stands (R-158)", () => {
	test("under the middle of the figure, like the one of a solid", () => {
		expect(stripPlace({ x: 500, top: 200, bottom: 400 }, size, win)).toEqual({
			left: 500,
			top: 412,
		});
	});

	test("above the figure when there is no room under it", () => {
		expect(stripPlace({ x: 500, top: 450, bottom: 700 }, size, win).top).toBe(
			288,
		);
	});

	test("at the lower edge when there is room neither way", () => {
		expect(stripPlace({ x: 500, top: 100, bottom: 750 }, size, win).top).toBe(
			642,
		);
	});

	test("inside the window at its sides", () => {
		expect(stripPlace({ x: 20, top: 200, bottom: 400 }, size, win).left).toBe(
			208,
		);
		expect(stripPlace({ x: 990, top: 200, bottom: 400 }, size, win).left).toBe(
			792,
		);
	});
});
