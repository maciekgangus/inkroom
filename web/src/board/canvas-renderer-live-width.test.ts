import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board";
import { CanvasRenderer } from "./canvas-renderer";
import { Viewport } from "./viewport";

type Pt = [number, number];
type M = [number, number, number, number, number, number];

/**
 * A 2d context that follows what a fill leaves on the pixels of its edges. The edge pixels of a
 * filled polygon are only partly covered, so filling the same edge twice without clearing it in
 * between makes it darker (a bolder line than the same polygon filled once). `twice` counts the
 * pixels where that happens; the transform, an axis-aligned rectangular clip and `clearRect` are
 * followed as a canvas does. Every fill's polygon is kept too.
 */
const layer = () => {
	const W = 1000;
	const inked = new Set<number>();
	const out = { twice: 0, fills: [] as Pt[][] };
	const el = { width: 0, height: 0, style: {} as Record<string, string> };
	let m: M = [1, 0, 0, 1, 0, 0];
	let rect: number[] | null = null;
	let clip: number[] | null = null;
	const stack: { m: M; clip: number[] | null }[] = [];
	const dev = ([x, y]: Pt): Pt => [
		m[0] * x + m[2] * y + m[4],
		m[1] * x + m[3] * y + m[5],
	];
	const ctx = new Proxy(
		{},
		{
			get: (_t, k) => {
				if (k === "canvas") return el;
				if (k === "setTransform")
					return (...a: number[]) => {
						m = a as M;
					};
				if (k === "save") return () => stack.push({ m, clip });
				if (k === "restore")
					return () => {
						const s = stack.pop();
						if (s) ({ m, clip } = s);
					};
				if (k === "beginPath") return () => (rect = null);
				if (k === "rect")
					return (x: number, y: number, w: number, h: number) => {
						const [ax, ay] = dev([x, y]);
						const [bx, by] = dev([x + w, y + h]);
						rect = [ax, ay, bx, by];
					};
				if (k === "clip") return () => (clip = rect);
				if (k === "clearRect")
					return (x: number, y: number, w: number, h: number) => {
						const [ax, ay] = dev([x, y]);
						const [bx, by] = dev([x + w, y + h]);
						for (const p of [...inked]) {
							const px = p % W;
							const py = Math.floor(p / W);
							if (px >= ax && px + 1 <= bx && py >= ay && py + 1 <= by)
								inked.delete(p);
						}
					};
				if (k === "fill")
					return (path?: { subs?: Pt[][] }) => {
						if (!path?.subs) return;
						out.fills.push(path.subs.flat());
						const edge = new Set<number>();
						for (const sub of path.subs)
							for (let i = 0; i < sub.length; i++) {
								const a = dev(sub[i]);
								const b = dev(sub[(i + 1) % sub.length]);
								const steps =
									Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 4) + 1;
								for (let s = 0; s <= steps; s++) {
									const x = a[0] + ((b[0] - a[0]) * s) / steps;
									const y = a[1] + ((b[1] - a[1]) * s) / steps;
									const px = Math.floor(x);
									const py = Math.floor(y);
									if (
										clip &&
										(px < clip[0] ||
											px >= clip[2] ||
											py < clip[1] ||
											py >= clip[3])
									)
										continue;
									if (px >= 0 && px < W && py >= 0) edge.add(py * W + px);
								}
							}
						for (const p of edge) {
							if (inked.has(p)) out.twice++;
							inked.add(p);
						}
					};
				return () => {};
			},
			set: () => true,
		},
	) as unknown as CanvasRenderingContext2D;
	const canvas = Object.assign(el, {
		getContext: () => ctx,
	}) as unknown as HTMLCanvasElement;
	return { out, canvas, clearAll: () => inked.clear() };
};

/** How far apart the outline's edges are across x = `at`. */
const widthAt = (poly: Pt[], at: number): number => {
	const ys: number[] = [];
	for (let i = 0; i < poly.length; i++) {
		const [x1, y1] = poly[i];
		const [x2, y2] = poly[(i + 1) % poly.length];
		if ((x1 - at) * (x2 - at) <= 0 && x1 !== x2)
			ys.push(y1 + ((at - x1) / (x2 - x1)) * (y2 - y1));
	}
	return ys.length < 2 ? 0 : Math.max(...ys) - Math.min(...ys);
};

describe("the live stroke looks as it will once drawn (R-089)", () => {
	beforeEach(() => {
		vi.stubGlobal("requestAnimationFrame", undefined); // every ask paints at once
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
		vi.stubGlobal(
			"Path2D",
			class {
				subs: Pt[][] = [];
				moveTo(x: number, y: number) {
					this.subs.push([[x, y]]);
				}
				lineTo(x: number, y: number) {
					this.subs[this.subs.length - 1].push([x, y]);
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

	const cases: {
		dash?: Stroke["dash"];
		size: number;
		input: "mouse" | "pen";
		zoom: number;
	}[] = [];
	for (const dash of ["natural", undefined] as const)
		for (const size of [1, 2, 8])
			for (const input of ["mouse", "pen"] as const)
				for (const zoom of [1, 2.5])
					cases.push({ ...(dash ? { dash } : {}), size, input, zoom });

	/** Draws a long wave a few moves per frame, as a hand gives them, then lets it go. */
	const draw = (c: (typeof cases)[number]) => {
		const committed = layer();
		const live = layer();
		const view = new Viewport();
		view.scale = c.zoom;
		const r = new CanvasRenderer(committed.canvas, live.canvas, view);
		r.resize();
		const p = (i: number) =>
			c.input === "mouse" ? 0.5 : 0.35 + 0.3 * Math.sin(i / 20);
		const stroke: Stroke = {
			id: "s",
			authorId: "a",
			color: "#111111",
			size: c.size,
			z: 1,
			...(c.dash ? { dash: c.dash } : {}),
			points: [[40, 100, p(0)]],
		};
		live.clearAll();
		r.drawLive(stroke);
		for (let i = 1; i <= 120; i++) {
			stroke.points.push([40 + i * 2.5, 100 + Math.sin(i / 10) * 20, p(i)]);
			if (i % 3 === 0) r.drawLive(stroke);
		}
		r.drawLive(stroke);
		const shown = live.out.fills;
		r.drawLive(null);
		r.redraw([stroke]);
		return { live: live.out, shown, done: committed.out.fills.at(-1) ?? [] };
	};

	test.each(cases)(
		"$dash pen $size ($input, zoom $zoom): no edge of the growing stroke is inked twice",
		(c) => {
			const { live } = draw(c);
			expect(live.twice).toBe(0);
		},
	);

	test.each(cases)(
		"$dash pen $size ($input, zoom $zoom): the live outline is as wide as the committed one",
		(c) => {
			const { shown, done } = draw(c);
			for (const at of [100, 150, 200, 250]) {
				const want = widthAt(done, at);
				expect(want).toBeGreaterThan(0);
				const got = Math.max(...shown.map((poly) => widthAt(poly, at)));
				expect(Math.abs(got - want)).toBeLessThan(0.1 + want * 0.02);
			}
		},
	);
});
