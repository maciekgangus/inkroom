import { type Browser, expect, type Page, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

/** One board open twice: `a` moves its pointer, `b` looks at the cursor of `a`. */
async function twoPeople(browser: Browser): Promise<[Page, Page]> {
	const ctx = await browser.newContext({
		viewport: { width: 1200, height: 800 },
	});
	await ctx.request.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await ctx.request.post("/api/boards", { data: { name: "c" } })
	).json();
	const a = await ctx.newPage();
	const b = await ctx.newPage();
	for (const p of [a, b]) {
		await p.goto(`/b/${board.id}`);
		await p.waitForSelector(".participants");
	}
	return [a, b];
}

const fire = (page: Page, type: string, pointerType: string, down = false) =>
	page.evaluate(
		([type, pointerType, down]) => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			live.setPointerCapture = () => {}; // only a real pointer can take it
			live.dispatchEvent(
				new PointerEvent(type as string, {
					bubbles: true,
					cancelable: true,
					pointerId: 7,
					pointerType: pointerType as string,
					isPrimary: true,
					clientX: 400,
					clientY: 400,
					pressure: down ? 0.5 : 0,
					button: type === "pointermove" ? -1 : 0,
					buttons: down ? 1 : 0,
				}),
			);
		},
		[type, pointerType, down] as const,
	);

test("a lifted pen leaves its cursor on the others' screens (R-013)", async ({
	browser,
}) => {
	const [a, b] = await twoPeople(browser);
	await fire(a, "pointerdown", "pen", true);
	await fire(a, "pointermove", "pen", true);
	await expect(b.locator(".cursor")).toHaveCount(1);
	// A pen without hover: the browser says it left right after it is lifted.
	await fire(a, "pointerup", "pen");
	await fire(a, "pointerleave", "pen");
	await b.waitForTimeout(500);
	await expect(b.locator(".cursor")).toHaveCount(1);
});

test("a mouse that leaves the board takes its cursor along (R-013)", async ({
	browser,
}) => {
	const [a, b] = await twoPeople(browser);
	await fire(a, "pointermove", "mouse");
	await expect(b.locator(".cursor")).toHaveCount(1);
	await fire(a, "pointerleave", "mouse");
	await expect(b.locator(".cursor")).toHaveCount(0);
});

test("a page put away hides its cursor (R-013)", async ({ browser }) => {
	const [a, b] = await twoPeople(browser);
	await fire(a, "pointermove", "pen");
	await expect(b.locator(".cursor")).toHaveCount(1);
	await a.evaluate(() => {
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			get: () => "hidden",
		});
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await expect(b.locator(".cursor")).toHaveCount(0);
});
