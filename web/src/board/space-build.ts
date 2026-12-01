import type { Board, Stroke } from "./board";
import { partsOf } from "./shape-parts";
import {
	defaultSolid,
	type SpaceCam,
	type SpaceKind,
	type SpaceSolid,
	solidOf,
	type V3,
} from "./space";
import * as K from "./space-cons";
import { drawCons } from "./space-draw";
import type { OrbitInput, SpaceOrbit } from "./space-orbit";
import { centerOf } from "./transform";
import type { Viewport } from "./viewport";

/** The tools of the constructions on a 3D sheet (R-133, a prototype for now). */
export type BuildTool =
	| "move"
	| "pt"
	| "seg"
	| "ang"
	| "lp"
	| "dih"
	| "poly"
	| "cut"
	| "erase";
export const BUILD_TOOLS: { t: BuildTool; label: string }[] = [
	{ t: "move", label: "Przesuń" },
	{ t: "seg", label: "Odcinek" },
	{ t: "pt", label: "Punkt" },
	{ t: "ang", label: "Kąt" },
	{ t: "lp", label: "Nachylenie" },
	{ t: "dih", label: "Dwuścienny" },
	{ t: "poly", label: "Wielokąt" },
	{ t: "cut", label: "Przekrój" },
	{ t: "erase", label: "Gumka" },
];
export const BUILD_COLORS = [
	"#d6455d",
	"#1f9d6b",
	"#e07a1f",
	"#7a4fd6",
	"#2b59c3",
];
const SNAPPING: BuildTool[] = ["pt", "seg", "ang", "poly", "cut"];
/** How far a press reaches to snap, in screen px: a finger is the least exact. */
const radiusFor = (type: string) =>
	type === "touch" ? 26 : type === "pen" ? 20 : 15;
const near = (a: V3, b: V3) =>
	Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6;
/** The tools whose press on a point of the user grabs it, to drag it along what it lies on. */
const GRABBING: BuildTool[] = ["move", "pt"];
/** How long a tap at the same place keeps choosing the face behind (ms). */
const CYCLE_MS = 6000;

export interface BuildHost {
	/** Sets what the live layer draws over the sheet (null: nothing); asks for a repaint. */
	overlay(fn: ((ctx: CanvasRenderingContext2D) => void) | null): void;
	/** The tool, the hint or the choices changed: the strip is shown again. */
	changed(): void;
	/** The sheet was changed here: the board layer is painted again at once. */
	redraw(): void;
	/** Shows a version of the sheet not stored yet (a point being dragged); null: the stored one. */
	draft(el: Stroke | null): void;
	authorId: string;
	accent: () => string;
	paper: () => string;
	ink: () => string;
	font: string;
}

interface BuildStroke {
	id: number;
	type: string;
	/** In the sheet's own frame (board units, the sheet's turn undone). */
	pts: [number, number][];
	client: [number, number][];
	start: K.Pick | null;
	end: K.Pick | null;
	erase: Set<string>;
}

/**
 * Drawing constructions on the sheet being turned (R-133, ADR 0038): the pen constructs, the
 * finger turns. A stroke from one place of the solid to another becomes an exact segment; each
 * finished construction is one change of the element, an undo step, seen by everyone.
 */
export class SpaceBuild {
	tool: BuildTool | null = null;
	color = BUILD_COLORS[0];
	values = false;
	fingerDraws = false;
	private stroke: BuildStroke | null = null;
	private hover: K.Pick | null = null;
	private pending: K.Pick[] = [];
	private pendingSeg: string | null = null;
	private pendingFace: number | null = null;
	private faceCycle: {
		x: number;
		y: number;
		t: number;
		hits: number[];
		idx: number;
		apply: (f: number) => void;
	} | null = null;
	private warn: { text: string; until: number } | null = null;
	private nid = 0;
	/** A point of the user being dragged: its constructions as they would be if let go now. */
	private drag: {
		pointerId: number;
		id: string;
		on: K.On;
		name: string;
		cons: K.Con[];
		moved: boolean;
	} | null = null;

	constructor(
		private board: Board,
		private viewport: Viewport,
		private orbit: SpaceOrbit,
		private host: BuildHost,
	) {}

	private newId(): string {
		return `k${Date.now().toString(36)}${(this.nid++).toString(36)}`;
	}

	setTool(t: BuildTool | null): void {
		this.tool = t;
		this.dropDrag();
		this.clearPending();
		this.hover = null;
		this.stroke = null;
		this.refresh();
	}

	/** The mode of turning ended: nothing is left half done. */
	reset(): void {
		this.tool = null;
		this.dropDrag();
		this.clearPending();
		this.stroke = null;
		this.hover = null;
		this.host.overlay(null);
	}

	private dropDrag(): void {
		if (!this.drag) return;
		this.drag = null;
		this.host.draft(null);
	}

	private clearPending(): void {
		this.pending = [];
		this.pendingSeg = null;
		this.pendingFace = null;
		this.faceCycle = null;
	}

	private refresh(): void {
		this.host.overlay(
			this.tool && this.orbit.active ? (ctx) => this.paint(ctx) : null,
		);
		this.host.changed();
	}

	private say(text: string): void {
		this.warn = { text, until: Date.now() + 3200 };
		this.host.changed();
		setTimeout(() => this.host.changed(), 3300);
	}

	// ---------- where things are ----------
	private sheet(): Stroke | null {
		const el = this.orbit.id ? this.board.get(this.orbit.id) : undefined;
		return el?.kind === "space" ? el : null;
	}

	private frame() {
		const stored = this.sheet();
		const el =
			stored && this.drag ? { ...stored, cons: this.drag.cons } : stored;
		const box = el && partsOf(el)?.plane;
		if (!el || !box) return null;
		const c = K.ctxOf(solidOf(el), K.consOf(el));
		const eye = K.eyeOf(this.orbit.cam, box, c.g);
		return {
			el,
			box,
			c,
			eye,
			k: Math.min(box.w, box.h) / 480,
			unit: 1 / this.viewport.scale,
		};
	}

	/** A screen point in the sheet's own frame: board units with the sheet's turn undone. */
	private toSheet(
		el: Stroke,
		clientX: number,
		clientY: number,
	): [number, number] {
		const [wx, wy] = this.viewport.toWorld(clientX, clientY);
		const r = el.rot ?? 0;
		if (!r) return [wx, wy];
		const [cx, cy] = centerOf(el);
		const dx = wx - cx;
		const dy = wy - cy;
		return [
			cx + dx * Math.cos(-r) - dy * Math.sin(-r),
			cy + dx * Math.sin(-r) + dy * Math.cos(-r),
		];
	}

	private onSolid(
		F: NonNullable<ReturnType<SpaceBuild["frame"]>>,
		x: number,
		y: number,
	): boolean {
		const { c, eye, k, unit } = F;
		return (
			!!K.snap(c, eye, x, y, 15 * unit, unit) ||
			K.facesAt(c, eye, x, y).length > 0 ||
			!!K.hitAt(
				K.drawingOf(c, eye, { values: false, k, ink: "#000" }),
				x,
				y,
				unit,
			) ||
			!!K.edgeAt(c, eye, x, y, 12 * unit)
		);
	}

	// ---------- pointers ----------
	/**
	 * A pointer pressed in the turning mode; true when a construction took it. A second finger
	 * while a finger draws gives both to turning: the first one is handed to the orbit here.
	 */
	down(e: OrbitInput): boolean {
		if (!this.tool || !this.orbit.active) return false;
		const s = this.stroke;
		if (s) {
			if (s.type === "pen" && e.pointerType === "touch") return true; // the palm while the pen draws
			if (s.type === "touch" && e.pointerType === "touch") {
				this.stroke = null;
				const [x, y] = s.client[s.client.length - 1];
				this.orbit.down({
					pointerId: s.id,
					pointerType: "touch",
					clientX: x,
					clientY: y,
				});
				this.refresh();
				return false;
			}
			return true;
		}
		if (this.drag) return true; // one point is dragged at a time
		const F = this.frame();
		if (!F) return false;
		const [x, y] = this.toSheet(F.el, e.clientX, e.clientY);
		const { box } = F;
		if (x < box.x0 || y < box.y0 || x > box.x0 + box.w || y > box.y0 + box.h)
			return false;
		if (GRABBING.includes(this.tool) && (e.button ?? 0) === 0 && !e.shiftKey) {
			const p = this.grabAt(F, x, y, e.pointerType);
			const pt = p && F.c.cons.find((k) => k.id === p.ref);
			if (pt?.kind === "pt") {
				this.hover = null;
				this.drag = {
					pointerId: e.pointerId,
					id: pt.id,
					on: pt.on,
					name: pt.name,
					cons: F.c.cons,
					moved: false,
				};
				this.refresh();
				return true;
			}
		}
		// Anywhere else Przesuń turns the solid.
		if (this.tool === "move") return false;
		const construct =
			(e.button ?? 0) === 0 &&
			!e.shiftKey &&
			(e.pointerType === "pen" ||
				(e.pointerType === "touch" &&
					this.fingerDraws &&
					!this.orbit.pressed) ||
				(e.pointerType === "mouse" && this.onSolid(F, x, y)));
		if (!construct) return false;
		this.hover = null;
		this.stroke = {
			id: e.pointerId,
			type: e.pointerType,
			pts: [[x, y]],
			client: [[e.clientX, e.clientY]],
			start: SNAPPING.includes(this.tool)
				? K.snap(F.c, F.eye, x, y, radiusFor(e.pointerType) * F.unit, F.unit)
				: null,
			end: null,
			erase: new Set(),
		};
		if (this.tool === "erase") this.eraseAt(F, x, y);
		this.refresh();
		return true;
	}

	/** A pointer moved: true when it draws a construction. A hover shows where a press would snap. */
	move(e: OrbitInput & { buttons?: number }): boolean {
		const d = this.drag;
		if (d) {
			if (e.pointerId !== d.pointerId) return true;
			const F = this.frame();
			if (!F) return true;
			const [x, y] = this.toSheet(F.el, e.clientX, e.clientY);
			const r = K.dragOn(F.c, F.eye, d.on, d.name, x, y, F.unit);
			if (r) {
				d.cons = d.cons.map((k) =>
					k.id === d.id && k.kind === "pt" ? { ...k, on: r.on } : k,
				);
				d.moved = true;
				const P = K.onPos(F.c, r.on);
				if (P) {
					const [sx, sy] = F.eye.view.proj(P);
					this.hover = { P, x: sx, y: sy, label: r.label, prio: 1, seen: true };
				}
				this.host.draft({ ...F.el, cons: d.cons });
			}
			this.refresh();
			return true;
		}
		const s = this.stroke;
		if (s && e.pointerId === s.id) {
			const F = this.frame();
			if (!F) return true;
			const [x, y] = this.toSheet(F.el, e.clientX, e.clientY);
			s.pts.push([x, y]);
			s.client.push([e.clientX, e.clientY]);
			if (this.tool && SNAPPING.includes(this.tool) && s.pts.length > 2)
				s.end = K.snap(F.c, F.eye, x, y, radiusFor(s.type) * F.unit, F.unit);
			if (this.tool === "erase") this.eraseAt(F, x, y);
			this.refresh();
			return true;
		}
		if (
			!s &&
			this.tool &&
			(SNAPPING.includes(this.tool) || this.tool === "move") &&
			!e.buttons &&
			e.pointerType !== "touch"
		) {
			const F = this.frame();
			if (!F) return false;
			const [x, y] = this.toSheet(F.el, e.clientX, e.clientY);
			const was = this.hover;
			// Over a point that can be grabbed, that is what it shows.
			const g = GRABBING.includes(this.tool)
				? this.grabAt(F, x, y, e.pointerType)
				: null;
			this.hover = g
				? { ...g, label: `Złap i przesuń ${g.label}` }
				: this.tool === "move"
					? null
					: K.snap(F.c, F.eye, x, y, radiusFor(e.pointerType) * F.unit, F.unit);
			if (was || this.hover) this.refresh();
		}
		return false;
	}

	up(e: OrbitInput): boolean {
		const d = this.drag;
		if (d && e.pointerId === d.pointerId) {
			this.drag = null;
			this.hover = null;
			// Let go: stored as one change, then the stored sheet is shown again.
			if (d.moved) this.commit(d.cons);
			this.host.draft(null);
			this.refresh();
			return true;
		}
		const s = this.stroke;
		if (!s || e.pointerId !== s.id) return false;
		this.stroke = null;
		this.finish(s);
		this.refresh();
		return true;
	}

	cancel(e: OrbitInput): boolean {
		if (this.drag && e.pointerId === this.drag.pointerId) {
			this.dropDrag();
			this.hover = null;
			this.refresh();
			return true;
		}
		const s = this.stroke;
		if (!s || e.pointerId !== s.id) return false;
		this.stroke = null;
		this.refresh();
		return true;
	}

	/** Esc first drops what is half chosen; true when it did. */
	key(k: string): boolean {
		if (
			k !== "Escape" ||
			(!this.pending.length && !this.pendingSeg && this.pendingFace === null)
		)
			return false;
		this.clearPending();
		this.refresh();
		return true;
	}

	// ---------- changes ----------
	private commit(cons: K.Con[], solid?: SpaceSolid): void {
		const el = this.sheet();
		if (!el) return;
		const next: Stroke = { ...el, cons };
		if (solid) next.solids = [solid];
		if (this.board.updateElement(this.host.authorId, next)) this.host.redraw();
	}

	private get cons(): K.Con[] {
		const el = this.sheet();
		return el ? K.consOf(el) : [];
	}

	/** The point of the user a press at (x, y) would grab, if any. */
	private grabAt(
		F: NonNullable<ReturnType<SpaceBuild["frame"]>>,
		x: number,
		y: number,
		type: string,
	): K.Pick | null {
		const R = radiusFor(type) * 1.2 * F.unit;
		let best: K.Pick | null = null;
		let bd = R;
		for (const p of K.candidates(F.c, F.eye)) {
			if (p.prio !== 1) continue;
			const d = Math.hypot(p.x - x, p.y - y) - (p.seen ? F.unit : 0);
			if (d < bd) {
				bd = d;
				best = p;
			}
		}
		return best;
	}

	private eraseAt(
		F: NonNullable<ReturnType<SpaceBuild["frame"]>>,
		x: number,
		y: number,
	): void {
		const s = this.stroke;
		if (!s) return;
		const D = K.drawingOf(F.c, F.eye, { values: false, k: F.k, ink: "#000" });
		const id = K.hitAt(D, x, y, F.unit);
		if (id) s.erase.add(id);
	}

	/** Picks as refs: new points are added one by one, so each gets its own letter. */
	private refsFor(picks: K.Pick[]): { refs: K.Ref[]; list: K.Con[] } {
		const el = this.sheet();
		const solid = el ? solidOf(el) : defaultSolid();
		const list = [...this.cons];
		const refs: K.Ref[] = [];
		for (const p of picks) {
			const r = K.refOf(K.ctxOf(solid, list), p, this.color, () =>
				this.newId(),
			);
			if (r.add) list.push(r.add);
			refs.push(r.ref);
		}
		return { refs, list };
	}

	private cycled(x: number, y: number, unit: number): boolean {
		const fc = this.faceCycle;
		if (
			!fc ||
			Math.hypot(fc.x - x, fc.y - y) > 18 * unit ||
			Date.now() - fc.t > CYCLE_MS ||
			fc.hits.length < 2
		)
			return false;
		fc.idx = (fc.idx + 1) % fc.hits.length;
		fc.t = Date.now();
		fc.apply(fc.hits[fc.idx]);
		return true;
	}

	private cycleFrom(
		x: number,
		y: number,
		hits: number[],
		apply: (f: number) => void,
	): void {
		this.faceCycle = { x, y, t: Date.now(), hits, idx: 0, apply };
	}

	private finish(s: BuildStroke): void {
		const F = this.frame();
		if (!F) return;
		const { c, eye, unit } = F;
		const [x0, y0] = s.pts[0];
		const [x1, y1] = s.pts[s.pts.length - 1];
		let path = 0;
		for (let i = 1; i < s.client.length; i++)
			path += Math.hypot(
				s.client[i][0] - s.client[i - 1][0],
				s.client[i][1] - s.client[i - 1][1],
			);
		const tap = path < 10;
		const R = radiusFor(s.type) * unit;
		const at = (x: number, y: number) => K.snap(c, eye, x, y, R, unit);
		const color = this.color;
		switch (this.tool) {
			case "pt": {
				const p = tap ? s.start : at(x1, y1);
				if (!p) this.say("Dotknij krawędzi albo ściany bryły.");
				else if (!p.on) this.say(`Tu już jest punkt ${p.label}.`);
				else this.commit(this.refsFor([p]).list);
				break;
			}
			case "seg": {
				if (tap) {
					const p = s.start;
					if (p?.on) this.commit(this.refsFor([p]).list);
					else if (p) this.say("Narysuj kreskę od tego punktu do drugiego.");
					else this.say("Dotknij krawędzi albo ściany bryły.");
					break;
				}
				const a = s.start;
				const b = at(x1, y1);
				if (!a || !b) {
					this.say(
						!a
							? "Początek kreski nie trafił w żaden punkt bryły."
							: "Koniec kreski nie trafił w żaden punkt bryły.",
					);
					break;
				}
				if (near(a.P, b.P)) {
					this.say("Oba końce kreski to ten sam punkt.");
					break;
				}
				const { refs, list } = this.refsFor([a, b]);
				if (
					list.some(
						(x) =>
							x.kind === "seg" &&
							((x.a === refs[0] && x.b === refs[1]) ||
								(x.a === refs[1] && x.b === refs[0])),
					)
				) {
					this.say("Ten odcinek już jest.");
					break;
				}
				list.push({
					id: this.newId(),
					color,
					kind: "seg",
					a: refs[0],
					b: refs[1],
				});
				this.commit(list);
				break;
			}
			case "ang": {
				let picks: (K.Pick | null)[];
				if (tap) {
					const p = at(x1, y1);
					if (!p) {
						this.say("Dotknij punktu bryły.");
						break;
					}
					this.pending.push(p);
					if (this.pending.length < 3) break;
					picks = this.pending;
					this.pending = [];
				} else {
					// A "V": from a point, through the angle's vertex, to a point.
					let far = 0;
					let corner: [number, number] = [x0, y0];
					const dx = x1 - x0;
					const dy = y1 - y0;
					const L = Math.hypot(dx, dy) || 1;
					for (const [x, y] of s.pts) {
						const d = Math.abs((x - x0) * dy - (y - y0) * dx) / L;
						if (d > far) {
							far = d;
							corner = [x, y];
						}
					}
					picks = [s.start, at(corner[0], corner[1]), at(x1, y1)];
					if (picks.some((p) => !p) || far < 15 * unit) {
						this.say(
							"Narysuj „V”: od punktu, przez wierzchołek kąta, do punktu. Albo dotknij trzech punktów.",
						);
						break;
					}
				}
				const [A, V, B] = picks as K.Pick[];
				if (near(A.P, V.P) || near(B.P, V.P) || near(A.P, B.P)) {
					this.say("Kąt potrzebuje trzech różnych punktów.");
					break;
				}
				const { refs, list } = this.refsFor([A, V, B]);
				list.push({
					id: this.newId(),
					color,
					kind: "ang",
					p: refs,
					name: K.nextAngleName(K.ctxOf(c.solid, list)),
				});
				this.commit(list);
				break;
			}
			case "poly": {
				const p = at(x1, y1);
				if (!p) {
					this.say("Dotknij punktu bryły.");
					break;
				}
				const first = this.pending[0] && K.pickPos(c, this.pending[0]);
				if (this.pending.length >= 3 && first && near(first, p.P)) {
					const { refs, list } = this.refsFor(this.pending);
					list.push({ id: this.newId(), color, kind: "poly", p: refs });
					this.pending = [];
					this.commit(list);
				} else if (this.pending.some((q) => near(q.P, p.P)))
					this.say(
						"Ten punkt już jest w wielokącie. Dotknij pierwszego, żeby zamknąć.",
					);
				else this.pending.push(p);
				break;
			}
			case "cut": {
				const p = at(x1, y1);
				if (!p) {
					this.say("Dotknij punktu bryły.");
					break;
				}
				if (this.pending.some((q) => near(q.P, p.P))) {
					this.say("Ten punkt już jest wybrany.");
					break;
				}
				this.pending.push(p);
				if (this.pending.length < 3) break;
				const picks = this.pending;
				this.pending = [];
				const [A, B, C] = picks.map((q) => q.P);
				if (!K.sectionOf(c, A, B, C)) {
					this.say(
						"Te trzy punkty nie wyznaczają przekroju (leżą na jednej prostej albo płaszczyzna omija bryłę).",
					);
					break;
				}
				const { refs, list } = this.refsFor(picks);
				list.push({ id: this.newId(), color, kind: "cut", p: refs });
				this.commit(list);
				break;
			}
			case "lp": {
				if (this.cycled(x1, y1, unit)) break;
				if (!this.pendingSeg) {
					const D = K.drawingOf(c, eye, { values: false, k: F.k, ink: "#000" });
					const id = K.hitAt(D, x1, y1, unit, (kind) => kind === "line");
					const ed = id ? null : K.edgeAt(c, eye, x1, y1, 14 * unit);
					if (id) this.pendingSeg = id;
					else if (ed) this.pendingSeg = `edge:${ed[0]}:${ed[1]}`;
					else this.say("Najpierw dotknij odcinka (albo krawędzi bryły).");
					break;
				}
				const hits = K.facesAt(c, eye, x1, y1).map((h) => h.f);
				if (!hits.length) {
					this.say("Dotknij płaszczyzny: ściany albo podstawy bryły.");
					break;
				}
				const list = [...this.cons];
				let sid = this.pendingSeg;
				if (sid.startsWith("edge:")) {
					const [, a, b] = sid.split(":");
					const seg: K.Con = { id: this.newId(), color, kind: "seg", a, b };
					list.push(seg);
					sid = seg.id;
				}
				const id = this.newId();
				list.push({
					id,
					color,
					kind: "lp",
					s: sid,
					f: hits[0],
					name: K.nextAngleName(K.ctxOf(c.solid, list)),
				});
				this.pendingSeg = null;
				this.commit(list);
				this.cycleFrom(x1, y1, hits, (f) =>
					this.commit(
						this.cons.map((x) =>
							x.id === id && x.kind === "lp" ? { ...x, f } : x,
						),
					),
				);
				break;
			}
			case "dih": {
				if (c.g.type !== "poly") {
					this.say("Kąt dwuścienny jest tylko dla wielościanów.");
					break;
				}
				if (this.cycled(x1, y1, unit)) break;
				const hits = K.facesAt(c, eye, x1, y1).map((h) => h.f);
				if (!hits.length) {
					this.say("Dotknij ściany bryły.");
					break;
				}
				if (this.pendingFace === null) {
					this.pendingFace = hits[0];
					this.cycleFrom(x1, y1, hits, (f) => {
						this.pendingFace = f;
					});
					break;
				}
				const f1 = this.pendingFace;
				const adj = hits.filter((f) => f !== f1 && K.commonEdge(c, f1, f));
				if (!adj.length) {
					this.say(
						"Ta ściana nie ma wspólnej krawędzi z wybraną. Dotknij sąsiedniej.",
					);
					break;
				}
				const id = this.newId();
				this.pendingFace = null;
				this.commit([
					...this.cons,
					{ id, color, kind: "dih", f: [f1, adj[0]], name: K.nextAngleName(c) },
				]);
				this.cycleFrom(x1, y1, adj, (f) =>
					this.commit(
						this.cons.map((x) =>
							x.id === id && x.kind === "dih" ? { ...x, f: [f1, f] } : x,
						),
					),
				);
				break;
			}
			case "erase": {
				if (!s.erase.size) {
					this.say("Tu nie ma konstrukcji. Dotknij jej albo przekreśl ją.");
					break;
				}
				let list = this.cons;
				for (const id of s.erase) list = K.removeCon(list, id);
				this.commit(list);
				break;
			}
		}
	}

	// ---------- ready tasks ----------
	/** Lays a ready task on the sheet: its solid, its constructions and its view, in one step. */
	template(i: number): void {
		const t = TEMPLATES[i];
		const el = this.sheet();
		if (!t || !el) return;
		this.clearPending();
		const map = new Map<string, string>();
		for (const x of t.cons) map.set(x.id, this.newId());
		const r = (s: string) => map.get(s) ?? s;
		const next = t.cons.map((x): K.Con => {
			const id = r(x.id);
			switch (x.kind) {
				case "seg":
					return { ...x, id, a: r(x.a), b: r(x.b) };
				case "ang":
				case "poly":
				case "cut":
					return { ...x, id, p: x.p.map(r) };
				case "lp":
					return { ...x, id, s: r(x.s) };
				default:
					return { ...x, id };
			}
		});
		this.commit(next, { ...t.solid, color: solidOf(el).color });
		if (t.cam) this.orbit.goTo({ ...t.cam, zoom: this.orbit.cam.zoom });
		this.refresh();
	}

	// ---------- the hint ----------
	hint(): { text: string; warn: boolean } {
		if (this.warn && Date.now() < this.warn.until)
			return { text: this.warn.text, warn: true };
		this.warn = null;
		const draws = this.fingerDraws
			? "Palec i rysik konstruują, dwa palce obracają."
			: "Rysik konstruuje, palec obraca.";
		const el = this.sheet();
		const c = K.ctxOf(el ? solidOf(el) : defaultSolid(), this.cons);
		const fc =
			this.faceCycle && Date.now() - this.faceCycle.t < CYCLE_MS
				? this.faceCycle
				: null;
		const again =
			"Dotknij jeszcze raz w tym miejscu, żeby wybrać ścianę za nią.";
		const n = this.pending.length;
		const texts: Record<BuildTool, string> = {
			move: this.drag
				? "Punkt jedzie po swojej krawędzi (przyciąga się do 1/2, 1/3…), ścianie albo okręgu. Puść, żeby zostawić."
				: "Złap punkt (P, Q…) i przeciągnij go: wszystko, co na nim stoi, pójdzie za nim. Poza punktem przeciąganie obraca bryłę.",
			pt: this.drag
				? "Punkt jedzie po swojej krawędzi, ścianie albo okręgu. Puść, żeby zostawić."
				: `Dotknij krawędzi albo ściany: na krawędzi punkt przyciąga się do 1/2, 1/3, 1/4… Istniejący punkt złap i przeciągnij. ${draws}`,
			seg: `Narysuj kreskę od punktu do punktu: zamieni się w dokładny odcinek. Dotknięcie krawędzi stawia punkt. ${draws}`,
			ang: `Kąt: dotknij ramienia, wierzchołka i drugiego ramienia (${n}/3) albo narysuj „V”.`,
			lp: this.pendingSeg
				? "Teraz dotknij płaszczyzny (ściany lub podstawy)."
				: fc
					? `Płaszczyzna: ${K.faceName(c, fc.hits[fc.idx])}. ${again}`
					: "Nachylenie: dotknij odcinka (albo krawędzi bryły), potem płaszczyzny.",
			dih:
				this.pendingFace !== null
					? `Ściana ${K.faceName(c, this.pendingFace)}. ${fc ? again : ""} Teraz dotknij sąsiedniej ściany.`
					: fc
						? `Druga ściana: ${K.faceName(c, fc.hits[fc.idx])}. ${again}`
						: "Kąt dwuścienny: dotknij dwóch ścian ze wspólną krawędzią.",
			poly: `Wielokąt: dotykaj kolejnych punktów (${n}), na koniec znów pierwszego.`,
			cut: `Przekrój: wskaż trzy punkty płaszczyzny (${n}/3).`,
			erase: "Gumka: dotknij konstrukcji albo przekreśl ją.",
		};
		return { text: this.tool ? texts[this.tool] : "", warn: false };
	}

	// ---------- the overlay ----------
	private paint(ctx: CanvasRenderingContext2D): void {
		const F = this.frame();
		if (!F || !this.tool) return;
		const { el, c, eye, k, unit } = F;
		const accent = this.host.accent();
		const proj = (V: V3) => eye.view.proj(V);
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
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		// The places to snap to, faint.
		if (SNAPPING.includes(this.tool)) {
			ctx.strokeStyle = this.host.ink();
			ctx.lineWidth = 1.2 * unit;
			for (const p of K.candidates(c, eye)) {
				if (p.prio < 2) continue;
				ctx.globalAlpha = p.seen ? 0.45 : 0.18;
				ctx.beginPath();
				ctx.arc(p.x, p.y, 2.6 * k, 0, Math.PI * 2);
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
		}
		// The points that can be grabbed, ringed.
		if (this.tool === "move" && !this.drag) {
			ctx.strokeStyle = accent;
			ctx.lineWidth = 1.5 * unit;
			ctx.setLineDash([3 * unit, 3 * unit]);
			for (const p of K.candidates(c, eye)) {
				if (p.prio !== 1) continue;
				ctx.globalAlpha = p.seen ? 0.8 : 0.35;
				ctx.beginPath();
				ctx.arc(p.x, p.y, 8 * unit, 0, Math.PI * 2);
				ctx.stroke();
			}
			ctx.setLineDash([]);
			ctx.globalAlpha = 1;
		}
		// A face being chosen.
		const fc =
			this.faceCycle && Date.now() - this.faceCycle.t < CYCLE_MS
				? this.faceCycle
				: null;
		const lit = this.pendingFace ?? (fc ? fc.hits[fc.idx] : null);
		if (lit !== null) {
			const pts = K.faceOutline(c, eye, lit);
			if (pts.length) {
				ctx.beginPath();
				ctx.moveTo(pts[0], pts[1]);
				for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
				ctx.closePath();
				ctx.fillStyle = accent;
				ctx.globalAlpha = 0.16;
				ctx.fill();
				ctx.globalAlpha = 0.9;
				ctx.strokeStyle = accent;
				ctx.lineWidth = 2 * unit;
				ctx.setLineDash([6 * unit, 4 * unit]);
				ctx.stroke();
				ctx.setLineDash([]);
				ctx.globalAlpha = 1;
			}
		}
		const thick = (A: V3, B: V3, color: string) => {
			const a = proj(A);
			const bb = proj(B);
			ctx.strokeStyle = color;
			ctx.globalAlpha = 0.4;
			ctx.lineWidth = 9 * k;
			ctx.beginPath();
			ctx.moveTo(a[0], a[1]);
			ctx.lineTo(bb[0], bb[1]);
			ctx.stroke();
			ctx.globalAlpha = 1;
		};
		// The segment being measured against a plane.
		if (this.pendingSeg) {
			let A: V3 | null = null;
			let B: V3 | null = null;
			if (this.pendingSeg.startsWith("edge:")) {
				const [, a, bb] = this.pendingSeg.split(":");
				A = c.verts.get(a) ?? null;
				B = c.verts.get(bb) ?? null;
			} else {
				const s = c.cons.find((x) => x.id === this.pendingSeg);
				if (s?.kind === "seg") {
					A = K.posOf(c, s.a);
					B = K.posOf(c, s.b);
				}
			}
			if (A && B) thick(A, B, accent);
		}
		// What the eraser is crossing out.
		if (this.stroke?.erase.size) {
			const D = K.drawingOf(c, eye, { values: false, k, ink: "#000" });
			ctx.strokeStyle = "#e5484d";
			ctx.globalAlpha = 0.45;
			ctx.lineWidth = 8 * k;
			for (const h of D.hits) {
				if (!this.stroke.erase.has(h.id)) continue;
				ctx.beginPath();
				if (h.kind === "pt") ctx.arc(h.pts[0], h.pts[1], 8 * k, 0, Math.PI * 2);
				else {
					ctx.moveTo(h.pts[0], h.pts[1]);
					for (let i = 2; i < h.pts.length; i += 2)
						ctx.lineTo(h.pts[i], h.pts[i + 1]);
					if (h.kind === "area") ctx.closePath();
				}
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
		}
		const ring = (x: number, y: number, strong: boolean) => {
			ctx.beginPath();
			ctx.arc(x, y, (strong ? 11 : 9) * unit, 0, Math.PI * 2);
			ctx.fillStyle = accent;
			ctx.globalAlpha = 0.13;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.strokeStyle = accent;
			ctx.lineWidth = 2 * unit;
			ctx.stroke();
		};
		const tip = (x: number, y: number, text: string) => {
			ctx.font = `500 ${13 * unit}px ${this.host.font}`;
			const w = ctx.measureText(text).width + 16 * unit;
			const tx = x + 16 * unit;
			const ty = y - 38 * unit;
			ctx.fillStyle = this.host.paper();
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
			ctx.fillText(text, tx + 8 * unit, ty + 13 * unit);
		};
		// Points chosen so far for an angle, a polygon or a section.
		const pend = this.pending
			.map((p) => K.pickPos(c, p))
			.filter((p): p is V3 => !!p);
		if (this.tool === "poly" && pend.length > 1) {
			ctx.strokeStyle = accent;
			ctx.lineWidth = 2 * unit;
			ctx.setLineDash([6 * unit, 4 * unit]);
			ctx.beginPath();
			pend.forEach((V, i) => {
				const s = proj(V);
				if (i) ctx.lineTo(s[0], s[1]);
				else ctx.moveTo(s[0], s[1]);
			});
			ctx.stroke();
			ctx.setLineDash([]);
		}
		for (const V of pend) {
			const s = proj(V);
			ring(s[0], s[1], false);
		}
		const st = this.stroke;
		if (st && this.tool !== "erase") {
			const { start, end } = st;
			if (this.tool === "seg" && start && end && !near(start.P, end.P)) {
				// Snapped: the segment exactly as it will stay, its hidden part dashed, new points named.
				const { refs, list } = this.refsFor([start, end]);
				const seg: K.Con = {
					id: "preview",
					color: this.color,
					kind: "seg",
					a: refs[0],
					b: refs[1],
				};
				const pts = list.filter((x) => x.kind === "pt" && refs.includes(x.id));
				const D = K.drawingOf(K.ctxOf(c.solid, [...pts, seg]), eye, {
					values: false,
					k,
					ink: this.host.ink(),
				});
				const m = ctx.getTransform();
				drawCons(
					ctx,
					D,
					{
						paper: this.host.paper(),
						font: this.host.font,
						dev: Math.hypot(m.a, m.b) || 1,
					},
					k,
				);
			} else if (this.tool === "seg" && start) {
				// The end in the air: a faint straight line from the start to the pen.
				const a = proj(start.P);
				const [bx, by] = st.pts[st.pts.length - 1];
				ctx.strokeStyle = this.color;
				ctx.globalAlpha = 0.5;
				ctx.lineWidth = 1.5 * unit;
				ctx.setLineDash([5 * unit, 5 * unit]);
				ctx.beginPath();
				ctx.moveTo(a[0], a[1]);
				ctx.lineTo(bx, by);
				ctx.stroke();
				ctx.setLineDash([]);
				ctx.globalAlpha = 1;
			} else {
				// Gestures (a "V" for an angle) and a start in the air: the hand's own line, faint.
				ctx.strokeStyle = this.color;
				ctx.globalAlpha = 0.3;
				ctx.lineWidth = 1.5 * unit;
				ctx.beginPath();
				st.pts.forEach(([x, y], i) => {
					if (i) ctx.lineTo(x, y);
					else ctx.moveTo(x, y);
				});
				ctx.stroke();
				ctx.globalAlpha = 1;
			}
			if (start) ring(start.x, start.y, false);
			if (end) {
				ring(end.x, end.y, true);
				tip(end.x, end.y, end.label);
			} else if (start && st.pts.length < 3) tip(start.x, start.y, start.label);
		} else if (this.hover) {
			ring(this.hover.x, this.hover.y, true);
			tip(this.hover.x, this.hover.y, this.hover.label);
		}
		ctx.restore();
	}
}

// ---------- ready tasks ----------
type Tpl = {
	label: string;
	solid: SpaceSolid;
	cons: K.Con[];
	cam?: Partial<SpaceCam>;
};
const [RED, GREEN, , VIOLET] = BUILD_COLORS;
const pt = (id: string, name: string, on: K.On, color = RED): K.Con => ({
	id,
	color,
	kind: "pt",
	on,
	name,
});
const seg = (id: string, a: string, b: string, color = RED): K.Con => ({
	id,
	color,
	kind: "seg",
	a,
	b,
});
const solid = (k: SpaceKind, d: number[]): SpaceSolid => ({
	...defaultSolid(k),
	d,
});
export const TEMPLATES: Tpl[] = [
	{
		label: "Sześcian: przekątna i jej kąt z podstawą",
		solid: solid("cube", [4]),
		cons: [
			seg("t1", "A", "G"),
			{ id: "t2", color: RED, kind: "lp", s: "t1", f: 0, name: "α" },
		],
		cam: { yaw: 35, pitch: 24 },
	},
	{
		label: "Prostopadłościan: trójkąt z przekątnych ścian",
		solid: solid("cuboid", [4, 3, 4]),
		cons: [
			{ id: "t1", color: GREEN, kind: "poly", p: ["A", "C", "F"] },
			seg("t2", "A", "C", GREEN),
			seg("t3", "A", "F", GREEN),
			seg("t4", "C", "F", GREEN),
			{ id: "t5", color: RED, kind: "ang", p: ["C", "A", "F"], name: "α" },
		],
		cam: { yaw: 30, pitch: 22 },
	},
	{
		label: "Ostrosłup: kąt krawędzi bocznej z podstawą",
		solid: solid("pyr4", [4, 5]),
		cons: [
			seg("t1", "S", "C"),
			{ id: "t2", color: RED, kind: "lp", s: "t1", f: 0, name: "α" },
		],
		cam: { yaw: 35, pitch: 18 },
	},
	{
		label: "Ostrosłup: kąt ściany bocznej z podstawą",
		solid: solid("pyr4", [4, 5]),
		cons: [
			seg("t1", "S", "O", GREEN),
			{ id: "t2", color: RED, kind: "dih", f: [0, 2], name: "β" },
		],
		cam: { yaw: 20, pitch: 18 },
	},
	{
		label: "Czworościan foremny: kąt dwuścienny",
		solid: solid("tetra", [4.5]),
		cons: [
			seg("t1", "D", "O", GREEN),
			{ id: "t2", color: RED, kind: "dih", f: [0, 2], name: "α" },
		],
		cam: { yaw: 10, pitch: 20 },
	},
	{
		label: "Sześcian: przekrój sześciokątny",
		solid: solid("cube", [4]),
		cons: [
			pt("t1", "K", { e: ["A", "B"], t: 0.5 }, VIOLET),
			pt("t2", "L", { e: ["B", "C"], t: 0.5 }, VIOLET),
			pt("t3", "M", { e: ["G", "H"], t: 0.5 }, VIOLET),
			{ id: "t4", color: VIOLET, kind: "cut", p: ["t1", "t2", "t3"] },
		],
		cam: { yaw: 40, pitch: 26 },
	},
	{
		label: "Stożek: przekrój osiowy i kąt rozwarcia",
		solid: solid("cone", [2, 5]),
		cons: [
			pt("t1", "P", { c: 0, a: Math.PI / 2 }),
			pt("t2", "Q", { c: 0, a: -Math.PI / 2 }),
			{ id: "t3", color: RED, kind: "poly", p: ["S", "t1", "t2"] },
			seg("t4", "S", "O", GREEN),
			{ id: "t5", color: RED, kind: "ang", p: ["t1", "S", "t2"], name: "α" },
			{ id: "t6", color: GREEN, kind: "ang", p: ["S", "t1", "O"], name: "β" },
		],
		cam: { yaw: 20, pitch: 16 },
	},
	{
		label: "Walec: przekrój osiowy i przekątna",
		solid: solid("cylinder", [2, 4]),
		cons: [
			pt("t1", "P", { c: 0, a: Math.PI / 2 }),
			pt("t2", "Q", { c: 0, a: -Math.PI / 2 }),
			pt("t3", "R", { c: 1, a: -Math.PI / 2 }),
			pt("t4", "T", { c: 1, a: Math.PI / 2 }),
			{ id: "t5", color: RED, kind: "poly", p: ["t1", "t2", "t3", "t4"] },
			seg("t6", "t1", "t3"),
			{ id: "t7", color: RED, kind: "ang", p: ["t3", "t1", "t2"], name: "α" },
		],
		cam: { yaw: 25, pitch: 20 },
	},
];
