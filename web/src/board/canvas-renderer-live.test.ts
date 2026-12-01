import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board";
import { CanvasRenderer } from "./canvas-renderer";
import { Viewport } from "./viewport";

/**
 * A 2d context that counts full-canvas clears and fills per layer. A full clear is the one that
 * wipes the whole buffer, as every full paint of the layer starts with; an incremental paint of
 * a growing stroke clears only the small rectangle of its new tail.
 */
const layer = () => {
	const stats = { fullClears: 0, clears: 0, fills: 0 };
	const canvasEl = { width: 0, height: 0, style: {} as Record<string, string> };
	const ctx = new Proxy(
		{ canvas: canvasEl },
		{
			get: (t, k) => {
				if (k === "canvas") return t.canvas;
				if (k === "clearRect")
					return (x: number, y: number, w: number, h: number) => {
						stats.clears++;
						if (
							x === 0 &&
							y === 0 &&
							w === canvasEl.width &&
							h === canvasEl.height
						)
							stats.fullClears++;
						return ctx;
					};
				if (k === "fill")
					return () => {
						stats.fills++;
						return ctx;
					};
				return () => ctx;
			},
			set: () => true,
		},
	) as unknown as CanvasRenderingContext2D;
	const canvas = Object.assign(canvasEl, {
		getContext: () => ctx,
	}) as unknown as HTMLCanvasElement;
	return { stats, canvas };
};

let pathLineTos = 0;

const strokeWith = (points: [number, number, number][]): Stroke => ({
	id: "s",
	authorId: "a",
	color: "#111111",
	size: 8,
	z: 1,
	points,
});

describe("CanvasRenderer live layer while a stroke grows (N-002)", () => {
	beforeEach(() => {
		vi.stubGlobal("requestAnimationFrame", undefined); // every ask paints at once
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
		pathLineTos = 0;
		vi.stubGlobal(
			"Path2D",
			class {
				moveTo() {}
				lineTo() {
					pathLineTos++;
				}
				quadraticCurveTo() {}
				closePath() {}
				rect() {}
				ellipse() {}
				arc() {}
			},
		);
	});
	afterEach(() => vi.unstubAllGlobals());

	test("a growing freehand stroke is painted incrementally: no full clear and rebuild per move", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;
		live.stats.fills = 0;
		pathLineTos = 0;

		const stroke = strokeWith([[0, 0, 0.5]]);
		r.drawLive(stroke);
		const BATCH = 50;
		for (let b = 0; b < 6; b++) {
			for (let i = 0; i < BATCH; i++)
				stroke.points.push([
					stroke.points.length,
					10 + (stroke.points.length % 7),
					0.5,
				]);
			r.drawLive(stroke);
		}
		// One full paint for the first point, then only tail paints while the stroke only grows.
		expect(live.stats.fullClears).toBe(1);
		// Rebuilding the whole outline at every move would build about
		// 2 * (51 + 101 + ... + 301) = 2100 path points; the tail alone is far less.
		expect(pathLineTos).toBeLessThan(1200);
		// Finishing the stroke clears the live layer in full again.
		r.drawLive(null);
		expect(live.stats.fullClears).toBe(2);
	});

	test("a shape in progress is still repainted whole at every move (it is two points, cheap)", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;

		const shape: Stroke = {
			...strokeWith([
				[0, 0, 0.5],
				[1, 1, 0.5],
			]),
			kind: "rect",
		};
		r.drawLive(shape);
		shape.points[1] = [50, 40, 0.5];
		r.drawLive(shape);
		shape.points[1] = [90, 70, 0.5];
		r.drawLive(shape);
		expect(live.stats.fullClears).toBe(3);
	});

	test("another live-layer change makes the next paint a full one again", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;

		const stroke = strokeWith([[0, 0, 0.5]]);
		r.drawLive(stroke);
		stroke.points.push([10, 10, 0.5]);
		r.drawLive(stroke);
		expect(live.stats.fullClears).toBe(1); // still incremental
		r.setMarquee({ minX: 0, minY: 0, maxX: 5, maxY: 5 });
		stroke.points.push([20, 20, 0.5]);
		r.drawLive(stroke);
		expect(live.stats.fullClears).toBe(2); // the marquee forced a full repaint
	});
});
