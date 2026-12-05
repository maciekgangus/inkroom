import { describe, expect, test } from "vitest";
import type { Stroke } from "./board";
import { construct } from "./fig-cons";
import {
	addSegment,
	labelVertices,
	type Mark,
	placePoint,
	snapAt,
	snapPlaces,
	type Target,
	tipOf,
} from "./fig-marks";

type Vec = [number, number];
const pt = (x: number, y: number) => [x, y, 0.5] as [number, number, number];
const rect: Stroke = {
	id: "s",
	authorId: "a",
	color: "#111111",
	size: 4,
	z: 1,
	kind: "rect",
	points: [pt(100, 100), pt(340, 280)],
};
const ids = () => {
	let n = 0;
	return () => `m${++n}`;
};
const at = (el: Stroke, p: Vec) => snapAt(el, p, 6) as Target;
const colors = (marks: Mark[]) =>
	marks.map((m) => `${m.kind}:${m.color ?? "-"}`);

describe("added points take the colour of the construction, like on a solid (R-158)", () => {
	test("a point on a side, and the ends a segment puts there", () => {
		const r = placePoint(rect, { e: 0, t: 0.5 }, ids(), "#d6455d");
		expect(colors(r?.marks as Mark[])).toEqual(["pt:#d6455d"]);
		const s = addSegment(
			rect,
			at(rect, [100, 100]),
			at(rect, [220, 280]),
			ids(),
			"#1f9d6b",
		);
		expect(colors(s?.marks as Mark[])).toEqual(["pt:#1f9d6b", "seg:#1f9d6b"]);
	});

	test("the foot of a construction too", () => {
		const r = construct(
			rect,
			"med",
			[
				[100, 100],
				[220, 280],
			],
			6,
			ids(),
			"#2b59c3",
		) as { marks: Mark[] };
		expect(colors(r.marks)).toEqual(["pt:#2b59c3", "seg:#2b59c3"]);
	});

	test("the letters of the vertices stay in the ink of the figure", () => {
		expect(labelVertices(rect, ids()).every((m) => !m.color)).toBe(true);
		const r = placePoint(rect, { v: 0 }, ids(), "#d6455d");
		expect(colors(r?.marks as Mark[])).toEqual(["pt:-"]);
	});
});

describe("the places to take and their names", () => {
	test("vertices and the middles of the sides are shown", () => {
		expect(snapPlaces(rect).map((p) => p.map(Math.round))).toEqual([
			[100, 100],
			[340, 100],
			[340, 280],
			[100, 280],
			[220, 100],
			[340, 190],
			[220, 280],
			[100, 190],
		]);
	});

	test("a round figure shows its centre and the quarters of its circle", () => {
		const circle: Stroke = {
			...rect,
			kind: "ellipse",
			points: [pt(100, 100), pt(300, 300)],
		};
		expect(snapPlaces(circle)).toHaveLength(5);
	});

	test("what a press would take is named", () => {
		const el = { ...rect, marks: labelVertices(rect, ids()) };
		expect(tipOf(el, at(el, [100, 280]))).toBe("Wierzchołek A");
		expect(tipOf(el, at(el, [220, 280]))).toBe("Środek AB");
		expect(tipOf(el, at(el, [180, 280]))).toBe("Podział AB 1 : 2");
		expect(tipOf(el, at(el, [200, 281]))).toBe("Na boku AB");
		expect(tipOf(el, at(el, [200, 200]))).toBe("Wewnątrz figury");
		expect(tipOf(rect, at(rect, [100, 280]))).toBe("Wierzchołek");
		expect(tipOf(rect, at(rect, [220, 280]))).toBe("Środek boku");
	});
});
