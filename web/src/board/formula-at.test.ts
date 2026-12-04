import { describe, expect, it } from "vitest";
import { formulaAt } from "./markdown";

/** The caret is where `|` stands; it is taken out of the text. */
const at = (marked: string) => {
	const caret = marked.indexOf("|");
	return formulaAt(marked.replace("|", ""), caret);
};

describe("the formula under the caret, for the live preview (R-103)", () => {
	it("finds a formula in a line with the caret inside it", () => {
		expect(at("Policz $\\frac{1}{|2}$ teraz")).toEqual({
			tex: "\\frac{1}{2}",
			display: false,
		});
		expect(at("Policz $x|$ teraz")).toEqual({ tex: "x", display: false });
	});

	it("finds nothing outside a formula", () => {
		expect(at("Pol|icz $x$ teraz")).toBeNull();
		expect(at("Policz $x$ te|raz")).toBeNull();
		expect(at("Kosztuje $5 i |$10")).toBeNull();
		expect(at("`$x|$`")).toBeNull();
		expect(at("\\$x|\\$")).toBeNull();
	});

	it("takes a line of $$ and a block between lines of $$ as display formulas", () => {
		expect(at("a\n$$x^|2$$\nb")).toEqual({ tex: "x^2", display: true });
		expect(at("Wzór:\n$$\nx = |1\n+ 2\n$$\nKoniec")).toEqual({
			tex: "x = 1\n+ 2",
			display: true,
		});
	});

	it("shows a formula still being written, up to the end of its line", () => {
		expect(at("Dla $\\sqrt{x|")).toEqual({
			tex: "\\sqrt{x",
			display: false,
			open: true,
		});
		expect(at("$$\n\\frac{1}{2}|")).toEqual({
			tex: "\\frac{1}{2}",
			display: true,
			open: true,
		});
		// a lone dollar before a space or a price does not open one
		expect(at("Mam $ 5|")).toBeNull();
	});
});
