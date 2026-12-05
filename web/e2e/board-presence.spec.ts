import { expect, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

// R-161: who is on a board shows on its entry in the panel, and pressing it opens no board.
test("the panel shows who is on a board and names them without opening it", async ({
	page,
	browser,
}, testInfo) => {
	const tag = `Presence-${testInfo.parallelIndex}-${Date.now().toString(36)}`;
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	const board = (await (
		await req.post("/api/boards", { data: { name: tag } })
	).json()) as { id: string };

	const guest = await browser.newContext();
	const other = await guest.newPage();
	await other.addInitScript(() =>
		localStorage.setItem("inkroom.name", "Zosia"),
	);
	await other.goto(`/b/${board.id}`);
	await other.waitForSelector(".participants");

	await page.goto("/");
	const entry = page.locator(`.boards .board:has(a[href="/b/${board.id}"])`);
	const chips = entry.first().getByRole("button", { name: /Teraz na tablicy/ });
	// The account is shared by every spec, so under load the list can be long and slow to draw.
	await expect(chips).toHaveAttribute("aria-label", "Teraz na tablicy: Zosia", {
		timeout: 20_000,
	});
	await chips.click();
	const names = entry.first().locator(".presence-names");
	await expect(names).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	const box = await names.boundingBox();
	const width = page.viewportSize()?.width ?? 0;
	expect(box?.x).toBeGreaterThanOrEqual(0);
	expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
	await page.screenshot({ path: testInfo.outputPath("presence.png") });
	await guest.close();
});
