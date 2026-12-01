import { describe, expect, test } from "vitest";
import { penCursor, toolCursor } from "./tool-cursor";

describe("toolCursor", () => {
	test("tells the tools apart at a glance", () => {
		expect(toolCursor("select")).toBe("default");
		expect(toolCursor("text")).toBe("text");
		expect(toolCursor("line")).toBe("crosshair");
		expect(toolCursor("shape")).toBe("crosshair");
		expect(toolCursor("pan")).toBe("grab");
	});

	test("while turning, the cursor is a turning arrow whatever the tool", () => {
		const turn = toolCursor("select", false, true);
		expect(turn).toMatch(/^url\("data:image\/svg\+xml[^"]+"\) 12 12, /);
		expect(toolCursor("pen", false, true)).toBe(turn);
		expect(turn).not.toBe(toolCursor("select"));
	});

	test("the hand closes while the board is being dragged", () => {
		expect(toolCursor("pan", true)).toBe("grabbing");
		expect(toolCursor("pen", true)).toBe("grabbing"); // a right-button pan with any tool
	});

	test("the pen, highlighter and eraser get their own icon with a hotspot and a fallback", () => {
		const pen = toolCursor("pen");
		const highlighter = toolCursor("highlighter");
		const eraser = toolCursor("eraser");
		expect(pen).toMatch(
			/^url\("data:image\/svg\+xml[^"]+"\) \d+ \d+, crosshair$/,
		);
		expect(highlighter).toMatch(
			/^url\("data:image\/svg\+xml[^"]+"\) 3 20, crosshair$/,
		);
		expect(eraser).toMatch(
			/^url\("data:image\/svg\+xml[^"]+"\) \d+ \d+, cell$/,
		);
		expect(pen).not.toBe(eraser);
		expect(highlighter).not.toBe(pen);
		expect(highlighter).not.toBe(eraser);
	});

	test("the eraser cursor is as big as the eraser, 20 px", () => {
		const svg = decodeURIComponent(toolCursor("eraser"));
		expect(svg).toContain('width="22"'); // 20 px circle plus an outline on each side
		expect(svg).toContain('r="10"');
	});
});

describe("penCursor (R-129)", () => {
	const tools = [
		"pen",
		"highlighter",
		"eraser",
		"pan",
		"line",
		"shape",
		"text",
		"select",
		"laser",
		"plane",
	] as const;

	test("every tool has a picture, as tablets show no cursor for a pen", () => {
		for (const tool of tools) {
			const c = penCursor(tool);
			expect(c.src).toMatch(/^data:image\/svg\+xml,/);
			expect(c.x).toBeGreaterThanOrEqual(0);
			expect(c.y).toBeGreaterThanOrEqual(0);
		}
		const seen = new Set(
			[
				"pen",
				"highlighter",
				"eraser",
				"pan",
				"line",
				"text",
				"select",
				"laser",
			].map((t) => penCursor(t as (typeof tools)[number]).src),
		);
		expect(seen.size).toBe(8); // the tools are told apart at a glance
	});

	test("the pen, highlighter, eraser and laser look as the mouse cursor on a PC", () => {
		for (const tool of ["pen", "highlighter", "eraser", "laser"] as const) {
			const c = penCursor(tool);
			expect(toolCursor(tool)).toContain(`url("${c.src}") ${c.x} ${c.y},`);
		}
	});

	test("the eraser's ring is centred on the tip, so it shows what it will erase", () => {
		const c = penCursor("eraser");
		expect(decodeURIComponent(c.src)).toContain('r="10"');
		expect([c.x, c.y]).toEqual([11, 11]);
	});

	test("turning and moving the board win over the tool", () => {
		expect(penCursor("pen", false, true)).toEqual(
			penCursor("select", false, true),
		);
		expect(penCursor("pen", true)).toEqual(penCursor("pan"));
	});
});
