import { expect, type Page, test } from "@playwright/test";
import { E2E_LOGIN, openBoard, pen } from "./helpers";

/** What lies under the middle of the screen: the loader catches the pen while the board loads. */
const underMiddle = (page: Page) =>
	page.evaluate(() => {
		const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
		return el?.closest(".board-loader") ? "loader" : (el?.id ?? el?.tagName);
	});

/**
 * R-144: from opening a board until its first picture shows there is a spinner with the words and
 * the share that came; it catches the pen until the board is on, says when it connects again, and
 * goes once the board is drawn.
 */
test("a board shows a loader with its share while it loads, and lets the pen through once it shows", async ({
	page,
	browser,
}) => {
	// A board with something on it, so the server says how many elements come.
	await openBoard(page);
	await pen(page, [300, 300], [500, 400]);
	await pen(page, [300, 450], [500, 550]);
	const url = page.url();

	const ctx = await browser.newContext({
		viewport: { width: 1200, height: 800 },
	});
	await ctx.request.post("/api/login", { data: E2E_LOGIN });
	const viewer = await ctx.newPage();
	let connections = 0;
	let release: () => void = () => {};
	const released = new Promise<void>((r) => {
		release = r;
	});
	await viewer.routeWebSocket(/\/ws\//, (ws) => {
		const server = ws.connectToServer();
		const nth = ++connections;
		server.onMessage((m) => {
			const text = typeof m === "string" ? m : "";
			// The first connection drops as the board starts coming; the second holds its end back.
			if (nth === 1 && text.includes('"t":"snapshot_start"')) {
				ws.close();
				return;
			}
			if (text.includes('"t":"snapshot_end"')) {
				void released.then(() => ws.send(m));
				return;
			}
			ws.send(m);
		});
		ws.onMessage((m) => server.send(m));
	});
	await viewer.goto(url);
	const loader = viewer.locator(".board-loader");
	await expect(loader).toBeVisible();
	await expect(loader).toContainText("Łączenie ponownie…");
	// Connected again: the elements came, the end is held back, so the board is not on yet.
	await expect(loader).toContainText("Wczytywanie tablicy…");
	await expect(loader).toContainText("100%");
	await expect(viewer.locator(".board-loader-spinner")).toBeVisible();
	expect(await underMiddle(viewer)).toBe("loader"); // the pen is caught

	release();
	await expect(loader).toHaveCount(0);
	expect(await underMiddle(viewer)).toBe("live"); // the pen reaches the board
	await ctx.close();
});
