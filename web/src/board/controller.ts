import { annotationsOf } from "./annotations";
import type { Arrow } from "./arrow";
import type { Board, Point, Stroke } from "./board";
import { contains, intersects } from "./bounds";
import { type Card, type CardLook, cardValue } from "./card";
import type { ClipElement } from "./clipboard";
import { constrainEnd } from "./draw-aids";
import { maxOf, minOf } from "./extent";
import { figureOf } from "./fig-marks";
import {
	type AidStyle,
	drawGraphAids,
	onWindow,
	sheetWindow,
} from "./graph-aids";
import { findHit, findObjectHit, loopTouches } from "./hit";
import {
	MAX_PLANE_POINTS,
	nextPlaneName,
	type PlanePoint,
	pointAt,
	pointFrom,
	type Spot,
	snapOnGraph,
} from "./plane-points";
import { onSheet, pinchView, sheetOffset } from "./plane-view";
import {
	type Frame,
	frameOf,
	HANDLE_PX,
	handlePos,
	hitFrameHandle,
	oppositeHandle,
	pointInFrame,
	ROT_OFFSET_PX,
} from "./selection-frame";
import {
	adjustFromPoint,
	adjustHandle,
	outlineOf,
	PLANE_CELL,
	PLANE_DEFAULT_SIDE,
	PLANE_MIN_SIDE,
	trueAspect,
} from "./shape-parts";
import { recognizeShape } from "./shape-recognition";
import {
	isBlockKind,
	isSheetKind,
	pointInPolygon,
	type ShapeChoice,
} from "./shapes";
import { DEFAULT_CAM, defaultSolid } from "./space";
import { applyStyle, type Dash, type StylePatch } from "./style";
import {
	cardsOf,
	carryTasks,
	forCopy,
	retask,
	TASK_REACH_PX,
	type Task,
	type TaskActions,
	taskActions,
	tasksOf,
	taskToJoin,
	withCard,
	withTask,
} from "./tasks";
import {
	bakeRotation,
	centerOf,
	elementCorners,
	lineEnds,
	rotateEl,
	rotatePoint,
	scaleElBy,
	snapAngle,
	softSnapAngle,
	toLocal,
	translateEl,
	unionRect,
	worldBounds,
} from "./transform";
import type { Rect, Viewport } from "./viewport";

/** The subset of PointerEvent the controller reads. */
export interface PointerInput {
	pointerId: number;
	pointerType: string;
	clientX: number;
	clientY: number;
	pressure: number;
	/** Which button changed state (0 left, 1 middle, 2 right; missing counts as left). */
	button?: number;
	/** Which buttons are down (0 while the pointer only hovers). */
	buttons?: number;
	/** Shift held: add to the selection, snap a rotation. */
	shiftKey?: boolean;
	/** Ctrl (Cmd on a Mac) held: select with a free-hand loop instead of a rectangle (R-071). */
	ctrlKey?: boolean;
	metaKey?: boolean;
	/** Alt held: take the object without what is written on it (R-163). */
	altKey?: boolean;
	getCoalescedEvents?: () => PointerInput[];
}

/** Drawing surface: a live layer for the stroke in progress and a committed layer. */
export interface Renderer {
	/** Where to ask for the cards of tasks (R-152) each time they are painted. */
	setCards?(source: () => Card[]): void;
	drawLive(stroke: Stroke | null): void;
	/** Draws the aids of graph mode over the board (R-162), or takes them away. */
	setOverlay?(
		fn: ((ctx: CanvasRenderingContext2D, style: AidStyle) => void) | null,
	): void;
	redraw(strokes: Stroke[]): void;
	/** The view moved: show it without painting every element (the picture is sharpened later). */
	moveView?(): void;
	/** Shows the selection frame and handles (null hides them). */
	setSelection?(frame: Frame | null): void;
	/**
	 * Draws elements being dragged on a layer of their own while the rest of the board stays as
	 * it is, so a drag does not repaint everything (null ends it). `elements` are the originals
	 * with an `offset` when they are only moved, or the changed elements otherwise.
	 */
	setDrag?(
		drag: {
			ids: string[];
			elements: Stroke[];
			offset?: [number, number];
		} | null,
	): void;
	/** Shows the handle of a selected adjustable shape, a board point (null hides it, R-041). */
	setAdjust?(at: [number, number] | null): void;
	/** Shows a dot on every corner of a selected figure, board points (null hides them, R-047). */
	setVertices?(at: [number, number][] | null): void;
	/** Shows dots at the ends of a selected line, to drag them (null hides them, R-041). */
	setEndpoints?(ends: [number, number][] | null): void;
	/** Makes the selected elements glow (an empty list clears it). */
	setHighlight?(els: Stroke[]): void;
	/** Shows the rubber band while dragging over empty space (null hides it). */
	setMarquee?(rect: Rect | null): void;
	/** Shows the free-hand loop of a lasso selection being drawn (null hides it). */
	setLasso?(path: [number, number][] | null): void;
	/** Shows a light outline of the object under the cursor in the select tool (null clears it, R-112). */
	setHover?(el: Stroke | null): void;
}

/** Current tool settings, mutated by the toolbar. */
export interface Settings {
	tool:
		| "pen"
		| "highlighter"
		| "eraser"
		| "pan"
		| "line"
		| "shape"
		| "text"
		| "select"
		| "laser"
		| "plane"
		| "space";
	/** Which shape the shape tool draws (R-033); a rectangle if none was chosen. */
	shape?: ShapeChoice;
	/** The line style of new elements (R-038): what fits the tool is used, the rest is ignored. */
	lineStyle?: Dash;
	/** The heads of new lines (R-156); none if missing. */
	arrow?: Arrow | "none";
	/** Opacity of new elements, 0 to 1; full if none (R-038). */
	opacity?: number;
	/** Holding the pen still at the end of a stroke straightens it into a shape (R-095). */
	snapShapes?: boolean;
	color: string;
	size: number;
}

/** How long the pen must rest at the end of a stroke to snap it to a shape (R-095). */
const HOLD_MS = 500;
/** How far (screen px) the pen may drift and still count as resting. */
const HOLD_SLOP = 6;

export const ERASER_RADIUS = 10;
/** A shape dragged less than this many screen pixels is treated as a stray click and dropped. */
const MIN_SHAPE_PX = 2;
/** How far (px) from an element a direct click still grabs it, so a thin line need not be hit exactly (R-072). */
const HIT_PX = 8;
/** How often (ms) the object under a resting cursor is looked for while the pointer moves (R-112). */
const HOVER_MS = 50;
/** How far a press on a graph reaches to snap, in screen px: a finger is the least exact (R-162). */
const graphReach = (type: string) =>
	type === "touch" ? 26 : type === "pen" ? 18 : 12;
/** A press on the sheet that moved no further than this is a tap, not a drag (screen px). */
const graphSlop = (type: string) =>
	type === "touch" ? 10 : type === "pen" ? 8 : 4;
/** Above this many selected elements the hover is skipped: repainting their glow is the cost (R-112). */
const HOVER_MAX_SELECTION = 50;
/** The smallest a selection can be scaled down to, in screen pixels. */
const MIN_SELECTION_PX = 24;
/** The least side a coordinate plane is scaled down to, in board units: four cells (R-084). */
const PLANE_MIN_SCALE_SIDE = 160;
/** How often (ms) a graph being moved goes to the others: as often as a turned 3D view (R-126). */
const GRAPH_SEND_MS = 80;
/** How long (ms) the wheel must rest before its zoom of a graph is recorded and sent (R-126). */
const GRAPH_WHEEL_MS = 400;
const SNAP_STEP = Math.PI / 12; // 15 degrees, with Shift
const SOFT_SNAP = (3 * Math.PI) / 180; // pulls onto right angles

type Vec = [number, number];

/** A gesture in progress on the selection; `drafts` is the preview currently on the board. */
type Edit =
	| {
			mode: "move";
			start: Vec;
			originals: Stroke[];
			drafts: Stroke[];
			/** How far the pointer has moved; the drafts are built from it once, on release. */
			offset?: Vec;
			/** Pressed on the empty inside of the frame: a click without moving lets go (R-127). */
			fromFrame?: boolean;
			/** The picture pressed on there, which a click selects as it would beside the frame (R-128). */
			tap?: Tap;
			/** Pressed on writing that came with an object: a click without moving takes it alone. */
			only?: string;
	  }
	| {
			mode: "scale";
			originals: Stroke[];
			drafts: Stroke[];
			frame: Frame;
			anchor: Vec;
			handle: Vec;
			/** How far the grabbed handle stands outside the object, in board units, with sign. */
			pad: Vec;
	  }
	| {
			mode: "vertex";
			originals: Stroke[];
			drafts: Stroke[];
			index: number;
	  }
	| {
			mode: "adjust";
			originals: Stroke[];
			drafts: Stroke[];
	  }
	| {
			mode: "endpoint";
			originals: Stroke[];
			drafts: Stroke[];
			/** Which end of the line is being dragged (R-041). */
			index: 0 | 1;
	  }
	| {
			mode: "rotate";
			originals: Stroke[];
			drafts: Stroke[];
			frame: Frame;
			startAngle: number;
			/** The angle of the group's frame while it is being turned. */
			frameRot: number;
	  }
	| {
			mode: "marquee";
			start: Vec;
			additive: boolean;
			base: string[];
			baseCarried: string[];
			rect: Rect | null;
			tap?: Tap;
	  }
	| {
			mode: "lasso";
			additive: boolean;
			base: string[];
			baseCarried: string[];
			path: Vec[];
			tap?: Tap;
	  };

/** A picture pressed on (R-128): selected on release if the pointer stayed where it was pressed. */
type Tap = { id: string; sx: number; sy: number; alone: boolean };

/** Whether a lasso goes round the whole box of an element. */
const holds = (loop: Vec[], el: Stroke): boolean =>
	elementCorners(el).every(([x, y]) => pointInPolygon(loop, x, y));

const withRect = (el: Stroke, r: Rect): Stroke => ({
	...el,
	points: [
		[r.minX, r.minY, 0.5],
		[r.maxX, r.maxY, 0.5],
	],
});

/** How far (px) the text tool, or a press on a picture (R-128), may move and still count as a click. */
const TEXT_DRAG_SLOP = 6;

/** The narrowest a text area made by dragging is, in board units. */
const MIN_TEXT_AREA = 40;

/** How much wider than a line its frame is, in screen px, so its handles do not sit on its end dots. */
const LINE_FRAME_PAD_PX = 16;

/** How far (px) the right button may move and still count as a click, not a pan. */
const RIGHT_CLICK_SLOP = 4;

/** The tools that drag out an element from two corners: line, shape and the sheets (R-033, R-084, R-132). */
const isShapeTool = (t: Settings["tool"]): boolean =>
	t === "line" || t === "shape" || t === "plane" || t === "space";

/** The tools that draw a freehand stroke directly on the canvas (R-131). */
const isFreehandTool = (t: Settings["tool"]): boolean =>
	t === "pen" || t === "highlighter";

/** Turns pointer input into board changes: draws with pen/mouse, ignores touch (palm rejection). */
export class Controller {
	private activeId: number | null = null;
	private current: Stroke | null = null;
	private lastZ = 0;
	private panFrom: { x: number; y: number } | null = null;
	/** Set while the right button is down: where it went down and whether it has moved (R-029). */
	private rightPress: { x: number; y: number; moved: boolean } | null = null;
	/** Where the text tool was pressed (board and screen), until it is released (R-044). */
	private textStart: { world: Vec; sx: number; sy: number } | null = null;
	private selectedIds: string[] = [];
	/** The selected elements that are there only as writing on a selected object (R-163). */
	private carried = new Set<string>();
	private clipboardCarried = new Set<number>();
	/** The angle of a group's frame, so a turned group keeps the size of its frame. */
	private groupRot = 0;
	/** The text whose field is open, and how tall the field is in board units. */
	private textField: { id: string; h: number } | null = null;
	/** Called before a press is read as a grab of the selection: an open text field closes first. */
	onBeforeSelect?: () => void;
	/** The selection as it was before a live style preview (R-031), until it is committed. */
	private styleBase: Stroke[] | null = null;
	/** Elements copied with copySelected, pasted by paste (not shared between clients). */
	private clipboard: Stroke[] = [];
	private edit: Edit | null = null;
	/** Waits for the pen to rest at the end of a stroke (R-095). */
	private holdTimer: ReturnType<typeof setTimeout> | null = null;
	/** Where the pen last rested, in screen px; a move beyond the slop starts the wait again. */
	private holdAnchor: { x: number; y: number } | null = null;
	/**
	 * Set once the stroke in progress has snapped to a shape while the pen is still down: the
	 * stroke as drawn (kept for undo), where the pen was, and the ends the shape can be dragged by.
	 */
	private snapped: {
		orig: Stroke;
		at: [number, number];
		start: [number, number];
		end: [number, number];
		square: boolean;
		fixed: boolean;
	} | null = null;
	/** The plane whose graph is being looked around (R-126): a drag on its sheet moves the graph. */
	private graph: string | null = null;
	/**
	 * A drag or a pinch of the graph in progress: the plane before it (for the undo step), the
	 * preview at the last change in the number of pointers and now, and where that change was.
	 */
	private graphMove: {
		base: Stroke;
		start: Stroke;
		draft: Stroke;
		from: Vec;
		spread: number;
		n: number;
		/** Set while the press may still be a tap (R-162): where it began and with what. */
		tap: { at: Vec; type: string } | null;
		/** The point being slid along its graph, if the press began on one. */
		mark: string | null;
	} | null = null;
	/** The place a press in graph mode would take, shown over the plane (R-162). */
	private hot: Spot | null = null;
	/** The wheel's zoom of the graph, shown at once and recorded as one step once the wheel rests. */
	private graphWheel: {
		base: Stroke;
		draft: Stroke;
		timer: ReturnType<typeof setTimeout>;
	} | null = null;
	/** What of the graph in hand has yet to go to the others, and what has gone (R-126). */
	private graphShare: {
		next: Stroke | null;
		sent: boolean;
		last: number;
		timer: ReturnType<typeof setTimeout> | null;
	} = { next: null, sent: false, last: Number.NEGATIVE_INFINITY, timer: null };
	/** Called with a task when a new element has joined it by itself (R-150). */
	onTaskJoin: ((id: string) => void) | null = null;
	private taskCache: { version: number; list: Task[] } | null = null;
	/** While elements of tasks are dragged: how the tasks follow them, and how they look now. */
	private taskDrag: {
		carry: ReturnType<typeof carryTasks>;
		now: Task[];
	} | null = null;
	/** Called at every step of a drag that takes elements of a task along. */
	onTasksMoved: (() => void) | null = null;
	/** Called when the selected image changes, so the UI can show or hide its controls. */
	onSelectionChange: (() => void) | null = null;
	/** Called with a text element when it is double-clicked, so the UI can edit its content. */
	onTextEdit: ((el: Stroke) => void) | null = null;
	/**
	 * Called when the text tool is released: with the board position of a click, or with the top
	 * left corner and the size of the area that was dragged (R-044); the UI then asks for the text.
	 */
	onTextRequest:
		| ((at: [number, number], area?: { w: number; h: number }) => void)
		| null = null;
	/** Called when the right button is released without moving, so the UI can open its menu. */
	onRightClick: ((e: PointerInput) => void) | null = null;
	/** The element under the cursor in the select tool, shown with a light outline (R-112). */
	private hovered: Stroke | null = null;
	/** When the object under the cursor was last looked for, in ms. */
	private lastHoverAt = 0;
	/** A move swallowed by the throttle, looked for when the window is over (the resting place counts). */
	private hoverPending: PointerInput | null = null;
	private hoverTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(
		private board: Board,
		private renderer: Renderer,
		private settings: Settings,
		private viewport: Viewport,
		private authorId: string,
		private newId: () => string,
	) {
		// The list of selected elements is derived from the board: let it go with every change,
		// or an erased element stays alive in it until the selection is read again (R-100).
		this.renderer.setCards?.(() => cardsOf(this.tasks()));
		board.onChange(() => {
			this.selectedCache = null;
			// The hovered object may be gone, or a new version of it (erased or changed remotely).
			const h = this.hovered;
			if (h && this.board.get(h.id) !== h) this.setHovered(null);
			// The plane in graph mode was erased (here or by someone else): the mode ends with it.
			if (this.graph && !this.board.get(this.graph)) this.dropGraph();
		});
	}

	/** The selected image, if any. */
	get selected(): Stroke | null {
		return this.selection[0] ?? null;
	}

	/** The selected elements that are still on the board. */
	get selection(): Stroke[] {
		if (this.selectedIds.length === 0) return [];
		const c = this.selectedCache;
		if (c && c.version === this.board.version && c.ids === this.selectedIds)
			return c.list;
		// The page asks for this several times in every render, which is every frame of a zoom: it
		// is counted once per change of the board or of the selection (and with a set, not a scan
		// of the ids for every element).
		const ids = new Set(this.selectedIds);
		const list = this.board.strokes.filter((s) => ids.has(s.id));
		this.selectedCache = {
			version: this.board.version,
			ids: this.selectedIds,
			list,
		};
		return list;
	}

	private selectedCache: {
		version: number;
		ids: string[];
		list: Stroke[];
		bounds?: Rect | null;
	} | null = null;

	/** The owner took away our right to draw: a drag only moves the view and nothing changes (R-016). */
	readOnly = false;

	/** True while the board is being dragged (hand tool, middle or right button). */
	get panning(): boolean {
		return this.panFrom !== null;
	}

	/** The selection without what only came along with it: what a change of style is for (R-163). */
	get styled(): Stroke[] {
		const sel = this.selection;
		return this.carried.size === 0
			? sel
			: sel.filter((s) => !this.carried.has(s.id));
	}

	/** True when the selection holds writing that came with an object (R-163). */
	get hasAnnotations(): boolean {
		return this.selection.some((s) => this.carried.has(s.id));
	}

	/** Lets go of what came along, keeping the objects themselves (R-163). */
	onlyObject(): void {
		this.select(this.styled.map((s) => s.id));
	}

	/**
	 * Selects the elements and, with them, what is written on those of them listed in `hosts`
	 * (R-163). What is listed in `ids` itself counts as selected in its own right.
	 */
	private selectWithAnnotations(ids: string[], hosts: string[] = ids): void {
		const found = annotationsOf(this.board, this.elements(hosts)).filter(
			(id) => !ids.includes(id),
		);
		this.select([...ids, ...found], found);
	}

	private elements(ids: string[]): Stroke[] {
		return ids.flatMap((id) => this.board.get(id) ?? []);
	}

	/** Shift on an element: it joins the selection or leaves it, with what is written on it. */
	private toggleSelected(id: string, alone: boolean): void {
		const on = this.selectedIds.includes(id);
		const along = alone ? [] : annotationsOf(this.board, this.elements([id]));
		if (on) {
			const gone = new Set([id, ...along.filter((x) => this.carried.has(x))]);
			this.select(
				this.selectedIds.filter((x) => !gone.has(x)),
				[...this.carried].filter((x) => !gone.has(x)),
			);
			return;
		}
		const added = along.filter((x) => !this.selectedIds.includes(x));
		this.select(
			[...this.selectedIds, id, ...added],
			[...this.carried, ...added],
		);
	}

	/** True while a selection is being turned by its handle. */
	get rotating(): boolean {
		return this.edit?.mode === "rotate";
	}

	/** True when the pointer (screen px) is on the turning handle of the selection. */
	overRotate(clientX: number, clientY: number): boolean {
		if (this.edit || this.settings.tool !== "select") return false;
		const frame = this.frameFor(this.selection, this.groupRot);
		if (!frame) return false;
		const px = 1 / this.viewport.scale;
		const p = this.viewport.toWorld(clientX, clientY);
		return (
			hitFrameHandle(frame, p, HANDLE_PX * px, ROT_OFFSET_PX * px) === "rot"
		);
	}

	/** The erasing of the drag in progress, so it is undone in one go. */
	private erasing: { erase(id: string): boolean; done(): void } | null = null;

	/** True while the laser tool is pressed: its points go on being reported. */
	private laserOn = false;
	/** Called with a board point of the laser's trail; `start` for the first of a press. */
	onLaser: ((at: [number, number], start: boolean) => void) | null = null;

	/** The pen or mouse pointer of the gesture in progress, if any. */
	get activePointer(): number | null {
		return this.activeId;
	}

	/** True while a pen or mouse pointer is down (touch gestures must then be ignored). */
	get busy(): boolean {
		return this.activeId !== null;
	}

	pointerDown(e: PointerInput): void {
		if (e.pointerType === "touch" || this.activeId !== null) return;
		const button = e.button ?? 0;
		if (button > 2) return; // back, forward and eraser buttons do nothing
		this.clearHover(); // a gesture begins: the hover must not stay (R-112)
		this.activeId = e.pointerId;
		if (button === 2) {
			// Right button: pan for a moment, whatever the tool; a click opens the menu.
			this.rightPress = { x: e.clientX, y: e.clientY, moved: false };
			this.panFrom = { x: e.clientX, y: e.clientY };
			return;
		}
		if (button === 0 && this.settings.tool === "laser") {
			// The red pointer: a trail that fades, shown to everyone and kept nowhere. Pointing is
			// not drawing, so it also works when drawing was taken away.
			this.laserOn = true;
			this.onLaser?.(this.viewport.toWorld(e.clientX, e.clientY), true);
			return;
		}
		if (button === 1 || this.settings.tool === "pan" || this.readOnly) {
			this.panFrom = { x: e.clientX, y: e.clientY };
			return;
		}
		if (this.settings.tool === "select") {
			if (this.graph) {
				// In graph mode a press on the sheet moves the graph; anywhere else it leaves the mode
				// and is a usual click (R-126).
				if (this.overGraph(e.clientX, e.clientY))
					this.graphPoints([[e.clientX, e.clientY]], e.pointerType);
				else this.exitGraph();
			}
			if (!this.graphMove) this.startSelect(e);
			this.onSelectionChange?.(); // the panel of tools steps aside while the pointer is down
			return;
		}
		// Anything that draws starts clean: what was selected before is let go of.
		if (
			[
				"pen",
				"highlighter",
				"line",
				"shape",
				"text",
				"plane",
				"space",
			].includes(this.settings.tool)
		)
			this.select(null);
		if (this.settings.tool === "eraser") {
			this.erase(e);
			return;
		}
		if (this.settings.tool === "text") {
			// Acted on at release, so the text field is not stolen back by this click.
			this.textStart = {
				world: this.viewport.toWorld(e.clientX, e.clientY),
				sx: e.clientX,
				sy: e.clientY,
			};
			return;
		}
		const tool = this.settings.tool;
		const start = this.point(e);
		this.current = {
			id: this.newId(),
			authorId: this.authorId,
			color: this.settings.color,
			size: this.settings.size,
			z: this.nextZ(),
			...(isShapeTool(tool)
				? {
						kind:
							tool === "shape"
								? (this.settings.shape ?? "rect")
								: tool === "plane" || tool === "space"
									? tool
									: "line",
					}
				: {}),
			...this.newLook(tool),
			points: isShapeTool(tool) ? [start, [...start]] : [start],
		};
		this.renderer.drawLive(this.current);
		this.armHold(e);
	}

	pointerMove(e: PointerInput): void {
		if (e.pointerId !== this.activeId) return;
		if (this.panFrom) {
			const press = this.rightPress;
			if (
				press &&
				Math.hypot(e.clientX - press.x, e.clientY - press.y) > RIGHT_CLICK_SLOP
			) {
				press.moved = true;
			}
			this.viewport.panBy(
				e.clientX - this.panFrom.x,
				e.clientY - this.panFrom.y,
			);
			this.panFrom = { x: e.clientX, y: e.clientY };
			if (this.renderer.moveView) this.renderer.moveView();
			else this.renderer.redraw(this.board.strokes);
			return;
		}
		if (this.laserOn) {
			this.onLaser?.(this.viewport.toWorld(e.clientX, e.clientY), false);
			return;
		}
		if (this.graphMove) {
			this.graphPoints([[e.clientX, e.clientY]], e.pointerType);
			return;
		}
		if (this.edit) {
			this.dragEdit(e);
			return;
		}
		if (this.settings.tool === "eraser") {
			this.erase(e);
			return;
		}
		if (this.textStart) {
			this.renderer.setMarquee?.(this.textArea(e));
			return;
		}
		if (!this.current) return;
		if (this.snapped) {
			this.moveSnapped(e);
			return;
		}
		if (this.current.kind) {
			// A shape only needs where it ends.
			// A new object each time: what is computed from an element (its parts, its paths) is kept
			// per object, so an object that changes under it would keep an old, smaller shape.
			const [a] = this.current.points;
			this.current = {
				...this.current,
				points: [
					a,
					isSheetKind(this.current.kind)
						? this.planeEnd(a, this.point(e))
						: this.shapeEnd(e, this.current),
				],
			};
			this.renderer.drawLive(this.current);
			return;
		}
		const events = e.getCoalescedEvents?.() ?? [];
		for (const p of events.length ? events : [e]) {
			this.current.points.push(this.point(p));
		}
		this.renderer.drawLive(this.current);
		this.armHold(e);
	}

	pointerUp(e: PointerInput): void {
		if (e.pointerId !== this.activeId) return;
		this.finishPointer(e);
		// Whatever the gesture was, the UI is told it is over (the panel of tools comes back).
		this.onSelectionChange?.();
	}

	private finishPointer(e: PointerInput): void {
		this.activeId = null;
		this.clearHold();
		// What one drag of the eraser took is one undo step (R-078).
		this.erasing?.done();
		this.erasing = null;
		this.laserOn = false;
		this.panFrom = null;
		const press = this.rightPress;
		this.rightPress = null;
		if (press) {
			if (!press.moved) this.onRightClick?.(e);
			return;
		}
		if (this.textStart) {
			const area = this.textArea(e);
			this.textStart = null;
			this.renderer.setMarquee?.(null);
			const here = this.viewport.toWorld(e.clientX, e.clientY);
			if (area) {
				this.onTextRequest?.([area.minX, area.minY], {
					w: Math.max(MIN_TEXT_AREA, area.maxX - area.minX),
					h: area.maxY - area.minY,
				});
			} else {
				this.onTextRequest?.(here);
			}
			return;
		}
		if (this.graphMove) {
			this.graphRelease(true);
			return;
		}
		if (this.edit) {
			this.finishEdit();
			return;
		}
		if (!this.current) return;
		if (isSheetKind(this.current.kind)) {
			this.finishPlane(e);
			return;
		}
		if (this.snapped) {
			this.commitSnapped();
			return;
		}
		if (this.current.kind) {
			const [a] = this.current.points; // Shift as it is on release
			this.current = {
				...this.current,
				points: [a, this.shapeEnd(e, this.current)],
			};
		}
		if (this.current.kind && this.tooSmall(this.current)) {
			this.current = null;
			this.renderer.drawLive(null);
			return;
		}
		this.addDrawn(this.current);
		this.current = null;
		this.renderer.drawLive(null);
		this.renderer.redraw(this.board.strokes);
		// Nothing is selected and the tool stays as it was, so the next shape is drawn at once (R-059).
	}

	/** Starts (or restarts, when the pen has moved on) the wait for the pen to rest (R-095). */
	private armHold(e: PointerInput): void {
		if (!this.settings.snapShapes || !isFreehandTool(this.settings.tool))
			return;
		const a = this.holdAnchor;
		if (a && Math.hypot(e.clientX - a.x, e.clientY - a.y) <= HOLD_SLOP) return;
		this.clearHold();
		this.holdAnchor = { x: e.clientX, y: e.clientY };
		this.holdTimer = setTimeout(() => this.snapNow(), HOLD_MS);
	}

	private clearHold(): void {
		if (this.holdTimer) clearTimeout(this.holdTimer);
		this.holdTimer = null;
		this.holdAnchor = null;
	}

	/**
	 * The pen has rested at the end of a stroke: if the stroke is a line, ellipse, rectangle or
	 * triangle, it becomes that shape, which can still be adjusted until the pen is lifted (R-095).
	 */
	private snapNow(): void {
		this.holdTimer = null;
		const cur = this.current;
		if (!cur || cur.kind || this.activeId === null || this.snapped) return;
		const r = recognizeShape(cur.points);
		if (!r) return;
		const [a, b] = r.points;
		const last = cur.points[cur.points.length - 1];
		this.snapped = {
			orig: cur,
			at: [last[0], last[1]],
			start: [a[0], a[1]],
			end: [b[0], b[1]],
			square:
				r.kind !== "line" &&
				Math.abs(Math.abs(b[0] - a[0]) - Math.abs(b[1] - a[1])) < 1e-6,
			// A turned box or free vertices are not dragged by an end.
			fixed: !!r.rot || r.kind === "triangle",
		};
		const { dash, ...rest } = cur;
		this.current = {
			...rest,
			// Shapes have no natural pen (R-073).
			...(dash === "dashed" || dash === "dotted" ? { dash } : {}),
			kind: r.kind,
			points: r.points,
			...(r.rot ? { rot: r.rot } : {}),
			...(r.verts ? { verts: r.verts } : {}),
		};
		this.renderer.drawLive(this.current);
	}

	/** The pen moves on while holding a snapped shape: its end follows, as with Shift (R-024). */
	private moveSnapped(e: PointerInput): void {
		const s = this.snapped;
		const cur = this.current;
		if (!s || !cur || s.fixed) return;
		const p = this.point(e);
		const line = cur.kind === "line";
		const [x, y] = constrainEnd(
			line ? "line" : "rect",
			s.start,
			[s.end[0] + p[0] - s.at[0], s.end[1] + p[1] - s.at[1]],
			line || s.square,
		);
		this.current = { ...cur, points: [cur.points[0], [x, y, 0.5]] };
		this.renderer.drawLive(this.current);
	}

	/**
	 * Puts a snapped shape on the board: first the stroke as it was drawn, then the shape in its
	 * place, so one undo brings the stroke back (R-095).
	 */
	private commitSnapped(): void {
		const s = this.snapped;
		const shape = this.current;
		this.snapped = null;
		this.current = null;
		if (s && shape) {
			const { task, card } = this.addDrawn(s.orig);
			this.board.updateElement(
				this.authorId,
				withTask(shape, task, false, card),
			);
		}
		this.renderer.drawLive(null);
		this.renderer.redraw(this.board.strokes);
	}

	pointerCancel(e: PointerInput): void {
		// A press taken away by the browser is no tap: it puts no point (R-162).
		if (this.graphMove) this.graphMove.tap = null;
		this.pointerUp(e);
	}

	/**
	 * The pointer moved without anything pressed: in the select tool at rest, show which object a
	 * click would grab (R-112). A touch pointer never hovers — a finger pans the view (R-070).
	 */
	pointerHover(e: PointerInput): void {
		if (
			this.graph &&
			this.activeId === null &&
			e.pointerType !== "touch" &&
			this.overGraph(e.clientX, e.clientY)
		) {
			// Over the plane in graph mode: what a tap would put a point on (R-162).
			const spot = this.spotUnder([e.clientX, e.clientY], e.pointerType);
			this.clearHover();
			this.setHot(spot);
			return;
		}
		if (!this.hoverAllowed(e)) {
			this.clearHover();
			return;
		}
		const wait = HOVER_MS - (Date.now() - this.lastHoverAt);
		if (wait <= 0) {
			// A fresh check supersedes a throttled one still waiting: its position is the newer.
			if (this.hoverTimer) clearTimeout(this.hoverTimer);
			this.hoverTimer = null;
			this.hoverPending = null;
			this.lastHoverAt = Date.now();
			this.lookUnder(e);
			return;
		}
		// Throttled (the eye does not see 20 Hz), but the last move is kept and looked for when
		// the window is over: where the cursor rests must be the one that glows.
		this.hoverPending = e;
		if (!this.hoverTimer)
			this.hoverTimer = setTimeout(() => {
				this.hoverTimer = null;
				const pending = this.hoverPending;
				this.hoverPending = null;
				if (pending) {
					if (!this.hoverAllowed(pending)) {
						this.setHovered(null);
						return;
					}
					this.lastHoverAt = Date.now();
					this.lookUnder(pending);
				}
			}, wait);
	}

	/** Clears the hover at once: the pointer left the board, a gesture began, the tool or view changed. */
	clearHover(): void {
		if (this.hoverTimer) clearTimeout(this.hoverTimer);
		this.hoverTimer = null;
		this.hoverPending = null;
		this.lastHoverAt = 0;
		this.setHovered(null);
		this.setHot(null);
	}

	/** Looks for the object under the pointer's position and shows it (at most every HOVER_MS). */
	private lookUnder(e: PointerInput): void {
		const p = this.viewport.toWorld(e.clientX, e.clientY);
		this.setHovered(this.objectUnder(p));
	}

	/** Whether a hover may be looked for now: only in select, at rest, mouse or hovering pen. */
	private hoverAllowed(e: PointerInput): boolean {
		if (e.pointerType === "touch") return false;
		// A pen tells contact by pressure, not `buttons`: a hovering pen can send pointermove with
		// buttons=1 while the tip is off the glass, and buttons alone would kill its hover (R-112).
		// A mouse has no pressure, so for it the buttons decide.
		const contact =
			e.pointerType === "pen" ? e.pressure > 0 : (e.buttons ?? 0) !== 0;
		if (contact) return false;
		if (this.settings.tool !== "select" || this.readOnly) return false;
		if (
			this.activeId !== null ||
			this.edit ||
			this.panFrom ||
			this.current ||
			this.laserOn ||
			this.textStart
		)
			return false;
		if (this.selection.length > HOVER_MAX_SELECTION) return false;
		// Over the sheet in graph mode a press moves the graph: nothing there would be grabbed.
		if (this.overGraph(e.clientX, e.clientY)) return false;
		return true;
	}

	/** The object a click at `p` would grab, unless it is already selected or a handle is there. */
	private objectUnder(p: Vec): Stroke | null {
		if (this.overAnyHandle(p)) return null; // a handle wins: the click would grab it instead
		const hit = this.pickObject(p[0], p[1]);
		if (hit && this.selectedIds.includes(hit.id)) return null; // already glowing (R-058)
		return hit;
	}

	/** Sets the hovered object and tells the renderer, but only when it actually changed. */
	private setHovered(el: Stroke | null): void {
		if (this.hovered === el) return;
		this.hovered = el;
		this.renderer.setHover?.(el);
	}

	/**
	 * The topmost element a direct click at (x, y) grabs (R-072, R-118): queries the board's
	 * spatial index around the point and scans only those candidates from the top.
	 */
	private pickObject(x: number, y: number): Stroke | null {
		const reach = HIT_PX / this.viewport.scale;
		return (
			findObjectHit(this.board.queryPoint(x, y, reach), x, y, reach) ?? null
		);
	}

	/** True when the board point is on any handle of the active selection (R-047, R-041, R-112). */
	private overAnyHandle(p: Vec): boolean {
		const sel = this.selection;
		if (sel.length === 0) return false;
		const px = 1 / this.viewport.scale;
		const dots = this.vertexDots(sel);
		if (
			dots?.some((d) => Math.hypot(p[0] - d[0], p[1] - d[1]) <= HANDLE_PX * px)
		)
			return true;
		const adjustPoint = this.adjustAt(sel);
		if (
			adjustPoint &&
			Math.hypot(p[0] - adjustPoint[0], p[1] - adjustPoint[1]) <= HANDLE_PX * px
		)
			return true;
		if (sel.length === 1 && sel[0].kind === "line") {
			if (
				lineEnds(sel[0]).some(
					(end) => Math.hypot(p[0] - end[0], p[1] - end[1]) <= HANDLE_PX * px,
				)
			)
				return true;
		}
		const frame = this.frameFor(sel, this.groupRot);
		return (
			frame !== null &&
			hitFrameHandle(frame, p, HANDLE_PX * px, ROT_OFFSET_PX * px) !== null
		);
	}

	/** The line style and opacity new elements get from the settings, where they fit the tool. */
	private newLook(tool: Settings["tool"]): {
		dash?: Dash;
		opacity?: number;
		arrow?: Arrow;
	} {
		const style = this.settings.lineStyle;
		let dash: Dash | undefined;
		if (isFreehandTool(tool) && style && style !== "solid") dash = style;
		if (
			(tool === "line" || tool === "shape") &&
			(style === "dashed" || style === "dotted")
		)
			dash = style;
		const opacity = this.settings.opacity;
		const arrow = this.settings.arrow;
		return {
			...(dash ? { dash } : {}),
			...(tool === "line" && arrow && arrow !== "none" ? { arrow } : {}),
			...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
		};
	}

	/**
	 * The area dragged with the text tool so far, in board coordinates; null while the pointer has
	 * hardly left where it was pressed, which is a click.
	 */
	private textArea(e: PointerInput): Rect | null {
		const start = this.textStart;
		if (
			!start ||
			Math.hypot(e.clientX - start.sx, e.clientY - start.sy) <= TEXT_DRAG_SLOP
		)
			return null;
		const [x, y] = this.viewport.toWorld(e.clientX, e.clientY);
		return {
			minX: Math.min(start.world[0], x),
			minY: Math.min(start.world[1], y),
			maxX: Math.max(start.world[0], x),
			maxY: Math.max(start.world[1], y),
		};
	}

	/** Adds a text element at a board position, an area with a `width` (R-044); blank text is ignored. */
	addText(
		text: string,
		x: number,
		y: number,
		width?: number,
		look?: {
			color?: string;
			size?: number;
			fontSize?: number;
			font?: Stroke["font"];
			opacity?: number;
		},
	): void {
		if (!text.trim()) return;
		const settings = this.newLook("text");
		const opacity =
			look?.opacity !== undefined ? look.opacity : settings.opacity;
		this.addDrawn({
			id: this.newId(),
			authorId: this.authorId,
			color: look?.color ?? this.settings.color,
			size: look?.size ?? this.settings.size,
			z: this.nextZ(),
			kind: "text",
			text,
			...(width ? { width } : {}),
			...(look?.fontSize ? { fontSize: look.fontSize } : {}),
			...(look?.font ? { font: look.font } : {}),
			...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
			points: [[x, y, 0.5]],
		});
		this.renderer.redraw(this.board.strokes);
	}

	/** The tasks of the board, by number (R-150), as they look: a drag takes its elements along. */
	tasks(): Task[] {
		if (this.taskDrag) return this.taskDrag.now;
		const c = this.taskCache;
		if (c && c.version === this.board.version) return c.list;
		const list = tasksOf(this.board.strokes);
		this.taskCache = { version: this.board.version, list };
		return list;
	}

	/** What may be done with the tasks of the selection. */
	taskActions(): TaskActions {
		const sel = this.selection;
		// Most selections have no task near them: the tasks of the board need not be counted.
		return taskActions(sel, sel.some((s) => s.task) ? this.tasks() : []);
	}

	/** Selects every element of a task. */
	selectTask(id: string): void {
		const task = this.tasks().find((t) => t.id === id);
		if (task) this.select(task.ids);
	}

	/** Makes a new task of the selection; its pictures are the prompt. */
	newTask(): boolean {
		const task = this.newTaskId();
		const card = this.selection.find((el) => el.card)?.card;
		return this.retag((el) =>
			withTask(el, task, el.kind === "image" || !!el.prompt, card),
		);
	}

	/** Adds the loose elements of the selection to the task that is in it. */
	addToTask(): boolean {
		const task = this.taskActions().addTo?.id;
		if (!task) return false;
		const card = this.cardOf(task);
		return this.retag((el) =>
			el.task ? el : withTask(el, task, !!el.prompt, card),
		);
	}

	/** Gives the selected whole task a card (R-152), or takes it away. */
	setCard(look: CardLook | null): boolean {
		if (this.taskActions().release !== "dissolve") return false;
		const card = look ? cardValue(look) : undefined;
		return this.retag((el) => (el.card === card ? el : withCard(el, card)));
	}

	/** The card of a task, as it is written on its elements. */
	private cardOf(task: string): string | undefined {
		const card = this.tasks().find((t) => t.id === task)?.card;
		return card && cardValue(card);
	}

	/** Takes the selection out of its tasks. */
	leaveTask(): boolean {
		return this.retag((el) => (el.task ? withTask(el, undefined) : el));
	}

	/** Marks the selected elements of tasks as part of the prompt, or as the work on it. */
	setPrompt(on: boolean): boolean {
		return this.retag((el) =>
			el.task && !!el.prompt !== on ? withTask(el, el.task, on) : el,
		);
	}

	/** Changes what tasks the selection is in, as one undo step; false if nothing changed. */
	private retag(change: (el: Stroke) => Stroke): boolean {
		if (this.readOnly) return false;
		const changed = this.selection.flatMap((el) => {
			const next = change(el);
			return next === el ? [] : [next];
		});
		if (!this.board.updateMany(this.authorId, changed)) return false;
		this.showFrame();
		this.renderer.redraw(this.board.strokes);
		this.onSelectionChange?.();
		return true;
	}

	private newTaskId(): string {
		return `${this.nextZ().toString(36).padStart(9, "0")}-${this.newId()}`;
	}

	/**
	 * Adds an element someone has just drawn or typed: started close to a task, it joins it.
	 * Returns it as it landed on the board.
	 */
	private addDrawn(el: Stroke): Stroke {
		const [x, y] = el.points[0];
		const reach = TASK_REACH_PX / this.viewport.scale;
		const task = taskToJoin(
			this.board.queryRect({
				minX: x - reach,
				minY: y - reach,
				maxX: x + reach,
				maxY: y + reach,
			}),
			this.tasks(),
			[x, y],
			reach,
		);
		const done = task ? withTask(el, task, false, this.cardOf(task)) : el;
		this.board.addStroke(done);
		if (task) this.onTaskJoin?.(task);
		return done;
	}

	/** The box around the selection, in board units; null when nothing is selected. */
	selectionBounds(): Rect | null {
		const sel = this.selection;
		if (sel.length === 0) return null;
		const c = this.selectedCache;
		if (c?.list === sel && c.bounds !== undefined) return c.bounds;
		let box: Rect | null = null;
		for (const s of sel) box = unionRect(box, worldBounds(s));
		if (c?.list === sel) c.bounds = box;
		return box;
	}

	/** Adds an image element covering `rect` and selects it. Returns its id. */
	addImage(src: string, rect: Rect): string {
		if (this.readOnly) return "";
		const el = withRect(
			{
				id: this.newId(),
				authorId: this.authorId,
				color: "#000000",
				size: 1,
				z: this.nextZ(),
				kind: "image",
				src,
				points: [],
			},
			rect,
		);
		this.board.addStroke(el);
		this.renderer.redraw(this.board.strokes);
		this.select(el.id);
		return el.id;
	}

	/** Selects elements by id (null or an empty list clears the selection) and shows their frame. */
	/**
	 * Starts adding images one by one, as the pages of a PDF arrive (R-056): each appears at once
	 * and none is selected, and `done` makes the whole run one undo step.
	 */
	addImageBatch(): { add(src: string, rect: Rect): void; done(): void } {
		const batch = this.board.addBatch(this.authorId);
		return {
			add: (src, rect) => {
				if (this.readOnly) return;
				batch.add(
					withRect(
						{
							id: this.newId(),
							authorId: this.authorId,
							color: "#000000",
							size: 1,
							z: this.nextZ(),
							kind: "image",
							src,
							points: [],
						},
						rect,
					),
				);
				this.renderer.redraw(this.board.strokes);
			},
			done: () => batch.done(),
		};
	}

	select(ids: string | string[] | null, carried: string[] = []): void {
		this.dropStylePreview();
		this.carried = new Set(carried);
		this.groupRot = 0; // a new selection starts with an upright frame
		this.selectedIds =
			ids === null ? [] : Array.isArray(ids) ? [...ids] : [ids];
		// Graph mode belongs to the plane alone being selected (R-126).
		if (
			this.graph &&
			!(this.selectedIds.length === 1 && this.selectedIds[0] === this.graph)
		)
			this.dropGraph();
		this.setHovered(null); // what is selected now glows already, no hover on it (R-112)
		this.showFrame();
		this.onSelectionChange?.();
	}

	/** Removes everything selected, as one undo step. Returns false if nothing is selected. */
	deleteSelected(): boolean {
		if (this.readOnly) return false;
		if (!this.board.eraseMany(this.authorId, this.selectedIds)) return false;
		this.select(null);
		this.renderer.redraw(this.board.strokes);
		return true;
	}

	/** True when copySelected has put something to paste. */
	get hasClipboard(): boolean {
		return this.clipboard.length > 0;
	}

	/** Remembers the selection for paste. Returns false if nothing is selected. */
	copySelected(): boolean {
		const sel = this.selection;
		if (sel.length === 0) return false;
		this.clipboard = forCopy(sel, this.board.strokes);
		this.clipboardCarried = this.carriedPlaces(sel);
		return true;
	}

	/** What `copySelected` took, as it will be pasted (for the system clipboard). */
	get copied(): Stroke[] {
		return this.clipboard;
	}

	/**
	 * Adds copies of the clipboard on top, as one undo step, and selects them. Their middle lands
	 * on `at` (board coordinates, R-127), or they go a little below and right of the originals.
	 * Returns the new ids (empty if the clipboard is empty).
	 */
	paste(at?: [number, number]): string[] {
		if (this.readOnly) return [];
		return this.addCopies(this.clipboard, at, this.clipboardCarried);
	}

	/**
	 * Adds elements that came from outside, from the system clipboard (R-035), as new elements
	 * of this author on top, selected, as one undo step. Same placement as `paste`.
	 */
	pasteSource(els: ClipElement[], at?: [number, number]): string[] {
		if (this.readOnly) return [];
		return this.addCopies(
			els.map((el) => ({ ...el, id: "", authorId: this.authorId, z: 0 })),
			at,
		);
	}

	/**
	 * Puts an AI answer on the board (R-157): its elements as one new task centred at `at`, and
	 * the marks as they are (they carry the task they join), in one undo step. The answer is
	 * selected, so it can be moved at once.
	 */
	pasteAnswer(
		answer: ClipElement[],
		at: [number, number],
		marks: ClipElement[],
	): string[] {
		if (this.readOnly || answer.length + marks.length === 0) return [];
		const own = (el: ClipElement): Stroke => ({
			...el,
			id: this.newId(),
			authorId: this.authorId,
			z: this.nextZ(),
		});
		let copies: Stroke[] = [];
		if (answer.length > 0) {
			let box: Rect | null = null;
			const els = answer.map(own);
			for (const s of els) box = unionRect(box, worldBounds(s));
			const { minX, minY, maxX, maxY } = box as Rect;
			const dx = at[0] - (minX + maxX) / 2;
			const dy = at[1] - (minY + maxY) / 2;
			copies = retask(
				els.map((s) => translateEl(s, dx, dy)),
				() => this.newTaskId(),
			);
		}
		const added = marks.map(own);
		this.board.addMany(this.authorId, [...copies, ...added]);
		this.renderer.redraw(this.board.strokes);
		this.select((copies.length ? copies : added).map((s) => s.id));
		return [...copies, ...added].map((s) => s.id);
	}

	/** Copies the selection a little below and right of it and selects the copies. */
	duplicateSelected(): boolean {
		if (this.readOnly) return false;
		return (
			this.addCopies(
				forCopy(this.selection, this.board.strokes),
				undefined,
				this.carriedPlaces(this.selection),
			).length > 0
		);
	}

	/** Moves the selection above every other element, keeping its own order. */
	bringToFront(): boolean {
		if (this.readOnly) return false;
		const sel = this.selection;
		if (sel.length === 0) return false;
		const moved = sel.map((el) => ({ ...el, z: this.nextZ() }));
		return this.reorder(moved);
	}

	/** Moves the selection below every other element, keeping its own order. */
	sendToBack(): boolean {
		if (this.readOnly) return false;
		const sel = this.selection;
		if (sel.length === 0) return false;
		const lowest = minOf(this.board.strokes.map((s) => s.z));
		const moved = sel.map((el, i) => ({
			...el,
			z: lowest - sel.length + i,
		}));
		return this.reorder(moved);
	}

	/**
	 * Prepares a right click at a screen position: the object under it becomes the selection
	 * (unless it already is part of it); on empty space the selection is cleared. Returns
	 * whether there is an object there.
	 */
	contextTarget(clientX: number, clientY: number): boolean {
		const [x, y] = this.viewport.toWorld(clientX, clientY);
		// The empty inside of a group's frame belongs to the group.
		const group = this.selection;
		const frame = group.length > 1 ? frameOf(group, this.groupRot) : null;
		if (frame && pointInFrame(frame, [x, y])) return true;
		// The index returns the candidates around the point; the topmost hit wins as before.
		const reach = HIT_PX / this.viewport.scale;
		const hit = findObjectHit(this.board.queryPoint(x, y, reach), x, y, reach);
		if (!hit) {
			this.select(null);
			return false;
		}
		if (!this.selectedIds.includes(hit.id))
			this.selectWithAnnotations([hit.id]);
		return true;
	}

	/** Which places in the list hold writing that came along, so copies of it stay that. */
	private carriedPlaces(sel: Stroke[]): Set<number> {
		return new Set(sel.flatMap((s, i) => (this.carried.has(s.id) ? [i] : [])));
	}

	private addCopies(
		source: Stroke[],
		at?: [number, number],
		carried = new Set<number>(),
	): string[] {
		if (source.length === 0) return [];
		let box: Rect | null = null;
		for (const s of source) box = unionRect(box, worldBounds(s));
		const { minX, minY, maxX, maxY } = box as Rect;
		const [dx, dy] = at
			? [at[0] - (minX + maxX) / 2, at[1] - (minY + maxY) / 2]
			: [20, 20];
		const copies = retask(
			source.map((s) => ({
				...translateEl(s, dx, dy),
				id: this.newId(),
				authorId: this.authorId,
				z: this.nextZ(),
			})),
			() => this.newTaskId(),
		);
		this.board.addMany(this.authorId, copies);
		this.renderer.redraw(this.board.strokes);
		const ids = copies.map((s) => s.id);
		this.select(
			ids,
			ids.filter((_, i) => carried.has(i)),
		);
		return ids;
	}

	private reorder(moved: Stroke[]): boolean {
		if (!this.board.updateMany(this.authorId, moved)) return false;
		this.renderer.redraw(this.board.strokes);
		return true;
	}

	/**
	 * Shows a style change on the selection at once, without history and without sending it
	 * (a slider being dragged). `setProps` with the final value then records it as one step.
	 */
	previewStyle(patch: StylePatch): void {
		const base = this.styleBase ?? this.styled;
		if (base.length === 0) return;
		this.styleBase = base;
		const drafts = base.map((el) => applyStyle(el, patch));
		for (const d of drafts) this.board.applyRemote({ t: "update", stroke: d });
		this.showFrame();
		this.renderer.redraw(this.board.strokes);
	}

	/** Puts the selection back as it was before an uncommitted preview. */
	private dropStylePreview(): void {
		const base = this.styleBase;
		if (!base) return;
		this.styleBase = null;
		for (const o of base) this.board.applyRemote({ t: "update", stroke: o });
		this.renderer.redraw(this.board.strokes);
	}

	/** Applies a style change to the selection as one undo step; false if nothing changed. */
	setProps(patch: StylePatch): boolean {
		if (this.readOnly) return false;
		this.dropStylePreview(); // record from the original, not from the preview
		const before = this.styled;
		const changed = before
			.map((el) => applyStyle(el, patch))
			.filter((next, i) => JSON.stringify(next) !== JSON.stringify(before[i]));
		if (changed.length === 0 || !this.board.updateMany(this.authorId, changed))
			return false;
		this.showFrame();
		this.renderer.redraw(this.board.strokes);
		return true;
	}

	/**
	 * The 3D sheet under a screen position, if it is what a click there would take (nothing lies
	 * on it there); null otherwise, and always when drawing is not allowed (R-132).
	 */
	spaceAt(clientX: number, clientY: number): string | null {
		if (this.readOnly) return null;
		const [x, y] = this.viewport.toWorld(clientX, clientY);
		const reach = HIT_PX / this.viewport.scale;
		const hit = findObjectHit(this.board.queryPoint(x, y, reach), x, y, reach);
		return hit?.kind === "space" ? hit.id : null;
	}

	/**
	 * The element in a mode of its own, a 3D sheet being turned (R-132) or a figure being drawn on
	 * (R-158): selected alone, it is shown without its frame meanwhile.
	 */
	private orbiting: string | null = null;

	/** Tells which element is in such a mode (null when none), so its frame is put away. */
	setOrbiting(id: string | null): void {
		this.orbiting = id;
		this.showFrame();
	}

	/** Tells the UI which text sits under a (double-clicked) screen position; false if none. */
	editTextAt(clientX: number, clientY: number): boolean {
		if (this.readOnly) return false;
		const [x, y] = this.viewport.toWorld(clientX, clientY);
		const reach = HIT_PX / this.viewport.scale;
		const texts = this.board
			.queryPoint(x, y, reach)
			.filter((s) => s.kind === "text");
		const hit = findObjectHit(texts, x, y, reach);
		if (hit) this.onTextEdit?.(hit);
		return !!hit;
	}

	/** The plane in graph mode, if any (R-126). */
	get graphId(): string | null {
		return this.graph;
	}

	/** True while the graph of the plane in graph mode is being dragged or pinched. */
	get graphDragging(): boolean {
		return this.graphMove !== null;
	}

	/**
	 * Puts the topmost plane under a (double-clicked) screen position in graph mode (R-126): it is
	 * selected without its frame, and a drag on its sheet moves the graph. False if there is none.
	 */
	enterGraphAt(clientX: number, clientY: number): boolean {
		if (this.readOnly) return false;
		const p = this.viewport.toWorld(clientX, clientY);
		const plane = this.board
			.queryPoint(p[0], p[1], 0)
			.filter((s) => s.kind === "plane" && onSheet(s, p))
			.at(-1);
		if (!plane) return false;
		return this.enterGraph(plane.id);
	}

	/** Puts a plane in graph mode (R-126). False if it is not a plane that may be changed. */
	enterGraph(id: string): boolean {
		if (this.readOnly || this.board.get(id)?.kind !== "plane") return false;
		this.select(id);
		this.graph = id;
		this.showFrame();
		this.showAids();
		this.onSelectionChange?.();
		return true;
	}

	/** Leaves graph mode: what was being moved is recorded, and the plane keeps its frame again. */
	exitGraph(): void {
		if (!this.graph) return;
		this.dropGraph();
		this.showFrame();
		this.onSelectionChange?.();
	}

	/** Ends graph mode, recording a gesture or a zoom of the wheel still in progress. */
	private dropGraph(): void {
		this.graphRelease();
		this.flushGraphWheel();
		this.graph = null;
		this.hot = null;
		this.showAids();
	}

	/** The plane in graph mode, while it is still on the board. */
	private graphPlane(): Stroke | null {
		if (this.settings.tool !== "select") return null;
		const el = this.graph ? this.board.get(this.graph) : undefined;
		return el?.kind === "plane" ? el : null;
	}

	/** True when a screen position is on the sheet of the plane in graph mode. */
	overGraph(clientX: number, clientY: number): boolean {
		const el = this.graphPlane();
		return !!el && onSheet(el, this.viewport.toWorld(clientX, clientY));
	}

	/**
	 * Moves the graph with one or two pointers on the sheet (screen px): the point of the plane
	 * under them stays under them, and two of them spread apart zoom it. When their number changes
	 * the gesture goes on from where the graph is. The others see it move; `graphRelease` ends it.
	 * A single press that stays put is a tap, which puts a point on a graph, and one that began on
	 * a point slides that point instead (R-162).
	 */
	graphPoints(points: Vec[], type = "mouse"): void {
		const el = this.graphPlane();
		if (!el || this.readOnly || points.length === 0) return;
		this.flushGraphWheel();
		const local = points
			.slice(0, 2)
			.map((q) => sheetOffset(el, this.viewport.toWorld(q[0], q[1])));
		const [a, b = a] = local;
		const mid: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		const spread = Math.max(1e-6, Math.hypot(a[0] - b[0], a[1] - b[1]));
		const g = this.graphMove;
		if (!g || g.n !== local.length) {
			const first = !g && local.length === 1;
			const mark = first ? this.fnPointUnder(el, points[0], type) : null;
			this.graphMove = {
				base: g?.base ?? el,
				start: el,
				draft: el,
				from: mid,
				spread,
				n: local.length,
				tap: first ? { at: points[0], type } : null,
				mark,
			};
			this.setHot(first && !mark ? this.spotUnder(points[0], type) : null);
			return;
		}
		if (g.tap) {
			const { at } = g.tap;
			if (
				Math.hypot(points[0][0] - at[0], points[0][1] - at[1]) <=
				graphSlop(type)
			)
				return;
			g.tap = null;
			this.setHot(null);
		}
		if (g.mark) {
			this.slideFnPoint(points[0], type);
			return;
		}
		const cell = g.start.cell ?? PLANE_CELL;
		const next = pinchView(
			g.start.view ?? [0, 0],
			cell,
			g.from,
			mid,
			g.n > 1 ? spread / g.spread : 1,
		);
		g.draft = applyStyle(g.start, {
			view: next.view,
			...(next.cell !== cell ? { cell: next.cell } : {}),
		});
		this.previewGraph(g.draft);
	}

	/**
	 * Records the drag or pinch of the graph, or of a point, as one undo step and sends it. With
	 * `lifted` (the pointer was let go of, not taken away) a press that stayed put is a tap.
	 */
	graphRelease(lifted = false): void {
		const g = this.graphMove;
		this.graphMove = null;
		if (!g) return;
		if (g.tap) {
			if (lifted && !g.mark) this.addFnPoint(g.tap.at, g.tap.type);
		} else this.commitGraph(g.base, g.draft);
		// A finger leaves nothing hovering behind.
		this.setHot(null);
	}

	/** True when the pointer is at a place a press would snap to or put a point on (R-162). */
	get graphSnapped(): boolean {
		return this.hot !== null;
	}

	/** Where a press at a screen position would put a point on the plane in graph mode. */
	private spotUnder(q: Vec, type: string, only?: string): Spot | null {
		const el = this.graphPlane();
		if (!el?.fns?.length || this.readOnly) return null;
		const p = this.viewport.toWorld(q[0], q[1]);
		if (!onSheet(el, p)) return null;
		const [dx, dy] = sheetOffset(el, p);
		const w = sheetWindow(el);
		const spot = snapOnGraph({
			fns: el.fns,
			x: w.view[0] + dx / w.cell,
			y: w.view[1] - dy / w.cell,
			reach: graphReach(type) / this.viewport.scale / w.cell,
			lo: w.lo,
			hi: w.hi,
			step: el.pi ? Math.PI / 12 : 0.5,
			only,
		});
		return spot && onWindow(el, spot.x, spot.y) ? spot : null;
	}

	/** The id of the point of a plane under a screen position. */
	private fnPointUnder(el: Stroke, q: Vec, type: string): string | null {
		const [dx, dy] = sheetOffset(el, this.viewport.toWorld(q[0], q[1]));
		const w = sheetWindow(el);
		let best: string | null = null;
		let bd = graphReach(type) / this.viewport.scale;
		for (const m of el.fnPoints ?? []) {
			const at = pointAt(m, el.fns ?? []);
			if (!at) continue;
			const d = Math.hypot(
				(at.x - w.view[0]) * w.cell - dx,
				(w.view[1] - at.y) * w.cell - dy,
			);
			if (d <= bd) {
				bd = d;
				best = m.id;
			}
		}
		return best;
	}

	/** Puts a point where a tap landed on a graph, as one undo step (R-162). */
	private addFnPoint(q: Vec, type: string): void {
		const el = this.graphPlane();
		const spot = this.spotUnder(q, type);
		if (!el || !spot) return;
		const fnPoints = el.fnPoints ?? [];
		const taken = fnPoints.some((m) => {
			const at = pointAt(m, el.fns ?? []);
			return at && Math.hypot(at.x - spot.x, at.y - spot.y) < 1e-6;
		});
		if (taken || fnPoints.length >= MAX_PLANE_POINTS) return;
		const mark = pointFrom(spot, this.newId(), nextPlaneName(fnPoints));
		this.commitGraph(el, applyStyle(el, { fnPoints: [...fnPoints, mark] }));
	}

	/** Moves the point being dragged along its graph, snapping as a tap does. */
	private slideFnPoint(q: Vec, type: string): void {
		const g = this.graphMove;
		const old = g?.start.fnPoints?.find((m) => m.id === g.mark);
		if (!g || !old) return;
		const spot = this.spotUnder(q, type, old.f);
		this.setHot(spot);
		if (!spot) return; // off its graph it stays where it was last
		const moved: PlanePoint = {
			...pointFrom(spot, old.id, old.name),
			...(old.hide ? { hide: true } : {}),
		};
		g.draft = applyStyle(g.start, {
			fnPoints: (g.start.fnPoints ?? []).map((m) =>
				m.id === old.id ? moved : m,
			),
		});
		this.previewGraph(g.draft);
	}

	private setHot(spot: Spot | null): void {
		const a = this.hot;
		if (a === spot || (a && spot && a.x === spot.x && a.y === spot.y)) return;
		this.hot = spot;
		this.showAids();
	}

	/** Hands the renderer what graph mode shows over its plane; null outside it. */
	private showAids(): void {
		const id = this.graph;
		this.renderer.setOverlay?.(
			id
				? (ctx, style) => {
						const el = this.board.get(id);
						if (el) drawGraphAids(ctx, el, this.hot, style);
					}
				: null,
		);
	}

	/**
	 * Zooms the graph by `factor` around a screen position on its sheet (the wheel); false when the
	 * position is not on the sheet of a plane in graph mode, so the board zooms instead.
	 */
	zoomGraph(clientX: number, clientY: number, factor: number): boolean {
		const el = this.graphPlane();
		if (!el || this.readOnly) return false;
		const p = this.viewport.toWorld(clientX, clientY);
		if (!onSheet(el, p)) return false;
		if (this.graphMove) return true; // a drag is on: the wheel waits
		const at = sheetOffset(el, p);
		const next = pinchView(
			el.view ?? [0, 0],
			el.cell ?? PLANE_CELL,
			at,
			at,
			factor,
		);
		const draft = applyStyle(el, { view: next.view, cell: next.cell });
		const w = this.graphWheel;
		if (w) clearTimeout(w.timer);
		this.graphWheel = {
			base: w?.base ?? el,
			draft,
			timer: setTimeout(() => this.flushGraphWheel(), GRAPH_WHEEL_MS),
		};
		this.previewGraph(draft);
		return true;
	}

	/** Records a zoom of the wheel that has not been recorded yet. */
	private flushGraphWheel(): void {
		const w = this.graphWheel;
		if (!w) return;
		this.graphWheel = null;
		clearTimeout(w.timer);
		this.commitGraph(w.base, w.draft);
	}

	/** Shows a moved graph, here at once and to the others in turn; no history is written. */
	private previewGraph(draft: Stroke): void {
		this.board.applyRemote({ t: "update", stroke: draft });
		this.renderer.setHighlight?.([draft]);
		this.renderer.redraw(this.board.strokes);
		const share = this.graphShare;
		share.next = draft;
		const wait = share.last + GRAPH_SEND_MS - Date.now();
		if (wait <= 0) this.shareGraph();
		else share.timer ??= setTimeout(() => this.shareGraph(), wait);
	}

	/** Sends the newest view of the graph in hand. */
	private shareGraph(): void {
		const share = this.graphShare;
		if (share.timer) clearTimeout(share.timer);
		share.timer = null;
		if (!share.next) return;
		share.sent = this.board.sendLive(share.next) || share.sent;
		share.next = null;
		share.last = Date.now();
	}

	/**
	 * A change of a graph came from the server (another person's, or the echo of an older view of
	 * ours): while this person moves that graph, theirs waits and ours is put back (true).
	 */
	keepGraph(el: Stroke): boolean {
		const mine = (this.graphMove ?? this.graphWheel)?.draft;
		if (mine?.id !== el.id) return false;
		this.board.applyRemote({ t: "update", stroke: mine });
		return true;
	}

	/** Puts the plane back as it was, then records the moved graph once: one undo step. */
	private commitGraph(base: Stroke, draft: Stroke): void {
		if (draft === base) return;
		const share = this.graphShare;
		if (share.timer) clearTimeout(share.timer);
		const { sent } = share;
		this.graphShare = {
			next: null,
			sent: false,
			last: Number.NEGATIVE_INFINITY,
			timer: null,
		};
		this.board.applyRemote({ t: "update", stroke: base });
		if (JSON.stringify(draft) !== JSON.stringify(base))
			this.board.endLive(this.authorId, base, draft);
		else if (sent) this.board.sendLive(base); // the others saw it move: put it back there
		this.showFrame();
		this.renderer.redraw(this.board.strokes);
		this.onSelectionChange?.(); // the panel shows the new cell
	}

	/** Sets a text element's content; blank content deletes it. */
	commitText(id: string, text: string): void {
		if (this.readOnly) return;
		const el = this.board.strokes.find((s) => s.id === id);
		if (!el) return;
		if (text.trim()) {
			this.board.updateMany(this.authorId, [{ ...el, text }]);
		} else {
			this.board.eraseMany(this.authorId, [id]);
			this.selectedIds = this.selectedIds.filter((x) => x !== id);
		}
		this.showFrame();
		this.renderer.redraw(this.board.strokes);
	}

	/**
	 * The field over an edited text grows with what is typed, before the text itself changes: the
	 * frame and its handles follow the field. Null when no field is open.
	 */
	fitTextFrame(field: { id: string; h: number } | null): void {
		const old = this.textField;
		if (old?.id === field?.id && old?.h === field?.h) return;
		this.textField = field;
		this.showFrame();
	}

	private showFrame(): void {
		this.showSelection(this.selection);
	}

	/**
	 * Puts the frame, the handles and the glow away while the view moves (R-060). The glow is a
	 * blurred shadow of every selected element, repainted at every frame of a scroll: with a big
	 * selection that alone made the scroll crawl.
	 */
	hideFrame(): void {
		this.clearHover(); // the view moves: the hover goes with the frame (R-112)
		if (this.edit || this.selection.length === 0) return;
		this.renderer.setHighlight?.([]);
		this.renderer.setSelection?.(null);
		this.renderer.setEndpoints?.(null);
		this.renderer.setVertices?.(null);
		this.renderer.setAdjust?.(null);
	}

	/** Brings them back once the view is still (not while the board is still being dragged). */
	restoreFrame(): void {
		if (this.edit || this.panning) return;
		this.showFrame();
	}

	/**
	 * Where the handle of the lone selected adjustable shape is on the board (its turn applied),
	 * or null when the selection has none (R-041).
	 */
	private adjustAt(els: Stroke[]): [number, number] | null {
		if (els.length !== 1) return null;
		const [el] = els;
		const [a, b] = el.points;
		if (!a || !b) return null;
		// A figure with corners has them to drag instead (R-047): the handle is for what has none.
		if (this.outline(el)) return null;
		const h = adjustHandle(
			el.kind ?? "stroke",
			[a[0], a[1]],
			[b[0], b[1]],
			el.adj,
		);
		return h ? rotatePoint(h, centerOf(el), el.rot ?? 0) : null;
	}

	/** The corners of a figure before its turn, or null if it has none to move (R-047). */
	private outline(el: Stroke): Vec[] | null {
		const [a, b] = el.points;
		if (!a || !b || !el.kind) return null;
		return outlineOf(el.kind, [a[0], a[1]], [b[0], b[1]], el.adj, el.verts);
	}

	/** Where the corner dots of the lone selected figure are on the board, its turn applied. */
	private vertexDots(els: Stroke[]): [number, number][] | null {
		if (els.length !== 1) return null;
		const outline = this.outline(els[0]);
		if (!outline) return null;
		const c = centerOf(els[0]);
		return outline.map((v) => rotatePoint(v, c, els[0].rot ?? 0));
	}

	/** The frame of a selection, always a little wider than what it holds, so handles never sit on it. */
	private frameFor(els: Stroke[], rot: number): Frame | null {
		const f = frameOf(els, rot);
		if (!f) return f;
		const pad = (2 * LINE_FRAME_PAD_PX) / this.viewport.scale;
		// An open field is upright, so a turned text keeps the frame of what is drawn.
		const field = this.textField;
		const open = els.length === 1 && els[0].id === field?.id && f.rot === 0;
		const h = open && field ? field.h : f.h;
		return { ...f, cy: f.cy + (h - f.h) / 2, w: f.w + pad, h: h + pad };
	}

	/** The glow on every selected element, and the frame with the handles that edit them. */
	private showSelection(els: Stroke[], rot = this.groupRot): void {
		// A figure being drawn on is left without the glow: it would blur its letters (R-158).
		const drawnOn =
			els.length === 1 && els[0].id === this.orbiting && !!figureOf(els[0]);
		this.renderer.setHighlight?.(drawnOn ? [] : els);
		// A lone line has dots at its ends instead of a frame (R-041).
		const lone = els.length === 1 && els[0].kind === "line";
		this.renderer.setEndpoints?.(lone ? lineEnds(els[0]) : null);
		this.renderer.setAdjust?.(this.adjustAt(els));
		// A plane in graph mode glows but has no frame: a drag on it moves its graph (R-126); a 3D
		// sheet being turned (R-132) glows without its own too, a figure being drawn on (R-158)
		// has neither.
		const bare =
			els.length === 1 &&
			(els[0].id === this.graph || els[0].id === this.orbiting);
		this.renderer.setVertices?.(bare ? null : this.vertexDots(els));
		this.renderer.setSelection?.(bare ? null : this.frameFor(els, rot));
	}

	private startSelect(e: PointerInput): void {
		// Before the selection is read: a drag would otherwise start from the text as it was.
		this.onBeforeSelect?.();
		const p = this.viewport.toWorld(e.clientX, e.clientY);
		const px = 1 / this.viewport.scale;
		const sel = this.selection;
		const dots = this.vertexDots(sel);
		const grabbed = dots?.findIndex(
			(d) => Math.hypot(p[0] - d[0], p[1] - d[1]) <= HANDLE_PX * px,
		);
		if (grabbed !== undefined && grabbed >= 0) {
			this.edit = {
				mode: "vertex",
				originals: sel,
				drafts: sel,
				index: grabbed,
			};
			return;
		}
		const adjustPoint = this.adjustAt(sel);
		if (
			adjustPoint &&
			Math.hypot(p[0] - adjustPoint[0], p[1] - adjustPoint[1]) <= HANDLE_PX * px
		) {
			this.edit = { mode: "adjust", originals: sel, drafts: sel };
			return;
		}
		if (sel.length === 1 && sel[0].kind === "line") {
			const ends = lineEnds(sel[0]);
			for (const i of [0, 1] as const) {
				if (
					Math.hypot(p[0] - ends[i][0], p[1] - ends[i][1]) <=
					HANDLE_PX * px
				) {
					// The turn goes into the points, so the end can be moved freely.
					const original = bakeRotation(sel[0]);
					this.edit = {
						mode: "endpoint",
						originals: [original],
						drafts: [original],
						index: i,
					};
					return;
				}
			}
		}
		const frame = this.frameFor(sel, this.groupRot);
		if (frame) {
			const handle = hitFrameHandle(
				frame,
				p,
				HANDLE_PX * px,
				ROT_OFFSET_PX * px,
			);
			if (handle === "rot") {
				const startAngle = Math.atan2(p[1] - frame.cy, p[0] - frame.cx);
				this.edit = {
					mode: "rotate",
					originals: sel,
					drafts: sel,
					frame,
					startAngle,
					frameRot: frame.rot,
				};
				return;
			}
			if (handle) {
				// The scaling is worked out on the object's own frame, the handles stand off it.
				const base = frameOf(sel, this.groupRot) ?? frame;
				const gap = LINE_FRAME_PAD_PX * px;
				this.edit = {
					mode: "scale",
					originals: sel,
					drafts: sel,
					frame: base,
					anchor: handlePos(base, oppositeHandle(handle)),
					handle: handlePos(base, handle),
					pad: [
						(handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0) * gap,
						(handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0) * gap,
					],
				};
				return;
			}
		}
		// The same hit test the hover uses, so what glows under the cursor is what a click grabs.
		let hit = this.pickObject(p[0], p[1]);
		// A picture (a PDF page, a plane) is a page to write on (R-128): a drag from it selects what
		// is on it, a click selects the picture, and only a selected picture is moved by dragging.
		let tap: Tap | undefined;
		if (hit && isBlockKind(hit.kind) && !this.selectedIds.includes(hit.id)) {
			tap = { id: hit.id, sx: e.clientX, sy: e.clientY, alone: !!e.altKey };
			hit = null;
		}
		if (hit && e.shiftKey) {
			this.toggleSelected(hit.id, !!e.altKey);
		} else if (hit) {
			if (e.altKey) this.select(hit.id);
			else if (!this.selectedIds.includes(hit.id))
				this.selectWithAnnotations([hit.id]);
			const now = this.selection;
			this.edit = {
				mode: "move",
				start: p,
				originals: now,
				drafts: now,
				only: this.carried.has(hit.id) ? hit.id : undefined,
			};
		} else if (
			frame &&
			!e.shiftKey &&
			!e.ctrlKey &&
			!e.metaKey &&
			pointInFrame(frame, p)
		) {
			// The empty inside of the frame grabs the selection too, so a drawing with a hollow
			// middle can be taken where it was pasted (R-127).
			this.edit = {
				mode: "move",
				start: p,
				originals: sel,
				drafts: sel,
				fromFrame: true,
				tap,
			};
		} else {
			if (!e.shiftKey) this.select(null);
			if (e.ctrlKey || e.metaKey) {
				this.edit = {
					mode: "lasso",
					additive: !!e.shiftKey,
					base: [...this.selectedIds],
					baseCarried: [...this.carried],
					path: [p],
					tap,
				};
				return;
			}
			this.edit = {
				mode: "marquee",
				start: p,
				additive: !!e.shiftKey,
				base: [...this.selectedIds],
				baseCarried: [...this.carried],
				rect: null,
				tap,
			};
		}
	}

	private dragEdit(e: PointerInput): void {
		const edit = this.edit;
		if (!edit) return;
		if ((edit.mode === "marquee" || edit.mode === "lasso") && edit.tap) {
			const { sx, sy } = edit.tap;
			if (Math.hypot(e.clientX - sx, e.clientY - sy) <= TEXT_DRAG_SLOP) return;
			edit.tap = undefined; // left the spot: a frame or a loop after all, not a click
		}
		let p = this.viewport.toWorld(e.clientX, e.clientY);
		if (edit.mode === "marquee") {
			edit.rect = {
				minX: Math.min(edit.start[0], p[0]),
				minY: Math.min(edit.start[1], p[1]),
				maxX: Math.max(edit.start[0], p[0]),
				maxY: Math.max(edit.start[1], p[1]),
			};
			this.renderer.setMarquee?.(edit.rect);
			return;
		}
		if (edit.mode === "lasso") {
			edit.path.push(p);
			this.renderer.setLasso?.(edit.path);
			return;
		}
		let offset: [number, number] | undefined;
		if (edit.mode === "move") {
			const dx = p[0] - edit.start[0];
			const dy = p[1] - edit.start[1];
			offset = [dx, dy];
			edit.offset = offset;
			// The renderer draws the originals shifted: no copy of every point on each move.
			if (!this.renderer.setDrag)
				edit.drafts = edit.originals.map((el) => translateEl(el, dx, dy));
		} else if (edit.mode === "vertex") {
			const [orig] = edit.originals;
			const outline = this.outline(orig) as Vec[];
			const here = toLocal(orig, [p[0], p[1]]);
			const was = outline[edit.index];
			if (
				Math.abs(here[0] - was[0]) < 1e-9 &&
				Math.abs(here[1] - was[1]) < 1e-9
			) {
				edit.drafts = [orig];
			} else {
				const moved = outline.map((v, i): Vec => (i === edit.index ? here : v));
				const x0 = Math.min(...moved.map((v) => v[0]));
				const x1 = Math.max(...moved.map((v) => v[0]));
				const y0 = Math.min(...moved.map((v) => v[1]));
				const y1 = Math.max(...moved.map((v) => v[1]));
				const w = Math.max(x1 - x0, 1e-3);
				const h = Math.max(y1 - y0, 1e-3);
				// The box is re-fitted round the corners; its centre moves, so it is taken to where it
				// really is on the board and the turn about it still gives the same picture.
				const c = rotatePoint(
					[(x0 + x1) / 2, (y0 + y1) / 2],
					centerOf(orig),
					orig.rot ?? 0,
				);
				const [a, b] = orig.points;
				edit.drafts = [
					{
						...orig,
						kind: orig.kind === "rect" ? "parallelogram" : orig.kind,
						points: [
							[c[0] - w / 2, c[1] - h / 2, a[2]],
							[c[0] + w / 2, c[1] + h / 2, b[2]],
						],
						verts: moved.map((v): [number, number] => [
							(v[0] - x0) / w,
							(v[1] - y0) / h,
						]),
					},
				];
			}
		} else if (edit.mode === "adjust") {
			const [orig] = edit.originals;
			const kind = orig.kind ?? "stroke";
			const [a, b] = orig.points;
			const A: Vec = [a[0], a[1]];
			const B: Vec = [b[0], b[1]];
			const next = adjustFromPoint(kind, A, B, toLocal(orig, [p[0], p[1]]));
			const now = adjustFromPoint(
				kind,
				A,
				B,
				adjustHandle(kind, A, B, orig.adj) ?? A,
			);
			// Not moved off where it already is: leave the shape (and its default) alone.
			edit.drafts =
				Math.abs(next - now) < 1e-9 ? [orig] : [{ ...orig, adj: next }];
		} else if (edit.mode === "endpoint") {
			const [orig] = edit.originals;
			const fixed = orig.points[edit.index === 0 ? 1 : 0];
			const [x, y] = constrainEnd(
				"line",
				[fixed[0], fixed[1]],
				[p[0], p[1]],
				!!e.shiftKey,
			);
			edit.drafts = [
				{
					...orig,
					points: orig.points.map((pt, i) =>
						i === edit.index ? ([x, y, pt[2]] as Point) : pt,
					),
				},
			];
		} else if (edit.mode === "scale") {
			const { anchor, handle, frame, pad } = edit;
			if (pad[0] || pad[1]) {
				// The pointer holds a handle outside the object: bring it back onto the object's frame.
				const c: Vec = [frame.cx, frame.cy];
				const local = rotatePoint(p, c, -frame.rot);
				p = rotatePoint([local[0] - pad[0], local[1] - pad[1]], c, frame.rot);
			}
			// A sheet keeps at least four cells a side (R-084, R-132), the others a few pixels.
			const floor = edit.originals.some((o) => isSheetKind(o.kind))
				? PLANE_MIN_SCALE_SIDE
				: 0;
			const kMinX = Math.max(
				MIN_SELECTION_PX / (this.viewport.scale * Math.max(frame.w, 1)),
				floor / Math.max(frame.w, 1),
			);
			const kMinY = Math.max(
				MIN_SELECTION_PX / (this.viewport.scale * Math.max(frame.h, 1)),
				floor / Math.max(frame.h, 1),
			);
			let kx: number;
			let ky: number;
			if (e.shiftKey) {
				// Shift keeps the proportions: one factor, from the distance to the anchor.
				const reach =
					Math.hypot(handle[0] - anchor[0], handle[1] - anchor[1]) || 1;
				kx = ky = Math.max(
					Math.hypot(p[0] - anchor[0], p[1] - anchor[1]) / reach,
					kMinX,
				);
			} else {
				// Otherwise each side follows the pointer along the frame's own axes, never
				// flipping or collapsing.
				const v = rotatePoint(p, anchor, -frame.rot);
				const h = rotatePoint(handle, anchor, -frame.rot);
				const factor = (now: number, start: number, min: number) =>
					Math.abs(start) < 1e-6 ? 1 : Math.max(now / start, min);
				kx = factor(v[0] - anchor[0], h[0] - anchor[0], kMinX);
				ky = factor(v[1] - anchor[1], h[1] - anchor[1], kMinY);
			}
			edit.drafts = edit.originals.map((el) =>
				scaleElBy(el, anchor, kx, ky, frame.rot),
			);
		} else {
			const { frame } = edit;
			const raw =
				Math.atan2(p[1] - frame.cy, p[0] - frame.cx) - edit.startAngle;
			const target = frame.rot + raw;
			const snapped = e.shiftKey
				? snapAngle(target, SNAP_STEP)
				: softSnapAngle(target, SOFT_SNAP);
			const pivot: Vec = [frame.cx, frame.cy];
			edit.frameRot = snapped;
			edit.drafts = edit.originals.map((el) =>
				rotateEl(el, pivot, snapped - frame.rot),
			);
		}
		this.dragTasks(edit.originals, edit.drafts, offset); // before the cards are painted
		// A local preview only: nothing is sent and no history is written until release.
		if (this.renderer.setDrag) {
			// The renderer draws the dragged elements on a layer of its own; the board waits.
			this.renderer.setDrag({
				ids: edit.originals.map((s) => s.id),
				elements: offset ? edit.originals : edit.drafts,
				offset,
			});
		} else {
			for (const d of edit.drafts)
				this.board.applyRemote({ t: "update", stroke: d });
		}
		// Frame and handles are hidden for the whole gesture: only the glow follows (R-057).
		this.renderer.setHighlight?.(edit.drafts);
		this.renderer.setSelection?.(null);
		this.renderer.setEndpoints?.(null);
		this.renderer.setVertices?.(null);
		this.renderer.setAdjust?.(null);
		if (!this.renderer.setDrag) this.renderer.redraw(this.board.strokes);
	}

	/** Moves the frames and numbers of tasks along with the elements being dragged (R-150). */
	private dragTasks(
		held: Stroke[],
		drafts: Stroke[],
		offset?: [number, number],
	): void {
		if (!held.some((s) => s.task)) return;
		const carry =
			this.taskDrag?.carry ??
			carryTasks(this.tasks(), this.board.strokes, held);
		this.taskDrag = { carry, now: carry(drafts, offset) };
		this.onTasksMoved?.();
	}

	private selectTapped(id: string, alone: boolean): void {
		if (alone) this.select(id);
		else this.selectWithAnnotations([id]);
	}

	/**
	 * Selects what a frame or a loop caught. Only an object it holds whole brings what is written
	 * on it (R-163), so a few words picked inside a big figure do not take the figure's content.
	 */
	private selectCaught(
		caught: Stroke[],
		whole: Stroke[],
		edit: { additive: boolean; base: string[]; baseCarried: string[] },
	): void {
		const ids = caught.map((s) => s.id);
		if (!edit.additive) {
			this.selectWithAnnotations(
				ids,
				whole.map((s) => s.id),
			);
			return;
		}
		const all = new Set([...edit.base, ...ids]);
		const found = annotationsOf(this.board, whole).filter((id) => !all.has(id));
		const carried = edit.baseCarried.filter((id) => !ids.includes(id));
		this.select([...all, ...found], [...carried, ...found]);
	}

	private finishEdit(): void {
		const edit = this.edit;
		this.edit = null;
		this.taskDrag = null; // from here on the board says where the tasks are
		if (!edit) return;
		if ((edit.mode === "marquee" || edit.mode === "lasso") && edit.tap) {
			const { id, alone } = edit.tap; // a click on a picture selects it (R-128)
			if (!edit.additive) this.selectTapped(id, alone);
			else {
				this.select(edit.base, edit.baseCarried);
				if (!edit.base.includes(id)) this.toggleSelected(id, alone);
			}
			return;
		}
		if (edit.mode === "marquee") {
			this.renderer.setMarquee?.(null);
			const r = edit.rect;
			if (!r) return;
			const caught = this.board
				.queryRect(r)
				// Touching is enough, but an image (a PDF page is one) must be wholly inside: it is big
				// and easily caught by a frame meant for something else (R-072).
				.filter((s) =>
					isBlockKind(s.kind)
						? contains(r, worldBounds(s))
						: intersects(worldBounds(s), r),
				);
			this.selectCaught(
				caught,
				caught.filter((s) => contains(r, worldBounds(s))),
				edit,
			);
			return;
		}
		if (edit.mode === "lasso") {
			this.renderer.setLasso?.(null);
			if (edit.path.length < 3) return;
			// Only the elements whose box meets the loop's can be touched by it.
			const xs = edit.path.map((p) => p[0]);
			const ys = edit.path.map((p) => p[1]);
			const loopBox = {
				minX: minOf(xs),
				minY: minOf(ys),
				maxX: maxOf(xs),
				maxY: maxOf(ys),
			};
			const caught = this.board
				.queryRect(loopBox)
				.filter((s) => loopTouches(s, edit.path, 1 / this.viewport.scale));
			this.selectCaught(
				caught,
				caught.filter((s) => holds(edit.path, s)),
				edit,
			);
			return;
		}
		if (edit.mode === "move" && edit.offset) {
			const [dx, dy] = edit.offset;
			edit.drafts = edit.originals.map((el) => translateEl(el, dx, dy));
		}
		const unchanged = edit.drafts.every(
			(d, i) => JSON.stringify(d) === JSON.stringify(edit.originals[i]),
		);
		if (unchanged) {
			this.renderer.setDrag?.(null);
			// A click on the inside of the frame does what it does beside it: lets go, or selects the
			// picture under it (R-128).
			if (edit.mode === "move" && edit.fromFrame) {
				if (edit.tap) this.selectTapped(edit.tap.id, edit.tap.alone);
				else this.select(null);
			} else if (edit.mode === "move" && edit.only) this.select(edit.only);
			else this.showFrame(); // pressed and released without really moving: bring the frame back
			return;
		}
		// Put the originals back, then record the change once: one undo step, one update each.
		for (const o of edit.originals)
			this.board.applyRemote({ t: "update", stroke: o });
		this.board.updateMany(this.authorId, edit.drafts);
		this.renderer.setDrag?.(null);
		// A turned group's frame stays turned (and the same size) until the selection changes.
		if (edit.mode === "rotate" && edit.originals.length > 1)
			this.groupRot = edit.frameRot;
		this.showFrame();
		this.renderer.redraw(this.board.strokes);
	}

	/**
	 * Brings the glow, frame and handles in step with the board after it changed under the
	 * selection (a remote edit, an erase): what was selected may have moved or be gone.
	 */
	refreshSelection(): void {
		if (this.edit) return; // a gesture in progress draws its own preview
		const before = this.selectedIds.length;
		this.selectedIds = this.selection.map((s) => s.id);
		this.showFrame();
		if (before !== this.selectedIds.length) this.onSelectionChange?.();
	}

	/** Keeps the selection in step after undo or redo changed the board. */
	private syncSelection(): void {
		this.groupRot = 0;
		this.selectedIds = this.selection.map((s) => s.id);
		this.showFrame();
		this.onSelectionChange?.();
	}

	/** Where the shape being dragged ends at this pointer position, with Shift's drawing aids applied. */
	private shapeEnd(e: PointerInput, shape: Stroke): Point {
		const p = this.point(e);
		const [x, y] = constrainEnd(
			shape.kind === "line" ? "line" : "rect",
			[shape.points[0][0], shape.points[0][1]],
			[p[0], p[1]],
			!!e.shiftKey,
			trueAspect(shape.kind),
		);
		return [x, y, p[2]];
	}

	/** The far corner of a coordinate plane dragged from `a` to the pointer: a square, not too small (R-084). */
	private planeEnd(a: Point, p: Point): Point {
		const dx = p[0] - a[0];
		const dy = p[1] - a[1];
		const side = Math.max(Math.abs(dx), Math.abs(dy), PLANE_MIN_SIDE);
		return [
			a[0] + (dx < 0 ? -side : side),
			a[1] + (dy < 0 ? -side : side),
			p[2],
		];
	}

	/**
	 * Puts the coordinate plane dragged out so far on the board: a click gives the usual square
	 * centred on the click, a drag the square of the drag; then it is selected and the tool is
	 * Zaznacz, so it can be moved or set at once (R-084).
	 */
	private finishPlane(e: PointerInput): void {
		const plane = this.current;
		if (!plane) return;
		const [a] = plane.points;
		const p = this.point(e);
		const dragged =
			Math.hypot(p[0] - a[0], p[1] - a[1]) * this.viewport.scale >=
			MIN_SHAPE_PX * 3;
		const half = PLANE_DEFAULT_SIDE / 2;
		const done: Stroke = {
			...plane,
			// A 3D sheet starts with a cube of edge 4 seen from three quarters (R-132).
			...(plane.kind === "space"
				? { numbered: true, cam: DEFAULT_CAM, solids: [defaultSolid("cube")] }
				: { cell: PLANE_CELL, grid: true, showAxes: true, numbered: true }),
			points: dragged
				? [a, this.planeEnd(a, p)]
				: [
						[a[0] - half, a[1] - half, a[2]],
						[a[0] + half, a[1] + half, a[2]],
					],
		};
		this.addDrawn(done);
		this.current = null;
		this.renderer.drawLive(null);
		this.settings.tool = "select";
		this.select(done.id);
		this.renderer.redraw(this.board.strokes);
	}

	private tooSmall(shape: Stroke): boolean {
		const [a, b] = shape.points;
		return (
			Math.hypot(b[0] - a[0], b[1] - a[1]) * this.viewport.scale < MIN_SHAPE_PX
		);
	}

	undo(): void {
		if (this.readOnly) return;
		if (this.board.undo(this.authorId)) {
			this.renderer.redraw(this.board.strokes);
			this.syncSelection();
		}
	}

	redo(): void {
		if (this.readOnly) return;
		if (this.board.redo(this.authorId)) {
			this.renderer.redraw(this.board.strokes);
			this.syncSelection();
		}
	}

	/** A pointer position as a stroke point in board coordinates. */
	private point(e: PointerInput): Point {
		const [x, y] = this.viewport.toWorld(e.clientX, e.clientY);
		return [x, y, e.pressure || 0.5];
	}

	/** Client clock in ms, strictly increasing so this client's strokes never tie. */
	private nextZ(): number {
		this.lastZ = Math.max(Date.now(), this.lastZ + 1);
		return this.lastZ;
	}

	private erase(e: PointerInput): void {
		const [x, y] = this.viewport.toWorld(e.clientX, e.clientY);
		// The eraser is a fixed size on screen, whatever the zoom. The index's candidates are a
		// superset of what the hit test can catch, so the topmost hit is the same as a full scan.
		const reach = ERASER_RADIUS / this.viewport.scale;
		const hit = findHit(this.board.queryPoint(x, y, reach), x, y, reach);
		this.erasing ??= this.board.eraseBatch(this.authorId);
		if (hit && this.erasing.erase(hit.id)) {
			this.renderer.redraw(this.board.strokes);
			this.refreshSelection(); // an erased selected element must not leave its handles
		}
	}
}
