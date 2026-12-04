import type { Board, Stroke } from "./board";
import { partsOf } from "./shape-parts";
import { type SpaceSolid, solidOf, type V3 } from "./space";
import type { BuildHost } from "./space-build";
import * as K from "./space-cons";
import type { OrbitInput, SpaceOrbit } from "./space-orbit";
import { canFree, dragHandle, type Handle, handlesOf } from "./space-shape";
import { centerOf } from "./transform";
import type { Viewport } from "./viewport";

/** How far a press reaches to grab a handle, in screen px: a finger is the least exact. */
const reachFor = (type: string) =>
	type === "touch" ? 30 : type === "pen" ? 22 : 16;
/** How far the snapping of a handle reaches, in screen px. */
const SNAP_PX = 14;
/** How often a shape being dragged is sent to the others: about 12 times a second (ADR 0039). */
const SEND_MS = 80;

/**
 * The mode "Kształt" of the sheet being turned (R-134, ADR 0039): handles on the solid; a drag of
 * one changes it, a drag anywhere else turns it as before. Shown here on the live layer while it is
 * dragged and sent to the others now and then; let go, it is one change, one undo step.
 */
export class SpaceReshape {
	on = false;
	/** The switch "Prawidłowa": the handles set the sizes; off, the apex and the corners move. */
	regular = true;
	private hover: string | null = null;
	private drag: {
		pointerId: number;
		id: string;
		/** The eye at the press: the ray of the pointer is taken in it while the solid changes. */
		eye: K.Eye;
		el: Stroke;
		solid: SpaceSolid;
		label: string;
		right?: [V3, V3, V3];
		moved: boolean;
		sent: number;
		/** A version waiting for its turn to be sent. */
		due: ReturnType<typeof setTimeout> | null;
	} | null = null;

	constructor(
		private board: Board,
		private viewport: Viewport,
		private orbit: SpaceOrbit,
		private host: BuildHost,
		private now: () => number = () => performance.now(),
	) {}

	setOn(on: boolean): void {
		this.on = on;
		this.dropDrag();
		this.hover = null;
		this.refresh();
	}

	/** The mode of turning ended: nothing is left half done. */
	reset(): void {
		this.on = false;
		this.dropDrag();
		this.hover = null;
		this.host.overlay(null);
	}

	/** Whether the sheet's solid has a shape of its own (it is no longer regular). */
	edited(): boolean {
		const el = this.sheet();
		return !!(el && solidOf(el).shape);
	}

	/** The switch as shown: a changed solid is not regular. */
	isRegular(): boolean {
		return this.regular && !this.edited();
	}

	/** Whether the solid has a free shape at all (the switch means nothing otherwise). */
	canFree(): boolean {
		const el = this.sheet();
		return !!el && canFree(solidOf(el));
	}

	/** The switch "Prawidłowa": on, a changed solid becomes regular again (one undo step). */
	setRegular(on: boolean): void {
		this.regular = on;
		if (on) this.restore();
		this.refresh();
	}

	/** Back to the regular solid of the last sizes: the shape of its own is dropped. */
	restore(): void {
		const el = this.sheet();
		if (!el) return;
		const s = solidOf(el);
		if (!s.shape) return;
		const { shape: _, ...regular } = s;
		this.commit(el, regular);
	}

	hint(): { text: string; warn: boolean } {
		if (!this.on) return { text: "", warn: false };
		const d = this.drag;
		if (d)
			return {
				text: d.label
					? `${d.label}. Puść, żeby zostawić.`
					: "Puść, żeby zostawić.",
				warn: false,
			};
		const el = this.sheet();
		const free = !this.isRegular() && !!el && canFree(solidOf(el));
		return {
			text: free
				? "Przeciągnij wierzchołek ostrosłupa nad podstawą albo róg podstawy po podłodze; ściany zostają płaskie. Poza uchwytem przeciąganie obraca bryłę."
				: "Przeciągnij uchwyt: wysokość, krawędź albo promień, co pół kratki. Poza uchwytem przeciąganie obraca bryłę.",
			warn: false,
		};
	}

	// ---------- where things are ----------
	private sheet(): Stroke | null {
		const el = this.orbit.id ? this.board.get(this.orbit.id) : undefined;
		return el?.kind === "space" ? el : null;
	}

	private frame() {
		const stored = this.sheet();
		const el =
			stored && this.drag ? { ...stored, solids: [this.drag.solid] } : stored;
		const box = el && partsOf(el)?.plane;
		if (!el || !box) return null;
		const solid = solidOf(el);
		const c = K.ctxOf(solid, K.consOf(el));
		const eye = K.eyeOf(this.orbit.cam, box, c.g);
		return {
			el,
			box,
			solid,
			eye,
			unit: 1 / this.viewport.scale,
			k: Math.min(box.w, box.h) / 480,
		};
	}

	private handles(F: NonNullable<ReturnType<SpaceReshape["frame"]>>) {
		const c = K.ctxOf(F.solid, []);
		return handlesOf(F.solid, this.isRegular(), F.eye.view.d).map((h) => {
			const [x, y] = F.eye.view.proj(h.P);
			return { ...h, x, y, seen: K.seen(c, F.eye, h.P) };
		});
	}

	/** A screen point in the sheet's own frame: board units with the sheet's turn undone. */
	private toSheet(el: Stroke, cx: number, cy: number): [number, number] {
		const [wx, wy] = this.viewport.toWorld(cx, cy);
		const r = el.rot ?? 0;
		if (!r) return [wx, wy];
		const [ox, oy] = centerOf(el);
		const dx = wx - ox;
		const dy = wy - oy;
		return [
			ox + dx * Math.cos(-r) - dy * Math.sin(-r),
			oy + dx * Math.sin(-r) + dy * Math.cos(-r),
		];
	}

	private grabAt(
		F: NonNullable<ReturnType<SpaceReshape["frame"]>>,
		x: number,
		y: number,
		type: string,
	): (Handle & { x: number; y: number }) | null {
		let best: (Handle & { x: number; y: number }) | null = null;
		let bd = reachFor(type) * F.unit;
		for (const h of this.handles(F)) {
			// A handle seen wins over one hidden at the same place.
			const d = Math.hypot(h.x - x, h.y - y) + (h.seen ? 0 : 4 * F.unit);
			if (d < bd) {
				bd = d;
				best = h;
			}
		}
		return best;
	}

	// ---------- pointers ----------
	/** A pointer pressed in the turning mode; true when it took a handle. */
	down(e: OrbitInput): boolean {
		if (!this.on || !this.orbit.active) return false;
		if (this.drag) return true; // one handle at a time
		if ((e.button ?? 0) !== 0 || e.shiftKey) return false;
		const F = this.frame();
		if (!F) return false;
		const [x, y] = this.toSheet(F.el, e.clientX, e.clientY);
		const h = this.grabAt(F, x, y, e.pointerType);
		if (!h) return false;
		this.hover = null;
		this.drag = {
			pointerId: e.pointerId,
			id: h.id,
			eye: F.eye,
			el: F.el,
			solid: F.solid,
			label: "",
			moved: false,
			sent: 0,
			due: null,
		};
		this.refresh();
		return true;
	}

	move(e: OrbitInput & { buttons?: number }): boolean {
		const d = this.drag;
		if (d) {
			if (e.pointerId !== d.pointerId) return true;
			const [x, y] = this.toSheet(d.el, e.clientX, e.clientY);
			const tol = SNAP_PX / this.viewport.scale / d.eye.view.scale;
			const r = dragHandle(
				solidOf(d.el),
				d.id,
				this.isRegular(),
				d.eye.ray(x, y),
				tol,
			);
			if (r) {
				d.solid = r.solid;
				d.label = r.label;
				d.right = r.right;
				d.moved = true;
				const next = { ...d.el, solids: [r.solid] };
				this.host.draft(next);
				this.send(next);
			}
			this.refresh();
			return true;
		}
		if (
			!this.on ||
			!this.orbit.active ||
			e.buttons ||
			e.pointerType === "touch"
		)
			return false;
		const F = this.frame();
		if (!F) return false;
		const [x, y] = this.toSheet(F.el, e.clientX, e.clientY);
		const was = this.hover;
		this.hover = this.grabAt(F, x, y, e.pointerType)?.id ?? null;
		if (was !== this.hover) this.refresh();
		return false;
	}

	up(e: OrbitInput): boolean {
		const d = this.drag;
		if (!d || e.pointerId !== d.pointerId) return false;
		if (d.due) clearTimeout(d.due);
		this.drag = null;
		// Let go: stored as one change (sent to everyone), then the stored sheet is shown again.
		if (d.moved) this.commit(d.el, d.solid, d.el);
		this.host.draft(null);
		this.refresh();
		return true;
	}

	cancel(e: OrbitInput): boolean {
		if (!this.drag || e.pointerId !== this.drag.pointerId) return false;
		this.dropDrag();
		this.refresh();
		return true;
	}

	private dropDrag(): void {
		const d = this.drag;
		if (!d) return;
		if (d.due) clearTimeout(d.due);
		this.drag = null;
		// The others were shown a shape that is not kept: they get the stored one back.
		if (d.sent) {
			const el = this.sheet();
			if (el) this.board.sendLive({ ...el, solids: d.el.solids });
		}
		this.host.draft(null);
	}

	/** A version sent to the others, at most every SEND_MS; the last one waits for its turn. */
	private send(next: Stroke): void {
		const d = this.drag;
		if (!d) return;
		if (d.due) clearTimeout(d.due);
		d.due = null;
		const wait = d.sent + SEND_MS - this.now();
		if (wait <= 0) {
			d.sent = this.now();
			this.board.sendLive(next);
			return;
		}
		d.due = setTimeout(() => {
			if (this.drag !== d) return;
			d.due = null;
			d.sent = this.now();
			this.board.sendLive(next);
		}, wait);
	}

	/**
	 * One change of the solid. After a drag, `from` is the sheet when it began: the echoes of the
	 * versions sent live may stand on the board by now, and undoing must go back to the start.
	 */
	private commit(el: Stroke, solid: SpaceSolid, from?: Stroke): void {
		const stored = this.board.get(el.id);
		if (!stored) return;
		const next = { ...stored, solids: [solid] };
		const done = from
			? this.board.endLive(
					this.host.authorId,
					{ ...stored, solids: from.solids },
					next,
				)
			: this.board.updateElement(this.host.authorId, next);
		if (done) this.host.redraw();
	}

	private refresh(): void {
		this.host.overlay(
			this.on && this.orbit.active ? (ctx) => this.paint(ctx) : null,
		);
		this.host.changed();
	}

	// ---------- the overlay ----------
	private paint(ctx: CanvasRenderingContext2D): void {
		const F = this.frame();
		if (!F || !this.on) return;
		const { el, unit } = F;
		const accent = this.host.accent();
		const paper = this.host.paper();
		ctx.save();
		const r = el.rot ?? 0;
		if (r) {
			const [cx, cy] = centerOf(el);
			ctx.translate(cx, cy);
			ctx.rotate(r);
			ctx.translate(-cx, -cy);
		}
		const b = F.box;
		ctx.beginPath();
		ctx.rect(b.x0, b.y0, b.w, b.h);
		ctx.clip();
		const d = this.drag;
		// A right angle just taken at a corner: its mark, as on a drawing.
		if (d?.right) {
			const [A, V, B] = d.right.map((P) => F.eye.view.proj(P));
			const s = 12 * unit;
			const u = norm2(A[0] - V[0], A[1] - V[1]);
			const w = norm2(B[0] - V[0], B[1] - V[1]);
			ctx.strokeStyle = accent;
			ctx.lineWidth = 1.8 * unit;
			ctx.beginPath();
			ctx.moveTo(V[0] + u[0] * s, V[1] + u[1] * s);
			ctx.lineTo(V[0] + (u[0] + w[0]) * s, V[1] + (u[1] + w[1]) * s);
			ctx.lineTo(V[0] + w[0] * s, V[1] + w[1] * s);
			ctx.stroke();
		}
		let active: { x: number; y: number } | null = null;
		for (const h of this.handles(F)) {
			const strong = h.id === d?.id || h.id === this.hover;
			if (h.id === d?.id) active = h;
			const s = (strong ? 7 : 5.5) * unit;
			ctx.globalAlpha = h.seen || strong ? 1 : 0.5;
			ctx.fillStyle = strong ? accent : paper;
			ctx.strokeStyle = accent;
			ctx.lineWidth = 2 * unit;
			ctx.beginPath();
			ctx.rect(h.x - s, h.y - s, 2 * s, 2 * s);
			ctx.fill();
			ctx.stroke();
		}
		ctx.globalAlpha = 1;
		if (d && active && d.label) {
			ctx.font = `500 ${13 * unit}px ${this.host.font}`;
			const w = ctx.measureText(d.label).width + 16 * unit;
			const tx = active.x + 16 * unit;
			const ty = active.y - 38 * unit;
			ctx.fillStyle = paper;
			ctx.strokeStyle = accent;
			ctx.lineWidth = unit;
			ctx.beginPath();
			if (typeof ctx.roundRect === "function")
				ctx.roundRect(tx, ty, w, 26 * unit, 8 * unit);
			else ctx.rect(tx, ty, w, 26 * unit);
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = this.host.ink();
			ctx.textAlign = "left";
			ctx.textBaseline = "middle";
			ctx.fillText(d.label, tx + 8 * unit, ty + 13 * unit);
		}
		ctx.restore();
	}
}

const norm2 = (x: number, y: number): [number, number] => {
	const l = Math.hypot(x, y) || 1;
	return [x / l, y / l];
};
