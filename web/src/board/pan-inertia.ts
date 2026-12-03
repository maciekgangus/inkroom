/** Only how the hand moved in the last moments before letting go sets the glide. */
const WINDOW_MS = 80;
/** The hand held still this long before letting go: the view stops there, no glide. */
const STILL_MS = 60;
/** How fast the glide slows down: its speed falls to about a third every TAU_MS. */
const TAU_MS = 160;
/** Slower than this (px/ms) at the release is a careful move: no glide. */
const MIN_SPEED = 0.15;
/** The glide ends when it gets this slow (px/ms). */
const STOP_SPEED = 0.01;
/** Faster flicks are capped (px/ms), so the view never flies off across the board. */
const MAX_SPEED = 6;
/** One step never covers more time than this, so a frame late by seconds does not jump. */
const MAX_STEP_MS = 100;

/**
 * The view glides on after a pan is let go and slows down gently, like IDROO (R-143). It is fed
 * where the hand was (screen px, with a time in ms) while panning; `release` turns the last
 * moments into a speed, and `step` gives how far each frame moves the view after that.
 */
export class PanInertia {
	private samples: { x: number; y: number; t: number }[] = [];
	private vx = 0;
	private vy = 0;

	/** True while a glide is running. */
	get moving(): boolean {
		return this.vx !== 0 || this.vy !== 0;
	}

	/** Notes where the hand is now. */
	track(x: number, y: number, t: number): void {
		this.samples.push({ x, y, t });
		while (this.samples.length > 2 && t - this.samples[0].t > WINDOW_MS)
			this.samples.shift();
	}

	/** The hand let go at time `t`: true when the view glides on. */
	release(t: number): boolean {
		const s = this.samples;
		this.samples = [];
		this.vx = 0;
		this.vy = 0;
		if (s.length < 2) return false;
		const a = s[0];
		const b = s[s.length - 1];
		if (t - b.t > STILL_MS || b.t <= a.t) return false;
		let vx = (b.x - a.x) / (b.t - a.t);
		let vy = (b.y - a.y) / (b.t - a.t);
		const speed = Math.hypot(vx, vy);
		if (speed < MIN_SPEED) return false;
		if (speed > MAX_SPEED) {
			vx *= MAX_SPEED / speed;
			vy *= MAX_SPEED / speed;
		}
		this.vx = vx;
		this.vy = vy;
		return true;
	}

	/** How far (screen px) the view moves in the next `dt` ms; null once the glide has ended. */
	step(dt: number): [number, number] | null {
		if (!this.moving) return null;
		const decay = Math.exp(-Math.min(dt, MAX_STEP_MS) / TAU_MS);
		// The exact way an exponentially slowing speed goes in dt, so frame rate does not matter.
		const d: [number, number] = [
			this.vx * TAU_MS * (1 - decay),
			this.vy * TAU_MS * (1 - decay),
		];
		this.vx *= decay;
		this.vy *= decay;
		if (Math.hypot(this.vx, this.vy) < STOP_SPEED) this.stop();
		return d;
	}

	/** Ends a glide at once. */
	stop(): void {
		this.vx = 0;
		this.vy = 0;
	}

	/** Forgets the hand: a new pan begins. */
	reset(): void {
		this.samples = [];
		this.stop();
	}
}
