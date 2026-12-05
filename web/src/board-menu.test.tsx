import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, test, vi } from "vitest";
import { BoardMenuButton, boardMenuItems } from "./board-menu";

describe("board menu", () => {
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
		const items = boardMenuItems(onCopy, undefined, onOwners);
		expect(items.map((i) => i.label)).toEqual([
			"Utwórz kopię",
			"Właściciele tablicy…",
		]);
		items[0].onSelect();
		expect(onCopy).toHaveBeenCalledOnce();
		items[1].onSelect();
		expect(onOwners).toHaveBeenCalledOnce();
	});

	test("the owner can invite to their view from the menu (R-093)", () => {
		const onShowMyView = vi.fn();
		const items = boardMenuItems(undefined, undefined, undefined, onShowMyView);
		expect(items.map((i) => i.label)).toEqual(["Pokaż mój widok"]);
		items[0].onSelect();
		expect(onShowMyView).toHaveBeenCalledOnce();
	});

	test("offers no download of the board (R-014 dropped)", () => {
		const labels = boardMenuItems(vi.fn(), vi.fn(), vi.fn()).map(
			(i) => i.label,
		);
		expect(labels.filter((l) => /PNG|PDF/.test(l))).toEqual([]);
	});
});
