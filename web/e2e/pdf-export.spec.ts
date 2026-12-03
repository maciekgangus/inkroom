import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openBoard, pen } from "./helpers";

/** Saves the board from the board menu and gives the file's text (its streams are compressed). */
async function save(page: Page, label: string) {
	await page.getByRole("button", { name: "board menu" }).click();
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.getByText(label).click(),
	]);
	const path = await download.path();
	return {
		name: download.suggestedFilename(),
		pdf: readFileSync(path).toString("latin1"),
	};
}

test.beforeEach(async ({ page }) => {
	await openBoard(page);
	await pen(page, [200, 300], [600, 340]);
	await pen(page, [200, 400], [600, 440]);
});

test("the board is saved as a vector PDF on A4 sheets (R-014)", async ({
	page,
}) => {
	const { name, pdf } = await save(page, "PDF: kartki A4");
	expect(name).toBe("iPad.pdf");
	expect(pdf.startsWith("%PDF-1.4")).toBe(true);
	expect(pdf).toContain("/Count 1");
	expect(pdf).toMatch(/\/MediaBox \[0 0 (595\.28 841\.89|841\.89 595\.28)\]/);
	// Vector paths, not one big picture of the board.
	expect(pdf).toContain("/FlateDecode");
	expect(pdf).not.toContain("/DCTDecode");
});

test("the board is saved on one page its own size when asked", async ({
	page,
}) => {
	const { pdf } = await save(page, "PDF: jedna strona");
	expect(pdf).toContain("/Count 1");
	expect(pdf).not.toContain("/MediaBox [0 0 595.28 841.89]");
});
