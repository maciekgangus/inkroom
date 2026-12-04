import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board";
import { CanvasRenderer } from "./canvas-renderer";
import { Viewport } from "./viewport";

/** A 2d context that records every call with its arguments. */
const layer = () => {
	const calls: [string, unknown[]][] = [];
	const ctx: unknown = new Proxy(
		{},
		{
			get: (_, k) => {
				if (k === "calls") return calls;
				if (k === "canvas") return canvas;
				if (typeof k !== "string") return undefined;
				return (...args: unknown[]) => {
					calls.push([k, args]);
					return ctx;
				};
			},
			set: () => true,
		},
	);
	const canvas = {
		getContext: () => ctx,
		width: 100,
		height: 100,
		style: {} as Record<string, string>,
	};
	return {
		ctx: ctx as CanvasRenderingContext2D & { calls: [string, unknown[]][] },
		canvas: canvas as unknown as HTMLCanvasElement,
	};
};

const line = (id: string, x: number): Stroke => ({
	id,
	authorId: "a",
	color: "#111",
	size: 4,
	z: 1,
	kind: "line",
	points: [
		[x, 100, 0.5],
		[x + 40, 120, 0.5],
	],
});

const named = (calls: [string, unknown[]][], name: string) =>
	calls.filter(([k]) => k === name).map(([, a]) => a);

describe("CanvasRenderer pan at the same scale: the painted bitmap is moved, only the uncovered strip is painted (R-043)", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", undefined);
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
		vi.stubGlobal(
			"Path2D",
			class {
				moveTo() {}
				lineTo() {}
			},
		);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	/** The board layer (2000 x 1600 px with the margin) shows board x from -500 to 1500 at first. */
	const setup = () => {
		const a = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, layer().canvas, v);
		r.resize();
		// One line in the middle of the screen, one just beyond the layer's right edge.
		r.redraw([line("s1", 500), line("s2", 1600)]);
		a.ctx.calls.length = 0;
		return { a, v, r };
	};

	test("a pan past half of the margin copies the bitmap over and paints only the new strip", () => {
		const { a, v, r } = setup();
		v.panBy(-270, 0); // the layer now shows board x from -230 to 1770
		r.moveView();
		const calls = a.ctx.calls;
		// The bitmap is drawn onto itself 270 px to the left...
		expect(named(calls, "drawImage")).toEqual([[a.canvas, -270, 0]]);
		// ...the whole layer is never cleared, only the 270 px strip it uncovered on the right...
		expect(named(calls, "clearRect")).toEqual([[1730, 0, 270, 1600]]);
		// ...and only the line in that strip is drawn again.
		expect(named(calls, "stroke")).toHaveLength(1);
		// The bitmap now shows the current view: no CSS shift left.
		expect(a.canvas.style.transform).toBe("");
	});

	test("a pan by a fraction of a pixel keeps the rest as a CSS shift, and the view lands on whole pixels when it stops", () => {
		const { a, v, r } = setup();
		v.panBy(-270.4, 0);
		r.moveView();
		expect(named(a.ctx.calls, "drawImage")).toEqual([[a.canvas, -270, 0]]);
		const shift = /^translate\((-?[\d.]+)px, 0px\) scale\(1\)$/.exec(
			a.canvas.style.transform,
		);
		expect(Number(shift?.[1])).toBeCloseTo(-0.4);
		vi.advanceTimersByTime(200); // the view stood still
		// No full repaint: the view is moved by the fraction to where the bitmap is.
		expect(named(a.ctx.calls, "clearRect")).toEqual([[1730, 0, 270, 1600]]);
		expect(v.x).toBe(270);
		expect(a.canvas.style.transform).toBe("");
	});

	test("a long move shifted at its periodic repaint is put in place once it stops, without a full repaint", () => {
		const { a, v, r } = setup();
		for (let i = 0; i < 12; i++) {
			v.panBy(-10.3, 0);
			r.moveView();
			vi.advanceTimersByTime(30); // never idle for 120 ms: the 350 ms repaint shifts the bitmap
		}
		expect(named(a.ctx.calls, "drawImage").length).toBeGreaterThan(0);
		vi.advanceTimersByTime(500); // it stopped right after that repaint
		expect(a.canvas.style.transform).toBe("");
		expect(Number.isInteger(v.x)).toBe(true); // whole pixels at scale 1
		expect(named(a.ctx.calls, "clearRect")).not.toContainEqual([
			0, 0, 2000, 1600,
		]);
	});

	test("a pan both ways uncovers two strips, each cleared and painted", () => {
		const { a, v, r } = setup();
		v.panBy(300, -250);
		r.moveView();
		expect(named(a.ctx.calls, "drawImage")).toEqual([[a.canvas, 300, -250]]);
		expect(named(a.ctx.calls, "clearRect")).toEqual([
			[0, 0, 300, 1600],
			[0, 1350, 2000, 250],
		]);
	});

	test("a pan farther than the layer reaches paints the board whole", () => {
		const { a, v, r } = setup();
		v.panBy(-2500, 0);
		r.moveView();
		vi.advanceTimersByTime(200);
		expect(named(a.ctx.calls, "drawImage")).toEqual([]);
		expect(named(a.ctx.calls, "clearRect")).toContainEqual([0, 0, 2000, 1600]);
	});

	test("a change of the board while the view moves paints the board whole", () => {
		const { a, v, r } = setup();
		v.panBy(-270, 0);
		r.moveView();
		a.ctx.calls.length = 0;
		r.redraw([line("s1", 500)]);
		expect(named(a.ctx.calls, "drawImage")).toEqual([]);
		expect(named(a.ctx.calls, "clearRect")).toEqual([[0, 0, 2000, 1600]]);
		expect(a.canvas.style.transform).toBe("");
	});
});
