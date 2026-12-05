/**
 * The mode of drawing on a flat figure (R-158, ADR 0056): local, like turning a 3D sheet. A drag
 * from one place of the figure to another is a segment, a tap puts a point or selects what is
 * there. Each finished change is one change of the element, an undo step, seen by everyone.
 */
import type { Board, Stroke } from "./board";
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
	type Target,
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
}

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
	tool: "draw" | "move" = "draw";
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

	setTool(tool: "draw" | "move"): void {
		this.tool = tool;
		this.gesture = null;
		this.refresh();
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
			// A moved point stays a point: it does not turn into a letter of a corner.
			if (to && !("v" in to.on) && !("o" in to.on)) g.to = to;
		} else g.to = snapAt(el, p, r);
		this.hover = g.to;
		this.host.overlay((ctx) => this.paint(ctx));
		return true;
	}

	/** The point that a drag of this press moves, with the tool Przesuń. */
	private movable(el: Stroke, g: Gesture): string | null {
		if (this.tool !== "move") return null;
		const m = marksOf(el).find((x) => x.id === g.hit);
		return m?.kind === "pt" && !("v" in m.on) && !("o" in m.on) ? m.id : null;
	}

	up(e: FigureInput): boolean {
		const g = this.gesture;
		const el = this.element();
		if (!g || !el || e.pointerId !== g.pointerId) return false;
		this.gesture = null;
		if (g.type === "touch") this.hover = null;
		if (!g.moved) this.tapped(el, g);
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
		const r = placePoint(el, on, this.newId);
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
		ctx.strokeStyle = accent;
		ctx.fillStyle = accent;
		ctx.lineCap = "round";
		// The places that can be joined: corners and the centre.
		const corners = fig.corners.map((_, i) => ({ v: i }));
		const places = fig.centre ? [...corners, { o: 1 as const }] : corners;
		const probe = layoutOf({
			...el,
			marks: places.map((on, i) => ({
				id: `place${i}`,
				kind: "pt" as const,
				on,
				name: "",
			})),
		});
		for (const q of probe.points) {
			ctx.fillStyle = "#fff";
			disc(q.pos, 4.5);
			ring(q.pos, 4.5, 2);
		}
		ctx.fillStyle = accent;
		const { points, segments } = layoutOf(el);
		const sel = this.selectedId;
		ctx.globalAlpha = 0.25;
		for (const s of segments) if (s.id === sel) line(s.a, s.b, 10 * unit);
		for (const q of points) if (q.id === sel) disc(q.pos, 12);
		ctx.globalAlpha = 1;
		const g = this.gesture;
		if (g?.moved && g.to && g.from && this.tool === "draw") {
			ctx.strokeStyle = this.color;
			line(g.from.pos, g.to.pos, Math.max(2, el.size * 0.75));
			ctx.strokeStyle = accent;
		}
		const h = this.hover;
		if (h) {
			ring(h.pos, 7, 2);
			if (h.ratio) {
				ctx.font = `${13 * unit}px sans-serif`;
				ctx.textAlign = "left";
				ctx.textBaseline = "bottom";
				ctx.fillStyle = accent;
				ctx.fillText(h.ratio, h.pos[0] + 12 * unit, h.pos[1] - 8 * unit);
			}
		}
		ctx.restore();
	}
}
