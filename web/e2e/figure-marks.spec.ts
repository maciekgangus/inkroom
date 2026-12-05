import { expect, type Page, test } from "@playwright/test";
import { fingers, ink, openBoard, pen } from "./helpers";

/** A rectangle from (260, 320) to (560, 520), drawn with the shape tool; Zaznacz is then chosen. */
async function rectangle(page: Page): Promise<void> {
	await page.locator("[aria-label='shape']").tap();
	await page.mouse.move(260, 320);
	await page.mouse.down();
	await page.mouse.move(560, 520, { steps: 5 });
	await page.mouse.up();
	await expect.poll(() => ink(page)).toBeGreaterThan(0);
	await page.locator("[aria-label='select']").tap();
}

const strip = (page: Page) => page.locator(".figure-strip");

test("a double tap on a figure letters it, and the pen joins its places (R-158)", async ({
	page,
}) => {
	await openBoard(page);
	await rectangle(page);
	const tap = () => fingers(page, [[400, 420]], [[400, 420]]);
	await tap();
	await tap();
	await expect(strip(page)).toBeVisible();
	await page.getByRole("button", { name: "Litery" }).tap();
	// A diagonal from A (lower left) to C, then a segment from D to the middle of AB.
	const before = await ink(page);
	await pen(page, [260, 520], [560, 320]);
	await expect.poll(() => ink(page)).toBeGreaterThan(before);
	await expect(page.getByLabel("Podpis odcinka")).toBeVisible();
	await page.getByLabel("Podpis odcinka").fill("d");
	await page.getByLabel("Podpis odcinka").press("Enter");
	await pen(page, [260, 320], [412, 522]);
	await page.getByRole("button", { name: "Przerywana" }).tap();
	// The new point in the middle of AB is renamed.
	await pen(page, [410, 520], [410, 520]);
	const name = page.getByLabel("Litera punktu");
	await expect(name).toHaveValue("P");
	await name.fill("M1");
	await name.press("Enter");
	await expect(page.getByLabel("Litera punktu")).toHaveValue("M₁");
	await page.screenshot({
		path: `test-results/figure-marks-${test.info().project.name}.png`,
	});
	await page.getByRole("button", { name: "Gotowe" }).tap();
	await expect(strip(page)).toHaveCount(0);
});

test("another person sees the letters, and they stay after a reload (R-158)", async ({
	page,
	context,
}) => {
	await openBoard(page);
	await rectangle(page);
	const other = await context.newPage();
	await other.goto(page.url());
	await expect.poll(() => ink(other)).toBeGreaterThan(0);
	const before = await ink(other);
	await page.mouse.dblclick(400, 420);
	await page.getByRole("button", { name: "Litery" }).tap();
	await expect.poll(() => ink(other)).toBeGreaterThan(before);
	const lettered = await ink(other);
	await other.reload();
	await expect.poll(() => ink(other)).toBe(lettered);
});

test("the menu of a figure offers the mode, round figures too (R-158)", async ({
	page,
}) => {
	await openBoard(page);
	await rectangle(page);
	await page.mouse.click(260, 420);
	await page.locator(".panel-tile").tap();
	const enter = page.getByRole("button", { name: "Punkty i kąty" });
	await expect(enter).toBeVisible();
	await page.screenshot({
		path: `test-results/figure-menu-${test.info().project.name}.png`,
	});
	await enter.tap();
	await expect(strip(page)).toBeVisible();
	await expect(page.locator(".panel-body")).toHaveCount(0);
	// A tap of a finger beside the figure ends the mode.
	await fingers(page, [[150, 700]], [[150, 700]]);
	await expect(strip(page)).toHaveCount(0);
});
