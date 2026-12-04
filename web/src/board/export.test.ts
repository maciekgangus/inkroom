import { describe, expect, it, vi } from "vitest";
import { exportSize, renderRegion } from "./export";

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

describe("renderRegion", () => {
	it("paints the card of a task under its elements (R-152)", () => {
		const fills: unknown[] = [];
		const state: Record<string | symbol, unknown> = {};
		const ctx: unknown = new Proxy(state, {
			get: (t, k) =>
				k in t
					? t[k]
					: k === "fill" || k === "stroke"
						? () => fills.push(k === "fill" ? t.fillStyle : t.strokeStyle)
						: () => ctx,
			set: (t, k, v) => {
				t[k] = v;
				return true;
			},
		});
		const spy = vi
			.spyOn(HTMLCanvasElement.prototype, "getContext")
			.mockReturnValue(ctx as never);
		vi.stubGlobal(
			"Path2D",
			class {
				moveTo() {}
				lineTo() {}
				quadraticCurveTo() {}
				bezierCurveTo() {}
				arc() {}
				rect() {}
				closePath() {}
			},
		);
		renderRegion(
			[
				{
					id: "a",
					authorId: "u",
					color: "#123456",
					size: 2,
					z: 1,
					task: "t",
					card: "blue.plain",
					points: [
						[10, 10, 0.5],
						[50, 50, 0.5],
					],
				},
			],
			{ minX: 0, minY: 0, maxX: 100, maxY: 100 },
			"plain",
			null,
		);
		const card = fills.indexOf("#e3efff");
		expect(card).toBeGreaterThanOrEqual(0);
		expect(card).toBeLessThan(fills.indexOf("#123456"));
		spy.mockRestore();
		vi.unstubAllGlobals();
	});
});
