import { expect, type Page, test } from "@playwright/test";
import { fingers, openBoard } from "./helpers";

/** One pointer event of the given type dispatched on the board, as a pen, finger or mouse sends it. */
const fire = (
	page: Page,
	type: string,
	x: number,
	y: number,
	{ pointerType = "pen", down = false } = {},
) =>
	page.evaluate(
		([type, x, y, pointerType, down]) => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			live.setPointerCapture = () => {}; // only a real pointer can take it
			live.dispatchEvent(
				new PointerEvent(type as string, {
					bubbles: true,
					cancelable: true,
					pointerId: pointerType === "mouse" ? 1 : 7,
					pointerType: pointerType as string,
					isPrimary: true,
					clientX: x as number,
					clientY: y as number,
					pressure: down ? 0.5 : 0,
					button: type === "pointermove" ? -1 : 0,
					buttons: down ? 1 : 0,
				}),
			);
		},
		[type, x, y, pointerType, down] as const,
	);

const mark = (page: Page) => page.locator(".pen-cursor");
const liveCursor = (page: Page) =>
	page.evaluate(
		() => (document.querySelector("canvas#live") as HTMLElement).style.cursor,
	);

/** The point of the page that sits under the pen: the mark's corner plus the picture's hotspot. */
async function markBox(page: Page) {
	const box = await mark(page).boundingBox();
	if (!box) throw new Error("the pen cursor is not shown");
	return box;
}

test("a hovering pen shows the tool's cursor under its tip, and the browser's is off (R-129)", async ({
	page,
}) => {
	await openBoard(page);
	await page.keyboard.press("KeyF");
	await expect(mark(page)).toBeHidden();

	await fire(page, "pointermove", 300, 320);
	await expect(mark(page)).toBeVisible();
	// The pencil's tip (its hotspot, 3 px from the left and 21 px from the top) is at the pen
	let box = await markBox(page);
	expect(box.x).toBeCloseTo(300 - 3, 0);
	expect(box.y).toBeCloseTo(320 - 21, 0);
	expect(await liveCursor(page)).toBe("none");

	// It follows the pen
	await fire(page, "pointermove", 400, 360);
	box = await markBox(page);
	expect(box.x).toBeCloseTo(400 - 3, 0);
	expect(box.y).toBeCloseTo(360 - 21, 0);
});

test("the cursor stays under the pen while it writes and while it erases (R-129)", async ({
	page,
}) => {
	await openBoard(page);
	await page.keyboard.press("KeyF");
	await fire(page, "pointerdown", 300, 300, { down: true });
	await fire(page, "pointermove", 360, 330, { down: true });
	await expect(mark(page)).toBeVisible();
	let box = await markBox(page);
	expect(box.x).toBeCloseTo(360 - 3, 0);
	expect(box.y).toBeCloseTo(330 - 21, 0);
	await fire(page, "pointerup", 360, 330);

	// The eraser: a ring as big as the eraser, its middle under the pen, so it shows what it erases
	await page.keyboard.press("KeyE");
	await expect(page.locator("[aria-label='eraser']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await fire(page, "pointerdown", 320, 310, { down: true });
	await fire(page, "pointermove", 340, 315, { down: true });
	await expect(mark(page)).toHaveAttribute("src", /circle/);
	box = await markBox(page);
	expect(box.width).toBeCloseTo(22, 0);
	expect(box.x + box.width / 2).toBeCloseTo(340, 0);
	expect(box.y + box.height / 2).toBeCloseTo(315, 0);
	await fire(page, "pointerup", 340, 315);
});

test("the pen cursor goes when the pen leaves or a mouse moves, not for a palm by the pen (R-129)", async ({
	page,
}) => {
	await openBoard(page);
	await page.keyboard.press("KeyF");

	await fire(page, "pointermove", 300, 300);
	await expect(mark(page)).toBeVisible();
	await fire(page, "pointerleave", 300, 300);
	await expect(mark(page)).toBeHidden();

	// A hand resting on the screen while the pen writes is a palm: the cursor stays (N-010)
	await fire(page, "pointerdown", 300, 300, { down: true });
	await fingers(page, [[500, 500]], [[510, 505]]);
	await fire(page, "pointermove", 310, 305, { down: true });
	await expect(mark(page)).toBeVisible();
	await fire(page, "pointerup", 310, 305);
	await expect(mark(page)).toBeVisible(); // still hovering

	await fire(page, "pointermove", 320, 320, { pointerType: "mouse" });
	await expect(mark(page)).toBeHidden();
	// A mouse gets the browser's cursor back: the pencil drawn as a cursor image
	expect(await liveCursor(page)).toMatch(/^url\("data:image\/svg\+xml/);
});

test("on a PC the system draws the cursor, also for a pen: nothing is drawn by the board (R-129)", async ({
	browser,
}) => {
	const ctx = await browser.newContext({
		viewport: { width: 1200, height: 800 },
		hasTouch: false,
		isMobile: false,
	});
	const page = await ctx.newPage();
	await openBoard(page);
	await page.keyboard.press("KeyF");
	await fire(page, "pointermove", 300, 300);
	await fire(page, "pointerdown", 300, 300, { down: true });
	await fire(page, "pointermove", 340, 320, { down: true });
	await expect(mark(page)).toBeHidden();
	expect(await liveCursor(page)).toMatch(/^url\("data:image\/svg\+xml/);
	await fire(page, "pointerup", 340, 320);
	await ctx.close();
});
