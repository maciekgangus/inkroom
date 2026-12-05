import { expect, test } from "@playwright/test";
import { inkIn, openBoard, pen } from "./helpers";

/** Moving an object takes what is written on it (R-163). */
test("a rectangle is dragged with the writing on it, or alone after 'Tylko obiekt'", async ({
	page,
}) => {
	await openBoard(page);
	await page.locator("[aria-label='shape']").tap();
	await pen(page, [150, 250], [350, 400]);
	await page.locator("[aria-label='pen']").tap();
	await pen(page, [200, 320], [300, 320]);

	await page.locator("[aria-label='select']").tap();
	// Grabbed by its edge and dragged down: the writing inside goes along.
	await pen(page, [150, 300], [150, 500]);
	await expect.poll(() => inkIn(page, 220, 510, 60, 20)).toBeGreaterThan(0);
	expect(await inkIn(page, 220, 310, 60, 20)).toBe(0);

	await page
		.locator(".task-bar")
		.getByRole("button", { name: "Tylko obiekt" })
		.tap();
	await expect(page.getByRole("button", { name: "Tylko obiekt" })).toHaveCount(
		0,
	);
	// Now the rectangle moves back up by itself and the writing stays.
	await pen(page, [150, 500], [150, 300]);
	await expect.poll(() => inkIn(page, 140, 330, 20, 20)).toBeGreaterThan(0);
	expect(await inkIn(page, 220, 510, 60, 20)).toBeGreaterThan(0);
});
