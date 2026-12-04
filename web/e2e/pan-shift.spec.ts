import { expect, type Page, test } from "@playwright/test";
import { openBoard, pen } from "./helpers";

/** Keeps the board layer's pixels in the page (they are too many to hand over). */
const keep = (page: Page) =>
	page.evaluate(() => {
		const c = document.querySelector<HTMLCanvasElement>("canvas#board");
		const ctx = c?.getContext("2d");
		if (!c || !ctx) throw new Error("no board layer");
		(window as unknown as { kept: Uint8ClampedArray }).kept = ctx.getImageData(
			0,
			0,
			c.width,
			c.height,
		).data;
	});

/** How many channels of the board layer differ visibly from the kept ones (-1: sizes differ). */
const differ = (page: Page) =>
	page.evaluate(() => {
		const c = document.querySelector<HTMLCanvasElement>("canvas#board");
		const ctx = c?.getContext("2d");
		if (!c || !ctx) throw new Error("no board layer");
		const a = (window as unknown as { kept: Uint8ClampedArray }).kept;
		const b = ctx.getImageData(0, 0, c.width, c.height).data;
		if (a.length !== b.length) return -1;
		let off = 0;
		// As seen: the colour times its coverage. A soft edge drawn clipped to a strip may come out a
		// few levels off (seen up to 13 of 255 on single pixels); a seam or a missing piece is far more.
		for (let i = 0; i < a.length; i += 4)
			for (let k = 0; k < 4; k++) {
				const x = k === 3 ? a[i + 3] : (a[i + k] * a[i + 3]) / 255;
				const y = k === 3 ? b[i + 3] : (b[i + k] * b[i + 3]) / 255;
				if (Math.abs(x - y) > 32) off++;
			}
		return off;
	});

/**
 * A pan at the same scale moves the painted bitmap and paints only the strips it uncovers (R-043):
 * the picture it leaves must be the one a full repaint of the same view gives, with no seams.
 */
test("a pan shifted by whole pixels shows the same picture as a full repaint", async ({
	page,
}) => {
	await openBoard(page);
	const vp = page.viewportSize();
	if (!vp) throw new Error("no viewport");
	for (let i = 0; i < 6; i++)
		await pen(
			page,
			[60 + i * 110, 120],
			[180 + i * 110, vp.height - 120 - i * 30],
		);
	// Counts the bitmap drawn onto itself: the pan below must take the shifted path.
	await page.evaluate(() => {
		const proto = CanvasRenderingContext2D.prototype;
		const draw = proto.drawImage;
		const w = window as unknown as { selfCopies: number };
		w.selfCopies = 0;
		proto.drawImage = function (
			this: CanvasRenderingContext2D,
			img: CanvasImageSource,
			...rest: number[]
		) {
			if (img === this.canvas) w.selfCopies++;
			return (draw as (...a: unknown[]) => void).call(this, img, ...rest);
		};
	});
	await page.keyboard.press("m"); // the hand tool
	const drag = async (dx: number, dy: number) => {
		const [x, y] = [vp.width / 2, vp.height / 2];
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x + dx, y + dy, { steps: 20 });
		await page.waitForTimeout(150); // the hand stops first: no glide (R-143)
		await page.mouse.up();
	};
	// The drawing goes out to the right, beyond the layer's margin (half a window)...
	const step = Math.round(vp.width * 0.45);
	for (const dy of [40.3, 30.6, -20.2]) await drag(step, dy);
	// ...and comes back, painted again strip by strip.
	for (const dy of [-35.7, -25.1, 10.4]) await drag(-step - 0.3, dy);
	await page.waitForTimeout(400); // stood still
	expect(
		await page.evaluate(
			() => (window as unknown as { selfCopies: number }).selfCopies,
		),
	).toBeGreaterThan(0);
	await keep(page);
	// A resize there and back paints the board layer whole, at the same view.
	await page.setViewportSize({ width: vp.width - 50, height: vp.height });
	await page.waitForTimeout(200);
	await page.setViewportSize(vp);
	await page.waitForTimeout(400);
	expect(await differ(page)).toBe(0);
});
