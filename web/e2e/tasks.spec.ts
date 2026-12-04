import { expect, test } from "@playwright/test";
import { openBoard, pen } from "./helpers";

/** Tasks on a board (R-150) with the pen and a finger on an iPad. */
test("a task is made, grows as the pen writes near it, and is ungrouped from its number", async ({
	page,
}) => {
	await openBoard(page);
	await page.locator("[aria-label='pen']").tap();
	await pen(page, [200, 250], [360, 250]);

	await page.locator("[aria-label='select']").tap();
	await page.mouse.click(280, 250);
	const bar = page.locator(".task-bar");
	await bar.getByRole("button", { name: "Nowe zadanie" }).tap();
	const chip = page.getByRole("button", { name: "Zadanie 1" });
	await expect(chip).toBeVisible();
	const frame = page.locator(".task-frame");
	const first = await frame.boundingBox();

	// Written just below: it joins. Written far below: it stays loose.
	await page.locator("[aria-label='pen']").tap();
	await expect(frame).toHaveCount(0);
	await pen(page, [200, 285], [320, 285]);
	await expect(frame).toBeVisible(); // framed for a moment, to say it joined
	await pen(page, [200, 600], [320, 600]);
	await expect(frame).toHaveCount(0);

	await page.locator("[aria-label='select']").tap();
	await expect(frame).toHaveCount(0);
	await chip.tap();
	const grown = await frame.boundingBox();
	expect(grown?.height ?? 0).toBeGreaterThan((first?.height ?? 0) + 25);
	expect(grown?.height ?? 999).toBeLessThan(200);

	// The number sits clear of the selection's corner handle, and the bar of the window's edges.
	const view = page.viewportSize() ?? { width: 0, height: 0 };
	const at = await bar.boundingBox();
	expect(at?.x ?? -1).toBeGreaterThanOrEqual(0);
	expect((at?.x ?? 0) + (at?.width ?? 999)).toBeLessThanOrEqual(view.width);

	await bar.getByRole("button", { name: "Rozgrupuj" }).tap();
	await expect(chip).toHaveCount(0);
	await expect(bar.getByRole("button", { name: "Nowe zadanie" })).toBeVisible();
});

test("while the pen tool is on, the number lets the pen write through it", async ({
	page,
}) => {
	await openBoard(page);
	await page.locator("[aria-label='pen']").tap();
	await pen(page, [200, 250], [360, 250]);
	await page.locator("[aria-label='select']").tap();
	await page.mouse.click(280, 250);
	await page.getByRole("button", { name: "Nowe zadanie" }).tap();
	const chip = page.getByRole("button", { name: "Zadanie 1" });
	const at = await chip.boundingBox();
	await page.locator("[aria-label='pen']").tap();
	const under = await page.evaluate(
		([x, y]) => document.elementFromPoint(x, y)?.id,
		[(at?.x ?? 0) + 18, (at?.y ?? 0) + 18],
	);
	expect(under).toBe("live"); // the board takes the pen, not the number
});

test("the frame and the number go with a task while it is being dragged", async ({
	page,
}) => {
	await openBoard(page);
	await page.locator("[aria-label='pen']").tap();
	await pen(page, [200, 250], [360, 250]);
	await page.locator("[aria-label='select']").tap();
	await page.mouse.click(280, 250);
	await page.getByRole("button", { name: "Nowe zadanie" }).tap();
	const frame = page.locator(".task-frame");
	const chip = page.getByRole("button", { name: "Zadanie 1" });
	const was = await frame.boundingBox();
	const wasChip = await chip.boundingBox();

	await page.mouse.move(280, 250);
	await page.mouse.down();
	await page.mouse.move(340, 450, { steps: 8 });
	// Still held: both have gone as far as the hand.
	const went = async (box: typeof was, now: typeof frame) => {
		const at = await now.boundingBox();
		return [
			Math.round((at?.x ?? 0) - (box?.x ?? 0)),
			Math.round((at?.y ?? 0) - (box?.y ?? 0)),
		];
	};
	await expect.poll(() => went(was, frame)).toEqual([60, 200]);
	await expect.poll(() => went(wasChip, chip)).toEqual([60, 200]);
	await page.mouse.up();
	await expect.poll(() => went(was, frame)).toEqual([60, 200]);
});
