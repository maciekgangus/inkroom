import type { Board, Stroke } from "./board";
import { clamp } from "./clamp";
import {
	camOf,
	DEG_PER_PX,
	lerpCam,
	orbit,
	type SpaceCam,
	VIEWS,
	wrap180,
	ZOOM_MAX,
	ZOOM_MIN,
} from "./space";
import { centerOf, geomBox } from "./transform";
import type { Viewport } from "./viewport";

/** What the turning mode needs to know of a pointer (any kind: mouse, pen or finger). */
export interface OrbitInput {
	pointerId: number;
	pointerType: string;
	clientX: number;
	clientY: number;
	button?: number;
	shiftKey?: boolean;
}

export interface OrbitHost {
	/** Shows the sheet at a view on the live layer, without painting the board (R-132). */
	show(id: string, cam: SpaceCam): void;
	/** The mode began, ended or its view changed: the strip under the sheet is shown again. */
	changed(): void;
	now?: () => number;
	/** Asks for an animation frame (requestAnimationFrame). */
	frame?: (fn: () => void) => void;
	/** Motion is kept to a minimum: no spin after a release, the views are reached at once. */
	reducedMotion?: boolean;
}

/** How often the view is sent while it turns: about 12 times a second (ADR 0036). */
const SEND_MS = 80;
/** How long the glide to a ready view takes. */
const TWEEN_MS = 420;
/** A release this soon after the last move, this fast (px/ms), keeps the view turning. */
const FLICK_MS = 60;
const FLICK_SPEED = 0.3;
/** How fast the spin after a release slows down: its time constant, in ms. */
const SPIN_DECAY_MS = 320;
/** A press that moves less than this (px) and lasts less than this (ms) is a tap. */
const TAP_SLOP = 8;
const TAP_MS = 300;
/** Two taps this close in time (ms) and place (px) are a double tap. */
const DOUBLE_MS = 340;
const DOUBLE_SLOP = 28;
/** How many grid units fit across the sheet at zoom 1 (as in `makeView`). */
const UNITS_ACROSS = 15;
/** How far an arrow key turns the view, in degrees. */
const KEY_STEP = 15;

type Gesture =
	| {
			type: "orbit";
			id: number;
			samples: { t: number; x: number; y: number }[];
	  }
	| { type: "pan"; id: number }
	| { type: "pinch"; d0: number; zoom0: number; xs: number; ys: number };

const ease = (k: number) =>
	k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;

/**
 * The mode in which a 3D sheet is turned (R-132, ADR 0036): local to the select tool, like editing
 * a text. A drag turns the view like a turntable, two fingers or the wheel zoom the scene, the
 * right button or Shift moves it. What is seen is drawn at once on the live layer; the board gets
 * the view at most every 80 ms and once more at the end, with no undo step.
 */
export class SpaceOrbit {
	/** The sheet being turned, or null outside the mode. */
	id: string | null = null;
	/** The view as this person sees it now. */
	cam: SpaceCam = camOf(undefined);
	private pointers = new Map<number, { x: number; y: number }>();
	private gesture: Gesture | null = null;
	private tween: { from: SpaceCam; to: SpaceCam; t0: number } | null = null;
	private spin: { vy: number; vp: number } | null = null;
	private looping = false;
	private lastFrame = 0;
	private lastSent = Number.NEGATIVE_INFINITY;
	private unsent = false;
	private sendTimer: ReturnType<typeof setTimeout> | null = null;
	private presses = new Map<number, { x: number; y: number; t: number }>();
	private lastTap: { x: number; y: number; t: number } | null = null;

	constructor(
		private board: Board,
		private viewport: Viewport,
		private host: OrbitHost,
	) {}

	get active(): boolean {
		return this.id !== null;
	}

	/** True while a pointer is pressed on the sheet (a finger turning it). */
	get pressed(): boolean {
		return this.pointers.size > 0;
	}

	/** True while the view moves by this person's hand, a spin or a glide to a ready view. */
	get busy(): boolean {
		return !!(this.gesture || this.spin || this.tween);
	}

	private now(): number {
		return this.host.now?.() ?? performance.now();
	}

	/** Begins turning a sheet; false if it is not a 3D sheet on the board. */
	enter(id: string): boolean {
		const el = this.board.get(id);
		if (el?.kind !== "space") return false;
		if (this.id && this.id !== id) this.exit();
		this.id = id;
		this.cam = camOf(el.cam);
		this.pointers.clear();
		this.gesture = null;
		this.host.changed();
		return true;
	}

	/** Ends the mode; the view reached so far is sent. */
	exit(): void {
		if (!this.id) return;
		this.tween = null;
		this.spin = null;
		this.flush();
		this.id = null;
		this.pointers.clear();
		this.gesture = null;
		this.host.changed();
	}

	/** The sheet being turned, or null (and the mode ends) when it is gone. */
	private sheet(): Stroke | null {
		const el = this.id ? this.board.get(this.id) : undefined;
		if (el?.kind === "space") return el;
		if (this.id) {
			this.unsent = false;
			this.exit();
		}
		return null;
	}

	/**
	 * A screen point in the sheet's own frame: board units from its middle, the sheet's turn undone;
	 * with the sheet's size and whether the point is on it.
	 */
	private local(el: Stroke, clientX: number, clientY: number) {
		const [wx, wy] = this.viewport.toWorld(clientX, clientY);
		const [cx, cy] = centerOf(el);
		const r = -(el.rot ?? 0);
		const dx = wx - cx;
		const dy = wy - cy;
		const x = dx * Math.cos(r) - dy * Math.sin(r);
		const y = dx * Math.sin(r) + dy * Math.cos(r);
		const b = geomBox(el);
		const w = b.maxX - b.minX;
		const h = b.maxY - b.minY;
		return { x, y, w, h, inside: Math.abs(x) <= w / 2 && Math.abs(y) <= h / 2 };
	}

	/** A move on the screen as a move on the (maybe turned) sheet, in screen px. */
	private onSheet(el: Stroke, dx: number, dy: number): [number, number] {
		const r = el.rot ?? 0;
		return [
			dx * Math.cos(r) + dy * Math.sin(r),
			-dx * Math.sin(r) + dy * Math.cos(r),
		];
	}

	/** Board units per grid unit at a zoom. */
	private scaleAt(el: Stroke, zoom: number): number {
		const b = geomBox(el);
		return (Math.min(b.maxX - b.minX, b.maxY - b.minY) / UNITS_ACROSS) * zoom;
	}

	/** A pointer pressed; true when the mode took it (the board must then not act on it). */
	down(e: OrbitInput): boolean {
		const el = this.sheet();
		if (!el) return false;
		const p = this.local(el, e.clientX, e.clientY);
		if (!p.inside && this.pointers.size === 0) {
			// A press beside the sheet ends the mode, and does nothing else.
			this.exit();
			return true;
		}
		this.tween = null;
		this.spin = null;
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.pointers.size === 1) {
			const pan = e.button === 1 || e.button === 2 || !!e.shiftKey;
			this.gesture = pan
				? { type: "pan", id: e.pointerId }
				: {
						type: "orbit",
						id: e.pointerId,
						samples: [{ t: this.now(), x: e.clientX, y: e.clientY }],
					};
		} else if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			const m = this.local(el, (a.x + b.x) / 2, (a.y + b.y) / 2);
			const s = this.scaleAt(el, this.cam.zoom);
			this.gesture = {
				type: "pinch",
				d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
				zoom0: this.cam.zoom,
				xs: m.x / s - this.cam.pan[0],
				ys: -m.y / s - this.cam.pan[1],
			};
		}
		return true;
	}

	/** A pointer moved; true when the mode took it. Moves of a pointer not pressed are left alone. */
	move(e: OrbitInput): boolean {
		const pt = this.pointers.get(e.pointerId);
		if (!pt || !this.gesture) return false;
		const el = this.sheet();
		if (!el) return false;
		const dx = e.clientX - pt.x;
		const dy = e.clientY - pt.y;
		pt.x = e.clientX;
		pt.y = e.clientY;
		const g = this.gesture;
		if (g.type === "orbit" && g.id === e.pointerId) {
			const [sx, sy] = this.onSheet(el, dx, dy);
			this.cam = orbit(this.cam, sx, sy);
			const t = this.now();
			g.samples.push({ t, x: e.clientX, y: e.clientY });
			while (g.samples.length > 2 && t - g.samples[0].t > 90) g.samples.shift();
			this.moved();
		} else if (g.type === "pan" && g.id === e.pointerId) {
			const [sx, sy] = this.onSheet(el, dx, dy);
			const s = this.scaleAt(el, this.cam.zoom) * this.viewport.scale;
			this.cam = {
				...this.cam,
				pan: [this.cam.pan[0] + sx / s, this.cam.pan[1] - sy / s],
			};
			this.moved();
		} else if (g.type === "pinch" && this.pointers.size >= 2) {
			const [a, b] = [...this.pointers.values()];
			const m = this.local(el, (a.x + b.x) / 2, (a.y + b.y) / 2);
			const zoom = clamp(
				(g.zoom0 * Math.hypot(a.x - b.x, a.y - b.y)) / g.d0,
				ZOOM_MIN,
				ZOOM_MAX,
			);
			const s = this.scaleAt(el, zoom);
			this.cam = { ...this.cam, zoom, pan: [m.x / s - g.xs, -m.y / s - g.ys] };
			this.moved();
		}
		return true;
	}

	/** A pointer released; true when the mode took it. */
	up(e: OrbitInput): boolean {
		if (!this.pointers.has(e.pointerId)) return false;
		this.pointers.delete(e.pointerId);
		const el = this.sheet();
		if (!el) return true;
		const g = this.gesture;
		if (g?.type === "orbit" && g.id === e.pointerId) {
			this.gesture = null;
			const a = g.samples[0];
			const b = g.samples[g.samples.length - 1];
			const dt = b.t - a.t;
			const t = this.now();
			if (!this.host.reducedMotion && dt > 0 && t - b.t < FLICK_MS) {
				const [vx, vy] = this.onSheet(el, (b.x - a.x) / dt, (b.y - a.y) / dt);
				if (Math.hypot(vx, vy) > FLICK_SPEED) {
					this.spin = { vy: -vx * DEG_PER_PX, vp: vy * DEG_PER_PX };
					this.loop();
					return true;
				}
			}
			this.flush();
		} else if (g?.type === "pinch" && this.pointers.size === 1) {
			// One finger left: it turns the view from where it is.
			const [[id, p]] = [...this.pointers.entries()];
			this.gesture = {
				type: "orbit",
				id,
				samples: [{ t: this.now(), x: p.x, y: p.y }],
			};
		} else if (this.pointers.size === 0) {
			this.gesture = null;
			this.flush();
		}
		return true;
	}

	/** A pointer lost (the system took it): like a release, without a spin. */
	cancel(e: OrbitInput): boolean {
		if (!this.pointers.has(e.pointerId)) return false;
		this.pointers.delete(e.pointerId);
		if (this.pointers.size === 0) {
			this.gesture = null;
			this.flush();
		}
		return true;
	}

	/** The wheel over the sheet zooms its scene under the cursor; false off the sheet. */
	wheel(
		clientX: number,
		clientY: number,
		deltaY: number,
		ctrl: boolean,
	): boolean {
		const el = this.sheet();
		if (!el) return false;
		const p = this.local(el, clientX, clientY);
		if (!p.inside) return false;
		this.tween = null;
		this.zoomAt(
			el,
			this.cam.zoom * Math.exp(-deltaY * (ctrl ? 0.01 : 0.0015)),
			p,
		);
		return true;
	}

	private zoomAt(el: Stroke, zoom: number, p: { x: number; y: number }): void {
		const s0 = this.scaleAt(el, this.cam.zoom);
		const X = p.x / s0 - this.cam.pan[0];
		const Y = -p.y / s0 - this.cam.pan[1];
		const z = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
		const s1 = this.scaleAt(el, z);
		this.cam = { ...this.cam, zoom: z, pan: [p.x / s1 - X, -p.y / s1 - Y] };
		this.moved();
	}

	/**
	 * The keys of the mode: Esc ends it, the arrows turn the view, 1 2 3 and 0 pick the front, side,
	 * top and three-quarter views, P switches the perspective, + and − zoom. True when taken.
	 */
	key(k: string): boolean {
		const el = this.sheet();
		if (!el) return false;
		const c = this.cam;
		const keep = { pan: c.pan, zoom: c.zoom };
		if (k === "Escape") this.exit();
		else if (k === "ArrowLeft") this.goTo({ ...keep, yaw: c.yaw + KEY_STEP });
		else if (k === "ArrowRight") this.goTo({ ...keep, yaw: c.yaw - KEY_STEP });
		else if (k === "ArrowUp")
			this.goTo({ ...keep, pitch: clamp(c.pitch + KEY_STEP, -90, 90) });
		else if (k === "ArrowDown")
			this.goTo({ ...keep, pitch: clamp(c.pitch - KEY_STEP, -90, 90) });
		else if (k === "1") this.goTo(VIEWS.front);
		else if (k === "2") this.goTo(VIEWS.side);
		else if (k === "3") this.goTo(VIEWS.top);
		else if (k === "0") this.goTo({ ...VIEWS.iso, zoom: 1 });
		else if (k === "p" || k === "P") this.setPersp(!c.persp);
		else if (k === "+" || k === "=")
			this.zoomAt(el, c.zoom * 1.15, { x: 0, y: 0 });
		else if (k === "-") this.zoomAt(el, c.zoom / 1.15, { x: 0, y: 0 });
		else return false;
		return true;
	}

	/** Glides to a view (a ready one resets the move of the scene). */
	goTo(to: Partial<SpaceCam>): void {
		if (!this.sheet()) return;
		this.spin = null;
		const target = camOf({ ...this.cam, pan: [0, 0], ...to });
		if (this.host.reducedMotion) {
			this.cam = target;
			this.moved();
			this.flush();
			return;
		}
		this.tween = { from: this.cam, to: target, t0: this.now() };
		this.loop();
	}

	/** Switches the perspective on or off; sent at once. */
	setPersp(on: boolean): void {
		if (!this.sheet()) return;
		const { persp: _, ...rest } = this.cam;
		this.cam = on ? { ...rest, persp: true } : rest;
		this.moved();
		this.flush();
	}

	/**
	 * Switches the perspective of a sheet from its menu: through the mode when it is the sheet being
	 * turned, otherwise straight on the board (no undo step) and shown at once.
	 */
	setPerspOf(id: string, on: boolean): void {
		if (id === this.id) {
			this.setPersp(on);
			return;
		}
		const el = this.board.get(id);
		if (el?.kind !== "space") return;
		const { persp: _, ...rest } = camOf(el.cam);
		const cam = on ? { ...rest, persp: true } : rest;
		this.board.setView(id, cam);
		this.host.show(id, cam);
	}

	/**
	 * Another person's view of the sheet arrived. While this person's hand, a spin or a glide moves
	 * the view, theirs waits (true: leave it); otherwise it is taken as the view to go on from.
	 */
	remote(id: string, cam: SpaceCam): boolean {
		if (id !== this.id) return false;
		if (this.busy) return true;
		this.cam = cam;
		return false;
	}

	/** Remembers where and when a pointer went down, to tell a tap (outside the mode). */
	noteDown(e: OrbitInput): void {
		this.presses.set(e.pointerId, {
			x: e.clientX,
			y: e.clientY,
			t: this.now(),
		});
	}

	/**
	 * At a pointer's release outside the mode: the sheet under it when this was the second tap of a
	 * double tap (the caller then begins the mode), otherwise null.
	 */
	noteUp(e: OrbitInput, sheetAt: () => string | null): string | null {
		const d = this.presses.get(e.pointerId);
		this.presses.delete(e.pointerId);
		if (!d) return null;
		const t = this.now();
		if (
			Math.hypot(e.clientX - d.x, e.clientY - d.y) >= TAP_SLOP ||
			t - d.t >= TAP_MS
		) {
			this.lastTap = null;
			return null;
		}
		const prev = this.lastTap;
		if (
			prev &&
			t - prev.t < DOUBLE_MS &&
			Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < DOUBLE_SLOP
		) {
			this.lastTap = null;
			return sheetAt();
		}
		this.lastTap = { x: e.clientX, y: e.clientY, t };
		return null;
	}

	/** The view changed here: shown at once, sent when its turn comes. */
	private moved(): void {
		if (!this.id) return;
		this.host.show(this.id, this.cam);
		this.unsent = true;
		const wait = this.lastSent + SEND_MS - this.now();
		if (wait <= 0) this.flush();
		else if (!this.sendTimer)
			this.sendTimer = setTimeout(() => {
				this.sendTimer = null;
				this.flush();
			}, wait);
	}

	/** Sends the view reached, if not sent yet. */
	private flush(): void {
		if (this.sendTimer) clearTimeout(this.sendTimer);
		this.sendTimer = null;
		if (!this.unsent || !this.id) return;
		this.unsent = false;
		this.lastSent = this.now();
		this.board.setView(this.id, this.cam);
	}

	private loop(): void {
		if (this.looping) return;
		this.looping = true;
		this.lastFrame = this.now();
		this.nextFrame();
	}

	private nextFrame(): void {
		const frame =
			this.host.frame ??
			((fn: () => void) => {
				requestAnimationFrame(fn);
			});
		frame(() => this.tick());
	}

	/** One frame of a glide or a spin. */
	private tick(): void {
		if (!this.id || !this.sheet()) {
			this.looping = false;
			return;
		}
		const t = this.now();
		const dt = Math.min(64, t - this.lastFrame);
		this.lastFrame = t;
		const tw = this.tween;
		if (tw) {
			const k = Math.min(1, (t - tw.t0) / TWEEN_MS);
			this.cam = k >= 1 ? tw.to : lerpCam(tw.from, tw.to, ease(k));
			if (k >= 1) this.tween = null;
			this.moved();
			if (!this.tween) this.flush();
		}
		const sp = this.spin;
		if (sp) {
			const pitch = clamp(this.cam.pitch + sp.vp * dt, -90, 90);
			if (Math.abs(pitch) === 90) sp.vp = 0;
			this.cam = {
				...this.cam,
				yaw: wrap180(this.cam.yaw + sp.vy * dt),
				pitch,
			};
			const decay = Math.exp(-dt / SPIN_DECAY_MS);
			sp.vy *= decay;
			sp.vp *= decay;
			this.moved();
			if (Math.hypot(sp.vy, sp.vp) < 0.002) {
				this.spin = null;
				this.flush();
			}
		}
		if (this.tween || this.spin) this.nextFrame();
		else this.looping = false;
	}
}
