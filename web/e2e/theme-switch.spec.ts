import { expect, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

// The theme switch on the panel must be quick. Rendering is paused while a view transition
// updates the page, so an update that waits for animation frames never finishes and the
// browser gives up only after its 4 s timeout, with the page frozen until then.
test("the theme switches on the panel without freezing the page", async ({
	page,
}) => {
	await page.context().request.post("/api/login", { data: E2E_LOGIN });
	await page.goto("/");
	await page.waitForSelector(".panel");
	const result = await page.evaluate(
		() =>
			new Promise<{ ms: number; aborted: boolean }>((resolve) => {
				const doc = document as Document & {
					startViewTransition?: (cb: () => unknown) => {
						ready: Promise<void>;
					};
				};
				let aborted = false;
				const real = doc.startViewTransition?.bind(doc);
				if (real)
					doc.startViewTransition = (cb) => {
						const vt = real(cb);
						vt.ready.catch(() => {
							aborted = true;
						});
						return vt;
					};
				const button = document.querySelector(
					'[aria-label="toggle theme"]',
				) as HTMLButtonElement;
				const t0 = performance.now();
				button.click();
				// the list is drawn in the next microtasks
				setTimeout(() =>
					(
						document.querySelectorAll(
							'[role="menuitemradio"]',
						)[1] as HTMLButtonElement
					).click(),
				);
				requestAnimationFrame(() =>
					requestAnimationFrame(() =>
						setTimeout(
							() => resolve({ ms: performance.now() - t0, aborted }),
							50,
						),
					),
				);
			}),
	);
	expect(result.aborted).toBe(false);
	expect(result.ms).toBeLessThan(1000);
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
