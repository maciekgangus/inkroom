/**
 * A recording 2D context (ADR 0048): the board's renderer paints into it as into a canvas, and it
 * writes PDF drawing operators instead of pixels, so paths stay vectors. Only the part of the
 * canvas API the renderer uses is here; anything else is undefined and fails loudly in a test.
 */
import { type PdfImage, type PdfResources, pixelsImage } from "./pdf-writer";

/** An affine transform `[a, b, c, d, e, f]`, as a canvas has it. */
export type Matrix = [number, number, number, number, number, number];

const mul = (p: Matrix, q: Matrix): Matrix => [
	p[0] * q[0] + p[2] * q[1],
	p[1] * q[0] + p[3] * q[1],
	p[0] * q[2] + p[2] * q[3],
	p[1] * q[2] + p[3] * q[3],
	p[0] * q[4] + p[2] * q[5] + p[4],
	p[1] * q[4] + p[3] * q[5] + p[5],
];

/** How much a transform scales lengths (the root of its area scale). */
const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

/** A number for a PDF: two decimals are a hundredth of a point, finer than any printer. */
function num(n: number): string {
	const r = Math.round(n * 100) / 100;
	return r === 0 ? "0" : String(r);
}

const TAU = Math.PI * 2;

/** Picture pixels per point for text: about 300 dpi. */
const TEXT_PX_PER_PT = 300 / 72;

/** A colour as `[r, g, b, a]`, each 0 to 1. */
export type Rgba = [number, number, number, number];

const NAMED: Record<string, Rgba> = {
	black: [0, 0, 0, 1],
	white: [1, 1, 1, 1],
	transparent: [0, 0, 0, 0],
	red: [1, 0, 0, 1],
	green: [0, 128 / 255, 0, 1],
	blue: [0, 0, 1, 1],
};

function hsl(h: number, s: number, l: number): [number, number, number] {
	const k = (n: number) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) =>
		l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
	return [f(0), f(8), f(4)];
}

/** Reads a CSS colour of the kinds the renderer writes; black when it cannot. */
export function parseColor(css: string): Rgba {
	const s = css.trim().toLowerCase();
	if (NAMED[s]) return NAMED[s];
	if (s.startsWith("#")) {
		let h = s.slice(1);
		if (h.length <= 4) h = [...h].map((c) => c + c).join("");
		const v = (i: number) => Number.parseInt(h.slice(i, i + 2), 16) / 255;
		return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1];
	}
	const m = s.match(/^(rgba?|hsla?)\(([^)]*)\)$/);
	if (!m) return [0, 0, 0, 1];
	const parts = m[2].split(/[\s,/]+/).filter(Boolean);
	const part = (i: number, full: number) => {
		const p = parts[i] ?? "";
		return p.endsWith("%")
			? Number.parseFloat(p) / 100
			: Number.parseFloat(p) / full;
	};
	const alpha = parts.length > 3 ? part(3, 1) : 1;
	if (m[1].startsWith("rgb"))
		return [part(0, 255), part(1, 255), part(2, 255), alpha];
	const [r, g, b] = hsl(Number.parseFloat(parts[0]), part(1, 1), part(2, 1));
	return [r, g, b, alpha];
}

/**
 * The points of a path, in whatever space `pt` maps them to: page points for the context's own
 * path (a canvas transforms a point when it is added), as given for a Path2D (transformed when
 * it is drawn).
 */
class PathBuilder {
	cmds: string[] = [];
	nums: number[] = [];
	private cx = 0;
	private cy = 0;
	private sx = 0;
	private sy = 0;
	private open = false;

	constructor(private pt: (x: number, y: number) => [number, number]) {}

	moveTo(x: number, y: number): void {
		const [px, py] = this.pt(x, y);
		this.cmds.push("m");
		this.nums.push(px, py);
		this.cx = this.sx = px;
		this.cy = this.sy = py;
		this.open = true;
	}

	lineTo(x: number, y: number): void {
		if (!this.open) {
			this.moveTo(x, y);
			return;
		}
		const [px, py] = this.pt(x, y);
		this.cmds.push("l");
		this.nums.push(px, py);
		this.cx = px;
		this.cy = py;
	}

	bezierCurveTo(
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		x: number,
		y: number,
	): void {
		if (!this.open) this.moveTo(x1, y1);
		const a = this.pt(x1, y1);
		const b = this.pt(x2, y2);
		const c = this.pt(x, y);
		this.cmds.push("c");
		this.nums.push(a[0], a[1], b[0], b[1], c[0], c[1]);
		this.cx = c[0];
		this.cy = c[1];
	}

	quadraticCurveTo(qx: number, qy: number, x: number, y: number): void {
		if (!this.open) this.moveTo(qx, qy);
		const [px, py] = this.pt(qx, qy);
		const [ex, ey] = this.pt(x, y);
		const k = 2 / 3;
		this.cmds.push("c");
		this.nums.push(
			this.cx + k * (px - this.cx),
			this.cy + k * (py - this.cy),
			ex + k * (px - ex),
			ey + k * (py - ey),
			ex,
			ey,
		);
		this.cx = ex;
		this.cy = ey;
	}

	closePath(): void {
		if (!this.open) return;
		this.cmds.push("h");
		this.cx = this.sx;
		this.cy = this.sy;
	}

	rect(x: number, y: number, w: number, h: number): void {
		this.moveTo(x, y);
		this.lineTo(x + w, y);
		this.lineTo(x + w, y + h);
		this.lineTo(x, y + h);
		this.closePath();
	}

	roundRect(
		x: number,
		y: number,
		w: number,
		h: number,
		radii: number | DOMPointInit | (number | DOMPointInit)[] = 0,
	): void {
		const first = Array.isArray(radii) ? radii[0] : radii;
		const r0 = typeof first === "number" ? first : (first?.x ?? 0);
		const r = Math.max(0, Math.min(r0, Math.abs(w) / 2, Math.abs(h) / 2));
		const q = Math.PI / 2;
		this.moveTo(x + r, y);
		this.lineTo(x + w - r, y);
		this.ellipse(x + w - r, y + r, r, r, 0, -q, 0);
		this.lineTo(x + w, y + h - r);
		this.ellipse(x + w - r, y + h - r, r, r, 0, 0, q);
		this.lineTo(x + r, y + h);
		this.ellipse(x + r, y + h - r, r, r, 0, q, 2 * q);
		this.lineTo(x, y + r);
		this.ellipse(x + r, y + r, r, r, 0, 2 * q, 3 * q);
		this.closePath();
	}

	arc(
		x: number,
		y: number,
		r: number,
		a0: number,
		a1: number,
		ccw = false,
	): void {
		this.ellipse(x, y, r, r, 0, a0, a1, ccw);
	}

	/** An elliptic arc as cubic curves of at most a quarter turn each, joined by a line from the current point. */
	ellipse(
		x: number,
		y: number,
		rx: number,
		ry: number,
		rot: number,
		a0: number,
		a1: number,
		ccw = false,
	): void {
		let sweep = a1 - a0;
		if (!ccw) sweep = sweep >= TAU ? TAU : ((sweep % TAU) + TAU) % TAU;
		else sweep = -sweep >= TAU ? -TAU : ((sweep % TAU) - TAU) % TAU;
		const cr = Math.cos(rot);
		const sr = Math.sin(rot);
		const at = (ux: number, uy: number): [number, number] => [
			x + rx * ux * cr - ry * uy * sr,
			y + rx * ux * sr + ry * uy * cr,
		];
		const start = at(Math.cos(a0), Math.sin(a0));
		if (this.open) this.lineTo(start[0], start[1]);
		else this.moveTo(start[0], start[1]);
		const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
		const step = sweep / n;
		const k = (4 / 3) * Math.tan(step / 4);
		for (let i = 0; i < n && sweep !== 0; i++) {
			const t0 = a0 + i * step;
			const t1 = t0 + step;
			const [c0, s0, c1, s1] = [
				Math.cos(t0),
				Math.sin(t0),
				Math.cos(t1),
				Math.sin(t1),
			];
			const p1 = at(c0 - k * s0, s0 + k * c0);
			const p2 = at(c1 + k * s1, s1 - k * c1);
			const p3 = at(c1, s1);
			this.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
		}
	}

	/** The PDF operators of the path, each point through `m` when one is given. */
	emit(m: Matrix | null): string {
		const out: string[] = [];
		let i = 0;
		const p = () => {
			const x = this.nums[i++];
			const y = this.nums[i++];
			return m
				? `${num(m[0] * x + m[2] * y + m[4])} ${num(m[1] * x + m[3] * y + m[5])}`
				: `${num(x)} ${num(y)}`;
		};
		for (const c of this.cmds) {
			if (c === "h") out.push("h");
			else if (c === "c") out.push(`${p()} ${p()} ${p()} c`);
			else out.push(`${p()} ${c}`);
		}
		return out.join(" ");
	}
}

/** A Path2D that records its points (it stands in for the browser's while a PDF is made). */
export class PdfPath extends PathBuilder {
	constructor() {
		super((x, y) => [x, y]);
	}
}

/** A canvas gradient that becomes a PDF shading. */
export class PdfGradient {
	stops: { at: number; color: Rgba }[] = [];
	constructor(
		readonly kind: "linear" | "radial",
		readonly coords: number[],
	) {}
	addColorStop(at: number, color: string): void {
		this.stops.push({ at, color: parseColor(color) });
	}
}

/** Text drawn as a picture: its pixels and the rectangle it covers, in the context's units. */
export interface TextImage {
	rgba: Uint8ClampedArray;
	width: number;
	height: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface TextQuery {
	text: string;
	x: number;
	y: number;
	font: string;
	align: CanvasTextAlign;
	baseline: CanvasTextBaseline;
	color: string;
	stroke: boolean;
	lineWidth: number;
	lineJoin: CanvasLineJoin;
	/** Picture pixels per unit of the context. */
	pxPerUnit: number;
}

/** What the context needs from the browser; tests supply their own. */
export interface CanvasEnv {
	text: (q: TextQuery) => TextImage | null;
	measure: (
		text: string,
		font: string,
		align: CanvasTextAlign,
		baseline: CanvasTextBaseline,
	) => TextMetrics;
	/** The pixels of a picture drawn on the board that is not a photo (a canvas, say). */
	snapshot: (
		img: CanvasImageSource,
	) => { rgba: Uint8ClampedArray; width: number; height: number } | null;
	/** How to make a photo of the board for the PDF, or null when `img` is not one. */
	image: (img: CanvasImageSource) => (() => Promise<PdfImage | null>) | null;
}

/** The resources the pages of one PDF share, each made once. */
export class PdfRegistry {
	resources: PdfResources = {
		images: new Map(),
		states: new Map(),
		shadings: new Map(),
	};
	private byObject = new Map<object, string>();
	private byKey = new Map<string, string>();

	/** The name of a picture, made at the first use of `key`. */
	image(
		key: object | string,
		make: () => () => Promise<PdfImage | null>,
	): string {
		const known =
			typeof key === "string" ? this.byKey.get(key) : this.byObject.get(key);
		if (known) return known;
		const name = `Im${this.resources.images.size}`;
		this.resources.images.set(name, make());
		if (typeof key === "string") this.byKey.set(key, name);
		else this.byObject.set(key, name);
		return name;
	}

	/** The name of the transparency state with opacity `a`. */
	alpha(a: number): string {
		const v = num(a);
		const key = `alpha ${v}`;
		let name = this.byKey.get(key);
		if (!name) {
			name = `G${this.resources.states.size}`;
			this.resources.states.set(name, `/ca ${v} /CA ${v}`);
			this.byKey.set(key, name);
		}
		return name;
	}

	shading(body: string): string {
		const name = `Sh${this.resources.shadings.size}`;
		this.resources.shadings.set(name, body);
		return name;
	}
}

type Paint = { css: string; rgba: Rgba } | PdfGradient;

interface State {
	m: Matrix;
	fill: Paint;
	stroke: Paint;
	lineWidth: number;
	lineCap: CanvasLineCap;
	lineJoin: CanvasLineJoin;
	miterLimit: number;
	dash: number[];
	dashOffset: number;
	alpha: number;
	font: string;
	textAlign: CanvasTextAlign;
	textBaseline: CanvasTextBaseline;
}

/** What the PDF's own graphics state holds, so an operator is written only when it changes. */
interface Written {
	fill?: string;
	stroke?: string;
	alpha?: number;
	width?: string;
	cap?: number;
	join?: number;
	miter?: string;
	dash?: string;
}

const BLACK: Paint = { css: "#000000", rgba: [0, 0, 0, 1] };
const CAPS: Record<CanvasLineCap, number> = { butt: 0, round: 1, square: 2 };
const JOINS: Record<CanvasLineJoin, number> = { miter: 0, round: 1, bevel: 2 };

/** The colour of a gradient stop list where a single colour is needed (text, a line). */
const solid = (p: Paint): { css: string; rgba: Rgba } =>
	p instanceof PdfGradient
		? (() => {
				const c = p.stops[0]?.color ?? [0, 0, 0, 1];
				const css = `rgba(${c[0] * 255}, ${c[1] * 255}, ${c[2] * 255}, ${c[3]})`;
				return { css, rgba: c };
			})()
		: p;

const colorOps = (c: Rgba) => `${num(c[0])} ${num(c[1])} ${num(c[2])}`;

/**
 * Paints into PDF operators. `page` maps the canvas' device pixels to page points (y up, as in a
 * PDF); `width` and `height` are the device size the renderer sees as `ctx.canvas`.
 */
export class PdfCanvas {
	readonly canvas: { width: number; height: number };
	private s: State;
	private stack: State[] = [];
	private written: Written = {};
	private writtenStack: Written[] = [];
	private out: string[] = [];
	private path: PathBuilder;
	globalCompositeOperation: GlobalCompositeOperation = "source-over";
	shadowColor = "transparent";
	shadowBlur = 0;
	shadowOffsetX = 0;
	shadowOffsetY = 0;
	imageSmoothingEnabled = true;
	imageSmoothingQuality: ImageSmoothingQuality = "low";
	direction: CanvasDirection = "inherit";

	constructor(
		private page: Matrix,
		width: number,
		height: number,
		private res: PdfRegistry,
		private env: CanvasEnv,
	) {
		this.canvas = { width, height };
		this.s = {
			m: [1, 0, 0, 1, 0, 0],
			fill: BLACK,
			stroke: BLACK,
			lineWidth: 1,
			lineCap: "butt",
			lineJoin: "miter",
			miterLimit: 10,
			dash: [],
			dashOffset: 0,
			alpha: 1,
			font: "10px sans-serif",
			textAlign: "start",
			textBaseline: "alphabetic",
		};
		this.path = this.newPath();
	}

	/** The operators written so far, with any state left saved closed. */
	content(): string {
		return [...this.out, ...this.stack.map(() => "Q")].join(" ");
	}

	/**
	 * Runs `draw` with no `drawImage`, so the dotted backdrop is drawn dot by dot (vectors) and not
	 * stamped from a picture of one row.
	 */
	withoutPictures(draw: () => void): void {
		const self = this as unknown as { drawImage?: unknown };
		self.drawImage = undefined;
		try {
			draw();
		} finally {
			delete self.drawImage;
		}
	}

	private full(): Matrix {
		return mul(this.page, this.s.m);
	}

	private newPath(): PathBuilder {
		return new PathBuilder((x, y) => {
			const m = this.full();
			return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
		});
	}

	// ---- state

	get fillStyle(): string | PdfGradient {
		return this.s.fill instanceof PdfGradient ? this.s.fill : this.s.fill.css;
	}
	set fillStyle(v: string | PdfGradient) {
		this.s.fill =
			v instanceof PdfGradient ? v : { css: v, rgba: parseColor(v) };
	}
	get strokeStyle(): string | PdfGradient {
		return this.s.stroke instanceof PdfGradient
			? this.s.stroke
			: this.s.stroke.css;
	}
	set strokeStyle(v: string | PdfGradient) {
		this.s.stroke =
			v instanceof PdfGradient ? v : { css: v, rgba: parseColor(v) };
	}
	get lineWidth(): number {
		return this.s.lineWidth;
	}
	set lineWidth(v: number) {
		if (Number.isFinite(v) && v > 0) this.s.lineWidth = v;
	}
	get lineCap(): CanvasLineCap {
		return this.s.lineCap;
	}
	set lineCap(v: CanvasLineCap) {
		if (v in CAPS) this.s.lineCap = v;
	}
	get lineJoin(): CanvasLineJoin {
		return this.s.lineJoin;
	}
	set lineJoin(v: CanvasLineJoin) {
		if (v in JOINS) this.s.lineJoin = v;
	}
	get miterLimit(): number {
		return this.s.miterLimit;
	}
	set miterLimit(v: number) {
		if (Number.isFinite(v) && v > 0) this.s.miterLimit = v;
	}
	get globalAlpha(): number {
		return this.s.alpha;
	}
	set globalAlpha(v: number) {
		if (Number.isFinite(v) && v >= 0 && v <= 1) this.s.alpha = v;
	}
	get lineDashOffset(): number {
		return this.s.dashOffset;
	}
	set lineDashOffset(v: number) {
		if (Number.isFinite(v)) this.s.dashOffset = v;
	}
	get font(): string {
		return this.s.font;
	}
	set font(v: string) {
		this.s.font = v;
	}
	get textAlign(): CanvasTextAlign {
		return this.s.textAlign;
	}
	set textAlign(v: CanvasTextAlign) {
		this.s.textAlign = v;
	}
	get textBaseline(): CanvasTextBaseline {
		return this.s.textBaseline;
	}
	set textBaseline(v: CanvasTextBaseline) {
		this.s.textBaseline = v;
	}

	setLineDash(segments: number[]): void {
		if (segments.some((v) => !Number.isFinite(v) || v < 0)) return;
		this.s.dash =
			segments.length % 2 ? [...segments, ...segments] : [...segments];
	}
	getLineDash(): number[] {
		return [...this.s.dash];
	}

	save(): void {
		this.stack.push({ ...this.s, dash: [...this.s.dash] });
		this.writtenStack.push({ ...this.written });
		this.out.push("q");
	}

	restore(): void {
		const s = this.stack.pop();
		if (!s) return;
		this.s = s;
		this.written = this.writtenStack.pop() ?? {};
		this.out.push("Q");
	}

	// ---- transform

	setTransform(
		a?: number | DOMMatrix2DInit,
		b?: number,
		c?: number,
		d?: number,
		e?: number,
		f?: number,
	): void {
		if (typeof a === "number")
			this.s.m = [a, b ?? 0, c ?? 0, d ?? 1, e ?? 0, f ?? 0];
		else
			this.s.m = [
				a?.a ?? 1,
				a?.b ?? 0,
				a?.c ?? 0,
				a?.d ?? 1,
				a?.e ?? 0,
				a?.f ?? 0,
			];
	}
	resetTransform(): void {
		this.s.m = [1, 0, 0, 1, 0, 0];
	}
	getTransform(): DOMMatrix {
		const [a, b, c, d, e, f] = this.s.m;
		return { a, b, c, d, e, f, is2D: true } as DOMMatrix;
	}
	transform(a: number, b: number, c: number, d: number, e: number, f: number) {
		this.s.m = mul(this.s.m, [a, b, c, d, e, f]);
	}
	translate(x: number, y: number): void {
		this.transform(1, 0, 0, 1, x, y);
	}
	scale(x: number, y: number): void {
		this.transform(x, 0, 0, y, 0, 0);
	}
	rotate(a: number): void {
		const c = Math.cos(a);
		const s = Math.sin(a);
		this.transform(c, s, -s, c, 0, 0);
	}

	// ---- the current path

	beginPath(): void {
		this.path = this.newPath();
	}
	moveTo(x: number, y: number): void {
		this.path.moveTo(x, y);
	}
	lineTo(x: number, y: number): void {
		this.path.lineTo(x, y);
	}
	quadraticCurveTo(qx: number, qy: number, x: number, y: number): void {
		this.path.quadraticCurveTo(qx, qy, x, y);
	}
	bezierCurveTo(
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		x: number,
		y: number,
	): void {
		this.path.bezierCurveTo(x1, y1, x2, y2, x, y);
	}
	arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false) {
		this.path.arc(x, y, r, a0, a1, ccw);
	}
	ellipse(
		x: number,
		y: number,
		rx: number,
		ry: number,
		rot: number,
		a0: number,
		a1: number,
		ccw = false,
	): void {
		this.path.ellipse(x, y, rx, ry, rot, a0, a1, ccw);
	}
	rect(x: number, y: number, w: number, h: number): void {
		this.path.rect(x, y, w, h);
	}
	roundRect(
		x: number,
		y: number,
		w: number,
		h: number,
		r?: number | DOMPointInit | (number | DOMPointInit)[],
	): void {
		this.path.roundRect(x, y, w, h, r);
	}
	closePath(): void {
		this.path.closePath();
	}

	// ---- painting

	/** The path's operators: a Path2D through the transform, else the current path. */
	private ops(p?: unknown): string {
		return p instanceof PathBuilder
			? p.emit(this.full())
			: this.path.emit(null);
	}

	private setAlpha(a: number): void {
		if (this.written.alpha === a) return;
		this.out.push(`/${this.res.alpha(a)} gs`);
		this.written.alpha = a;
	}

	private setFill(c: Rgba): void {
		const v = colorOps(c);
		if (this.written.fill !== v) this.out.push(`${v} rg`);
		this.written.fill = v;
		this.setAlpha(this.s.alpha * c[3]);
	}

	private setStroke(): void {
		const c = solid(this.s.stroke).rgba;
		const v = colorOps(c);
		if (this.written.stroke !== v) this.out.push(`${v} RG`);
		this.written.stroke = v;
		this.setAlpha(this.s.alpha * c[3]);
		const k = scaleOf(this.full());
		const w = this.written;
		const width = num(this.s.lineWidth * k);
		if (w.width !== width) this.out.push(`${width} w`);
		const cap = CAPS[this.s.lineCap];
		if (w.cap !== cap) this.out.push(`${cap} J`);
		const join = JOINS[this.s.lineJoin];
		if (w.join !== join) this.out.push(`${join} j`);
		const miter = num(this.s.miterLimit);
		if (w.miter !== miter) this.out.push(`${miter} M`);
		const dash = `[${this.s.dash.map((d) => num(d * k)).join(" ")}] ${num(this.s.dashOffset * k)} d`;
		if (w.dash !== dash) this.out.push(dash);
		Object.assign(w, { width, cap, join, miter, dash });
	}

	/** A gradient as a shading in the clip of the path (a PDF cannot fill with one directly). */
	private shade(g: PdfGradient, ops: string, rule: string): void {
		const m = this.full();
		const k = scaleOf(m);
		const at = (x: number, y: number) =>
			`${num(m[0] * x + m[2] * y + m[4])} ${num(m[1] * x + m[3] * y + m[5])}`;
		const c = g.coords;
		const coords =
			g.kind === "radial"
				? `${at(c[0], c[1])} ${num(c[2] * k)} ${at(c[3], c[4])} ${num(c[5] * k)}`
				: `${at(c[0], c[1])} ${at(c[2], c[3])}`;
		const stops = g.stops.toSorted((a, b) => a.at - b.at);
		if (stops.length === 0) return;
		const ends = [
			{ at: 0, color: stops[0].color },
			...stops,
			{ at: 1, color: stops[stops.length - 1].color },
		];
		const parts: string[] = [];
		const bounds: string[] = [];
		for (let i = 0; i + 1 < ends.length; i++) {
			parts.push(
				`<< /FunctionType 2 /Domain [0 1] /C0 [${colorOps(ends[i].color)}] /C1 [${colorOps(ends[i + 1].color)}] /N 1 >>`,
			);
			if (i > 0) bounds.push(num(Math.min(1, Math.max(0, ends[i].at))));
		}
		const fn = `<< /FunctionType 3 /Domain [0 1] /Functions [${parts.join(" ")}] /Bounds [${bounds.join(" ")}] /Encode [${parts.map(() => "0 1").join(" ")}] >>`;
		const name = this.res.shading(
			`/ShadingType ${g.kind === "radial" ? 3 : 2} /ColorSpace /DeviceRGB /Coords [${coords}] /Function ${fn} /Extend [true true]`,
		);
		this.save();
		this.setAlpha(this.s.alpha);
		this.out.push(`${ops} W${rule} n /${name} sh`);
		this.restore();
	}

	fill(a?: unknown, b?: CanvasFillRule): void {
		const rule = (typeof a === "string" ? a : b) === "evenodd" ? "*" : "";
		const ops = this.ops(a);
		if (!ops) return;
		if (this.s.fill instanceof PdfGradient) {
			this.shade(this.s.fill, ops, rule);
			return;
		}
		this.setFill(this.s.fill.rgba);
		this.out.push(`${ops} f${rule}`);
	}

	stroke(p?: unknown): void {
		const ops = this.ops(p);
		if (!ops) return;
		this.setStroke();
		this.out.push(`${ops} S`);
	}

	clip(a?: unknown, b?: CanvasFillRule): void {
		const rule = (typeof a === "string" ? a : b) === "evenodd" ? "*" : "";
		const ops = this.ops(a);
		this.out.push(ops ? `${ops} W${rule} n` : "0 0 m W n");
	}

	fillRect(x: number, y: number, w: number, h: number): void {
		const p = new PdfPath();
		p.rect(x, y, w, h);
		this.fill(p);
	}

	strokeRect(x: number, y: number, w: number, h: number): void {
		const p = new PdfPath();
		p.rect(x, y, w, h);
		this.stroke(p);
	}

	/** Nothing to clear on a page: the export paints on a fresh one. */
	clearRect(): void {}

	createRadialGradient(
		x0: number,
		y0: number,
		r0: number,
		x1: number,
		y1: number,
		r1: number,
	): PdfGradient {
		return new PdfGradient("radial", [x0, y0, r0, x1, y1, r1]);
	}

	createLinearGradient(
		x0: number,
		y0: number,
		x1: number,
		y1: number,
	): PdfGradient {
		return new PdfGradient("linear", [x0, y0, x1, y1]);
	}

	// ---- pictures and text

	/** Draws the named picture over the rectangle (x, y, w, h), its top edge at y. */
	private place(name: string, x: number, y: number, w: number, h: number) {
		const m = mul(this.full(), [w, 0, 0, -h, x, y + h]);
		this.save();
		this.setAlpha(this.s.alpha);
		this.out.push(`${m.map(num).join(" ")} cm /${name} Do`);
		this.restore();
	}

	drawImage(
		img: CanvasImageSource,
		x: number,
		y: number,
		w?: number,
		h?: number,
		...crop: number[]
	): void {
		if (crop.length) throw new Error("drawImage: crop not supported");
		const name = this.res.image(img as object, () => {
			const photo = this.env.image(img);
			if (photo) return photo;
			const px = this.env.snapshot(img);
			return async () =>
				px ? pixelsImage(px.rgba, px.width, px.height) : null;
		});
		const size = img as { width?: number; height?: number };
		this.place(name, x, y, w ?? size.width ?? 0, h ?? size.height ?? 0);
	}

	measureText(text: string): TextMetrics {
		return this.env.measure(
			text,
			this.s.font,
			this.s.textAlign,
			this.s.textBaseline,
		);
	}

	private text(text: string, x: number, y: number, stroke: boolean): void {
		const paint = solid(stroke ? this.s.stroke : this.s.fill);
		const q: TextQuery = {
			text,
			x,
			y,
			font: this.s.font,
			align: this.s.textAlign,
			baseline: this.s.textBaseline,
			color: paint.css,
			stroke,
			lineWidth: this.s.lineWidth,
			lineJoin: this.s.lineJoin,
			pxPerUnit: scaleOf(this.full()) * TEXT_PX_PER_PT,
		};
		const img = this.env.text(q);
		if (!img) return;
		const key = JSON.stringify({ ...q, x: 0, y: 0 });
		const name = this.res.image(
			key,
			() => async () => pixelsImage(img.rgba, img.width, img.height),
		);
		this.place(name, img.x, img.y, img.w, img.h);
	}

	fillText(text: string, x: number, y: number): void {
		this.text(text, x, y, false);
	}

	strokeText(text: string, x: number, y: number): void {
		this.text(text, x, y, true);
	}
}
