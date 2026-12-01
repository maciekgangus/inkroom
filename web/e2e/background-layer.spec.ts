import { expect, type Page, test } from "@playwright/test";
import { ink, openBoard } from "./helpers";

/** Count painted pixels on `canvas#bg` inside a CSS pixel rectangle. */
const bgInkIn = (page: Page, x: number, y: number, w: number, h: number) =>
	page.evaluate(
		([x, y, w, h]) => {
			const c = document.querySelector<HTMLCanvasElement>("canvas#bg");
			const ctx = c?.getContext("2d");
			if (!c || !ctx || c.width === 0 || c.height === 0) return 0;
			const r = c.getBoundingClientRect();
			if (r.width === 0 || r.height === 0) return 0;
			const kx = c.width / r.width;
			const ky = c.height / r.height;
			const d = ctx.getImageData(
				Math.max(0, Math.floor((x - r.left) * kx)),
				Math.max(0, Math.floor((y - r.top) * ky)),
				Math.max(1, Math.floor(w * kx)),
				Math.max(1, Math.floor(h * ky)),
			).data;
			let painted = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i]) painted++;
			return painted;
		},
		[x, y, w, h],
	);

/** Assert all 4 corners of the viewport on `canvas#bg` contain painted pattern pixels. */
async function expectFullScreenBg(page: Page): Promise<void> {
	const { w, h } = await page.evaluate(() => ({
		w: window.innerWidth,
		h: window.innerHeight,
	}));
	const box = 96;
	const corners: [number, number][] = [
		[4, 4],
		[w - box - 4, 4],
		[4, h - box - 4],
		[w - box - 4, h - box - 4],
	];
	for (const [cx, cy] of corners) {
		await expect.poll(() => bgInkIn(page, cx, cy, box, box)).toBeGreaterThan(0);
	}
}

test.beforeEach(async ({ page }) => {
	await openBoard(page);
});

test("plain collapses canvas#bg, while grid/dots/lines size it to the viewport and keep canvas#board free of grid ink", async ({
	page,
}) => {
	const plainState = await page.evaluate(() => {
		const bg = document.querySelector<HTMLCanvasElement>("canvas#bg");
		return {
			width: bg?.width ?? -1,
			height: bg?.height ?? -1,
			display: bg ? getComputedStyle(bg).display : "",
		};
	});
	expect(plainState).toEqual({ width: 0, height: 0, display: "none" });

	for (const kind of ["grid", "dots", "lines"] as const) {
		await page.locator(`[aria-label='background ${kind}']`).tap();
		await expect
			.poll(() =>
				page.evaluate((bgKind) => {
					const bg = document.querySelector<HTMLCanvasElement>("canvas#bg");
					const dpr = window.devicePixelRatio || 1;
					const padX = bgKind === "grid" ? 100 : bgKind === "dots" ? 52 : 0;
					const padY = bgKind === "grid" ? 100 : 52;
					const expectedW = Math.floor((window.innerWidth + padX) * dpr);
					const expectedH = Math.floor((window.innerHeight + padY) * dpr);
					return (
						bg?.width === expectedW &&
						bg?.height === expectedH &&
						getComputedStyle(bg).display !== "none"
					);
				}, kind),
			)
			.toBe(true);
		await expectFullScreenBg(page);
		expect(await ink(page)).toBe(0);
	}

	await page.locator("[aria-label='background plain']").tap();
	await expect
		.poll(() =>
			page.evaluate(() => {
				const bg = document.querySelector<HTMLCanvasElement>("canvas#bg");
				return {
					width: bg?.width ?? -1,
					height: bg?.height ?? -1,
					display: bg ? getComputedStyle(bg).display : "",
				};
			}),
		)
		.toEqual({ width: 0, height: 0, display: "none" });
});

test("rapid pan beyond overdraw and zoom-out keep canvas#bg seamless across all corners without CSS scale (R-032, R-074)", async ({
	page,
}) => {
	await page.locator("[aria-label='background grid']").tap();
	await expectFullScreenBg(page);

	// Dispatch a large single-finger pan (> 1.5x viewport) and inspect mid-pan before settle!
	const midPan = await page.evaluate(() => {
		const bg = document.querySelector("canvas#bg") as HTMLCanvasElement;
		const board = document.querySelector("canvas#board") as HTMLCanvasElement;
		const live = document.querySelector("canvas#live") as HTMLCanvasElement;
		live.setPointerCapture = () => {};
		const fire = (type: string, x: number, y: number, down: boolean) =>
			live.dispatchEvent(
				new PointerEvent(type, {
					bubbles: true,
					cancelable: true,
					pointerId: 1,
					pointerType: "touch",
					isPrimary: true,
					clientX: x,
					clientY: y,
					pressure: down ? 0.5 : 0,
					button: 0,
					buttons: down ? 1 : 0,
				}),
			);
		const w = window.innerWidth;
		const h = window.innerHeight;
		fire("pointerdown", w * 0.8, h * 0.8, true);
		fire("pointermove", w * 0.8 - w * 1.4, h * 0.8 - h * 1.1, true);
		// Read right after move (mid-pan, before settle timer or rAF repaint).
		const bgTransform = bg.style.transform;
		const boardTransform = board.style.transform;
		const ctx = bg.getContext("2d");
		const r = bg.getBoundingClientRect();
		const bgCoversViewport =
			r.left <= 0 && r.top <= 0 && r.right >= w && r.bottom >= h;
		const kx = bg.width / r.width;
		const ky = bg.height / r.height;
		const box = 96;
		const count = (x: number, y: number) => {
			if (!ctx) return 0;
			const d = ctx.getImageData(
				Math.floor((x - r.left) * kx),
				Math.floor((y - r.top) * ky),
				Math.floor(box * kx),
				Math.floor(box * ky),
			).data;
			let n = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
			return n;
		};
		const cornerCounts = [
			count(4, 4),
			count(w - box - 4, 4),
			count(4, h - box - 4),
			count(w - box - 4, h - box - 4),
		];
		fire("pointerup", w * 0.8 - w * 1.4, h * 0.8 - h * 1.1, false);
		return { bgTransform, bgCoversViewport, boardTransform, cornerCounts };
	});

	expect(midPan.bgTransform).not.toContain("scale(");
	expect(midPan.bgCoversViewport).toBe(true);
	expect(midPan.boardTransform).not.toBe("");
	for (const n of midPan.cornerCounts) expect(n).toBeGreaterThan(0);

	// Zoom out several steps and confirm canvas#bg remains full-screen and never CSS-scaled.
	for (let i = 0; i < 4; i++) {
		await page.locator("[aria-label='zoom out']").tap();
	}
	const bgTransformAfterZoom = await page.evaluate(
		() =>
			(document.querySelector("canvas#bg") as HTMLCanvasElement).style
				.transform,
	);
	expect(bgTransformAfterZoom).not.toContain("scale(");
	await expectFullScreenBg(page);
});

test("an opaque coordinate plane on canvas#board still covers the background grid on canvas#bg (R-084)", async ({
	page,
}) => {
	await page.emulateMedia({ colorScheme: "light" });
	await page.locator("[aria-label='background grid']").tap();
	await expectFullScreenBg(page);

	await page.locator("[aria-label='plane']").tap();
	await page.mouse.click(400, 400);
	await expect.poll(() => ink(page)).toBeGreaterThan(0);

	const stacking = await page.evaluate(() => {
		const bg = document.querySelector("canvas#bg") as HTMLCanvasElement;
		const board = document.querySelector("canvas#board") as HTMLCanvasElement;
		const ctx = board.getContext("2d");
		const r = board.getBoundingClientRect();
		const kx = board.width / r.width;
		const ky = board.height / r.height;
		// Sample an empty cell region inside the opaque 480x480 plane sheet (offset from axes at 400, 400).
		const pixel = ctx?.getImageData(
			Math.round((420 - r.left) * kx),
			Math.round((380 - r.top) * ky),
			1,
			1,
		).data;
		return {
			boardFollowsBg:
				(bg.compareDocumentPosition(board) &
					Node.DOCUMENT_POSITION_FOLLOWING) !==
				0,
			rgba: pixel ? Array.from(pixel) : [],
		};
	});
	expect(stacking.boardFollowsBg).toBe(true);
	// Opaque paper pixel on canvas#board covers canvas#bg underneath (alpha === 255).
	expect(stacking.rgba[3]).toBe(255);
});
