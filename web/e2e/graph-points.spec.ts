import { expect, test } from "@playwright/test";
import { fingers, openBoard, pen } from "./helpers";

test("points are put on a graph by a tap and keep to its places (R-161)", async ({
	page,
}) => {
	await openBoard(page);
	// A sheet of 480 centred on the click: the origin is there, a cell is 40.
	await page.locator("[aria-label='plane']").tap();
	await page.mouse.click(360, 450);
	await page.locator(".panel-tile").tap();
	await page.locator("[aria-label='fn add']").tap();
	await page.locator("[aria-label='fn add quad']").tap();
	const id = await page.locator(".fn").first().getAttribute("data-fn");
	const c = page.locator(`[aria-label='fn ${id} coef 2']`);
	await c.fill("-4");
	await c.blur();
	await page.locator("[aria-label='fn points']").tap();
	await expect(page.locator(".graph-bar")).toContainText("Dotknij wykresu");
	// A finger a little off the zero (2, 0), the pen on the vertex (0, −4).
	await fingers(page, [[446, 456]], [[446, 456]]);
	await pen(page, [362, 608], [362, 608]);
	await page.locator(".panel-tile").tap();
	const list = page.locator(".fn-point");
	await expect(list).toHaveCount(2);
	await expect(list.nth(0)).toContainText("Miejsce zerowe");
	await expect(list.nth(0)).toContainText("(2, 0)");
	await expect(list.nth(1)).toContainText("Minimum");
	// The parabola changes: the points go with their places.
	await c.fill("-9");
	await c.blur();
	await expect(list.nth(0)).toContainText("(3, 0)");
	await expect(list.nth(1)).toContainText("(0, −9)");
});
