import { describe, expect, it } from "vitest";
import { parseInline, parseRich } from "./rich";

describe("rich text of the chat", () => {
	it("splits headings, lists, paragraphs and display formulas", () => {
		expect(
			parseRich(
				"## Dane\n- a = 1\n- b\n1. krok\n\nTekst\ndalej\n$$\nx^2\n$$\n\\[y\\]",
			),
		).toEqual([
			{ type: "heading", text: "Dane" },
			{ type: "list", ordered: false, items: ["a = 1", "b"] },
			{ type: "list", ordered: true, items: ["krok"] },
			{ type: "paragraph", text: "Tekst\ndalej" },
			{ type: "math", tex: "x^2" },
			{ type: "math", tex: "y" },
		]);
	});

	it("reads a line of dashes as a rule between parts", () => {
		expect(parseRich("A\n---\n\n***\nB")).toEqual([
			{ type: "paragraph", text: "A" },
			{ type: "rule" },
			{ type: "rule" },
			{ type: "paragraph", text: "B" },
		]);
	});

	it("keeps an unfinished formula of a streaming answer as math", () => {
		expect(parseRich("$$\\frac{1}")).toEqual([
			{ type: "math", tex: "\\frac{1}" },
		]);
	});

	it("finds formulas, bold and code inside a line", () => {
		expect(parseInline("a $x_1$ **b $y$** `c` \\(z\\) 5$")).toEqual([
			{ type: "text", text: "a " },
			{ type: "math", tex: "x_1" },
			{ type: "text", text: " " },
			{
				type: "bold",
				parts: [
					{ type: "text", text: "b " },
					{ type: "math", tex: "y" },
				],
			},
			{ type: "text", text: " " },
			{ type: "code", text: "c" },
			{ type: "text", text: " " },
			{ type: "math", tex: "z" },
			{ type: "text", text: " 5$" },
		]);
	});

	it("leaves HTML as text", () => {
		expect(parseInline("<img src=x>")).toEqual([
			{ type: "text", text: "<img src=x>" },
		]);
	});
});
