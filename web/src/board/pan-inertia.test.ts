import { describe, expect, test } from "vitest";
import { PanInertia } from "./pan-inertia";

/** A hand moving at (vx, vy) px/ms, one sample every 8 ms, from t=0 to t=`until`. */
const drag = (p: PanInertia, vx: number, vy: number, until = 80) => {
	for (let t = 0; t <= until; t += 8) p.track(vx * t, vy * t, t);
};

/** Steps a running glide at 60 frames per second until it stops; the whole way it went. */
const glide = (p: PanInertia) => {
	let x = 0;
	let y = 0;
	let frames = 0;
	for (let d = p.step(16); d; d = p.step(16)) {
		x += d[0];
		y += d[1];
		frames++;
	}
	return { x, y, frames };
};

describe("PanInertia: the view glides on after a pan and slows down (R-143)", () => {
	test("released in motion, it glides on the same way, then stops", () => {
		const p = new PanInertia();
		drag(p, 1, 0.5);
		expect(p.release(80)).toBe(true);
		const { x, y, frames } = glide(p);
		expect(x).toBeGreaterThan(50);
		expect(y).toBeCloseTo(x / 2, 0);
		// About half a second, not a long slide.
		expect(frames * 16).toBeGreaterThan(300);
		expect(frames * 16).toBeLessThan(1200);
	});

	test("each frame moves less than the one before", () => {
		const p = new PanInertia();
		drag(p, 2, 0);
		p.release(80);
		let last = Number.POSITIVE_INFINITY;
		for (let d = p.step(16); d; d = p.step(16)) {
			expect(d[0]).toBeLessThan(last);
			last = d[0];
		}
	});

	test("the hand stopped before letting go: no glide", () => {
		const p = new PanInertia();
		drag(p, 1, 0);
		expect(p.release(80 + 120)).toBe(false);
		expect(p.step(16)).toBeNull();
	});

	test("a slow, careful move does not glide", () => {
		const p = new PanInertia();
		drag(p, 0.05, 0);
		expect(p.release(80)).toBe(false);
	});

	test("only the last moments count: a fast start that slowed down glides slowly", () => {
		const fast = new PanInertia();
		drag(fast, 1, 0);
		fast.release(80);
		const slowed = new PanInertia();
		for (let t = 0; t <= 400; t += 8)
			slowed.track(t < 200 ? 3 * t : 600 + (t - 200), 0, t);
		slowed.release(400);
		expect(glide(slowed).x).toBeCloseTo(glide(fast).x, 0);
	});

	test("a flick far faster than any hand is capped", () => {
		const p = new PanInertia();
		drag(p, 100, 0);
		p.release(80);
		expect(p.step(16)?.[0]).toBeLessThan(200);
	});

	test("stop ends a glide at once, reset forgets the hand", () => {
		const p = new PanInertia();
		drag(p, 1, 0);
		p.release(80);
		expect(p.moving).toBe(true);
		p.stop();
		expect(p.moving).toBe(false);
		expect(p.step(16)).toBeNull();
		drag(p, 1, 0);
		p.reset();
		expect(p.release(80)).toBe(false);
	});

	test("a long frame (a tab in the background) does not jump past where the glide ends", () => {
		const p = new PanInertia();
		drag(p, 1, 0);
		p.release(80);
		const whole = glide(Object.assign(new PanInertia(), p));
		const q = new PanInertia();
		drag(q, 1, 0);
		q.release(80);
		expect(q.step(10_000)?.[0]).toBeLessThanOrEqual(whole.x + 1);
	});
});
