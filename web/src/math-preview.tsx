import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formulaAt } from "./board/markdown";
import { drawMath, loadMath, type MathShape, mathShape } from "./board/math";

interface Props {
	/** The text field being typed in. */
	field: { current: HTMLTextAreaElement | null };
	/** The colour of the text (as shown) and its size in screen pixels. */
	color: string;
	fontSize: number;
}

const PAD = 10;
const GAP = 8;
const EDGE = 8;

/** MathJax says what is wrong in English; the common cases in Polish. */
function problem(error: string, open: boolean | undefined): string {
	if (/Missing close brace/i.test(error)) return "Brakuje nawiasu }";
	if (/Extra close brace|missing open brace/i.test(error))
		return "Za dużo nawiasów }";
	const unknown = /Undefined control sequence (\\\S+)/i.exec(error);
	if (unknown) return `Nieznane polecenie ${unknown[1]}`;
	if (open) return "Wzór niedokończony";
	return error;
}

/** A formula being written with its open braces closed, so it can be set as it grows. */
function closed(tex: string): string {
	let depth = 0;
	for (let i = 0; i < tex.length; i++) {
		if (tex[i] === "\\") i++;
		else if (tex[i] === "{") depth++;
		else if (tex[i] === "}" && depth > 0) depth--;
	}
	return tex + "}".repeat(depth);
}

/**
 * The formula the caret stands in, set live in a small island under the field (R-103): what
 * the board will draw once the text is done, or what is wrong with it. Nothing while the caret
 * is outside a formula.
 */
export function MathPreview({ field, color, fontSize }: Props) {
	const [, setTick] = useState(0);
	const canvas = useRef<HTMLCanvasElement>(null);

	// The caret moves by typing, clicking and the arrow keys; selectionchange covers them all.
	useEffect(() => {
		const el = field.current;
		if (!el) return;
		const again = () => setTick((t) => t + 1);
		el.addEventListener("input", again);
		document.addEventListener("selectionchange", again);
		addEventListener("resize", again);
		return () => {
			el.removeEventListener("input", again);
			document.removeEventListener("selectionchange", again);
			removeEventListener("resize", again);
		};
	}, [field]);

	const el = field.current;
	const found = el ? formulaAt(el.value, el.selectionEnd) : null;
	const tex = found?.open ? closed(found.tex) : (found?.tex ?? "");
	const shape: MathShape | null = found ? mathShape(tex, found.display) : null;

	// The engine comes as its own chunk the first time; until then the island waits.
	useEffect(() => {
		if (found && !shape) void loadMath().then(() => setTick((t) => t + 1));
	}, [tex, shape]);

	const px = Math.min(44, Math.max(18, fontSize * 1.25));
	const fits = Math.min(520, innerWidth - 2 * EDGE) - 2 * PAD;
	const scale =
		shape && !shape.error
			? Math.min(1, fits / ((shape.w * px) / 1000 || 1))
			: 1;
	const size = px * scale;
	const w = shape ? Math.ceil((shape.w * size) / 1000) + 2 * PAD : 0;
	const h = shape
		? Math.ceil(((shape.h + shape.d) * size) / 1000) + 2 * PAD
		: 0;

	useLayoutEffect(() => {
		const c = canvas.current;
		if (!c || !shape || shape.error) return;
		const dpr = devicePixelRatio || 1;
		c.width = Math.round(w * dpr);
		c.height = Math.round(h * dpr);
		const ctx = c.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = color;
		drawMath(ctx, shape, PAD, PAD + (shape.h * size) / 1000, size);
	});

	if (!found || !el) return null;
	const rect = el.getBoundingClientRect();
	const left = Math.max(
		EDGE,
		Math.min(rect.left, innerWidth - (w || 200) - EDGE),
	);
	const top = Math.min(rect.bottom + GAP, innerHeight - (h || 40) - EDGE);
	return (
		<div class="math-preview" style={{ left: `${left}px`, top: `${top}px` }}>
			{!shape ? (
				<span class="math-preview-note">…</span>
			) : shape.error ? (
				<span class="math-preview-note">
					{problem(shape.error, found.open)}
				</span>
			) : (
				<canvas
					ref={canvas}
					role="img"
					aria-label={`Podgląd wzoru: ${tex}`}
					style={{ width: `${w}px`, height: `${h}px` }}
				/>
			)}
		</div>
	);
}
