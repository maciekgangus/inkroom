import { expect, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

/** Another person's cursor sits on the board, so it moves with the content while the view is panned. */
test("another person's cursor follows the board at every step of a pan", async ({
	browser,
}) => {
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
	await b.mouse.move(400, 400);
	await b.mouse.move(420, 410);
	const cursor = a.locator(".cursor").first();
	const at = () => cursor.evaluate((el) => (el as HTMLElement).style.transform);
	await expect.poll(at).toBe("translate(420px, 410px)");

	const pan = async (button: "left" | "middle", tool?: string) => {
		if (tool) await a.keyboard.press(tool);
		await a.mouse.move(600, 600);
		await a.mouse.down({ button });
		for (let i = 1; i <= 5; i++) {
			await a.mouse.move(600 + i * 20, 600 + i * 10);
			// Right after each move, long before the view settles: the cursor is already there.
			await expect
				.poll(at, { timeout: 100 })
				.toBe(
					`translate(${420 + i * 20 + panned[0]}px, ${410 + i * 10 + panned[1]}px)`,
				);
		}
		// The hand stops before letting go, so the view does not glide on (R-143).
		await a.waitForTimeout(150);
		await a.mouse.up({ button });
		panned[0] += 100;
		panned[1] += 50;
	};
	const panned = [0, 0];
	await pan("left", "m"); // the hand tool
	await pan("middle"); // the middle button
	await ctx.close();
});

test("the tile of the selection steps aside while the view is panned and comes back after", async ({
	page,
}) => {
	const { openBoard, pen } = await import("./helpers");
	await openBoard(page);
	await pen(page, [200, 500], [500, 500]);
	await page.keyboard.press("Escape");
	await page.mouse.click(350, 500);
	await expect(page.locator(".panel-tile")).toBeVisible();
	await page.keyboard.press("m");
	await page.mouse.move(600, 600);
	await page.mouse.down();
	await page.mouse.move(650, 620, { steps: 4 });
	await expect(page.locator(".panel-tile")).toHaveCount(0, { timeout: 150 });
	await page.mouse.move(700, 640, { steps: 4 });
	await page.mouse.up();
	await expect(page.locator(".panel-tile")).toBeVisible();
});

/** Let go in motion, the view glides on and slows down; a hand stopped first stays put (R-143). */
test("a pan let go in motion glides on and stops", async ({ browser }) => {
	const ctx = await browser.newContext({
		viewport: { width: 1200, height: 800 },
	});
	await ctx.request.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await ctx.request.post("/api/boards", { data: { name: "g" } })
	).json();
	const a = await ctx.newPage();
	const b = await ctx.newPage();
	for (const p of [a, b]) {
		await p.goto(`/b/${board.id}`);
		await p.waitForSelector(".participants");
	}
	// The other person's cursor stands on the board, so where it shows tells where the view is.
	await b.mouse.move(400, 400);
	await b.mouse.move(420, 410);
	const cursor = a.locator(".cursor").first();
	const x = async () =>
		Number(
			/translate\((-?[\d.]+)px/.exec(
				await cursor.evaluate((el) => (el as HTMLElement).style.transform),
			)?.[1],
		);
	await expect.poll(x).toBe(420);

	await a.keyboard.press("m"); // the hand tool
	// A quick flick, 20 px a frame for 10 frames, let go in motion. Timed in the page: through
	// DevTools a busy machine can hold the release back long enough to read as a hand that stopped.
	await a.evaluate(async () => {
		const live = document.querySelector("canvas#live") as HTMLCanvasElement;
		live.setPointerCapture = () => {};
		const fire = (type: string, x: number, buttons: number) =>
			live.dispatchEvent(
				new PointerEvent(type, {
					bubbles: true,
					cancelable: true,
					pointerId: 7,
					pointerType: "mouse",
					isPrimary: true,
					clientX: x,
					clientY: 600,
					button: 0,
					buttons,
				}),
			);
		fire("pointerdown", 300, 1);
		for (let i = 1; i <= 10; i++) {
			await new Promise((r) => setTimeout(r, 16));
			fire("pointermove", 300 + i * 20, 1);
		}
		fire("pointerup", 500, 0);
	});
	// Moved by exactly the hand, the cursor would stand at 620; it glides on past that, then rests.
	await expect.poll(x).toBeGreaterThan(640);
	let last = await x();
	await expect
		.poll(async () => {
			const now = await x();
			const still = now === last;
			last = now;
			return still;
		})
		.toBe(true);
	expect(last).toBeLessThan(620 + 2000);
	await ctx.close();
});
