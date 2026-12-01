import { expect, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

// The lesson calendar page (R-130). One seeded account exists in e2e, so lessons cannot be
// created here (a student must be another account) — the dialog's error path is covered instead.

test.beforeEach(async ({ page }) => {
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	await page.goto("/calendar");
	await page.waitForSelector(".cal-month");
});

test("the month grid renders six weeks and marks today (R-130)", async ({
	page,
}) => {
	expect(await page.locator(".cal-day").count()).toBe(42);
	expect(await page.locator(".cal-today-num").count()).toBe(1);
	expect(await page.locator(".calendar-period").textContent()).not.toBe("");
});

test("the week and day views show the time grid, the list the upcoming lessons (R-130)", async ({
	page,
}) => {
	await page.getByRole("button", { name: "Tydzień", exact: true }).click();
	await page.waitForSelector(".cal-time-scroll");
	expect(await page.locator(".cal-time-col").count()).toBe(7);
	expect(await page.locator(".cal-hour-line").count()).toBe(7 * 24);

	await page.getByRole("button", { name: "Dzień", exact: true }).click();
	await page.waitForSelector(".cal-time-scroll");
	expect(await page.locator(".cal-time-col").count()).toBe(1);

	await page.getByRole("button", { name: "Lista", exact: true }).click();
	await page.waitForSelector(".cal-list");
	await expect(page.locator(".cal-list")).toContainText(
		"Brak nadchodzących zajęć",
	);
});

test("clicking a day opens the new-lesson dialog; an unknown student shows the server error (R-104, R-130)", async ({
	page,
}) => {
	await page.locator(".cal-day.cal-today .cal-day-bg").click();
	await page.waitForSelector(".org-dialog");
	await expect(page.locator(".org-dialog-title")).toHaveText("Nowe zajęcie");
	await page.locator('input[list="cal-contacts"]').fill("nieznany-uczen");
	await page.locator(".cal-form button.primary").click();
	// The mutation error is shown inside the open dialog (not only behind the scrim).
	await expect(page.locator(".org-dialog .error")).toContainText(
		"Nie ma takiego użytkownika",
	);
});

test("right-click on a day opens the context menu with Nowe zajęcie (R-130)", async ({
	page,
}) => {
	await page
		.locator(".cal-day.cal-today .cal-day-bg")
		.click({ button: "right" });
	await expect(page.locator(".context-menu")).toContainText("Nowe zajęcie");
	await page.keyboard.press("Escape");
	await expect(page.locator(".context-menu")).toHaveCount(0);
});

test("unavailability can be added and removed (R-106)", async ({ page }) => {
	await page.locator("#unavail-from").fill("2026-12-10T10:00");
	await page.locator("#unavail-to").fill("2026-12-10T18:00");
	await page.locator("#unavail-note").fill("urlop");
	await page.locator(".cal-unavail button[type='submit']").click();
	await expect(page.locator(".cal-unavail ul")).toContainText("urlop");
	await page.locator(".cal-unavail ul button", { hasText: "Usuń" }).click();
	await expect(page.locator(".cal-unavail ul")).not.toContainText("urlop");
});
