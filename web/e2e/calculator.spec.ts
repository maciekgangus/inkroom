import { expect, type Locator, test } from "@playwright/test";
import { openBoard } from "./helpers";

const box = async (l: Locator) => {
	const b = await l.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
};

test("the calculator opens above the zoom, counts and fits the screen (R-159)", async ({
	page,
}) => {
	await openBoard(page);
	const button = page.getByRole("button", { name: "Kalkulator", exact: true });
	await button.tap();
	const calc = page.getByRole("dialog", { name: "Kalkulator" });
	await expect(calc).toBeVisible();
	await expect(page.locator(".minimap")).toHaveCount(0);
	const tap = (name: string) =>
		calc.getByRole("button", { name, exact: true }).tap();

	for (const k of ["7", "pomnóż", "6", "równa się"]) await tap(k);
	await expect(calc.locator(".calc-result")).toHaveText("42");

	await tap("Naukowy");
	// The pop-in scales it for a moment: measure it at rest.
	await calc.evaluate((el) =>
		Promise.all(el.getAnimations().map((a) => a.finished)),
	);
	const view = page.viewportSize();
	if (!view) throw new Error("no viewport");
	const c = await box(calc);
	expect(c.x).toBeGreaterThanOrEqual(0);
	expect(c.y).toBeGreaterThanOrEqual(0);
	expect(c.x + c.width).toBeLessThanOrEqual(view.width);
	expect(c.y + c.height).toBeLessThanOrEqual(
		(await box(page.locator(".zoom"))).y,
	);
	// Every key is a target for a finger, and none needs scrolling to.
	for (const key of await calc.locator(".calc-key").all())
		expect((await box(key)).height).toBeGreaterThanOrEqual(36);
	expect(await calc.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
		0,
	);

	await button.tap();
	await expect(calc).toBeHidden();
	await expect(page.locator(".minimap")).toBeVisible();
});

test("on a phone it is a sheet from below and closes by its cross (R-159)", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await openBoard(page);
	await page.getByRole("button", { name: "Kalkulator", exact: true }).tap();
	const calc = page.getByRole("dialog", { name: "Kalkulator" });
	await calc.getByRole("button", { name: "Naukowy", exact: true }).tap();
	await calc.evaluate((el) =>
		Promise.all(el.getAnimations().map((a) => a.finished)),
	);
	const c = await box(calc);
	expect(c.x).toBe(0);
	expect(c.width).toBe(375);
	expect(c.y + c.height).toBe(667);
	expect(await calc.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
		0,
	);
	await calc.getByRole("button", { name: "Zamknij kalkulator" }).tap();
	await expect(calc).toBeHidden();
});
