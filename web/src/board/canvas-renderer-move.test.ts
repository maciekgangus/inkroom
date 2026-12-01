import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CanvasRenderer } from "./canvas-renderer";
import { Viewport } from "./viewport";

/** A context that counts the clears and strokes (each paint of a layer starts with a clear). */
const layer = () => {
	const ctx = new Proxy(
		{ clears: 0, strokes: 0 },
		{
			get: (t, k) =>
				k === "clears"
					? t.clears
					: k === "strokes"
						? t.strokes
						: k === "canvas"
							? {}
							: k === "clearRect" || k === "fillRect"
								? () => t.clears++
								: k === "stroke"
									? () => t.strokes++
									: () => ctx,
			set: () => true,
		},
	) as unknown as CanvasRenderingContext2D & {
		clears: number;
		strokes: number;
	};
	const canvas = {
		getContext: () => ctx,
		width: 100,
		height: 100,
		style: {} as Record<string, string>,
	};
	return { ctx, canvas: canvas as unknown as HTMLCanvasElement };
};

describe("CanvasRenderer overdraw: the board is painted a little beyond the screen (R-074)", () => {
	beforeEach(() => {
		vi.stubGlobal("requestAnimationFrame", undefined);
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
	});
	afterEach(() => vi.unstubAllGlobals());

	test("the board layer is larger than the window and stands out beyond its edges; the live layer is not", () => {
		const a = layer();
		const b = layer();
		const r = new CanvasRenderer(a.canvas, b.canvas, new Viewport());
		r.resize();
		expect(a.canvas.width).toBe(2000); // half a window more on each side
		expect(a.canvas.height).toBe(1600);
		expect(a.canvas.style.left).toBe("-500px");
		expect(a.canvas.style.top).toBe("-400px");
		expect(a.canvas.style.width).toBe("2000px");
		expect(a.canvas.style.height).toBe("1600px");
		expect(b.canvas.width).toBe(1000);
		expect(b.canvas.style.left).toBeUndefined();
	});

	test("while the view moves, the board layer scales about the screen's corner, not its own", () => {
		const a = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, layer().canvas, v);
		r.resize();
		v.setScaleAt(0, 0, 2);
		r.moveView();
		expect(a.canvas.style.transformOrigin).toBe("500px 400px");
	});
});

describe("CanvasRenderer buffer limit: a big screen does not get a bigger layer than a device can hold (R-077)", () => {
	beforeEach(() => vi.stubGlobal("requestAnimationFrame", undefined));
	afterEach(() => vi.unstubAllGlobals());
	const size = (w: number, h: number, dpr: number) => {
		vi.stubGlobal("innerWidth", w);
		vi.stubGlobal("innerHeight", h);
		vi.stubGlobal("devicePixelRatio", dpr);
		const a = layer();
		new CanvasRenderer(a.canvas, layer().canvas, new Viewport()).resize();
		return a.canvas;
	};

	test("a tablet with a dense screen gets no overdraw beyond the limit", () => {
		const c = size(1600, 1000, 2); // full overdraw would be 4800 x 3000 pixels
		expect(c.width * c.height).toBeLessThanOrEqual(10_000_000);
	});

	test("a desktop window keeps the full overdraw", () => {
		const c = size(1920, 1080, 1);
		expect(c.width).toBe(3840);
		expect(c.height).toBe(2160);
	});

	test("the overdraw shrinks smoothly, never below the window", () => {
		const c = size(1400, 900, 2); // full overdraw would be 4200 x 2700 = 11M pixels
		expect(c.width).toBeGreaterThanOrEqual(1400 * 2);
		expect(c.height).toBeGreaterThanOrEqual(900 * 2);
		expect(c.width * c.height).toBeLessThanOrEqual(10_000_000);
	});
});

describe("CanvasRenderer.moveView: the view moves without painting every frame", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", undefined);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test("moves and scales the bitmaps with CSS, paints once the view has settled", () => {
		const a = layer();
		const b = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, b.canvas, v);
		r.redraw([]);
		const painted = a.ctx.clears;
		// zoom in by 2 around the screen point (100, 50): world point under it stays
		v.setScaleAt(100, 50, 2);
		r.moveView();
		expect(a.ctx.clears).toBe(painted); // no repaint in the frame
		const t = a.canvas.style.transform;
		expect(t).toBe("translate(-100px, -50px) scale(2)");
		expect(b.canvas.style.transform).toBe(t);
		v.setScaleAt(100, 50, 1.5); // another frame of the zoom: still from the same picture
		r.moveView();
		expect(a.ctx.clears).toBe(painted);
		expect(a.canvas.style.transform).toMatch(/scale\(1\.5\)$/);
		vi.advanceTimersByTime(200); // the view settled
		expect(a.ctx.clears).toBeGreaterThan(painted); // painted sharp
		expect(a.canvas.style.transform).toBe(""); // and the bitmap is back as it is
	});

	test("a zoom that stretches the bitmap too far is painted at once, not when the hand stops (R-077)", () => {
		const a = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, layer().canvas, v);
		r.redraw([]);
		const painted = a.ctx.clears;
		v.setScaleAt(100, 50, 1.9);
		r.moveView();
		expect(a.ctx.clears).toBe(painted); // within the limit: still the CSS-scaled picture
		v.setScaleAt(100, 50, 2.5); // stretched more than twice
		r.moveView();
		expect(a.ctx.clears).toBeGreaterThan(painted);
		const again = a.ctx.clears;
		v.setScaleAt(100, 50, 1.1); // and squeezed to less than half of the painted scale
		r.moveView();
		v.setScaleAt(100, 50, 0.5);
		r.moveView();
		expect(a.ctx.clears).toBeGreaterThan(again);
	});

	test("a view that never stops moving is still painted from time to time", () => {
		const a = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, layer().canvas, v);
		r.redraw([]);
		const painted = a.ctx.clears;
		for (let i = 0; i < 40; i++) {
			v.panBy(-10, 0);
			r.moveView();
			vi.advanceTimersByTime(30); // never idle for 120 ms
		}
		expect(a.ctx.clears).toBeGreaterThan(painted);
	});

	test("a pan that has used half of the margin paints the board at once, but not more than once per 100 ms (R-074)", () => {
		const a = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, layer().canvas, v);
		r.resize(); // margin: half a window on each side
		const half = innerWidth * 0.25; // half of the margin
		const painted = a.ctx.clears;
		v.panBy(-(half - 20), 0);
		r.moveView();
		expect(a.ctx.clears).toBe(painted); // under half: only moved
		v.panBy(-40, 0);
		r.moveView();
		expect(a.ctx.clears).toBe(painted + 1); // past half: painted now, in the middle of the pan
		v.panBy(-(half + 20), 0);
		r.moveView();
		expect(a.ctx.clears).toBe(painted + 1); // too soon after the last one
		vi.advanceTimersByTime(100);
		v.panBy(-10, 0);
		r.moveView();
		expect(a.ctx.clears).toBe(painted + 2);
	});

	test("repainting the live layer alone leaves the board bitmap where it is moved to", () => {
		const a = layer();
		const b = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, b.canvas, v);
		v.panBy(-30, -20);
		r.moveView();
		const moved = a.canvas.style.transform;
		expect(moved).not.toBe("");
		r.setHighlight([]); // paints the live layer only, as the frame being put away does
		expect(a.canvas.style.transform).toBe(moved); // the board layer was not painted
		expect(b.canvas.style.transform).toBe(""); // the live one was, so it is in place
	});

	test("any other repaint takes the bitmap back to place too", () => {
		const a = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(a.canvas, layer().canvas, v);
		v.panBy(-30, -20);
		r.moveView();
		expect(a.canvas.style.transform).not.toBe("");
		r.redraw([]);
		expect(a.canvas.style.transform).toBe("");
	});
});

describe("CanvasRenderer separated background layer (R-032, R-074)", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", undefined);
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	test("plain background keeps bgCanvas collapsed to 0x0 and hidden", () => {
		const committed = layer();
		const bg = layer();
		const r = new CanvasRenderer(
			committed.canvas,
			layer().canvas,
			new Viewport(),
			null,
			undefined,
			bg.canvas,
		);
		r.resize();
		expect(bg.canvas.width).toBe(0);
		expect(bg.canvas.height).toBe(0);
		expect(bg.canvas.style.display).toBe("none");
		expect(bg.ctx.clears).toBe(0);
		expect(bg.ctx.strokes).toBe(0);
	});

	test("grid background sizes bgCanvas with 1-period padding and draws grid only on bgCanvas", () => {
		const committed = layer();
		const bg = layer();
		const r = new CanvasRenderer(
			committed.canvas,
			layer().canvas,
			new Viewport(),
			null,
			undefined,
			bg.canvas,
		);
		r.background = "grid";
		r.resize();
		expect(bg.canvas.width).toBe(1100);
		expect(bg.canvas.height).toBe(900);
		expect(bg.canvas.style.width).toBe("1100px");
		expect(bg.canvas.style.height).toBe("900px");
		expect(bg.canvas.style.display).not.toBe("none");
		expect(bg.canvas.style.left).toBeUndefined();
		expect(bg.ctx.clears).toBe(1);
		expect(bg.ctx.strokes).toBeGreaterThan(0);
		// Committed layer holds elements only, not the background grid.
		expect(committed.ctx.strokes).toBe(0);
	});

	test("during moveView, pan shifts bgCanvas via modular CSS translate with 0 repaints, while zoom repaints bgCanvas synchronously", () => {
		const committed = layer();
		const bg = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(
			committed.canvas,
			layer().canvas,
			v,
			null,
			undefined,
			bg.canvas,
		);
		r.background = "grid";
		r.resize();
		const committedClears = committed.ctx.clears;
		const bgClears = bg.ctx.clears;

		v.panBy(-40, -25);
		r.moveView();
		expect(committed.ctx.clears).toBe(committedClears);
		expect(committed.canvas.style.transform).not.toBe("");
		expect(bg.ctx.clears).toBe(bgClears);
		expect(bg.canvas.style.transform).toBe("translate(-40px, -25px)");
		expect(bg.canvas.style.transform).not.toContain("scale(");

		// Panning far across many periods keeps zero repaints on bgCanvas and stays inside [-periodPx, 0].
		v.panBy(-500, -300);
		r.moveView();
		expect(bg.ctx.clears).toBe(bgClears);
		expect(bg.canvas.style.transform).toMatch(
			/^translate\(-?\d+px, -?\d+px\)$/,
		);

		// Zooming changes scale, so bgCanvas repaints synchronously at the new scale without CSS scale().
		const committedBeforeZoom = committed.ctx.clears;
		v.setScaleAt(200, 150, 1.5);
		r.moveView();
		expect(committed.ctx.clears).toBe(committedBeforeZoom);
		expect(bg.ctx.clears).toBe(bgClears + 1);
		expect(bg.canvas.style.transform).not.toContain("scale(");
	});

	test("redraw skips repainting bgCanvas on pan-only changes (updating translate), and repaints on scale changes", () => {
		const committed = layer();
		const bg = layer();
		const v = new Viewport();
		const r = new CanvasRenderer(
			committed.canvas,
			layer().canvas,
			v,
			null,
			undefined,
			bg.canvas,
		);
		r.background = "grid";
		r.resize();
		const bgClears = bg.ctx.clears;

		r.redraw([]);
		expect(bg.ctx.clears).toBe(bgClears);

		v.x = 120;
		v.y = 80;
		r.redraw([]);
		expect(bg.ctx.clears).toBe(bgClears);
		expect(bg.canvas.style.transform).toBe("translate(-40px, 0px)");

		v.scale = 1.25;
		r.redraw([]);
		expect(bg.ctx.clears).toBe(bgClears + 1);
	});

	test("switching back to plain collapses bgCanvas and clears styles, and theme colour changes repaint it", () => {
		const bg = layer();
		const v = new Viewport();
		v.panBy(-20, -10);
		const r = new CanvasRenderer(
			layer().canvas,
			layer().canvas,
			v,
			null,
			undefined,
			bg.canvas,
		);
		r.background = "lines";
		r.refresh();
		expect(bg.canvas.width).toBe(1000);
		expect(bg.canvas.height).toBe(852);
		expect(bg.canvas.style.display).not.toBe("none");
		expect(bg.canvas.style.transform).toContain("translate(");
		const clears = bg.ctx.clears;

		r.gridColor = "#2c2e39";
		r.refresh();
		expect(bg.ctx.clears).toBe(clears + 1);

		r.background = "plain";
		r.refresh();
		expect(bg.canvas.width).toBe(0);
		expect(bg.canvas.height).toBe(0);
		expect(bg.canvas.style.display).toBe("none");
		expect(bg.canvas.style.transform).toBe("");
		expect(bg.canvas.style.width).toBe("");
		expect(bg.canvas.style.height).toBe("");
	});

	test("a small touch device caps bgCanvas pixel density at 2 and side at 4096 (R-032, R-077)", () => {
		vi.stubGlobal("innerWidth", 412);
		vi.stubGlobal("innerHeight", 915);
		vi.stubGlobal("devicePixelRatio", 3);
		vi.stubGlobal("matchMedia", () => ({ matches: true }));
		vi.stubGlobal("navigator", { deviceMemory: 4 });
		const bg = layer();
		const r = new CanvasRenderer(
			layer().canvas,
			layer().canvas,
			new Viewport(),
			null,
			undefined,
			bg.canvas,
		);
		r.background = "grid";
		r.resize();
		expect(bg.canvas.width).toBe(1024);
		expect(bg.canvas.height).toBe(2030);
	});
});
