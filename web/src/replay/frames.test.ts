import { describe, expect, test } from "vitest";
import {
	avcCodec,
	frameCount,
	framePicker,
	frameTimeMs,
	ivfFrame,
	ivfHeader,
	keyframeEvery,
} from "./frames";

describe("the frames of a rendered video (R-115)", () => {
	test("one frame every 1/fps of the recording, from time 0", () => {
		expect(frameTimeMs(0, 30)).toBe(0);
		expect(frameTimeMs(30, 30)).toBe(1000);
		expect(frameTimeMs(45, 30)).toBe(1500);
	});

	test("enough frames to cover the whole recording, never none", () => {
		expect(frameCount(1000, 30)).toBe(30);
		expect(frameCount(1001, 30)).toBe(31); // the last bit of a second still gets a frame
		expect(frameCount(0, 30)).toBe(1);
		expect(frameCount(3_600_000, 30)).toBe(108_000);
	});

	test("a keyframe every two seconds, so the video can be seeked", () => {
		expect(keyframeEvery(30)).toBe(60);
		expect(keyframeEvery(25)).toBe(50);
	});
});

describe("avcCodec (R-115, R-142)", () => {
	// Baseline profile; the level must take the frame size and the macroblocks a second, or the
	// encoder refuses the configuration.
	test.each([
		[1280, 720, 30, "avc1.42001f"], // 3.1
		[1920, 1080, 30, "avc1.420028"], // 4.0: 8160 macroblocks a frame, 244 800 a second
		[2560, 1440, 30, "avc1.420032"], // 5.0: 14 400 a frame is over 4.x's 8192
		[1920, 1080, 60, "avc1.42002a"], // 4.2: 489 600 a second is over 4.0's 245 760
		[3840, 2160, 30, "avc1.420033"], // 5.1
	])("%ix%i at %i fps is %s", (w, h, fps, codec) => {
		expect(avcCodec(w, h, fps)).toBe(codec);
	});
});

describe("which frames are encoded (R-165)", () => {
	// One frame a second here: a keyframe slot every 4 frames, 12 frames in all.
	const picked = (looks: string[], changed: number[] = []) => {
		const pick = framePicker(4, looks.length);
		return looks.flatMap((look, i) =>
			pick(i, changed.includes(i), look) ? [i] : [],
		);
	};
	const still = Array<string>(12).fill("a");

	test("a still picture: only the keyframe slots and the last two frames", () => {
		expect(picked(still)).toEqual([0, 4, 8, 10, 11]);
	});

	test("a frame whose board changed is encoded", () => {
		expect(picked(still, [2, 6])).toEqual([0, 2, 4, 6, 8, 10, 11]);
	});

	test("a frame that looks different (view, cursor, laser) is encoded, once", () => {
		const looks = [..."aaaaabbbbbbb"];
		expect(picked(looks)).toEqual([0, 4, 5, 8, 10, 11]);
	});

	test("a very short recording keeps all its frames", () => {
		expect(picked(["a"])).toEqual([0]);
		expect(picked(["a", "a"])).toEqual([0, 1]);
	});
});

describe("the stream that carries each frame's time to ffmpeg (IVF, R-165)", () => {
	const text = (b: Uint8Array, from: number, to: number) =>
		String.fromCharCode(...b.subarray(from, to));

	test("the header names H.264, the size and a time base of one frame", () => {
		const h = ivfHeader(1920, 1080, 30);
		const v = new DataView(h.buffer);
		expect(h.length).toBe(32);
		expect(text(h, 0, 4)).toBe("DKIF");
		expect(v.getUint16(4, true)).toBe(0);
		expect(v.getUint16(6, true)).toBe(32);
		expect(text(h, 8, 12)).toBe("H264");
		expect(v.getUint16(12, true)).toBe(1920);
		expect(v.getUint16(14, true)).toBe(1080);
		expect(v.getUint32(16, true)).toBe(30); // ticks a second
		expect(v.getUint32(20, true)).toBe(1);
	});

	test("every frame goes with its length and its number", () => {
		const f = ivfFrame(new Uint8Array([7, 8, 9]), 108_000);
		const v = new DataView(f.buffer);
		expect(f.length).toBe(15);
		expect(v.getUint32(0, true)).toBe(3);
		expect(v.getBigUint64(4, true)).toBe(108_000n);
		expect([...f.subarray(12)]).toEqual([7, 8, 9]);
	});
});
