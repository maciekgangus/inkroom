import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type Stroke } from "./board";
import { layoutOf } from "./fig-marks";
import { FigureMode } from "./fig-mode";
import { Viewport } from "./viewport";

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
const ev = (p: Vec, pointerType = "mouse") => ({
	pointerId: 1,
	pointerType,
	clientX: p[0],
	clientY: p[1],
	button: 0,
});

describe("the mode of points and segments on a figure (R-158)", () => {
	let board: Board;
	let mode: FigureMode;
	const layout = () => layoutOf(board.get("s") as Stroke);
	const drag = (from: Vec, to: Vec, type = "mouse") => {
		const taken = mode.down(ev(from, type));
		mode.move(ev(to, type));
		mode.up(ev(to, type));
		return taken;
	};
	const tap = (at: Vec) => drag(at, at);

	beforeEach(() => {
		board = new Board();
		board.addStroke(rect);
		mode = new FigureMode(board, new Viewport(), {
			authorId: "me",
			overlay: vi.fn(),
			changed: vi.fn(),
			redraw: vi.fn(),
			accent: () => "#5b5bf0",
			paper: () => "#ffffff",
			ink: () => "#111111",
			font: "sans-serif",
		});
		mode.enter("s");
	});

	test("a drag from vertex to vertex draws a diagonal, one step to undo", () => {
		drag([100, 280], [340, 100]);
		expect(layout().segments).toHaveLength(1);
		board.undo("me");
		expect(layout().segments).toHaveLength(0);
	});

	test("a tap on a side puts a point, which is then selected and renamed", () => {
		tap([222, 281]);
		expect(layout().points.map((p) => p.name)).toEqual(["P"]);
		expect(mode.selected?.kind).toBe("pt");
		mode.rename("M");
		expect(layout().points[0].name).toBe("M");
	});

	test("Litery labels the vertices and Delete takes the selected one away", () => {
		mode.labels();
		expect(layout().points).toHaveLength(4);
		tap([100, 280]);
		expect(mode.key("Delete")).toBe(true);
		expect(
			layout()
				.points.map((p) => p.name)
				.toSorted(),
		).toEqual(["B", "C", "D"]);
	});

	test("Przesuń drags a point along and its segment follows", () => {
		drag([100, 100], [220, 280]);
		mode.setTool("move");
		drag([220, 280], [280, 280]);
		expect(layout().segments[0].b.map(Math.round)).toEqual([280, 280]);
	});

	test("a selected segment can be dashed and coloured", () => {
		drag([100, 280], [340, 100]);
		mode.toggleDash();
		mode.setColor("#1f9d6b");
		expect(layout().segments[0]).toMatchObject({
			dashed: true,
			color: "#1f9d6b",
		});
	});

	test("a finger moves the board unless it is told to draw", () => {
		expect(drag([100, 280], [340, 100], "touch")).toBe(false);
		mode.fingerDraws = true;
		expect(drag([100, 280], [340, 100], "touch")).toBe(true);
		expect(layout().segments).toHaveLength(1);
	});

	test("a press beside the figure ends the mode and is left to the board", () => {
		expect(tap([700, 700])).toBe(false);
		expect(mode.active).toBe(false);
	});

	test("Escape ends the mode, and so does erasing the figure", async () => {
		mode.key("Escape");
		expect(mode.active).toBe(false);
		mode.enter("s");
		board.eraseStroke("me", "s");
		await Promise.resolve();
		expect(mode.active).toBe(false);
	});

	test("a double click enters on a figure only", () => {
		mode.exit();
		expect(mode.enterAt(700, 700)).toBe(false);
		expect(mode.enterAt(200, 200)).toBe(true);
	});

	test("Kąt: three places make an angle, one step to undo", () => {
		mode.setTool("angle");
		tap([340, 280]);
		expect(mode.hint).toContain("2/3");
		tap([100, 280]);
		tap([340, 100]);
		expect(layout().angles).toHaveLength(1);
		expect(mode.selected?.kind).toBe("ang");
		board.undo("me");
		expect(layout().angles).toHaveLength(0);
	});

	test("Kąt: two sides give the angle between them, which takes two arcs", () => {
		mode.setTool("angle");
		tap([200, 280]);
		tap([100, 190]);
		expect(layout().angles[0].right).toBe(true);
		mode.toggleDouble();
		expect(layout().angles[0].double).toBe(true);
	});

	test("Kreski mark a side", () => {
		mode.setTool("tick");
		tap([200, 280]);
		tap([200, 280]);
		expect(layout().segments[0].ticks).toBe(2);
	});

	test("a ready construction asks for its places and says what is wrong", () => {
		mode.setTool("alt");
		expect(mode.hint).toContain("wierzchołka");
		tap([100, 280]);
		tap([200, 280]);
		expect(mode.hint).toContain("leży na tym boku");
		tap([340, 190]);
		expect(layout().segments).toHaveLength(1);
		expect(layout().angles[0].right).toBe(true);
	});

	test("the measures are a private look: nothing is stored", () => {
		const before = board.get("s");
		expect(mode.measures).toBe(false);
		mode.toggleMeasures();
		expect(mode.measures).toBe(true);
		expect(board.get("s")).toBe(before);
	});

	test("Przesuń does not move a point a construction worked out", () => {
		mode.setTool("med");
		tap([100, 100]);
		tap([220, 280]);
		mode.setTool("diag");
		tap([100, 280]);
		tap([340, 100]);
		mode.setTool("draw");
		// Where the median and the diagonal cross.
		tap([180, 227]);
		const crossed = layout().points.at(-1)?.pos;
		mode.setTool("move");
		drag([180, 227], [300, 280]);
		expect(layout().points.at(-1)?.pos).toEqual(crossed);
	});
});
