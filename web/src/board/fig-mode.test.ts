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

describe("the mode of points and segments on a figure (R-157)", () => {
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
});
