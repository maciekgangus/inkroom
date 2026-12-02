import { expect, type Page, test } from "@playwright/test";
import { darkInk, E2E_LOGIN, openBoard, pen } from "./helpers";

/** Asserts that an element is fully inside the viewport. */
async function onScreen(page: Page, sel: string) {
	const { width: vw, height: vh } = page.viewportSize() ?? {
		width: 0,
		height: 0,
	};
	const box = await page.locator(sel).first().boundingBox();
	expect(box, sel).not.toBeNull();
	expect(box?.x, sel).toBeGreaterThanOrEqual(0);
	expect(box?.y, sel).toBeGreaterThanOrEqual(0);
	expect((box?.x ?? 0) + (box?.width ?? 0), sel).toBeLessThanOrEqual(vw);
	expect((box?.y ?? 0) + (box?.height ?? 0), sel).toBeLessThanOrEqual(vh);
}

/** Reads RGBA stats inside a screen rectangle of canvas#board. */
const sampleRect = (page: Page, x: number, y: number, w: number, h: number) =>
	page.evaluate(
		([x, y, w, h]) => {
			const c = document.querySelector<HTMLCanvasElement>("canvas#board");
			const ctx = c?.getContext("2d");
			if (!c || !ctx)
				return { translucentYellow: 0, opaqueDark: 0, totalPainted: 0 };
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const d = ctx.getImageData(
				(x - r.left) * k,
				(y - r.top) * k,
				w * k,
				h * k,
			).data;
			let translucentYellow = 0;
			let opaqueDark = 0;
			let totalPainted = 0;
			for (let i = 0; i < d.length; i += 4) {
				const a = d[i + 3];
				if (a === 0) continue;
				totalPainted++;
				if (
					a > 40 &&
					a < 160 &&
					d[i] > 180 &&
					d[i + 1] > 150 &&
					d[i + 2] < 120
				) {
					translucentYellow++;
				}
				if (a > 200 && d[i] < 140 && d[i + 1] < 140 && d[i + 2] < 140) {
					opaqueDark++;
				}
			}
			return { translucentYellow, opaqueDark, totalPainted };
		},
		[x, y, w, h],
	);

test("pen menu opens cleanly inside the viewport with Pióro, Zakreślacz and Wskaźnik (R-131)", async ({
	page,
}) => {
	await openBoard(page);
	await page.locator("[aria-label='pen']").tap();
	await expect(page.locator(".pen-list")).toBeVisible();
	await onScreen(page, ".pen-list");
	const menuBox = await page.locator(".pen-list").boundingBox();
	expect(menuBox).not.toBeNull();
	const items = page.locator(".pen-list button");
	await expect(items).toHaveCount(3);
	for (let i = 0; i < 3; i++) {
		const btn = items.nth(i);
		const btnBox = await btn.boundingBox();
		expect(btnBox, `menu button ${i}`).not.toBeNull();
		expect(btnBox?.width ?? 0, `menu button ${i} width`).toBeGreaterThanOrEqual(
			(menuBox?.width ?? 0) - 20,
		);
		expect(
			btnBox?.height ?? 0,
			`menu button ${i} height`,
		).toBeGreaterThanOrEqual(38);
		const svgBox = await btn.locator("svg").boundingBox();
		expect(svgBox, `menu icon ${i}`).not.toBeNull();
		expect(svgBox?.width ?? 0, `menu icon ${i} width`).toBeGreaterThanOrEqual(
			16,
		);
		expect(svgBox?.height ?? 0, `menu icon ${i} height`).toBeGreaterThanOrEqual(
			16,
		);
	}
	await expect(page.locator("[aria-label='pen mode pen']")).toContainText(
		"Pióro",
	);
	await expect(
		page.locator("[aria-label='pen mode highlighter']"),
	).toContainText("Zakreślacz");
	await expect(page.locator("[aria-label='pen mode laser']")).toContainText(
		"Wskaźnik",
	);
});

test("highlighter draws translucent yellow over black ink in light and dark mode, and restores pen on switch back (R-131)", async ({
	page,
}) => {
	await openBoard(page);
	await pen(page, [200, 400], [500, 400]);
	await expect.poll(() => darkInk(page)).toBeGreaterThan(0);

	// Switch to Zakreślacz from the pen dropdown
	await page.locator("[aria-label='pen']").tap();
	await page.locator("[aria-label='pen mode highlighter']").tap();
	await expect(page.locator("[aria-label='highlighter']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	// Highlight vertically across the black pen stroke
	await pen(page, [350, 340], [350, 460]);
	await expect
		.poll(
			async () => (await sampleRect(page, 330, 345, 40, 35)).translucentYellow,
		)
		.toBeGreaterThan(20);

	// The underlying black stroke at the crossing remains visible (not overwritten by opaque yellow)
	const crossing = await sampleRect(page, 335, 392, 30, 16);
	expect(crossing.opaqueDark).toBeGreaterThan(0);

	// Dark mode keeps yellow highlighter visible on canvas#board
	await page.locator("[aria-label='toggle theme']").click();
	await expect
		.poll(
			async () => (await sampleRect(page, 330, 345, 40, 35)).translucentYellow,
		)
		.toBeGreaterThan(20);
	await page.locator("[aria-label='toggle theme']").click();

	// Switching back to Pióro restores opaque black ink
	await page.locator("[aria-label='highlighter']").tap();
	await page.locator("[aria-label='pen mode pen']").tap();
	await expect(page.locator("[aria-label='pen']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await pen(page, [200, 540], [500, 540]);
	await expect
		.poll(async () => (await sampleRect(page, 250, 530, 200, 20)).opaqueDark)
		.toBeGreaterThan(20);
});

test("shortcuts H, 1-3, F, P work and reload restores Zakreślacz instead of Wskaźnik (R-131)", async ({
	browser,
	baseURL,
}) => {
	const host = await browser.newContext({
		baseURL,
		viewport: { width: 1600, height: 900 },
		hasTouch: false,
		isMobile: false,
	});
	await host.request.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await host.request.post("/api/boards", { data: { name: "highlighter" } })
	).json();
	await host.close();

	// Use an isolated guest context so parallel shortcut tests on E2E_LOGIN cannot interfere.
	const ctx = await browser.newContext({
		baseURL,
		viewport: { width: 1600, height: 900 },
		hasTouch: false,
		isMobile: false,
	});
	const page = await ctx.newPage();
	await page.goto(`/b/${board.id}`);
	await page.fill('input[name="name"]', "Uczen");
	await page.press('input[name="name"]', "Enter");
	await page.waitForSelector(".participants");

	await page.keyboard.press("KeyH");
	await expect(page.locator("[aria-label='highlighter']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.locator("[aria-label='color #facc15']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	await page.keyboard.press("Digit2");
	await expect(page.locator("[aria-label='color #4ade80']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	await page.reload();
	await page.waitForSelector(".participants");
	await expect(page.locator("[aria-label='highlighter']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.locator("[aria-label='color #4ade80']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	await page.keyboard.press("KeyP");
	await expect(page.locator("[aria-label='laser']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	// Reloading from laser returns to highlighter, never laser
	await page.reload();
	await page.waitForSelector(".participants");
	await expect(page.locator("[aria-label='highlighter']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	await page.keyboard.press("KeyF");
	await expect(page.locator("[aria-label='pen']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.locator("[aria-label='color #111111']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	await ctx.close();
});

test("tablet pen cursor shows the highlighter icon under the tip when Zakreślacz is active (R-129, R-131)", async ({
	page,
}) => {
	await openBoard(page);
	await page.locator("[aria-label='pen']").tap();
	await page.locator("[aria-label='pen mode highlighter']").tap();

	await page.evaluate(() => {
		const live = document.querySelector("canvas#live") as HTMLCanvasElement;
		live.setPointerCapture = () => {};
		live.dispatchEvent(
			new PointerEvent("pointermove", {
				bubbles: true,
				cancelable: true,
				pointerId: 7,
				pointerType: "pen",
				isPrimary: true,
				clientX: 300,
				clientY: 320,
				pressure: 0,
				button: -1,
				buttons: 0,
			}),
		);
	});

	const mark = page.locator(".pen-cursor");
	await expect(mark).toBeVisible();
	await expect(mark).toHaveAttribute("src", /M9%2011l-6%206v3h9l3-3/);
	const box = await mark.boundingBox();
	expect(box).not.toBeNull();
	expect(box?.x).toBeCloseTo(300 - 3, 0);
	expect(box?.y).toBeCloseTo(320 - 20, 0);
	const cursor = await page.evaluate(
		() => (document.querySelector("canvas#live") as HTMLElement).style.cursor,
	);
	expect(cursor).toBe("none");
});

test("highlighter defaults to 30/50/90 px presets and fractional width snaps and fits inside the input (R-031, R-038, R-131)", async ({
	browser,
	baseURL,
}) => {
	const host = await browser.newContext({
		baseURL,
		viewport: { width: 1600, height: 900 },
		hasTouch: false,
		isMobile: false,
	});
	await host.request.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await host.request.post("/api/boards", { data: { name: "hl-decimals" } })
	).json();
	await host.close();

	const ctx = await browser.newContext({
		baseURL,
		viewport: { width: 1600, height: 900 },
		hasTouch: false,
		isMobile: false,
	});
	const page = await ctx.newPage();
	await page.goto(`/b/${board.id}`);
	await page.fill('input[name="name"]', "Uczen");
	await page.press('input[name="name"]', "Enter");
	await page.waitForSelector(".participants");

	await page.keyboard.press("KeyH");
	await expect(page.locator("[aria-label='size 15']")).toBeVisible();
	await expect(page.locator("[aria-label='size 25']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.locator("[aria-label='size 45']")).toBeVisible();

	await page.locator("[aria-label='stroke settings']").click();
	const field = page.locator("[aria-label='stroke width value']");
	await expect(field).toHaveValue("50");

	// Typing a Polish decimal fraction snaps to tenths (0.1) and fits cleanly inside the field.
	await field.click();
	await field.fill("99,94");
	await field.press("Enter");
	await expect(field).toHaveValue("99.9");
	const fits = await field.evaluate(
		(el) => (el as HTMLInputElement).scrollWidth <= el.clientWidth,
	);
	expect(fits).toBe(true);

	await ctx.close();
});
