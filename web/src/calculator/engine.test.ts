import { describe, expect, test } from "vitest";
import { type Angle, evaluate, formatNumber, type Token } from "./engine";

/** Splits "sin(30)+2" into the tokens the keys would give. */
const tokens = (s: string): Token[] =>
	s.match(/(sin⁻¹|cos⁻¹|tan⁻¹|sin|cos|tan|ln|log|abs|√)\(|⁻¹|./gu) ?? [];

const show = (s: string, angle: Angle = "deg") => {
	const r = evaluate(tokens(s), angle);
	return "error" in r ? r.error : formatNumber(r.value);
};

describe("calculator engine (R-159)", () => {
	test.each([
		["2+3×4", "14"],
		["(2+3)×4", "20"],
		["10−4−3", "3"],
		["8÷4÷2", "1"],
		["0,1+0,2", "0,3"],
		["−2²", "−4"],
		["(−2)²", "4"],
		["2^3^2", "512"],
		["2^−1", "0,5"],
		["5−−3", "8"],
		["2π", "6,28318530718"],
		["2(1+1)(3)", "12"],
		["(2+3", "5"],
	])("%s = %s", (expr, want) => expect(show(expr)).toBe(want));

	test.each([
		["50%", "0,5"],
		["200+10%", "220"],
		["200−10%", "180"],
		["50×10%", "5"],
		["200+10%×2", "200,2"],
	])("percent: %s = %s", (expr, want) => expect(show(expr)).toBe(want));

	test.each([
		["sin(30)", "0,5"],
		["cos(90)", "0"],
		["tan(45)", "1"],
		["sin⁻¹(1)", "90"],
		["cos⁻¹(0)", "90"],
		["tan⁻¹(1)", "45"],
		["ln(e)", "1"],
		["log(1000)", "3"],
		["√(16)+1", "5"],
		["abs(2−7)", "5"],
		["5!", "120"],
		["4⁻¹", "0,25"],
		["3²!", "362880"],
	])("scientific: %s = %s", (expr, want) => expect(show(expr)).toBe(want));

	test("radians", () => {
		expect(show("sin(π÷2)", "rad")).toBe("1");
		expect(show("sin(π)", "rad")).toBe("0");
		expect(show("cos⁻¹(−1)", "rad")).toBe("3,14159265359");
	});

	test.each([
		["1÷0", "Nie można dzielić przez zero"],
		["0⁻¹", "Nie można dzielić przez zero"],
		["√(−1)", "Poza dziedziną"],
		["ln(0)", "Poza dziedziną"],
		["sin⁻¹(2)", "Poza dziedziną"],
		["tan(90)", "Poza dziedziną"],
		["2,5!", "Poza dziedziną"],
		["171!", "Wynik za duży"],
		["10^999", "Wynik za duży"],
		["2+", "Niepełne wyrażenie"],
		["()", "Niepełne wyrażenie"],
		["2)", "Niepełne wyrażenie"],
		["1,2,3", "Niepełne wyrażenie"],
	])("error: %s", (expr, want) => expect(show(expr)).toBe(want));

	test("a result carried on keeps its full precision", () => {
		const third = evaluate(tokens("1÷3"), "deg");
		if ("error" in third) throw new Error(third.error);
		const r = evaluate([third.value, "×", "3"], "deg");
		expect(r).toEqual({ value: 1 });
	});

	test("very large and very small numbers use an exponent", () => {
		expect(formatNumber(1.5e21)).toBe("1,5e+21");
		expect(formatNumber(2e-10)).toBe("2e−10");
		expect(formatNumber(123456789012)).toBe("123456789012");
	});
});
