/**
 * A finished answer with drawings, made into board elements (R-154, ADR 0053). The answer is one
 * new task laid out by us in its own frame (top-left at 0, 0; texts and drawings one under
 * another), to be pasted anywhere as a whole; marks on the student's work land on the place of
 * the picture the question was about and join that task. Pure: the board places and adds.
 */
import type { Point, Stroke } from "../board/board";
import type { ClipElement } from "../board/clipboard";
import { exprFn } from "../board/expr";
import { type PlaneFn, planeFrame } from "../board/functions";
import { CELL_MAX, CELL_MIN } from "../board/plane-view";
import { textBox } from "../board/text";
import type { Rect } from "../board/viewport";
import {
	type AnswerPart,
	type FigItem,
	type FigureScene,
	type Mark,
	type MarksScene,
	type PlotScene,
	type Pt,
	parseScene,
	type SceneColor,
} from "./scene";

/** The ink that turns light at night (the board's black, `BLACK` in theme.tsx). */
export const INK = "#111111";
export const SCENE_HEX: Record<SceneColor, string> = {
	ink: INK,
	red: "#d32f2f",
	blue: "#1976d2",
	green: "#388e3c",
	orange: "#f57c00",
	purple: "#7b1fa2",
	yellow: "#facc15",
};
/** The colours the curves of a plot take in turn, as in the function panel. */
const FN_HEX = ["#d32f2f", "#1976d2", "#388e3c", "#f57c00", "#7b1fa2"];

/** Width of the answer's column, and the room a drawing may take in it. */
const COLUMN = 480;
const DRAW_W = 440;
const PLOT_H = 360;
const FIG_H = 400;
const GAP = 24;
/** The task id the answer's elements share until the board gives them a real one. */
const AI_TASK = "ai-answer";

/** Where the picture of a question was taken, and what it showed (sent with the thread). */
export interface Place {
	x: number;
	y: number;
	w: number;
	h: number;
	/** The task the picture showed, if it showed one. */
	task?: string;
	/** An element of the picture and where it was then, to follow it when it moves. */
	ref?: { id: string; x: number; y: number };
}

/** A picture of the board for the chat, with where it was taken (none for a photo). */
export interface Shot {
	image: string;
	place?: Place;
}

export interface CompileContext {
	place?: Place | null;
	/** Where an element is now (its first point), with its task and card; null when it is gone. */
	refNow?: (
		id: string,
	) => { x: number; y: number; task?: string; card?: string } | null;
}

export interface Compiled {
	/** The answer as one task, in its own frame. */
	task: ClipElement[];
	/** Marks on the student's work, in board units. */
	marks: ClipElement[];
	/** Parts of drawings left out, and drawings that could not be read at all. */
	dropped: number;
	failed: number;
}

type El = ClipElement;
/** Elements of an answer, as they travel to the board. */
export type ClipAnswer = ClipElement[];
type Map2 = (p: Pt) => Pt;

const P = (x: number, y: number): Point => [x, y, 0.5];
const hex = (c: SceneColor | undefined, dflt: string) =>
	c ? SCENE_HEX[c] : dflt;
/** A label is a formula unless it already has its own dollars. */
const math = (s: string) => (s.includes("$") ? s : `$${s}$`);

const text = (t: string, at: Pt, color = INK, width?: number): El => ({
	kind: "text",
	text: t,
	color,
	size: 2,
	points: [P(at[0], at[1])],
	...(width ? { width } : {}),
});
const line = (a: Pt, b: Pt, color: string, extra: Partial<El> = {}): El => ({
	kind: "line",
	color,
	size: 2,
	points: [P(a[0], a[1]), P(b[0], b[1])],
	...extra,
});
const freehand = (pts: Pt[], color: string, size = 2): El => ({
	kind: "stroke",
	color,
	size,
	points: pts.map((p) => P(p[0], p[1])),
});
const dashed = (on?: boolean): Partial<El> => (on ? { dash: "dashed" } : {});

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const unit = (v: Pt): Pt => {
	const l = Math.hypot(v[0], v[1]) || 1;
	return [v[0] / l, v[1] / l];
};

/** A block laid out in the column: its elements, its height and its own units to the column. */
interface Laid {
	els: El[];
	height: number;
	map: Map2;
}

function plotBlock(s: PlotScene, oy: number): Laid {
	const xr = s.x[1] - s.x[0];
	const yr = s.y[1] - s.y[0];
	const cell = Math.min(
		CELL_MAX,
		Math.max(CELL_MIN, Math.min(DRAW_W / xr, PLOT_H / yr)),
	);
	const w = xr * cell;
	const h = yr * cell;
	const view: [number, number] = [(s.x[0] + s.x[1]) / 2, (s.y[0] + s.y[1]) / 2];
	const fr = planeFrame({ x0: 0, y0: oy, w, h }, cell, view);
	const map: Map2 = ([x, y]) => [fr.cx + x * fr.ux, fr.cy - y * fr.uy];
	const fns: PlaneFn[] = s.fns.map((f, i) => ({
		id: `f${i + 1}`,
		k: "expr",
		c: [],
		e: f.f,
		color: hex(f.color, FN_HEX[i % FN_HEX.length]),
		w: 2,
		...(f.dom ? { dom: f.dom } : {}),
	}));
	const els: El[] = [
		{
			kind: "plane",
			color: INK,
			size: 2,
			points: [P(0, oy), P(w, oy + h)],
			numbered: true,
			cell,
			view,
			fns,
			...(s.pi ? { pi: true } : {}),
		},
	];
	s.fns.forEach((f, i) => {
		if (!f.label) return;
		// Near the right edge, where the curve is on the sheet.
		const fx = exprFn(f.f);
		for (const t of [0.9, 0.75, 0.6, 0.45]) {
			const x = s.x[0] + xr * t;
			const y = fx?.(x) ?? Number.NaN;
			if (Number.isFinite(y) && y > s.y[0] && y < s.y[1]) {
				const [px, py] = map([x, y]);
				els.push(text(math(f.label), [px + 6, py - 26], fns[i].color));
				break;
			}
		}
	});
	for (const l of s.lines) {
		const [a, b]: [Pt, Pt] =
			l.x !== undefined
				? [map([l.x, s.y[0]]), map([l.x, s.y[1]])]
				: [map([s.x[0], l.y as number]), map([s.x[1], l.y as number])];
		els.push(line(a, b, hex(l.color, INK), { size: 1.5, dash: "dashed" }));
	}
	for (const p of s.points) {
		const [px, py] = map(p.at);
		const c = hex(p.color, INK);
		els.push({
			kind: "circle",
			color: c,
			fill: c,
			size: 1,
			points: [P(px, py), P(px + 4, py)],
		});
		if (p.label) els.push(text(math(p.label), [px + 6, py - 26], c));
	}
	for (const l of s.labels)
		els.push(text(l.text, map(l.at), hex(l.color, INK)));
	return { els, height: h, map };
}

/** The kind a free polygon is stored as: its own vertices replace the kind's outline. */
const polyKind = (n: number): El["kind"] =>
	n === 3 ? "triangle" : n === 4 ? "rhombus" : "pentagon";

function figItem(it: FigItem, map: Map2, s: number): El[] {
	const color = hex(it.color, INK);
	const look = dashed(it.dash);
	if ("poly" in it) {
		const pts = it.poly.map(map);
		const xs = pts.map((p) => p[0]);
		const ys = pts.map((p) => p[1]);
		const [x0, y0, x1, y1] = [
			Math.min(...xs),
			Math.min(...ys),
			Math.max(...xs),
			Math.max(...ys),
		];
		const fx = (x: number) => (x1 > x0 ? (x - x0) / (x1 - x0) : 0);
		const fy = (y: number) => (y1 > y0 ? (y - y0) / (y1 - y0) : 0);
		const out: El[] = [
			{
				kind: polyKind(pts.length),
				color,
				size: 2,
				points: [P(x0, y0), P(x1, y1)],
				verts: pts.map((p) => [fx(p[0]), fy(p[1])]),
				...look,
			},
		];
		const c: Pt = [
			xs.reduce((a, b) => a + b, 0) / xs.length,
			ys.reduce((a, b) => a + b, 0) / ys.length,
		];
		it.labels?.forEach((name, i) => {
			if (!name.trim() || !pts[i]) return;
			const d = unit(sub(pts[i], c));
			out.push(
				text(math(name), [
					pts[i][0] + d[0] * 16 - 6,
					pts[i][1] + d[1] * 16 - 12,
				]),
			);
		});
		return out;
	}
	if ("seg" in it) return [line(map(it.seg[0]), map(it.seg[1]), color, look)];
	if ("arrow" in it)
		return [
			line(map(it.arrow[0]), map(it.arrow[1]), color, {
				arrow: it.both ? "both" : "end",
				...look,
			}),
		];
	if ("circle" in it) {
		const c = map(it.circle);
		return [
			{
				kind: "circle",
				color,
				size: 2,
				points: [P(c[0], c[1]), P(c[0] + it.r * s, c[1])],
				...look,
			},
		];
	}
	if ("ellipse" in it || "rect" in it) {
		const b = "ellipse" in it ? it.ellipse : it.rect;
		const a = map([b[0], b[1]]);
		const z = map([b[2], b[3]]);
		return [
			{
				kind: "ellipse" in it ? "ellipse" : "rect",
				color,
				size: 2,
				points: [P(a[0], a[1]), P(z[0], z[1])],
				...look,
			},
		];
	}
	if ("angle" in it) {
		const at = map(it.angle.at);
		const u1 = unit(sub(map(it.angle.from), at));
		const u2 = unit(sub(map(it.angle.to), at));
		const r = 22;
		const out: El[] = [];
		if (it.right) {
			const k = 14;
			out.push(
				freehand(
					[
						[at[0] + u1[0] * k, at[1] + u1[1] * k],
						[at[0] + (u1[0] + u2[0]) * k, at[1] + (u1[1] + u2[1]) * k],
						[at[0] + u2[0] * k, at[1] + u2[1] * k],
					],
					color,
					1.5,
				),
			);
		} else {
			const a1 = Math.atan2(u1[1], u1[0]);
			let sweep = Math.atan2(u2[1], u2[0]) - a1;
			while (sweep > Math.PI) sweep -= 2 * Math.PI;
			while (sweep < -Math.PI) sweep += 2 * Math.PI;
			const arc: Pt[] = [];
			for (let i = 0; i <= 12; i++) {
				const t = a1 + (sweep * i) / 12;
				arc.push([at[0] + Math.cos(t) * r, at[1] + Math.sin(t) * r]);
			}
			out.push(freehand(arc, color, 1.5));
		}
		if (it.label) {
			const mid = unit([u1[0] + u2[0], u1[1] + u2[1]]);
			out.push(
				text(math(it.label), [
					at[0] + mid[0] * (r + 14) - 6,
					at[1] + mid[1] * (r + 14) - 12,
				]),
			);
		}
		return out;
	}
	if ("dim" in it) {
		const a = map(it.dim[0]);
		const b = map(it.dim[1]);
		const d = unit(sub(b, a));
		// The label stands on the upper side of the line.
		let n: Pt = [d[1], -d[0]];
		if (n[1] > 0 || (n[1] === 0 && n[0] < 0)) n = [-n[0], -n[1]];
		const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		return [
			line(a, b, color, { arrow: "both", size: 1.5 }),
			text(math(it.label), [mid[0] + n[0] * 18 - 10, mid[1] + n[1] * 18 - 14]),
		];
	}
	const at = map(it.at);
	return [text(math(it.label), [at[0] - 6, at[1] - 12], color)];
}

function figureBlock(s: FigureScene, oy: number): Laid {
	const k = Math.min(DRAW_W / s.w, FIG_H / s.h);
	const map: Map2 = ([x, y]) => [x * k, oy + y * k];
	return {
		els: s.items.flatMap((it) => figItem(it, map, k)),
		height: s.h * k,
		map,
	};
}

/** Marks drawn at board points given by `map` (in the units of what they mark). */
function markEls(m: Mark, map: Map2): El[] {
	const red = SCENE_HEX.red;
	const boxOf = (b: [number, number, number, number]) => {
		const a = map([b[0], b[1]]);
		const z = map([b[2], b[3]]);
		return [
			Math.min(a[0], z[0]),
			Math.min(a[1], z[1]),
			Math.max(a[0], z[0]),
			Math.max(a[1], z[1]),
		] as const;
	};
	if ("circle" in m) {
		const [x0, y0, x1, y1] = boxOf(m.circle);
		const px = (x1 - x0) * 0.08 + 4;
		const py = (y1 - y0) * 0.12 + 4;
		const c = hex(m.color, red);
		const out: El[] = [
			{
				kind: "ellipse",
				color: c,
				size: 2.5,
				points: [P(x0 - px, y0 - py), P(x1 + px, y1 + py)],
			},
		];
		if (m.note) out.push(text(m.note, [x1 + px + 8, y0 - py], c));
		return out;
	}
	if ("underline" in m) {
		const [x0, , x1, y1] = boxOf(m.underline);
		return [line([x0, y1 + 3], [x1, y1 + 3], hex(m.color, red), { size: 2.5 })];
	}
	if ("strike" in m) {
		const [x0, y0, x1, y1] = boxOf(m.strike);
		const y = (y0 + y1) / 2;
		return [line([x0, y], [x1, y], hex(m.color, red), { size: 2.5 })];
	}
	if ("highlight" in m) {
		const [x0, y0, x1, y1] = boxOf(m.highlight);
		const c = hex(m.color, SCENE_HEX.yellow);
		return [
			{
				kind: "rect",
				color: c,
				fill: c,
				opacity: 0.35,
				size: 1,
				points: [P(x0, y0), P(x1, y1)],
			},
		];
	}
	if ("check" in m) {
		const [x, y] = map(m.check);
		return [
			freehand(
				[
					[x - 10, y],
					[x - 3, y + 8],
					[x + 12, y - 12],
				],
				hex(m.color, SCENE_HEX.green),
				3,
			),
		];
	}
	if ("cross" in m) {
		const [x, y] = map(m.cross);
		const c = hex(m.color, red);
		return [
			line([x - 8, y - 8], [x + 8, y + 8], c, { size: 2.5 }),
			line([x - 8, y + 8], [x + 8, y - 8], c, { size: 2.5 }),
		];
	}
	if ("arrow" in m) {
		const a = map(m.arrow[0]);
		const b = map(m.arrow[1]);
		const c = hex(m.color, red);
		const out = [line(a, b, c, { arrow: "end", size: 2.5 })];
		if (m.note) out.push(text(m.note, [a[0] - 4, a[1] - 26], c));
		return out;
	}
	return [text(m.note, map(m.at), hex(m.color, red))];
}

/** The answer's parts as elements: the task in its own frame, and the marks on the work. */
export function compileAnswer(
	parts: AnswerPart[],
	ctx: CompileContext = {},
): Compiled {
	const task: El[] = [];
	const marks: El[] = [];
	let dropped = 0;
	let failed = 0;
	let card: string | undefined;
	let y = 0;
	const blocks = new Map<string, Map2>();
	const pendingMarks: MarksScene[] = [];

	for (const part of parts) {
		if (part.t === "text") {
			const el = text(part.md, [0, y], INK, COLUMN);
			task.push(el);
			const box = textBox({ ...el, id: "", authorId: "", z: 0 });
			y = box.maxY + GAP;
			continue;
		}
		if (!part.done) continue;
		const { scene, dropped: d } = parseScene(part.src);
		dropped += d;
		if (!scene) {
			failed++;
			continue;
		}
		if (scene.type === "marks") {
			pendingMarks.push(scene);
			continue;
		}
		const laid =
			scene.type === "plot" ? plotBlock(scene, y) : figureBlock(scene, y);
		task.push(...laid.els);
		if (scene.id) blocks.set(scene.id, laid.map);
		card ??= scene.card;
		y += laid.height + GAP;
	}

	const place = ctx.place;
	let shift: Pt = [0, 0];
	let join: { task?: string; card?: string } = {};
	if (place?.ref) {
		const now = ctx.refNow?.(place.ref.id);
		if (now) {
			shift = [now.x - place.ref.x, now.y - place.ref.y];
			if (place.task && now.task === place.task)
				join = { task: place.task, card: now.card };
		}
	}
	for (const m of pendingMarks) {
		if (m.on !== "task") {
			const map = blocks.get(m.on);
			if (!map) {
				dropped += m.items.length;
				continue;
			}
			for (const it of m.items) task.push(...markEls(it, map));
			continue;
		}
		if (!place) {
			dropped += m.items.length;
			continue;
		}
		const map: Map2 = ([u, v]) => [
			place.x + (u / 1000) * place.w + shift[0],
			place.y + (v / 1000) * place.h + shift[1],
		];
		for (const it of m.items)
			for (const el of markEls(it, map))
				marks.push(
					join.task
						? {
								...el,
								task: join.task,
								...(join.card ? { card: join.card } : {}),
							}
						: el,
				);
	}

	return {
		task: task.map((el) => ({
			...el,
			task: AI_TASK,
			...(card ? { card } : {}),
		})),
		marks,
		dropped,
		failed,
	};
}

/** The gap between the work and the answer put next to it, and how many spots are tried. */
const BESIDE = 60;
const TRIES = 5;

/**
 * The centre for an answer of `size`: right of the work it answers, its top level with it, moved
 * further right while `free` says something lies there; without a place, `fallback`.
 */
export function answerSpot(
	size: { w: number; h: number },
	place: Place | null | undefined,
	fallback: [number, number],
	free: (r: Rect) => boolean,
): [number, number] {
	if (!place) return fallback;
	let left = place.x + place.w + BESIDE;
	for (let i = 0; i < TRIES; i++) {
		const r = {
			minX: left,
			minY: place.y,
			maxX: left + size.w,
			maxY: place.y + size.h,
		};
		if (free(r)) break;
		if (i < TRIES - 1) left += size.w + 40;
	}
	return [left + size.w / 2, place.y + size.h / 2];
}

/**
 * The place of a picture of `region` showing `els`: the task they show when every one of them
 * that has a task shares it, and the first of them to follow when it moves.
 */
export function placeOf(region: Rect, els: Stroke[]): Place {
	const place: Place = {
		x: region.minX,
		y: region.minY,
		w: region.maxX - region.minX,
		h: region.maxY - region.minY,
	};
	const tasks = new Set(els.flatMap((e) => (e.task ? [e.task] : [])));
	if (tasks.size === 1) place.task = [...tasks][0];
	const first = els[0];
	if (first)
		place.ref = { id: first.id, x: first.points[0][0], y: first.points[0][1] };
	return place;
}
