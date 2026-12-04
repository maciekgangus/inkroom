import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board";
import { CanvasRenderer } from "./canvas-renderer";
import { Viewport } from "./viewport";

interface RecordedFill {
	composite: string;
	alpha: number;
	fillStyle: string;
	points: [number, number][];
}

/**
 * A 2d context that records full-canvas clears, fills, composite operations, alpha, style,
 * and every Path2D polygon passed to `fill()`.
 */
const layer = () => {
	const stats = {
		fullClears: 0,
		clears: 0,
		fills: 0,
		recorded: [] as RecordedFill[],
	};
	const canvasEl = { width: 0, height: 0, style: {} as Record<string, string> };
	const state = {
		globalCompositeOperation: "source-over",
		globalAlpha: 1,
		fillStyle: "#000000",
	};
	const ctx = new Proxy(
		{ canvas: canvasEl },
		{
			get: (t, k) => {
				if (k === "canvas") return t.canvas;
				if (k in state) return state[k as keyof typeof state];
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
					return (path?: { pts?: [number, number][] }) => {
						stats.fills++;
						stats.recorded.push({
							composite: state.globalCompositeOperation,
							alpha: state.globalAlpha,
							fillStyle: state.fillStyle,
							points: path?.pts ? [...path.pts] : [],
						});
						return ctx;
					};
				return () => ctx;
			},
			set: (_t, k, v) => {
				if (k in state) {
					(state as Record<string, unknown>)[k as string] = v;
				}
				return true;
			},
		},
	) as unknown as CanvasRenderingContext2D;
	const canvas = Object.assign(canvasEl, {
		getContext: () => ctx,
	}) as unknown as HTMLCanvasElement;
	return { stats, canvas };
};

let pathLineTos = 0;

const strokeWith = (
	points: [number, number, number][],
	extra: Partial<Stroke> = {},
): Stroke => ({
	id: "s",
	authorId: "a",
	color: "#111111",
	size: 8,
	z: 1,
	points,
	...extra,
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
				pts: [number, number][] = [];
				moveTo(x: number, y: number) {
					this.pts.push([x, y]);
				}
				lineTo(x: number, y: number) {
					pathLineTos++;
					this.pts.push([x, y]);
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
					stroke.points.length * 4,
					10 + (stroke.points.length % 7),
					0.5,
				]);
			r.drawLive(stroke);
		}
		// One full paint for the first point and at most one when the stroke crosses started/ready.
		expect(live.stats.fullClears).toBeLessThanOrEqual(2);
		expect(pathLineTos).toBeLessThan(1800);
		r.drawLive(null);
		expect(live.stats.fullClears).toBeLessThanOrEqual(3);
	});

	test("default natural pen with uniform pressure runs incrementally once past the taper zone", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;
		pathLineTos = 0;

		const stroke = strokeWith([[0, 100, 0.5]], {
			dash: "natural",
			size: 4,
		});
		r.drawLive(stroke);
		for (let b = 0; b < 10; b++) {
			for (let i = 0; i < 50; i++) {
				const x = stroke.points.length * 8;
				stroke.points.push([x, 100 + (i % 5), 0.5]);
			}
			r.drawLive(stroke);
		}
		// Previously Bug 1 caused fullClears to be 11 (one per batch).
		expect(live.stats.fullClears).toBeLessThanOrEqual(2);
		expect(pathLineTos).toBeLessThan(3000);
	});

	test("default natural pen with stylus pressure transition repaints full on transition frame and stays incremental afterwards", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;
		live.stats.fills = 0;

		const stroke = strokeWith([[0, 100, 0.25]], {
			dash: "natural",
			size: 4,
		});
		r.drawLive(stroke);
		// Grow past size * 7 (~42px) with uniform pressure so inc.ready === true & inc.simulate === true.
		for (let x = 20; x <= 100; x += 20) {
			stroke.points.push([x, 100, 0.25]);
			r.drawLive(stroke);
		}
		const clearsReady = live.stats.fullClears;
		const fillsReady = live.stats.fills;

		// Pressure changes once incremental tail painting is active: must fall back to paintLive()
		// immediately instead of dropping the frame (Bug 2).
		stroke.points.push([120, 100, 0.65]);
		r.drawLive(stroke);
		expect(live.stats.fills).toBe(fillsReady + 1);
		expect(live.stats.fullClears).toBe(clearsReady + 1);

		// Subsequent varying stylus pressure batches stay incremental.
		const clearsAfterTransition = live.stats.fullClears;
		for (let b = 0; b < 6; b++) {
			for (let i = 0; i < 40; i++) {
				const idx = stroke.points.length;
				stroke.points.push([idx * 8, 100 + (idx % 4), 0.3 + (i % 5) * 0.1]);
			}
			r.drawLive(stroke);
		}
		expect(live.stats.fullClears).toBe(clearsAfterTransition);
	});

	test("translucent highlighter uses CSS layer opacity and pure source-over without destination-out", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;
		live.stats.recorded = [];

		const hl = strokeWith([[0, 100, 0.5]], {
			color: "#facc15",
			size: 12,
			opacity: 0.35,
		});
		r.drawLive(hl);
		expect(live.canvas.style.opacity).toBe("0.35");

		for (let b = 0; b < 5; b++) {
			for (let i = 0; i < 20; i++) {
				hl.points.push([hl.points.length * 10, 100, 0.5]);
			}
			r.drawLive(hl);
		}
		expect(live.stats.fullClears).toBeLessThanOrEqual(2);
		for (const rec of live.stats.recorded) {
			expect(rec.composite).toBe("source-over");
			expect(rec.alpha).toBe(1);
		}

		// Adding a remote stroke clears layer opacity so remote strokes keep their own opacity.
		r.setRemoteLive([
			strokeWith(
				[
					[0, 200, 0.5],
					[50, 200, 0.5],
				],
				{ id: "r1" },
			),
		]);
		expect(live.canvas.style.opacity).toBe("");

		r.setRemoteLive([]);
		r.drawLive(null);
		expect(live.canvas.style.opacity).toBe("");
	});

	test("remote live strokes or lasers disable incremental mode and never get destination-out clipped", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;
		live.stats.recorded = [];

		const stroke = strokeWith([[0, 0, 0.5]]);
		r.drawLive(stroke);
		stroke.points.push([50, 0, 0.5]);
		r.drawLive(stroke);
		stroke.points.push([100, 0, 0.5]);
		r.drawLive(stroke);
		const clearsBeforeRemote = live.stats.fullClears;

		r.setRemoteLive([
			strokeWith(
				[
					[0, 50, 0.5],
					[80, 50, 0.5],
				],
				{ id: "remote" },
			),
		]);
		const clearsWithRemote = live.stats.fullClears;
		stroke.points.push([150, 0, 0.5]);
		r.drawLive(stroke);
		expect(live.stats.fullClears).toBe(clearsWithRemote + 1);

		r.setRemoteLive([]);
		r.setLasers([{ points: [{ x: 10, y: 10, alpha: 1 }], id: "l1" } as never]);
		const clearsWithLaser = live.stats.fullClears;
		stroke.points.push([200, 0, 0.5]);
		r.drawLive(stroke);
		expect(live.stats.fullClears).toBe(clearsWithLaser + 1);

		// Clearing lasers lets incremental mode resume cleanly.
		r.setLasers([]);
		const clearsResumed = live.stats.fullClears;
		stroke.points.push([250, 0, 0.5]);
		r.drawLive(stroke);
		expect(live.stats.fullClears).toBe(clearsResumed);

		// Active 3D space construction overlay also forces full repaint and clears CSS opacity.
		const hl = strokeWith([[0, 100, 0.5]], { id: "hl", opacity: 0.35 });
		r.drawLive(hl);
		expect(live.canvas.style.opacity).toBe("0.35");
		r.setSpaceOverlay(() => {});
		expect(live.canvas.style.opacity).toBe("");
		const clearsWithSpaceOverlay = live.stats.fullClears;
		hl.points.push([50, 100, 0.5]);
		r.drawLive(hl);
		expect(live.stats.fullClears).toBe(clearsWithSpaceOverlay + 1);
		r.setSpaceOverlay(null);
		hl.points.push([100, 100, 0.5]);
		r.drawLive(hl);
		const clearsSpaceResumed = live.stats.fullClears;
		hl.points.push([150, 100, 0.5]);
		r.drawLive(hl);
		expect(live.stats.fullClears).toBe(clearsSpaceResumed);

		expect(clearsBeforeRemote).toBeLessThanOrEqual(2);
		expect(
			live.stats.recorded.every((rec) => rec.composite === "source-over"),
		).toBe(true);
	});

	test("coalesced rAF frame combining setMarquee and drawLive forces a full live repaint", () => {
		const queue: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
			queue.push(cb);
			return queue.length;
		});
		const flushRaf = () => {
			const cbs = queue.splice(0, queue.length);
			for (const cb of cbs) cb(16);
		};

		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;

		const stroke = strokeWith([[0, 0, 0.5]]);
		r.drawLive(stroke);
		flushRaf();
		stroke.points.push([50, 0, 0.5]);
		r.drawLive(stroke);
		flushRaf();
		const clearsBefore = live.stats.fullClears;

		// Queue both a marquee update and a growing drawLive before rAF flushes.
		r.setMarquee({ minX: 0, minY: 0, maxX: 5, maxY: 5 });
		stroke.points.push([100, 0, 0.5]);
		r.drawLive(stroke);
		flushRaf();
		expect(live.stats.fullClears).toBe(clearsBefore + 1);
	});

	test("tip cap and start cap form full 180-degree semicircles without self-crossing", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();

		// Horizontal stroke with size 20 (thinning 0.6, pressure 0.5 -> halfWidth = 10)
		// and streamline 0.4 -> sF = 0.66.
		const stroke = strokeWith([[100, 500, 0.5]], { size: 20 });
		r.drawLive(stroke);
		// Second frame pushes first segment past size (20) so paintLive() establishes started/ready.
		stroke.points.push([150, 500, 0.5]);
		r.drawLive(stroke);
		// Third frame extends further; with F ~ 50 and size*2 = 40, from === 0 so BOTH start & tip caps draw.
		live.stats.recorded = [];
		stroke.points.push([200, 500, 0.5]);
		r.drawLive(stroke);

		expect(live.stats.recorded.length).toBe(1);
		const pts = live.stats.recorded[0].points;
		const maxX = Math.max(...pts.map((p) => p[0]));
		const minX = Math.min(...pts.map((p) => p[0]));
		const lastKeptX = Math.max(...pts.map((p) => p[0])) - 10;
		// Tip cap must bulge forward by ~10 (halfWidth) and stay symmetric on both y sides near the tip.
		expect(maxX).toBeCloseTo(lastKeptX + 10, 0);
		const tipSidePts = pts.filter((p) => p[0] > lastKeptX + 1);
		expect(tipSidePts.some((p) => p[1] > 502)).toBe(true);
		expect(tipSidePts.some((p) => p[1] < 498)).toBe(true);

		// Start cap (from === 0) must bulge backward past x=100 by ~10 on both y sides.
		expect(minX).toBeCloseTo(90, 0);
		const startSidePts = pts.filter((p) => p[0] < 99);
		expect(startSidePts.some((p) => p[1] > 502)).toBe(true);
		expect(startSidePts.some((p) => p[1] < 498)).toBe(true);
	});

	test("180-degree hairpin reversal maintains stroke width and non-zero winding at the turn", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();

		const stroke = strokeWith([[100, 500, 0.5]], { size: 20 });
		r.drawLive(stroke);
		stroke.points.push([160, 500, 0.5]);
		r.drawLive(stroke);
		live.stats.recorded = [];
		stroke.points.push([260, 500, 0.5], [320, 500, 0.5], [160, 500, 0.5]);
		r.drawLive(stroke);

		expect(live.stats.recorded.length).toBe(1);
		const pts = live.stats.recorded[0].points;
		// Rightmost vertex near the turn must bulge past the turnaround kept point, and winding
		// inside the outgoing/return body near the reversal must stay non-zero (no bowtie hole).
		const tipX = Math.max(...pts.map((p) => p[0]));
		expect(tipX).toBeGreaterThan(260);
		const winding = (px: number, py: number) => {
			let wn = 0;
			for (let i = 0; i < pts.length; i++) {
				const [x1, y1] = pts[i];
				const [x2, y2] = pts[(i + 1) % pts.length];
				if (y1 <= py) {
					if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0)
						wn++;
				} else if (
					y2 <= py &&
					(x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0
				)
					wn--;
			}
			return wn;
		};
		expect(winding(tipX - 25, 500)).not.toBe(0);
	});

	test("no-op drawLive or zero-delta sample after incremental mode is ready triggers zero extra fills", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();

		const stroke = strokeWith([[0, 0, 0.5]], { size: 8 });
		r.drawLive(stroke);
		stroke.points.push([30, 0, 0.5]);
		r.drawLive(stroke);
		stroke.points.push([60, 0, 0.5]);
		r.drawLive(stroke);
		const fillsBefore = live.stats.fills;

		// Calling drawLive without new points does not repaint.
		r.drawLive(stroke);
		expect(live.stats.fills).toBe(fillsBefore);

		// Computing the smoothed `inc.last` for [0, 30, 60] with sF=0.66:
		// step 1: 0 + 30*0.66 = 19.8; step 2: 19.8 + (60 - 19.8)*0.66 = 46.332.
		// Pushing [46.332, 0] produces tx === inc.last[0], ty === inc.last[1], so zero fills.
		stroke.points.push([19.8 + (60 - 19.8) * 0.66, 0, 0.5]);
		r.drawLive(stroke);
		expect(live.stats.fills).toBe(fillsBefore);
	});

	test("burst of coalesced events in natural pen re-widens the previous end taper without leaving a pinch", () => {
		const committed = layer();
		const live = layer();
		const r = new CanvasRenderer(committed.canvas, live.canvas, new Viewport());
		r.resize();
		live.stats.fullClears = 0;

		const stroke = strokeWith([[0, 500, 0.5]], { dash: "natural", size: 8 });
		r.drawLive(stroke);
		// Grow past size * 7 (8 * 1.5 = 12 -> 84 px) in small steps
		for (let x = 20; x <= 140; x += 20) {
			stroke.points.push([x, 500, 0.5]);
			r.drawLive(stroke);
		}
		const clearsBeforeBurst = live.stats.fullClears;
		// Now jump forward by 300 px in a single coalesced burst via paintLiveTail().
		live.stats.recorded = [];
		for (let x = 160; x <= 440; x += 20) {
			stroke.points.push([x, 500, 0.5]);
		}
		r.drawLive(stroke);
		expect(live.stats.fullClears).toBe(clearsBeforeBurst);
		expect(live.stats.recorded.length).toBe(1);
		const pts = live.stats.recorded[0].points;
		// The polygon must start well BEFORE the old end-taper zone (~140 - 48 = 92), so the
		// previously tapered neck near x ~ 100..130 is re-painted at full width.
		const minX = Math.min(...pts.map((p) => p[0]));
		expect(minX).toBeLessThan(85);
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
});
