import { describe, expect, test } from "vitest";
import type { Stroke } from "./board";
import {
	angleFromLines,
	angleFromPlaces,
	construct,
	lineAt,
	measuresOf,
	tickAt,
	toolsFor,
} from "./fig-cons";
import {
	addSegment,
	layoutOf,
	type Mark,
	marksOf,
	removeMark,
	renameMark,
	snapAt,
	type Target,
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
/** A(100,280) B(340,280) C(160,100): corners v0 and so on, whatever their order. */
const triangle = shape("triangle", {
	verts: [
		[0.25, 0],
		[1, 1],
		[0, 1],
	],
});
const circle = shape("ellipse", { points: [pt(100, 100), pt(300, 300)] });
const ids = () => {
	let n = 0;
	return () => `m${++n}`;
};
const withMarks = (el: Stroke, marks: Mark[]): Stroke => ({ ...el, marks });
const place = (el: Stroke, at: Vec): Target => {
	const t = snapAt(el, at, 6);
	if (!t) throw new Error(`nothing at ${at}`);
	return t;
};
const round = (p: Vec) => p.map(Math.round);
const segments = (el: Stroke) =>
	layoutOf(el).segments.map((s) => [round(s.a), round(s.b)]);
const run = (
	el: Stroke,
	name: Parameters<typeof construct>[1],
	at: Vec[],
	id = ids(),
): Stroke => {
	const r = construct(el, name, at, 6, id, "#d6455d");
	if (!r || "error" in r) throw new Error(`failed: ${JSON.stringify(r)}`);
	if (!("marks" in r)) throw new Error("not enough places");
	return withMarks(el, r.marks);
};

describe("ready constructions in a polygon (R-158)", () => {
	test("the altitude stands on the side at a right angle, marked", () => {
		const el = run(triangle, "alt", [
			[160, 100],
			[250, 280],
		]);
		expect(segments(el)).toEqual([
			[
				[160, 100],
				[160, 280],
			],
		]);
		expect(layoutOf(el).angles).toHaveLength(1);
		expect(layoutOf(el).angles[0].right).toBe(true);
	});

	test("it follows when a vertex is dragged", () => {
		const el = run(triangle, "alt", [
			[160, 100],
			[250, 280],
		]);
		const moved = {
			...el,
			verts: [
				[0.5, 0],
				[1, 1],
				[0, 1],
			] as Vec[],
		};
		expect(segments(moved)).toEqual([
			[
				[220, 100],
				[220, 280],
			],
		]);
	});

	test("outside the side, the side is drawn on to its foot", () => {
		const obtuse = shape("triangle", {
			verts: [
				[0, 0],
				[1, 1],
				[0.5, 1],
			],
		});
		const el = run(obtuse, "alt", [
			[100, 100],
			[280, 280],
		]);
		expect(layoutOf(el).extensions.map((x) => x.map(round))).toEqual([
			[
				[220, 280],
				[100, 280],
			],
		]);
	});

	test("a vertex has no altitude on its own side", () => {
		expect(
			construct(
				triangle,
				"alt",
				[
					[100, 280],
					[250, 280],
				],
				6,
				ids(),
				"#000",
			),
		).toHaveProperty("error");
	});

	test("the median goes to the middle of the side", () => {
		const el = run(triangle, "med", [
			[160, 100],
			[250, 280],
		]);
		expect(segments(el)[0][1]).toEqual([220, 280]);
	});

	test("the bisector halves the angle and marks both halves", () => {
		const el = run(shape("rect"), "bis", [[100, 280]]);
		// 45 degrees from the corner of a 240 by 180 rectangle ends on the top side.
		expect(segments(el)).toEqual([
			[
				[100, 280],
				[280, 100],
			],
		]);
		expect(layoutOf(el).angles.map((a) => Math.round(a.degrees))).toEqual([
			45, 45,
		]);
	});

	test("the perpendicular bisector of a side, with its right angle", () => {
		const el = run(shape("rect"), "perp", [[200, 280]]);
		expect(segments(el)).toEqual([
			[
				[220, 280],
				[220, 100],
			],
		]);
		expect(layoutOf(el).angles[0].right).toBe(true);
	});

	test("the midline joins the middles of two sides", () => {
		const el = run(triangle, "midline", [
			[130, 190],
			[250, 190],
		]);
		expect(segments(el)).toEqual([
			[
				[130, 190],
				[250, 190],
			],
		]);
	});

	test("a diagonal joins two vertices that share no side", () => {
		const el = run(shape("rect"), "diag", [
			[100, 280],
			[340, 100],
		]);
		expect(segments(el)).toHaveLength(1);
		expect(
			construct(
				shape("rect"),
				"diag",
				[
					[100, 280],
					[340, 280],
				],
				6,
				ids(),
				"#000",
			),
		).toHaveProperty("error");
	});
});

describe("ready constructions in a circle", () => {
	test("radius and diameter", () => {
		expect(segments(run(circle, "radius", [[300, 200]]))).toEqual([
			[
				[200, 200],
				[300, 200],
			],
		]);
		expect(segments(run(circle, "diameter", [[300, 200]]))).toEqual([
			[
				[300, 200],
				[100, 200],
			],
		]);
	});

	test("a chord joins two places of the circle", () => {
		const el = run(circle, "chord", [
			[300, 200],
			[200, 100],
		]);
		expect(segments(el)).toEqual([
			[
				[300, 200],
				[200, 100],
			],
		]);
	});

	test("the tangent is at right angles to the radius and has no dots at its ends", () => {
		const el = run(circle, "tangent", [[300, 200]]);
		const [[a, b]] = segments(el);
		expect([a[0], b[0]]).toEqual([300, 300]);
		expect(Math.abs(a[1] - b[1])).toBe(120);
		expect(layoutOf(el).points.filter((p) => !p.fixed)).toHaveLength(1);
		const gone = removeMark(marksOf(el), layoutOf(el).segments[0].id);
		expect(gone.map((m) => m.kind)).toEqual(["pt"]);
	});

	test("which constructions a figure offers", () => {
		expect(toolsFor(circle)).toEqual([
			"radius",
			"diameter",
			"chord",
			"tangent",
		]);
		expect(toolsFor(shape("rect"))).toEqual([
			"diag",
			"alt",
			"med",
			"bis",
			"perp",
			"midline",
		]);
	});
});

describe("intersections", () => {
	const crossed = () => {
		const id = ids();
		let el = shape("rect");
		for (const [a, b] of [
			[
				[100, 280],
				[340, 100],
			],
			[
				[100, 100],
				[340, 280],
			],
		] as Vec[][]) {
			const r = addSegment(el, place(el, a), place(el, b), id, "#000");
			el = withMarks(el, r?.marks as Mark[]);
		}
		return { el, id };
	};

	test("where two segments cross, a point can be taken, and it stays there", () => {
		const { el, id } = crossed();
		const hit = place(el, [222, 188]);
		expect(round(hit.pos)).toEqual([220, 190]);
		const r = addSegment(el, hit, place(el, [220, 100]), id, "#000");
		const next = withMarks(el, r?.marks as Mark[]);
		const wide = { ...next, points: [pt(100, 100), pt(540, 280)] };
		expect(round(layoutOf(wide).points[0].pos)).toEqual([320, 190]);
	});

	test("without one of its lines the point goes too, with what hung on it", () => {
		const { el, id } = crossed();
		const r = addSegment(
			el,
			place(el, [220, 190]),
			place(el, [220, 100]),
			id,
			"#000",
		);
		const left = removeMark(r?.marks as Mark[], marksOf(el)[0].id);
		expect(left.map((m) => m.kind)).toEqual(["seg", "pt"]);
	});
});

describe("angles and equal marks", () => {
	test("three places give an angle with the next greek letter", () => {
		const id = ids();
		const el = triangle;
		const r = angleFromPlaces(
			el,
			[place(el, [340, 280]), place(el, [100, 280]), place(el, [160, 100])],
			id,
			"#000",
		);
		const a = layoutOf(withMarks(el, r?.marks as Mark[])).angles[0];
		expect([a.name, Math.round(a.degrees), a.right]).toEqual(["α", 72, false]);
	});

	test("two sides with a shared end give the angle between them", () => {
		const el = shape("rect");
		const bottom = lineAt(el, [200, 280], 6);
		const left = lineAt(el, [100, 190], 6);
		const r = angleFromLines(el, bottom as never, left as never, ids(), "#000");
		const a = layoutOf(withMarks(el, (r as { marks: Mark[] }).marks)).angles[0];
		expect([round(a.at), a.right, a.name]).toEqual([[100, 280], true, ""]);
		expect(
			angleFromLines(
				el,
				bottom as never,
				lineAt(el, [200, 100], 6) as never,
				ids(),
				"#000",
			),
		).toBeNull();
	});

	test("an angle is renamed and can have two arcs", () => {
		const el = run(shape("rect"), "bis", [[100, 280]]);
		const angle = marksOf(el).find((m) => m.kind === "ang") as Mark;
		const named = renameMark(marksOf(el), angle.id, "30°");
		expect(layoutOf(withMarks(el, named)).angles[0].name).toBe("30°");
		const double = named.map((m) =>
			m.id === angle.id && m.kind === "ang" ? { ...m, double: true } : m,
		);
		expect(layoutOf(withMarks(el, double)).angles[0].double).toBe(true);
	});

	test("ticks go on a part of a side: once, twice, three times, gone", () => {
		const id = ids();
		let el = run(
			triangle,
			"med",
			[
				[160, 100],
				[250, 280],
			],
			id,
		);
		const seen: number[] = [];
		for (let i = 0; i < 4; i++) {
			const r = tickAt(el, [160, 280], 6, id);
			el = withMarks(el, r?.marks as Mark[]);
			const s = layoutOf(el).segments.find(
				(x) => round(x.a)[1] === 280 && round(x.b)[1] === 280,
			);
			seen.push(s?.ticks ?? 0);
			if (s)
				expect([round(s.a)[0], round(s.b)[0]].toSorted()).toEqual([100, 220]);
		}
		expect(seen).toEqual([1, 2, 3, 0]);
		expect(layoutOf(el).segments).toHaveLength(1);
	});

	test("ticks on a drawn segment keep it", () => {
		let el = run(shape("rect"), "diag", [
			[100, 280],
			[340, 100],
		]);
		for (let i = 0; i < 4; i++)
			el = withMarks(el, tickAt(el, [160, 235], 6, ids())?.marks as Mark[]);
		expect(layoutOf(el).segments).toHaveLength(1);
		expect(layoutOf(el).segments[0].ticks).toBe(0);
	});
});

describe("measures and marks from outside", () => {
	test("a tangent is a line without a length", () => {
		const texts = measuresOf(run(circle, "tangent", [[300, 200]])).map(
			(m) => m.text,
		);
		expect(texts).toEqual(["r = 2,5"]);
	});

	test("a vertex with marked angles shows theirs only, none on top of another", () => {
		const el = run(shape("rect"), "bis", [[100, 280]]);
		const near = measuresOf(el).filter(
			(m) =>
				Math.hypot(m.pos[0] - 100, m.pos[1] - 280) < 110 &&
				m.text.endsWith("°"),
		);
		expect(near.map((m) => m.text)).toEqual(["45°", "45°"]);
		const [a, b] = near;
		expect(
			Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]),
		).toBeGreaterThan(24);
	});

	test("lengths are in squares of the grid, angles in degrees", () => {
		const texts = measuresOf(shape("rect")).map((m) => m.text);
		expect(texts).toContain("6");
		expect(texts).toContain("4,5");
		expect(texts.filter((t) => t === "90°")).toHaveLength(4);
	});

	test("references that go round in a circle or nowhere are dropped", () => {
		const el = shape("rect", {
			marks: [
				{ id: "a", kind: "pt", on: { opp: "b" }, name: "A" },
				{ id: "b", kind: "pt", on: { opp: "a" }, name: "B" },
				{ id: "x", kind: "pt", on: { x: ["nope", "e0"] }, name: "X" },
				{ id: "g", kind: "ang", p: ["v0", "v1", "zzz"], name: "α" },
				{ id: "ok", kind: "ang", p: ["v0", "v1", "v2"], name: "α" },
			],
		});
		expect(marksOf(el).map((m) => m.id)).toEqual(["ok"]);
	});
});
