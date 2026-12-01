import { edgeColor, faceColor, type Pts, type Scene } from "./space";
import type { Drawing } from "./space-cons";

/** The colours and the scale a 3D sheet is drawn with (R-132). */
export interface SpaceLook {
	/** The sheet's own colours, from the coordinate plane's (R-084), for the theme. */
	paper: string;
	minor: string;
	major: string;
	/** The colour of the numbers. */
	text: string;
	/** The colour of the axes and the names: the element's ink. */
	ink: string;
	/** The solid's colour. */
	base: string;
	dark: boolean;
	/** Device pixels per board unit: lines are held at a pixel at least, tiny letters left out. */
	dev: number;
	/** The thinnest line asked for, in board units (a small map still shows every line). */
	minWidth: number;
	font: string;
}

const path = (ctx: CanvasRenderingContext2D, pts: Pts, close = false) => {
	ctx.beginPath();
	ctx.moveTo(pts[0], pts[1]);
	for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
	if (close) ctx.closePath();
};

/**
 * Draws the scene of a 3D sheet in board units, inside the sheet already painted and clipped: the
 * order of ADR 0036 — faces, hidden edges, the grid and axes seen, the edges seen, the heads and
 * numbers, the names.
 */
export function drawScene(
	ctx: CanvasRenderingContext2D,
	scene: Scene,
	look: SpaceLook,
): void {
	const { k } = scene;
	const w = (px: number) => Math.max(px * k, 1 / look.dev, look.minWidth * 0.5);
	const edge = edgeColor(look.base, look.dark);
	const lineStyle = (kind: "minor" | "major" | "axis") => {
		if (kind === "axis") {
			ctx.strokeStyle = look.ink;
			ctx.lineWidth = w(1.5);
		} else if (kind === "major") {
			ctx.strokeStyle = look.major;
			ctx.lineWidth = w(1.1);
		} else {
			ctx.strokeStyle = look.minor;
			ctx.lineWidth = w(1);
		}
	};
	const covered = scene.faces.length > 0 || !!scene.ball;
	ctx.save();
	ctx.lineCap = "round";
	ctx.lineJoin = "round";
	ctx.setLineDash([]);
	const hiddenLines = () => {
		// What the solid hides of the grid and the axes: faint, and under faces only the axes.
		for (const l of scene.lines) {
			if (!l.hid || (covered && l.kind !== "axis")) continue;
			lineStyle(l.kind);
			ctx.globalAlpha = covered ? 0.12 : l.kind === "axis" ? 0.3 : 0.6;
			path(ctx, l.pts);
			ctx.stroke();
		}
		ctx.globalAlpha = 1;
	};
	if (!covered) hiddenLines();
	// Faces opaque, in colours already laid on the paper: no seams and no double cover between them.
	for (const f of scene.faces) {
		const c = faceColor(look.base, look.paper, f.light, look.dark);
		ctx.fillStyle = c;
		ctx.strokeStyle = c;
		ctx.lineWidth = w(0.5);
		path(ctx, f.pts, true);
		ctx.fill();
		ctx.stroke();
	}
	const b = scene.ball;
	if (b) {
		const g = ctx.createRadialGradient(b.hx, b.hy, b.r * 0.05, b.x, b.y, b.r);
		g.addColorStop(0, faceColor(look.base, look.paper, b.light[0], look.dark));
		g.addColorStop(
			0.55,
			faceColor(look.base, look.paper, b.light[1], look.dark),
		);
		g.addColorStop(1, faceColor(look.base, look.paper, b.light[2], look.dark));
		ctx.fillStyle = g;
		ctx.beginPath();
		ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
		ctx.fill();
	}
	if (covered) hiddenLines();
	// The hidden edges, dashed as in a textbook.
	ctx.strokeStyle = edge;
	ctx.lineWidth = w(1.4);
	ctx.setLineDash([6 * k, 5 * k]);
	ctx.globalAlpha = 0.8;
	for (const e of scene.edges) {
		if (!e.hid) continue;
		path(ctx, e.pts);
		ctx.stroke();
	}
	ctx.setLineDash([]);
	ctx.globalAlpha = 1;
	for (const l of scene.lines) {
		if (l.hid) continue;
		lineStyle(l.kind);
		path(ctx, l.pts);
		ctx.stroke();
	}
	ctx.strokeStyle = edge;
	ctx.lineWidth = w(2.1);
	for (const e of scene.edges) {
		if (e.hid) continue;
		path(ctx, e.pts);
		ctx.stroke();
	}
	drawAxes(ctx, scene, look, w);
	drawLabels(ctx, scene, look);
	ctx.restore();
}

/** Text on a halo of paper colour, so the lines under it do not cut through it. */
function halo(
	ctx: CanvasRenderingContext2D,
	look: SpaceLook,
	text: string,
	x: number,
	y: number,
	size: number,
	weight: string,
	color: string,
	alpha: number,
): void {
	if (size * look.dev < 5) return; // too small to read from this far away
	ctx.globalAlpha = alpha;
	ctx.font = `${weight} ${size}px ${look.font}`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.lineWidth = size * 0.28;
	ctx.strokeStyle = look.paper;
	ctx.strokeText(text, x, y);
	ctx.fillStyle = color;
	ctx.fillText(text, x, y);
	ctx.globalAlpha = 1;
}

function drawAxes(
	ctx: CanvasRenderingContext2D,
	scene: Scene,
	look: SpaceLook,
	w: (px: number) => number,
): void {
	const { k } = scene;
	for (const a of scene.axes) {
		if (a.endOn) {
			// Seen end-on: a circle with a dot (towards the viewer) or a cross (away).
			const { x, y } = a.endOn;
			ctx.strokeStyle = look.ink;
			ctx.fillStyle = look.paper;
			ctx.lineWidth = w(1.4);
			ctx.beginPath();
			ctx.arc(x, y, 6 * k, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = look.ink;
			ctx.beginPath();
			if (a.endOn.toward) {
				ctx.arc(x, y, 1.8 * k, 0, Math.PI * 2);
				ctx.fill();
			} else {
				const c = 3.5 * k;
				ctx.moveTo(x - c, y - c);
				ctx.lineTo(x + c, y + c);
				ctx.moveTo(x + c, y - c);
				ctx.lineTo(x - c, y + c);
				ctx.stroke();
			}
		} else if (a.tip) {
			const { x, y, dx, dy } = a.tip;
			const hl = 10 * k;
			const hw = 4.5 * k;
			ctx.globalAlpha = a.hid ? 0.3 : 1;
			ctx.fillStyle = look.ink;
			ctx.beginPath();
			ctx.moveTo(x + dx * 2 * k, y + dy * 2 * k);
			ctx.lineTo(x - dx * hl - dy * hw, y - dy * hl + dx * hw);
			ctx.lineTo(x - dx * hl + dy * hw, y - dy * hl - dx * hw);
			ctx.closePath();
			ctx.fill();
			ctx.globalAlpha = 1;
		}
		halo(
			ctx,
			look,
			a.name,
			a.label.x,
			a.label.y,
			16 * k,
			"italic 600",
			look.ink,
			a.hid ? 0.4 : 1,
		);
		ctx.strokeStyle = look.ink;
		for (const t of a.ticks) {
			ctx.globalAlpha = t.hid ? 0.25 : 1;
			ctx.lineWidth = w(1.2);
			ctx.beginPath();
			ctx.moveTo(t.x - t.px * 3.5 * k, t.y - t.py * 3.5 * k);
			ctx.lineTo(t.x + t.px * 3.5 * k, t.y + t.py * 3.5 * k);
			ctx.strokeStyle = look.ink;
			ctx.stroke();
			halo(
				ctx,
				look,
				t.text,
				t.x + t.px * 12 * k,
				t.y + t.py * 12 * k,
				11 * k,
				"500",
				look.text,
				t.hid ? 0.3 : 1,
			);
		}
		ctx.globalAlpha = 1;
	}
}

function drawLabels(
	ctx: CanvasRenderingContext2D,
	scene: Scene,
	look: SpaceLook,
): void {
	const { k } = scene;
	for (const l of scene.labels) {
		const alpha = l.seen ? 1 : 0.42;
		if (l.dot) {
			ctx.globalAlpha = alpha;
			ctx.fillStyle = look.ink;
			ctx.beginPath();
			ctx.arc(l.dot.x, l.dot.y, 2.6 * k, 0, Math.PI * 2);
			ctx.fill();
		}
		halo(ctx, look, l.text, l.x, l.y, 14 * k, "600", look.ink, alpha);
	}
	ctx.globalAlpha = 1;
}

/**
 * The constructions on a solid (R-133, ADR 0038), over the scene: the fills of polygons and
 * sections, the hidden parts dashed, the seen parts, the points and the names. `k` is the scene's.
 */
export function drawCons(
	ctx: CanvasRenderingContext2D,
	D: Drawing,
	look: { paper: string; font: string; dev: number },
	k: number,
): void {
	const path2 = (pts: Pts) => {
		ctx.beginPath();
		ctx.moveTo(pts[0], pts[1]);
		for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
	};
	ctx.save();
	ctx.lineCap = "round";
	ctx.lineJoin = "round";
	for (const f of D.fills) {
		path2(f.pts);
		ctx.closePath();
		ctx.fillStyle = f.color;
		ctx.globalAlpha = 0.17;
		ctx.fill();
	}
	ctx.globalAlpha = 0.85;
	ctx.setLineDash([5 * k, 4 * k]);
	for (const l of D.lines) {
		if (!l.hid) continue;
		ctx.strokeStyle = l.color;
		ctx.lineWidth = (l.thin ? 1.3 : 1.7) * k;
		path2(l.pts);
		ctx.stroke();
	}
	ctx.setLineDash([]);
	ctx.globalAlpha = 1;
	for (const l of D.lines) {
		if (l.hid) continue;
		ctx.strokeStyle = l.color;
		ctx.lineWidth = (l.thin ? 1.5 : 2.6) * k;
		path2(l.pts);
		ctx.stroke();
	}
	for (const d of D.dots) {
		ctx.beginPath();
		ctx.arc(d.x, d.y, 3.6 * k, 0, Math.PI * 2);
		if (d.seen) {
			ctx.fillStyle = d.color;
			ctx.fill();
			ctx.strokeStyle = look.paper;
			ctx.lineWidth = 1.2 * k;
			ctx.stroke();
		} else {
			ctx.fillStyle = look.paper;
			ctx.fill();
			ctx.strokeStyle = d.color;
			ctx.lineWidth = 1.5 * k;
			ctx.globalAlpha = 0.8;
			ctx.stroke();
			ctx.globalAlpha = 1;
		}
	}
	const size = 14 * k;
	if (size * look.dev >= 5)
		for (const t of D.texts) {
			ctx.font = `${t.italic ? "italic " : ""}600 ${size}px ${look.font}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.globalAlpha = t.seen ? 1 : 0.55;
			ctx.lineWidth = size * 0.3;
			ctx.strokeStyle = look.paper;
			ctx.strokeText(t.text, t.x, t.y);
			ctx.fillStyle = t.color;
			ctx.fillText(t.text, t.x, t.y);
		}
	ctx.restore();
}
