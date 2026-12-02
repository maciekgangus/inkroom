import { expect, type Page, test } from "@playwright/test";
import { openBoard } from "./helpers";

interface LiveBoxSample {
	opaqueCount: number;
	paintedCount: number;
	maxAlpha: number;
}

const sampleCanvasRect = (
	page: Page,
	selector: "canvas#live" | "canvas#board",
	x: number,
	y: number,
	w: number,
	h: number,
): Promise<LiveBoxSample> =>
	page.evaluate(
		([sel, x, y, w, h]) => {
			const c = document.querySelector<HTMLCanvasElement>(sel);
			const ctx = c?.getContext("2d");
			if (!c || !ctx) return { opaqueCount: 0, paintedCount: 0, maxAlpha: 0 };
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const d = ctx.getImageData(
				Math.max(0, Math.floor((x - r.left) * k)),
				Math.max(0, Math.floor((y - r.top) * k)),
				Math.max(1, Math.ceil(w * k)),
				Math.max(1, Math.ceil(h * k)),
			).data;
			let opaqueCount = 0;
			let paintedCount = 0;
			let maxAlpha = 0;
			for (let i = 3; i < d.length; i += 4) {
				const a = d[i];
				if (a > 0) paintedCount++;
				if (a > 240) opaqueCount++;
				if (a > maxAlpha) maxAlpha = a;
			}
			return { opaqueCount, paintedCount, maxAlpha };
		},
		[selector, x, y, w, h] as const,
	);

const countAllPainted = (
	page: Page,
	selector: "canvas#live" | "canvas#board",
): Promise<number> =>
	page.evaluate((sel) => {
		const c = document.querySelector<HTMLCanvasElement>(sel);
		const ctx = c?.getContext("2d");
		if (!c || !ctx) return 0;
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let painted = 0;
		for (let i = 3; i < d.length; i += 4) if (d[i] > 0) painted++;
		return painted;
	}, selector);

/** Drives a continuous pen gesture in batches of pointermove events across animation frames. */
async function drawPenBatches(
	page: Page,
	points: [number, number, number][],
	batchSize: number,
	release: boolean,
): Promise<void> {
	await page.evaluate(
		async ({ points, batchSize, release }) => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			live.setPointerCapture = () => {};
			const fire = (
				type: string,
				x: number,
				y: number,
				pressure: number,
				down: boolean,
			) => {
				live.dispatchEvent(
					new PointerEvent(type, {
						bubbles: true,
						cancelable: true,
						pointerId: 11,
						pointerType: "pen",
						isPrimary: true,
						clientX: x,
						clientY: y,
						pressure: down ? pressure : 0,
						button: 0,
						buttons: down ? 1 : 0,
					}),
				);
			};
			const raf = () =>
				new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
			const [x0, y0, p0] = points[0];
			fire("pointerdown", x0, y0, p0, true);
			await raf();
			for (let i = 1; i < points.length; i++) {
				const [x, y, p] = points[i];
				fire("pointermove", x, y, p, true);
				if (i % batchSize === 0) await raf();
			}
			// Wait two frames so the renderer's scheduled rAF paint flushes cleanly.
			await raf();
			await raf();
			if (release) {
				const [xl, yl] = points[points.length - 1];
				fire("pointerup", xl, yl, 0, false);
				await raf();
				await raf();
			}
		},
		{ points, batchSize, release },
	);
}

async function releasePen(page: Page, x: number, y: number): Promise<void> {
	await page.evaluate(
		async ([x, y]) => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			live.dispatchEvent(
				new PointerEvent("pointerup", {
					bubbles: true,
					cancelable: true,
					pointerId: 11,
					pointerType: "pen",
					isPrimary: true,
					clientX: x,
					clientY: y,
					pressure: 0,
					button: 0,
					buttons: 0,
				}),
			);
			await new Promise<void>((r) =>
				requestAnimationFrame(() => requestAnimationFrame(() => r())),
			);
		},
		[x, y] as const,
	);
}

test.describe("incremental live stroke rendering on iPad (N-002)", () => {
	test("long natural pen stroke with varying stylus pressure renders continuously mid-stroke before pointerup", async ({
		page,
	}) => {
		await openBoard(page);

		const points: [number, number, number][] = [];
		const steps = 120;
		for (let i = 0; i <= steps; i++) {
			const t = i / steps;
			const x = 180 + 420 * t;
			const y = 320 + Math.sin(t * Math.PI * 3) * 70;
			// Start with uniform pressure on the first points, then vary continuously like Apple Pencil.
			const p = i < 4 ? 0.25 : 0.25 + 0.5 * Math.sin(t * Math.PI);
			points.push([x, y, p]);
		}

		// Hold pen down mid-stroke (no pointerup yet) across 20 animation frames.
		await drawPenBatches(page, points, 6, false);

		// Committed board layer has nothing yet; live layer shows start, middle peak (y~250), and tip cleanly.
		expect(await countAllPainted(page, "canvas#board")).toBe(0);
		const start = await sampleCanvasRect(page, "canvas#live", 180, 310, 45, 55);
		const mid = await sampleCanvasRect(page, "canvas#live", 375, 240, 35, 30);
		const end = await sampleCanvasRect(page, "canvas#live", 565, 305, 45, 55);
		expect(start.paintedCount).toBeGreaterThan(20);
		expect(mid.paintedCount).toBeGreaterThan(20);
		expect(end.paintedCount).toBeGreaterThan(20);

		await releasePen(page, 600, 320);

		await expect.poll(() => countAllPainted(page, "canvas#live")).toBe(0);
		await expect
			.poll(() => countAllPainted(page, "canvas#board"))
			.toBeGreaterThan(200);
	});

	test("translucent highlighter keeps uniform alpha across sharp turns and self-crossings mid-stroke and after commit", async ({
		page,
	}) => {
		await openBoard(page);

		await page.locator("[aria-label='pen']").tap();
		await page.locator("[aria-label='pen mode highlighter']").tap();
		await expect(page.locator("[aria-label='highlighter']")).toHaveAttribute(
			"aria-pressed",
			"true",
		);

		const points: [number, number, number][] = [];
		// Segment A: [200, 300] -> [440, 300]
		for (let i = 0; i <= 32; i++) {
			points.push([200 + (240 * i) / 32, 300, 0.5]);
		}
		// Segment B: sharp 90-degree turn down [440, 300] -> [440, 420]
		for (let i = 1; i <= 24; i++) {
			points.push([440, 300 + (120 * i) / 24, 0.5]);
		}
		// Segment C: sharp 90-degree turn left [440, 420] -> [320, 420]
		for (let i = 1; i <= 20; i++) {
			points.push([440 - (120 * i) / 20, 420, 0.5]);
		}
		// Segment D: sharp 90-degree turn up [320, 420] -> [320, 250], crossing Segment A at [320, 300]
		for (let i = 1; i <= 20; i++) {
			points.push([320, 420 - (170 * i) / 20, 0.5]);
		}

		// Hold pen down mid-stroke (no pointerup yet).
		await drawPenBatches(page, points, 4, false);

		// CSS layer opacity handles translucency cleanly at 0.35 while buffer pixels are solid.
		const liveOpacity = await page.evaluate(() => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			return Number.parseFloat(getComputedStyle(live).opacity);
		});
		expect(liveOpacity).toBeCloseTo(0.35, 2);

		// Centerline pixels along horizontal segment, corner [440, 300], crossing [320, 300], and tip
		// must all be solid alpha=255 in the live buffer (no destination-out notches or seam drops).
		const liveInspect = await page.evaluate(() => {
			const c = document.querySelector<HTMLCanvasElement>("canvas#live");
			const ctx = c?.getContext("2d");
			if (!c || !ctx) {
				return {
					startAlpha: 0,
					cornerAlpha: 0,
					crossingAlpha: 0,
					tipAlpha: 0,
					horizMinAlpha: 0,
				};
			}
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const alphaAt = (sx: number, sy: number) =>
				ctx.getImageData(
					Math.round((sx - r.left) * k),
					Math.round((sy - r.top) * k),
					1,
					1,
				).data[3];
			const horizMinAlpha = (() => {
				let min = 255;
				for (let sx = 215; sx <= 435; sx += 2) {
					min = Math.min(min, alphaAt(sx, 300));
				}
				return min;
			})();
			return {
				startAlpha: alphaAt(210, 300),
				cornerAlpha: alphaAt(440, 300),
				crossingAlpha: alphaAt(320, 300),
				tipAlpha: alphaAt(320, 252),
				horizMinAlpha,
			};
		});
		expect(liveInspect.startAlpha).toBe(255);
		expect(liveInspect.cornerAlpha).toBe(255);
		expect(liveInspect.crossingAlpha).toBe(255);
		expect(liveInspect.tipAlpha).toBe(255);
		expect(liveInspect.horizMinAlpha).toBe(255);

		await releasePen(page, 320, 250);

		await expect.poll(() => countAllPainted(page, "canvas#live")).toBe(0);
		const liveStyleOpacityAfter = await page.evaluate(
			() =>
				(document.querySelector("canvas#live") as HTMLCanvasElement).style
					.opacity,
		);
		expect(liveStyleOpacityAfter).toBe("");

		// Committed canvas#board has uniform translucent alpha (~89/255) at start, corner, and crossing.
		const boardInspect = await page.evaluate(() => {
			const c = document.querySelector<HTMLCanvasElement>("canvas#board");
			const ctx = c?.getContext("2d");
			if (!c || !ctx) {
				return { startAlpha: 0, cornerAlpha: 0, crossingAlpha: 0 };
			}
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const alphaAt = (sx: number, sy: number) =>
				ctx.getImageData(
					Math.round((sx - r.left) * k),
					Math.round((sy - r.top) * k),
					1,
					1,
				).data[3];
			return {
				startAlpha: alphaAt(210, 300),
				cornerAlpha: alphaAt(440, 300),
				crossingAlpha: alphaAt(320, 300),
			};
		});
		for (const a of [
			boardInspect.startAlpha,
			boardInspect.cornerAlpha,
			boardInspect.crossingAlpha,
		]) {
			expect(a).toBeGreaterThanOrEqual(75);
			expect(a).toBeLessThanOrEqual(105);
		}
	});
});
