import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setMathEngine } from "./board/math";
import { MathPreview } from "./math-preview";

describe("live preview of the formula being written (R-103)", () => {
	let root: HTMLElement;
	let field: HTMLTextAreaElement;

	const type = async (text: string, caret = text.length) => {
		await act(() => {
			field.value = text;
			field.setSelectionRange(caret, caret);
			field.dispatchEvent(new Event("input", { bubbles: true }));
		});
	};
	const island = () => root.querySelector<HTMLElement>(".math-preview");

	beforeEach(async () => {
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
		setMathEngine((tex) =>
			tex.split("{").length !== tex.split("}").length
				? { w: 0, h: 0, d: 0, cmds: [], error: "Missing close brace" }
				: { w: 2000, h: 800, d: 200, cmds: [] },
		);

		field = document.body.appendChild(document.createElement("textarea"));
		root = document.body.appendChild(document.createElement("div"));
		await act(() =>
			render(
				<MathPreview
					field={{ current: field }}
					color="#111111"
					fontSize={20}
				/>,
				root,
			),
		);
	});
	afterEach(() => {
		render(null, root);
		root.remove();
		field.remove();
		setMathEngine(null);
		vi.restoreAllMocks();
	});

	test("shows nothing while the caret is outside a formula", async () => {
		await type("Policz teraz");
		expect(island()).toBeNull();
		await type("Policz $x$ teraz", 3);
		expect(island()).toBeNull();
	});

	test("shows the formula the caret stands in, set as on the board", async () => {
		await type("Policz $x^2$ teraz", 10);
		const canvas = island()?.querySelector("canvas");
		expect(canvas?.getAttribute("aria-label")).toBe("Podgląd wzoru: x^2");
		// 2 em wide at the preview size, plus the padding
		expect(Number.parseFloat(canvas?.style.width ?? "0")).toBeGreaterThan(40);
	});

	test("follows the caret as it moves, without typing", async () => {
		await type("$a$ i $b$", 1);
		expect(island()?.querySelector("canvas")?.getAttribute("aria-label")).toBe(
			"Podgląd wzoru: a",
		);
		await act(() => {
			field.setSelectionRange(7, 7);
			document.dispatchEvent(new Event("selectionchange"));
		});
		expect(island()?.querySelector("canvas")?.getAttribute("aria-label")).toBe(
			"Podgląd wzoru: b",
		);
	});

	test("says in Polish what is wrong with a formula", async () => {
		await type("Dla $\\frac{1}{2$ x", 10);
		expect(island()?.textContent).toContain("Brakuje nawiasu }");
		expect(island()?.querySelector("canvas")).toBeNull();
	});

	test("closes the braces of a formula still being written, for the preview only", async () => {
		await type("Dla $\\frac{1}{2");
		expect(island()?.querySelector("canvas")?.getAttribute("aria-label")).toBe(
			"Podgląd wzoru: \\frac{1}{2}",
		);
		expect(field.value).toBe("Dla $\\frac{1}{2");
	});

	test("a formula still being written is shown as it grows", async () => {
		await type("Dla $\\sqrt{2}");
		expect(island()?.querySelector("canvas")?.getAttribute("aria-label")).toBe(
			"Podgląd wzoru: \\sqrt{2}",
		);
	});
});
