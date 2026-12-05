/**
 * The mode of drawing on a flat figure (R-158, ADR 0056): local, like turning a 3D sheet. A drag
 * from one place of the figure to another is a segment, a tap puts a point or selects what is
 * there. Each finished change is one change of the element, an undo step, seen by everyone.
 */
import type { Board, Stroke } from "./board";
import {
	angleFromLines,
	angleFromPlaces,
	CONSTRUCTIONS,
	type ConName,
	construct,
	type Done,
	type Line,
	lineAt,
	measuresOf,
	tickAt,
	toolsFor,
} from "./fig-cons";
import {
	addSegment,
	figureOf,
	labelVertices,
	layoutOf,
	type Mark,
	markAt,
	marksOf,
	placePoint,
	removeMark,
	renameMark,
	snapAt,
	snapPlaces,
	type Target,
	tipOf,
} from "./fig-marks";
import type { Viewport } from "./viewport";

type Vec = [number, number];

export interface FigureInput {
	pointerId: number;
	pointerType: string;
	clientX: number;
	clientY: number;
	button?: number;
}

export interface FigureHost {
	authorId: string;
	/** Draws over the board while the mode is on (null takes it away). */
	overlay(fn: ((ctx: CanvasRenderingContext2D) => void) | null): void;
	/** The mode or the selection in it changed: the strip is shown again. */
	changed(): void;
	/** The figure changed: the board is painted again. */
	redraw(): void;
	accent(): string;
	/** The colours of the board under the overlay, and its font. */
	paper(): string;
	ink(): string;
	font: string;
}

export type FigureTool = "draw" | "move" | "angle" | "tick" | ConName;

export const MARK_COLORS = [
	"#d6455d",
	"#1f9d6b",
	"#e07a1f",
	"#7a4fd6",
	"#2b59c3",
];
/** How far a press reaches to snap, in screen px: a finger is the least exact. */
const radiusFor = (type: string) => (type === "touch" ? 22 : 14);
/** A press that moves less than this (screen px) is a tap. */
const SLOP = 6;

interface Gesture {
	pointerId: number;
	type: string;
	client: Vec;
	moved: boolean;
	from: Target | null;
	/** The point or segment under the press. */
	hit: string | null;
	to: Target | null;
}

export class FigureMode {
	/** The figure being drawn on, or null outside the mode. */
	id: string | null = null;
	tool: FigureTool = "draw";
	/** Lengths and angles shown on the figure, to this person only. */
	measures = false;
	/** What was touched so far for an angle or a construction. */
	private places: Target[] = [];
	private lines: Line[] = [];
	private ats: Vec[] = [];
	private wrong = "";
	color = MARK_COLORS[0];
	fingerDraws = false;
	private selectedId: string | null = null;
	private gesture: Gesture | null = null;
	private hover: Target | null = null;
	private nid = 0;

	constructor(
		private board: Board,
		private viewport: Viewport,
		private host: FigureHost,
	) {
		board.onChange(() => {
			if (!this.id || board.get(this.id)) return;
			queueMicrotask(() => {
				if (this.id && !board.get(this.id)) this.exit();
			});
		});
	}

	get active(): boolean {
		return this.id !== null;
	}

	private element(): Stroke | null {
		return (this.id && this.board.get(this.id)) || null;
	}

	/** The selected point or segment, if it is still there. */
	get selected(): Mark | null {
		const el = this.element();
		return el
			? (marksOf(el).find((m) => m.id === this.selectedId) ?? null)
			: null;
	}

	enter(id: string): boolean {
		const el = this.board.get(id);
		if (!el || !figureOf(el)) return false;
		this.id = id;
		this.tool = "draw";
		this.measures = false;
		this.forget();
		this.selectedId = null;
		this.gesture = null;
		this.hover = null;
		this.refresh();
		return true;
	}

	/** Begins the mode on the topmost figure under a (double-clicked) screen position. */
	enterAt(clientX: number, clientY: number): boolean {
		const p = this.viewport.toWorld(clientX, clientY);
		const reach = radiusFor("mouse") / this.viewport.scale;
		const el = this.board
			.queryPoint(p[0], p[1], reach)
			.filter((s) => snapAt(s, p, reach))
			.at(-1);
		return !!el && this.enter(el.id);
	}

	exit(): void {
		if (!this.id) return;
		this.id = null;
		this.selectedId = null;
		this.gesture = null;
		this.hover = null;
		this.host.overlay(null);
		this.host.changed();
	}

	setTool(tool: FigureTool): void {
		this.tool = tool;
		this.gesture = null;
		this.forget();
		if (tool !== "draw" && tool !== "move") this.selectedId = null;
		this.refresh();
	}

	toggleMeasures(): void {
		this.measures = !this.measures;
		this.refresh();
	}

	private forget(): void {
		this.places = [];
		this.lines = [];
		this.ats = [];
		this.wrong = "";
	}

	/** The ready constructions the figure offers. */
	get tools(): ConName[] {
		const el = this.element();
		return el ? toolsFor(el) : [];
	}

	/** A line of what to do with the tool in hand. */
	get hint(): string {
		if (this.wrong) return this.wrong;
		switch (this.tool) {
			case "draw":
				return "Dotknij, aby postawić punkt. Przeciągnij, aby połączyć.";
			case "move":
				return "Przeciągnij punkt, aby go przesunąć";
			case "angle":
				return this.lines.length
					? "Kąt: dotknij drugiego boku lub odcinka"
					: `Kąt: dotknij ramienia, wierzchołka i drugiego ramienia (${this.places.length + 1}/3) albo dwóch boków`;
			case "tick":
				return "Dotknij boku lub odcinka: jedna, dwie, trzy kreski";
			default: {
				const c = CONSTRUCTIONS[this.tool];
				return `${c.label}: ${c.picks[this.ats.length]?.[1] ?? ""}`;
			}
		}
	}

	private refresh(): void {
		if (this.id) this.host.overlay((ctx) => this.paint(ctx));
		this.host.changed();
	}

	private newId = (): string =>
		`k${Date.now().toString(36)}${(this.nid++).toString(36)}`;

	private commit(marks: Mark[]): void {
		const el = this.element();
		if (!el) return;
		const { marks: _, ...rest } = el;
		this.board.updateMany(this.host.authorId, [
			marks.length ? { ...rest, marks } : rest,
		]);
		this.host.redraw();
	}

	private at(e: FigureInput) {
		const p = this.viewport.toWorld(e.clientX, e.clientY);
		return { p, r: radiusFor(e.pointerType) / this.viewport.scale };
	}

	/** Whether a screen position is on the figure or on one of its marks. */
	private onFigure(el: Stroke, e: FigureInput): boolean {
		const { p, r } = this.at(e);
		return !!(snapAt(el, p, r) || markAt(el, p, r));
	}

	/** A short tap of a finger that does not draw: beside the figure it ends the mode. */
	fingerTap(e: FigureInput): void {
		const el = this.element();
		if (el && !this.fingerDraws && !this.onFigure(el, e)) this.exit();
	}

	// ---------- pointers ----------
	/** A pointer pressed; true when the mode took it. */
	down(e: FigureInput): boolean {
		const el = this.element();
		if (!el) return false;
		// The palm while the pen draws.
		if (this.gesture) return e.pointerType === "touch";
		if (e.pointerType === "touch" && !this.fingerDraws) return false;
		if ((e.button ?? 0) !== 0) return false;
		const { p, r } = this.at(e);
		const from = snapAt(el, p, r);
		const hit = markAt(el, p, r);
		if (!from && !hit) {
			this.exit();
			return false;
		}
		this.gesture = {
			pointerId: e.pointerId,
			type: e.pointerType,
			client: [e.clientX, e.clientY],
			moved: false,
			from,
			hit,
			to: null,
		};
		this.hover = from;
		this.refresh();
		return true;
	}

	/** A pointer moved: true when it belongs to the mode. A hover shows where a press would snap. */
	move(e: FigureInput): boolean {
		const el = this.element();
		if (!el) return false;
		const g = this.gesture;
		const { p, r } = this.at(e);
		if (!g) {
			if (e.pointerType === "touch") return false;
			const had = this.hover;
			this.hover = snapAt(el, p, r);
			if (had || this.hover) this.host.overlay((ctx) => this.paint(ctx));
			return false;
		}
		if (e.pointerId !== g.pointerId) return e.pointerType === "touch";
		g.moved ||=
			Math.hypot(e.clientX - g.client[0], e.clientY - g.client[1]) > SLOP;
		if (!g.moved) return true;
		const point = this.movable(el, g);
		if (point) {
			const others = marksOf(el).filter((m) => m.id !== point);
			const to = snapAt({ ...el, marks: others }, p, r);
			// A moved point stays a point on a side, an arc or inside; one that holds a diameter
			// or a tangent stays on the arc.
			const arc = this.holdsArc(el, point);
			if (
				to &&
				("e" in to.on || (!arc && "in" in to.on)) &&
				(!arc ||
					figureOf(el)?.edges[(to.on as { e: number }).e]?.straight === false)
			)
				g.to = to;
		} else g.to = snapAt(el, p, r);
		this.hover = g.to;
		this.host.overlay((ctx) => this.paint(ctx));
		return true;
	}

	/** The point that a drag of this press moves, with the tool Przesuń. */
	private movable(el: Stroke, g: Gesture): string | null {
		if (this.tool !== "move") return null;
		const m = marksOf(el).find((x) => x.id === g.hit);
		return m?.kind === "pt" && ("e" in m.on || "in" in m.on) ? m.id : null;
	}

	/** Whether other places are worked out from this one as from a place of an arc. */
	private holdsArc(el: Stroke, id: string): boolean {
		return marksOf(el).some(
			(m) =>
				m.kind === "pt" &&
				(("opp" in m.on && m.on.opp === id) ||
					("tan" in m.on && m.on.tan[0] === id)),
		);
	}

	/** A tap with the tool of angles, of equal marks or of a ready construction. */
	private picked(el: Stroke, e: FigureInput): void {
		const { p, r } = this.at(e);
		this.wrong = "";
		if (this.tool === "tick") this.finish(tickAt(el, p, r, this.newId));
		else if (this.tool === "angle") this.pickAngle(el, p, r);
		else if (this.tool !== "draw" && this.tool !== "move") {
			const ats = [...this.ats, p];
			const built = construct(el, this.tool, ats, r, this.newId, this.color);
			if ("error" in built) this.wrong = built.error;
			else if ("more" in built) this.ats = ats;
			else this.finish(built);
		}
	}

	/** Three places, or two sides or segments with a shared end. */
	private pickAngle(el: Stroke, p: Vec, r: number): void {
		const t = snapAt(el, p, r);
		const point = t && (t.ref !== undefined || "x" in t.on);
		const line = point ? null : lineAt(el, p, r);
		if (line && !this.places.length) {
			const first = this.lines[0];
			if (!first) {
				this.lines = [line];
				return;
			}
			const done = angleFromLines(el, first, line, this.newId, this.color);
			if (done) this.finish(done);
			else this.wrong = "Te linie nie mają wspólnego końca: dotknij innej";
			return;
		}
		if (!t) return;
		this.lines = [];
		this.places = [...this.places, t];
		if (this.places.length < 3) return;
		const done = angleFromPlaces(el, this.places, this.newId, this.color);
		if (done) this.finish(done);
		else {
			this.places = [];
			this.wrong = "Taki kąt już jest albo punkty się pokrywają";
		}
	}

	private finish(done: Done | null): void {
		this.forget();
		if (!done) return;
		this.selectedId = done.id || null;
		this.commit(done.marks);
	}

	up(e: FigureInput): boolean {
		const g = this.gesture;
		const el = this.element();
		if (!g || !el || e.pointerId !== g.pointerId) return false;
		this.gesture = null;
		if (g.type === "touch") this.hover = null;
		if (this.tool !== "draw" && this.tool !== "move") this.picked(el, e);
		else if (!g.moved) this.tapped(el, g);
		else if (this.tool === "move") {
			const point = this.movable(el, g);
			const to = g.to;
			if (point && to) {
				this.selectedId = point;
				this.commit(
					marksOf(el).map((m) =>
						m.id === point && m.kind === "pt" ? { ...m, on: to.on } : m,
					),
				);
			}
		} else if (g.from && g.to) {
			const r = addSegment(el, g.from, g.to, this.newId, this.color);
			if (r) {
				this.selectedId = r.id;
				this.commit(r.marks);
			}
		}
		this.refresh();
		return true;
	}

	cancel(e: FigureInput): boolean {
		if (this.gesture?.pointerId !== e.pointerId) return false;
		this.gesture = null;
		this.hover = null;
		this.refresh();
		return true;
	}

	private tapped(el: Stroke, g: Gesture): void {
		if (g.hit || this.tool === "move" || !g.from) {
			this.selectedId = g.hit;
			return;
		}
		const { ref, on } = g.from;
		// A corner or the centre that has its letter already is selected.
		const letter = marksOf(el).find(
			(m) =>
				m.id === ref ||
				(m.kind === "pt" &&
					(("v" in on && "v" in m.on && m.on.v === on.v) ||
						("o" in on && "o" in m.on))),
		);
		if (letter) {
			this.selectedId = letter.id;
			return;
		}
		const r = placePoint(el, on, this.newId, this.color);
		if (!r) return;
		this.selectedId = r.id;
		this.commit(r.marks);
	}

	// ---------- the strip ----------
	labels(): void {
		const el = this.element();
		if (!el) return;
		const marks = labelVertices(el, this.newId);
		if (JSON.stringify(marks) !== JSON.stringify(marksOf(el)))
			this.commit(marks);
		this.refresh();
	}

	rename(text: string): void {
		const el = this.element();
		const m = this.selected;
		if (!el || !m) return;
		this.commit(renameMark(marksOf(el), m.id, text));
		this.refresh();
	}

	remove(): void {
		const el = this.element();
		const m = this.selected;
		if (!el || !m) return;
		this.selectedId = null;
		this.commit(removeMark(marksOf(el), m.id));
		this.refresh();
	}

	/** The colour of the next segment, and of what is selected. */
	setColor(color: string): void {
		this.color = color;
		this.change((m) => ({ ...m, color }));
	}

	toggleDouble(): void {
		this.change((m) => (m.kind === "ang" ? { ...m, double: !m.double } : m));
	}

	toggleDash(): void {
		this.change((m) => (m.kind === "seg" ? { ...m, dashed: !m.dashed } : m));
	}

	private change(f: (m: Mark) => Mark): void {
		const el = this.element();
		const id = this.selected?.id;
		if (el && id) this.commit(marksOf(el).map((m) => (m.id === id ? f(m) : m)));
		this.refresh();
	}

	/** The keys of the mode; true when one was taken (so Delete never takes the figure). */
	key(key: string): boolean {
		if (!this.id) return false;
		if (key === "Escape") this.exit();
		else if (key === "Delete" || key === "Backspace") this.remove();
		else return false;
		return true;
	}

	// ---------- what is drawn over the board ----------
	private paint(ctx: CanvasRenderingContext2D): void {
		const el = this.element();
		const fig = el && figureOf(el);
		if (!el || !fig) return;
		const unit = 1 / this.viewport.scale;
		const accent = this.host.accent();
		const circle = ([x, y]: Vec, r: number) => {
			ctx.beginPath();
			ctx.arc(x, y, r * unit, 0, 2 * Math.PI);
		};
		const ring = (at: Vec, r: number, width = 1.5) => {
			circle(at, r);
			ctx.lineWidth = width * unit;
			ctx.stroke();
		};
		const disc = (at: Vec, r: number) => {
			circle(at, r);
			ctx.fill();
		};
		const line = (a: Vec, b: Vec, width: number) => {
			ctx.beginPath();
			ctx.moveTo(a[0], a[1]);
			ctx.lineTo(b[0], b[1]);
			ctx.lineWidth = width;
			ctx.stroke();
		};
		ctx.save();
		ctx.lineCap = "round";
		const paper = this.host.paper();
		const ink = this.host.ink();
		// The places to take, faint, as on a solid.
		if (this.tool !== "tick") {
			ctx.strokeStyle = ink;
			ctx.globalAlpha = 0.45;
			ctx.fillStyle = paper;
			const { points: dots, segments: lines } = layoutOf(el);
			// A point shows its own dot, and a ring would cover the strokes of equal lengths.
			const taken: Vec[] = [
				...dots.filter((q) => !q.fixed).map((q) => q.pos),
				...lines
					.filter((s) => s.ticks)
					.map((s): Vec => [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]),
			];
			for (const p of snapPlaces(el)) {
				if (taken.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1))
					continue;
				disc(p, 3);
				ring(p, 3, 1.2);
			}
			ctx.globalAlpha = 1;
		}
		ctx.strokeStyle = accent;
		ctx.fillStyle = accent;
		const { points, segments, angles } = layoutOf(el);
		const sel = this.selectedId;
		ctx.globalAlpha = 0.25;
		for (const s of segments) if (s.id === sel) line(s.a, s.b, 10 * unit);
		for (const q of points) if (q.id === sel) disc(q.pos, 12);
		for (const a of angles)
			if (a.id === sel) {
				ctx.beginPath();
				ctx.arc(a.at[0], a.at[1], a.r, a.from, a.from + a.sweep, a.sweep < 0);
				ctx.lineWidth = 10 * unit;
				ctx.stroke();
			}
		ctx.globalAlpha = 1;
		const g = this.gesture;
		if (g?.moved && g.to && g.from && this.tool === "draw") {
			ctx.strokeStyle = this.color;
			line(g.from.pos, g.to.pos, Math.max(2, el.size * 0.75));
			ctx.strokeStyle = accent;
		}
		/** A ringed place, softly filled: touched already, or under the pen. */
		const mark = (at: Vec, r: number) => {
			ctx.fillStyle = ctx.strokeStyle = accent;
			ctx.globalAlpha = 0.13;
			disc(at, r);
			ctx.globalAlpha = 1;
			ring(at, r, 2);
		};
		// What was touched so far for an angle or a construction.
		for (const t of this.places) mark(t.pos, 9);
		for (const at of this.ats) mark(at, 9);
		for (const l of this.lines) {
			const probe = layoutOf({
				...el,
				marks: [...marksOf(el), { id: "picked", kind: "seg", ...l }],
			});
			const s = probe.segments.at(-1);
			if (s) {
				ctx.strokeStyle = accent;
				ctx.globalAlpha = 0.35;
				line(s.a, s.b, 8 * unit);
				ctx.globalAlpha = 1;
			}
		}
		/** A word on the paper, readable over lines and the grid. */
		const word = (text: string, [x, y]: Vec, color: string) => {
			ctx.lineJoin = "round";
			ctx.lineWidth = 3.5 * unit;
			ctx.strokeStyle = paper;
			ctx.strokeText(text, x, y);
			ctx.fillStyle = color;
			ctx.fillText(text, x, y);
		};
		if (this.measures) {
			ctx.font = `600 ${12 * unit}px ${this.host.font}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			for (const m of measuresOf(el)) word(m.text, m.pos, accent);
		}
		// Equal marks go to the middle of a line: a ring where it is aimed at would hide them.
		const h = this.tool === "tick" ? null : this.hover;
		if (h) {
			mark(h.pos, 9);
			const text = tipOf(el, h);
			ctx.font = `500 ${12 * unit}px ${this.host.font}`;
			const w = ctx.measureText(text).width + 14 * unit;
			// To the left of its place at the right edge of the window.
			const [sx] = this.viewport.toScreen(h.pos[0], h.pos[1]);
			const room = sx + 22 + w / unit < innerWidth;
			const x = room ? h.pos[0] + 14 * unit : h.pos[0] - 14 * unit - w;
			const y = h.pos[1] - 34 * unit;
			ctx.beginPath();
			if (typeof ctx.roundRect === "function")
				ctx.roundRect(x, y, w, 22 * unit, 7 * unit);
			else ctx.rect(x, y, w, 22 * unit);
			ctx.fillStyle = paper;
			ctx.fill();
			ctx.strokeStyle = accent;
			ctx.lineWidth = unit;
			ctx.stroke();
			ctx.fillStyle = ink;
			ctx.textAlign = "left";
			ctx.textBaseline = "middle";
			ctx.fillText(text, x + 7 * unit, y + 11.5 * unit);
		}
		ctx.restore();
	}
}
