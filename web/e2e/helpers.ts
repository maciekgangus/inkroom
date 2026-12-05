import { expect, type Page } from "@playwright/test";

/** The account the e2e server is started with (SEED_USER_EMAIL and SEED_USER_PASSWORD). */
export const E2E_LOGIN = {
	login: "e2e@example.test",
	password: "e2e-pass-12345",
};

/** Logs in the seeded account, makes a board and opens it; the page is then ready to draw on. */
export async function openBoard(page: Page): Promise<void> {
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await req.post("/api/boards", { data: { name: "iPad" } })
	).json();
	await page.goto(`/b/${board.id}`);
	await page.waitForSelector(".topbar");
	// The list of people comes right after the board's saved state: from then on what is drawn
	// stays (a stroke drawn before it is replaced by the saved state when that arrives).
	await page.waitForSelector(".participants");
}

/** How many pixels of the board canvas (the committed layer) are painted. */
export const ink = (page: Page) =>
	page.evaluate(() => {
		const c = document.querySelector<HTMLCanvasElement>("canvas#board");
		const ctx = c?.getContext("2d");
		if (!c || !ctx) return 0;
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let painted = 0;
		for (let i = 3; i < d.length; i += 4) if (d[i]) painted++;
		return painted;
	});

/** The painted pixels of the board canvas inside a rectangle given in screen (CSS) pixels. */
export const inkIn = (page: Page, x: number, y: number, w: number, h: number) =>
	page.evaluate(
		([x, y, w, h]) => {
			const c = document.querySelector<HTMLCanvasElement>("canvas#board");
			const ctx = c?.getContext("2d");
			if (!c || !ctx) return 0;
			// The board layer is larger than the window and starts beyond its corner (R-074).
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const d = ctx.getImageData(
				(x - r.left) * k,
				(y - r.top) * k,
				w * k,
				h * k,
			).data;
			let painted = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i]) painted++;
			return painted;
		},
		[x, y, w, h],
	);

type Pt = [number, number];
const STEPS = 10;
const lerp = (a: Pt, b: Pt, t: number): Pt => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
];

const isChromium = (page: Page) =>
	page.context().browser()?.browserType().name() === "chromium";

/**
 * Chromium takes real input events through the DevTools protocol; WebKit has no such thing for
 * pens and several fingers, so there (and for a flick) the same pointer events are dispatched on the board itself
 * (with pointer capture, which only a real pointer can take, switched off).
 */
async function pointers(
	page: Page,
	pointerType: "pen" | "touch",
	from: Pt[],
	to: Pt[],
	flick = false,
): Promise<void> {
	// Unless it is a flick, the hand stops before it lets go, so the view does not glide (R-143).
	const rest = flick ? 0 : 100;
	// A flick is timed in the page itself: through DevTools a busy machine can hold the lift back
	// long enough to read as a hand that stopped.
	if (isChromium(page) && !flick) {
		const cdp = await page.context().newCDPSession(page);
		const at = (t: number) =>
			from.map((f, id) => {
				const [x, y] = lerp(f, to[id], t);
				return { x, y, id };
			});
		if (pointerType === "touch") {
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: at(0),
			});
			for (let i = 1; i <= STEPS; i++)
				await cdp.send("Input.dispatchTouchEvent", {
					type: "touchMove",
					touchPoints: at(i / STEPS),
				});
			if (rest) await page.waitForTimeout(rest);
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchEnd",
				touchPoints: [],
			});
		} else {
			const send = (type: string, [x, y]: Pt) =>
				cdp.send("Input.dispatchMouseEvent", {
					type,
					x,
					y,
					button: "left",
					buttons: type === "mouseReleased" ? 0 : 1,
					clickCount: 1,
					pointerType: "pen",
					force: 0.5,
				});
			await send("mousePressed", from[0]);
			for (let i = 1; i <= STEPS; i++)
				await send("mouseMoved", lerp(from[0], to[0], i / STEPS));
			await send("mouseReleased", to[0]);
		}
		await cdp.detach();
		return;
	}
	await page.evaluate(
		async ({ pointerType, from, to, steps, rest }) => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			live.setPointerCapture = () => {};
			const fire = (
				type: string,
				id: number,
				x: number,
				y: number,
				down: boolean,
			) =>
				live.dispatchEvent(
					new PointerEvent(type, {
						bubbles: true,
						cancelable: true,
						pointerId: id + 1,
						pointerType,
						isPrimary: id === 0,
						clientX: x,
						clientY: y,
						pressure: down ? 0.5 : 0,
						button: 0,
						buttons: down ? 1 : 0,
					}),
				);
			const at = (id: number, t: number): [number, number] => [
				from[id][0] + (to[id][0] - from[id][0]) * t,
				from[id][1] + (to[id][1] - from[id][1]) * t,
			];
			// One frame between the events, as a real hand and a real screen have.
			const frame = () => new Promise((r) => setTimeout(r, 16));
			from.forEach((_, id) => {
				fire("pointerdown", id, ...at(id, 0), true);
			});
			await frame();
			for (let i = 1; i <= steps; i++) {
				from.forEach((_, id) => {
					fire("pointermove", id, ...at(id, i / steps), true);
				});
				await frame();
			}
			await new Promise((r) => setTimeout(r, rest));
			from.forEach((_, id) => {
				fire("pointerup", id, ...at(id, 1), false);
			});
		},
		{ pointerType, from, to, steps: STEPS, rest },
	);
}

/** An Apple Pencil stroke: pointer events of type pen, with pressure. */
export const pen = (page: Page, from: Pt, to: Pt) =>
	pointers(page, "pen", [from], [to]);

/**
 * One or more fingers moving together from `from` to `to` (one point per finger). They stop
 * before lifting, unless `flick`: then they lift in motion and the view glides on (R-143).
 */
export const fingers = (page: Page, from: Pt[], to: Pt[], flick = false) =>
	pointers(page, "touch", from, to, flick);

/**
 * How many dark pixels the board canvas has: a coordinate plane is an opaque sheet, so painted
 * pixels cannot tell a stroke on it from the sheet; dark ones can (light theme, black ink).
 */
export const darkInk = (page: Page) =>
	page.evaluate(() => {
		const c = document.querySelector<HTMLCanvasElement>("canvas#board");
		const ctx = c?.getContext("2d");
		if (!c || !ctx) return 0;
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let dark = 0;
		for (let i = 0; i < d.length; i += 4)
			if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100 && d[i + 3] > 200)
				dark++;
		return dark;
	});

/** Count painted pixels on `canvas#bg` inside a CSS pixel rectangle. */
export const bgInkIn = (
	page: Page,
	x: number,
	y: number,
	w: number,
	h: number,
) =>
	page.evaluate(
		([x, y, w, h]) => {
			const c = document.querySelector<HTMLCanvasElement>("canvas#bg");
			const ctx = c?.getContext("2d");
			if (!c || !ctx || c.width === 0 || c.height === 0) return 0;
			const r = c.getBoundingClientRect();
			if (r.width === 0 || r.height === 0) return 0;
			const kx = c.width / r.width;
			const ky = c.height / r.height;
			const d = ctx.getImageData(
				Math.max(0, Math.floor((x - r.left) * kx)),
				Math.max(0, Math.floor((y - r.top) * ky)),
				Math.max(1, Math.floor(w * kx)),
				Math.max(1, Math.floor(h * ky)),
			).data;
			let painted = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i]) painted++;
			return painted;
		},
		[x, y, w, h],
	);

/** Assert all 4 corners of the viewport on `canvas#bg` contain painted pattern pixels. */
export async function expectFullScreenBg(page: Page): Promise<void> {
	const { w, h } = await page.evaluate(() => ({
		w: window.innerWidth,
		h: window.innerHeight,
	}));
	const box = 96;
	const corners: [number, number][] = [
		[4, 4],
		[w - box - 4, 4],
		[4, h - box - 4],
		[w - box - 4, h - box - 4],
	];
	for (const [cx, cy] of corners) {
		await expect.poll(() => bgInkIn(page, cx, cy, box, box)).toBeGreaterThan(0);
	}
}

/** Picks a theme from the list behind the theme button. */
export async function pickTheme(page: Page, name: string): Promise<void> {
	await page.locator("[aria-label='toggle theme']").click();
	await page.getByRole("menuitemradio", { name, exact: true }).click();
}
