import { expect, type Page, test } from "@playwright/test";
import { openBoard } from "./helpers";

// The follow chips (R-093) hang right by the board's menu button, in every layout of the bar.

/** The free space between two elements, in CSS pixels. */
async function gap(page: Page, a: string, b: string): Promise<number> {
	const [p, q] = await Promise.all(
		[a, b].map(async (s) => {
			const r = await page.locator(s).boundingBox();
			if (!r) throw new Error(`${s} is not on the screen`);
			return r;
		}),
	);
	const dx = Math.max(p.x - q.x - q.width, q.x - p.x - p.width, 0);
	const dy = Math.max(p.y - q.y - q.height, q.y - p.y - p.height, 0);
	return Math.hypot(dx, dy);
}

/** Opens a board with a guest on it, so the owner has a chip, and checks it is on the screen. */
async function check(page: Page, baseURL: string | undefined) {
	await openBoard(page);
	const guest = await page.context().browser()?.newContext({ baseURL });
	if (!guest) throw new Error("no browser");
	const gp = await guest.newPage();
	await gp.goto(page.url());
	await gp.fill('input[name="name"]', "Gosc");
	await gp.press('input[name="name"]', "Enter");

	await expect(page.locator(".follow-chip")).toBeVisible();
	const box = await page.locator(".follow-chip").boundingBox();
	const width = page.viewportSize()?.width ?? 0;
	expect(box?.x).toBeGreaterThanOrEqual(0);
	expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
}

const MENU = "button[aria-label='board menu']";

/** How far apart the right edges of the chip and the menu button are. */
async function offset(page: Page): Promise<number> {
	const [a, b] = await Promise.all(
		[".follow-chip", MENU].map((s) => page.locator(s).boundingBox()),
	);
	if (!a || !b) throw new Error("not on the screen");
	return Math.abs(a.x + a.width - b.x - b.width);
}

test("the chip sits by the buttons on a tablet", async ({ page, baseURL }) => {
	await check(page, baseURL);
	if (!(await page.locator(".topbar.l-column").count())) {
		expect(await gap(page, ".follow-chip", MENU)).toBeLessThanOrEqual(10);
		return;
	}
	// In the column of a tablet held across it stands beside the people, level with them.
	const people = ".topbar .participants";
	expect(await gap(page, ".follow-chip", people)).toBeLessThanOrEqual(10);
	const chip = await page.locator(".follow-chip").boundingBox();
	const list = await page.locator(people).boundingBox();
	expect(Math.abs((chip?.y ?? 0) - (list?.y ?? 0))).toBeLessThanOrEqual(1);
});

for (const [name, width] of [
	["a wide window", 1440],
	["a window where the bar breaks", 1100],
] as const) {
	test.describe(`on a computer, ${name}`, () => {
		test.use({
			viewport: { width, height: 800 },
			hasTouch: false,
			isMobile: false,
			deviceScaleFactor: 1,
		});

		test("the chip sits under the menu button", async ({ page, baseURL }) => {
			await check(page, baseURL);
			expect(await gap(page, ".follow-chip", MENU)).toBeLessThanOrEqual(10);
			expect(await offset(page)).toBeLessThanOrEqual(1);
		});
	});
}

test.describe("on a computer, a narrow window", () => {
	test.use({
		viewport: { width: 800, height: 700 },
		hasTouch: false,
		isMobile: false,
		deviceScaleFactor: 1,
	});

	test("the chip stays under the menu button but clear of the tools", async ({
		page,
		baseURL,
	}) => {
		await check(page, baseURL);
		expect(await offset(page)).toBeLessThanOrEqual(1);
		const chip = await page.locator(".follow-chip").boundingBox();
		const tools = await page.locator(".topbar .toolbar").boundingBox();
		const space = (chip?.y ?? 0) - (tools?.y ?? 0) - (tools?.height ?? 0);
		expect(space).toBeGreaterThanOrEqual(0);
		expect(space).toBeLessThanOrEqual(10);
	});
});
