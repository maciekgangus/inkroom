import { describe, expect, it, vi } from "vitest";
import type { Stroke } from "./board";
import { boardPdf } from "./pdf-export";
import { a4Pages } from "./pdf-pages";
import { worldBounds } from "./transform";

const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const same = async (b: Uint8Array) => b;

const base = { authorId: "a", color: "#1f2937", size: 3, z: 0 };
const box = (x: number, y: number, w = 120, h = 80) => [
	[x, y, 0.5],
	[x + w, y + h, 0.5],
];

/** One element of every family the renderer draws differently. */
const elements = [
	{
		...base,
		id: "pen",
		kind: "stroke",
		points: Array.from({ length: 30 }, (_, i) => [
			i * 8,
			40 + Math.sin(i / 3) * 20,
			0.5,
		]),
	},
	{ ...base, id: "line", kind: "line", dash: "dashed", points: box(0, 120) },
	{ ...base, id: "rect", kind: "rect", fill: "#fde68a", points: box(200, 120) },
	{
		...base,
		id: "circle",
		kind: "circle",
		opacity: 0.5,
		points: box(360, 120),
	},
	{ ...base, id: "star", kind: "star", rot: 0.4, points: box(0, 260) },
	{ ...base, id: "round", kind: "roundrect", points: box(200, 260) },
	{ ...base, id: "cube", kind: "cube", points: box(360, 260) },
	{ ...base, id: "sphere", kind: "sphere", points: box(520, 260) },
	{
		...base,
		id: "text",
		kind: "text",
		text: "**Zadanie 1.** Oblicz $\\frac{1}{2} + x^2$\n- punkt",
		points: box(0, 400, 300, 60),
	},
	{
		...base,
		id: "plane",
		kind: "plane",
		numbered: true,
		fns: [{ id: "f", k: "quad", c: [1, 0, -2], color: "#dc2626", w: 2 }],
		points: box(0, 500, 400, 400),
	},
	{
		...base,
		id: "space",
		kind: "space",
		numbered: true,
		cam: { yaw: 30, pitch: 20, zoom: 1, pan: [0, 0], persp: true },
		faces: true,
		solids: [{ id: "s1", k: "sphere", d: [3], color: "#1f9d6b" }],
		points: box(450, 500, 400, 400),
	},
	{
		...base,
		id: "photo",
		kind: "image",
		src: "abc",
		points: box(0, 950, 200, 150),
	},
] as Stroke[];

/** A tiny baseline JPEG header: enough for the writer to take it as it is. */
const jpeg = new Uint8Array([
	0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 2, 0, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0,
	0xff, 0xd9,
]);

function options(layout: "a4" | "single" = "a4") {
	const loadPhoto = vi.fn(async () => ({
		width: 2,
		height: 2,
		colorSpace: "DeviceRGB" as const,
		filter: "DCTDecode" as const,
		data: jpeg,
	}));
	const textImage = vi.fn(() => ({
		rgba: new Uint8ClampedArray(4),
		width: 1,
		height: 1,
		x: 0,
		y: 0,
		w: 10,
		h: 10,
	}));
	return {
		loadPhoto,
		textImage,
		opts: {
			layout,
			imageUrl: (src: string) => `/img/${src}`,
			loadPhoto,
			env: {
				text: textImage,
				measure: (t: string) => ({ width: t.length * 7 }) as TextMetrics,
				snapshot: () => null,
			},
			compress: same,
		},
	};
}

describe("boardPdf", () => {
	it("paints every kind of element into vector A4 pages", async () => {
		const { opts, loadPhoto, textImage } = options();
		const pdf = await boardPdf(elements, "grid", opts);
		expect(pdf).not.toBeNull();
		const out = text(pdf as Uint8Array);
		const pages = a4Pages(elements.map(worldBounds));
		expect(out).toContain(`/Count ${pages.length}`);
		expect(out).toContain("/MediaBox [0 0 595.28 841.89]");
		expect(out).toMatch(/ c /); // curves: the pen stroke, the circle
		expect(out).toMatch(/ f\b/); // fills
		expect(out).toMatch(/ S\b/); // strokes
		expect(out).toContain("/Sh0"); // the shaded sphere of the 3D sheet
		expect(textImage).toHaveBeenCalled();
		expect(loadPhoto).toHaveBeenCalledWith("/img/abc");
		expect(out).toContain("/DCTDecode");
	});

	it("puts everything on one page its own size when asked", async () => {
		const { opts } = options("single");
		const out = text((await boardPdf(elements, "plain", opts)) as Uint8Array);
		expect(out).toContain("/Count 1");
	});

	it("gives the browser's Path2D back, also when painting fails", async () => {
		const before = globalThis.Path2D;
		const { opts } = options();
		await boardPdf(elements, "dots", opts);
		expect(globalThis.Path2D).toBe(before);
		const failing = {
			...opts,
			env: {
				...opts.env,
				measure: () => {
					throw new Error("no fonts");
				},
			},
		};
		await expect(boardPdf(elements, "plain", failing)).rejects.toThrow();
		expect(globalThis.Path2D).toBe(before);
	});

	it("does not touch the board's own elements, so the screen's caches stay as they are", async () => {
		const { opts } = options();
		const copy = structuredClone(elements);
		await boardPdf(elements, "plain", opts);
		expect(elements).toEqual(copy);
	});

	it("has nothing to make from an empty board", async () => {
		const { opts } = options();
		expect(await boardPdf([], "grid", opts)).toBeNull();
	});
});
