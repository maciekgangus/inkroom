import { type Browser, expect, type Page, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

// A shape being dragged is seen by the others as it is drawn, and in the player of a recording
// (R-141, ADR 0047).

/** Painted pixels of a layer (`live` or `board`) inside a rectangle in screen (CSS) pixels. */
const paintedIn = (
	page: Page,
	layer: "live" | "board",
	[x, y, w, h]: [number, number, number, number],
) =>
	page.evaluate(
		([sel, x, y, w, h]) => {
			const c = document.querySelector<HTMLCanvasElement>(`canvas#${sel}`);
			const ctx = c?.getContext("2d");
			if (!c || !ctx) return 0;
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const d = ctx.getImageData(
				(x - r.left) * k,
				(y - r.top) * k,
				w * k,
				h * k,
			).data;
			let n = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
			return n;
		},
		[layer, x, y, w, h] as const,
	);

/** The author and the observer, each in a browser context of their own, on one new board. */
async function twoPeople(browser: Browser, name: string) {
	const contexts = await Promise.all(
		[0, 1].map(() =>
			browser.newContext({
				viewport: { width: 1200, height: 800 },
				colorScheme: "light",
			}),
		),
	);
	for (const c of contexts)
		await c.request.post("/api/login", { data: E2E_LOGIN });
	const board = await (
		await contexts[0].request.post("/api/boards", { data: { name } })
	).json();
	const [author, observer] = await Promise.all(
		contexts.map(async (c) => {
			const p = await c.newPage();
			await p.goto(`/b/${board.id}`);
			// The list of people comes after the saved state: from then on the page is connected.
			await p.waitForSelector(".participants");
			return p;
		}),
	);
	const close = () => Promise.all(contexts.map((c) => c.close()));
	return { author, observer, close };
}

// The corner the rectangle is dragged from, and the far corners it reaches.
const FROM: [number, number] = [300, 260];
const MID: [number, number] = [460, 380];
const END: [number, number] = [620, 520];
/** A strip along the right edge of the rectangle at MID, and one at END (below MID's corner). */
const MID_EDGE: [number, number, number, number] = [MID[0] - 6, 300, 12, 40];
const END_EDGE: [number, number, number, number] = [END[0] - 6, 440, 12, 40];

test("the observer sees the shape while it is dragged, then the finished element", async ({
	browser,
}) => {
	const { author, observer, close } = await twoPeople(browser, "live shape");
	await author.locator("[aria-label='shape']").click();
	await author.mouse.move(...FROM);
	await author.mouse.down();
	await author.mouse.move(...MID, { steps: 8 });
	// Still held: the observer's live layer shows it, nothing is on its board yet.
	await expect
		.poll(() => paintedIn(observer, "live", MID_EDGE))
		.toBeGreaterThan(20);
	expect(await paintedIn(observer, "board", MID_EDGE)).toBe(0);
	await author.mouse.move(...END, { steps: 8 });
	// It follows the pen: the new edge is drawn, the old one is gone.
	await expect
		.poll(() => paintedIn(observer, "live", END_EDGE))
		.toBeGreaterThan(20);
	await expect.poll(() => paintedIn(observer, "live", MID_EDGE)).toBe(0);
	await author.mouse.up();
	// Let go of: the element is on the board and the preview is gone.
	await expect
		.poll(() => paintedIn(observer, "board", END_EDGE))
		.toBeGreaterThan(20);
	await expect.poll(() => paintedIn(observer, "live", END_EDGE)).toBe(0);
	await close();
});

test("a line drawn with the line tool is seen while it is dragged too", async ({
	browser,
}) => {
	const { author, observer, close } = await twoPeople(browser, "live line");
	await author.locator("[aria-label='line']").click();
	await author.mouse.move(300, 400);
	await author.mouse.down();
	await author.mouse.move(700, 400, { steps: 8 });
	await expect
		.poll(() => paintedIn(observer, "live", [480, 390, 40, 20]))
		.toBeGreaterThan(20);
	await author.mouse.up();
	await expect
		.poll(() => paintedIn(observer, "board", [480, 390, 40, 20]))
		.toBeGreaterThan(20);
	await close();
});

test("a shape let go of too small disappears at the observer, and nothing is added", async ({
	browser,
}) => {
	const { author, observer, close } = await twoPeople(browser, "live cancel");
	await author.locator("[aria-label='shape']").click();
	await author.mouse.move(...FROM);
	await author.mouse.down();
	await author.mouse.move(...MID, { steps: 8 });
	await expect
		.poll(() => paintedIn(observer, "live", MID_EDGE))
		.toBeGreaterThan(20);
	// Back to where it began: too small to keep.
	await author.mouse.move(FROM[0] + 1, FROM[1] + 1, { steps: 8 });
	await author.mouse.up();
	const all: [number, number, number, number] = [200, 200, 600, 400];
	await expect.poll(() => paintedIn(observer, "live", all)).toBe(0);
	expect(await paintedIn(observer, "board", all)).toBe(0);
	await close();
});

test("the preview of an author who leaves mid-drag disappears", async ({
	browser,
}) => {
	const { author, observer, close } = await twoPeople(browser, "live leave");
	await author.locator("[aria-label='shape']").click();
	await author.mouse.move(...FROM);
	await author.mouse.down();
	await author.mouse.move(...MID, { steps: 8 });
	await expect
		.poll(() => paintedIn(observer, "live", MID_EDGE))
		.toBeGreaterThan(20);
	await author.close();
	await expect
		.poll(() => paintedIn(observer, "live", MID_EDGE), { timeout: 5000 })
		.toBe(0);
	await close();
});

test("the player of a recording shows the shape while it was being drawn", async ({
	page,
}) => {
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	// Recording is for a teacher (the e2e server opens the admin panel to everyone).
	const users = (await (await req.get("/api/admin/users")).json()) as {
		id: number;
		email: string;
	}[];
	const me = users.find((u) => u.email === E2E_LOGIN.login);
	await req.post(`/api/admin/users/${me?.id}/teacher`, {
		headers: { "X-Admin-Request": "1" },
		data: { teacher: true },
	});
	const board = await (
		await req.post("/api/boards", { data: { name: "live shape replay" } })
	).json();
	const base = `/api/boards/${board.id}/recordings`;
	const rec = await (
		await req.post(base, { data: { name: "Figura", mime: "audio/webm" } })
	).json();
	const put = async (path: string, data: string | Buffer) => {
		const { url } = await (await req.post(`${base}/${rec.id}/${path}`)).json();
		expect((await req.put(url, { data })).ok()).toBe(true);
	};
	const rect = (x: number) => ({
		id: "r1",
		authorId: "a",
		color: "#111111",
		size: 4,
		z: 1,
		kind: "rect",
		points: [
			[100, 100, 0.5],
			[x, x, 0.5],
		],
	});
	await put("parts/1", Buffer.from("webm-audio-data"));
	await put(
		"events/0",
		JSON.stringify({
			v: 1,
			background: "plain",
			view: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
			win: { w: 800, h: 600 },
			strokes: [],
		}),
	);
	// As the board's owner records it: the previews of the drag, then the element (R-113).
	await put(
		"events/1",
		JSON.stringify([
			[1000, "l", { id: "r1", stroke: rect(200) }],
			[2000, "l", { id: "r1", stroke: rect(400) }],
			[6000, "a", rect(420)],
		]),
	);
	// A recording shorter than a minute is not kept.
	expect(
		(
			await req.post(`${base}/${rec.id}/finish`, {
				data: { durationMs: 65_000 },
			})
		).ok(),
	).toBe(true);

	await page.setViewportSize({ width: 1200, height: 800 });
	await page.goto(`/b/${board.id}/r/${rec.id}`);
	await page.waitForSelector(".replay-bar");
	const seek = (ms: number) =>
		page.locator(".replay-seek").evaluate((el, v) => {
			const input = el as HTMLInputElement;
			input.value = String(v);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		}, ms);
	const whole: [number, number, number, number] = [0, 0, 1200, 800];
	await seek(3000);
	await expect.poll(() => paintedIn(page, "live", whole)).toBeGreaterThan(50);
	expect(await paintedIn(page, "board", whole)).toBe(0);
	await seek(7000);
	await expect.poll(() => paintedIn(page, "board", whole)).toBeGreaterThan(50);
	await expect.poll(() => paintedIn(page, "live", whole)).toBe(0);
});
