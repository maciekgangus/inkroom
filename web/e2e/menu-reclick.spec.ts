import { expect, test } from "@playwright/test";
import { openBoard } from "./helpers";

// A real press goes pointerdown (which dismisses what is open) and then click (which opens): the
// button that opened something must also close it.

test.beforeEach(async ({ page }) => {
	await openBoard(page);
});

test("a second press on the board menu button closes the menu", async ({
	page,
}) => {
	const button = page.locator("[aria-label='board menu']");
	const menu = page.locator(".context-menu");
	await button.click();
	await expect(menu).toBeVisible();
	await button.click();
	await expect(menu).toHaveCount(0);
	await button.click();
	await expect(menu).toBeVisible();
});

test("a second press on a person's chip closes their card", async ({
	page,
	context,
}) => {
	const other = await context.newPage();
	await other.goto(page.url());
	const chip = page.locator("button.participant");
	const card = page.locator(".person-popover");
	await chip.click();
	await expect(card).toBeVisible();
	await chip.click();
	await expect(card).toHaveCount(0);
	await chip.click();
	await expect(card).toBeVisible();
});

test("a press on the board still closes the menu", async ({ page }) => {
	const menu = page.locator(".context-menu");
	await page.locator("[aria-label='board menu']").click();
	// The menu takes the focus in the same effect that starts listening for presses outside.
	await expect(menu.locator("[role='menuitem']").first()).toBeFocused();
	await page.mouse.click(300, 500);
	await expect(menu).toHaveCount(0);
});
