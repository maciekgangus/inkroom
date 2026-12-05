import { beforeEach, describe, expect, test } from "vitest";
import type { Settings } from "./board/controller";
import {
	arrowFor,
	colorFor,
	HIGHLIGHTER_DEFAULT_OPACITY,
	HIGHLIGHTER_MORE_COLORS,
	HIGHLIGHTER_QUICK_COLORS,
	HIGHLIGHTER_SIZES,
	lineStyleFor,
	opacityFor,
	rememberArrow,
	rememberColor,
	rememberLineStyle,
	rememberOpacity,
	rememberSize,
	resetToolStyles,
	restoreStart,
	sizeFor,
	switchTool,
} from "./tool-style";

const make = (): Settings => ({
	tool: "pen",
	color: "#000",
	size: 2,
	lineStyle: "natural",
});

describe("line style per tool (R-097)", () => {
	beforeEach(() => resetToolStyles());

	test("starts with the natural pen for the pen and solid for line and shapes", () => {
		expect(lineStyleFor("pen")).toBe("natural");
		expect(lineStyleFor("line")).toBe("solid");
		expect(lineStyleFor("shape")).toBe("solid");
	});

	test("each tool gets back its own style when it is chosen again", () => {
		const s = make();
		rememberLineStyle("pen", "solid");
		switchTool(s, "line");
		expect(s.tool).toBe("line");
		expect(s.lineStyle).toBe("solid");
		rememberLineStyle("line", "dashed");
		switchTool(s, "shape");
		expect(s.lineStyle).toBe("solid");
		rememberLineStyle("shape", "dotted");
		switchTool(s, "pen");
		expect(s.lineStyle).toBe("solid");
		switchTool(s, "line");
		expect(s.lineStyle).toBe("dashed");
		switchTool(s, "shape");
		expect(s.lineStyle).toBe("dotted");
	});

	test("tools without a line style keep the current one", () => {
		const s = make();
		rememberLineStyle("pen", "dashed");
		switchTool(s, "pen");
		switchTool(s, "eraser");
		expect(s.lineStyle).toBe("dashed");
		switchTool(s, "pen");
		expect(s.lineStyle).toBe("dashed");
	});

	test("is remembered on the device", () => {
		rememberLineStyle("line", "dotted");
		expect(
			JSON.parse(localStorage.getItem("inkroom.toolStyles") ?? "{}"),
		).toEqual({
			line: "dotted",
		});
	});

	test("ignores a stored style the tool cannot draw", () => {
		localStorage.setItem(
			"inkroom.toolStyles",
			JSON.stringify({ line: "natural", pen: "bogus" }),
		);
		resetToolStyles(false);
		expect(lineStyleFor("line")).toBe("solid");
		expect(lineStyleFor("pen")).toBe("natural");
	});
});

describe("colour per tool (R-097)", () => {
	beforeEach(() => resetToolStyles());
	const RED = "#d32f2f";
	const BLUE = "#1976d2";
	const GREEN = "#388e3c";

	test("pen, line and shapes each get back their own colour", () => {
		const s = make();
		s.color = RED;
		rememberColor("pen", RED);
		switchTool(s, "line");
		s.color = BLUE;
		rememberColor("line", BLUE);
		switchTool(s, "shape");
		s.color = GREEN;
		rememberColor("shape", GREEN);
		switchTool(s, "pen");
		expect(s.color).toBe(RED);
		switchTool(s, "line");
		expect(s.color).toBe(BLUE);
		switchTool(s, "shape");
		expect(s.color).toBe(GREEN);
	});

	test("a tool never used inherits the colour in hand, then keeps it", () => {
		const s = make();
		s.color = RED;
		switchTool(s, "line"); // first use: red, as the pen had it
		expect(s.color).toBe(RED);
		switchTool(s, "pen");
		s.color = BLUE; // the pen changes later
		rememberColor("pen", BLUE);
		switchTool(s, "line");
		expect(s.color).toBe(RED); // the line kept the colour it started with
	});

	test("leaving a tool keeps the colour it had, even if nothing called remember", () => {
		const s = make();
		s.color = RED; // set without rememberColor
		switchTool(s, "line");
		s.color = BLUE;
		switchTool(s, "pen");
		expect(s.color).toBe(RED);
		switchTool(s, "line");
		expect(s.color).toBe(BLUE);
	});

	test("the eraser, the hand, the laser, text and the plane keep the colour in hand", () => {
		const s = make();
		s.color = RED;
		rememberColor("pen", RED);
		for (const tool of ["eraser", "pan", "laser", "text", "plane"] as const) {
			switchTool(s, tool);
			expect(s.color).toBe(RED);
		}
		expect(colorFor("pen")).toBe(RED);
	});

	test("is kept on the device next to the line styles", () => {
		rememberLineStyle("line", "dashed");
		rememberColor("line", BLUE);
		expect(
			JSON.parse(localStorage.getItem("inkroom.toolStyles") ?? "{}"),
		).toEqual({ line: "dashed", colors: { line: BLUE } });
		resetToolStyles(false);
		expect(colorFor("line")).toBe(BLUE);
		expect(lineStyleFor("line")).toBe("dashed");
	});

	test("data stored before colours existed still loads", () => {
		localStorage.setItem(
			"inkroom.toolStyles",
			JSON.stringify({ pen: "solid", line: "dashed" }),
		);
		resetToolStyles(false);
		expect(lineStyleFor("line")).toBe("dashed");
		expect(colorFor("line")).toBeUndefined();
	});

	test("ignores a stored colour that is not a colour", () => {
		localStorage.setItem(
			"inkroom.toolStyles",
			JSON.stringify({ colors: { pen: "red", line: 5, shape: BLUE } }),
		);
		resetToolStyles(false);
		expect(colorFor("pen")).toBeUndefined();
		expect(colorFor("line")).toBeUndefined();
		expect(colorFor("shape")).toBe(BLUE);
	});

	test("remembering a colour for a tool without one does nothing", () => {
		rememberColor("eraser", RED);
		expect(localStorage.getItem("inkroom.toolStyles")).toBeNull();
	});
});

describe("thickness, opacity and the last tool survive a reload (R-097)", () => {
	beforeEach(() => resetToolStyles());
	/** What a freshly opened page would read: the module forgets its copy, the storage stays. */
	const reload = () => resetToolStyles(false);

	test("thickness and opacity are kept per tool and come back on a switch", () => {
		const s = { ...make(), size: 4, opacity: 0.5 };
		switchTool(s, "line"); // the pen keeps 4 and 50 %, the line starts with them
		s.size = 1;
		s.opacity = 1;
		switchTool(s, "pen");
		expect(s.size).toBe(4);
		expect(s.opacity).toBe(0.5);
		switchTool(s, "line");
		expect(s.size).toBe(1);
		expect(s.opacity).toBe(1);
	});

	test("the thickness and opacity in hand go to the tool being left; a tool used first starts with them", () => {
		const s = { ...make(), size: 3, opacity: 0.4 };
		switchTool(s, "shape");
		expect(s.size).toBe(3);
		expect(s.opacity).toBe(0.4);
		expect(sizeFor("pen")).toBe(3);
		expect(opacityFor("pen")).toBe(0.4);
		expect(sizeFor("shape")).toBe(3);
	});

	test("everything stays after a reload, for each tool", () => {
		rememberColor("pen", "#ff0000");
		rememberSize("pen", 4);
		rememberOpacity("pen", 0.5);
		rememberLineStyle("line", "dashed");
		rememberColor("line", "#0000ff");
		rememberSize("line", 0.5);
		reload();
		expect(colorFor("pen")).toBe("#ff0000");
		expect(sizeFor("pen")).toBe(4);
		expect(opacityFor("pen")).toBe(0.5);
		expect(lineStyleFor("line")).toBe("dashed");
		expect(colorFor("line")).toBe("#0000ff");
		expect(sizeFor("line")).toBe(0.5);
		expect(sizeFor("shape")).toBeUndefined();
	});

	test("the page starts with the last drawing tool and its settings", () => {
		const s = make();
		switchTool(s, "line");
		rememberLineStyle("line", "dashed");
		rememberColor("line", "#0000ff");
		rememberSize("line", 4);
		reload();
		const fresh = make();
		restoreStart(fresh);
		expect(fresh.tool).toBe("line");
		expect(fresh.lineStyle).toBe("dashed");
		expect(fresh.color).toBe("#0000ff");
		expect(fresh.size).toBe(4);
	});

	test("with nothing stored the page starts with the pen and the defaults", () => {
		const fresh = { ...make(), color: "#111111", size: 2 };
		restoreStart(fresh);
		expect(fresh.tool).toBe("pen");
		expect(fresh.color).toBe("#111111");
		expect(fresh.size).toBe(2);
		expect(fresh.lineStyle).toBe("natural");
	});

	test("the eraser, the hand and the laser are not remembered as the last tool", () => {
		const s = make();
		switchTool(s, "shape");
		switchTool(s, "eraser");
		switchTool(s, "laser");
		reload();
		const fresh = make();
		restoreStart(fresh);
		expect(fresh.tool).toBe("shape");
	});

	test("what an earlier version stored is still read, and bad values are ignored", () => {
		localStorage.setItem(
			"inkroom.toolStyles",
			JSON.stringify({
				pen: "solid",
				colors: { pen: "#ff0000" },
				sizes: { pen: -3, line: "x", shape: 999 },
				opacities: { pen: 5, line: 0, shape: "half" },
				last: "eraser",
			}),
		);
		expect(lineStyleFor("pen")).toBe("solid");
		expect(colorFor("pen")).toBe("#ff0000");
		expect(sizeFor("pen")).toBeUndefined();
		expect(sizeFor("line")).toBeUndefined();
		expect(sizeFor("shape")).toBeUndefined();
		expect(opacityFor("pen")).toBeUndefined();
		expect(opacityFor("line")).toBeUndefined();
		const fresh = make();
		restoreStart(fresh);
		expect(fresh.tool).toBe("pen");
	});

	test("unreadable storage leaves the defaults", () => {
		localStorage.setItem("inkroom.toolStyles", "{not json");
		const fresh = make();
		restoreStart(fresh);
		expect(fresh.tool).toBe("pen");
		expect(sizeFor("pen")).toBeUndefined();
	});
});

describe("highlighter defaults and isolation (R-131)", () => {
	beforeEach(() => resetToolStyles());
	const reload = () => resetToolStyles(false);

	test("highlighter exposes its own quick colors, 14 palette colors, wide sizes and 35% default opacity", () => {
		expect(HIGHLIGHTER_QUICK_COLORS).toEqual(["#facc15", "#4ade80", "#f472b6"]);
		expect(HIGHLIGHTER_MORE_COLORS).toHaveLength(14);
		expect(
			new Set([...HIGHLIGHTER_QUICK_COLORS, ...HIGHLIGHTER_MORE_COLORS]).size,
		).toBe(17);
		expect(HIGHLIGHTER_SIZES).toEqual([15, 25, 45]);
		expect(HIGHLIGHTER_DEFAULT_OPACITY).toBe(0.35);
	});

	test("lineStyleFor highlighter defaults to solid and also allows natural", () => {
		expect(lineStyleFor("highlighter")).toBe("solid");
		rememberLineStyle("highlighter", "natural");
		reload();
		expect(lineStyleFor("highlighter")).toBe("natural");
	});

	test("switching pen -> highlighter -> pen applies highlighter defaults and never leaks opacity back to pen", () => {
		const s: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		switchTool(s, "highlighter");
		expect(s.tool).toBe("highlighter");
		expect(s.color).toBe("#facc15");
		expect(s.size).toBe(25);
		expect(s.opacity).toBe(0.35);
		expect(s.lineStyle).toBe("solid");

		switchTool(s, "pen");
		expect(s.tool).toBe("pen");
		expect(s.color).toBe("#111111");
		expect(s.size).toBe(2);
		expect(s.opacity).toBe(1);
		expect(s.lineStyle).toBe("natural");
	});

	test("switching pen -> highlighter -> never-used line gives line the pen settings, not highlighter defaults", () => {
		const s: Settings = {
			tool: "pen",
			color: "#d32f2f",
			size: 4,
			opacity: 0.8,
			lineStyle: "natural",
		};
		switchTool(s, "highlighter");
		expect(s.color).toBe("#facc15");
		switchTool(s, "line");
		expect(s.color).toBe("#d32f2f");
		expect(s.size).toBe(4);
		expect(s.opacity).toBe(0.8);
		expect(s.lineStyle).toBe("solid");
	});

	test("modified highlighter settings persist across switches and reloads", () => {
		const s: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		switchTool(s, "highlighter");
		s.color = "#4ade80";
		rememberColor("highlighter", "#4ade80");
		s.size = 20;
		rememberSize("highlighter", 20);
		s.opacity = 0.5;
		rememberOpacity("highlighter", 0.5);
		s.lineStyle = "dashed";
		rememberLineStyle("highlighter", "dashed");

		switchTool(s, "pen");
		expect(s.color).toBe("#111111");
		expect(s.opacity).toBe(1);

		reload();
		const fresh: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		switchTool(fresh, "highlighter");
		expect(fresh.color).toBe("#4ade80");
		expect(fresh.size).toBe(20);
		expect(fresh.opacity).toBe(0.5);
		expect(fresh.lineStyle).toBe("dashed");
	});

	test("reloading when last tool was highlighter with no saved props restores highlighter defaults", () => {
		const s: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		switchTool(s, "highlighter");
		reload();
		const fresh: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		restoreStart(fresh);
		expect(fresh.tool).toBe("highlighter");
		expect(fresh.color).toBe("#facc15");
		expect(fresh.size).toBe(25);
		expect(fresh.opacity).toBe(0.35);
		expect(fresh.lineStyle).toBe("solid");
	});

	test("switching highlighter -> laser -> reload restores highlighter (laser is never start tool)", () => {
		const s: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		switchTool(s, "highlighter");
		switchTool(s, "laser");
		reload();
		const fresh: Settings = {
			tool: "pen",
			color: "#111111",
			size: 2,
			lineStyle: "natural",
		};
		restoreStart(fresh);
		expect(fresh.tool).toBe("highlighter");
		expect(fresh.color).toBe("#facc15");
		expect(fresh.size).toBe(25);
		expect(fresh.opacity).toBe(0.35);
	});
});

describe("the arrow head of the line tool (R-156)", () => {
	beforeEach(() => resetToolStyles());

	test("is kept for the line tool and worn when it is picked again", () => {
		const s: Settings = { ...make(), tool: "line" };
		rememberArrow("end");
		expect(arrowFor()).toBe("end");
		switchTool(s, "pen");
		switchTool(s, "line");
		expect(s.arrow).toBe("end");
	});

	test("defaults to none and ignores what is not a head", () => {
		expect(arrowFor()).toBe("none");
		rememberArrow("sideways" as "end");
		expect(arrowFor()).toBe("none");
	});
});
