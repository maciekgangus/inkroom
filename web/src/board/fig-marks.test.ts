import { describe, expect, test } from "vitest";
import type { Stroke } from "./board";
import { strokeBounds } from "./bounds";
import { parseClipboard, serializeSelection } from "./clipboard";
import {
	addSegment,
	figureOf,
	labelVertices,
	layoutOf,
	MAX_MARKS,
	type Mark,
	marksOf,
	placePoint,
	removeMark,
	renameMark,
	snapAt,
} from "./fig-marks";

type Vec = [number, number];
const pt = (x: number, y: number) => [x, y, 0.5] as [number, number, number];
const shape = (kind: Stroke["kind"], extra: Partial<Stroke> = {}): Stroke => ({
	id: "s",
	authorId: "a",
	color: "#111111",
	size: 4,
	z: 1,
	kind,
	points: [pt(100, 100), pt(340, 280)],
	...extra,
});
const ids = () => {
	let n = 0;
	return () => `m${++n}`;
};
const named = (el: Stroke) =>
	layoutOf(el).points.map((p) => [p.name, p.pos.map(Math.round)]);
const withMarks = (el: Stroke, marks: Mark[]): Stroke => ({ ...el, marks });

describe("which elements are figures (R-158)", () => {
	test("polygons and round shapes are, lines, strokes, solids and sheets are not", () => {
		for (const kind of [
			"rect",
			"triangle",
			"trapezoid",
			"rhombus",
			"pentagon",
			"star",
			"ellipse",
			"semicircle",
			"quadrant",
		] as const)
			expect(figureOf(shape(kind)), kind).not.toBeNull();
		for (const kind of [
			"line",
			"stroke",
			"cube",
			"sphere",
			"sine",
			"plane",
			"space",
			"text",
			"image",
		] as const)
			expect(figureOf(shape(kind)), kind).toBeNull();
	});
});

describe("letters of the vertices", () => {
	test("A is the lower left corner, then counterclockwise", () => {
		const el = shape("rect");
		expect(named(withMarks(el, labelVertices(el, ids())))).toEqual(
			expect.arrayContaining([
				["A", [100, 280]],
				["B", [340, 280]],
				["C", [340, 100]],
				["D", [100, 100]],
			]),
		);
	});

	test("a circle gets its centre O", () => {
		const el = shape("ellipse");
		expect(named(withMarks(el, labelVertices(el, ids())))).toEqual([
			["O", [220, 190]],
		]);
	});

	test("a corner that has a letter keeps it and the others take free ones", () => {
		const el = shape("rect");
		const first = placePoint(el, { v: 0 }, ids()) as { marks: Mark[] };
		const renamed = withMarks(
			el,
			renameMark(first.marks, first.marks[0].id, "B"),
		);
		const all = labelVertices(renamed, () => `x${Math.random()}`);
		const names = all.map((m) => (m.kind === "pt" ? m.name : ""));
		expect(names.toSorted()).toEqual(["A", "B", "C", "D"]);
	});

	test("a hidden letter comes back", () => {
		const el = shape("rect");
		const all = labelVertices(el, ids());
		const hidden = withMarks(el, renameMark(all, all[0].id, ""));
		const back = labelVertices(hidden, ids());
		expect(back.every((m) => m.kind === "pt" && m.name !== "")).toBe(true);
		expect(back).toHaveLength(4);
	});

	test("digits and apostrophes are written as in a textbook", () => {
		const el = shape("rect");
		const all = labelVertices(el, ids());
		expect(renameMark(all, all[0].id, " A1 ")[0]).toMatchObject({ name: "A₁" });
		expect(renameMark(all, all[0].id, "A'")[0]).toMatchObject({ name: "A′" });
	});
});

describe("points and segments", () => {
	test("a point near the middle of a side is put in the middle", () => {
		const el = shape("rect");
		const hit = snapAt(el, [223, 283], 12);
		expect(hit?.pos.map(Math.round)).toEqual([220, 280]);
		expect(hit?.ratio).toBe("1 : 1");
	});

	test("a vertex wins over its sides, and nothing is found far away", () => {
		const el = shape("rect");
		expect(snapAt(el, [104, 277], 12)?.ref).toBe("v3");
		expect(snapAt(el, [600, 600], 12)).toBeNull();
	});

	test("points on sides get the letters P, Q, K", () => {
		let el = shape("rect");
		const id = ids();
		for (const at of [
			[220, 280],
			[340, 190],
			[220, 100],
		] as Vec[]) {
			const r = placePoint(el, snapAt(el, at, 12)?.on as never, id);
			el = withMarks(el, r?.marks as Mark[]);
		}
		expect(layoutOf(el).points.map((p) => p.name)).toEqual(["P", "Q", "K"]);
	});

	test("a diagonal between two vertices needs no points", () => {
		const el = shape("rect");
		const a = snapAt(el, [100, 280], 12);
		const b = snapAt(el, [340, 100], 12);
		const r = addSegment(el, a as never, b as never, ids(), "#ff0000");
		expect(r?.marks).toHaveLength(1);
		const seg = layoutOf(withMarks(el, r?.marks as Mark[])).segments[0];
		expect([seg.a, seg.b].map((p) => p.map(Math.round))).toEqual([
			[100, 280],
			[340, 100],
		]);
	});

	test("a segment to the middle of a side puts a point there, once", () => {
		const el = shape("rect");
		const a = snapAt(el, [100, 100], 12);
		const b = snapAt(el, [220, 280], 12);
		const r = addSegment(el, a as never, b as never, ids(), "#ff0000");
		expect(r?.marks.map((m) => m.kind)).toEqual(["pt", "seg"]);
		const again = withMarks(el, r?.marks as Mark[]);
		expect(
			addSegment(
				again,
				snapAt(again, [100, 100], 12) as never,
				snapAt(again, [220, 280], 12) as never,
				ids(),
				"#ff0000",
			),
		).toBeNull();
	});

	test("removing a point removes the segments that end in it", () => {
		const el = shape("rect");
		const r = addSegment(
			el,
			snapAt(el, [100, 100], 12) as never,
			snapAt(el, [220, 280], 12) as never,
			ids(),
			"#ff0000",
		);
		expect(removeMark(r?.marks as Mark[], "m1")).toEqual([]);
	});

	test("there is a limit of marks on a figure", () => {
		const marks: Mark[] = Array.from({ length: MAX_MARKS }, (_, i) => ({
			id: `p${i}`,
			kind: "pt",
			on: { in: [0.5, 0.5] },
			name: "",
		}));
		expect(placePoint(withMarks(shape("rect"), marks), { v: 0 }, ids())).toBe(
			null,
		);
	});
});

describe("marks follow their figure", () => {
	const el = shape("rect");
	const marked = withMarks(el, [
		{ id: "p", kind: "pt", on: { e: 2, t: 0.5 }, name: "M" },
		{ id: "q", kind: "pt", on: { in: [0.25, 0.5] }, name: "Q" },
	]);

	test("when it is moved and stretched", () => {
		const bigger = { ...marked, points: [pt(0, 0), pt(400, 400)] };
		expect(named(bigger)).toEqual([
			["M", [200, 400]],
			["Q", [100, 200]],
		]);
	});

	test("when it is turned", () => {
		const turned = { ...marked, rot: Math.PI };
		expect(named(turned)[0]).toEqual(["M", [220, 100]]);
	});

	test("when a vertex is dragged", () => {
		const verts: Vec[] = [
			[0, 0],
			[1, 0],
			[1, 1],
			[0.5, 1],
		];
		expect(named({ ...marked, kind: "parallelogram", verts })[0]).toEqual([
			"M",
			[280, 280],
		]);
	});

	test("the box of the element makes room for the letters", () => {
		expect(strokeBounds(marked).maxY).toBeGreaterThan(
			strokeBounds(el).maxY + 20,
		);
	});
});

describe("marks that come from outside", () => {
	test("broken entries are dropped", () => {
		const marks = [
			{ id: "p", kind: "pt", on: { v: 0 }, name: "A" },
			{ id: "bad", kind: "pt", on: { v: 99 }, name: "A" },
			{ id: "nan", kind: "pt", on: { e: 0, t: Number.NaN }, name: "A" },
			{ id: "lost", kind: "seg", a: "v0", b: "nowhere" },
			{ id: "ok", kind: "seg", a: "p", b: "v2" },
			{ id: "what", kind: "zzz" },
			null,
		];
		const el = shape("rect", { marks: marks as never });
		expect(marksOf(el).map((m) => m.id)).toEqual(["p", "ok"]);
	});

	test("they travel through the clipboard", () => {
		const el = shape("rect", {
			marks: [{ id: "p", kind: "pt", on: { v: 0 }, name: "A" }],
		});
		const clip = parseClipboard(serializeSelection([el], "b"));
		expect(clip?.elements[0].marks).toEqual(el.marks);
	});
});
