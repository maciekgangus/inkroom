import { beforeEach, describe, expect, test } from "vitest";
import { getExtraColor, resetExtraColor, setExtraColor } from "./extra-color";

describe("extraColor (R-079, R-131)", () => {
	beforeEach(() => {
		localStorage.clear();
		resetExtraColor();
	});

	test("stores pen and highlighter extra colors independently", () => {
		expect(getExtraColor()).toBeNull();
		expect(getExtraColor("highlighter")).toBeNull();

		setExtraColor("#7c3aed");
		expect(getExtraColor()).toBe("#7c3aed");
		expect(getExtraColor("highlighter")).toBeNull();

		setExtraColor("#fb923c", "highlighter");
		expect(getExtraColor()).toBe("#7c3aed");
		expect(getExtraColor("highlighter")).toBe("#fb923c");
		expect(localStorage.getItem("inkroom.extraColor")).toBe("#7c3aed");
		expect(localStorage.getItem("inkroom.highlighterExtraColor")).toBe(
			"#fb923c",
		);
	});

	test("resetExtraColor clears both slots and storage keys", () => {
		setExtraColor("#7c3aed");
		setExtraColor("#fb923c", "highlighter");
		resetExtraColor();
		expect(getExtraColor()).toBeNull();
		expect(getExtraColor("highlighter")).toBeNull();
		expect(localStorage.getItem("inkroom.extraColor")).toBeNull();
		expect(localStorage.getItem("inkroom.highlighterExtraColor")).toBeNull();
	});
});
