import { describe, expect, it } from "vitest";
import {
	A4_LONG,
	A4_SHORT,
	a4Pages,
	MARGIN,
	singlePage,
	splitAxis,
} from "./pdf-pages";
import type { Rect } from "./viewport";

const box = (x: number, y: number, w: number, h: number): Rect => ({
	minX: x,
	minY: y,
	maxX: x + w,
	maxY: y + h,
});

describe("splitAxis", () => {
	it("keeps content that fits in one band", () => {
		expect(
			splitAxis(
				[
					[10, 50],
					[80, 200],
				],
				500,
			),
		).toEqual([{ lo: 10, hi: 200, cutLo: false, cutHi: false }]);
	});

	it("cuts in the empty space between content, not through it", () => {
		const bands = splitAxis(
			[
				[0, 300],
				[350, 700],
			],
			500,
		);
		expect(bands).toEqual([
			{ lo: 0, hi: 300, cutLo: false, cutHi: false },
			{ lo: 350, hi: 700, cutLo: false, cutHi: false },
		]);
	});

	it("skips an empty stretch of the board instead of printing it", () => {
		const bands = splitAxis(
			[
				[0, 300],
				[5000, 5100],
			],
			500,
		);
		expect(bands.map((b) => [b.lo, b.hi])).toEqual([
			[0, 300],
			[5000, 5100],
		]);
	});

	it("prefers the widest gap once the page is half full", () => {
		// Lines of writing 10 apart, and a 60 wide gap between two tasks after 270.
		const spans: [number, number][] = [];
		for (let y = 0; y <= 240; y += 40) spans.push([y, y + 30]);
		for (let y = 330; y < 1000; y += 40) spans.push([y, y + 30]);
		const [first, second] = splitAxis(spans, 500);
		expect(first.hi).toBe(270);
		expect(second.lo).toBe(330);
	});

	it("cuts through content longer than a page, at the page length", () => {
		const bands = splitAxis([[0, 1200]], 500);
		expect(bands).toEqual([
			{ lo: 0, hi: 500, cutLo: false, cutHi: true },
			{ lo: 500, hi: 1000, cutLo: true, cutHi: true },
			{ lo: 1000, hi: 1200, cutLo: true, cutHi: false },
		]);
	});

	it("has nothing to split without content", () => {
		expect(splitAxis([], 500)).toEqual([]);
	});
});

describe("a4Pages", () => {
	it("puts a small board on one portrait page at 100%", () => {
		const pages = a4Pages([box(100, 100, 400, 600)]);
		expect(pages).toHaveLength(1);
		const [p] = pages;
		expect([p.width, p.height]).toEqual([A4_SHORT, A4_LONG]);
		expect(p.scale).toBe(0.75);
		expect(p.region.minX).toBeLessThanOrEqual(100);
		expect(p.region.maxY).toBeGreaterThanOrEqual(700);
	});

	it("turns the page for content wider than tall", () => {
		const [p] = a4Pages([box(0, 0, 1400, 700)]);
		expect([p.width, p.height]).toEqual([A4_LONG, A4_SHORT]);
	});

	it("shrinks wide content to fit the page width", () => {
		const [p] = a4Pages([box(0, 0, 1400, 700)]);
		const w = (p.region.maxX - p.region.minX) * p.scale;
		expect(w).toBeLessThanOrEqual(A4_LONG - 2 * MARGIN + 0.01);
		expect(p.scale).toBeLessThan(0.75);
	});

	it("never shrinks below a readable scale: very wide content is split into columns", () => {
		const pages = a4Pages([box(0, 0, 1500, 300), box(4000, 0, 1500, 300)]);
		expect(pages.length).toBeGreaterThanOrEqual(2);
		for (const p of pages) expect(p.scale).toBeGreaterThanOrEqual(0.3);
		// Column by column: the left column's page comes first.
		expect(pages[0].region.minX).toBeLessThan(pages[1].region.minX);
	});

	it("reads a column from top to bottom before the next one", () => {
		const pages = a4Pages([
			box(0, 0, 2400, 200),
			box(0, 4000, 2400, 200),
			box(5000, 0, 2400, 200),
		]);
		const left = pages.filter((p) => p.region.minX < 2500);
		expect(pages.slice(0, left.length)).toEqual(left);
		expect(left[0].region.minY).toBeLessThan(left[1].region.minY);
	});

	it("keeps every page's content within its margins", () => {
		const boxes = [box(0, 0, 900, 5000), box(50, 6000, 300, 300)];
		for (const p of a4Pages(boxes)) {
			const w = (p.region.maxX - p.region.minX) * p.scale;
			const h = (p.region.maxY - p.region.minY) * p.scale;
			expect(w).toBeLessThanOrEqual(p.width - 2 * MARGIN + 0.01);
			expect(h).toBeLessThanOrEqual(p.height - 2 * MARGIN + 0.01);
		}
	});

	it("makes no pages for an empty board", () => {
		expect(a4Pages([])).toEqual([]);
	});
});

describe("singlePage", () => {
	it("is one page the size of the content, 1 point per board unit", () => {
		const [p, ...rest] = singlePage([box(100, 100, 400, 300)]);
		expect(rest).toEqual([]);
		expect(p.scale).toBe(1);
		expect(p.margin).toBe(0);
		expect(p.width).toBe(p.region.maxX - p.region.minX);
		expect(p.region.minX).toBeLessThan(100);
	});
});
