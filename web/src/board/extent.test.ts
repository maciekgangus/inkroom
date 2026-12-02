import { describe, expect, test } from "vitest";
import { maxOf, minOf } from "./extent";

describe("minOf / maxOf", () => {
	test("find the extremes of an array too long to spread into Math.min", () => {
		const big = Array.from({ length: 500_000 }, (_, i) => i - 250_000);
		expect(minOf(big)).toBe(-250_000);
		expect(maxOf(big)).toBe(249_999);
		// the spread form is what crashed
		expect(() => Math.min(...big)).toThrow(RangeError);
	});
	test("an empty array gives Infinity like Math.min()", () => {
		expect(minOf([])).toBe(Infinity);
		expect(maxOf([])).toBe(-Infinity);
	});
});
