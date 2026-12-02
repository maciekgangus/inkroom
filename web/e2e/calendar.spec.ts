import { expect, test } from "@playwright/test";
import { E2E_LOGIN } from "./helpers";

// The lesson calendar page (R-136). One seeded account exists in e2e, so lessons cannot be
// created here (a student must be another account) — the dialog's error path is covered instead.

test.beforeEach(async ({ page }) => {
	const req = page.context().request;
	await req.post("/api/login", { data: E2E_LOGIN });
	// The calendar is for teachers only (R-135): the dev admin panel gives the e2e account the role.
	const users = (await (await req.get("/api/admin/users")).json()) as {
		id: number;
		email: string;
	}[];
	const me = users.find((u) => u.email === E2E_LOGIN.login);
	if (!me) throw new Error(`missing ${E2E_LOGIN.login} in admin users`);
	const res = await req.post(`/api/admin/users/${me.id}/teacher`, {
		headers: { "X-Admin-Request": "1" },
		data: { teacher: true },
	});
	expect(res.ok()).toBe(true);
	await page.goto("/calendar");
	await page.waitForSelector(".cal-month");
});

test("the month grid renders six weeks and marks today (R-136)", async ({
	page,
}) => {
	expect(await page.locator(".cal-day").count()).toBe(42);
	expect(await page.locator(".cal-today-num").count()).toBe(1);
	expect(await page.locator(".calendar-period").textContent()).not.toBe("");
});

test("the week and day views show the time grid, the list the upcoming lessons (R-136)", async ({
	page,
}) => {
	await page.getByRole("button", { name: "Tydzień", exact: true }).click();
	// Auto-waiting counts: right after the click the previous view can still be on screen.
	await expect(page.locator(".cal-time-col")).toHaveCount(7);
	await expect(page.locator(".cal-hour-line")).toHaveCount(7 * 24);

	await page.getByRole("button", { name: "Dzień", exact: true }).click();
	await expect(page.locator(".cal-time-col")).toHaveCount(1);

	await page.getByRole("button", { name: "Lista", exact: true }).click();
	await page.waitForSelector(".cal-list");
	await expect(page.locator(".cal-list")).toContainText(
		"Brak nadchodzących zajęć",
	);
});

test("clicking a day opens the new-lesson dialog; an unknown student shows the server error (R-104, R-136)", async ({
	page,
}) => {
	await page.locator(".cal-day.cal-today .cal-day-bg").click();
	await page.waitForSelector(".org-dialog");
	await expect(page.locator(".org-dialog-title")).toHaveText("Nowe zajęcia");
	await page.locator('input[list="cal-contacts"]').fill("nieznany-uczen");
	await page.locator(".cal-form button.primary").click();
	// The mutation error is shown inside the open dialog (not only behind the scrim).
	await expect(page.locator(".org-dialog .error")).toContainText(
		"Nie ma takiego użytkownika",
	);
});

test("right-click on a day opens the context menu with Nowe zajęcia (R-136)", async ({
	page,
}) => {
	await page
		.locator(".cal-day.cal-today .cal-day-bg")
		.click({ button: "right" });
	await expect(page.locator(".context-menu")).toContainText("Nowe zajęcia");
	// The menu listens for Escape once it has focused its first item (an effect after paint).
	await expect(page.locator(".context-menu button").first()).toBeFocused();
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

test("keys switch the view and step the period (R-136)", async ({ page }) => {
	const period = page.locator(".calendar-period");
	const start = await period.textContent();
	await page.keyboard.press("ArrowRight");
	await expect(period).not.toHaveText(start ?? "");
	await page.keyboard.press("t");
	await expect(period).toHaveText(start ?? "");
	await page.keyboard.press("w");
	await expect(page.locator(".cal-time-col")).toHaveCount(7);
	await page.keyboard.press("m");
	await expect(page.locator(".cal-month")).toBeVisible();
});
