import { expect, type Page, test } from "@playwright/test";
import { darkInk, E2E_LOGIN, fingers, ink, pen } from "./helpers";

/** Opens a new board of the seeded account; returns its id. */
async function newBoard(page: Page): Promise<string> {
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await req.post("/api/boards", { data: { name: "Bryły" } })
	).json();
	await open(page, board.id);
	return board.id;
}

async function open(page: Page, id: string): Promise<void> {
	await page.goto(`/b/${id}`);
	await page.waitForSelector(".topbar");
	await page.waitForSelector(".participants");
}

/** A 3D sheet made with the tool, its middle at (420, 420). */
async function sheet(page: Page): Promise<void> {
	await page.locator("[aria-label='space']").tap();
	await page.mouse.click(420, 420);
	await expect.poll(() => ink(page)).toBeGreaterThan(0);
}

/** A digest of the live layer, which shows a sheet being turned (R-132). */
const liveDigest = (page: Page) =>
	page.evaluate(() => {
		const c = document.querySelector<HTMLCanvasElement>("canvas#live");
		const d = c?.getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
		let h = 0;
		if (d) for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
		return h;
	});

/** A digest of the board layer. */
const boardDigest = (page: Page) =>
	page.evaluate(() => {
		const c = document.querySelector<HTMLCanvasElement>("canvas#board");
		const d = c?.getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
		let h = 0;
		if (d) for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
		return h;
	});

test("the 3D tool puts a sheet with a cube on the board, selected with its menu (R-132)", async ({
	page,
}) => {
	await newBoard(page);
	await sheet(page);
	await expect(page.locator("[aria-label='select']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await page.locator(".panel-tile").tap();
	await expect(page.locator("button[aria-label='prop solid']")).toHaveText(
		/Sześcian/,
	);
	await expect(
		page.getByRole("button", { name: "Obracaj w 3D" }),
	).toBeVisible();
});

test("a double tap with a finger turns it; one finger turns the view, the board stays (R-132)", async ({
	page,
}) => {
	await newBoard(page);
	await sheet(page);
	await page.locator("[aria-label='pen']").tap(); // a finger works in any tool
	const tap = () => fingers(page, [[420, 420]], [[420, 420]]);
	await tap();
	await tap();
	await expect(page.locator(".space-strip")).toBeVisible();
	// The strip stands under the sheet: if the board moved instead, the strip would move with it.
	const strip = await page.locator(".space-strip").boundingBox();
	const before = await boardDigest(page);
	await fingers(page, [[420, 420]], [[320, 460]]);
	// the turn shows at once, and once still it is painted on the board too
	await expect.poll(() => boardDigest(page)).not.toBe(before);
	expect(await page.locator(".space-strip").boundingBox()).toEqual(strip);
	await page.getByRole("button", { name: "Gotowe" }).tap();
	await expect(page.locator(".space-strip")).toHaveCount(0);
});

test("another person sees the turn live and ends at the same view (R-132)", async ({
	page,
	browser,
}) => {
	const id = await newBoard(page);
	await sheet(page);
	const other = await browser.newPage({ viewport: page.viewportSize() });
	await other.context().request.post("/api/login", { data: E2E_LOGIN });
	await open(other, id);
	await expect.poll(() => ink(other)).toBeGreaterThan(0);
	const theirsBefore = await boardDigest(other);
	await page.locator(".panel-tile").tap();
	await page.getByRole("button", { name: "Obracaj w 3D" }).tap();
	await expect(page.locator(".space-strip")).toBeVisible();
	await page.getByRole("button", { name: "Przód" }).tap();
	// while it glides, the other page shows it on its live layer
	await expect.poll(() => liveDigest(other)).not.toBe(0);
	// in the end both show the front view on the board layer
	await expect.poll(() => boardDigest(other)).not.toBe(theirsBefore);
	await page.waitForTimeout(600);
	await other.waitForTimeout(600);
	const mine = await page.evaluate(() =>
		document.querySelector<HTMLCanvasElement>("canvas#board")?.toDataURL(),
	);
	const theirs = await other.evaluate(() =>
		document.querySelector<HTMLCanvasElement>("canvas#board")?.toDataURL(),
	);
	expect(theirs).toBe(mine);
	await other.close();
});

test("the eraser leaves the sheet (R-132)", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "light" });
	await newBoard(page);
	await sheet(page);
	await page.evaluate(() => document.fonts.ready);
	const sheetOnly = await darkInk(page);
	await page.locator("[aria-label='eraser']").tap();
	await pen(page, [260, 420], [580, 420]);
	expect(await darkInk(page)).toBeGreaterThanOrEqual(sheetOnly - 5);
});

test("with a mouse: a double click turns it, the keys pick the views, Esc ends (R-132)", async ({
	page,
}) => {
	await newBoard(page);
	await sheet(page);
	await page.mouse.dblclick(420, 420);
	await expect(page.locator(".space-strip")).toBeVisible();
	const before = await boardDigest(page);
	await page.keyboard.press("3");
	await expect.poll(() => boardDigest(page)).not.toBe(before);
	await page.keyboard.press("Escape");
	await expect(page.locator(".space-strip")).toHaveCount(0);
	await expect(page.locator("[aria-label='select']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
});
