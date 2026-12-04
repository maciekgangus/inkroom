import { expect, type Page, test } from "@playwright/test";
import { openBoard } from "./helpers";

// On a tablet the buttons stand in an L round the mark in the corner (R-110): the tool bar takes
// one arm, the name (folded into a button), the people, share, recordings and the menu the other.

test.beforeEach(async ({ page }) => {
	await openBoard(page);
});

const box = async (page: Page, sel: string) => {
	const b = await page.locator(sel).first().boundingBox();
	if (!b) throw new Error(`${sel} is not on the page`);
	return b;
};

/**
 * The extra buttons, in the order they stand in their arm: the people at its end, so that when
 * somebody joins they grow into free room and the buttons before them stay where they are.
 */
const extras = [
	".topbar [aria-label='Nazwa tablicy']",
	".topbar [aria-label='share']",
	".topbar [aria-label='Nagrania']",
	".topbar [aria-label='board menu']",
	".topbar .participants",
];

const overlap = (
	a: { x: number; y: number; width: number; height: number },
	b: { x: number; y: number; width: number; height: number },
) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

test("upright, the extra buttons stand in a row along the top beside the mark", async ({
	page,
}) => {
	const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
	test.skip(width > height, "a portrait project");
	const mark = await box(page, ".brand-corner");
	const rail = await box(page, ".toolbar.rail");
	let right = mark.x + mark.width;
	for (const sel of extras) {
		const b = await box(page, sel);
		expect(
			Math.abs(b.y + b.height / 2 - (mark.y + mark.height / 2)),
			sel,
		).toBeLessThan(3);
		expect(b.x, sel).toBeGreaterThanOrEqual(right);
		right = b.x + b.width;
		expect(overlap(b, rail), sel).toBe(false);
	}
	expect(right).toBeLessThanOrEqual(width);
	// the name is behind a button, not a field in the bar
	await expect(page.locator(".topbar .board-title")).toHaveCount(0);
});

test("across, the tools start beside the mark and the extra buttons stand in a column under it", async ({
	page,
}) => {
	const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
	test.skip(width < height, "a landscape project");
	const mark = await box(page, ".brand-corner");
	const bar = await box(page, ".topbar .toolbar");
	expect(
		Math.abs(bar.y + bar.height / 2 - (mark.y + mark.height / 2)),
	).toBeLessThan(3);
	expect(bar.x).toBeGreaterThanOrEqual(mark.x + mark.width);
	expect(bar.x - (mark.x + mark.width)).toBeLessThan(16);
	expect(bar.x + bar.width).toBeLessThanOrEqual(width);
	let bottom = mark.y + mark.height;
	for (const sel of extras) {
		const b = await box(page, sel);
		expect(
			Math.abs(b.x + b.width / 2 - (mark.x + mark.width / 2)),
			sel,
		).toBeLessThan(3);
		expect(b.y, sel).toBeGreaterThanOrEqual(bottom);
		bottom = b.y + b.height;
		expect(overlap(b, bar), sel).toBe(false);
	}
	expect(bottom).toBeLessThanOrEqual(height);
	await expect(page.locator(".topbar .board-title")).toHaveCount(0);
});

test("across, the name, the menu and the recordings open beside the column, on the screen", async ({
	page,
}) => {
	const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
	test.skip(width < height, "a landscape project");
	const inScreen = (b: {
		x: number;
		y: number;
		width: number;
		height: number;
	}) => {
		expect(b.x).toBeGreaterThanOrEqual(0);
		expect(b.y).toBeGreaterThanOrEqual(0);
		expect(b.x + b.width).toBeLessThanOrEqual(width);
		expect(b.y + b.height).toBeLessThanOrEqual(height);
	};
	const cases: [string, string][] = [
		["[aria-label='Nazwa tablicy']", ".board-title-pop"],
		["[aria-label='board menu']", ".context-menu"],
		["[aria-label='Nagrania']", ".recordings-pop"],
	];
	for (const [button, pop] of cases) {
		const b = await box(page, `.topbar ${button}`);
		await page.locator(`.topbar ${button}`).tap();
		const p = await box(page, pop);
		inScreen(p);
		expect(p.x, pop).toBeGreaterThanOrEqual(b.x + b.width);
		await page.keyboard.press("Escape");
		await page.mouse.click(width / 2, height / 2);
		await expect(page.locator(pop)).toHaveCount(0);
	}
});

test("upright, the name opens in a card on the screen", async ({ page }) => {
	const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
	test.skip(width > height, "a portrait project");
	await page.locator(".topbar [aria-label='Nazwa tablicy']").tap();
	const card = await box(page, ".board-title-pop");
	expect(card.x).toBeGreaterThanOrEqual(0);
	expect(card.x + card.width).toBeLessThanOrEqual(width);
	await expect(page.locator(".board-title-pop .board-title")).toBeVisible();
});

test("a phone turned on its side keeps the bar as it was", async ({ page }) => {
	await page.setViewportSize({ width: 844, height: 390 });
	await expect(page.locator(".topbar.l-column, .topbar.l-row")).toHaveCount(0);
	await expect(page.locator(".topbar .board-title")).toBeVisible();
});

test("when somebody joins, the people grow at the end of the arm and the buttons stay", async ({
	page,
	browser,
	baseURL,
}) => {
	const fixed = extras.slice(0, -1);
	const before = await Promise.all(fixed.map((sel) => box(page, sel)));
	const people = await box(page, ".topbar .participants");
	const guest = await browser.newContext({ baseURL });
	const gp = await guest.newPage();
	await gp.goto(page.url());
	await gp.fill('input[name="name"]', "Gosc");
	await gp.press('input[name="name"]', "Enter");
	await expect(page.locator(".topbar .participants .participant")).toHaveCount(
		2,
	);
	const grown = await box(page, ".topbar .participants");
	expect(Math.max(grown.width, grown.height)).toBeGreaterThan(
		Math.max(people.width, people.height),
	);
	const after = await Promise.all(fixed.map((sel) => box(page, sel)));
	for (const [i, sel] of fixed.entries()) {
		expect(after[i].x, sel).toBeCloseTo(before[i].x, 0);
		expect(after[i].y, sel).toBeCloseTo(before[i].y, 0);
	}
	await guest.close();
});
