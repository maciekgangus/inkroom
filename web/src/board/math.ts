/**
 * Formulas on the board (R-103, ADR 0050): the shapes of formulas, kept by source, and how they are
 * painted. The engine that sets them (math-engine.ts, MathJax) is a separate chunk, fetched the
 * first time a text asks for a formula; until it is there the formula keeps the room of its source,
 * and once it is, the board lays its texts out again.
 */

/** A 2D affine matrix, as in `DOMMatrix`: a b c d e f. */
export type Matrix = [number, number, number, number, number, number];

/**
 * What to draw. `color` is the formula's own colour (`\color`, `\textcolor`), missing for the
 * colour of the text; a path with `stroke` is an outline of that width (a box, a cancel line, a
 * circle round a term), not a filled shape.
 */
export type MathCmd = (
	| { type: "path"; d: string; m: Matrix; stroke?: number }
	| { type: "rect"; x: number; y: number; w: number; h: number; m: Matrix }
	| {
			type: "text";
			text: string;
			size: number;
			italic?: boolean;
			bold?: boolean;
			m: Matrix;
	  }
) & { color?: string };

/**
 * A formula as set: width, height above the baseline and depth below it, in thousandths of the
 * font size, and what to draw. `error` says why it could not be set.
 */
export interface MathShape {
	w: number;
	h: number;
	d: number;
	cmds: MathCmd[];
	error?: string;
}

type Engine = (tex: string, display: boolean) => MathShape;

/** As many formulas as a busy board shows; the oldest go first. */
const KEEP = 1000;

let engine: Engine | null = null;
let loading = false;
const shapes = new Map<string, MathShape>();
let onReady: (() => void) | null = null;

/** Called once the engine has come, so laid out texts are laid out again. */
export function setMathReadyHandler(fn: (() => void) | null): void {
	onReady = fn;
}

/** Puts an engine in place (tests use a stand-in); null takes it away. */
export function setMathEngine(e: Engine | null): void {
	engine = e;
	shapes.clear();
}

/** Fetches the engine, once; resolves when it is there (the video renderer waits for it). */
export function loadMath(): Promise<void> {
	if (engine) return Promise.resolve();
	loading = true;
	return import("./math-engine").then(
		(m) => {
			engine = m.typeset;
			onReady?.();
		},
		() => {
			loading = false; // offline: tried again by the next formula
		},
	);
}

/** The shape of a formula, or null while the engine is still on its way. */
export function mathShape(tex: string, display: boolean): MathShape | null {
	if (!engine) {
		// Tests lay texts out without the engine unless they put one in.
		if (!loading && import.meta.env.MODE !== "test") void loadMath();
		return null;
	}
	const key = `${display ? "D" : "i"}${tex}`;
	const kept = shapes.get(key);
	if (kept) {
		shapes.delete(key);
		shapes.set(key, kept);
		return kept;
	}
	const shape = engine(tex, display);
	shapes.set(key, shape);
	if (shapes.size > KEEP) shapes.delete(shapes.keys().next().value as string);
	return shape;
}

const paths = new WeakMap<MathShape, Path2D>();

function pathOf(shape: MathShape): Path2D {
	let p = paths.get(shape);
	if (p) return p;
	p = new Path2D();
	for (const c of shape.cmds) {
		if (c.type === "text" || !plain(c)) continue;
		p.addPath(partOf(c), new DOMMatrix(c.m));
	}
	paths.set(shape, p);
	return p;
}

/** Filled in the colour of the text: all of these go into one path. */
const plain = (c: MathCmd) =>
	c.color === undefined && !(c.type === "path" && c.stroke);

function partOf(c: Exclude<MathCmd, { type: "text" }>): Path2D {
	const part = new Path2D(c.type === "path" ? c.d : undefined);
	if (c.type === "rect") part.rect(c.x, c.y, c.w, c.h);
	return part;
}

/** Paints a formula with its left end at x and its baseline at y, `px` the font size. */
export function drawMath(
	ctx: CanvasRenderingContext2D,
	shape: MathShape,
	x: number,
	y: number,
	px: number,
): void {
	ctx.save();
	ctx.translate(x, y);
	ctx.scale(px / 1000, px / 1000);
	ctx.fill(pathOf(shape));
	const ink = ctx.fillStyle;
	for (const c of shape.cmds) {
		if (c.type !== "text") {
			if (plain(c)) continue;
			ctx.save();
			ctx.transform(...c.m);
			if (c.type === "path" && c.stroke) {
				ctx.strokeStyle = c.color ?? ink;
				ctx.lineWidth = c.stroke;
				ctx.stroke(partOf(c));
			} else {
				ctx.fillStyle = c.color ?? ink;
				ctx.fill(partOf(c));
			}
			ctx.restore();
			continue;
		}
		ctx.save();
		ctx.transform(...c.m);
		if (c.color) ctx.fillStyle = c.color;
		ctx.font = `${c.italic ? "italic " : ""}${c.bold ? "bold " : ""}${c.size}px serif`;
		ctx.textBaseline = "alphabetic";
		ctx.fillText(c.text, 0, 0);
		ctx.restore();
	}
	ctx.restore();
}
