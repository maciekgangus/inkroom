/**
 * Drawings in an answer of the AI chat (R-157, ADR 0054): the model writes them as ```inkroom
 * blocks of JSON between its Markdown. This reads them as untrusted data: every part is rebuilt
 * from known fields with limits, a bad part is dropped (and counted), never run.
 */
import { parseCard } from "../board/card";
import { parseExpr } from "../board/expr";

/** The colours a drawing may use, by name; the board turns them into its own inks. */
export const SCENE_COLORS = [
	"ink",
	"red",
	"blue",
	"green",
	"orange",
	"purple",
	"yellow",
] as const;
export type SceneColor = (typeof SCENE_COLORS)[number];

export type Pt = [number, number];
type Box = [number, number, number, number];

export interface PlotScene {
	type: "plot";
	x: Pt;
	y: Pt;
	pi?: boolean;
	card?: string;
	id?: string;
	fns: { f: string; dom?: Pt; color?: SceneColor; label?: string }[];
	points: { at: Pt; label?: string; color?: SceneColor }[];
	lines: { x?: number; y?: number; color?: SceneColor }[];
	labels: { at: Pt; text: string; color?: SceneColor }[];
}

interface Look {
	color?: SceneColor;
	dash?: boolean;
}
export type FigItem =
	| ({ poly: Pt[]; labels?: string[] } & Look)
	| ({ seg: [Pt, Pt] } & Look)
	| ({ arrow: [Pt, Pt]; both?: boolean } & Look)
	| ({ circle: Pt; r: number } & Look)
	| ({ ellipse: Box } & Look)
	| ({ rect: Box } & Look)
	| ({
			angle: { at: Pt; from: Pt; to: Pt };
			label?: string;
			right?: boolean;
	  } & Look)
	| ({ dim: [Pt, Pt]; label: string } & Look)
	| ({ label: string; at: Pt } & Look);

export interface FigureScene {
	type: "figure";
	w: number;
	h: number;
	card?: string;
	id?: string;
	items: FigItem[];
}

export type Mark =
	| { circle: Box; note?: string; color?: SceneColor }
	| { underline: Box; color?: SceneColor }
	| { highlight: Box; color?: SceneColor }
	| { strike: Box; color?: SceneColor }
	| { check: Pt; color?: SceneColor }
	| { cross: Pt; color?: SceneColor }
	| { arrow: [Pt, Pt]; note?: string; color?: SceneColor }
	| { note: string; at: Pt; color?: SceneColor };

export interface MarksScene {
	type: "marks";
	/** "task": the picture the question was about, in 0..1000; or the id of a block of this answer. */
	on: string;
	items: Mark[];
}

export type Scene = PlotScene | FigureScene | MarksScene;

export type AnswerPart =
	| { t: "text"; md: string }
	| { t: "scene"; src: string; done: boolean };

/** Most parts (items, functions, points…) one drawing keeps. */
const MAX_PARTS = 200;
/** The largest coordinate anywhere in a drawing. */
const LIMIT = 10_000;
const MAX_LABEL = 200;
const MAX_NOTE = 300;
const MAX_FNS = 8;

const FENCE = /```inkroom[^\n]*\n([\s\S]*?)(```|$)/g;

/** The answer as texts and drawings in their order; a block not yet closed is not done. */
export function splitAnswer(text: string): AnswerPart[] {
	const out: AnswerPart[] = [];
	const pushText = (md: string) => {
		const t = md.trim();
		if (t) out.push({ t: "text", md: t });
	};
	let from = 0;
	for (const m of text.matchAll(FENCE)) {
		pushText(text.slice(from, m.index));
		out.push({ t: "scene", src: m[1].trim(), done: m[2] === "```" });
		from = m.index + m[0].length;
	}
	pushText(text.slice(from));
	return out;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, lim = LIMIT): v is number =>
	typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= lim;
const pt = (v: unknown, lim = LIMIT): v is Pt =>
	Array.isArray(v) && v.length === 2 && num(v[0], lim) && num(v[1], lim);
const box = (v: unknown, lim = LIMIT): v is Box =>
	Array.isArray(v) &&
	v.length === 4 &&
	v.every((n) => num(n, lim)) &&
	v[0] < v[2] &&
	v[1] < v[3];
const range = (v: unknown): v is Pt => pt(v, 1000) && v[0] < v[1];
const str = (v: unknown, max: number): v is string =>
	typeof v === "string" && v.trim() !== "" && v.length <= max;

/** The optional fields every part may have: a colour from the palette and a dashed line. */
function look(raw: Record<string, unknown>): Look | null {
	const out: Look = {};
	if (raw.color !== undefined) {
		if (!SCENE_COLORS.includes(raw.color as SceneColor)) return null;
		out.color = raw.color as SceneColor;
	}
	if (raw.dash !== undefined) {
		if (typeof raw.dash !== "boolean") return null;
		if (raw.dash) out.dash = true;
	}
	return out;
}

/** Each entry made safe by `clean`, or dropped; counts the drops. */
function list<T>(
	raw: unknown,
	clean: (r: Record<string, unknown>) => T | null,
	count: { dropped: number },
	max = MAX_PARTS,
): T[] {
	if (raw === undefined) return [];
	if (!Array.isArray(raw)) {
		count.dropped++;
		return [];
	}
	const out: T[] = [];
	for (const r of raw) {
		const c = isObj(r) ? clean(r) : null;
		if (c && out.length < max) out.push(c);
		else count.dropped++;
	}
	return out;
}

function withLook<T extends object>(
	r: Record<string, unknown>,
	part: T | null,
): (T & Look) | null {
	const l = part && look(r);
	return part && l ? { ...part, ...l } : null;
}

function figItem(r: Record<string, unknown>): FigItem | null {
	if (r.poly !== undefined) {
		if (!Array.isArray(r.poly) || r.poly.length < 3 || r.poly.length > 12)
			return null;
		if (!r.poly.every((p) => pt(p))) return null;
		const part: { poly: Pt[]; labels?: string[] } = { poly: r.poly as Pt[] };
		if (r.labels !== undefined) {
			if (
				!Array.isArray(r.labels) ||
				!r.labels.every((l) => typeof l === "string" && l.length <= MAX_LABEL)
			)
				return null;
			part.labels = r.labels as string[];
		}
		return withLook(r, part);
	}
	if (r.seg !== undefined)
		return Array.isArray(r.seg) &&
			r.seg.length === 2 &&
			r.seg.every((p) => pt(p))
			? withLook(r, { seg: r.seg as [Pt, Pt] })
			: null;
	if (r.arrow !== undefined) {
		if (!Array.isArray(r.arrow) || r.arrow.length !== 2) return null;
		if (!r.arrow.every((p) => pt(p))) return null;
		return withLook(r, {
			arrow: r.arrow as [Pt, Pt],
			...(r.both === true ? { both: true } : {}),
		});
	}
	if (r.circle !== undefined)
		return pt(r.circle) && num(r.r) && (r.r as number) > 0
			? withLook(r, { circle: r.circle, r: r.r as number })
			: null;
	if (r.ellipse !== undefined)
		return box(r.ellipse) ? withLook(r, { ellipse: r.ellipse }) : null;
	if (r.rect !== undefined)
		return box(r.rect) ? withLook(r, { rect: r.rect }) : null;
	if (r.angle !== undefined) {
		const a = r.angle;
		if (!isObj(a) || !pt(a.at) || !pt(a.from) || !pt(a.to)) return null;
		if (r.label !== undefined && !str(r.label, MAX_LABEL)) return null;
		return withLook(r, {
			angle: { at: a.at, from: a.from, to: a.to },
			...(r.label !== undefined ? { label: r.label as string } : {}),
			...(r.right === true ? { right: true } : {}),
		});
	}
	if (r.dim !== undefined)
		return Array.isArray(r.dim) &&
			r.dim.length === 2 &&
			r.dim.every((p) => pt(p)) &&
			str(r.label, MAX_LABEL)
			? withLook(r, { dim: r.dim as [Pt, Pt], label: r.label })
			: null;
	if (r.label !== undefined)
		return str(r.label, MAX_LABEL) && pt(r.at)
			? withLook(r, { label: r.label, at: r.at })
			: null;
	return null;
}

function mark(r: Record<string, unknown>): Mark | null {
	const l = look(r);
	if (!l) return null;
	const color = l.color ? { color: l.color } : {};
	const note =
		r.note === undefined ? {} : str(r.note, MAX_NOTE) ? { note: r.note } : null;
	if (note === null) return null;
	for (const k of ["circle", "underline", "highlight", "strike"] as const)
		if (r[k] !== undefined)
			return box(r[k], 1000)
				? ({ [k]: r[k], ...color, ...(k === "circle" ? note : {}) } as Mark)
				: null;
	for (const k of ["check", "cross"] as const)
		if (r[k] !== undefined)
			return pt(r[k], 1000) ? ({ [k]: r[k], ...color } as Mark) : null;
	if (r.arrow !== undefined)
		return Array.isArray(r.arrow) &&
			r.arrow.length === 2 &&
			r.arrow.every((p) => pt(p, 1000))
			? { arrow: r.arrow as [Pt, Pt], ...note, ...color }
			: null;
	if (r.note !== undefined)
		return pt(r.at, 1000)
			? { note: r.note as string, at: r.at, ...color }
			: null;
	return null;
}

function common(raw: Record<string, unknown>): { card?: string; id?: string } {
	const out: { card?: string; id?: string } = {};
	if (typeof raw.card === "string" && parseCard(raw.card)) out.card = raw.card;
	if (typeof raw.id === "string" && /^[\w-]{1,32}$/.test(raw.id))
		out.id = raw.id;
	return out;
}

/** A drawing from the model, or null when it is not one; `dropped` counts the parts left out. */
export function parseScene(src: string): {
	scene: Scene | null;
	dropped: number;
} {
	const count = { dropped: 0 };
	let raw: unknown;
	try {
		raw = JSON.parse(src);
	} catch {
		return { scene: null, dropped: 0 };
	}
	if (!isObj(raw)) return { scene: null, dropped: 0 };
	if (raw.type === "plot") {
		if (!range(raw.x) || !range(raw.y)) return { scene: null, dropped: 0 };
		const color = (r: Record<string, unknown>) => look(r);
		const scene: PlotScene = {
			type: "plot",
			x: raw.x,
			y: raw.y,
			...common(raw),
			...(raw.pi === true ? { pi: true } : {}),
			fns: list(
				raw.fns,
				(r) => {
					const c = color(r);
					if (!c || typeof r.f !== "string" || !parseExpr(r.f).ok) return null;
					if (r.dom !== undefined && !range(r.dom)) return null;
					if (r.label !== undefined && !str(r.label, MAX_LABEL)) return null;
					return {
						f: r.f,
						...(r.dom !== undefined ? { dom: r.dom as Pt } : {}),
						...(c.color ? { color: c.color } : {}),
						...(r.label !== undefined ? { label: r.label as string } : {}),
					};
				},
				count,
				MAX_FNS,
			),
			points: list(
				raw.points,
				(r) => {
					const c = color(r);
					if (!c || !pt(r.at)) return null;
					if (r.label !== undefined && !str(r.label, MAX_LABEL)) return null;
					return {
						at: r.at,
						...(r.label !== undefined ? { label: r.label as string } : {}),
						...(c.color ? { color: c.color } : {}),
					};
				},
				count,
			),
			lines: list(
				raw.lines,
				(r) => {
					const c = color(r);
					const x = r.x !== undefined;
					const y = r.y !== undefined;
					if (!c || x === y) return null;
					if (x ? !num(r.x) : !num(r.y)) return null;
					return {
						...(x ? { x: r.x as number } : { y: r.y as number }),
						...(c.color ? { color: c.color } : {}),
					};
				},
				count,
			),
			labels: list(
				raw.labels,
				(r) => {
					const c = color(r);
					if (!c || !pt(r.at) || !str(r.text, MAX_NOTE)) return null;
					return {
						at: r.at,
						text: r.text,
						...(c.color ? { color: c.color } : {}),
					};
				},
				count,
			),
		};
		return { scene, dropped: count.dropped };
	}
	if (raw.type === "figure") {
		if (!num(raw.w) || !num(raw.h) || raw.w <= 0 || raw.h <= 0)
			return { scene: null, dropped: 0 };
		const scene: FigureScene = {
			type: "figure",
			w: raw.w,
			h: raw.h,
			...common(raw),
			items: list(raw.items, figItem, count),
		};
		return { scene, dropped: count.dropped };
	}
	if (raw.type === "marks") {
		const on = raw.on ?? "task";
		if (typeof on !== "string" || !/^[\w-]{1,32}$/.test(on))
			return { scene: null, dropped: 0 };
		const scene: MarksScene = {
			type: "marks",
			on,
			items: list(raw.items, mark, count),
		};
		return { scene, dropped: count.dropped };
	}
	return { scene: null, dropped: 0 };
}
