import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, test, vi } from "vitest";
import { BoardMenuButton, boardMenuItems } from "./board-menu";

describe("board menu (R-014)", () => {
	test("the button reports where it is, so the menu opens under it", () => {
		const root = document.createElement("div");
		const onOpen = vi.fn();
		render(<BoardMenuButton onOpen={onOpen} />, root);
		act(() =>
			(
				root.querySelector("button[aria-label='board menu']") as HTMLElement
			).click(),
		);
		expect(onOpen).toHaveBeenCalledOnce();
		expect(onOpen.mock.calls[0][0]).toEqual({
			x: expect.any(Number),
			y: expect.any(Number),
		});
	});

	test("the owner also gets a copy and board owners entry when supplied (R-020, R-122)", () => {
		const onCopy = vi.fn();
		const onOwners = vi.fn();
		const items = boardMenuItems(vi.fn(), onCopy, undefined, onOwners);
		expect(items.map((i) => i.label)).toEqual([
			"PNG: widok",
			"PNG: cała tablica",
			"PDF: kartki A4",
			"PDF: jedna strona",
			"Utwórz kopię",
			"Właściciele tablicy…",
		]);
		items[4].onSelect();
		expect(onCopy).toHaveBeenCalledOnce();
		items[5].onSelect();
		expect(onOwners).toHaveBeenCalledOnce();
	});

	test("has no PDF entry: loading a PDF is a button of the toolbar, next to the image (R-056)", () => {
		const labels = boardMenuItems(vi.fn(), vi.fn()).map((i) => i.label);
		expect(labels).not.toContain("Wczytaj PDF");
	});

	test("offers the four exports and reports the chosen one", () => {
		const onPick = vi.fn();
		const items = boardMenuItems(onPick);
		expect(items.map((i) => i.label)).toEqual([
			"PNG: widok",
			"PNG: cała tablica",
			"PDF: kartki A4",
			"PDF: jedna strona",
		]);
		items[1].onSelect();
		expect(onPick).toHaveBeenCalledWith("png-board");
		items[2].onSelect();
		expect(onPick).toHaveBeenCalledWith("pdf-a4");
		items[3].onSelect();
		expect(onPick).toHaveBeenCalledWith("pdf-board");
	});
});
