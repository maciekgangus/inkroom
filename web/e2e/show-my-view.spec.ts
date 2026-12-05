import { expect, test } from "@playwright/test";
import { openBoard } from "./helpers";

// The follow chips can be put away with their cross (R-093). The owner's "show my view" button
// then lives in the board menu, also after a reload; the "back to the view" offer just closes.

test("the owner puts the button away and still invites from the board menu", async ({
	page,
	browser,
	baseURL,
}) => {
	await openBoard(page);
	const guest = await browser.newContext({ baseURL });
	const gp = await guest.newPage();
	await gp.goto(page.url());
	await gp.fill('input[name="name"]', "Gosc");
	await gp.press('input[name="name"]', "Enter");
	await gp.waitForSelector(".participants");

	const chip = page.locator(".follow-bar button", {
		hasText: "Pokaż mój widok",
	});
	await expect(chip).toBeVisible();
	await page.getByRole("button", { name: "Schowaj przycisk" }).click();
	await expect(chip).toHaveCount(0);

	await page.reload();
	await page.waitForSelector(".participants button.participant");
	await expect(chip).toHaveCount(0);
	await page.getByRole("button", { name: "board menu" }).click();
	await page.getByText("Pokaż mój widok").click();
	await expect(
		gp.getByText("Prowadzący zaprasza do wspólnego widoku"),
	).toBeVisible();
	await guest.close();
});

test("the offer to go back to a view can be closed", async ({
	page,
	browser,
	baseURL,
}) => {
	await openBoard(page);
	const guest = await browser.newContext({ baseURL });
	const gp = await guest.newPage();
	await gp.goto(page.url());
	await gp.fill('input[name="name"]', "Gosc");
	await gp.press('input[name="name"]', "Enter");
	await gp.waitForSelector(".participants");

	await gp.locator(".participants button.participant").first().click();
	await expect(gp.getByText("Śledzisz:")).toBeVisible();
	await gp.locator("[aria-label='zoom in']").click(); // our own move ends following
	const back = gp.getByRole("button", { name: /Wróć do widoku/ });
	await expect(back).toBeVisible();
	await gp.getByRole("button", { name: "Zamknij", exact: true }).click();
	await expect(gp.locator(".follow-chip")).toHaveCount(0);
	await guest.close();
});
