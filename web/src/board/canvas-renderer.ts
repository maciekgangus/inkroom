import { getStroke } from "perfect-freehand";
import type { Theme } from "../theme";
import { arrowHeads } from "./arrow";
import {
	type Background,
	backgroundPad,
	backgroundPanOffset,
	backgroundPeriod,
	drawBackground,
} from "./background";
import type { Stroke } from "./board";
import { intersects, strokeBounds } from "./bounds";
import { type Card, cardRect, paintCards } from "./card";
import type { Renderer } from "./controller";
import { MARK_PX, layoutOf as marksLayout } from "./fig-marks";
import { planeFrame, sampleFn } from "./functions";
import { type AidStyle, onWindow } from "./graph-aids";
import type { ImageCache } from "./image-cache";
import { imageRect } from "./image-geometry";
import type { LaserLine } from "./laser";
import { lodTier } from "./lod";
import { drawMath } from "./math";
import { outlinePolygon } from "./outline-lod";
import {
	currentBgPixelRatio,
	currentLayerCap,
	currentLayerMaxSide,
	layerMargin,
} from "./overdraw";
import { PathBudget } from "./path-budget";
import { pointAt, pointText } from "./plane-points";
import { type GraphLook, lerpLook, lookOf, sameLook } from "./plane-view";
import { pointCount } from "./points";
import { type Frame, HANDLE_PX, ROT_OFFSET_PX } from "./selection-frame";
import { LABEL_PX, PLANE_CELL, type PlaneLook, partsOf } from "./shape-parts";
import { isBlockKind, isPolygonKind, isSheetKind } from "./shapes";
import {
	camOf,
	GLIDE_MS,
	glide,
	optionsOf,
	type Scene,
	type SpaceCam,
	sameView,
	sceneOf,
	solidOf,
} from "./space";
import { consOf, ctxOf, type Drawing, drawingOf, eyeOf } from "./space-cons";
import { drawCons, drawScene } from "./space-draw";
import { strokeOptions } from "./stroke-style";
import { isFreehand } from "./style";
import { layoutOf, textBox } from "./text";
import { fontKeyOf, TEXT_FONT_FAMILY, textFont } from "./text-wrap";
import { centerOf, geomBox } from "./transform";
import type { Rect, Viewport } from "./viewport";

/**
 * How long a 3D sheet must stand still before the board layer is painted with it again; until then
 * it is drawn on the live layer (R-132, ADR 0036).
 */
const SPACE_SETTLE_MS = 150;

/** The selection glow (R-058), tuned by eye: a violet close to the nib of the logo. */
const GLOW_COLOR = "hsl(252, 100%, 60%)";
const GLOW_BLUR = 4;
const GLOW_PASSES = 2;
/** The marks of a coordinate system are this part of the width of its axes. */
const FINE_RATIO = 0.3;
/** The red of the laser pointer, and the width of its line on the screen. */
const LASER_COLOR = "#ff1744";
const LASER_WIDTH_PX = 4;
/**
 * A pan that has used this share of the margin paints the board layer again at once (R-074), so
 * the unpainted edge does not arrive before the hand stops; at most once per EDGE_REPAINT_MS.
 */
const EDGE_SHARE = 0.5;
const EDGE_REPAINT_MS = 100;
/** How long the view must stand still before the bitmaps are painted sharp again. */
const MOVE_SETTLE_MS = 120;
/** A layer painted for one scale may be stretched by the CSS this far (or squeezed this far) before it is painted again. */
const MAX_STRETCH = 2;

/** The longest the bitmaps are only moved, however long the view keeps moving. */
const MOVE_MAX_MS = 350;
/** The ink colour of the Inkroom brand, for the handles that edit the selection. */
const HANDLE_INK = "#5b5bf0";
/**
 * The hover highlight of the object under the cursor (R-112): a wide, faint halo under a solid
 * edge, both in the brand colour, drawn from the cached path — no shadow blur, so it stays
 * clearly lighter than the selection glow (R-058) and costs the GPU nothing at every frame.
 */
const HOVER_ALPHA = 0.9;
const HOVER_WIDTH_PX = 3;
const HOVER_HALO_ALPHA = 0.16;
const HOVER_HALO_PX = 11;

/**
 * Freehand strokes are filled outlines (the pen's width follows the hand); a dashed or dotted one
 * is stroked along its path instead, as a line is. Shapes are stroked paths; text is drawn directly.
 */
const isFilled = (s: Stroke) =>
	isFreehand(s) && s.dash !== "dashed" && s.dash !== "dotted";

/**
 * Half the line width perfect-freehand gives a point: the thinning eases it by the pressure
 * (`size * (0.5 - thinning * (0.5 - pressure))`), before the tapers at the stroke's ends.
 */
const halfWidth = (size: number, thinning: number, pressure: number): number =>
	thinning ? size * (0.5 - thinning * (0.5 - pressure)) : size / 2;

/** perfect-freehand's pressure simulated from the speed, for a pointer without pressure. */
const simulatedPressure = (
	v: number,
	distance: number,
	size: number,
): number => {
	const r = Math.min(1, distance / size);
	return Math.min(1, v + (Math.min(1, 1 - r) - v) * r * 0.275);
};

/**
 * The incremental state of the local stroke being drawn (N-002). The growing stroke is painted
 * tail by tail on the live layer — rebuilding its whole outline at every move (perfect-freehand
 * over every point, so O(stroke length) per frame) is what made a long stroke stutter on a
 * tablet, where the frame budget is tight and the pen reports at 120-240 Hz.
 */
interface LiveInc {
	stroke: Stroke;
	/** Options as `strokeOptions` gave them once per stroke (it is O(points) for the natural pen). */
	size: number;
	thinning: number;
	streamline: number;
	/** The natural pen tapers its ends by the length so far (R-037); recomputed per frame. */
	natural: boolean;
	/** Simulate the pressure from the speed (a mouse or a finger has none). */
	simulate: boolean;
	/** Kept points, smoothed as perfect-freehand's streamline pass does, with running length and half width. */
	kept: { p: [number, number]; b: number; h: number }[];
	/** The last kept point (raw points are smoothed towards it). */
	last: [number, number];
	/** Running length of the kept points. */
	run: number;
	/** Whether a point past the streamline distance was kept (it latches, as in perfect-freehand). */
	started: boolean;
	/** The pressure value the simulation runs from (the previous kept point's). */
	vSim: number;
	/** The first raw pressure, to tell a uniform one (simulated) from a varying one. */
	p0: number;
	/** Raw points consumed so far. */
	raw: number;
	/** The last kept point already painted on the live layer (its index in `kept`). */
	painted: number;
	/**
	 * True once the initial full paint drew the stroke past the streamline start zone and (for
	 * the natural pen) past the length where both tapers reach their full size, so future
	 * additions only grow width monotonically and need no `destination-out` erase.
	 */
	ready: boolean;
	/**
	 * Bounds of the segments of `kept` in blocks of BLOCK (`[minX, minY, maxX, maxY]` per block,
	 * widened by the half widths): a frame looks only into the blocks its rectangle touches.
	 */
	boxes: number[];
}

/** Segments of the live stroke per block of bounds (LiveInc.boxes). */
const BLOCK = 32;

/** Keeps a point of the live stroke and widens the bounds of the blocks its segments are in. */
function keep(
	inc: LiveInc,
	pt: { p: [number, number]; b: number; h: number },
): void {
	const k = inc.kept.push(pt) - 1;
	const [x, y] = pt.p;
	const { h } = pt;
	const boxes = inc.boxes;
	const widen = (c: number): void => {
		const o = c * 4;
		if (o >= boxes.length) {
			boxes.push(x - h, y - h, x + h, y + h);
			return;
		}
		boxes[o] = Math.min(boxes[o], x - h);
		boxes[o + 1] = Math.min(boxes[o + 1], y - h);
		boxes[o + 2] = Math.max(boxes[o + 2], x + h);
		boxes[o + 3] = Math.max(boxes[o + 3], y + h);
	};
	// The point ends segment k - 1 and starts segment k: in two blocks when k begins one.
	widen(Math.floor(Math.max(0, k - 1) / BLOCK));
	if (k > 0 && k % BLOCK === 0) widen(k / BLOCK);
}

/** The path a freehand stroke runs along, smoothed through the midpoints of its samples. */
function centerline(s: Stroke): Path2D | null {
	const pts = s.points;
	if (pts.length === 0) return null;
	const path = new Path2D();
	path.moveTo(pts[0][0], pts[0][1]);
	if (pts.length === 1) {
		path.lineTo(pts[0][0], pts[0][1]); // a tap: a dot, with the round cap
		return path;
	}
	for (let i = 1; i < pts.length - 1; i++) {
		const mx = (pts[i][0] + pts[i + 1][0]) / 2;
		const my = (pts[i][1] + pts[i + 1][1]) / 2;
		path.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
	}
	const last = pts[pts.length - 1];
	path.lineTo(last[0], last[1]);
	return path;
}

function outlinePath(stroke: Stroke): Path2D | null {
	const outline = getStroke(stroke.points, strokeOptions(stroke));
	if (outline.length < 2) return null;
	const path = new Path2D();
	path.moveTo(outline[0][0], outline[0][1]);
	for (let i = 1; i < outline.length; i++)
		path.lineTo(outline[i][0], outline[i][1]);
	path.closePath();
	return path;
}

/** Adds a polyline to a path; it is closed when its last point is its first. */
function addPolyline(path: Path2D, pts: [number, number][]): void {
	if (pts.length < 2) return;
	path.moveTo(pts[0][0], pts[0][1]);
	for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]);
	const [a, b] = [pts[0], pts[pts.length - 1]];
	if (pts.length > 2 && a[0] === b[0] && a[1] === b[1]) path.closePath();
}

/**
 * What a shape made of lines needs besides its path: the contour to fill and the hidden edges
 * of a solid (drawn dotted), computed once per element.
 */
interface Extras {
	fill: Path2D | null;
	hidden: Path2D | null;
	/** The marks of a coordinate system, drawn thin. */
	fine: Path2D | null;
	/** The cells of a coordinate plane: very light, and every second line with the frame (R-084). */
	grid: Path2D | null;
	cluster: Path2D | null;
	/** A coordinate plane's sheet (rounded), its filled arrow heads and the rest of its look. */
	paper: Path2D | null;
	heads: Path2D | null;
	plane: PlaneLook | null;
	/** The function graphs of a coordinate plane, each as one path with its look (R-092). */
	curves: { path: Path2D; color: string; w: number }[];
	/** The points on those graphs (R-162), where they are now, with what is written beside them. */
	fnPoints: { text: string; color: string; x: number; y: number }[];
	labels: { text: string; x: number; y: number }[];
}
const extras = new WeakMap<Stroke, Extras>();

/**
 * The function graphs of a plane (R-092) as paths in board units. They are made once per version
 * of the element (the cache is per element), so repainting while the view moves or zooms costs
 * nothing more; the sheet clips them when they are drawn.
 */
function curvesOf(s: Stroke, look: PlaneLook): Extras["curves"] {
	if (!s.fns?.length) return [];
	const cell = s.cell ?? PLANE_CELL;
	const frame = planeFrame(look, cell, s.view);
	return s.fns.map((f) => {
		const path = new Path2D();
		for (const line of sampleFn(f, frame)) addPolyline(path, line);
		return { path, color: f.color, w: f.w };
	});
}
/** The points on a plane's graphs that are on its sheet now (R-162), in board units. */
export function fnPointsOf(s: Stroke, look: PlaneLook): Extras["fnPoints"] {
	if (!s.fnPoints?.length) return [];
	const frame = planeFrame(look, s.cell ?? PLANE_CELL, s.view);
	return s.fnPoints.flatMap((m) => {
		const at = pointAt(m, s.fns ?? []);
		const fn = s.fns?.find((f) => f.id === m.f);
		if (!at || !fn || !onWindow(s, at.x, at.y)) return [];
		const where = pointText(at.x, at.y, s.pi === true);
		return [
			{
				text: m.hide ? m.name : `${m.name} ${where}`,
				color: fn.color,
				x: frame.cx + at.x * frame.ux,
				y: frame.cy - at.y * frame.uy,
			},
		];
	});
}
function extraPaths(s: Stroke): Extras | null {
	if (!isPolygonKind(s.kind)) return null;
	let e = extras.get(s);
	if (!e) {
		const parts = partsOf(s);
		const lined = (lines: [number, number][][] | undefined): Path2D | null => {
			if (!lines?.length) return null;
			const p = new Path2D();
			for (const line of lines) addPolyline(p, line);
			return p;
		};
		let fill: Path2D | null = null;
		if (parts && parts.fill.length >= 3) {
			fill = new Path2D();
			addPolyline(fill, [...parts.fill, parts.fill[0]]);
		}
		const look = parts?.plane ?? null;
		let paper: Path2D | null = null;
		if (look) {
			paper = new Path2D();
			if (typeof paper.roundRect === "function")
				paper.roundRect(look.x0, look.y0, look.w, look.h, look.r);
			else paper.rect(look.x0, look.y0, look.w, look.h);
		}
		e = {
			fill,
			hidden: lined(parts?.hidden),
			fine: lined(parts?.fine),
			grid: lined(parts?.grid),
			cluster: lined(parts?.cluster),
			paper,
			heads: lined(look?.heads),
			plane: look,
			curves: look ? curvesOf(s, look) : [],
			fnPoints: look ? fnPointsOf(s, look) : [],
			labels: parts?.labels ?? [],
		};
		extras.set(s, e);
	}
	return e;
}

/** The path of a line, rectangle or circle; null for anything else. */
function shapePath(s: Stroke): Path2D | null {
	if (isFreehand(s)) return centerline(s);
	const [a, b] = s.points;
	if (!b) return null;
	const path = new Path2D();
	if (s.kind === "line") {
		path.moveTo(a[0], a[1]);
		path.lineTo(b[0], b[1]);
	} else if (s.kind === "rect") {
		path.rect(
			Math.min(a[0], b[0]),
			Math.min(a[1], b[1]),
			Math.abs(b[0] - a[0]),
			Math.abs(b[1] - a[1]),
		);
	} else if (isPolygonKind(s.kind)) {
		const parts = partsOf(s);
		if (!parts) return null;
		for (const line of parts.lines) addPolyline(path, line);
	} else if (s.kind === "ellipse") {
		path.ellipse(
			(a[0] + b[0]) / 2,
			(a[1] + b[1]) / 2,
			Math.abs(b[0] - a[0]) / 2,
			Math.abs(b[1] - a[1]) / 2,
			0,
			0,
			Math.PI * 2,
		);
	} else if (s.kind === "circle") {
		path.arc(a[0], a[1], Math.hypot(b[0] - a[0], b[1] - a[1]), 0, Math.PI * 2);
	} else {
		return null;
	}
	return path;
}

function elementPath(s: Stroke): Path2D | null {
	return isFilled(s) ? outlinePath(s) : shapePath(s);
}

/** What a cached path of a freehand stroke costs in native memory per sample (measured, R-100). */
const PATH_BYTES_PER_SAMPLE = 32;
/** From this tier on (a quarter of the scale and farther) a filled stroke is kept as a polygon. */
const POLY_TIER = 2;
/** The fixed cost of a polygon: the typed array and its entry in the cache. */
const POLY_OVERHEAD_BYTES = 160;

/** The most native memory the cached paths of freehand strokes may hold: less on a tablet. */
function defaultPathBudget(): number {
	const touch =
		typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
	return (touch ? 24 : 64) * 1024 * 1024;
}

/** Runs `draw` with the element's rotation and opacity applied (ADR 0008). */
function withLook(
	ctx: CanvasRenderingContext2D,
	s: Stroke,
	draw: () => void,
): void {
	if (!s.rot && s.opacity === undefined) {
		draw();
		return;
	}
	ctx.save();
	if (s.rot) {
		const [cx, cy] = centerOf(s);
		ctx.translate(cx, cy);
		ctx.rotate(s.rot);
		ctx.translate(-cx, -cy);
	}
	if (s.opacity !== undefined) ctx.globalAlpha = s.opacity;
	draw();
	ctx.restore();
}

/** Dash pattern for a line style; dots are tiny dashes with round caps. */
function dashPattern(s: Stroke): number[] {
	if (s.dash === "dashed") return [s.size * 3, s.size * 2];
	if (s.dash === "dotted") return [0.1, s.size * 2];
	return [];
}

/**
 * The colour an element is filled with: its own, or for a coordinate plane the white of a sheet of
 * paper, which dark mode shows as the dark of the board's own sheet (R-084).
 */
const fillOf = (
	s: Stroke,
	ink: (color: string) => string,
): string | undefined =>
	isSheetKind(s.kind) ? ink("#ffffff") : s.fill ? ink(s.fill) : undefined;

/** The colours of a coordinate plane's sheet, for the light and the dark theme (R-084). */
const PLANE = {
	light: {
		paper: "#ffffff",
		minor: "#e4e9f2",
		major: "#c5d0e2",
		edge: "rgba(30, 40, 70, 0.22)",
		shadow: "rgba(20, 30, 60, 0.09)",
		text: "#5b6378",
	},
	dark: {
		paper: "#1c1e26",
		minor: "#262935",
		major: "#343949",
		edge: "rgba(255, 255, 255, 0.13)",
		shadow: "rgba(0, 0, 0, 0.45)",
		text: "#9aa1b6",
	},
	black: {
		paper: "#0b0c10",
		minor: "#191b23",
		major: "#262935",
		edge: "rgba(255, 255, 255, 0.15)",
		shadow: "rgba(0, 0, 0, 0.45)",
		text: "#8b8e9e",
	},
};

/** The fill that asks for the black theme's sheet (R-160). */
const BLACK_SHEET = "#000000";

/** The colours of the sheet that a sheet's fill stands for (see `fillOf`). */
const sheetOf = (fill: string | undefined) => {
	const c = fill?.toLowerCase();
	if (c === BLACK_SHEET) return PLANE.black;
	// A fill that is the dark ink means the dark theme.
	return c === "#111111" ? PLANE.dark : PLANE.light;
};

/** How much of its light a picture loses in the black theme: it shows at 85% (R-160). */
const BLACK_DIM = "rgba(0, 0, 0, 0.15)";

/**
 * A coordinate plane as an opaque sheet of graph paper laid on the board (R-084): rounded, with a
 * hairline edge and a hard shadow, light grid lines of a colour no pen uses so handwriting always
 * wins, axes in the ink colour with filled heads, small numbers on a halo of paper colour, and an
 * x and a y at the tips. It runs inside `withLook`, so rotation and opacity are already applied.
 */
function drawPlane(
	ctx: CanvasRenderingContext2D,
	s: Stroke,
	e: Extras,
	axes: Path2D,
	color: string,
	fill: string | undefined,
	minWidth: number,
): void {
	const p = e.plane;
	const paper = e.paper;
	if (!p || !paper) return;
	const L = sheetOf(fill);
	const m = ctx.getTransform();
	const dev = Math.hypot(m.a, m.b) || 1; // device pixels per board unit, whatever the rotation
	const thin = (w: number) => Math.max(w, 1 / dev, minWidth * 0.5);
	ctx.setLineDash([]);
	// The shadow is one unblurred copy, a little lower on the screen whatever the rotation.
	const rot = s.rot ?? 0;
	ctx.save();
	ctx.translate(Math.sin(rot) * 2, Math.cos(rot) * 2);
	ctx.fillStyle = L.shadow;
	ctx.fill(paper);
	ctx.restore();
	ctx.fillStyle = L.paper;
	ctx.fill(paper);
	ctx.save();
	ctx.clip(paper);
	ctx.lineCap = "butt";
	if (e.grid && p.cell * dev >= 7) {
		ctx.strokeStyle = L.minor;
		ctx.lineWidth = thin(0.75);
		ctx.stroke(e.grid);
	}
	if (e.cluster) {
		ctx.strokeStyle = L.major;
		ctx.lineWidth = thin(1);
		ctx.stroke(e.cluster);
	}
	ctx.restore();
	ctx.strokeStyle = L.edge;
	ctx.lineWidth = thin(1);
	ctx.stroke(paper);
	const aw = Math.max(s.size, 1.5 / dev, minWidth);
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineCap = "butt";
	ctx.lineWidth = aw;
	ctx.stroke(axes);
	if (e.heads) ctx.fill(e.heads);
	if (e.fine) {
		ctx.lineWidth = Math.max(aw * 0.6, minWidth * 0.5);
		ctx.stroke(e.fine);
	}
	if (e.curves.length) {
		ctx.save();
		ctx.clip(paper);
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		for (const c of e.curves) {
			ctx.strokeStyle = c.color;
			ctx.lineWidth = Math.max(c.w, 1.5 / dev, minWidth);
			ctx.stroke(c.path);
		}
		ctx.restore();
	}
	drawNumbers(ctx, p, dev, color, L);
	drawFnPoints(ctx, e, paper, p, dev, color, L.paper);
}

/** The numbers and the letters of the axes. */
function drawNumbers(
	ctx: CanvasRenderingContext2D,
	p: PlaneLook,
	dev: number,
	color: string,
	L: (typeof PLANE)["light"],
): void {
	if (!p.text.length || p.px * dev < 5) return;
	// Each number sits on a halo of paper colour, so the grid does not cut through it.
	ctx.lineJoin = "round";
	ctx.strokeStyle = L.paper;
	ctx.lineWidth = p.px * 0.32;
	let font = "";
	for (const letter of [false, true]) {
		ctx.fillStyle = letter ? color : L.text;
		for (const t of p.text) {
			if (!!t.letter !== letter) continue;
			const size = p.px * (t.scale ?? 1) * (letter ? 1.3 : 1);
			const f = `${letter ? "italic " : ""}500 ${size}px ${TEXT_FONT_FAMILY}`;
			if (f !== font) {
				ctx.font = f;
				font = f;
			}
			ctx.lineWidth = size * (letter ? 0.25 : 0.32);
			ctx.textAlign = t.align;
			ctx.textBaseline = t.base;
			ctx.strokeText(t.t, t.x, t.y);
			ctx.fillText(t.t, t.x, t.y);
		}
	}
	ctx.textAlign = "start";
	ctx.textBaseline = "alphabetic";
}

/** The points of a plane (R-162): a dot in its graph's colour, a letter and the coordinates. */
function drawFnPoints(
	ctx: CanvasRenderingContext2D,
	e: Extras,
	sheet: Path2D,
	p: PlaneLook,
	dev: number,
	ink: string,
	halo: string,
): void {
	if (!e.fnPoints.length) return;
	ctx.save();
	ctx.clip(sheet);
	ctx.lineJoin = "round";
	ctx.textBaseline = "middle";
	const size = 14;
	ctx.font = `600 ${size}px ${TEXT_FONT_FAMILY}`;
	for (const m of e.fnPoints) {
		ctx.beginPath();
		ctx.arc(m.x, m.y, 5, 0, Math.PI * 2);
		ctx.fillStyle = m.color;
		ctx.fill();
		ctx.strokeStyle = halo;
		ctx.lineWidth = 2;
		ctx.stroke();
		if (size * dev < 5) continue;
		// Up and to the right, turned back where the sheet ends there.
		const w = ctx.measureText(m.text).width;
		const left = m.x + 10 + w > p.x0 + p.w;
		const below = m.y - 22 < p.y0;
		const x = left ? m.x - 9 : m.x + 9;
		const y = m.y + (below ? 15 : -13);
		ctx.textAlign = left ? "right" : "left";
		ctx.lineWidth = size * 0.32;
		ctx.strokeText(m.text, x, y);
		ctx.fillStyle = ink;
		ctx.fillText(m.text, x, y);
	}
	ctx.restore();
	ctx.textAlign = "start";
	ctx.textBaseline = "alphabetic";
}

/** The scene of a 3D sheet at its own view, worked out once per version of the element. */
const scenes = new WeakMap<Stroke, Scene>();
/** Its constructions at that view (R-133), likewise. */
const drawings = new WeakMap<Stroke, { D: Drawing; values: boolean }>();
/** Lengths and measures of the angles shown with the constructions: only here, by this person. */
let consValues = false;

/**
 * The solid and the axes of a 3D sheet (R-132), on the sheet `drawPlane` has just painted: the
 * scene at `cam` (a view being turned) or at the element's own (kept per version), clipped to the
 * sheet. It runs inside `withLook`, so rotation and opacity are already applied.
 */
function drawSpace(
	ctx: CanvasRenderingContext2D,
	s: Stroke,
	e: Extras,
	color: string,
	fill: string | undefined,
	minWidth: number,
	cam?: SpaceCam,
): void {
	const p = e.plane;
	if (!p || !e.paper) return;
	const box = { x0: p.x0, y0: p.y0, w: p.w, h: p.h };
	let scene = cam ? null : scenes.get(s);
	if (!scene) {
		scene = sceneOf(solidOf(s), cam ?? camOf(s.cam), box, optionsOf(s));
		if (!cam) scenes.set(s, scene);
	}
	const L = sheetOf(fill);
	const dark = L !== PLANE.light;
	const m = ctx.getTransform();
	ctx.save();
	ctx.clip(e.paper);
	drawScene(ctx, scene, {
		paper: L.paper,
		minor: L.minor,
		major: L.major,
		text: L.text,
		ink: color,
		base: solidOf(s).color,
		dark,
		dev: Math.hypot(m.a, m.b) || 1,
		minWidth,
		font: TEXT_FONT_FAMILY,
	});
	// The constructions on the solid (R-133), worked out for the view shown.
	const cons = consOf(s);
	if (cons.length) {
		let D = cam ? null : drawings.get(s);
		if (!D || D.values !== consValues) {
			const c = ctxOf(solidOf(s), cons);
			const eye = eyeOf(cam ?? camOf(s.cam), box, c.g);
			D = {
				D: drawingOf(c, eye, { values: consValues, k: scene.k, ink: color }),
				values: consValues,
			};
			if (!cam) drawings.set(s, D);
		}
		const look = {
			paper: L.paper,
			font: TEXT_FONT_FAMILY,
			dev: Math.hypot(m.a, m.b) || 1,
		};
		drawCons(ctx, D.D, look, scene.k);
	}
	ctx.restore();
}

/** A filled rectangle with round corners; square where the browser has no roundRect. */
function roundRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number,
): void {
	if (typeof ctx.roundRect !== "function") {
		ctx.fillRect(x, y, w, h);
		return;
	}
	ctx.beginPath();
	ctx.roundRect(x, y, w, h, r);
	ctx.fill();
}

/**
 * Draws a text element (R-044, R-102): each line of its layout, a run at a time in the run's font.
 * The first line sits where a text field puts it (R-081): the line is centred on its content
 * area, the font's own ascent and descent. The baseline is placed from those, not with
 * textBaseline "top", which browsers (Safari on an iPad) put at different heights.
 */
function drawText(
	ctx: CanvasRenderingContext2D,
	s: Stroke,
	color: string,
): void {
	ctx.fillStyle = color;
	const [x, y] = s.points[0];
	const family = fontKeyOf(s.font);
	/** Where the baseline is below the top of a line of a font size, by that size. */
	const firsts = new Map<number, number>();
	const firstOf = (fs: number, h: number): number => {
		const kept = firsts.get(fs);
		if (kept !== undefined) return kept;
		ctx.font = textFont(fs, family);
		const m = ctx.measureText("Mg");
		const ascent = m.fontBoundingBoxAscent;
		const descent = m.fontBoundingBoxDescent;
		let first: number;
		if (typeof ascent === "number" && typeof descent === "number") {
			ctx.textBaseline = "alphabetic";
			first = (h - (ascent + descent)) / 2 + ascent;
		} else {
			ctx.textBaseline = "top";
			first = (h - fs) / 2;
		}
		firsts.set(fs, first);
		return first;
	};
	for (const line of layoutOf(s).lines) {
		const top = y + line.y;
		// A line made taller for a formula keeps its text where it would be, below the extra room.
		const above = line.above ?? 0;
		const base =
			top + above + firstOf(line.fs, line.h - above - (line.below ?? 0));
		if (line.quote) {
			ctx.save();
			ctx.globalAlpha *= 0.3;
			const bw = Math.max(2, line.fs * 0.14);
			roundRect(ctx, x + line.fs * 0.2, top + 1, bw, line.h - 2, bw / 2);
			ctx.restore();
		}
		if (line.marker) {
			ctx.font = line.marker.font;
			ctx.fillText(line.marker.text, x + line.marker.x, base);
		}
		for (const run of line.runs) {
			const shape = run.math?.shape;
			if (shape) {
				drawMath(ctx, shape, x + run.x, base, line.fs);
				continue;
			}
			if (run.math?.error) {
				// A formula that cannot be set shows its source over a red line (R-103).
				ctx.save();
				ctx.fillStyle = "#e5484d";
				ctx.fillRect(
					x + run.x,
					base + line.fs * 0.12,
					run.w,
					Math.max(1, line.fs / 14),
				);
				ctx.restore();
			}
			if (run.code) {
				ctx.save();
				ctx.globalAlpha *= 0.09;
				const pad = line.fs * 0.2;
				roundRect(
					ctx,
					x + run.x - pad,
					top + line.h * 0.12,
					run.w + 2 * pad,
					line.h * 0.76,
					line.fs * 0.2,
				);
				ctx.restore();
			}
			ctx.font = run.font;
			if (line.quote) {
				ctx.save();
				ctx.globalAlpha *= 0.72; // a quote reads quieter than the text around it
				ctx.fillText(run.text, x + run.x, base);
				ctx.restore();
			} else ctx.fillText(run.text, x + run.x, base);
			if (run.strike) {
				ctx.fillRect(
					x + run.x,
					base - line.fs * 0.3,
					run.w,
					Math.max(1, line.fs / 16),
				);
			}
		}
	}
}

/** The points, letters and segments of a figure (R-158), in board space: letters stay upright. */
function drawMarks(
	ctx: CanvasRenderingContext2D,
	s: Stroke,
	color: string,
): void {
	if (!s.marks?.length) return;
	const { points, segments, angles, extensions } = marksLayout(s);
	// Constructions are finer than the outline of their figure, as on a solid.
	const width = Math.max(1.5, s.size * 0.65);
	const thin = Math.max(1.2, s.size * 0.4);
	const font = (style: string, px: number) =>
		`${style} 600 ${px}px ${TEXT_FONT_FAMILY}`;
	ctx.save();
	if (s.opacity !== undefined) ctx.globalAlpha = s.opacity;
	ctx.lineCap = "round";
	ctx.lineWidth = thin;
	ctx.font = font("italic", MARK_PX - 1);
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	const stroke = (a: [number, number], b: [number, number]) => {
		ctx.beginPath();
		ctx.moveTo(a[0], a[1]);
		ctx.lineTo(b[0], b[1]);
		ctx.stroke();
	};
	ctx.strokeStyle = color;
	ctx.setLineDash([width * 3, width * 2.5]);
	for (const [a, b] of extensions) stroke(a, b);
	for (const g of angles) {
		ctx.strokeStyle = ctx.fillStyle = g.color ?? color;
		ctx.setLineDash([]);
		const [x, y] = g.at;
		const end = g.from + g.sweep;
		if (g.right) {
			// The sign of a right angle: a small square in it.
			const k = g.r * 0.6;
			const at = (u: number, v: number): [number, number] => [
				x + k * (u * Math.cos(g.from) + v * Math.cos(end)),
				y + k * (u * Math.sin(g.from) + v * Math.sin(end)),
			];
			stroke(at(1, 0), at(1, 1));
			stroke(at(1, 1), at(0, 1));
		} else
			for (const r of g.double ? [g.r - 2.5, g.r + 1.5] : [g.r]) {
				ctx.beginPath();
				ctx.arc(x, y, r, g.from, end, g.sweep < 0);
				ctx.stroke();
			}
		if (g.name) ctx.fillText(g.name, g.labelAt[0], g.labelAt[1]);
	}
	for (const g of segments) {
		ctx.strokeStyle = g.color ?? color;
		ctx.lineWidth = width;
		ctx.setLineDash(g.dashed ? [width * 3, width * 2.5] : []);
		stroke(g.a, g.b);
		ctx.lineWidth = thin;
		if (g.ticks) {
			// Short strokes across the middle: lengths marked alike are equal.
			ctx.setLineDash([]);
			const len = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) || 1;
			const ux = (g.b[0] - g.a[0]) / len;
			const uy = (g.b[1] - g.a[1]) / len;
			for (let i = 0; i < g.ticks; i++) {
				const d = (i - (g.ticks - 1) / 2) * 4.5;
				const x = (g.a[0] + g.b[0]) / 2 + ux * d;
				const y = (g.a[1] + g.b[1]) / 2 + uy * d;
				stroke([x - uy * 5, y + ux * 5], [x + uy * 5, y - ux * 5]);
			}
		}
		if (g.label) {
			ctx.fillStyle = g.color ?? color;
			ctx.fillText(g.label, g.labelAt[0], g.labelAt[1]);
		}
	}
	ctx.font = font("", MARK_PX);
	for (const q of points) {
		ctx.fillStyle = q.color ?? color;
		if (!q.fixed) {
			ctx.beginPath();
			ctx.arc(q.pos[0], q.pos[1], Math.max(3, s.size * 0.9), 0, 2 * Math.PI);
			ctx.fill();
		}
		if (q.name) ctx.fillText(q.name, q.labelAt[0], q.labelAt[1]);
	}
	ctx.restore();
}

/** Draws one element in `color` (and `fill`, for shapes); `path` is its (cached) path, unused for text. */
function drawElement(
	ctx: CanvasRenderingContext2D,
	s: Stroke,
	path: Path2D | null,
	color: string,
	fill?: string,
	minWidth = 0,
	/** For a 3D sheet being turned: the view to draw it at instead of its own (R-132). */
	cam?: SpaceCam,
): void {
	withLook(ctx, s, () => {
		if (s.kind === "text") {
			drawText(ctx, s, color);
		} else if (path && isFilled(s)) {
			ctx.fillStyle = color;
			ctx.fill(path);
			if (s.size < minWidth) {
				// A pen thinner than the thinnest line asked for: its outline gets that width, so
				// the line is no thinner (a hairline is lost in a compressed video).
				ctx.strokeStyle = color;
				ctx.lineJoin = "round";
				ctx.lineWidth = minWidth;
				ctx.stroke(path);
			}
		} else if (path) {
			const extra = extraPaths(s);
			if (extra?.plane && extra.paper) {
				drawPlane(ctx, s, extra, path, color, fill, minWidth);
				if (s.kind === "space")
					drawSpace(ctx, s, extra, color, fill, minWidth, cam);
				return;
			}
			if (fill) {
				ctx.fillStyle = fill;
				// A solid is filled inside its silhouette only, not inside its inner edges.
				ctx.fill(extra?.fill ?? path);
			}
			ctx.strokeStyle = color;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.lineWidth = Math.max(s.size, minWidth);
			ctx.setLineDash(dashPattern(s));
			ctx.stroke(path);
			if (extra?.hidden) {
				// The edges behind a solid: dotted, whatever the line style.
				ctx.setLineDash([0.1, s.size * 2.2]);
				ctx.stroke(extra.hidden);
			}
			ctx.setLineDash([]);
			if (s.arrow) {
				// The heads stay solid, whatever the style of the line (R-156).
				const heads = new Path2D();
				for (const h of arrowHeads(s)) addPolyline(heads, h);
				ctx.stroke(heads);
			}
			if (extra?.fine) {
				// The marks of the units: much thinner than the axes themselves.
				ctx.lineWidth = Math.max(s.size * FINE_RATIO, minWidth * 0.5);
				ctx.stroke(extra.fine);
			}
			if (extra?.labels.length) {
				ctx.fillStyle = color;
				ctx.font = textFont(LABEL_PX);
				ctx.textAlign = "center";
				ctx.textBaseline = "middle";
				for (const l of extra.labels) ctx.fillText(l.text, l.x, l.y);
				ctx.textAlign = "start";
			}
		}
	});
	drawMarks(ctx, s, color);
}

interface Cached {
	/** Computed on first use, only for strokes that are actually in view. */
	path?: Path2D | null;
	/**
	 * Seen from far away a filled stroke keeps no path object (each costs a few KB of native memory
	 * whatever its size, R-100) but its thinned outline as plain numbers, x and y one after the other.
	 */
	poly?: Float32Array;
	/** The level of detail `poly` was thinned for (see `lodTier`); a `path` is always complete. */
	tier?: number;
	/** The estimated bytes of `path` or `poly`, counted by the budget (freehand strokes only). */
	cost: number;
	/** The frame that last painted it. */
	used: number;
	bounds: Rect;
}

/**
 * Paints the elements that touch `view` onto a context whose transform is already set (used for
 * exports and previews): the same drawing as the screen, in the stored (light) colours.
 */
export function paintElements(
	ctx: CanvasRenderingContext2D,
	strokes: Stroke[],
	view: Rect,
	images: ImageCache | null,
	placeholders = false,
	look: {
		/** Paints a stored colour (dark mode swaps black and white). */
		ink?: (color: string) => string;
		/** The thinnest line, in board units, so a small map still shows every line. */
		minWidth?: number;
	} = {},
): void {
	const ink = look.ink ?? ((c: string) => c);
	for (const s of strokes) {
		if (!intersects(strokeBounds(s), view)) continue;
		if (s.kind === "image") {
			const r = imageRect(s);
			const img = s.src ? images?.get(s.src) : null;
			if (!img && placeholders) {
				// A preview shows where a photo is without fetching it.
				withLook(ctx, s, () => {
					ctx.fillStyle = "#eceff1";
					ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
				});
				continue;
			}
			if (!img) continue; // a picture that did not load is left out of the export
			withLook(ctx, s, () =>
				ctx.drawImage(
					img as unknown as CanvasImageSource,
					r.minX,
					r.minY,
					r.maxX - r.minX,
					r.maxY - r.minY,
				),
			);
			continue;
		}
		drawElement(
			ctx,
			s,
			elementPath(s),
			ink(s.color),
			fillOf(s, ink),
			look.minWidth,
		);
	}
}

/**
 * Renders strokes on two stacked canvases: committed strokes below, unfinished ones above.
 * Finished strokes are immutable, so their outline and bounds are computed once and reused
 * while panning and zooming; strokes outside the view are skipped.
 */
export class CanvasRenderer implements Renderer {
	private bg: CanvasRenderingContext2D | null;
	private cards: CanvasRenderingContext2D | null;
	private committed: CanvasRenderingContext2D | null;
	private live: CanvasRenderingContext2D | null;
	private local: Stroke | null = null;
	private remote: Stroke[] = [];
	private strokes: Stroke[] = [];
	private cache = new WeakMap<Stroke, Cached>();
	/** The paths of freehand strokes are kept within a budget of native memory (R-100). */
	private budget: PathBudget<Cached>;
	/** The number of the committed layer's latest paint, to tell what it drew from what it did not. */
	private frame = 0;
	private selection: Frame | null = null;
	private marquee: Rect | null = null;
	private lasso: [number, number][] | null = null;
	/** The overdraw the board layer was sized with at the last resize, in CSS px. */
	private margin = { mx: 0, my: 0 };
	private highlight: Stroke[] = [];
	/** The element under the cursor in the select tool, outlined on the live layer (R-112). */
	private hover: Stroke | null = null;
	private lasers: LaserLine[] = [];
	/** Elements being dragged: drawn on the live layer, left out of the committed one (performance). */
	private drag: {
		ids: Set<string>;
		elements: Stroke[];
		offset?: [number, number];
	} | null = null;
	/**
	 * 3D sheets being turned (R-132): drawn on the live layer at the view shown, gliding to the
	 * target (another person's turn), with what lies on them drawn again on top, until they stand
	 * still. The board layer keeps the view it was painted with meanwhile (`painted`).
	 */
	private spaces = new Map<
		string,
		{ shown: SpaceCam; target: SpaceCam; smooth: boolean; last: number }
	>();
	/** The view each 3D sheet was last painted with on the board layer. */
	private painted = new Map<string, SpaceCam>();
	private spaceTimer: ReturnType<typeof setTimeout> | null = null;
	private spaceFrameAt = 0;
	/** Graphs another person is looking around (R-126): on the live layer like the turned sheets. */
	private graphs = new Map<
		string,
		{ shown: GraphLook; smooth: boolean; last: number }
	>();
	/** The look each graph was last painted with on the board layer. */
	private paintedGraphs = new Map<string, GraphLook>();
	/**
	 * Repaints asked for since the last frame; they are merged into one per frame. `liveFull`
	 * says the live layer needs a full repaint (something else on it changed); a growing local
	 * stroke alone does not — then only its new tail is painted (paintLiveTail).
	 */
	private pending = {
		bg: false,
		committed: false,
		/** Only the view moved: the board layer may be shifted instead of painted (shiftCommitted). */
		shift: false,
		/** The cards under the board changed without the board layer (a step of a drag). */
		cards: false,
		/** The view stands still: it may be moved by a fraction of a pixel onto the shifted bitmap. */
		snap: false,
		live: false,
		liveFull: false,
	};
	/** The incremental state of the local stroke in progress (null when not drawn incrementally). */
	private inc: LiveInc | null = null;
	private bgShown: {
		k: number;
		w: number;
		h: number;
		dpr: number;
		background: Background;
		color: string;
		clusterColor: string;
	} | null = null;
	private raf = 0;
	/** The ends of a selected line, drawn as dots to drag (R-041). */
	private endpoints: [number, number][] | null = null;
	/** The handle of a selected adjustable shape, drawn as a diamond (R-041). */
	private adjust: [number, number] | null = null;
	/** The corners of a selected figure, drawn as dots to drag (R-047). */
	private vertices: [number, number][] | null = null;
	/**
	 * Optional spatial query source (R-118, ADR 0031): picks the elements to consider when the
	 * committed layer is painted for a view. It gets the view rect and the exact array `redraw`
	 * was last given, so it can tell whether that array is the board's own (whose index it can
	 * use) and fall back to the array itself otherwise. Null (the default) paints the given
	 * list as before.
	 */
	private query:
		| ((rect: Rect, strokes: readonly Stroke[]) => readonly Stroke[])
		| null = null;

	/** The theme the cards of tasks are painted in. */
	theme: Theme = "light";
	/** Where the cards of tasks are asked for each time their layer is painted (R-152). */
	private cardSource: (() => Card[]) | null = null;

	setCards(source: () => Card[]): void {
		this.cardSource = source;
	}

	/** Sets the spatial query source used by paintCommitted (null restores the plain list). */
	setQuery(
		fn: ((rect: Rect, strokes: readonly Stroke[]) => readonly Stroke[]) | null,
	): void {
		this.query = fn;
	}

	/** Maps a stored ink colour to the colour painted (dark mode swaps black and white). */
	ink: (color: string) => string = (c) => c;
	/** The black theme (R-160): pictures are dimmed and sheets are nearly black. */
	black = false;
	/** The colour of the hover outline: the brand accent of the current theme (`--accent`). */
	hoverColor = HANDLE_INK;
	/** Which grid to draw under the elements (R-027, R-032) and in which colour. */
	background: Background = "plain";
	gridColor = "#dcdee8";
	/** The colour of the cluster lines of the grid, stronger than the cells'. */
	gridClusterColor = "#b9bdd0";

	constructor(
		private committedCanvas: HTMLCanvasElement,
		private liveCanvas: HTMLCanvasElement,
		private viewport: Viewport,
		/** Source of the pictures for image elements; without it they show as placeholders. */
		private images: ImageCache | null = null,
		pathBudget: number = defaultPathBudget(),
		/** Optional viewport-sized canvas for the background grid (R-032, ADR 0037). */
		private bgCanvas: HTMLCanvasElement | null = null,
		/** Optional viewport-sized canvas for the cards of tasks, over the grid (ADR 0052). */
		private cardCanvas: HTMLCanvasElement | null = null,
	) {
		this.budget = new PathBudget<Cached>(pathBudget, (c) => {
			c.path = undefined;
			c.poly = undefined;
			c.tier = undefined;
			c.cost = 0;
		});
		this.bg = bgCanvas?.getContext("2d") ?? null;
		this.cards = cardCanvas?.getContext("2d") ?? null;
		this.committed = committedCanvas.getContext("2d");
		// Not desynchronized (the low-latency hint): the unfinished stroke is cleared and drawn whole
		// at every move, and a canvas shown without waiting for the compositor can be shown between
		// the two, so the stroke blinks. The stroke still appears at once, on the next frame.
		this.live = liveCanvas.getContext("2d");
		const at = { x: viewport.x, y: viewport.y, k: viewport.scale };
		this.shown = { committed: at, live: { ...at } };
	}

	/** Matches the canvas buffers to the window size and device pixel ratio. */
	resize(): void {
		const dpr = window.devicePixelRatio || 1;
		const { mx, my } = layerMargin(
			innerWidth,
			innerHeight,
			dpr,
			currentLayerCap(),
			currentLayerMaxSide(),
		);
		this.margin = { mx, my };
		this.committedCanvas.width = (innerWidth + 2 * mx) * dpr;
		this.committedCanvas.height = (innerHeight + 2 * my) * dpr;
		const css = this.committedCanvas.style;
		css.left = `${-mx}px`;
		css.top = `${-my}px`;
		css.width = `${innerWidth + 2 * mx}px`;
		css.height = `${innerHeight + 2 * my}px`;
		this.liveCanvas.width = innerWidth * dpr;
		this.liveCanvas.height = innerHeight * dpr;
		this.paint();
	}

	/** Sets our own unfinished stroke (null when finished). */
	drawLive(stroke: Stroke | null): void {
		// The same stroke only growing needs no full repaint of the live layer: its tail is
		// enough (paintLiveTail). Anything else — a new stroke, a shape, a finished one — repaints.
		const grows =
			stroke !== null &&
			stroke === this.local &&
			this.inc !== null &&
			this.inc.stroke === stroke &&
			!stroke.kind &&
			isFilled(stroke);
		this.local = stroke;
		// Once per frame at most: a pen can report several moves in one frame.
		this.schedule(false, true, false, !grows);
	}

	/** Shows the selection frame, corner handles and rotation handle (null hides them). */
	setSelection(frame: Frame | null): void {
		this.selection = frame;
		this.schedule(false, true);
	}

	/** Shows a dot on every corner of a selected figure (null hides them). */
	setVertices(at: [number, number][] | null): void {
		this.vertices = at;
		this.schedule(false, true);
	}

	/** Shows the handle of a selected adjustable shape (null hides it). */
	setAdjust(at: [number, number] | null): void {
		this.adjust = at;
		this.schedule(false, true);
	}

	/** Shows dots at the ends of a selected line (null hides them). */
	setEndpoints(ends: [number, number][] | null): void {
		this.endpoints = ends;
		this.schedule(false, true);
	}

	/** Makes the selected elements glow like neon (an empty list clears it). */
	setHighlight(els: Stroke[]): void {
		this.highlight = els;
		this.schedule(false, true);
	}

	/** Shows the trails of the laser pointer, as they are now (an empty list clears them). */
	setLasers(lines: LaserLine[]): void {
		this.lasers = lines;
		this.schedule(false, true);
	}

	/** Shows the rubber band of a selection being dragged (null hides it). */
	setMarquee(rect: Rect | null): void {
		this.marquee = rect;
		this.schedule(false, true);
	}

	/** Shows the free-hand loop of a lasso selection being drawn (null hides it). */
	setLasso(path: [number, number][] | null): void {
		this.lasso = path;
		this.schedule(false, true);
	}

	/**
	 * Shows a light outline of the object under the cursor (R-112). Only a change of the hovered
	 * element repaints the live layer, never the pointer's every pixel of movement.
	 */
	setHover(el: Stroke | null): void {
		if (this.hover === el) return;
		this.hover = el;
		this.schedule(false, true);
	}

	/** Sets other people's unfinished strokes. */
	setRemoteLive(strokes: Stroke[]): void {
		this.remote = strokes;
		this.schedule(false, true);
	}

	/** The board's font has loaded: text sizes were measured without it, so measure them again. */
	fontsChanged(): void {
		this.cache = new WeakMap();
		this.budget.clear();
		this.schedule(true, true);
	}

	/** Repaints with what is already known (after the background or its colour changed). */
	refresh(): void {
		this.schedule(true, true, true);
	}

	/** Called after the next paint of the board layer (R-144: the loader goes once the board shows). */
	private whenPainted: (() => void)[] = [];
	afterPaint(fn: () => void): void {
		this.whenPainted.push(fn);
	}

	/** Repaints everything from `strokes` with the current view (once per frame at most). */
	redraw(strokes: Stroke[]): void {
		this.strokes = strokes;
		this.schedule(true, true);
	}

	/**
	 * Draws elements being dragged on the live layer and leaves them out of the committed one,
	 * which is painted once when the drag begins instead of at every move. With an `offset` the
	 * elements are the originals, moved by it: their cached outlines are reused.
	 */
	setDrag(
		drag: {
			ids: string[];
			elements: Stroke[];
			offset?: [number, number];
		} | null,
	): void {
		const was = this.drag;
		this.drag = drag && {
			ids: new Set(drag.ids),
			elements: drag.elements,
			offset: drag.offset,
		};
		const same =
			was &&
			this.drag &&
			was.ids.size === this.drag.ids.size &&
			[...this.drag.ids].every((id) => was.ids.has(id));
		this.pending.cards = true; // a card goes with its elements at every step
		this.schedule(!same, true);
	}

	/**
	 * Shows a 3D sheet at `cam` without painting the board again (R-132, ADR 0036): it is drawn on
	 * the live layer, and the board layer takes it once it has stood still for SPACE_SETTLE_MS.
	 * `smooth` glides there from what is shown (another person's turn arriving 12 times a second).
	 */
	showSpace(id: string, cam: SpaceCam, smooth: boolean): void {
		const was = this.spaces.get(id);
		const from = was?.shown ?? this.painted.get(id) ?? cam;
		this.spaces.set(id, {
			shown: smooth ? from : cam,
			target: cam,
			smooth,
			last: Date.now(),
		});
		if (!was && !this.graphs.size) this.spaceFrameAt = performance.now();
		this.schedule(false, true);
		this.armSpaceSettle();
	}

	/**
	 * Shows a graph whose view or cell changed (R-126) on the live layer, gliding to what the board
	 * now holds with `smooth`; the board layer takes it once it has stood still.
	 */
	showGraph(id: string, smooth: boolean): void {
		const el = this.strokes.find((s) => s.id === id);
		if (el?.kind !== "plane") return;
		const was = this.graphs.get(id);
		const from = was?.shown ?? this.paintedGraphs.get(id) ?? lookOf(el);
		if (!was && !this.spaces.size) this.spaceFrameAt = performance.now();
		this.graphs.set(id, {
			shown: smooth ? from : lookOf(el),
			smooth,
			last: Date.now(),
		});
		this.schedule(false, true);
		this.armSpaceSettle();
	}

	/**
	 * A version of a 3D sheet not stored yet (R-133: a point being dragged), drawn in its place on
	 * the live layer until it is let go (null); the board layer keeps the stored one meanwhile.
	 */
	private spaceDraft: Stroke | null = null;
	setSpaceDraft(el: Stroke | null, cam: SpaceCam): void {
		const was = this.spaceDraft;
		this.spaceDraft = el;
		if (el) this.showSpace(el.id, cam, false);
		else if (was) this.showSpace(was.id, cam, false);
	}

	/** Shows the lengths and angles of the constructions (R-133), here only. */
	setSpaceValues(on: boolean): void {
		if (consValues === on) return;
		consValues = on;
		this.schedule(true, true);
	}

	/** What a construction being drawn on a 3D sheet shows (R-133): drawn last on the live layer. */
	private overlay:
		| ((ctx: CanvasRenderingContext2D, style: AidStyle) => void)
		| null = null;
	setOverlay(
		fn: ((ctx: CanvasRenderingContext2D, style: AidStyle) => void) | null,
	): void {
		if (!fn && !this.overlay) return;
		this.overlay = fn;
		this.schedule(false, true);
	}

	private spaceOverlay: ((ctx: CanvasRenderingContext2D) => void) | null = null;
	setSpaceOverlay(fn: ((ctx: CanvasRenderingContext2D) => void) | null): void {
		if (!fn && !this.spaceOverlay) return;
		this.spaceOverlay = fn;
		this.schedule(false, true);
	}

	/** Lets the sheets that stand still go back to the board layer, checked again while any moves. */
	private armSpaceSettle(): void {
		if (this.spaceTimer) clearTimeout(this.spaceTimer);
		this.spaceTimer = setTimeout(() => {
			this.spaceTimer = null;
			const now = Date.now();
			let done = false;
			for (const [id, m] of this.spaces) {
				if (
					now - m.last < SPACE_SETTLE_MS ||
					!sameView(m.shown, m.target) ||
					this.spaceDraft?.id === id
				)
					continue;
				this.spaces.delete(id);
				done = true;
			}
			for (const [id, m] of this.graphs) {
				const el = this.strokes.find((s) => s.id === id);
				if (
					now - m.last < SPACE_SETTLE_MS ||
					(el && !sameLook(m.shown, lookOf(el)))
				)
					continue;
				this.graphs.delete(id);
				done = true;
			}
			if (done) this.schedule(true, true);
			if (this.spaces.size || this.graphs.size) this.armSpaceSettle();
		}, SPACE_SETTLE_MS + 10);
	}

	/** Draws the sheets being turned, each with what lies on it, clipped to the sheet. */
	private paintSpaces(ctx: CanvasRenderingContext2D, dt: number): boolean {
		let moving = false;
		const animate = typeof requestAnimationFrame === "function";
		for (const [id, m] of this.spaces) {
			const el =
				this.spaceDraft?.id === id
					? this.spaceDraft
					: this.strokes.find((s) => s.id === id);
			if (el?.kind !== "space") {
				this.spaces.delete(id);
				continue;
			}
			if (m.smooth && animate && !sameView(m.shown, m.target)) {
				m.shown = glide(m.shown, m.target, dt);
				if (sameView(m.shown, m.target)) m.shown = m.target;
				else moving = true;
			} else m.shown = m.target;
			if (this.drag?.ids.has(id)) continue; // drawn where it is dragged
			this.paintSheet(ctx, el, m.shown);
		}
		return moving;
	}

	/** Moves the sheets shown on the live layer a frame further and draws them. */
	private paintMoving(ctx: CanvasRenderingContext2D): void {
		const now = performance.now();
		const dt = Math.min(64, now - this.spaceFrameAt);
		this.spaceFrameAt = now;
		const turning = this.paintSpaces(ctx, dt);
		const looking = this.paintGraphs(ctx, dt);
		if (turning || looking) this.schedule(false, true);
	}

	/** Draws the graphs being looked around; true while one is still on its way. */
	private paintGraphs(ctx: CanvasRenderingContext2D, dt: number): boolean {
		let moving = false;
		const animate = typeof requestAnimationFrame === "function";
		for (const [id, m] of this.graphs) {
			const el = this.strokes.find((s) => s.id === id);
			if (el?.kind !== "plane") {
				this.graphs.delete(id);
				continue;
			}
			const target = lookOf(el);
			if (m.smooth && animate && !sameLook(m.shown, target)) {
				m.shown = lerpLook(m.shown, target, 1 - Math.exp(-dt / GLIDE_MS));
				if (sameLook(m.shown, target)) m.shown = target;
				else moving = true;
			} else m.shown = target;
			if (this.drag?.ids.has(id)) continue; // drawn where it is dragged
			this.paintSheet(
				ctx,
				sameLook(m.shown, target) ? el : { ...el, ...m.shown },
			);
		}
		return moving;
	}

	/** Draws a sheet again, with what lies on it, clipped to the sheet. */
	private paintSheet(
		ctx: CanvasRenderingContext2D,
		el: Stroke,
		cam?: SpaceCam,
	): void {
		const { id } = el;
		const paper = extraPaths(el)?.paper;
		if (!paper) return;
		ctx.save();
		// Only the sheet's area is drawn again: what is beside it stays on the board layer.
		const m0 = ctx.getTransform();
		if (el.rot) {
			const [cx, cy] = centerOf(el);
			ctx.translate(cx, cy);
			ctx.rotate(el.rot);
			ctx.translate(-cx, -cy);
		}
		ctx.clip(paper);
		ctx.setTransform(m0);
		drawElement(
			ctx,
			el,
			elementPath(el),
			this.ink(el.color),
			this.fill(el),
			0,
			cam,
		);
		// What lies on the sheet (drawn after it) goes on top again.
		const b = strokeBounds(el);
		const list = this.query ? this.query(b, this.strokes) : this.strokes;
		let above = false;
		for (const s of list) {
			if (s.id === id) above = true;
			else if (above && !this.drag?.ids.has(s.id)) this.drawStroke(ctx, s, b);
		}
		ctx.restore();
	}

	/** Asks for a repaint of the layers; all the asks of one frame are served together. */
	private schedule(
		committed: boolean,
		live: boolean,
		bg = false,
		liveFull = true,
	): void {
		this.pending.bg ||= bg;
		this.pending.committed ||= committed;
		this.pending.live ||= live;
		this.pending.liveFull ||= liveFull;
		if (this.raf) return;
		if (typeof requestAnimationFrame !== "function") {
			this.flush();
			return;
		}
		this.raf = requestAnimationFrame(() => {
			this.raf = 0;
			this.flush();
		});
	}

	private flush(): void {
		const { bg, committed, shift, cards, snap, live, liveFull } = this.pending;
		this.pending = {
			bg: false,
			committed: false,
			shift: false,
			cards: false,
			snap: false,
			live: false,
			liveFull: false,
		};
		// The board layer first: a snap moves the view, which the background and live layer follow.
		if (committed || shift) {
			const at = !committed && this.shiftCommitted(snap);
			if (!at) this.paintCommitted();
			this.settled("committed", at || undefined);
			const waiting = this.whenPainted;
			this.whenPainted = [];
			for (const fn of waiting) fn();
		}
		if (bg || committed || shift) this.paintBg(bg);
		if (cards || committed || shift) this.paintCardLayer();
		if (live) {
			if (!liveFull && this.canGrowTail()) this.paintLiveTail();
			else this.paintLive();
			this.settled("live");
		}
	}

	private paint(): void {
		this.paintBg(true);
		this.paintCardLayer();
		this.paintCommitted();
		this.settled("committed");
		this.paintLive();
		this.settled("live");
	}

	/** The view each layer was last painted for: the layers are moved from there while it moves. */
	private shown = {
		committed: { x: 0, y: 0, k: 1 },
		live: { x: 0, y: 0, k: 1 },
	};
	private movingSince = 0;
	private settleTimer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * Shows the view moved or zoomed without painting: the bitmaps of both layers are moved and
	 * scaled with CSS (the graphics card does it), which costs nothing however many elements
	 * there are. A sharp picture follows once the view stands still (or every MOVE_MAX_MS of a
	 * long move). Painting every element at every frame of a zoom made it crawl.
	 */
	moveView(): void {
		const v = this.viewport;
		// Keep the background layer sharp and seamless in the exact same frame as the CSS pan/zoom.
		this.paintBg();
		this.paintCardLayer(); // a few shapes: painted anew, in step with the bitmaps
		this.lastMove = Date.now();
		if (!this.movingSince) this.movingSince = this.lastMove;
		this.place("committed");
		this.place("live");
		// Stretched or squeezed too far, the bitmap costs the graphics card ever more memory (a page
		// killed on a tablet): paint it sharp now instead of when the hand stops (R-077).
		const stretch = v.scale / this.shown.committed.k;
		if (stretch > MAX_STRETCH || stretch < 1 / MAX_STRETCH)
			this.schedule(true, true);
		else if (this.usedMargin()) {
			this.lastEdgeRepaint = Date.now();
			this.pending.shift = true;
			this.schedule(false, false);
		}
		this.armSettle(
			Math.max(
				0,
				Math.min(MOVE_SETTLE_MS, this.movingSince + MOVE_MAX_MS - Date.now()),
			),
		);
	}

	/** Asks for a sharp picture of the view in `wait` ms (or sooner, if the bitmap can be shifted). */
	private armSettle(wait: number): void {
		if (this.settleTimer) clearTimeout(this.settleTimer);
		this.settleTimer = setTimeout(() => {
			this.settleTimer = null;
			this.pending.shift = true;
			// Only a view that really stands still may be nudged; a long move goes on from where it is.
			this.pending.snap ||= Date.now() - this.lastMove >= MOVE_SETTLE_MS;
			this.schedule(false, true);
		}, wait);
	}

	private lastEdgeRepaint = 0;
	private lastMove = 0;

	/** Moves and scales a layer's bitmap with CSS from the view it was painted for to the current one. */
	private place(name: "committed" | "live"): void {
		const v = this.viewport;
		const from = this.shown[name];
		const canvas =
			name === "committed" ? this.committedCanvas : this.liveCanvas;
		// The screen's corner: the board layer starts beyond it (overdraw).
		const { mx, my } = name === "committed" ? this.margin : { mx: 0, my: 0 };
		canvas.style.transformOrigin = `${mx}px ${my}px`;
		canvas.style.transform = `translate(${(from.x - v.x) * v.scale}px, ${(from.y - v.y) * v.scale}px) scale(${v.scale / from.k})`;
	}

	/** True when the pan since the board layer was painted used up EDGE_SHARE of its margin (throttled). */
	private usedMargin(): boolean {
		if (Date.now() - this.lastEdgeRepaint < EDGE_REPAINT_MS) return false;
		const v = this.viewport;
		const from = this.shown.committed;
		const { mx, my } = this.margin;
		return (
			(mx > 0 && Math.abs(from.x - v.x) * v.scale > mx * EDGE_SHARE) ||
			(my > 0 && Math.abs(from.y - v.y) * v.scale > my * EDGE_SHARE)
		);
	}

	/**
	 * A layer was painted for the current view (or, shifted, for `at`, a fraction of a pixel off
	 * it): its bitmap goes back to its place, or as near as `at` is.
	 */
	private settled(
		layer: "committed" | "live",
		at?: { x: number; y: number; k: number },
	): void {
		const v = this.viewport;
		const view = at ?? { x: v.x, y: v.y, k: v.scale };
		this.shown[layer] = view;
		const canvas =
			layer === "committed" ? this.committedCanvas : this.liveCanvas;
		if (view.x !== v.x || view.y !== v.y || view.k !== v.scale) {
			this.place(layer);
			// Shifted a fraction of a pixel off a view still moving: put in place once it stops.
			if (!this.settleTimer) this.armSettle(MOVE_SETTLE_MS);
			return;
		}
		if (canvas.style.transform) canvas.style.transform = "";
		const other = this.shown[layer === "committed" ? "live" : "committed"];
		if (other.x === v.x && other.y === v.y && other.k === v.scale) {
			this.movingSince = 0;
			if (this.settleTimer) clearTimeout(this.settleTimer);
			this.settleTimer = null;
		}
	}

	/** Clears the canvas and applies the view transform. */
	private begin(ctx: CanvasRenderingContext2D, mx = 0, my = 0): void {
		const dpr = window.devicePixelRatio || 1;
		const { scale } = this.viewport;
		// The layer's corner is (mx, my) CSS px before the screen's: the view starts there.
		const x = this.viewport.x - mx / scale;
		const y = this.viewport.y - my / scale;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
		ctx.setTransform(
			dpr * scale,
			0,
			0,
			dpr * scale,
			-x * scale * dpr,
			-y * scale * dpr,
		);
	}

	/**
	 * Paints the background canvas at origin (0, 0) with 1-period padding when needed (zoom,
	 * resize, theme/background change), and shifts it via modular CSS translation during pan
	 * so panning at constant scale performs 0 repaints. Collapses to 0x0 for plain boards.
	 */
	private paintBg(force = false): void {
		const canvas = this.bgCanvas;
		const ctx = this.bg;
		if (!canvas || !ctx) return;
		if (this.background === "plain") {
			if (canvas.width !== 0) canvas.width = 0;
			if (canvas.height !== 0) canvas.height = 0;
			if (canvas.style.display !== "none") canvas.style.display = "none";
			if (canvas.style.transform) canvas.style.transform = "";
			if (canvas.style.width) canvas.style.width = "";
			if (canvas.style.height) canvas.style.height = "";
			this.bgShown = null;
			return;
		}
		const { px: padX, py: padY } = backgroundPad(this.background);
		const w = innerWidth;
		const h = innerHeight;
		const cssW = w + padX;
		const cssH = h + padY;
		const dpr = currentBgPixelRatio(cssW, cssH, window.devicePixelRatio || 1);
		const pw = Math.max(1, Math.floor(cssW * dpr));
		const ph = Math.max(1, Math.floor(cssH * dpr));
		const v = this.viewport;
		const s = this.bgShown;
		const needPaint =
			force ||
			!s ||
			s.k !== v.scale ||
			s.w !== w ||
			s.h !== h ||
			s.dpr !== dpr ||
			s.background !== this.background ||
			s.color !== this.gridColor ||
			s.clusterColor !== this.gridClusterColor ||
			canvas.width !== pw ||
			canvas.height !== ph;
		if (needPaint) {
			if (canvas.style.display === "none") canvas.style.display = "";
			const styleW = `${cssW}px`;
			const styleH = `${cssH}px`;
			if (canvas.style.width !== styleW) canvas.style.width = styleW;
			if (canvas.style.height !== styleH) canvas.style.height = styleH;
			if (canvas.width !== pw) canvas.width = pw;
			if (canvas.height !== ph) canvas.height = ph;
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.clearRect(0, 0, pw, ph);
			drawBackground(
				ctx,
				this.background,
				{ x: 0, y: 0, scale: v.scale } as Viewport,
				cssW,
				cssH,
				dpr,
				this.gridColor,
				this.gridClusterColor,
			);
			this.bgShown = {
				k: v.scale,
				w,
				h,
				dpr,
				background: this.background,
				color: this.gridColor,
				clusterColor: this.gridClusterColor,
			};
		}
		const period = backgroundPeriod(this.background, v.scale);
		const tx = padX > 0 ? backgroundPanOffset(v.x, v.scale, period, dpr) : 0;
		const ty = backgroundPanOffset(v.y, v.scale, period, dpr);
		const nextTransform = tx || ty ? `translate(${tx}px, ${ty}px)` : "";
		if ((canvas.style.transform ?? "") !== nextTransform)
			canvas.style.transform = nextTransform;
	}

	/**
	 * Paints the cards of tasks (R-152) for the view as it is now, on a layer of their own: the
	 * board layer need not be painted again when a card grows or moves, and it takes no memory
	 * while no card is in view.
	 */
	private paintCardLayer(): void {
		const canvas = this.cardCanvas;
		const ctx = this.cards;
		if (!canvas || !ctx) return;
		const { x, y, scale } = this.viewport;
		const w = innerWidth;
		const h = innerHeight;
		const view = { minX: x, minY: y, maxX: x + w / scale, maxY: y + h / scale };
		const cards = (this.cardSource?.() ?? []).filter((c) =>
			intersects(cardRect(c.box), view),
		);
		if (cards.length === 0) {
			if (canvas.width !== 0) canvas.width = 0;
			if (canvas.height !== 0) canvas.height = 0;
			canvas.style.display = "none";
			return;
		}
		const dpr = currentBgPixelRatio(w, h, window.devicePixelRatio || 1);
		const pw = Math.max(1, Math.floor(w * dpr));
		const ph = Math.max(1, Math.floor(h * dpr));
		canvas.style.display = "";
		if (canvas.width !== pw) canvas.width = pw;
		if (canvas.height !== ph) canvas.height = ph;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, pw, ph);
		const unit = scale * dpr;
		ctx.setTransform(unit, 0, 0, unit, -x * unit, -y * unit);
		paintCards(ctx, cards, view, scale, this.theme);
	}

	private paintCommitted(): void {
		const ctx = this.committed;
		if (!ctx) return;
		const { mx, my } = this.margin;
		this.begin(ctx, mx, my);
		const w = innerWidth + 2 * mx;
		const h = innerHeight + 2 * my;
		const { x, y, scale } = this.viewport;
		const from = { x: x - mx / scale, y: y - my / scale, scale } as Viewport;
		if (!this.bgCanvas) {
			drawBackground(
				ctx,
				this.background,
				from,
				w,
				h,
				window.devicePixelRatio || 1,
				this.gridColor,
				this.gridClusterColor,
			);
		}
		const view = {
			minX: from.x,
			minY: from.y,
			maxX: from.x + w / scale,
			maxY: from.y + h / scale,
		};
		this.frame++;
		const list = this.query ? this.query(view, this.strokes) : this.strokes;
		for (const s of list) {
			if (this.drag?.ids.has(s.id)) continue; // drawn on the live layer while dragged
			this.drawStroke(ctx, s, view);
		}
		this.budget.sweep(this.frame);
	}

	/**
	 * A pan at the scale the board layer was painted with (R-043): its bitmap is drawn onto itself
	 * moved by whole device pixels, and only the strips it uncovers are painted, so a pan costs the
	 * elements at the edge instead of all in view (all of the board when seen from far away). The
	 * fraction of a pixel left is shown as a CSS shift; with `snap` (the view stands still) the view
	 * is moved by it instead, so the bitmap is in place and no full repaint follows. Returns the view
	 * the layer now shows, or null when it must be painted whole.
	 */
	private shiftCommitted(
		snap: boolean,
	): { x: number; y: number; k: number } | null {
		const ctx = this.committed;
		const v = this.viewport;
		const from = this.shown.committed;
		if (!ctx || from.k !== v.scale) return null;
		const dpr = window.devicePixelRatio || 1;
		const unit = v.scale * dpr; // device px per board unit
		const W = this.committedCanvas.width;
		const H = this.committedCanvas.height;
		const dx = Math.round((from.x - v.x) * unit);
		const dy = Math.round((from.y - v.y) * unit);
		if (Math.abs(dx) >= W || Math.abs(dy) >= H) return null;
		const at = { x: from.x - dx / unit, y: from.y - dy / unit, k: v.scale };
		if (dx || dy) {
			ctx.save();
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.globalCompositeOperation = "copy";
			ctx.drawImage(this.committedCanvas, dx, dy);
			ctx.restore();
			const { mx, my } = this.margin;
			const ox = at.x - mx / v.scale; // the board point at the layer's corner
			const oy = at.y - my / v.scale;
			const strips: [number, number, number, number][] = [];
			if (dx) strips.push([dx > 0 ? 0 : W + dx, 0, Math.abs(dx), H]);
			if (dy) strips.push([0, dy > 0 ? 0 : H + dy, W, Math.abs(dy)]);
			this.frame++;
			for (const [sx, sy, sw, sh] of strips) {
				ctx.save();
				ctx.setTransform(1, 0, 0, 1, 0, 0);
				ctx.beginPath();
				ctx.rect(sx, sy, sw, sh);
				ctx.clip();
				ctx.clearRect(sx, sy, sw, sh);
				ctx.setTransform(unit, 0, 0, unit, -ox * unit, -oy * unit);
				if (!this.bgCanvas)
					drawBackground(
						ctx,
						this.background,
						{ x: ox, y: oy, scale: v.scale } as Viewport,
						W / dpr,
						H / dpr,
						dpr,
						this.gridColor,
						this.gridClusterColor,
					);
				// A device pixel more around the strip: the soft edge of what lies just outside it.
				const strip = {
					minX: ox + (sx - 1) / unit,
					minY: oy + (sy - 1) / unit,
					maxX: ox + (sx + sw + 1) / unit,
					maxY: oy + (sy + sh + 1) / unit,
				};
				const list = this.query
					? this.query(strip, this.strokes)
					: this.strokes;
				for (const s of list) {
					if (this.drag?.ids.has(s.id)) continue;
					this.drawStroke(ctx, s, strip);
				}
				ctx.restore();
			}
			this.budget.sweep(this.frame);
		}
		if (snap) {
			v.x = at.x;
			v.y = at.y;
		}
		return at;
	}

	/** Draws one element if it is in view, shifted by (dx, dy) when it is being moved. */
	private drawStroke(
		ctx: CanvasRenderingContext2D,
		s: Stroke,
		view: Rect,
		dx = 0,
		dy = 0,
	): void {
		let c = this.cache.get(s);
		if (!c) {
			c = { bounds: strokeBounds(s), cost: 0, used: 0 };
			this.cache.set(s, c);
		}
		const b = c.bounds;
		const seen =
			dx || dy
				? {
						minX: b.minX + dx,
						minY: b.minY + dy,
						maxX: b.maxX + dx,
						maxY: b.maxY + dy,
					}
				: b;
		if (!intersects(seen, view)) return;
		if (s.kind === "image") {
			this.drawImage(ctx, s);
			return;
		}
		if (s.kind === "space" && ctx === this.committed)
			this.painted.set(s.id, camOf(s.cam));
		if (s.kind === "plane" && ctx === this.committed)
			this.paintedGraphs.set(s.id, lookOf(s));
		if (this.ensurePath(s, c) === "poly") {
			this.drawPoly(ctx, s, c.poly, this.ink(s.color));
			return;
		}
		drawElement(ctx, s, c.path ?? null, this.ink(s.color), this.fill(s));
	}

	/**
	 * Makes sure the element has what its view needs to be drawn, and says which it is. A freehand
	 * stroke seen from far away gets a thinned outline (R-100): from a quarter of the scale and
	 * farther a filled one as a polygon of plain numbers, nearer as a path object. A path serves
	 * every view, a polygon thinned for a farther view is built again when the view comes closer.
	 * What is cached counts in the budget, which drops the longest unused.
	 */
	private ensurePath(s: Stroke, c: Cached): "path" | "poly" {
		if (!isFreehand(s)) {
			if (c.path === undefined) c.path = elementPath(s);
			return "path";
		}
		const tier = lodTier(this.viewport.scale);
		// A path is exact, it serves every view; a polygon only the views as far as it was thinned for.
		if (c.path !== undefined || (c.poly && (c.tier ?? 0) <= tier)) {
			this.budget.touch(c, this.frame);
			return c.path !== undefined ? "path" : "poly";
		}
		const was = c.cost;
		let kind: "path" | "poly" = "path";
		if (isFilled(s) && tier >= POLY_TIER) {
			kind = "poly";
			c.path = undefined;
			c.poly = outlinePolygon(s, tier);
			c.cost = POLY_OVERHEAD_BYTES + c.poly.byteLength;
		} else {
			c.poly = undefined;
			c.path = elementPath(s);
			c.cost = c.path ? pointCount(s) * PATH_BYTES_PER_SAMPLE : 0;
		}
		c.tier = tier;
		if (was) this.budget.replace(c, was, this.frame);
		else this.budget.add(c, this.frame);
		return kind;
	}

	/** Fills a thinned outline kept as numbers: no path object outlives the frame. */
	private drawPoly(
		ctx: CanvasRenderingContext2D,
		s: Stroke,
		p: Float32Array | undefined,
		color: string,
	): void {
		if (!p || p.length < 6) return;
		withLook(ctx, s, () => {
			ctx.fillStyle = color;
			ctx.beginPath();
			ctx.moveTo(p[0], p[1]);
			for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
			ctx.closePath();
			ctx.fill();
		});
	}

	private fill(s: Stroke): string | undefined {
		if (this.black && isSheetKind(s.kind)) return BLACK_SHEET;
		return fillOf(s, (c) => this.ink(c));
	}

	/** Draws a photo, or a grey placeholder while it loads (or if it failed). */
	private drawImage(ctx: CanvasRenderingContext2D, s: Stroke): void {
		const r = imageRect(s);
		const img = s.src ? this.images?.get(s.src) : null;
		withLook(ctx, s, () => {
			if (img) {
				ctx.drawImage(
					img as unknown as CanvasImageSource,
					r.minX,
					r.minY,
					r.maxX - r.minX,
					r.maxY - r.minY,
				);
			} else {
				ctx.fillStyle = "#eceff1";
				ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
				ctx.strokeStyle = "#b0bec5";
				ctx.lineWidth = 1 / this.viewport.scale;
				ctx.strokeRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
			}
			// A veil over the picture only, so what is drawn on it later keeps its light. Not
			// `ctx.filter`: Safari on the iPad does not have it.
			if (this.black) {
				ctx.fillStyle = BLACK_DIM;
				ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
			}
		});
	}

	/**
	 * The handles that edit the selection: squares a little off the object (no outline
	 * box), at the corners and the middles of the sides, and one above for turning. A constant size
	 * on screen whatever the zoom.
	 */
	private drawFrame(ctx: CanvasRenderingContext2D, f: Frame): void {
		const px = 1 / this.viewport.scale;
		ctx.save();
		ctx.translate(f.cx, f.cy);
		ctx.rotate(f.rot);
		ctx.lineWidth = 2 * px;
		ctx.strokeStyle = "#fff";
		const stem = ROT_OFFSET_PX * px;
		const half = (HANDLE_PX / 2) * px;
		// The handles that scale: white rounded squares with an ink-coloured edge, at the corners
		// and the middles of the sides.
		ctx.fillStyle = "#fff";
		ctx.strokeStyle = HANDLE_INK;
		ctx.lineWidth = 2 * px;
		for (const [x, y] of [
			[-f.w / 2, -f.h / 2],
			[f.w / 2, -f.h / 2],
			[f.w / 2, f.h / 2],
			[-f.w / 2, f.h / 2],
			[0, -f.h / 2],
			[f.w / 2, 0],
			[0, f.h / 2],
			[-f.w / 2, 0],
		]) {
			ctx.beginPath();
			ctx.roundRect(x - half, y - half, 2 * half, 2 * half, 3 * px);
			ctx.fill();
			ctx.stroke();
		}
		// The handle that turns is a dot filled with the ink colour, apart from the others.
		ctx.fillStyle = HANDLE_INK;
		ctx.strokeStyle = "#fff";
		ctx.lineWidth = 2 * px;
		ctx.beginPath();
		ctx.arc(0, -f.h / 2 - stem, half, 0, Math.PI * 2);
		ctx.fill();
		ctx.stroke();
		ctx.restore();
	}

	/**
	 * The highlight of the element under the cursor (R-112, ADR 0027): its own contour, taken from
	 * the cached path, stroked in the brand colour — for every drawable kind exactly the same two
	 * passes, a wide faint halo under a solid edge, no shadow blur, so it stays clearly lighter
	 * than the selection glow (R-058). An image, a coordinate plane or a text gets a thin frame
	 * on its edge instead, like the glow (R-084).
	 */
	private drawHover(ctx: CanvasRenderingContext2D, s: Stroke): void {
		const px = 1 / this.viewport.scale;
		let c = this.cache.get(s);
		if (!c) {
			c = { bounds: strokeBounds(s), cost: 0, used: 0 };
			this.cache.set(s, c);
		}
		ctx.save();
		ctx.strokeStyle = this.hoverColor;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		ctx.setLineDash([]);
		withLook(ctx, s, () => {
			// withLook applied the element's own opacity; every pass multiplies it.
			const base = ctx.globalAlpha;
			let contour: (() => void) | null = null;
			if (s.kind === "image") {
				const r = imageRect(s);
				contour = () =>
					ctx.strokeRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
			} else if (isSheetKind(s.kind)) {
				// A sheet like a picture: only its edge, like the glow (R-084).
				const paper = extraPaths(s)?.paper;
				if (paper) contour = () => ctx.stroke(paper);
				else {
					const b = geomBox(s);
					contour = () =>
						ctx.strokeRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
				}
			} else if (s.kind === "text") {
				const b = textBox(s);
				contour = () =>
					ctx.strokeRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY);
			} else {
				let path: Path2D | null = null;
				if (this.ensurePath(s, c) === "poly") {
					if (c.poly && c.poly.length >= 6) {
						path = new Path2D();
						path.moveTo(c.poly[0], c.poly[1]);
						for (let i = 2; i < c.poly.length; i += 2)
							path.lineTo(c.poly[i], c.poly[i + 1]);
						path.closePath();
					}
				} else {
					path = c.path ?? null;
				}
				if (path) contour = () => ctx.stroke(path);
			}
			if (!contour) return;
			// A block (an image, a plane, a text) is framed thinly, per ADR 0027; a drawable object
			// gets the halo too, so it reads under the cursor even over its own ink.
			if (!isBlockKind(s.kind) && s.kind !== "text") {
				ctx.globalAlpha = base * HOVER_HALO_ALPHA;
				ctx.lineWidth = HOVER_HALO_PX * px;
				contour();
			}
			// The edge: solid, exactly on the contour.
			ctx.globalAlpha = base * HOVER_ALPHA;
			ctx.lineWidth = HOVER_WIDTH_PX * px;
			contour();
		});
		ctx.restore();
	}

	/** A neon glow along the element itself: its shape drawn with a bright, blurred shadow. */
	private drawGlow(ctx: CanvasRenderingContext2D, s: Stroke): void {
		const dpr = window.devicePixelRatio || 1;
		const path = elementPath(s);
		const color = s.kind === "image" ? "#fff" : this.ink(s.color);
		ctx.save();
		ctx.shadowColor = GLOW_COLOR;
		// The blur is in device pixels whatever the zoom; one small pass (R-058).
		ctx.shadowBlur = GLOW_BLUR * dpr;
		for (let i = 0; i < GLOW_PASSES; i++) {
			if (s.kind === "image") {
				const r = imageRect(s);
				withLook(ctx, s, () =>
					ctx.strokeRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY),
				);
			} else if (isSheetKind(s.kind)) {
				// A sheet like a picture: only its edge glows, not the grid and the axes (R-084).
				const paper = extraPaths(s)?.paper;
				if (paper)
					withLook(ctx, s, () => {
						ctx.strokeStyle = "#fff";
						ctx.lineWidth = 2 / this.viewport.scale;
						ctx.stroke(paper);
					});
			} else {
				// Without its points and letters: glowing, they are hard to read (R-158).
				drawElement(
					ctx,
					s.marks ? { ...s, marks: undefined } : s,
					path,
					color,
					this.fill(s),
				);
			}
		}
		ctx.restore();
	}

	/** A yellow diamond on the vertex a shape's parameter moves: drag it to change the shape. */
	private drawAdjust(
		ctx: CanvasRenderingContext2D,
		[x, y]: [number, number],
	): void {
		const px = 1 / this.viewport.scale;
		const r = (HANDLE_PX / 2 + 1) * px;
		ctx.save();
		ctx.lineWidth = 2 * px;
		ctx.strokeStyle = "#fff";
		ctx.fillStyle = "#ffb300";
		ctx.beginPath();
		ctx.moveTo(x, y - r);
		ctx.lineTo(x + r, y);
		ctx.lineTo(x, y + r);
		ctx.lineTo(x - r, y);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
		ctx.restore();
	}

	/** Dots at the two ends of a line, a constant size on screen: grab one to lengthen or shorten it. */
	private drawEndpoints(
		ctx: CanvasRenderingContext2D,
		ends: [number, number][],
	): void {
		const px = 1 / this.viewport.scale;
		ctx.save();
		ctx.lineWidth = 2 * px;
		ctx.strokeStyle = "#fff";
		ctx.fillStyle = HANDLE_INK;
		for (const [x, y] of ends) {
			ctx.beginPath();
			ctx.arc(x, y, (HANDLE_PX / 2) * px, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();
		}
		ctx.restore();
	}

	private drawMarquee(ctx: CanvasRenderingContext2D, r: Rect): void {
		ctx.fillStyle = "rgba(25, 118, 210, 0.12)";
		ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
		ctx.strokeStyle = "#1976d2";
		ctx.lineWidth = 1 / this.viewport.scale;
		ctx.strokeRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
	}

	private drawLasso(
		ctx: CanvasRenderingContext2D,
		path: [number, number][],
	): void {
		ctx.beginPath();
		for (const [i, [x, y]] of path.entries()) {
			if (i) ctx.lineTo(x, y);
			else ctx.moveTo(x, y);
		}
		ctx.closePath(); // the closing line is the one the selection will follow
		ctx.fillStyle = "rgba(25, 118, 210, 0.12)";
		ctx.fill();
		ctx.strokeStyle = "#1976d2";
		ctx.lineWidth = 1 / this.viewport.scale;
		ctx.stroke();
	}

	private paintLive(): void {
		const ctx = this.live;
		if (!ctx) return;
		this.begin(ctx);
		// When a translucent local freehand stroke (highlighter) is the only thing on the live
		// layer, paint it opaque into the buffer and apply its opacity on the canvas element via
		// CSS. Incremental tail paints can then overlap purely with `source-over` without darkening
		// overlaps or creating `destination-out` anti-aliasing seams.
		const layerOpacity =
			this.isLocalAlone() &&
			this.local !== null &&
			!this.local.kind &&
			isFilled(this.local) &&
			this.local.opacity !== undefined;
		const nextOpacity = layerOpacity ? String(this.local?.opacity) : "";
		if ((this.liveCanvas.style.opacity ?? "") !== nextOpacity)
			this.liveCanvas.style.opacity = nextOpacity;
		if (this.spaces.size || this.graphs.size) this.paintMoving(ctx);
		// Unfinished elements keep changing, so their paths are not cached.
		for (const s of [...this.remote, ...(this.local ? [this.local] : [])]) {
			const drawn =
				layerOpacity && s === this.local ? { ...s, opacity: undefined } : s;
			drawElement(ctx, drawn, elementPath(s), this.ink(s.color), this.fill(s));
		}
		if (this.drag) {
			const view = this.viewport.worldRect(innerWidth, innerHeight);
			const [dx, dy] = this.drag.offset ?? [0, 0];
			ctx.save();
			ctx.translate(dx, dy);
			for (const s of this.drag.elements) this.drawStroke(ctx, s, view, dx, dy);
			ctx.restore();
		}
		if (this.spaceOverlay) this.spaceOverlay(ctx);
		if (this.overlay) {
			const dark = this.ink("#ffffff").toLowerCase() === "#111111";
			this.overlay(ctx, {
				accent: this.hoverColor,
				paper: dark ? PLANE.dark.paper : PLANE.light.paper,
				ink: dark ? "#ececf1" : "#0f1117",
				scale: this.viewport.scale,
			});
		}
		if (this.hover) this.drawHover(ctx, this.hover);
		// A glow is a blurred shadow, which is costly while dragging: not then. The bottleneck of a
		// big selection is the network, not the drawing, so every selected element glows.
		if (!this.drag) for (const s of this.highlight) this.drawGlow(ctx, s);
		if (this.endpoints) this.drawEndpoints(ctx, this.endpoints);
		if (this.vertices) this.drawEndpoints(ctx, this.vertices);
		if (this.adjust) this.drawAdjust(ctx, this.adjust);
		if (this.selection) this.drawFrame(ctx, this.selection);
		if (this.marquee) this.drawMarquee(ctx, this.marquee);
		if (this.lasso) this.drawLasso(ctx, this.lasso);
		this.drawLasers(ctx);
		// The whole local stroke is on the layer now: a stroke that grows on can go on tail by tail.
		this.resetInc();
	}

	/** True when `this.local` is the only element/overlay present on `canvas#live`. */
	private isLocalAlone(): boolean {
		return !!(
			this.local &&
			this.remote.length === 0 &&
			this.spaces.size === 0 &&
			this.graphs.size === 0 &&
			!this.spaceOverlay &&
			!this.overlay &&
			!this.drag &&
			!this.hover &&
			this.highlight.length === 0 &&
			!this.endpoints &&
			!this.vertices &&
			!this.adjust &&
			!this.selection &&
			!this.marquee &&
			!this.lasso &&
			this.lasers.length === 0
		);
	}

	/** True when the local stroke may be painted tail by tail this frame (alone on layer, unmoved view). */
	private canGrowTail(): boolean {
		const v = this.viewport;
		const s = this.shown.live;
		return !!(
			this.isLocalAlone() &&
			this.local &&
			this.inc &&
			this.inc.stroke === this.local &&
			!this.local.kind &&
			isFilled(this.local) &&
			s.x === v.x &&
			s.y === v.y &&
			s.k === v.scale
		);
	}

	/** Rebuilds the incremental state from the local stroke's points (after a full live paint). */
	private resetInc(): void {
		const s = this.local;
		if (!this.isLocalAlone() || !s || s.kind || !isFilled(s)) {
			this.inc = null;
			return;
		}
		const opts = strokeOptions(s);
		const inc: LiveInc = {
			stroke: s,
			size: opts.size ?? s.size,
			thinning: opts.thinning ?? 0,
			streamline: opts.streamline ?? 0.5,
			natural: s.dash === "natural",
			simulate: !!opts.simulatePressure,
			kept: [],
			boxes: [],
			last: [0, 0],
			run: 0,
			started: false,
			vSim: 0.5,
			p0: 0,
			raw: 0,
			painted: -1,
			ready: false,
		};
		this.inc = inc;
		this.consumeLive(inc);
		if (this.inc !== inc) return;
		inc.painted = inc.kept.length - 1;
		inc.ready = inc.started && (!inc.natural || inc.run >= inc.size * 7);
	}

	/**
	 * Consumes the raw points not seen yet into `inc`, smoothing and thinning them the way
	 * perfect-freehand's streamline pass does, so the live tail matches the committed outline.
	 * Sets `this.inc` to null when the pressure turns out not uniform (then no pressure is
	 * simulated and the caller must repaint in full).
	 */
	private consumeLive(inc: LiveInc): void {
		const pts = inc.stroke.points;
		const n = pts.length;
		const sF = 0.15 + (1 - inc.streamline) * 0.85;
		for (let i = inc.raw; i < n; i++) {
			const x = pts[i][0];
			const y = pts[i][1];
			const p = pts[i][2];
			if (i === 0) {
				inc.p0 = p;
				inc.last = [x, y];
				inc.vSim = p;
				keep(inc, {
					p: [x, y],
					b: 0,
					h: halfWidth(inc.size, inc.thinning, p),
				});
				inc.raw = 1;
				continue;
			}
			if (inc.simulate && Math.abs(p - inc.p0) >= 0.01) {
				this.inc = null; // not uniform after all: perfect-freehand would use the raw pressure
				return;
			}
			const tx = inc.last[0] + (x - inc.last[0]) * sF;
			const ty = inc.last[1] + (y - inc.last[1]) * sF;
			inc.raw = i + 1;
			if (tx === inc.last[0] && ty === inc.last[1]) continue;
			const d = Math.hypot(tx - inc.last[0], ty - inc.last[1]);
			inc.run += d;
			if (!inc.started && inc.run < inc.size) continue;
			inc.started = true;
			const pr = inc.simulate ? simulatedPressure(inc.vSim, d, inc.size) : p;
			inc.vSim = pr;
			keep(inc, {
				p: [tx, ty],
				b: inc.run,
				h: halfWidth(inc.size, inc.thinning, pr),
			});
			inc.last = [tx, ty];
		}
	}

	/**
	 * Paints only the new tail of the local stroke on the live layer, leaving the ink already
	 * there: O(new points) per frame instead of O(whole stroke) (only a cheap bounds check runs
	 * over the rest). Runs only once `inc.ready` is true (so tapers have settled and widths only
	 * increase monotonically). The changed rectangle is cleared and filled once, `source-over`
	 * (translucent strokes use `liveCanvas.style.opacity`).
	 */
	private paintLiveTail(): void {
		const ctx = this.live;
		const inc = this.inc;
		if (!ctx || !inc) return;
		this.consumeLive(inc);
		if (this.inc !== inc) {
			this.paintLive(); // the pressure was not uniform: repaint in full instead
			return;
		}
		if (!inc.ready) {
			this.paintLive();
			return;
		}
		const kept = inc.kept;
		const n = kept.length;
		if (n < 2 || n - 1 <= inc.painted) return;
		const s = inc.stroke;
		// The tapers as perfect-freehand computes them for the length so far (R-037).
		const F = inc.run;
		const size = inc.size;
		const tapered = inc.natural && F >= size * 3;
		const startTaper = tapered ? Math.min(size * 2.5, F * 0.4) : 0;
		const endTaper = tapered ? Math.min(size * 4, F * 0.6) : 0;
		const hw = (b: number, h: number): number => {
			let f = 1;
			if (b < startTaper) {
				const e = b / startTaper;
				f = Math.min(f, e * (2 - e));
			}
			if (F - b < endTaper) {
				const e = (F - b) / endTaper;
				f = Math.min(f, 1 - (1 - e) ** 3);
			}
			return Math.max(0.01, h * f);
		};
		// Start before anything the previous frame's end taper could have narrowed (`F_old`), so a
		// large coalesced burst re-widens the whole old tail without leaving a narrow neck.
		const fOld = kept[inc.painted].b;
		let j = inc.painted;
		while (j > 0 && kept[j].b > fOld - (endTaper + size * 2)) j--;
		const from = Math.max(0, j - 1);
		const segDir = (i: number): [number, number] => {
			const dx = kept[i + 1].p[0] - kept[i].p[0];
			const dy = kept[i + 1].p[1] - kept[i].p[1];
			const len = Math.hypot(dx, dy) || 1;
			return [dx / len, dy / len];
		};
		// The part of the stroke this frame changes: from `from` on, as wide as it gets there, and a
		// device pixel more for the anti-aliased edge. That rectangle, snapped to whole device pixels,
		// is cleared and filled again with everything of the stroke that reaches into it, in one fill
		// clipped to it: each pixel is then inked once, as the committed stroke's are. Filling the
		// tail over the ink of the previous frames would darken its anti-aliased edges a little more
		// at every frame, so the live stroke looked bolder until it was let go (R-089).
		const dpr = window.devicePixelRatio || 1;
		const { scale, x: vx, y: vy } = this.viewport;
		const ppu = dpr * scale; // device pixels per board unit
		const aa = 1 / ppu;
		let x0 = Number.POSITIVE_INFINITY;
		let y0 = Number.POSITIVE_INFINITY;
		let x1 = Number.NEGATIVE_INFINITY;
		let y1 = Number.NEGATIVE_INFINITY;
		for (let i = from; i < n; i++) {
			const [x, y] = kept[i].p;
			const r = kept[i].h + aa;
			x0 = Math.min(x0, x - r);
			y0 = Math.min(y0, y - r);
			x1 = Math.max(x1, x + r);
			y1 = Math.max(y1, y + r);
		}
		const dx0 = Math.floor((x0 - vx) * ppu);
		const dy0 = Math.floor((y0 - vy) * ppu);
		const dx1 = Math.ceil((x1 - vx) * ppu);
		const dy1 = Math.ceil((y1 - vy) * ppu);
		x0 = dx0 / ppu + vx;
		y0 = dy0 / ppu + vy;
		x1 = dx1 / ppu + vx;
		y1 = dy1 / ppu + vy;
		const path = new Path2D();
		// The outline of kept points a..b, as one closed polygon: the left side forwards, around the
		// tip cap when b is the tip, the right side back, and the start cap when a is the start. An
		// end that is neither is cut flat; it lies outside the rectangle, so the clip hides it.
		const ribbon = (a: number, b: number): void => {
			const poly: [number, number][] = [];
			const right: [number, number][] = [];
			for (let k = a; k <= b; k++) {
				const h = hw(kept[k].b, kept[k].h);
				if (k > 0 && k < n - 1) {
					const [ux1, uy1] = segDir(k - 1);
					const [ux2, uy2] = segDir(k);
					if (ux1 * ux2 + uy1 * uy2 <= 0) {
						// Corner >= 90 deg (including 180 deg hairpin): sweep a round cap around the
						// vertex on both sides so left and right ribbons never cross or pinch.
						const aStart = Math.atan2(ux1, -uy1);
						for (let step = 0; step <= 8; step++) {
							const t = step / 8;
							const aL = aStart - Math.PI * t;
							const aR = aStart - Math.PI + Math.PI * t;
							poly.push([
								kept[k].p[0] + Math.cos(aL) * h,
								kept[k].p[1] + Math.sin(aL) * h,
							]);
							right.push([
								kept[k].p[0] + Math.cos(aR) * h,
								kept[k].p[1] + Math.sin(aR) * h,
							]);
						}
						continue;
					}
					const bx = ux1 + ux2;
					const by = uy1 + uy2;
					const bl = Math.hypot(bx, by) || 1;
					const nx = -by / bl;
					const ny = bx / bl;
					poly.push([kept[k].p[0] + nx * h, kept[k].p[1] + ny * h]);
					right.push([kept[k].p[0] - nx * h, kept[k].p[1] - ny * h]);
					continue;
				}
				const [ux, uy] = k === 0 ? segDir(0) : segDir(n - 2);
				const nx = -uy;
				const ny = ux;
				poly.push([kept[k].p[0] + nx * h, kept[k].p[1] + ny * h]);
				right.push([kept[k].p[0] - nx * h, kept[k].p[1] - ny * h]);
			}
			if (b === n - 1) {
				// Tip cap: full 180-degree semicircle from left[n-1] (a0) through travel direction to
				// right[n-1] (a0 - pi).
				const [uxEnd, uyEnd] = segDir(n - 2);
				const a0 = Math.atan2(uxEnd, -uyEnd);
				const hTip = hw(kept[n - 1].b, kept[n - 1].h);
				for (let k = 1; k < 8; k++) {
					const a = a0 - (Math.PI * k) / 8;
					poly.push([
						kept[n - 1].p[0] + Math.cos(a) * hTip,
						kept[n - 1].p[1] + Math.sin(a) * hTip,
					]);
				}
			}
			for (let k = right.length - 1; k >= 0; k--) poly.push(right[k]);
			if (a === 0) {
				// Start cap: full 180-degree semicircle from right[0] (b0 - pi) around the back to
				// left[0] (b0).
				const [uxStart, uyStart] = segDir(0);
				const b0 = Math.atan2(uxStart, -uyStart);
				const h0 = hw(0, kept[0].h);
				for (let k = 1; k < 8; k++) {
					const a = b0 - Math.PI - (Math.PI * k) / 8;
					poly.push([
						kept[0].p[0] + Math.cos(a) * h0,
						kept[0].p[1] + Math.sin(a) * h0,
					]);
				}
			}
			path.moveTo(poly[0][0], poly[0][1]);
			for (let k = 1; k < poly.length; k++) path.lineTo(poly[k][0], poly[k][1]);
			path.closePath();
		};
		// Every run of segments that reaches into the rectangle: the stroke just before `from`, and
		// any older part it crosses (a loop of a letter). Blocks of segments that stay clear of it
		// are skipped whole, so a long stroke costs a few comparisons per block.
		const boxes = inc.boxes;
		let run = -1;
		for (let c = 0; c * BLOCK < n - 1; c++) {
			const o = c * 4;
			const first = c * BLOCK;
			const last = Math.min(first + BLOCK, n - 1); // segments first..last-1
			if (
				boxes[o] - aa >= x1 ||
				boxes[o + 2] + aa <= x0 ||
				boxes[o + 1] - aa >= y1 ||
				boxes[o + 3] + aa <= y0
			) {
				if (run >= 0) ribbon(run, first);
				run = -1;
				continue;
			}
			for (let i = first; i < last; i++) {
				const a = kept[i];
				const b = kept[i + 1];
				const r = Math.max(a.h, b.h) + aa;
				const hit =
					Math.min(a.p[0], b.p[0]) - r < x1 &&
					Math.max(a.p[0], b.p[0]) + r > x0 &&
					Math.min(a.p[1], b.p[1]) - r < y1 &&
					Math.max(a.p[1], b.p[1]) + r > y0;
				if (hit && run < 0) run = i;
				else if (!hit && run >= 0) {
					ribbon(run, i);
					run = -1;
				}
			}
		}
		ribbon(Math.max(0, run), n - 1); // the last segment is always in the rectangle
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.beginPath();
		ctx.rect(dx0, dy0, dx1 - dx0, dy1 - dy0);
		ctx.clip();
		ctx.clearRect(dx0, dy0, dx1 - dx0, dy1 - dy0);
		ctx.setTransform(ppu, 0, 0, ppu, -vx * ppu, -vy * ppu);
		ctx.globalCompositeOperation = "source-over";
		ctx.globalAlpha = 1;
		ctx.fillStyle = this.ink(s.color);
		ctx.fill(path);
		ctx.restore();
		inc.painted = kept.length - 1;
	}

	/**
	 * The trails of the red laser pointer (R-076): a comet. The tail narrows and fades away from
	 * the head, with a soft red halo under a brighter core; the head is a glowing dot with a
	 * white-hot centre.
	 */
	private drawLasers(ctx: CanvasRenderingContext2D): void {
		if (this.lasers.length === 0) return;
		const px = 1 / this.viewport.scale;
		const w = LASER_WIDTH_PX * px;
		ctx.save();
		ctx.strokeStyle = LASER_COLOR;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		for (const line of this.lasers) {
			const pts = line.points;
			for (let i = 1; i < pts.length; i++) {
				const a = pts[i].alpha;
				ctx.beginPath();
				ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
				ctx.lineTo(pts[i].x, pts[i].y);
				// The halo: wide and faint; the core: narrower, and thinner towards the tail.
				ctx.globalAlpha = a * 0.22;
				ctx.lineWidth = w * (1.2 + 2.6 * a);
				ctx.stroke();
				ctx.globalAlpha = Math.min(1, a * 1.2);
				ctx.lineWidth = w * (0.35 + 0.65 * a);
				ctx.stroke();
			}
			const head = pts[pts.length - 1];
			const r = w * 3.2;
			const glow = ctx.createRadialGradient(
				head.x,
				head.y,
				0,
				head.x,
				head.y,
				r,
			);
			glow.addColorStop(0, "rgba(255, 245, 240, 1)");
			glow.addColorStop(0.25, LASER_COLOR);
			glow.addColorStop(1, "rgba(255, 0, 0, 0)");
			ctx.globalAlpha = head.alpha;
			ctx.fillStyle = glow;
			ctx.beginPath();
			ctx.arc(head.x, head.y, r, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}
}
