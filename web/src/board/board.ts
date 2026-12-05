import type { Arrow } from "./arrow";
import { intersects, strokeBounds } from "./bounds";
import type { Mark } from "./fig-marks";
import type { PlaneFn } from "./functions";
import type { PlanePoint } from "./plane-points";
import { packStroke, pointCount } from "./points";
import type { SpaceCam, SpaceSolid } from "./space";
import type { Con } from "./space-cons";
import { cellSpan, SpatialIndex } from "./spatial-index";
import type { Rect } from "./viewport";
/** A point of a stroke: x, y and pen pressure (0..1). */
export type Point = [x: number, y: number, pressure: number];

/** What an element is; a missing kind means a freehand stroke (ADR 0006). */
export type ElementKind =
	| "stroke"
	| "line"
	| "rect"
	| "circle"
	| "ellipse"
	| "trapezoid"
	| "rhombus"
	| "parallelogram"
	| "triangle"
	| "righttriangle"
	| "righttrapezoid"
	| "pentagon"
	| "hexagon"
	| "octagon"
	| "star"
	| "roundrect"
	| "semicircle"
	| "quadrant"
	| "cube"
	| "cuboid"
	| "cylinder"
	| "parallelepiped"
	| "pyramid"
	| "cone"
	| "sphere"
	| "tetrahedron"
	| "hexprism"
	| "octahedron"
	| "pyramidfrustum"
	| "conefrustum"
	| "sine"
	| "cosine"
	| "bell"
	| "scurve"
	| "parabola"
	| "axes"
	| "plane"
	| "space"
	| "text"
	| "image";

/**
 * One element on the board: a freehand stroke, a shape or a text. Immutable once added.
 * `z` (client clock, ms) orders drawing; ties break by id. Geometry is in `points`
 * (board coordinates): line = start and end, rect and ellipse = two corners, circle = centre and a
 * point on it, text = the top-left anchor.
 */
export interface Stroke {
	kind?: ElementKind;
	/** The content, for kind "text". */
	text?: string;
	/** The uploaded image's id, for kind "image" (ADR 0007). */
	src?: string;
	/** Rotation in radians around the centre of the (unrotated) geometry (ADR 0008). */
	rot?: number;
	/** Heads of a line (R-156): at its end or at both ends; missing means none. */
	arrow?: Arrow;
	/** Line style; missing means solid. */
	dash?: "solid" | "dashed" | "dotted" | "natural";
	/** Fill colour of a rectangle or circle; missing means no fill. */
	fill?: string;
	/** 0 to 1; missing means 1. */
	opacity?: number;
	/** Font size of a text in board units; missing means the size table value. */
	fontSize?: number;
	/** Font family of a text (R-101): sans (Inter, the default), serif, hand or mono. */
	font?: "sans" | "serif" | "hand" | "mono";
	/**
	 * Free vertices of a polygon shape (R-047): the outline as fractions of its box, which replace
	 * the outline the kind would give. The box still scales, turns and moves it all as one.
	 */
	verts?: [number, number][];
	/**
	 * The parameter of an adjustable shape (R-041): the slant of a trapezoid or parallelogram,
	 * the apex of a triangle, the radius of a rounded rectangle; missing means the usual look.
	 */
	adj?: number;
	/** A coordinate system numbered along its marks: 1 2 3 and -1 -2 -3 on both axes. */
	numbered?: boolean;
	/** For a coordinate plane (R-084): the size of a cell in board units; missing means 40. */
	cell?: number;
	/** For a coordinate plane: false hides the grid (the frame stays); missing means shown. */
	grid?: boolean;
	/** For a coordinate plane: false hides the axes and their numbers; missing means shown. */
	showAxes?: boolean;
	/** For a coordinate plane: the x axis is numbered in π and its cells are twelfths of π. */
	pi?: boolean;
	/** For a coordinate plane (R-092): the function graphs on it, each a formula with coefficients. */
	fns?: PlaneFn[];
	/** For a coordinate plane (R-162): the points put on its function graphs. */
	fnPoints?: PlanePoint[];
	/** For a coordinate plane (R-126): the point of the plane in the middle of its sheet; missing means (0, 0). */
	view?: [number, number];
	/**
	 * For a 3D sheet (R-132, ADR 0036): how it is looked at. Shared by everyone, changed with
	 * `Board.setView`, never an undo step.
	 */
	cam?: SpaceCam;
	/** For a 3D sheet: its solids (one for now). */
	solids?: SpaceSolid[];
	/** For a 3D sheet: false hides the names of the vertices; missing means shown. */
	labels?: boolean;
	/** For a 3D sheet: false leaves out the hidden edges; missing means drawn dashed. */
	hidden?: boolean;
	/** For a 3D sheet: false leaves the faces unpainted; missing means tinted. */
	faces?: boolean;
	/** For a 3D sheet (R-133, ADR 0038): the constructions on its solid, as references to it. */
	cons?: Con[];
	/** For a flat figure (R-158, ADR 0056): points, letters and segments, as references to it. */
	marks?: Mark[];
	/** Width of a text area in board units: the text wraps to it (R-044); missing for a text at a point. */
	width?: number;
	/** The task the element belongs to (R-150, ADR 0051); missing when it is in none. */
	task?: string;
	/** Part of its task's prompt (the question), not of the work on it. */
	prompt?: boolean;
	/** The card its task lies on (R-152), as `colour.pattern`. */
	card?: string;
	id: string;
	authorId: string;
	color: string;
	size: number;
	z: number;
	points: Point[];
}

/** A change to the set of strokes, as sent between clients (ADR 0004). */
export type BoardOp =
	| { t: "add"; stroke: Stroke }
	| { t: "update"; stroke: Stroke }
	| { t: "remove"; id: string };

interface Action {
	type: "add" | "erase" | "update";
	/** The element as it was added or erased, or the first new version for an update. */
	stroke: Stroke;
	/** For an update: every element changed by one gesture, as it was and as it became. */
	changes?: { before: Stroke; after: Stroke }[];
	/** For an add or erase of several elements at once: all of them (`stroke` is the first). */
	group?: Stroke[];
}

interface History {
	undo: Action[];
	redo: Action[];
	/** The weight of the undo steps kept (see `weigh`). */
	weight: number;
}

/**
 * How much undo history an author keeps (R-008, R-100). The erased strokes an old step holds stay
 * in memory as long as the step does, so a long session of erasing would fill a tablet: past
 * these limits the oldest steps are dropped (the elements they changed stay on the board, only
 * their undo is gone). The newest step is always kept, however large, until another step follows.
 */
export interface HistoryLimits {
	/** Most undo steps per author. */
	maxSteps: number;
	/** Most points (plus a small weight per element) the undo steps of one author may hold together. */
	maxPoints: number;
}

/** Default limits: 200 steps; about 30 MB of points on a small tablet, 80 MB with 8 GB or more. */
export const HISTORY_LIMITS: HistoryLimits = {
	maxSteps: 200,
	maxPoints:
		((navigator as { deviceMemory?: number }).deviceMemory ?? 4) >= 8
			? 1_500_000
			: 600_000,
};

/** What a step costs against `maxPoints`: the points of every element it holds, plus 8 per element. */
function weigh(action: Action): number {
	let w = 0;
	if (action.changes) {
		for (const c of action.changes)
			w += pointCount(c.before) + pointCount(c.after) + 16;
	} else {
		for (const s of action.group ?? [action.stroke]) w += pointCount(s) + 8;
	}
	return w;
}

const byOrder = (a: Stroke, b: Stroke) =>
	a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Below this many elements a query scans the sorted list instead of collecting cells (R-118):
 * the index would not pay for itself.
 */
const SMALL_BOARD = 200;
/** A query covering more cells than this scans the sorted list, so a zoomed-out pan never regresses. */
const MAX_QUERY_CELLS = 64;

/** Board state: strokes ordered by (z, id) plus a separate undo/redo history per author. */
export class Board {
	strokes: Stroke[] = [];
	/** Grows with every change of the elements, so what is drawn from them can be kept until then. */
	version = 0;
	private changeListeners: (() => void)[] = [];

	/**
	 * Calls `fn` after every change of the elements (local or remote). Whoever keeps a list of
	 * elements derived from the board (a selection) uses it to let go of them at once: a stale list
	 * would keep erased strokes alive (R-100). The listener lives as long as the board does.
	 */
	onChange(fn: () => void): void {
		this.changeListeners.push(fn);
	}

	private bump(): void {
		this.version++;
		for (const fn of this.changeListeners) fn();
	}

	/** Called for every local change (not for remote ones), so it can be sent to the server. */
	onOp: ((op: BoardOp) => void) | null = null;
	private histories = new Map<string, History>();
	/** Every element by id, so lookups do not scan the whole board. */
	private byId = new Map<string, Stroke>();

	/** Returns the current element with this id in O(1), or undefined when absent. */
	get(id: string): Stroke | undefined {
		return this.byId.get(id);
	}
	/**
	 * The spatial tile index of the elements (R-118, ADR 0031), fed in every mutation below.
	 * Queries go through `queryRect`/`queryPoint`/`queryView`, never through this directly.
	 */
	private index = new SpatialIndex();
	private limits: HistoryLimits;

	constructor(limits: HistoryLimits = HISTORY_LIMITS) {
		this.limits = limits;
	}

	/** How much history an author holds (for tests and the memory benchmark). */
	historyStats(authorId: string): {
		steps: number;
		redo: number;
		points: number;
	} {
		const h = this.history(authorId);
		return { steps: h.undo.length, redo: h.redo.length, points: h.weight };
	}

	private history(authorId: string): History {
		let h = this.histories.get(authorId);
		if (!h) {
			h = { undo: [], redo: [], weight: 0 };
			this.histories.set(authorId, h);
		}
		return h;
	}

	/** Adds a stroke drawn by `stroke.authorId`. */
	addStroke(stroke: Stroke): void {
		this.insert(stroke);
		this.record(stroke.authorId, { type: "add", stroke });
		this.onOp?.({ t: "add", stroke });
	}

	/** Adds several elements as one undo step, one `add` operation each. */
	addMany(authorId: string, strokes: Stroke[]): void {
		if (strokes.length === 0) return;
		this.insertMany(strokes);
		this.record(authorId, { type: "add", stroke: strokes[0], group: strokes });
		for (const s of strokes) this.onOp?.({ t: "add", stroke: s });
	}

	/**
	 * Starts a batch of elements that arrive one by one (the pages of a PDF): each `add` puts the
	 * element on the board and sends it at once, and `done` makes all of them one undo step.
	 */
	addBatch(authorId: string): { add(stroke: Stroke): void; done(): void } {
		const added: Stroke[] = [];
		let finished = false;
		return {
			add: (stroke) => {
				this.insert(stroke);
				added.push(stroke);
				this.onOp?.({ t: "add", stroke });
			},
			done: () => {
				if (finished || added.length === 0) return;
				finished = true;
				this.record(authorId, { type: "add", stroke: added[0], group: added });
			},
		};
	}

	/** Erases any author's stroke; the action goes to `authorId`'s history. */
	eraseStroke(authorId: string, strokeId: string): boolean {
		const stroke = this.byId.get(strokeId);
		if (!stroke) return false;
		this.remove(strokeId);
		this.record(authorId, { type: "erase", stroke });
		this.onOp?.({ t: "remove", id: strokeId });
		return true;
	}

	/**
	 * Starts a batch of erasing that goes on over time (one drag of the eraser): each `erase`
	 * takes the element off the board and sends it at once, and `done` makes all of them one undo
	 * step (R-078).
	 */
	eraseBatch(authorId: string): {
		erase(strokeId: string): boolean;
		done(): void;
	} {
		const erased: Stroke[] = [];
		let finished = false;
		return {
			erase: (strokeId) => {
				const stroke = this.byId.get(strokeId);
				if (!stroke) return false;
				this.remove(strokeId);
				erased.push(stroke);
				this.onOp?.({ t: "remove", id: strokeId });
				return true;
			},
			done: () => {
				if (finished || erased.length === 0) return;
				finished = true;
				this.record(authorId, {
					type: "erase",
					stroke: erased[0],
					group: erased,
				});
			},
		};
	}

	/** Erases several elements as one undo step. Returns false if none of them exists. */
	eraseMany(authorId: string, strokeIds: string[]): boolean {
		const group = strokeIds
			.map((id) => this.byId.get(id))
			.filter((s): s is Stroke => !!s);
		if (group.length === 0) return false;
		this.removeMany(group);
		this.record(authorId, { type: "erase", stroke: group[0], group });
		for (const s of group) this.onOp?.({ t: "remove", id: s.id });
		return true;
	}

	/**
	 * Replaces an existing element with a new version (move, resize, restyle); the action goes
	 * to `authorId`'s history. Returns false if the element is gone.
	 */
	updateElement(authorId: string, next: Stroke): boolean {
		return this.updateMany(authorId, [next]);
	}

	/**
	 * Replaces several elements in one go: one undo step, one `update` operation each. Elements
	 * that are gone are skipped; returns false if none was left to change.
	 */
	updateMany(authorId: string, next: Stroke[]): boolean {
		const changes: { before: Stroke; after: Stroke }[] = [];
		for (const after of next) {
			const before = this.byId.get(after.id);
			if (before) changes.push({ before, after });
		}
		if (changes.length === 0) return false;
		for (const c of changes) this.replace(c.after);
		this.record(authorId, {
			type: "update",
			stroke: changes[0].after,
			changes,
		});
		for (const c of changes) this.onOp?.({ t: "update", stroke: c.after });
		return true;
	}

	/**
	 * Changes how a 3D sheet is looked at (R-132): sent like any change, but no undo step, like
	 * moving the view of the board (ADR 0036). Returns false if the sheet is gone.
	 */
	setView(id: string, cam: SpaceCam): boolean {
		const old = this.byId.get(id);
		if (!old) return false;
		const next = { ...old, cam };
		this.replace(next);
		this.onOp?.({ t: "update", stroke: next });
		return true;
	}

	/**
	 * Sends a version of an element to the others without changing it here or recording it: a 3D
	 * solid's shape being dragged (R-134, ADR 0039), shown here on the live layer. The change that
	 * stays follows with `updateElement`. Returns false if the element is gone.
	 */
	sendLive(next: Stroke): boolean {
		if (!this.byId.has(next.id)) return false;
		this.onOp?.({ t: "update", stroke: next });
		return true;
	}

	/**
	 * Ends a drag sent with `sendLive`: one change, one undo step, from `before` (the element when
	 * the drag began) to `after`. The server sends our live versions back to us too, so what stands
	 * here now may be one of them; undoing must go back to the start (ADR 0039).
	 */
	endLive(authorId: string, before: Stroke, after: Stroke): boolean {
		if (!this.byId.has(after.id)) return false;
		this.replace(after);
		this.record(authorId, {
			type: "update",
			stroke: after,
			changes: [{ before, after }],
		});
		this.onOp?.({ t: "update", stroke: after });
		return true;
	}

	/** Undoes `authorId`'s last action. Returns false if there is none. */
	undo(authorId: string): boolean {
		const h = this.history(authorId);
		const action = h.undo.pop();
		if (!action) return false;
		this.apply(
			action,
			action.type === "add"
				? "remove"
				: action.type === "erase"
					? "add"
					: "revert",
		);
		h.weight -= weigh(action);
		h.redo.push(action);
		return true;
	}

	/** Redoes `authorId`'s last undone action. Returns false if there is none. */
	redo(authorId: string): boolean {
		const h = this.history(authorId);
		const action = h.redo.pop();
		if (!action) return false;
		this.apply(
			action,
			action.type === "add"
				? "add"
				: action.type === "erase"
					? "remove"
					: "reapply",
		);
		h.weight += weigh(action);
		h.undo.push(action);
		return true;
	}

	/**
	 * Applies an operation from the server. Idempotent; not reported via onOp, not in any history.
	 * False when it changed nothing (the echo of an element we already have), so no repaint.
	 */
	applyRemote(op: BoardOp): boolean {
		const before = this.version;
		if (op.t === "add") this.insert(op.stroke);
		else if (op.t === "update") this.replace(op.stroke);
		else this.remove(op.id);
		return this.version !== before;
	}

	/** Replaces all strokes (server snapshot). */
	setStrokes(strokes: Stroke[]): void {
		for (const s of strokes) packStroke(s);
		this.strokes = strokes.toSorted(byOrder);
		this.byId = new Map(this.strokes.map((s) => [s.id, s]));
		this.index.clear();
		for (const s of this.strokes) this.index.add(s);
		this.bump();
	}

	/** True when a query of `rect` is served by the index rather than a scan of the sorted list. */
	private indexed(rect: Rect): boolean {
		return (
			this.strokes.length >= SMALL_BOARD && cellSpan(rect) <= MAX_QUERY_CELLS
		);
	}

	/**
	 * The elements whose box intersects `rect`, in the exact drawing order `(z, id)` — identical
	 * to scanning `strokes` linearly (R-118). On a small board or a rect covering many cells the
	 * scan of the already sorted list is used directly, so a zoomed-out view never regresses.
	 */
	queryRect(rect: Rect): Stroke[] {
		if (!this.indexed(rect))
			return this.strokes.filter((s) => intersects(strokeBounds(s), rect));
		const out = this.index.query(rect);
		out.sort(byOrder);
		return out;
	}

	/**
	 * The candidates for a point query with a reach: a strict superset of what `strokeHit` /
	 * `objectHit` can hit at (x, y) with `radius`, in drawing order, so callers scan the result
	 * from the end like they scanned the whole board. On a small board or a very large reach it
	 * is the whole sorted list, exactly as before.
	 */
	queryPoint(x: number, y: number, radius: number): Stroke[] {
		// Chebyshev box hits (image, plane, filled rect, text) rotated by up to 45° sit up to
		// radius * sqrt(2) outside strokeBounds(s), so pad by sqrt(2) to stay a strict superset.
		const pad = Math.max(0, radius) * Math.SQRT2 + 1e-6;
		const rect: Rect = {
			minX: x - pad,
			minY: y - pad,
			maxX: x + pad,
			maxY: y + pad,
		};
		if (!this.indexed(rect)) return this.strokes;
		const out = this.index.query(rect, true); // large bucket unchecked: its box is not a superset
		out.sort(byOrder);
		return out;
	}

	/**
	 * The elements to consider when drawing `rect`: from the index, or the board's own sorted
	 * array itself (no copy, no sort) when the index would not help — the renderer culls each
	 * element against the view as before.
	 */
	queryView(rect: Rect): readonly Stroke[] {
		if (!this.indexed(rect)) return this.strokes;
		return this.queryRect(rect);
	}

	/**
	 * Puts the text elements back into the index with freshly measured boxes: a font that loaded
	 * changed their metrics (R-044, R-101). Call after `fontsChanged()`.
	 */
	reindexText(): void {
		for (const s of this.strokes) if (s.kind === "text") this.index.update(s);
	}

	private record(authorId: string, action: Action): void {
		const h = this.history(authorId);
		h.undo.push(action);
		h.weight += weigh(action);
		h.redo.length = 0;
		// Past the limits drop the oldest steps, but never the newest one.
		let drop = 0;
		while (
			h.undo.length - drop > 1 &&
			(h.undo.length - drop > this.limits.maxSteps ||
				h.weight > this.limits.maxPoints)
		) {
			h.weight -= weigh(h.undo[drop]);
			drop++;
		}
		if (drop > 0) h.undo.splice(0, drop);
	}

	private apply(
		action: Action,
		what: "add" | "remove" | "revert" | "reapply",
	): void {
		if (what === "revert" || what === "reapply") {
			for (const c of action.changes ?? []) {
				let version = what === "revert" ? c.before : c.after;
				// How a 3D sheet is looked at is not undone with its other changes (ADR 0036).
				const cam = this.byId.get(version.id)?.cam;
				if (cam && version.cam) version = { ...version, cam };
				this.replace(version);
				this.onOp?.({ t: "update", stroke: version });
			}
		} else if (what === "add") {
			const group = action.group ?? [action.stroke];
			this.insertMany(group);
			for (const s of group) this.onOp?.({ t: "add", stroke: s });
		} else {
			const group = action.group ?? [action.stroke];
			this.removeMany(group);
			for (const s of group) this.onOp?.({ t: "remove", id: s.id });
		}
	}

	private insert(stroke: Stroke): void {
		if (this.byId.has(stroke.id)) return;
		packStroke(stroke); // the index reads the packed points (R-100)
		let i = this.strokes.length;
		while (i > 0 && byOrder(this.strokes[i - 1], stroke) > 0) i--;
		this.strokes.splice(i, 0, stroke);
		this.byId.set(stroke.id, stroke);
		this.index.add(stroke);
		this.bump();
	}

	/** Adds several elements in one pass (a merge, not one splice each); ones already here are skipped. */
	private insertMany(strokes: Stroke[]): void {
		const fresh = strokes.filter((s) => !this.byId.has(s.id));
		if (fresh.length === 0) return;
		if (fresh.length === 1) {
			this.insert(fresh[0]);
			return;
		}
		for (const s of fresh) packStroke(s);
		fresh.sort(byOrder);
		const merged: Stroke[] = [];
		let a = 0;
		let b = 0;
		while (a < this.strokes.length || b < fresh.length) {
			if (
				b >= fresh.length ||
				(a < this.strokes.length && byOrder(this.strokes[a], fresh[b]) <= 0)
			)
				merged.push(this.strokes[a++]);
			else merged.push(fresh[b++]);
		}
		// in place: others hold this array
		this.strokes.length = 0;
		for (const s of merged) this.strokes.push(s);
		for (const s of fresh) {
			this.byId.set(s.id, s);
			this.index.add(s);
		}
		this.bump();
	}

	/** The index of an element in the drawing order (binary search on (z, id)), or -1. */
	private indexOf(stroke: Stroke): number {
		let lo = 0;
		let hi = this.strokes.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			const c = byOrder(this.strokes[mid], stroke);
			if (c === 0) return mid;
			if (c < 0) lo = mid + 1;
			else hi = mid - 1;
		}
		return -1;
	}

	/** Swaps in a new version of an element that is on the board; ignores unknown ids. */
	private replace(stroke: Stroke): void {
		const old = this.byId.get(stroke.id);
		if (!old) return;
		const i = this.indexOf(old);
		if (i < 0) return;
		packStroke(stroke);
		if (old.z === stroke.z) {
			this.strokes[i] = stroke;
			this.byId.set(stroke.id, stroke);
			this.index.update(stroke); // out of the old cells, into the new ones
			// After the swap and reindex: listeners must see the new version (R-118, R-112).
			this.bump();
			return;
		}
		// A new z moves the element in the drawing order (insert() calls bump()).
		this.index.remove(old.id); // insert() puts the new version back
		this.strokes.splice(i, 1);
		this.byId.delete(stroke.id);
		this.insert(stroke);
	}

	private remove(id: string): void {
		const old = this.byId.get(id);
		if (!old) return;
		const i = this.indexOf(old);
		if (i < 0) return;
		this.strokes.splice(i, 1);
		this.byId.delete(id);
		this.index.remove(id);
		this.bump();
	}

	/** Takes several elements off in one pass; unknown ones are skipped. */
	private removeMany(strokes: Stroke[]): void {
		const gone = new Set<string>();
		for (const s of strokes) if (this.byId.has(s.id)) gone.add(s.id);
		if (gone.size === 0) return;
		let w = 0;
		for (let r = 0; r < this.strokes.length; r++) {
			const s = this.strokes[r];
			if (!gone.has(s.id)) this.strokes[w++] = s;
		}
		this.strokes.length = w;
		for (const id of gone) {
			this.byId.delete(id);
			this.index.remove(id);
		}
		this.bump();
	}
}
