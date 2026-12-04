import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CanvasRenderer } from "./canvas-renderer";
import { Viewport } from "./viewport";

/** A context that counts the full clears of its layer (each paint of the board layer starts with one). */
const layer = () => {
	const t = { clears: 0 };
	const ctx: unknown = new Proxy(t, {
		get: (o, k) =>
			k === "clears"
				? o.clears
				: k === "canvas"
					? {}
					: k === "clearRect"
						? () => o.clears++
						: () => ctx,
		set: () => true,
	});
	const canvas = {
		getContext: () => ctx,
		width: 100,
		height: 100,
		style: {} as Record<string, string>,
	};
	return {
		ctx: ctx as { clears: number },
		canvas: canvas as unknown as HTMLCanvasElement,
	};
};

describe("CanvasRenderer.afterPaint: a board shown, not only asked for (R-144)", () => {
	let frames: (() => void)[] = [];
	const frame = () => {
		const run = frames;
		frames = [];
		for (const f of run) f();
	};
	beforeEach(() => {
		frames = [];
		vi.stubGlobal("requestAnimationFrame", (f: () => void) => {
			frames.push(f);
			return frames.length;
		});
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
	});
	afterEach(() => vi.unstubAllGlobals());

	test("runs once the board layer has been painted, not when the repaint is asked for", () => {
		const a = layer();
		const r = new CanvasRenderer(a.canvas, layer().canvas, new Viewport());
		const done = vi.fn();
		r.redraw([]);
		r.afterPaint(done);
		expect(done).not.toHaveBeenCalled(); // asked for, not painted yet
		frame();
		expect(a.ctx.clears).toBeGreaterThan(0);
		expect(done).toHaveBeenCalledTimes(1);
		r.redraw([]);
		frame();
		expect(done).toHaveBeenCalledTimes(1); // once
	});

	test("a repaint of the live layer alone does not count", () => {
		const r = new CanvasRenderer(
			layer().canvas,
			layer().canvas,
			new Viewport(),
		);
		const done = vi.fn();
		r.afterPaint(done);
		r.setHover(null);
		r.setHighlight([]);
		frame();
		expect(done).not.toHaveBeenCalled();
	});
});
