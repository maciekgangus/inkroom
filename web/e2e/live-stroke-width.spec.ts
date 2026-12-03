import { expect, type Page, test } from "@playwright/test";
import { openBoard } from "./helpers";

/**
 * The ink of a layer column by column inside a band given in screen (CSS) pixels: the summed alpha
 * of each column, in CSS pixels, i.e. how wide (and how dark at its edges) the stroke looks there.
 */
const columnInk = (
	page: Page,
	sel: "canvas#live" | "canvas#board",
	band: readonly [number, number, number, number],
): Promise<number[]> =>
	page.evaluate(
		([sel, [x0, x1, y0, y1]]) => {
			const c = document.querySelector<HTMLCanvasElement>(sel);
			const ctx = c?.getContext("2d");
			if (!c || !ctx) return [];
			const r = c.getBoundingClientRect();
			const k = c.width / r.width;
			const w = Math.round((x1 - x0) * k);
			const h = Math.round((y1 - y0) * k);
			const d = ctx.getImageData(
				Math.round((x0 - r.left) * k),
				Math.round((y0 - r.top) * k),
				w,
				h,
			).data;
			const out: number[] = [];
			for (let x = 0; x < w; x++) {
				let sum = 0;
				for (let y = 0; y < h; y++) sum += d[(y * w + x) * 4 + 3] / 255;
				out.push(sum / k);
			}
			return out;
		},
		[sel, band] as const,
	);

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

/**
 * The live stroke is as wide as the committed one, and as dark at its edges column by column.
 * WebKit rasterizes the two layers with a different precision of the anti-aliased coverage (the
 * live one in coarser steps), which alone makes a hairline differ by ~7% per column there; the
 * width on average still has to match as closely as in Chromium.
 */
function expectSameInk(page: Page, live: number[], done: number[]): void {
	const want = mean(done);
	expect(Math.abs(mean(live) - want) / want).toBeLessThan(0.03);
	const off = mean(live.map((v, i) => Math.abs(v - done[i]))) / want;
	const webkit = page.context().browser()?.browserType().name() === "webkit";
	expect(off).toBeLessThan(webkit ? 0.1 : 0.04);
}

// Holding the pen still at the end of a stroke turns it into a shape (R-095): a slow run could
// wait that long before letting go, and the stroke would become a straight line. Off here.
test.beforeEach(({ context }) =>
	context.addInitScript(() => localStorage.setItem("inkroom.snapShapes", "0")),
);

/**
 * The stroke, drawn left to right: a long wave, or a row of loops that cross the stroke drawn a
 * moment before (as the loops of handwriting do), whose ink the next frames must keep.
 */
type Path = "wave" | "loops";
const at = (i: number, path: Path = "wave"): [number, number] =>
	path === "wave"
		? [150 + i * 3, 300 + Math.sin(i / 10) * 30]
		: [150 + i * 3 - 40 * Math.sin(i / 8), 300 - 30 * Math.cos(i / 8)];
const LAST = 160;
/** The middle of the stroke, away from its tapered ends. */
const BAND = [250, 520, 260, 340] as const;

/**
 * Draws the stroke a few moves per frame, as a hand does, with pointer events of the given type (a
 * mouse has no pressure: 0.5 throughout, so the natural pen simulates it from the speed), and
 * holds it down at the end without lifting it.
 */
const drawHeld = (
	page: Page,
	pointerType: "mouse" | "pen",
	path: Path = "wave",
) =>
	page.evaluate(
		async ({ pointerType, pts }) => {
			const live = document.querySelector("canvas#live") as HTMLCanvasElement;
			live.setPointerCapture = () => {};
			const raf = () =>
				new Promise((r) => requestAnimationFrame(() => r(null)));
			const fire = (type: string, i: number) =>
				live.dispatchEvent(
					new PointerEvent(type, {
						bubbles: true,
						cancelable: true,
						pointerId: 7,
						pointerType,
						isPrimary: true,
						clientX: pts[i][0],
						clientY: pts[i][1],
						pressure:
							pointerType === "mouse" ? 0.5 : 0.35 + 0.3 * Math.sin(i / 20),
						button: 0,
						buttons: 1,
					}),
				);
			fire("pointerdown", 0);
			await raf();
			for (let i = 1; i < pts.length; i++) {
				fire("pointermove", i);
				if (i % 3 === 0) await raf();
			}
			await raf();
			await raf();
		},
		{
			pointerType,
			pts: Array.from({ length: LAST + 1 }, (_, i) => at(i, path)),
		},
	);

const release = (
	page: Page,
	pointerType: "mouse" | "pen",
	path: Path = "wave",
) =>
	page.evaluate(
		([pointerType, [x, y]]) => {
			document.querySelector("canvas#live")?.dispatchEvent(
				new PointerEvent("pointerup", {
					bubbles: true,
					cancelable: true,
					pointerId: 7,
					pointerType,
					isPrimary: true,
					clientX: x,
					clientY: y,
					pressure: 0,
					button: 0,
					buttons: 0,
				}),
			);
		},
		[pointerType, at(LAST, path)] as const,
	);

/** Picks a quick width and a line style of the pen, through its settings where they are folded. */
async function penLook(page: Page, size: number, style: string): Promise<void> {
	const folded = !(await page
		.locator(`[aria-label='size ${size}']`)
		.isVisible());
	if (folded) await page.locator("[aria-label='pen settings']").click();
	await page.locator(`[aria-label='size ${size}']`).click();
	// Folded, the styles are listed in the settings; unfolded, they open from their own button.
	const styleButton = page.locator(`[aria-label='line style ${style}']`);
	if (!(await styleButton.isVisible()))
		await page.locator("[aria-label='line style']").click();
	await styleButton.click();
	if (folded) await page.locator("[aria-label='pen settings']").click();
	await expect(page.locator("[aria-label='pen']")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
}

const cases: {
	style: string;
	size: number;
	zoom: number;
	input: "mouse" | "pen";
	path?: Path;
}[] = [
	{ style: "natural", size: 1, zoom: 1, input: "mouse" },
	{ style: "natural", size: 2, zoom: 1, input: "mouse" },
	{ style: "natural", size: 8, zoom: 1, input: "mouse" },
	{ style: "natural", size: 2, zoom: 2, input: "mouse" },
	{ style: "natural", size: 2, zoom: 1, input: "pen" },
	{ style: "solid", size: 2, zoom: 1, input: "mouse" },
	{ style: "solid", size: 8, zoom: 2, input: "pen" },
	{ style: "natural", size: 2, zoom: 1, input: "mouse", path: "loops" },
	{ style: "solid", size: 8, zoom: 1, input: "pen", path: "loops" },
];

/**
 * R-089: the stroke drawn live looks as it does once drawn. The live layer paints the growing
 * stroke tail by tail (N-002); repainting the same edges frame after frame must not leave it
 * bolder than the committed stroke it turns into when the button is let go.
 */
const suite = () => {
	for (const c of cases) {
		test(`${c.style} pen ${c.size}${c.path ? `, ${c.path}` : ""} (${c.input}, zoom ≥ ${c.zoom * 100}%) keeps its width when released`, async ({
			page,
		}) => {
			await openBoard(page);
			await penLook(page, c.size, c.style);
			// The zoom steps need not hit the percentage: zoom in until at least that far.
			const shown = async () =>
				Number.parseInt(
					(await page.locator("[aria-label='zoom reset']").textContent()) ?? "",
					10,
				);
			while ((await shown()) < c.zoom * 100)
				await page.locator("[aria-label='zoom in']").click();
			await page.waitForTimeout(400); // the zoom animation settles
			await drawHeld(page, c.input, c.path);
			const live = await columnInk(page, "canvas#live", BAND);
			await release(page, c.input, c.path);
			await expect
				.poll(async () => mean(await columnInk(page, "canvas#live", BAND)))
				.toBe(0);
			const done = await columnInk(page, "canvas#board", BAND);
			const want = mean(done);
			expect(want).toBeGreaterThan(0.5);
			expectSameInk(page, live, done);
		});
	}
};

test.describe("live stroke width on a tablet (R-089)", () => suite());

test.describe("live stroke width on a PC screen (R-089)", () => {
	test.use({
		viewport: { width: 1280, height: 800 },
		deviceScaleFactor: 1,
		isMobile: false,
		hasTouch: false,
	});
	suite();
});

test("the other person sees the live stroke as wide as once it is drawn (R-089)", async ({
	page,
	context,
}) => {
	await openBoard(page);
	const other = await context.newPage();
	await other.goto(page.url());
	await other.waitForSelector(".participants");
	await penLook(page, 2, "natural");
	await drawHeld(page, "mouse");
	// The other side gets the unfinished stroke over the network: wait until it shows it whole,
	// its tip too (until then the end of the band is still in the narrowing end of the stroke).
	const [tx, ty] = at(LAST - 4);
	const tip = [tx - 2, tx + 2, ty - 20, ty + 20] as const;
	await expect
		.poll(async () => mean(await columnInk(other, "canvas#live", tip)))
		.toBeGreaterThan(0.5);
	const live = await columnInk(other, "canvas#live", BAND);
	await release(page, "mouse");
	await expect
		.poll(async () => mean(await columnInk(other, "canvas#board", BAND)))
		.toBeGreaterThan(0.5);
	const done = await columnInk(other, "canvas#board", BAND);
	expectSameInk(page, live, done);
});
