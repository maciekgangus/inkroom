import { describe, expect, it } from "vitest";
import { exportSize } from "./export";

describe("exportSize", () => {
	it("doubles a small region for a sharp picture", () => {
		expect(exportSize({ minX: 0, minY: 0, maxX: 400, maxY: 300 })).toEqual({
			scale: 2,
			width: 800,
			height: 600,
		});
	});

	it("keeps a huge region within the largest side", () => {
		const s = exportSize({ minX: 0, minY: 0, maxX: 20000, maxY: 10000 });
		expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(4096);
		expect(s.width / s.height).toBeCloseTo(2, 1);
	});
});

describe("exportSize for a small picture (R-052)", () => {
	it("fits the longest side and does not double", () => {
		const s = exportSize({ minX: 0, minY: 0, maxX: 1000, maxY: 500 }, 320, 1);
		expect(s.width).toBe(320);
		expect(s.height).toBe(160);
		expect(s.scale).toBeCloseTo(0.32);
	});

	it("never enlarges a region that is already small", () => {
		const s = exportSize({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, 320, 1);
		expect(s.scale).toBe(1);
		expect(s.width).toBe(100);
	});
});
