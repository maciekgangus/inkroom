/**
 * The board as a vector PDF (R-014, ADR 0048): the screen's renderer paints each page into a
 * recording context, so the PDF looks like the board and its lines stay sharp.
 */
import { type Background, drawBackground } from "./background";
import type { Stroke } from "./board";
import { paintElements } from "./canvas-renderer";
import type { ImageCache } from "./image-cache";
import {
	type CanvasEnv,
	type Matrix,
	PdfCanvas,
	PdfPath,
	PdfRegistry,
	type TextQuery,
} from "./pdf-canvas";
import { a4Pages, type PdfPage, singlePage } from "./pdf-pages";
import {
	deflate,
	jpegImage,
	type PdfImage,
	pixelsImage,
	writePdf,
} from "./pdf-writer";
import { worldBounds } from "./transform";
import { Viewport } from "./viewport";

/** Points per device pixel of a page: the backdrop snaps its lines to a third of a point. */
const U = 1 / 3;
/** The longest side of a photo that is not a JPEG, decoded for the PDF. */
const PHOTO_SIDE = 4096;
/** The longest side of a picture of text. */
const TEXT_SIDE = 4096;

export interface PdfOptions {
	layout: "a4" | "single";
	/** Where a photo of the board is downloaded from. */
	imageUrl: (src: string) => string;
	loadPhoto?: (url: string) => Promise<PdfImage | null>;
	env?: Partial<Omit<CanvasEnv, "image">>;
	compress?: (bytes: Uint8Array) => Promise<Uint8Array>;
}

/** Stands in for a photo while the renderer paints; the PDF downloads it afterwards. */
class Photo {
	constructor(readonly url: string) {}
}

let scratch: CanvasRenderingContext2D | null | undefined;
const scratchCtx = () => {
	scratch ??= document.createElement("canvas").getContext("2d");
	return scratch;
};

function canvasOf(w: number, h: number) {
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	return c;
}

/** Text drawn on a small canvas big enough for the text, at the asked resolution. */
function rasterText(q: TextQuery): ReturnType<CanvasEnv["text"]> {
	const m = scratchCtx();
	if (!m) return null;
	m.font = q.font;
	m.textAlign = q.align;
	m.textBaseline = q.baseline;
	const t = m.measureText(q.text);
	const pad = (q.stroke ? q.lineWidth : 0) + 1;
	const left = t.actualBoundingBoxLeft + pad;
	const up = t.actualBoundingBoxAscent + pad;
	const w = left + t.actualBoundingBoxRight + pad;
	const h = up + t.actualBoundingBoxDescent + pad;
	if (!(w > 0 && h > 0)) return null;
	const k = Math.min(q.pxPerUnit, TEXT_SIDE / Math.max(w, h));
	const c = canvasOf(Math.ceil(w * k), Math.ceil(h * k));
	const ctx = c.getContext("2d");
	if (!ctx) return null;
	ctx.scale(k, k);
	ctx.translate(left, up);
	ctx.font = q.font;
	ctx.textAlign = q.align;
	ctx.textBaseline = q.baseline;
	if (q.stroke) {
		ctx.strokeStyle = q.color;
		ctx.lineWidth = q.lineWidth;
		ctx.lineJoin = q.lineJoin;
		ctx.strokeText(q.text, 0, 0);
	} else {
		ctx.fillStyle = q.color;
		ctx.fillText(q.text, 0, 0);
	}
	return {
		rgba: ctx.getImageData(0, 0, c.width, c.height).data,
		width: c.width,
		height: c.height,
		x: q.x - left,
		y: q.y - up,
		w: c.width / k,
		h: c.height / k,
	};
}

function pixelsOf(img: CanvasImageSource, side: number) {
	const s = img as { width: number; height: number };
	const k = Math.min(1, side / Math.max(s.width, s.height));
	const w = Math.max(1, Math.round(s.width * k));
	const h = Math.max(1, Math.round(s.height * k));
	const ctx = canvasOf(w, h).getContext("2d");
	if (!ctx) return null;
	ctx.drawImage(img, 0, 0, w, h);
	return { rgba: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

const browserEnv: Omit<CanvasEnv, "image"> = {
	text: rasterText,
	measure(text, font, align, baseline) {
		const m = scratchCtx();
		if (!m) return { width: text.length * 8 } as TextMetrics;
		m.font = font;
		m.textAlign = align;
		m.textBaseline = baseline;
		return m.measureText(text);
	},
	snapshot: (img) => pixelsOf(img, PHOTO_SIDE),
};

/** A photo of the board: a JPEG as it is, anything else decoded into pixels. */
async function fetchPhoto(url: string): Promise<PdfImage | null> {
	const res = await fetch(url);
	if (!res.ok) return null;
	const blob = await res.blob();
	const jpeg = jpegImage(new Uint8Array(await blob.arrayBuffer()));
	if (jpeg) return jpeg;
	const bitmap = await createImageBitmap(blob);
	try {
		const px = pixelsOf(bitmap, PHOTO_SIDE);
		return px ? pixelsImage(px.rgba, px.width, px.height) : null;
	} finally {
		bitmap.close();
	}
}

/** The operators of one page: its backdrop and the elements over its region. */
function paintPage(
	page: PdfPage,
	copies: Stroke[],
	background: Background,
	photos: { get: (src: string) => Photo },
	res: PdfRegistry,
	env: CanvasEnv,
): string {
	const { region, scale, margin } = page;
	// Device pixels from the content's top left corner, y down, onto the page's points, y up.
	const toPage: Matrix = [U, 0, 0, -U, margin, page.height - margin];
	const w = (region.maxX - region.minX) * scale;
	const h = (region.maxY - region.minY) * scale;
	const ctx = new PdfCanvas(toPage, w / U, h / U, res, env);
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, 0, w / U, h / U);
	ctx.clip();
	ctx.beginPath();
	const vp = new Viewport();
	vp.x = region.minX;
	vp.y = region.minY;
	vp.scale = scale;
	const canvas = ctx as unknown as CanvasRenderingContext2D;
	ctx.withoutPictures(() =>
		drawBackground(canvas, background, vp, w, h, 1 / U, "#dcdee8"),
	);
	const s = scale / U;
	ctx.setTransform(s, 0, 0, s, -region.minX * s, -region.minY * s);
	paintElements(canvas, copies, region, photos as unknown as ImageCache);
	ctx.restore();
	return ctx.content();
}

/**
 * The board as a PDF file, or null when it is empty. A4 sheets for printing and keeping, or the
 * whole content on one page of its own size.
 */
export async function boardPdf(
	strokes: Stroke[],
	background: Background,
	opts: PdfOptions,
): Promise<Uint8Array | null> {
	const boxes = strokes.map(worldBounds);
	const pages = opts.layout === "a4" ? a4Pages(boxes) : singlePage(boxes);
	if (pages.length === 0) return null;
	const load = opts.loadPhoto ?? fetchPhoto;
	const env: CanvasEnv = {
		...browserEnv,
		...opts.env,
		image: (img) => (img instanceof Photo ? () => load(img.url) : null),
	};
	const known = new Map<string, Photo>();
	const photos = {
		get(src: string): Photo {
			let p = known.get(src);
			if (!p) {
				p = new Photo(opts.imageUrl(src));
				known.set(src, p);
			}
			return p;
		},
	};
	// Copies, so the renderer's caches (kept per element) build their paths again as PdfPaths.
	const copies = strokes.map((s) => ({ ...s }));
	const res = new PdfRegistry();
	const g = globalThis as { Path2D?: unknown };
	const own = Object.hasOwn(g, "Path2D");
	const browserPath = g.Path2D;
	g.Path2D = PdfPath;
	let contents: string[];
	try {
		contents = pages.map((p) =>
			paintPage(p, copies, background, photos, res, env),
		);
	} finally {
		if (own) g.Path2D = browserPath;
		else delete g.Path2D;
	}
	return writePdf(
		pages.map((p, i) => ({
			width: p.width,
			height: p.height,
			content: contents[i],
		})),
		res.resources,
		opts.compress ?? deflate,
	);
}
