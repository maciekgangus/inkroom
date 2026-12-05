import { describe, expect, test } from "vitest";
import { EXPR_MAX, exprFn, exprLatex, parseExpr } from "./expr";

const at = (src: string, x: number): number => {
	const f = exprFn(src);
	if (!f) throw new Error(`does not parse: ${src}`);
	return f(x);
};

describe("parseExpr: what can be written", () => {
	test("the four operations and powers, with the usual precedence", () => {
		expect(at("1 + 2*3", 0)).toBe(7);
		expect(at("(1 + 2)*3", 0)).toBe(9);
		expect(at("8/2/2", 0)).toBe(2);
		expect(at("2^3^2", 0)).toBe(512); // right to left
		expect(at("x^3 - 3x + 1", 2)).toBe(3);
	});

	test("a minus in front binds weaker than a power: -x^2 is -(x^2)", () => {
		expect(at("-x^2", 3)).toBe(-9);
		expect(at("2^-1", 0)).toBe(0.5);
		expect(at("--x", 2)).toBe(2);
	});

	test("multiplication without a sign", () => {
		expect(at("2x", 3)).toBe(6);
		expect(at("3sin(x)", Math.PI / 2)).toBeCloseTo(3);
		expect(at("2(x+1)", 1)).toBe(4);
		expect(at("(x+1)(x-1)", 3)).toBe(8);
		expect(at("x sin(x)", Math.PI / 2)).toBeCloseTo(Math.PI / 2);
		expect(at("2pi", 0)).toBeCloseTo(2 * Math.PI);
		expect(at("2|x|", -3)).toBe(6);
	});

	test("absolute value with bars and with abs()", () => {
		expect(at("|x| - 1", -4)).toBe(3);
		expect(at("|x - 2|", 0)).toBe(2);
		expect(at("abs(x)", -2)).toBe(2);
		expect(at("|x| + |x - 1|", 3)).toBe(5);
	});

	test("the functions and constants", () => {
		expect(at("sqrt(x - 2)", 6)).toBe(2);
		expect(at("√(x)", 9)).toBe(3);
		expect(at("ln(e)", 0)).toBeCloseTo(1);
		expect(at("log(100)", 0)).toBeCloseTo(2);
		expect(at("log_2(x)", 8)).toBeCloseTo(3);
		expect(at("exp(0)", 0)).toBe(1);
		expect(at("e^x", 1)).toBeCloseTo(Math.E);
		expect(at("tan(x)", Math.PI / 4)).toBeCloseTo(1);
		expect(at("tg(x)", Math.PI / 4)).toBeCloseTo(1);
		expect(at("ctg(x)", Math.PI / 4)).toBeCloseTo(1);
		expect(at("cos(π)", 0)).toBeCloseTo(-1);
	});

	test("a function name takes a plain argument without brackets", () => {
		expect(at("sin x", Math.PI / 2)).toBeCloseTo(1);
		expect(at("sin(x)^2 + cos(x)^2", 0.7)).toBeCloseTo(1);
	});

	test("unicode signs as typed or pasted: − · × ² ³ and a decimal comma", () => {
		expect(at("x² − 1", 3)).toBe(8);
		expect(at("2·x × 3", 1)).toBe(6);
		expect(at("x³", 2)).toBe(8);
		expect(at("0,5x", 4)).toBe(2);
	});

	test("outside its domain the value is NaN, not an error", () => {
		expect(at("sqrt(x)", -1)).toBeNaN();
		expect(at("ln(x)", 0)).toBe(Number.NEGATIVE_INFINITY);
		expect(at("1/(x - 1)", 1)).toBe(Number.POSITIVE_INFINITY);
	});
});

describe("parseExpr: what is refused, with a Polish message", () => {
	test.each([
		["", "Wpisz wzór"],
		["2 +", "Wzór niedokończony"],
		["(x + 1", "Brakuje nawiasu )"],
		["x + 1)", "Za dużo nawiasów )"],
		["|x", "Brakuje zamykającej kreski |"],
		["foo(x)", "Nieznana nazwa „foo”"],
		["y", "Nieznana nazwa „y”"],
		["2 # 3", "Nieznany znak „#”"],
		["sin", "Po sin brakuje argumentu"],
		["2..3", "Zła liczba „2..3”"],
	])("%s", (src, message) => {
		const r = parseExpr(src);
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.error).toBe(message);
	});

	test("nothing longer than the limit", () => {
		const r = parseExpr("x+".repeat(EXPR_MAX / 2) + "x");
		expect(r.ok).toBe(false);
		if (!r.ok)
			expect(r.error).toBe(`Wzór może mieć najwyżej ${EXPR_MAX} znaków`);
	});

	test("nothing runs: names of code are just unknown names", () => {
		for (const src of ["constructor", "alert(1)", "__proto__", "x.constructor"])
			expect(parseExpr(src).ok).toBe(false);
	});
});

describe("exprLatex: the formula as LaTeX, for setting it", () => {
	test.each([
		["x^3 - 3x + 1", "x^{3}-3x+1"],
		["1/(x - 1)", "\\frac{1}{x-1}"],
		["sqrt(x - 2)", "\\sqrt{x-2}"],
		["|x| - 1", "\\left|x\\right|-1"],
		["2sin(x) + 1", "2\\sin\\left(x\\right)+1"],
		["log_2(x)", "\\log_{2}\\left(x\\right)"],
		["e^(2x)", "e^{2x}"],
		["(x+1)^2", "\\left(x+1\\right)^{2}"],
		["-x^2", "-x^{2}"],
		["2*3", "2\\cdot 3"],
		["x - (x - 1)", "x-\\left(x-1\\right)"],
		["2pi", "2\\pi"],
		["0.5x", "0.5x"],
	])("%s", (src, tex) => {
		const r = parseExpr(src);
		expect(r.ok).toBe(true);
		if (r.ok) expect(exprLatex(r.node)).toBe(tex);
	});
});
