import { expect, type Page, test } from "@playwright/test";
import { E2E_LOGIN, openBoard, pickTheme } from "./helpers";

function intersects(
	a: { x: number; y: number; width: number; height: number },
	b: { x: number; y: number; width: number; height: number },
): boolean {
	return !(
		a.x + a.width <= b.x ||
		b.x + b.width <= a.x ||
		a.y + a.height <= b.y ||
		b.y + b.height <= a.y
	);
}

async function assertInputDesignAndLabel(page: Page, selector: string) {
	const input = page.locator(selector);
	await expect(input).toBeVisible();
	const info = await input.evaluate((el: HTMLInputElement) => {
		const s = getComputedStyle(el);
		const r = el.getBoundingClientRect();
		return {
			id: el.id,
			labelsLen: el.labels?.length ?? 0,
			height: r.height,
			fontSize: Number.parseFloat(s.fontSize),
			spellcheck: el.spellcheck,
		};
	});
	expect(info.labelsLen).toBe(1);
	expect(info.height).toBeGreaterThanOrEqual(44);
	expect(info.fontSize).toBeGreaterThanOrEqual(16);
	expect(info.spellcheck).toBe(false);
	await expect(page.locator(`label[for="${info.id}"]`)).toBeVisible();
}

test("viewport allows zoom, color-scheme is declared, and theme-color tracks theme", async ({
	page,
}) => {
	await page.emulateMedia({ colorScheme: "light" });
	await page.goto("/");
	await page.waitForSelector('button[aria-label="toggle theme"]');

	const viewportContent = await page
		.locator('meta[name="viewport"]')
		.getAttribute("content");
	expect(viewportContent).not.toContain("user-scalable=no");
	expect(viewportContent).not.toContain("maximum-scale=1");

	await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute(
		"content",
		"light dark",
	);

	const themeMeta = page.locator('meta[name="theme-color"]');
	await expect(themeMeta).toHaveCount(1);
	await expect(themeMeta).toHaveAttribute("content", "#f7f7f9");

	await pickTheme(page, "Ciemny");
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	await expect(themeMeta).toHaveCount(1);
	await expect(themeMeta).toHaveAttribute("content", "#0e0f13");

	await pickTheme(page, "Czarny (OLED)");
	await expect(themeMeta).toHaveAttribute("content", "#000000");
	await expect(page.locator("body")).toHaveCSS(
		"background-color",
		"rgb(0, 0, 0)",
	);

	await pickTheme(page, "Jasny");
	await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	await expect(themeMeta).toHaveAttribute("content", "#f7f7f9");
});

test("login and registration forms keep Quiet Desk proportions, explicit labels, and no overflow", async ({
	page,
}) => {
	for (const size of [
		{ width: 375, height: 812 },
		{ width: 1440, height: 900 },
	]) {
		await page.setViewportSize(size);
		await page.goto("/");
		await page.waitForSelector("form.stack");
		await page.evaluate(() =>
			Promise.all(document.getAnimations().map((a) => a.finished)),
		);

		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow).toBe(false);

		const card = await page.locator(".center form").evaluate((el) => {
			const r = el.getBoundingClientRect();
			const s = getComputedStyle(el);
			return { width: r.width, radius: s.borderTopLeftRadius };
		});
		expect(card.width).toBeLessThanOrEqual(340.5);
		expect(card.radius).toBe("18px");

		await assertInputDesignAndLabel(page, 'input[name="login"]');
		await expect(page.locator('input[name="login"]')).toHaveAttribute(
			"autocapitalize",
			"none",
		);
		await expect(page.locator('input[name="login"]')).toHaveAttribute(
			"autocorrect",
			"off",
		);
		const pass = page.locator('input[name="password"]');
		await expect(pass).toBeVisible();
		const passInfo = await pass.evaluate((el: HTMLInputElement) => ({
			id: el.id,
			labelsLen: el.labels?.length ?? 0,
			height: el.getBoundingClientRect().height,
			fontSize: Number.parseFloat(getComputedStyle(el).fontSize),
		}));
		expect(passInfo.labelsLen).toBe(1);
		expect(passInfo.height).toBeGreaterThanOrEqual(44);
		expect(passInfo.fontSize).toBeGreaterThanOrEqual(16);
		await expect(page.locator(`label[for="${passInfo.id}"]`)).toBeVisible();
	}

	await page.route("**/api/config", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				turnstileSiteKey: "1x00000000000000000000AA",
				google: false,
				version: "e2e-1",
			}),
		}),
	);
	await page.route("https://challenges.cloudflare.com/**", (route) =>
		route.abort(),
	);

	for (const size of [
		{ width: 375, height: 812 },
		{ width: 1440, height: 900 },
	]) {
		await page.setViewportSize(size);
		await page.goto("/register");
		await page.waitForSelector('input[name="email"]');
		await page.evaluate(() =>
			Promise.all(document.getAnimations().map((a) => a.finished)),
		);

		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow).toBe(false);

		const cardWidth = await page
			.locator(".center form")
			.evaluate((el) => el.getBoundingClientRect().width);
		expect(cardWidth).toBeLessThanOrEqual(340.5);

		await assertInputDesignAndLabel(page, 'input[name="email"]');
		await assertInputDesignAndLabel(page, 'input[name="username"]');
		for (const field of ['input[name="email"]', 'input[name="username"]']) {
			await expect(page.locator(field)).toHaveAttribute(
				"autocapitalize",
				"none",
			);
			await expect(page.locator(field)).toHaveAttribute("autocorrect", "off");
		}
	}
});

test("panel uses semantic search/fieldset and AccountDialog runs as native top-layer modal", async ({
	page,
}) => {
	await page.context().request.post("/api/login", { data: E2E_LOGIN });
	for (const size of [
		{ width: 1440, height: 900 },
		{ width: 375, height: 812 },
	]) {
		await page.setViewportSize(size);
		await page.goto("/");
		await page.waitForSelector('input[name="search"]');

		await expect(page.locator("fieldset.view-switch > legend")).toHaveCount(1);
		const search = page.locator('input[name="search"]');
		await expect(search).toHaveAttribute("autocorrect", "off");
		await expect(search).toHaveAttribute("autocapitalize", "none");
		expect(await search.evaluate((el: HTMLInputElement) => el.spellcheck)).toBe(
			false,
		);

		await page.getByRole("button", { name: /^Filtr/ }).click();
		await expect(page.locator("search.filter-menu")).toBeVisible();

		const accountBtn = page.getByRole("button", { name: /^e2e/i });
		await accountBtn.focus();
		await accountBtn.click();

		const dialog = page.locator("dialog.account-dialog");
		await expect(dialog).toBeVisible();
		expect(await dialog.evaluate((el) => el.matches(":modal"))).toBe(true);

		const box = await dialog.boundingBox();
		expect(box).not.toBeNull();
		if (box) {
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.y).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
			expect(box.y + box.height).toBeLessThanOrEqual(size.height + 0.5);
			expect(
				Math.abs(box.x + box.width / 2 - size.width / 2),
			).toBeLessThanOrEqual(2);
		}

		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);

		await accountBtn.click();
		await expect(dialog).toBeVisible();
		await page.mouse.click(5, 5);
		await expect(dialog).toHaveCount(0);
	}
});

test("board keeps non-overlapping islands across viewports and ShortcutsDialog uses native modal Escape rules", async ({
	page,
}) => {
	await openBoard(page);

	for (const size of [
		{ width: 768, height: 1024 },
		{ width: 375, height: 812 },
	]) {
		await page.setViewportSize(size);
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow).toBe(false);
		// polled: the bar and the tools change their layout on the resize one after the other
		await expect
			.poll(async () => {
				const topbar = await page.locator(".topbar").boundingBox();
				const toolbar = await page.locator(".toolbar").boundingBox();
				return !!topbar && !!toolbar && !intersects(topbar, toolbar);
			})
			.toBe(true);
	}

	await page.setViewportSize({ width: 768, height: 1024 });
	await page.locator("[aria-label='board menu']").click();
	await page.getByText("Skróty klawiszowe").click();

	const dialog = page.locator("dialog.shortcuts-dialog");
	await expect(dialog).toBeVisible();
	expect(await dialog.evaluate((el) => el.matches(":modal"))).toBe(true);

	const penBtn = dialog
		.locator(".shortcut-row", { hasText: "Pióro" })
		.locator("button");
	await penBtn.click();
	await expect(penBtn).toContainText("Naciśnij klawisz");
	await page.keyboard.press("Escape");
	await expect(penBtn).not.toContainText("Naciśnij klawisz");
	await expect(dialog).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);

	await page.locator("[aria-label='board menu']").click();
	await page.getByText("Skróty klawiszowe").click();
	await expect(dialog).toBeVisible();
	await page.mouse.click(5, 5);
	await expect(dialog).toHaveCount(0);
});
