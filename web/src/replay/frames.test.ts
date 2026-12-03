import { describe, expect, test } from "vitest";
import { avcCodec, frameCount, frameTimeMs, keyframeEvery } from "./frames";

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
