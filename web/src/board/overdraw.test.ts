import { describe, expect, test } from "vitest";
import {
	bgPixelRatio,
	layerCap,
	layerMargin,
	layerMaxSide,
	MAX_BG_DPR_SMALL,
	MAX_LAYER_SIDE_SMALL,
} from "./overdraw";

const pixels = (
	w: number,
	h: number,
	dpr: number,
	m: { mx: number; my: number },
) => (w + 2 * m.mx) * dpr * ((h + 2 * m.my) * dpr);

/** What the layer margin was before R-074 grew (a quarter of the window, shrunk to 10M px). */
const OLD_SHARE = 0.25;

describe("layerMargin (R-074, R-077)", () => {
	test("a desktop window gets a margin of half a screen on each side", () => {
		const m = layerMargin(1920, 1080, 1, 16_000_000);
		expect(m.mx).toBe(960);
		expect(m.my).toBe(540);
		expect(m.mx).toBeGreaterThan(1920 * OLD_SHARE);
		expect(pixels(1920, 1080, 1, m)).toBeLessThanOrEqual(16_000_000);
	});

	test("the margin is larger than before on a desktop at pixel ratio 1.25 too", () => {
		const m = layerMargin(1920, 1080, 1.25, 16_000_000);
		expect(m.mx).toBeGreaterThan(1920 * OLD_SHARE);
		expect(pixels(1920, 1080, 1.25, m)).toBeLessThanOrEqual(16_000_000);
	});

	test("an iPad stays under the cap of a small device", () => {
		const m = layerMargin(1024, 1366, 2, 10_000_000);
		expect(m.mx).toBeGreaterThan(0);
		expect(pixels(1024, 1366, 2, m)).toBeLessThanOrEqual(10_000_000);
	});

	test("a Samsung-like tablet stays under the cap of a small device", () => {
		const m = layerMargin(1600, 2560, 1.5, 10_000_000);
		expect(pixels(1600, 2560, 1.5, m)).toBeLessThanOrEqual(10_000_000);
	});

	test("a screen bigger than the cap gets no margin", () => {
		expect(layerMargin(3840, 2160, 2, 10_000_000)).toEqual({ mx: 0, my: 0 });
	});
});

describe("a phone or an Android tablet with little memory (R-077, R-100 follow-up)", () => {
	test("a touch device that reports under 8 GB gets a layer of at most 6M pixels", () => {
		expect(layerCap({ touch: true, memoryGb: 4 })).toBe(6_000_000);
		expect(layerCap({ touch: true, memoryGb: 2 })).toBe(6_000_000);
	});

	test("an iPad (Safari reports no memory) and a device with 8 GB keep 10M", () => {
		expect(layerCap({ touch: true, memoryGb: undefined })).toBe(10_000_000);
		expect(layerCap({ touch: true, memoryGb: 8 })).toBe(10_000_000);
	});

	test("such a device keeps each side of the layer within 4096 pixels, the size a phone GPU takes", () => {
		expect(layerMaxSide({ touch: true, memoryGb: 4 })).toBe(4096);
		expect(layerMaxSide({ touch: true, memoryGb: undefined })).toBe(
			Number.POSITIVE_INFINITY,
		);
		expect(layerMaxSide({ touch: false, memoryGb: 4 })).toBe(
			Number.POSITIVE_INFINITY,
		);
	});

	test("a 412x915 phone at pixel ratio 2.625 gets a layer of 6M pixels or less, 4096 at most per side", () => {
		const m = layerMargin(412, 915, 2.625, 6_000_000, 4096);
		expect(m.mx).toBeGreaterThan(0);
		expect(pixels(412, 915, 2.625, m)).toBeLessThanOrEqual(6_000_000);
		expect((412 + 2 * m.mx) * 2.625).toBeLessThanOrEqual(4096);
		expect((915 + 2 * m.my) * 2.625).toBeLessThanOrEqual(4096);
	});

	test("a side limit wins over the pixel cap: a tall screen gets no margin when it is already at the limit", () => {
		expect(layerMargin(800, 1600, 2.6, 10_000_000, 4096)).toEqual({
			mx: 0,
			my: 0,
		});
	});
});

describe("layerCap", () => {
	test("a touch device that reports 8 GB keeps the crash-fix cap of 10M pixels", () => {
		expect(layerCap({ touch: true, memoryGb: 8 })).toBe(10_000_000);
	});

	test("a desktop with 8 GB or more may hold a bigger layer", () => {
		expect(layerCap({ touch: false, memoryGb: 8 })).toBe(16_000_000);
	});

	test("a desktop with less memory or an unknown one keeps 10M", () => {
		expect(layerCap({ touch: false, memoryGb: 4 })).toBe(10_000_000);
		expect(layerCap({ touch: false, memoryGb: undefined })).toBe(10_000_000);
	});
});

describe("bgPixelRatio (R-032, R-077)", () => {
	test("desktop and iPad keep the full device pixel ratio", () => {
		expect(bgPixelRatio(1920, 1080, 2, { touch: false, memoryGb: 16 })).toBe(2);
		expect(bgPixelRatio(1920, 1080, 1, { touch: false, memoryGb: 4 })).toBe(1);
		expect(
			bgPixelRatio(1024, 1366, 2, { touch: true, memoryGb: undefined }),
		).toBe(2);
		expect(bgPixelRatio(1024, 1366, 2, { touch: true, memoryGb: 8 })).toBe(2);
	});

	test("a small touch device caps background density at MAX_BG_DPR_SMALL", () => {
		expect(MAX_BG_DPR_SMALL).toBe(2);
		expect(bgPixelRatio(412, 915, 3, { touch: true, memoryGb: 4 })).toBe(2);
		expect(bgPixelRatio(412, 915, 1.5, { touch: true, memoryGb: 4 })).toBe(1.5);
	});

	test("a small touch device shrinks background density so the longest side stays within 4096 px", () => {
		const ratio = bgPixelRatio(1280, 2200, 2, { touch: true, memoryGb: 4 });
		expect(ratio).toBeLessThan(2);
		expect(2200 * ratio).toBeLessThanOrEqual(MAX_LAYER_SIDE_SMALL);
		expect(1280 * ratio).toBeLessThanOrEqual(MAX_LAYER_SIDE_SMALL);
	});
});
