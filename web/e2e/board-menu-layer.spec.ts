import { expect, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

// Long enough to reach under the menu on every tile width.
const OWNER = "michal.rozszerzenie.matematyka";

// The open menu of a board lies over the card: the clickable name of its owner must not show
// through it or take the press.
test("the menu of a shared tile covers the name of the owner", async ({
	page,
}, testInfo) => {
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	const res = await req.post("/api/boards", {
		data: { name: `Menu ${testInfo.parallelIndex}-${Date.now().toString(36)}` },
	});
	const { id } = (await res.json()) as { id: string };
	// Shown as somebody else's board, without a second account.
	await page.route("**/api/boards", async (route) => {
		const response = await route.fetch();
		type Row = { id: string };
		const list = (await response.json()) as { owned: Row[]; visited: Row[] };
		const mine = list.owned.find((b) => b.id === id);
		await route.fulfill({
			response,
			json: {
				...list,
				owned: [],
				visited: [{ ...mine, owner: OWNER, owners: [OWNER] }],
			},
		});
	});
	// Tall enough for the menu to open downwards, over the foot of the tile.
	await page.setViewportSize({ width: 834, height: 1194 });
	await page.goto("/");
	const tile = page
		.locator(`.boards.tiles .board:has(a[href="/b/${id}"])`)
		.first();
	const owner = tile.getByRole("button", { name: OWNER });
	await expect(owner).toBeVisible();
	await tile.getByRole("button", { name: "Więcej akcji" }).click();
	const menu = tile.locator(".action-popover");
	await expect(menu).toBeVisible();
	// The menu grows into place; wait for it to stop.
	await menu.evaluate((el) =>
		Promise.all(el.getAnimations().map((a) => a.finished)),
	);

	const hit = await tile.evaluate((card) => {
		const a = card.querySelector(".board-person-btn")?.getBoundingClientRect();
		const m = card.querySelector(".action-popover")?.getBoundingClientRect();
		if (!a || !m) return "missing";
		const left = Math.max(a.left, m.left);
		const right = Math.min(a.right, m.right);
		const top = Math.max(a.top, m.top);
		const bottom = Math.min(a.bottom, m.bottom);
		if (left >= right || top >= bottom) return "no overlap";
		const el = document.elementFromPoint(
			(left + right) / 2,
			(top + bottom) / 2,
		);
		return el?.closest(".action-popover") ? "menu" : "owner";
	});
	expect(hit).toBe("menu");
});
