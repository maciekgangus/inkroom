import { describe, expect, test, vi } from "vitest";
import {
	BACKGROUNDS,
	backgroundPad,
	backgroundPanOffset,
	backgroundPeriod,
	clusterSpacing,
	drawBackground,
	GRID_CLUSTER,
	GRID_MIN_SCREEN,
	GRID_SPACING,
	gridLevels,
	gridPositions,
	isBackground,
} from "./background";
import { MAX_SCALE, MIN_SCALE, Viewport } from "./viewport";

describe("backgrounds", () => {
	test("there are four backgrounds and unknown names are rejected", () => {
		expect(BACKGROUNDS).toEqual(["plain", "dots", "grid", "lines"]);
		expect(isBackground("grid")).toBe(true);
		expect(isBackground("checkers")).toBe(false);
		expect(isBackground(3)).toBe(false);
	});
});

describe("gridLevels (R-032)", () => {
	const scales = Array.from({ length: 200 }, (_, i) => 0.05 * 1.03 ** i); // ~0.05 to ~18

	test("plain has no grid", () => {
		expect(gridLevels("plain", 1)).toEqual([]);
	});

	test("the main level always stays 2 to 4 times the minimum spacing on screen", () => {
		for (const scale of scales) {
			const [main] = gridLevels("grid", scale);
			const screen = main.spacing * scale;
			expect(screen).toBeGreaterThanOrEqual(GRID_MIN_SCREEN * 2 - 1e-9);
			expect(screen).toBeLessThan(GRID_MIN_SCREEN * 4);
			expect(main.alpha).toBe(1);
		}
	});

	test("the finer level is half the spacing and fades in from invisible to full", () => {
		for (const scale of scales) {
			const levels = gridLevels("grid", scale);
			const [main, fine] = levels;
			if (!fine) continue; // still invisible
			expect(fine.spacing).toBeCloseTo(main.spacing / 2);
			expect(fine.alpha).toBeGreaterThan(0);
			expect(fine.alpha).toBeLessThanOrEqual(1);
		}
		// just past a step the finer level is nearly invisible, just before the next it is full
		const at = (screen: number) => gridLevels("grid", screen / GRID_SPACING)[1];
		expect(at(GRID_MIN_SCREEN * 2 + 0.2)?.alpha ?? 0).toBeLessThan(0.1);
		expect(at(GRID_MIN_SCREEN * 4 - 0.2).alpha).toBeGreaterThan(0.9);
	});

	test("zooming never makes the picture jump: the same spacing keeps nearly the same strength", () => {
		// How strongly a line at a multiple of `spacing` shows: any level that divides it covers it.
		const strength = (scale: number, spacing: number) =>
			gridLevels("grid", scale)
				.filter((l) => {
					const r = spacing / l.spacing;
					return Math.abs(r - Math.round(r)) < 1e-9;
				})
				.reduce((a, l) => Math.max(a, l.alpha), 0);
		// the scale where the main level (twice the base) has just reached 4 x the minimum
		const edge = (GRID_MIN_SCREEN * 4) / (GRID_SPACING * 2);
		for (const spacing of [GRID_SPACING * 2, GRID_SPACING, GRID_SPACING / 2]) {
			const before = strength(edge * (1 - 1e-6), spacing);
			const after = strength(edge * (1 + 1e-6), spacing);
			expect(Math.abs(before - after)).toBeLessThan(1e-3);
		}
	});

	test("every spacing is the base raster times a power of two, so grids always line up", () => {
		for (const kind of ["dots", "grid", "lines"] as const) {
			const base = kind === "lines" ? 32 : kind === "grid" ? GRID_SPACING : 24;
			for (const scale of scales) {
				for (const { spacing } of gridLevels(kind, scale)) {
					const ratio = Math.log2(spacing / base);
					expect(Math.abs(ratio - Math.round(ratio))).toBeLessThan(1e-9);
				}
			}
		}
	});

	test("zoomed in far there are finer lines, so there is always something to line up with", () => {
		const [main] = gridLevels("grid", 10);
		expect(main.spacing).toBeLessThan(GRID_SPACING);
		expect(main.spacing * 10).toBeGreaterThanOrEqual(GRID_MIN_SCREEN * 2);
	});
});

describe("gridPositions", () => {
	test("lists the multiples of the spacing inside the range, computed without drift", () => {
		expect(gridPositions(24, -30, 50)).toEqual([-24, 0, 24, 48]);
		expect(
			gridPositions(0.1, 0, 0.3).map((n) => Math.round(n * 1e6) / 1e6),
		).toEqual([0, 0.1, 0.2, 0.3]);
	});
});

describe("drawBackground", () => {
	/** A canvas context that records where lines and dots go. */
	const fake = () => {
		const calls: [string, ...number[]][] = [];
		const ctx = {
			calls,
			globalAlpha: 1,
			alphas: [] as number[],
			strokeStyle: "",
			fillStyle: "",
			lineWidth: 0,
			save: () => {},
			restore: () => {},
			setTransform: () => {},
			beginPath: () => {},
			moveTo: (x: number, y: number) => calls.push(["moveTo", x, y]),
			lineTo: (x: number, y: number) => calls.push(["lineTo", x, y]),
			arc: (x: number, y: number) => calls.push(["arc", x, y]),
			stroke() {
				this.alphas.push(this.globalAlpha);
			},
			fill() {
				this.alphas.push(this.globalAlpha);
			},
		};
		return ctx;
	};
	const view = (x: number, y: number, scale: number) =>
		Object.assign(new Viewport(), { x, y, scale });

	test("at either end of the zoom only what fits the screen is drawn, not thousands of lines", () => {
		for (const kind of ["grid", "lines", "dots"] as const) {
			for (const scale of [MIN_SCALE, MAX_SCALE]) {
				const ctx = fake();
				drawBackground(
					ctx as never,
					kind,
					view(-12345.6, 7890.1, scale),
					1200,
					1200,
					1,
					"#ccc",
				);
				// Lines are at least GRID_MIN_SCREEN px apart at the finest level shown: a 1200 px
				// screen holds about a hundred a direction, and three passes draw them at most.
				const lines = 1200 / GRID_MIN_SCREEN + 1;
				const drawn = ctx.calls.filter((c) => c[0] !== "lineTo").length;
				expect(drawn).toBeGreaterThan(0);
				expect(drawn).toBeLessThanOrEqual(
					kind === "dots" ? 2 * lines * lines : 6 * lines,
				);
			}
		}
	});

	test("plain draws nothing", () => {
		const ctx = fake();
		drawBackground(ctx as never, "plain", view(0, 0, 1), 200, 200, 1, "#ccc");
		expect(ctx.calls).toEqual([]);
	});

	test("lines sit on the pixel grid of the board coordinates, whatever the pan", () => {
		const ctx = fake();
		// scale 1: the main level is the base spacing; panned so board x = 100 is at screen 0
		drawBackground(ctx as never, "grid", view(100, 0, 1), 400, 100, 1, "#ccc");
		const xs = ctx.calls.filter((c) => c[0] === "moveTo").map((c) => c[1]);
		// board x = 120 (a multiple of the 40 unit level) is at screen 20; drawn on the half pixel
		expect(xs).toContain(20.5);
	});

	test("the finer level is drawn with its own, lower strength", () => {
		const ctx = fake();
		drawBackground(
			ctx as never,
			"lines",
			view(0, 0, 0.55),
			300,
			300,
			1,
			"#ccc",
		);
		expect(ctx.alphas.length).toBeGreaterThan(0);
		expect(Math.max(...ctx.alphas)).toBe(1);
	});

	test("dots are drawn as arcs", () => {
		const ctx = fake();
		drawBackground(ctx as never, "dots", view(0, 0, 1), 100, 100, 1, "#ccc");
		expect(ctx.calls.some((c) => c[0] === "arc")).toBe(true);
	});

	test("dense dots draw a single row strip once per level and blit it per row (O(W+H))", () => {
		const rowArcs: [number, number, number][] = [];
		const rowCtx = {
			fillStyle: "",
			clearRect: vi.fn(),
			beginPath: vi.fn(),
			moveTo: vi.fn(),
			arc: (x: number, y: number, r: number) => rowArcs.push([x, y, r]),
			fill: vi.fn(),
		};
		const getContext = vi
			.spyOn(HTMLCanvasElement.prototype, "getContext")
			.mockImplementation(() => rowCtx as never);
		const blits: [number, number][] = [];
		const targetArcs: number[] = [];
		const ctx = {
			globalAlpha: 1,
			strokeStyle: "",
			fillStyle: "",
			lineWidth: 0,
			save: () => {},
			restore: () => {},
			setTransform: () => {},
			beginPath: () => {},
			moveTo: () => {},
			lineTo: () => {},
			arc: (x: number) => targetArcs.push(x),
			stroke: () => {},
			fill: () => {},
			drawImage: (_img: unknown, dx: number, dy: number) =>
				blits.push([dx, dy]),
		};
		try {
			// 1000x800 at scale 1, base spacing 24 (main=24): ~42 x ~34 = ~1428 dots (> 256)
			drawBackground(ctx as never, "dots", view(0, 0, 1), 1000, 800, 1, "#ccc");
			const xs = gridPositions(24, 0, 1000);
			const ys = gridPositions(24, 0, 800);
			expect(xs.length * ys.length).toBeGreaterThan(256);
			// Target context received no direct arc calls; only one row of xs arcs was drawn on rowCtx.
			expect(targetArcs).toEqual([]);
			expect(rowArcs.length).toBe(xs.length);
			expect(blits.length).toBe(ys.length);
			// Every blitted row starts at dx = 0 and an integer dy so dots stay snapped to half-pixels.
			for (const [dx, dy] of blits) {
				expect(dx).toBe(0);
				expect(Number.isInteger(dy)).toBe(true);
			}
			// Dot center on row strip + dy equals exact target sy(gy) = gy + 0.5.
			const rowCy = rowArcs[0][1];
			expect(blits.map(([, dy]) => dy + rowCy)).toEqual(
				ys.map((gy) => gy + 0.5),
			);
		} finally {
			getContext.mockRestore();
		}
	});
});

describe("grid clusters (R-032)", () => {
	test("the cells are big, like in IDROO: 40 board units to begin with", () => {
		expect(GRID_SPACING).toBe(40);
		expect(gridLevels("grid", 1)[0].spacing).toBe(40);
	});

	test("a cluster is a block of cells: its lines are every GRID_CLUSTER-th line of the main level", () => {
		expect(GRID_CLUSTER).toBe(2);
		for (const scale of [0.3, 0.7, 1, 2.5, 8]) {
			const [main] = gridLevels("grid", scale);
			expect(clusterSpacing("grid", scale)).toBeCloseTo(
				main.spacing * GRID_CLUSTER,
			);
		}
	});

	test("only the grid has clusters", () => {
		for (const kind of ["plain", "dots", "lines"] as const)
			expect(clusterSpacing(kind, 1)).toBeNull();
	});

	test("the lines of a cluster are drawn stronger than the lines of its cells", () => {
		const alphas: number[] = [];
		const widths: number[] = [];
		const colors: string[] = [];
		const xs: number[] = [];
		const ctx = {
			globalAlpha: 1,
			strokeStyle: "",
			fillStyle: "",
			lineWidth: 0,
			save: () => {},
			restore: () => {},
			setTransform: () => {},
			beginPath: () => {},
			moveTo: (x: number) => xs.push(x),
			lineTo: () => {},
			arc: () => {},
			stroke() {
				alphas.push(this.globalAlpha);
				widths.push(this.lineWidth);
				colors.push(this.strokeStyle);
			},
			fill: () => {},
		};
		drawBackground(
			ctx as never,
			"grid",
			Object.assign(new Viewport(), { x: 0, y: 0, scale: 1 }),
			400,
			100,
			1,
			"#ccc",
			"#999",
		);
		// the cluster lines are as thin as the cells' (a heavier line was too much) but darker
		expect(widths[widths.length - 1]).toBe(widths[0]);
		expect(colors[colors.length - 1]).toBe("#999");
		expect(colors[0]).toBe("#ccc");
		// the cell lines first, weaker; the cluster lines last, at full strength
		expect(alphas.length).toBeGreaterThanOrEqual(2);
		expect(alphas[alphas.length - 1]).toBe(1);
		expect(Math.min(...alphas)).toBeLessThan(1);
		// a line of a cluster (board x = 80) is at screen 80.5; one of a cell (x = 40) too
		expect(xs.filter((x) => x === 80.5).length).toBeGreaterThanOrEqual(2);
	});
});

describe("1-period background padding and modular pan offset (R-032, ADR 0037)", () => {
	const scales = Array.from({ length: 200 }, (_, i) => 0.05 * 1.03 ** i);

	test("backgroundPeriod returns 0 for plain, cluster spacing for grid, and main spacing for dots/lines", () => {
		expect(backgroundPeriod("plain", 1)).toBe(0);
		expect(backgroundPeriod("grid", 1)).toBe(GRID_SPACING * GRID_CLUSTER);
		expect(backgroundPeriod("dots", 1)).toBe(24);
		expect(backgroundPeriod("lines", 1)).toBe(32);
	});

	test("backgroundPad is strictly larger than one period in screen CSS px across all scales", () => {
		expect(backgroundPad("plain")).toEqual({ px: 0, py: 0 });
		expect(backgroundPad("lines")).toEqual({ px: 0, py: 52 });
		expect(backgroundPad("dots")).toEqual({ px: 52, py: 52 });
		expect(backgroundPad("grid")).toEqual({ px: 100, py: 100 });

		for (const kind of ["grid", "dots", "lines"] as const) {
			const pad = backgroundPad(kind);
			for (const scale of scales) {
				const periodPx = backgroundPeriod(kind, scale) * scale;
				expect(periodPx).toBeGreaterThan(0);
				expect(periodPx).toBeLessThan(pad.py);
				if (pad.px > 0) expect(periodPx).toBeLessThan(pad.px);
			}
		}
	});

	test("backgroundPanOffset wraps into [-periodPx, 0] snapped to device pixels with zero cumulative drift", () => {
		expect(backgroundPanOffset(100, 1, 0, 1)).toBe(0);
		expect(backgroundPanOffset(0, 1, 80, 1)).toBe(0);

		for (const dpr of [1, 1.5, 2]) {
			for (const scale of [0.37, 1, 1.73, 4.2]) {
				const period = backgroundPeriod("grid", scale);
				const periodPx = period * scale;
				for (const origin of [-12345.6, -50, 0, 17.3, 98765.4]) {
					const t = backgroundPanOffset(origin, scale, period, dpr);
					expect(Object.is(t, -0)).toBe(false);
					expect(t).toBeGreaterThanOrEqual(-periodPx - 1 / dpr);
					expect(t).toBeLessThanOrEqual(0);
					// Snapped to device pixels.
					expect(Math.abs(t * dpr - Math.round(t * dpr))).toBeLessThan(1e-9);
					// Any grid line k * period in world matches a non-negative painted grid line j * period + t within <= 0.5/dpr CSS px.
					const k = Math.ceil(origin / period) + 3;
					const trueScreenX = (k * period - origin) * scale;
					const shifted = trueScreenX - t;
					const nearestPainted = Math.round(shifted / periodPx) * periodPx;
					expect(nearestPainted).toBeGreaterThanOrEqual(0);
					expect(Math.abs(shifted - nearestPainted)).toBeLessThanOrEqual(
						0.5 / dpr + 1e-6,
					);
				}
			}
		}
	});
});
