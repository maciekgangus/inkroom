import { describe, expect, test } from "vitest";
import type { Stroke } from "./board";
import type { PlaneFn } from "./functions";
import {
	applyStyle,
	capabilities,
	dashOptions,
	planeOf,
	spaceOf,
	styleOf,
} from "./style";

const base = { id: "e", authorId: "a", color: "#111", size: 4, z: 0 };
const pts = (...p: [number, number][]) =>
	p.map(([x, y]) => [x, y, 0.5] as [number, number, number]);
const freehand: Stroke = { ...base, points: pts([0, 0], [5, 5]) };
const line: Stroke = { ...base, kind: "line", points: pts([0, 0], [5, 5]) };
const rect: Stroke = { ...base, kind: "rect", points: pts([0, 0], [5, 5]) };
const circle: Stroke = { ...base, kind: "circle", points: pts([0, 0], [5, 0]) };
const ellipse: Stroke = {
	...base,
	kind: "ellipse",
	points: pts([0, 0], [10, 5]),
};
const text: Stroke = {
	...base,
	kind: "text",
	text: "hi",
	size: 5,
	points: pts([0, 0]),
};
const image: Stroke = {
	...base,
	kind: "image",
	src: "x",
	points: pts([0, 0], [5, 5]),
};

describe("applyStyle", () => {
	test("colour applies to everything except images", () => {
		for (const el of [freehand, line, rect, circle, text])
			expect(applyStyle(el, { color: "#f00" }).color).toBe("#f00");
		expect(applyStyle(image, { color: "#f00" }).color).toBe("#111");
	});

	test("size is the line width, but for a text it is the font size", () => {
		expect(applyStyle(rect, { size: 10 }).size).toBe(10);
		const t = applyStyle(text, { size: 10 });
		expect(t.fontSize).toBe(40);
		expect(t.size).toBe(10);
		expect(applyStyle(image, { size: 10 }).size).toBe(4);
	});

	test("dash applies to lines and shapes, not to freehand strokes, text or images", () => {
		for (const el of [line, rect, circle])
			expect(applyStyle(el, { dash: "dashed" }).dash).toBe("dashed");
		for (const el of [text, image])
			expect(applyStyle(el, { dash: "dashed" }).dash).toBeUndefined();
	});

	test("solid dash removes the field", () => {
		const dashed = applyStyle(line, { dash: "dotted" });
		expect("dash" in applyStyle(dashed, { dash: "solid" })).toBe(false);
	});

	test("fill applies to rectangles and circles, and null removes it", () => {
		expect(applyStyle(rect, { fill: "#0f0" }).fill).toBe("#0f0");
		expect(applyStyle(circle, { fill: "#0f0" }).fill).toBe("#0f0");
		expect(applyStyle(ellipse, { fill: "#0f0" }).fill).toBe("#0f0");
		expect(applyStyle(line, { fill: "#0f0" }).fill).toBeUndefined();
		const filled = applyStyle(rect, { fill: "#0f0" });
		expect("fill" in applyStyle(filled, { fill: null })).toBe(false);
	});

	test("opacity applies to everything, is kept within 0..1, and 1 removes the field", () => {
		for (const el of [freehand, line, rect, circle, text, image])
			expect(applyStyle(el, { opacity: 0.5 }).opacity).toBe(0.5);
		expect(applyStyle(rect, { opacity: 5 }).opacity).toBeUndefined();
		expect(applyStyle(rect, { opacity: -1 }).opacity).toBe(0);
	});

	test("does not change the original and leaves unrelated fields alone", () => {
		const r = { ...rect, rot: 0.4 };
		const out = applyStyle(r, { color: "#f00" });
		expect(r.color).toBe("#111");
		expect(out.rot).toBe(0.4);
		expect(out.points).toBe(r.points);
	});
});

describe("capabilities", () => {
	test("a mix offers what at least one element supports", () => {
		expect(capabilities([freehand])).toEqual({
			color: true,
			size: true,
			dash: true,
			arrow: false,
			fill: false,
			text: false,
			textOnly: false,
			numbers: false,
			plane: false,
			space: false,
		});
		expect(capabilities([rect, freehand])).toEqual({
			color: true,
			size: true,
			dash: true,
			arrow: false,
			fill: true,
			text: false,
			textOnly: false,
			numbers: false,
			plane: false,
			space: false,
		});
		expect(capabilities([text])).toEqual({
			color: true,
			size: true,
			dash: false,
			arrow: false,
			fill: false,
			text: true,
			textOnly: true,
			numbers: false,
			plane: false,
			space: false,
		});
		expect(capabilities([image])).toEqual({
			color: false,
			size: false,
			dash: false,
			arrow: false,
			fill: false,
			text: false,
			textOnly: false,
			numbers: false,
			plane: false,
			space: false,
		});
	});
});

describe("styleOf", () => {
	test("reads the current values from the first element", () => {
		const r: Stroke = {
			...rect,
			color: "#abc",
			size: 10,
			dash: "dashed",
			fill: "#0f0",
			opacity: 0.5,
			numbered: false,
		};
		expect(styleOf([r, line])).toEqual({
			color: "#abc",
			size: 10,
			fontSize: 0,
			font: "sans",
			dash: "dashed",
			arrow: "none",
			fill: "#0f0",
			opacity: 0.5,
			numbered: false,
		});
	});

	test("falls back to defaults", () => {
		expect(styleOf([freehand])).toEqual({
			color: "#111",
			size: 4,
			fontSize: 0,
			font: "sans",
			dash: "solid",
			arrow: "none",
			fill: null,
			opacity: 1,
			numbered: false,
		});
	});
});

describe("sliders (R-031)", () => {
	test("any width in pixels applies, kept between 1 and 50", () => {
		expect(applyStyle(rect, { size: 17 }).size).toBe(17);
		expect(applyStyle(rect, { size: 0 }).size).toBe(0.25);
		expect(applyStyle(rect, { size: 0.5 }).size).toBe(0.5); // finer than a pixel
		expect(applyStyle(text, { size: 0.5 }).size).toBe(1); // a text keeps whole sizes
		expect(applyStyle(rect, { size: 400 }).size).toBe(50);
	});

	test("a font size in pixels applies to a text only, kept between 4 and 400", () => {
		expect(applyStyle(text, { fontSize: 33 }).fontSize).toBe(33);
		expect(applyStyle(text, { fontSize: 1 }).fontSize).toBe(4);
		expect(applyStyle(text, { fontSize: 9999 }).fontSize).toBe(400);
		expect(applyStyle(rect, { fontSize: 33 }).fontSize).toBeUndefined();
	});

	test("a font family applies to a text only, and an unknown one is ignored (R-101)", () => {
		expect(applyStyle(text, { font: "mono" }).font).toBe("mono");
		expect(
			applyStyle({ ...text, font: "hand" }, { font: "sans" }).font,
		).toBeUndefined();
		expect(applyStyle(text, { font: "nope" as never }).font).toBeUndefined();
		expect(applyStyle(rect, { font: "mono" }).font).toBeUndefined();
		expect(styleOf([{ ...text, font: "serif" }]).font).toBe("serif");
		expect(styleOf([text]).font).toBe("sans");
	});

	test("a width applies to a text and makes it an area, never narrower than a few letters", () => {
		expect(applyStyle(text, { width: 300 }).width).toBe(300);
		expect(applyStyle(text, { width: 1 }).width).toBe(20);
		expect(applyStyle(rect, { width: 300 }).width).toBeUndefined();
	});

	test("styleOf reports the font size of a text", () => {
		expect(styleOf([{ ...text, fontSize: 33 }]).fontSize).toBe(33);
		expect(styleOf([text]).fontSize).toBe(24); // from the pen size 5
	});

	test("only texts are 'text only', so the panel knows to offer a font size", () => {
		expect(capabilities([text]).textOnly).toBe(true);
		expect(capabilities([text, text]).textOnly).toBe(true);
		expect(capabilities([text, rect]).textOnly).toBe(false);
		expect(capabilities([rect]).textOnly).toBe(false);
	});
});

describe("polygon shapes take fill and line style like other shapes (R-033)", () => {
	const poly = (kind: Stroke["kind"]): Stroke => ({
		...base,
		kind,
		points: pts([0, 0], [10, 5]),
	});
	test.each(["trapezoid", "rhombus", "parallelogram"] as const)(
		"%s",
		(kind) => {
			expect(capabilities([poly(kind)]).fill).toBe(true);
			expect(capabilities([poly(kind)]).dash).toBe(true);
			expect(applyStyle(poly(kind), { fill: "#0f0" }).fill).toBe("#0f0");
			expect(applyStyle(poly(kind), { dash: "dotted" }).dash).toBe("dotted");
		},
	);
});

describe("the natural pen style (R-037)", () => {
	test("it applies to freehand strokes only", () => {
		expect(applyStyle(freehand, { dash: "natural" }).dash).toBe("natural");
		for (const el of [line, rect, circle, text, image])
			expect(applyStyle(el, { dash: "natural" }).dash).toBeUndefined();
	});

	test("dashed and dotted apply to the pen too, not to text or images", () => {
		expect(applyStyle(freehand, { dash: "dashed" }).dash).toBe("dashed");
		expect(applyStyle(freehand, { dash: "dotted" }).dash).toBe("dotted");
		expect(applyStyle(text, { dash: "dashed" }).dash).toBeUndefined();
		expect(applyStyle(rect, { dash: "dotted" }).dash).toBe("dotted");
	});

	test("solid takes the natural style off again", () => {
		const natural = applyStyle(freehand, { dash: "natural" });
		expect(applyStyle(natural, { dash: "solid" }).dash).toBeUndefined();
	});

	test("the style row offers what the selection can take", () => {
		expect(dashOptions([freehand])).toEqual([
			"solid",
			"dashed",
			"dotted",
			"natural",
		]);
		expect(dashOptions([rect])).toEqual(["solid", "dashed", "dotted"]);
		expect(dashOptions([line, ellipse])).toEqual(["solid", "dashed", "dotted"]);
		expect(dashOptions([freehand, rect])).toEqual([
			"solid",
			"dashed",
			"dotted",
			"natural",
		]);
		expect(dashOptions([text])).toEqual(["solid"]);
		expect(dashOptions([image])).toEqual(["solid"]);
	});

	test("a freehand stroke now has a style row, a text or image still does not", () => {
		expect(capabilities([freehand]).dash).toBe(true);
		expect(capabilities([rect]).dash).toBe(true);
		expect(capabilities([text]).dash).toBe(false);
		expect(capabilities([image]).dash).toBe(false);
	});
});

describe("curves and the coordinate system have no inside to fill (R-039)", () => {
	const open = (kind: Stroke["kind"]): Stroke => ({
		...base,
		kind,
		points: pts([0, 0], [10, 5]),
	});
	test.each(["sine", "cosine", "bell", "scurve", "parabola", "axes"] as const)(
		"%s",
		(kind) => {
			expect(capabilities([open(kind)]).fill).toBe(false);
			expect(applyStyle(open(kind), { fill: "#0f0" }).fill).toBeUndefined();
			expect(capabilities([open(kind)]).dash).toBe(true);
			expect(applyStyle(open(kind), { dash: "dashed" }).dash).toBe("dashed");
		},
	);

	test("the shapes with an inside still take a fill", () => {
		for (const kind of [
			"triangle",
			"star",
			"roundrect",
			"cube",
			"sphere",
			"cone",
		] as const)
			expect(capabilities([open(kind)]).fill).toBe(true);
	});
});

describe("numbering the coordinate system", () => {
	const axes = {
		...base,
		kind: "axes",
		points: pts([0, 0], [100, 80]),
	} as Stroke;

	test("numbered switches on and off for a coordinate system", () => {
		const on = applyStyle(axes, { numbered: true });
		expect(on.numbered).toBe(true);
		expect(applyStyle(on, { numbered: false }).numbered).toBeUndefined();
	});

	test("other elements ignore it", () => {
		const rect = {
			...base,
			kind: "rect",
			points: pts([0, 0], [10, 10]),
		} as Stroke;
		expect(applyStyle(rect, { numbered: true }).numbered).toBeUndefined();
	});

	test("only a coordinate system offers it, and the panel shows its state", () => {
		expect(capabilities([axes]).numbers).toBe(true);
		expect(capabilities([{ ...axes, kind: "sine" } as Stroke]).numbers).toBe(
			false,
		);
		expect(styleOf([{ ...axes, numbered: true }]).numbered).toBe(true);
		expect(styleOf([axes]).numbered).toBe(false);
	});
});

describe("the coordinate plane's own settings (R-084)", () => {
	const plane = {
		...base,
		kind: "plane",
		numbered: true,
		points: pts([0, 0], [400, 400]),
	} as Stroke;

	test("the grid and the axes are switched off and on again (on is the usual state)", () => {
		const off = applyStyle(plane, { grid: false, showAxes: false });
		expect(off.grid).toBe(false);
		expect(off.showAxes).toBe(false);
		const on = applyStyle(off, { grid: true, showAxes: true });
		expect(on.grid).toBeUndefined();
		expect(on.showAxes).toBeUndefined();
	});

	test("the size of a cell is kept between 10 and 200", () => {
		expect(applyStyle(plane, { cell: 80 }).cell).toBe(80);
		expect(applyStyle(plane, { cell: 1 }).cell).toBe(10);
		expect(applyStyle(plane, { cell: 999 }).cell).toBe(200);
	});

	test("the numbers switch works for it, and colour and width are those of its axes", () => {
		expect(applyStyle(plane, { numbered: false }).numbered).toBeUndefined();
		expect(applyStyle(plane, { color: "#d32f2f" }).color).toBe("#d32f2f");
		expect(applyStyle(plane, { size: 6 }).size).toBe(6);
	});

	test("other elements ignore the plane's settings", () => {
		const rect = {
			...base,
			kind: "rect",
			points: pts([0, 0], [10, 10]),
		} as Stroke;
		const same = applyStyle(rect, { grid: false, showAxes: false, cell: 80 });
		expect(same.grid).toBeUndefined();
		expect(same.showAxes).toBeUndefined();
		expect(same.cell).toBeUndefined();
	});

	test("it takes no dashes and no fill, but the panel offers its settings", () => {
		expect(applyStyle(plane, { dash: "dashed" }).dash).toBeUndefined();
		const can = capabilities([plane]);
		expect(can.plane).toBe(true);
		expect(can.numbers).toBe(true);
		expect(can.fill).toBe(false);
		expect(can.dash).toBe(false);
		expect(capabilities([base as Stroke]).plane).toBe(false);
	});

	test("the panel reads them with their usual values when nothing is set", () => {
		expect(planeOf([plane])).toEqual({
			cell: 40,
			grid: true,
			showAxes: true,
			numbering: "numbers",
			fns: [],
			fnPoints: [],
			view: [0, 0],
		});
		expect(
			planeOf([
				{ ...plane, cell: 80, grid: false, showAxes: false, view: [2, -1] },
			]),
		).toEqual({
			cell: 80,
			grid: false,
			showAxes: false,
			numbering: "numbers",
			fns: [],
			fnPoints: [],
			view: [2, -1],
		});
	});

	test("the view of its graph is kept within a limit, and the origin in the middle is not stored (R-126)", () => {
		expect(applyStyle(plane, { view: [2.5, -1] }).view).toEqual([2.5, -1]);
		expect(applyStyle(plane, { view: [1e9, -1e9] }).view).toEqual([
			10000, -10000,
		]);
		const moved = { ...plane, view: [3, 4] } as Stroke;
		expect(applyStyle(moved, { view: [0, 0] }).view).toBeUndefined();
		expect(applyStyle(plane, { view: [Number.NaN, 1] }).view).toBeUndefined();
		expect(applyStyle(rect, { view: [1, 1] }).view).toBeUndefined();
	});
});

describe("the numbering of a coordinate plane: numbers, π or none (R-084)", () => {
	const plane = {
		...base,
		kind: "plane",
		numbered: true,
		points: pts([0, 0], [400, 400]),
	} as Stroke;

	test("π numbering is on, and the numbers go with it", () => {
		const pi = applyStyle(plane, { numbering: "pi" });
		expect(pi.numbered).toBe(true);
		expect(pi.pi).toBe(true);
	});

	test("numbers and none take it off again", () => {
		const pi = applyStyle(plane, { numbering: "pi" });
		const numbers = applyStyle(pi, { numbering: "numbers" });
		expect(numbers.numbered).toBe(true);
		expect(numbers.pi).toBeUndefined();
		const none = applyStyle(pi, { numbering: "none" });
		expect(none.numbered).toBeUndefined();
		expect(none.pi).toBeUndefined();
	});

	test("the panel reads which of the three is on", () => {
		expect(planeOf([plane]).numbering).toBe("numbers");
		expect(planeOf([{ ...plane, pi: true }]).numbering).toBe("pi");
		expect(planeOf([{ ...plane, numbered: undefined }]).numbering).toBe("none");
	});

	test("other elements ignore it", () => {
		const rect = {
			...base,
			kind: "rect",
			points: pts([0, 0], [10, 10]),
		} as Stroke;
		expect(applyStyle(rect, { numbering: "pi" }).pi).toBeUndefined();
	});
});

describe("functions on a coordinate plane (R-092)", () => {
	const plane = {
		...base,
		kind: "plane",
		points: pts([0, 0], [480, 480]),
	} as Stroke;
	const f: PlaneFn = {
		id: "f1",
		k: "linear",
		c: [1, 0],
		color: "#d32f2f",
		w: 2,
	};

	test("a list of functions is stored on the plane", () => {
		expect(applyStyle(plane, { fns: [f] }).fns).toEqual([f]);
		expect(planeOf([applyStyle(plane, { fns: [f] })]).fns).toEqual([f]);
	});

	test("an empty list removes the field", () => {
		const withFns = applyStyle(plane, { fns: [f] });
		expect("fns" in applyStyle(withFns, { fns: [] })).toBe(false);
	});

	test("a malformed list is ignored and a plane without functions has an empty list", () => {
		expect(
			applyStyle(plane, { fns: [{ ...f, c: [1, 9999] }] as never }).fns,
		).toBeUndefined();
		expect(planeOf([plane]).fns).toEqual([]);
	});

	test("only a plane takes functions", () => {
		expect(applyStyle(rect, { fns: [f] }).fns).toBeUndefined();
	});
});

describe("the 3D sheet's own settings (R-132)", () => {
	const sheet = {
		...base,
		kind: "space",
		numbered: true,
		solids: [{ id: "s1", k: "cube", d: [4], color: "#2b59c3" }],
		points: pts([0, 0], [480, 480]),
	} as Stroke;

	test("the switches are stored only when off, like the plane's", () => {
		const off = applyStyle(sheet, {
			grid: false,
			showAxes: false,
			labels: false,
			hidden: false,
			faces: false,
			numbered: false,
		});
		expect(off).toMatchObject({
			grid: false,
			showAxes: false,
			labels: false,
			hidden: false,
			faces: false,
		});
		expect(off.numbered).toBeUndefined();
		const on = applyStyle(off, { labels: true, hidden: true, faces: true });
		expect(on.labels).toBeUndefined();
		expect(on.hidden).toBeUndefined();
		expect(on.faces).toBeUndefined();
	});

	test("a new solid replaces the old one, made safe", () => {
		const out = applyStyle(sheet, {
			solid: { id: "s1", k: "cylinder", d: [99, 3], color: "#1f9d6b" },
		});
		expect(out.solids).toEqual([
			{ id: "s1", k: "cylinder", d: [8, 3], color: "#1f9d6b" },
		]);
		expect(
			applyStyle(sheet, { solid: { k: "teapot" } as never }).solids,
		).toEqual(sheet.solids);
	});

	test("the panel knows a 3D sheet and shows its settings", () => {
		expect(capabilities([sheet]).space).toBe(true);
		expect(capabilities([sheet]).plane).toBe(false);
		expect(capabilities([sheet]).dash).toBe(false);
		expect(spaceOf([sheet])).toMatchObject({
			solid: sheet.solids?.[0],
			grid: true,
			labels: true,
			numbered: true,
		});
	});

	test("the switches do nothing to other elements", () => {
		const r = { ...base, kind: "rect", points: pts([0, 0], [9, 9]) } as Stroke;
		expect(applyStyle(r, { labels: false, solid: sheet.solids?.[0] })).toEqual(
			r,
		);
	});
});

describe("the arrow head of a line (R-156)", () => {
	const line = {
		...base,
		kind: "line",
		points: pts([0, 0], [10, 0]),
	} as Stroke;
	const rect = {
		...base,
		kind: "rect",
		points: pts([0, 0], [10, 10]),
	} as Stroke;

	test("is set and taken away on lines only", () => {
		expect(applyStyle(line, { arrow: "end" }).arrow).toBe("end");
		expect(applyStyle(line, { arrow: "both" }).arrow).toBe("both");
		expect(
			applyStyle({ ...line, arrow: "end" }, { arrow: "none" }).arrow,
		).toBeUndefined();
		expect(applyStyle(rect, { arrow: "end" }).arrow).toBeUndefined();
	});

	test("the panel offers it when a line is selected and shows the first one's", () => {
		expect(capabilities([line]).arrow).toBe(true);
		expect(capabilities([rect]).arrow).toBe(false);
		expect(styleOf([{ ...line, arrow: "both" }]).arrow).toBe("both");
		expect(styleOf([line]).arrow).toBe("none");
	});
});
