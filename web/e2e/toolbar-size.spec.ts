import { expect, type Page, test } from "@playwright/test";
import { openBoard } from "./helpers";

/** Every island of the top bar is this thick, so is the column of tools of an upright tablet. */
const ISLAND = 40;

const box = async (page: Page, sel: string) => {
	const b = await page.locator(sel).first().boundingBox();
	if (!b) throw new Error(`${sel} is not on the page`);
	return b;
};

/** The sizes of the plain tool buttons that stand in the bar itself (not in its lists). */
const toolSizes = (page: Page) =>
	Promise.all(
		["select", "pen", "eraser", "shape", "text", "undo", "redo"].map((name) =>
			box(page, `.toolbar [aria-label='${name}']`),
		),
	);

const islands = [
	".topbar .participants",
	".topbar [aria-label='share']",
	".topbar [aria-label='board menu']",
];

test.describe("a touch screen: a slim bar with targets for a finger and a pen (R-082, R-110)", () => {
	test.beforeEach(async ({ page }) => {
		await openBoard(page);
	});

	test("the bar is 40px thick and its tools are still 36px", async ({
		page,
	}) => {
		const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
		const bar = await box(page, ".topbar .toolbar");
		expect(width > height ? bar.height : bar.width).toBeLessThanOrEqual(ISLAND);
		for (const b of await toolSizes(page)) {
			expect(b.width).toBe(36);
			expect(b.height).toBe(36);
		}
		const settings = await box(page, "[aria-label='pen settings']");
		expect(settings.width).toBeGreaterThanOrEqual(36);
		expect(settings.height).toBe(36);
		// whole inside the bar
		expect(settings.x).toBeGreaterThanOrEqual(bar.x);
		expect(settings.x + settings.width).toBeLessThanOrEqual(bar.x + bar.width);
	});

	test("the other islands of the top bar are as high as the bar", async ({
		page,
	}) => {
		for (const sel of islands)
			expect((await box(page, sel)).height, sel).toBe(ISLAND);
		// the buttons among them are square, not ovals
		for (const sel of islands.slice(1))
			expect((await box(page, sel)).width, sel).toBe(ISLAND);
	});

	test("the people and the buttons beside them never part into two columns (R-110)", async ({
		page,
	}) => {
		// an older iPad held across: they stand in one column under the mark
		await page.setViewportSize({ width: 1024, height: 768 });
		// an upright project: wait until the column has become the bar across
		await expect(page.locator(".toolbar.rail")).toHaveCount(0);
		// all read in one go, so a layout still settling cannot be caught half way
		const middles = await page.evaluate(
			(sels) =>
				sels.map((sel) => {
					const r = document.querySelector(sel)?.getBoundingClientRect();
					return r && r.x + r.width / 2;
				}),
			islands,
		);
		expect(new Set(middles).size, middles.join(", ")).toBe(1);
	});

	test("upright, the column stands right under the mark in the corner", async ({
		page,
	}) => {
		const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
		test.skip(width > height, "a landscape project");
		const rail = await box(page, ".toolbar.rail");
		const mark = await box(page, ".brand-corner");
		expect(rail.x).toBe(mark.x);
		expect(rail.width).toBe(mark.width);
	});
});

test.describe("a computer: one line of islands of one height", () => {
	test.use({ hasTouch: false, isMobile: false });

	for (const width of [1280, 1920]) {
		test(`at ${width}px the bar, the name and the people are 40px high`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 800 });
			await openBoard(page);
			const bar = await box(page, ".topbar .toolbar");
			expect(bar.height).toBe(ISLAND);
			for (const sel of [".topbar .board-title", ...islands]) {
				const b = await box(page, sel);
				expect(b.height, sel).toBe(ISLAND);
				expect(b.y, sel).toBe(bar.y);
			}
			for (const b of await toolSizes(page)) {
				expect(b.width).toBe(32);
				expect(b.height).toBe(32);
			}
		});
	}

	test("the colours and widths of the wide bar fit in it", async ({ page }) => {
		await page.setViewportSize({ width: 1920, height: 800 });
		await openBoard(page);
		const bar = await box(page, ".topbar .toolbar");
		for (const sel of [
			".toolbar [aria-label='color #d32f2f']",
			".toolbar [aria-label='more colors']",
			".toolbar [aria-label='size 8']",
			".toolbar [aria-label='stroke settings']",
		]) {
			const b = await box(page, sel);
			expect(b.height, sel).toBeLessThanOrEqual(32);
			expect(b.y, sel).toBeGreaterThanOrEqual(bar.y);
			expect(b.y + b.height, sel).toBeLessThanOrEqual(bar.y + bar.height);
		}
		// the lists behind the bar keep their own, bigger rows
		await page.locator("[aria-label='line style']").click();
		// polled: the card grows into place as it opens
		await expect
			.poll(
				async () =>
					(await box(page, "[aria-label='line style dashed']")).height,
			)
			.toBe(40);
	});
});
