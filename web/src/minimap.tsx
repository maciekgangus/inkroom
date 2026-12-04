import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Stroke } from "./board/board";
import { paintElements } from "./board/canvas-renderer";
import { paintCards } from "./board/card";
import {
	centreOn,
	contentBounds,
	fromMap,
	type MapFit,
	mapFit,
	toMap,
} from "./board/minimap";
import { cardsOf, tasksOf } from "./board/tasks";
import type { Viewport } from "./board/viewport";
import { currentTheme } from "./theme";

/** The size of the map in px. */
const MAP_W = 260;
const MAP_H = 170;

/** Everything counts as in view: the map shows the whole board. */
const ALL = { minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 };

/**
 * While the map's fit keeps changing (a zoom, or a pan of a view larger than the board), the
 * last picture is moved and stretched to it, which costs nothing; the elements are painted sharp
 * once the fit has stood still this long. Painting them at every change, or even every 500 ms of
 * a pan, made a big board seen from far away stutter (R-043).
 */
const MAP_REFRESH_MS = 500;
/** More elements than this are drawn as a thinned-out sample, so a huge board stays cheap. */
const MAX_DRAWN = 4000;

interface Props {
	strokes: Stroke[];
	/** Changes whenever the elements or their colours do; the drawn map is kept until then. */
	version?: string | number;
	viewport: Viewport;
	/** Size of the screen the viewport is shown on. */
	screen: { w: number; h: number };
	/** How an element's stored colour is painted (dark mode swaps black and white). */
	ink: (color: string) => string;
	/** Called after a click or drag on the map has moved the viewport. */
	onNavigate: () => void;
}

/**
 * A map of the whole board (R-049): every element as a small coloured box, the part on screen as
 * a frame. A click or a drag puts the middle of the screen where the pointer is.
 */
export function Minimap({
	strokes,
	version,
	viewport,
	screen,
	ink,
	onNavigate,
}: Props) {
	const canvas = useRef<HTMLCanvasElement>(null);
	/** While dragging, the map is kept as it was at the press, or it would slide under the pointer. */
	const frozen = useRef<MapFit | null>(null);

	const view = viewport.worldRect(screen.w, screen.h);
	// The page is rendered again at every step of a pan and for every cursor: the bounds of all
	// the elements are counted only when the elements changed.
	const stamp = version ?? strokes.length;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list is changed in place, `stamp` says when
	const content = useMemo(() => contentBounds(strokes), [strokes, stamp]);
	const fit = frozen.current ?? mapFit(content, view, { w: MAP_W, h: MAP_H });
	/** The elements as last drawn, kept apart from the frame of the view that moves over them. */
	const layer = useRef<{
		key: string;
		el: HTMLCanvasElement;
		fit: MapFit;
		stamp: string | number;
		dpr: number;
	} | null>(null);
	const drawn = useRef("");
	/** When the map's fit last changed, and the fit it changed to. */
	const fitMoved = useRef({ key: "", at: 0 });
	const [, later] = useState(0);

	// Runs after every render, but paints only what changed: the elements when they or the scale
	// of the map did, the frame when the view did, nothing otherwise.
	useEffect(() => {
		const el = canvas.current;
		const ctx = el?.getContext("2d");
		if (!el || !ctx) return;
		const dpr = window.devicePixelRatio || 1;
		const layerKey = [
			stamp,
			dpr,
			fit.scale,
			fit.minX,
			fit.minY,
			fit.offX,
			fit.offY,
		].join("|");
		const key = `${layerKey}|${view.minX}|${view.minY}|${view.maxX}|${view.maxY}`;
		if (drawn.current === key) return;
		drawn.current = key;
		if (el.width !== MAP_W * dpr) {
			el.width = MAP_W * dpr;
			el.height = MAP_H * dpr;
		}
		const old = layer.current;
		if (fitMoved.current.key !== layerKey)
			fitMoved.current = { key: layerKey, at: Date.now() };
		// The fit changes at every frame of a zoom: the picture is stretched instead of painted
		// again, and a sharp one follows when the map has been still for a moment.
		const stretch =
			old &&
			old.key !== layerKey &&
			old.stamp === stamp &&
			old.dpr === dpr &&
			Date.now() - fitMoved.current.at < MAP_REFRESH_MS;
		if (stretch) {
			drawn.current = "";
			const wait = MAP_REFRESH_MS - (Date.now() - fitMoved.current.at) + 20;
			setTimeout(() => later((n) => n + 1), wait);
		} else if (old?.key !== layerKey) {
			const off = layer.current?.el ?? document.createElement("canvas");
			off.width = MAP_W * dpr; // also clears it
			off.height = MAP_H * dpr;
			const octx = off.getContext("2d");
			if (octx) {
				const step = Math.max(1, Math.ceil(strokes.length / MAX_DRAWN));
				// The board itself in miniature (R-061): the same drawing as the screen, drawn small;
				// photos stay boxes and text is tiny text.
				const sample =
					step === 1 ? strokes : strokes.filter((_, i) => i % step === 0);
				octx.setTransform(dpr, 0, 0, dpr, 0, 0);
				octx.translate(fit.offX, fit.offY);
				octx.scale(fit.scale, fit.scale);
				octx.translate(-fit.minX, -fit.minY);
				paintCards(
					octx,
					cardsOf(tasksOf(strokes)),
					ALL,
					fit.scale,
					currentTheme(),
				);
				paintElements(octx, sample, ALL, null, true, {
					ink,
					minWidth: 1.2 / fit.scale,
				});
			}
			layer.current = {
				key: layerKey,
				el: off,
				fit,
				stamp,
				dpr,
			};
		}
		const shown = layer.current;
		if (!shown) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, el.width, el.height);
		// The picture was made for `shown.fit`; put it where the current fit wants it.
		const s = fit.scale / shown.fit.scale;
		ctx.setTransform(
			dpr * s,
			0,
			0,
			dpr * s,
			dpr *
				((shown.fit.minX - fit.minX) * fit.scale +
					fit.offX -
					s * shown.fit.offX),
			dpr *
				((shown.fit.minY - fit.minY) * fit.scale +
					fit.offY -
					s * shown.fit.offY),
		);
		ctx.drawImage(shown.el, 0, 0, MAP_W, MAP_H);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		const [vx0, vy0] = toMap(fit, view.minX, view.minY);
		const [vx1, vy1] = toMap(fit, view.maxX, view.maxY);
		const accent =
			getComputedStyle(el).getPropertyValue("--accent").trim() || "#5b5bf0";
		ctx.fillStyle = accent;
		ctx.globalAlpha = 0.14;
		ctx.fillRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
		ctx.globalAlpha = 1;
		ctx.strokeStyle = accent;
		ctx.lineWidth = 2;
		ctx.strokeRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
	});

	const go = (e: PointerEvent) => {
		const el = canvas.current;
		const f = frozen.current;
		if (!el || !f) return;
		const r = el.getBoundingClientRect();
		// The map can be drawn narrower than MAP_W on a phone (CSS): back to map pixels.
		const kx = r.width ? MAP_W / r.width : 1;
		const ky = r.height ? MAP_H / r.height : 1;
		const at = fromMap(f, (e.clientX - r.left) * kx, (e.clientY - r.top) * ky);
		centreOn(viewport, at, screen.w, screen.h);
		onNavigate();
	};

	return (
		<div class="minimap">
			<canvas
				ref={canvas}
				aria-label="board map"
				style={{ width: `${MAP_W}px`, height: `${MAP_H}px` }}
				onPointerDown={(e) => {
					e.preventDefault();
					(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
					frozen.current = fit;
					go(e);
				}}
				onPointerMove={(e) => frozen.current && go(e)}
				onPointerUp={() => {
					frozen.current = null;
					onNavigate();
				}}
				onPointerCancel={() => {
					frozen.current = null;
				}}
			/>
		</div>
	);
}
