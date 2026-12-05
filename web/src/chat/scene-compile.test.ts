import { describe, expect, test } from "vitest";
import type { Stroke } from "../board/board";
import { evalFn, planeFrame } from "../board/functions";
import { textBox } from "../board/text";
import { placeOf } from "./capture";
import { splitAnswer } from "./scene";
import {
	answerSpot,
	compileAnswer,
	INK,
	type Place,
	SCENE_HEX,
} from "./scene-compile";

const block = (obj: object) => `\`\`\`inkroom\n${JSON.stringify(obj)}\n\`\`\``;
const plot = {
	type: "plot",
	x: [-1, 5],
	y: [-2, 4],
	fns: [{ f: "x^2 - 4x + 3" }],
	points: [{ at: [2, -1], label: "W" }],
	lines: [{ x: 2 }],
};
const compile = (md: string, ctx = {}) => compileAnswer(splitAnswer(md), ctx);
const asStroke = (el: object) =>
	({ id: "s", authorId: "a", z: 0, ...el }) as Stroke;

describe("compileAnswer: an answer becomes one task (R-157)", () => {
	test("a plain answer is one text in the column, in ink", () => {
		const out = compile("Wynik: $x=2$");
		expect(out.task).toHaveLength(1);
		expect(out.task[0]).toMatchObject({
			kind: "text",
			text: "Wynik: $x=2$",
			width: 480,
			color: INK,
		});
		expect(out.marks).toEqual([]);
	});

	test("every element of the answer is in the same task, so it moves as one", () => {
		const out = compile(`Tekst\n\n${block(plot)}\n\nKoniec`);
		expect(out.task.length).toBeGreaterThan(3);
		const tasks = new Set(out.task.map((e) => e.task));
		expect(tasks.size).toBe(1);
		expect([...tasks][0]).toBeTruthy();
	});

	test("blocks stand one under another in the order of the answer", () => {
		const out = compile(`Pierwszy\n\n${block(plot)}\n\nOstatni`);
		const first = out.task[0];
		const last = out.task.at(-1);
		const plane = out.task.find((e) => e.kind === "plane");
		expect(last?.text).toBe("Ostatni");
		const firstEnd = textBox(asStroke(first)).maxY;
		expect(plane?.points[0][1]).toBeGreaterThan(firstEnd);
		expect(last?.points[0][1]).toBeGreaterThan(plane?.points[1][1] ?? 0);
	});

	test("a card asked for by a block is the card of the whole task", () => {
		const out = compile(`Tekst\n\n${block({ ...plot, card: "white.grid" })}`);
		for (const e of out.task) expect(e.card).toBe("white.grid");
	});

	test("a drawing that cannot be read is counted and left out", () => {
		const out = compile("Tekst\n\n```inkroom\n{zepsute\n```");
		expect(out.failed).toBe(1);
		expect(out.task).toHaveLength(1);
	});
});

describe("a plot", () => {
	const out = compile(block(plot));
	const plane = out.task.find((e) => e.kind === "plane") as Stroke;

	test("is a coordinate plane showing the asked ranges, with the function as a formula", () => {
		const [a, b] = plane.points;
		const cell = plane.cell as number;
		expect((b[0] - a[0]) / cell).toBeCloseTo(6);
		expect((b[1] - a[1]) / cell).toBeCloseTo(6);
		expect(plane.view).toEqual([2, 1]);
		expect(plane.numbered).toBe(true);
		expect(plane.fns?.[0]).toMatchObject({ k: "expr", e: "x^2 - 4x + 3" });
	});

	test("its points sit where the plane draws them", () => {
		const [a, b] = plane.points;
		const fr = planeFrame(
			{ x0: a[0], y0: a[1], w: b[0] - a[0], h: b[1] - a[1] },
			plane.cell as number,
			plane.view,
		);
		const dot = out.task.find((e) => e.kind === "circle") as Stroke;
		expect(dot.points[0][0]).toBeCloseTo(fr.cx + 2 * fr.ux);
		expect(dot.points[0][1]).toBeCloseTo(fr.cy + 1 * fr.uy);
		// The vertex is on the curve.
		expect(evalFn(plane.fns?.[0] as never, 2)).toBe(-1);
		const label = out.task.find((e) => e.text === "$W$");
		expect(label).toBeTruthy();
		const line = out.task.find((e) => e.kind === "line") as Stroke;
		expect(line.dash).toBe("dashed");
		expect(line.points[0][0]).toBeCloseTo(fr.cx + 2 * fr.ux);
	});
});

describe("a figure", () => {
	const fig = {
		type: "figure",
		w: 100,
		h: 50,
		items: [
			{
				poly: [
					[0, 50],
					[100, 50],
					[50, 0],
				],
				labels: ["A", "B", "C"],
			},
			{
				arrow: [
					[0, 0],
					[100, 0],
				],
				both: true,
				color: "red",
			},
			{
				seg: [
					[50, 0],
					[50, 50],
				],
				dash: true,
			},
		],
	};
	const out = compile(block(fig));

	test("a polygon keeps its corners as vertices of its box, and its names as formulas", () => {
		const poly = out.task.find((e) => e.kind === "triangle") as Stroke;
		expect(poly.verts).toEqual([
			[0, 1],
			[1, 1],
			[0.5, 0],
		]);
		const names = out.task.filter((e) => e.kind === "text").map((e) => e.text);
		expect(names).toEqual(["$A$", "$B$", "$C$"]);
	});

	test("an arrow is a line with heads, a dashed segment a dashed line", () => {
		const lines = out.task.filter((e) => e.kind === "line");
		expect(lines[0]).toMatchObject({ arrow: "both", color: SCENE_HEX.red });
		expect(lines[1].dash).toBe("dashed");
	});

	test("it is scaled to the column", () => {
		const poly = out.task.find((e) => e.kind === "triangle") as Stroke;
		const w = poly.points[1][0] - poly.points[0][0];
		expect(w).toBeGreaterThan(300);
		expect(w).toBeLessThanOrEqual(480);
	});
});

describe("marks on the work they were asked about", () => {
	const place: Place = {
		x: 1000,
		y: 2000,
		w: 500,
		h: 250,
		task: "t-student",
		ref: { id: "r", x: 1010, y: 2010 },
	};
	const marks = block({
		type: "marks",
		on: "task",
		items: [
			{ circle: [400, 400, 600, 600], note: "tu" },
			{ check: [100, 100] },
		],
	});

	test("land on the picture's place and join the student's task, not the answer", () => {
		const out = compile(marks, {
			place,
			refNow: () => ({ x: 1010, y: 2010, task: "t-student" }),
		});
		expect(out.task).toEqual([]);
		const ring = out.marks.find((e) => e.kind === "ellipse") as Stroke;
		const [a, b] = ring.points;
		const cx = (a[0] + b[0]) / 2;
		const cy = (a[1] + b[1]) / 2;
		expect(cx).toBeCloseTo(1250);
		expect(cy).toBeCloseTo(2125);
		for (const e of out.marks) expect(e.task).toBe("t-student");
		expect(ring.color).toBe(SCENE_HEX.red);
	});

	test("follow the student's work when it was moved after the question", () => {
		const out = compile(marks, {
			place,
			refNow: () => ({
				x: 1110,
				y: 1960,
				task: "t-student",
				card: "yellow.plain",
			}),
		});
		const ring = out.marks.find((e) => e.kind === "ellipse") as Stroke;
		expect((ring.points[0][0] + ring.points[1][0]) / 2).toBeCloseTo(1350);
		expect((ring.points[0][1] + ring.points[1][1]) / 2).toBeCloseTo(2075);
		for (const e of out.marks) expect(e.card).toBe("yellow.plain");
	});

	test("stay loose where the work is no longer a task, and are dropped with no place at all", () => {
		const loose = compile(marks, { place, refNow: () => null });
		expect(loose.marks.length).toBeGreaterThan(0);
		for (const e of loose.marks) expect(e.task).toBeUndefined();
		const none = compile(marks);
		expect(none.marks).toEqual([]);
		expect(none.dropped).toBe(2);
	});

	test("a highlight is a see-through yellow box under the words", () => {
		const out = compile(
			block({ type: "marks", items: [{ highlight: [0, 0, 1000, 100] }] }),
			{ place },
		);
		expect(out.marks[0]).toMatchObject({
			kind: "rect",
			fill: SCENE_HEX.yellow,
			opacity: 0.35,
		});
	});

	test("marks on a block of the answer go into the answer, in that block's units", () => {
		const fig = {
			type: "figure",
			id: "rys",
			w: 100,
			h: 50,
			items: [
				{
					seg: [
						[0, 0],
						[100, 50],
					],
				},
			],
		};
		const out = compile(
			`${block(fig)}\n\n${block({ type: "marks", on: "rys", items: [{ check: [100, 50] }] })}`,
		);
		expect(out.marks).toEqual([]);
		const seg = out.task.find((e) => e.kind === "line") as Stroke;
		const tick = out.task.find((e) => e.kind === "stroke") as Stroke;
		const end = seg.points[1];
		expect(
			Math.hypot(tick.points[1][0] - end[0], tick.points[1][1] - end[1]),
		).toBeLessThan(20);
	});
});

describe("where the answer goes", () => {
	const size = { w: 200, h: 100 };
	const place: Place = { x: 0, y: 0, w: 300, h: 150 };

	test("right of the work it answers, its top level with it", () => {
		expect(answerSpot(size, place, [9, 9], () => true)).toEqual([460, 50]);
	});

	test("further right while something lies there", () => {
		const freeFar = (r: { minX: number }) => r.minX > 500;
		expect(answerSpot(size, place, [9, 9], freeFar)).toEqual([700, 50]);
	});

	test("in the middle of the view without a place", () => {
		expect(answerSpot(size, null, [9, 9], () => true)).toEqual([9, 9]);
	});
});

describe("the place of a picture", () => {
	const el = (id: string, x: number, extra: Partial<Stroke> = {}) =>
		asStroke({
			id,
			kind: "rect",
			color: "#111",
			size: 2,
			points: [
				[x, 5, 0.5],
				[x + 10, 15, 0.5],
			],
			...extra,
		});
	const region = { minX: 0, minY: 0, maxX: 100, maxY: 50 };

	test("is the region, with a task when everything with a task shares one, and the first element", () => {
		expect(
			placeOf(region, [
				el("a", 10, { task: "t" }),
				el("b", 40),
				el("c", 60, { task: "t" }),
			]),
		).toEqual({
			x: 0,
			y: 0,
			w: 100,
			h: 50,
			task: "t",
			ref: { id: "a", x: 10, y: 5 },
		});
	});

	test("has no task when the picture shows two", () => {
		const p = placeOf(region, [
			el("a", 10, { task: "t" }),
			el("b", 40, { task: "u" }),
		]);
		expect(p.task).toBeUndefined();
	});

	test("has no reference without elements", () => {
		expect(placeOf(region, [])).toEqual({ x: 0, y: 0, w: 100, h: 50 });
	});
});
