import { describe, expect, test, vi } from "vitest";
import { followVoices, unlockVoices } from "./voices";

const audio = () => {
	const el = {
		paused: true,
		ended: false,
		seeking: false,
		currentTime: 0,
		duration: Number.POSITIVE_INFINITY,
		playbackRate: 1,
		play: vi.fn(async () => {
			el.paused = false;
		}),
		pause: vi.fn(() => {
			el.paused = true;
		}),
	};
	return el;
};
const voice = (offsetMs: number) => ({ offsetMs, el: audio() });

describe("the voices of participants in the player (R-116)", () => {
	test("a voice waits for its moment, then plays in step with the lesson", () => {
		const v = voice(10_000);
		followVoices([v], 4000, true, 1.5);
		expect(v.el.play).not.toHaveBeenCalled();
		followVoices([v], 12_000, true, 1.5);
		expect(v.el.play).toHaveBeenCalled();
		expect(v.el.currentTime).toBe(2);
		expect(v.el.playbackRate).toBe(1.5);
	});

	test("a small drift is left alone, a big one (a seek) is corrected", () => {
		const v = voice(0);
		followVoices([v], 5000, true, 1);
		v.el.currentTime = 5.1;
		followVoices([v], 5000, true, 1);
		expect(v.el.currentTime).toBe(5.1);
		followVoices([v], 30_000, true, 1);
		expect(v.el.currentTime).toBe(30);
	});

	test("pausing the lesson pauses the voice, at the same place", () => {
		const v = voice(1000);
		followVoices([v], 3000, true, 1);
		followVoices([v], 8000, false, 1);
		expect(v.el.paused).toBe(true);
		expect(v.el.currentTime).toBe(7);
	});

	test("a voice that is over is not started again", () => {
		const v = voice(0);
		v.el.ended = true;
		v.el.currentTime = 20;
		followVoices([v], 25_000, true, 1);
		expect(v.el.play).not.toHaveBeenCalled();
		const known = voice(0);
		known.el.duration = 20;
		followVoices([known], 25_000, true, 1);
		expect(known.el.play).not.toHaveBeenCalled();
	});

	test("the press of play touches every voice, so a tablet lets it start later", () => {
		const later = voice(60_000);
		unlockVoices([later], 0);
		expect(later.el.play).toHaveBeenCalled();
		expect(later.el.paused).toBe(true);
	});
});
