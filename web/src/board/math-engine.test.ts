import { describe, expect, test } from "vitest";
import { typeset } from "./math-engine";

describe("setting a formula (R-103)", () => {
	test("gives the size and the outlines of a formula, baseline at 0", () => {
		const s = typeset("\\frac{1}{2}", false);
		expect(s.error).toBeUndefined();
		expect(s.w).toBeGreaterThan(0);
		expect(s.h).toBeGreaterThan(500); // a fraction stands above the line
		expect(s.d).toBeGreaterThan(0);
		expect(s.cmds.some((c) => c.type === "path")).toBe(true);
		expect(s.cmds.some((c) => c.type === "rect")).toBe(true); // the fraction bar
	});

	test("a formula is set 1.21 times the text, as KaTeX in the chat", () => {
		const s = typeset("x", false);
		// The italic x of the TeX font is 0.572 em wide.
		expect(s.w).toBeCloseTo(572 * 1.21, 0);
	});

	test("a display formula is set larger than the same one in a line", () => {
		const inline = typeset("\\sum_{k=1}^n k", false);
		const display = typeset("\\sum_{k=1}^n k", true);
		expect(display.h + display.d).toBeGreaterThan(inline.h + inline.d);
	});

	test("says what is wrong instead of drawing a broken formula", () => {
		expect(typeset("\\frac{1}{", false).error).toBeTruthy();
		expect(typeset("\\nieznane{x}", false).error).toBeTruthy();
	});

	test("letters the formula font has no outline for come as text", () => {
		const s = typeset("\\text{gdzie ą}", false);
		expect(s.error).toBeUndefined();
		expect(s.cmds.some((c) => c.type === "text" && c.text.includes("ą"))).toBe(
			true,
		);
	});

	test("marks inside a formula: cancel, enclose, colour, underline, box, brace (R-154)", () => {
		for (const tex of [
			"\\cancel{x}",
			"\\enclose{circle}{x+1}",
			"\\color{red}{x}",
			"\\underline{x}",
			"\\boxed{x=2}",
			"\\underbrace{a+b}_{c}",
		]) {
			const s = typeset(tex, false);
			expect(s.error, tex).toBeUndefined();
			expect(s.cmds.length, tex).toBeGreaterThan(0);
		}
	});

	test("a box, a cancel line and a circle are outlines, not filled shapes", () => {
		for (const tex of ["\\boxed{x}", "\\cancel{x}", "\\enclose{circle}{x}"]) {
			const outlines = typeset(tex, false).cmds.filter(
				(c) => c.type === "path" && c.stroke,
			);
			expect(outlines, tex).toHaveLength(1);
		}
		expect(
			typeset("\\boxed{x}", false).cmds.some((c) => c.type === "rect"),
		).toBe(false);
	});

	test("a coloured part keeps its colour, the rest has none of its own", () => {
		const s = typeset("{\\color{red} x} + \\textcolor{blue}{y} + z", false);
		expect(s.error).toBeUndefined();
		const colors = s.cmds.map((c) => c.color);
		expect(colors).toContain("red");
		expect(colors).toContain("blue");
		expect(colors).toContain(undefined);
	});

	test("still defines no macros", () => {
		expect(typeset("\\def\\a{x}\\a", false).error).toBeTruthy();
		expect(typeset("\\newcommand{\\a}{x}\\a", false).error).toBeTruthy();
	});

	test("refuses a formula too long to be a formula", () => {
		expect(typeset("x+".repeat(2000), false).error).toBeTruthy();
	});
});
