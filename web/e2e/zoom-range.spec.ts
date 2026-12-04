import { expect, type Page, test } from "@playwright/test";
import { expectFullScreenBg, ink, openBoard, pen } from "./helpers";

/** `notches` notches of a mouse wheel over the middle of the board; negative zooms in. */
const wheel = (page: Page, notches: number) =>
	page.evaluate((notches) => {
		const live = document.querySelector("canvas#live") as HTMLCanvasElement;
		for (let i = 0; i < Math.abs(notches); i++)
			live.dispatchEvent(
				new WheelEvent("wheel", {
					bubbles: true,
					cancelable: true,
					clientX: innerWidth / 2,
					clientY: innerHeight / 2,
					deltaY: Math.sign(notches) * 100,
				}),
			);
	}, notches);

const level = (page: Page) => page.locator("[aria-label='zoom reset']");

/** The next time the board's view is saved on the server, with its status. */
const viewSaved = (page: Page) =>
	page.waitForResponse(
		(r) => r.url().endsWith("/view") && r.request().method() === "PUT",
	);

test.beforeEach(async ({ page }) => {
	await openBoard(page);
});

for (const end of [
	{ name: "out", notches: 80, percent: "5%", button: "zoom out" },
	{ name: "in", notches: -80, percent: "1000%", button: "zoom in" },
]) {
	test(`the wheel zooms ${end.name} as far as ${end.percent}, drawing works there and a reload keeps it (R-010, R-048)`, async ({
		page,
	}) => {
		await page.locator("[aria-label='background grid']").tap();
		const saved = viewSaved(page);
		await wheel(page, end.notches);
		await expect(level(page)).toHaveText(end.percent);
		await expect(page.locator(`[aria-label='${end.button}']`)).toBeDisabled();
		expect((await saved).status()).toBe(204);
		await expectFullScreenBg(page);

		const { w, h } = await page.evaluate(() => ({
			w: innerWidth,
			h: innerHeight,
		}));
		await pen(page, [w * 0.3, h * 0.4], [w * 0.7, h * 0.6]);
		await expect.poll(() => ink(page)).toBeGreaterThan(0);

		await page.reload();
		await page.waitForSelector(".participants");
		await expect(level(page)).toHaveText(end.percent);
		await expectFullScreenBg(page);
	});
}
