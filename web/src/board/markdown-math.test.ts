import { describe, expect, it } from "vitest";
import { isPlain, type MdBlock, parseMarkdown, plainText } from "./markdown";

describe("formulas in a text (R-103)", () => {
	const maths = (b: MdBlock) =>
		b.runs.map((r) => (r.math ? `$${r.text}$` : r.text));

	it("reads $...$ inside a line as a formula", () => {
		const [b] = parseMarkdown("Policz $\\Delta = b^2-4ac$ teraz");
		expect(maths(b)).toEqual(["Policz ", "$\\Delta = b^2-4ac$", " teraz"]);
		expect(isPlain([b])).toBe(false);
	});

	it("leaves prices and lone dollars as they are", () => {
		for (const src of ["Kosztuje $5 i $10", "a $ b $ c", "100$"]) {
			const [b] = parseMarkdown(src);
			expect(maths(b)).toEqual([src]);
		}
	});

	it("takes \\$ for a dollar and keeps code as code", () => {
		expect(maths(parseMarkdown("\\$x\\$")[0])).toEqual(["$x$"]);
		const [b] = parseMarkdown("`$x$`");
		expect(b.runs[0].code).toBe(true);
		expect(b.runs[0].math).toBeUndefined();
	});

	it("makes a line of $$...$$ a formula of its own", () => {
		const [b] = parseMarkdown("$$\\frac{1}{2}$$");
		expect(b.kind).toBe("math");
		expect(b.runs).toEqual([{ text: "\\frac{1}{2}", math: true }]);
	});

	it("joins a $$ block written over several lines into one", () => {
		const blocks = parseMarkdown("Wzór:\n$$\nx = 1\n+ 2\n$$\nKoniec");
		expect(blocks.map((b) => b.kind)).toEqual(["p", "math", "p"]);
		expect(blocks[1].runs[0].text).toBe("x = 1\n+ 2");
	});

	it("keeps an unclosed $$ block as text", () => {
		const blocks = parseMarkdown("$$\nx = 1");
		expect(blocks.map((b) => b.kind)).toEqual(["p", "p"]);
		expect(plainText(blocks)).toBe("$$\nx = 1");
	});
});
