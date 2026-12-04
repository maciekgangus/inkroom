/**
 * Sets a formula (R-103, ADR 0050): MathJax reads the TeX and lays it out as SVG outlines, which are
 * turned here into plain drawing commands the board paints on its canvas. Nothing touches the page
 * or the network: the lite adaptor works on its own tree, and the outlines of the TeX font come
 * with the code. Loaded only when a board first shows a formula.
 */
import type { LiteElement } from "mathjax-full/js/adaptors/lite/Element.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/color/ColorConfiguration.js";
import "mathjax-full/js/input/tex/enclose/EncloseConfiguration.js";
import "mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import type { MathCmd, MathShape, Matrix } from "./math";

/** A formula longer than this is not a formula a lesson needs. */
const MAX_TEX = 1000;
/**
 * The TeX font has a small x-height next to Inter; formulas are set 1.21 times the text, as KaTeX
 * sets them in the chat, so a formula reads as large as the words around it.
 */
const SCALE = 1.21;

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
// base and ams: fractions, roots, sums and integrals, matrices, systems of equations; color,
// cancel and enclose: marks inside a formula (R-157). No package that defines macros or loads
// anything; an unknown command is shown as wrong, not run.
const doc = mathjax.document("", {
	InputJax: new TeX({
		packages: ["base", "ams", "noundefined", "color", "cancel", "enclose"],
	}),
	OutputJax: new SVG({ fontCache: "none" }),
});

type Node = LiteElement;

const ID: Matrix = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

/** An SVG transform list as one matrix (translate, scale and matrix are all MathJax writes). */
function parseTransform(t: string | null): Matrix {
	let m = ID;
	for (const [, fn, args] of (t ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
		const v = args
			.trim()
			.split(/[\s,]+/)
			.map(Number);
		if (fn === "translate") m = times(m, [1, 0, 0, 1, v[0] || 0, v[1] || 0]);
		else if (fn === "scale") m = times(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
		else if (fn === "matrix" && v.length === 6) m = times(m, v as Matrix);
	}
	return m;
}

const num = (node: Node, name: string) =>
	Number(adaptor.getAttribute(node, name) ?? 0) || 0;

/** The formula as outlines, in thousandths of the font size, its baseline at y = 0. */
export function typeset(tex: string, display: boolean): MathShape {
	const empty = { w: 0, h: 0, d: 0, cmds: [] };
	if (tex.length > MAX_TEX) return { ...empty, error: "Za długi wzór" };
	let root: Node;
	try {
		root = doc.convert(tex, { display });
	} catch (e) {
		return { ...empty, error: e instanceof Error ? e.message : "Błąd wzoru" };
	}
	const cmds: MathCmd[] = [];
	let error: string | undefined;
	let box: number[] | null = null;
	const walk = (node: Node, m: Matrix, color?: string) => {
		const kind = adaptor.kind(node);
		if (kind === "#text" || kind === "#comment") return;
		const problem = adaptor.getAttribute(node, "data-mjx-error");
		if (problem) error ??= problem;
		const fill = adaptor.getAttribute(node, "fill");
		// An unknown command comes as red text; a red \color is a style, not an error.
		if (
			fill === "red" &&
			adaptor.getAttribute(node, "data-mml-node") === "mtext"
		)
			error ??= "Nieznane polecenie";
		if (fill && fill !== "none" && fill !== "currentColor") color = fill;
		const tint = color ? { color } : {};
		const outline = fill === "none" || kind === "line";
		const width = num(node, "stroke-width");
		const here = times(
			m,
			parseTransform(adaptor.getAttribute(node, "transform")),
		);
		if (kind === "svg") {
			if (!box) {
				box = (adaptor.getAttribute(node, "viewBox") ?? "0 0 0 0")
					.split(/\s+/)
					.map(Number);
			} else {
				// A box nested in the formula: only its place counts.
				const at = times(m, [1, 0, 0, 1, num(node, "x"), num(node, "y")]);
				for (const c of adaptor.childNodes(node)) walk(c as Node, at, color);
				return;
			}
		} else if (kind === "path") {
			const d = adaptor.getAttribute(node, "d");
			if (d)
				cmds.push({
					type: "path",
					d,
					m: here,
					...tint,
					...(outline && width ? { stroke: width } : {}),
				});
		} else if (kind === "rect" && outline) {
			// \boxed and \enclose{box}: a frame round the term.
			const [x, y] = [num(node, "x"), num(node, "y")];
			const [w, h] = [num(node, "width"), num(node, "height")];
			const d = `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
			cmds.push({ type: "path", d, m: here, stroke: width || 40, ...tint });
		} else if (kind === "rect") {
			if (!adaptor.getAttribute(node, "data-background")) {
				cmds.push({
					type: "rect",
					x: num(node, "x"),
					y: num(node, "y"),
					w: num(node, "width"),
					h: num(node, "height"),
					m: here,
					...tint,
				});
			}
		} else if (kind === "line") {
			// \cancel and the strikes of \enclose.
			const d = `M${num(node, "x1")} ${num(node, "y1")}L${num(node, "x2")} ${num(node, "y2")}`;
			cmds.push({ type: "path", d, m: here, stroke: width || 40, ...tint });
		} else if (kind === "ellipse") {
			// \enclose{circle}.
			const [cx, cy] = [num(node, "cx"), num(node, "cy")];
			const [rx, ry] = [num(node, "rx"), num(node, "ry")];
			const d = `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
			cmds.push({ type: "path", d, m: here, stroke: width || 40, ...tint });
		} else if (kind === "text") {
			const variant = adaptor.getAttribute(node, "data-variant") ?? "";
			cmds.push({
				type: "text",
				text: adaptor.textContent(node),
				size:
					Number.parseFloat(adaptor.getAttribute(node, "font-size") ?? "") ||
					1000,
				italic: variant.includes("italic"),
				bold: variant.includes("bold"),
				m: here,
				...tint,
			});
			return;
		}
		for (const c of adaptor.childNodes(node)) walk(c as Node, here, color);
	};
	walk(root, ID);
	if (error) return { ...empty, error };
	const [minX = 0, minY = 0, w = 0, h = 0] = box ?? [];
	// Moved so the formula starts at x = 0, and grown as the chat grows KaTeX.
	const shift: Matrix = [SCALE, 0, 0, SCALE, -minX * SCALE, 0];
	for (const c of cmds) c.m = times(shift, c.m);
	return { w: w * SCALE, h: -minY * SCALE, d: (h + minY) * SCALE, cmds };
}
