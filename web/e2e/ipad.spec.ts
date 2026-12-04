import { expect, test } from "@playwright/test";
import { fingers, ink, inkIn, openBoard, pen } from "./helpers";

test.beforeEach(async ({ page }) => {
	await openBoard(page);
});

test.describe("layout on an iPad screen", () => {
	test("the tool bar is one row across, a column down the left edge upright (R-082)", async ({
		page,
	}) => {
		const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
		const box = await page.locator(".topbar .toolbar").boundingBox();
		if (width > height) expect(box?.height).toBeLessThan(64);
		else {
			await expect(page.locator(".toolbar.rail")).toHaveCount(1);
			expect(box?.width).toBeLessThan(90);
		}
	});

	test("the top bar fits the screen: one row upright, one column across (R-110)", async ({
		page,
	}) => {
		const { width: vw, height: vh } = page.viewportSize() ?? {
			width: 0,
			height: 0,
		};
		const box = await page.locator(".topbar").boundingBox();
		expect(box?.x).toBeGreaterThanOrEqual(0);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(vw);
		expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(vh);
		if (vw > vh) expect(box?.width).toBeLessThan(64);
		else expect(box?.height).toBeLessThan(64);
	});

	test("nothing sticks out of the screen", async ({ page }) => {
		const { width: vw, height: vh } = page.viewportSize() ?? {
			width: 0,
			height: 0,
		};
		for (const sel of [
			".toolbar",
			"[aria-label='Nazwa tablicy']",
			".participants",
			".zoom",
			".backgrounds",
			".minimap",
		]) {
			const box = await page.locator(sel).first().boundingBox();
			expect(box, sel).not.toBeNull();
			expect(box?.x, sel).toBeGreaterThanOrEqual(0);
			expect(box?.y, sel).toBeGreaterThanOrEqual(0);
			expect((box?.x ?? 0) + (box?.width ?? 0), sel).toBeLessThanOrEqual(vw);
			expect((box?.y ?? 0) + (box?.height ?? 0), sel).toBeLessThanOrEqual(vh);
		}
	});
});

test.describe("pen and finger", () => {
	test("the pen draws", async ({ page }) => {
		expect(await ink(page)).toBe(0);
		await pen(page, [200, 500], [500, 650]);
		await expect.poll(() => ink(page)).toBeGreaterThan(0);
	});

	test("one finger moves the board and leaves no ink", async ({ page }) => {
		await fingers(page, [[300, 600]], [[200, 650]]);
		await page.waitForTimeout(200);
		expect(await ink(page)).toBe(0);
	});

	test("one finger flicked lets the board glide on (R-143)", async ({
		page,
	}) => {
		// Drawn with the mouse: a finger right after the pen would count as a palm (N-010).
		await page.mouse.move(400, 500);
		await page.mouse.down();
		await page.mouse.move(500, 500, { steps: 5 });
		await page.mouse.up();
		await expect.poll(() => ink(page)).toBeGreaterThan(0);
		await page.waitForTimeout(300); // the stroke is let go of before the finger comes
		// Flicked 150 px to the right: the stroke ends up farther than 150 px from where it was.
		await fingers(page, [[300, 650]], [[450, 650]], true);
		await page.waitForTimeout(1500);
		// Moved by exactly the hand, the stroke would start at 550; it glided on past 580.
		expect(await inkIn(page, 0, 450, 580, 100)).toBe(0);
		expect(await ink(page)).toBeGreaterThan(0);
	});

	test("two fingers pinching zoom the board", async ({ page }) => {
		const label = () => page.locator("[aria-label='zoom reset']").textContent();
		expect(await label()).toBe("100%");
		await fingers(
			page,
			[
				[300, 600],
				[400, 600],
			],
			[
				[200, 600],
				[500, 600],
			],
		);
		await expect.poll(label).not.toBe("100%");
	});

	test("a tap on a tool button chooses the tool", async ({ page }) => {
		await page.locator("[aria-label='eraser']").tap();
		await expect(page.locator("[aria-label='eraser']")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await page.locator("[aria-label='pen']").tap();
		await expect(page.locator("[aria-label='pen']")).toHaveAttribute(
			"aria-pressed",
			"true",
		);
	});

	test("a tap on the board menu opens it", async ({ page }) => {
		await page.locator("[aria-label='board menu']").tap();
		await expect(page.locator(".context-menu")).toBeVisible();
	});
});
