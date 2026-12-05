import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type Stroke } from "./board";
import {
	Controller,
	type PointerInput,
	type Renderer,
	type Settings,
} from "./controller";
import { Viewport } from "./viewport";

const ev = (
	x: number,
	y: number,
	extra: Partial<PointerInput> = {},
): PointerInput => ({
	pointerId: 1,
	pointerType: "pen",
	clientX: x,
	clientY: y,
	pressure: 0.5,
	...extra,
});
const pt = (x: number, y: number) => [x, y, 0.5] as [number, number, number];
const el = (
	id: string,
	z: number,
	points: [number, number][],
	extra: Partial<Stroke> = {},
): Stroke => ({
	id,
	z,
	authorId: "a",
	color: "#111111",
	size: 4,
	points: points.map((p) => pt(...p)),
	...extra,
});

describe("selecting an object with what is written on it (R-163)", () => {
	let board: Board;
	let c: Controller;

	const get = (id: string) => board.strokes.find((s) => s.id === id) as Stroke;
	const at = (id: string) => get(id).points[0].slice(0, 2);
	const selIds = () => c.selection.map((s) => s.id).sort();
	const drag = (
		from: [number, number],
		to: [number, number],
		extra: Partial<PointerInput> = {},
	) => {
		c.pointerDown(ev(...from, extra));
		c.pointerMove(ev(...to, extra));
		c.pointerUp(ev(...to, extra));
	};
	const click = (x: number, y: number, extra: Partial<PointerInput> = {}) =>
		drag([x, y], [x, y], extra);

	beforeEach(() => {
		board = new Board();
		const renderer: Renderer = { drawLive: vi.fn(), redraw: vi.fn() };
		const settings: Settings = { tool: "select", color: "#111", size: 4 };
		let n = 0;
		c = new Controller(
			board,
			renderer,
			settings,
			new Viewport(),
			"me",
			() => `e${++n}`,
		);
		// Written before the picture was put there: it lies under it.
		board.addStroke(
			el("under", 1, [
				[150, 150],
				[180, 150],
			]),
		);
		board.addStroke(
			el(
				"pic",
				2,
				[
					[100, 100],
					[500, 400],
				],
				{ kind: "image", src: "x" },
			),
		);
		board.addStroke(
			el("ink", 3, [
				[200, 200],
				[260, 220],
			]),
		);
		// Most of it sticks out of the picture.
		board.addStroke(
			el("out", 4, [
				[480, 300],
				[700, 300],
			]),
		);
		board.addStroke(
			el(
				"frame",
				5,
				[
					[300, 250],
					[450, 350],
				],
				{ kind: "rect" },
			),
		);
		board.addStroke(
			el("inframe", 6, [
				[320, 300],
				[360, 300],
			]),
		);
	});

	const ALL = ["frame", "inframe", "ink", "pic"];

	test("a click on a picture takes what is written on it, not what lies under or mostly beside it", () => {
		click(120, 380);
		expect(selIds()).toEqual(ALL);
	});

	test("dragging the selected picture moves the writing with it, as one undo step", () => {
		click(120, 380);
		drag([120, 380], [130, 390]);
		expect(at("pic")).toEqual([110, 110]);
		expect(at("ink")).toEqual([210, 210]);
		expect(at("inframe")).toEqual([330, 310]);
		expect(at("out")).toEqual([480, 300]);
		c.undo();
		expect(at("pic")).toEqual([100, 100]);
		expect(at("ink")).toEqual([200, 200]);
	});

	test("a closed figure takes what is on it as soon as it is grabbed", () => {
		drag([300, 270], [310, 280]);
		expect(selIds()).toEqual(["frame", "inframe"]);
		expect(at("inframe")).toEqual([330, 310]);
		expect(at("ink")).toEqual([200, 200]);
	});

	test("a line takes nothing, and a click on the writing takes the writing alone", () => {
		click(230, 210);
		expect(selIds()).toEqual(["ink"]);
		board.addStroke(
			el(
				"line",
				0,
				[
					[600, 500],
					[800, 700],
				],
				{ kind: "line" },
			),
		);
		board.addStroke(
			el("dot", 9, [
				[690, 600],
				[700, 600],
			]),
		);
		c.select(null);
		click(750, 650);
		expect(selIds()).toEqual(["line"]);
	});

	test("a click without moving on writing that came along takes it alone", () => {
		click(120, 380);
		click(230, 210);
		expect(selIds()).toEqual(["ink"]);
	});

	test("Alt takes the object alone, also when it is already selected with its writing", () => {
		click(120, 380, { altKey: true });
		expect(selIds()).toEqual(["pic"]);
		c.select(null);
		click(120, 380);
		drag([120, 380], [130, 390], { altKey: true });
		expect(selIds()).toEqual(["pic"]);
		expect(at("pic")).toEqual([110, 110]);
		expect(at("ink")).toEqual([200, 200]);
	});

	test("'only the object' lets go of what came along", () => {
		click(120, 380);
		expect(c.hasAnnotations).toBe(true);
		c.onlyObject();
		expect(selIds()).toEqual(["pic"]);
		expect(c.hasAnnotations).toBe(false);
	});

	test("a change of style touches the object alone, deleting takes everything", () => {
		click(300, 270);
		c.setProps({ color: "#ff0000" });
		expect(get("frame").color).toBe("#ff0000");
		expect(get("inframe").color).toBe("#111111");
		expect(c.styled.map((s) => s.id)).toEqual(["frame"]);
		c.previewStyle({ color: "#00ff00" });
		expect(get("inframe").color).toBe("#111111");
		expect(selIds()).toEqual(["frame", "inframe"]);
		c.deleteSelected();
		expect(board.strokes.map((s) => s.id)).not.toContain("inframe");
		expect(board.strokes.map((s) => s.id)).not.toContain("frame");
	});

	test("copies keep the writing as writing: a change of style still leaves it", () => {
		click(300, 270);
		c.duplicateSelected();
		expect(c.selection).toHaveLength(2);
		expect(c.styled).toHaveLength(1);
		c.copySelected();
		c.paste([900, 900]);
		expect(c.selection).toHaveLength(2);
		expect(c.styled).toHaveLength(1);
	});

	test("Shift adds an object with its writing and takes both away again", () => {
		click(230, 210);
		click(300, 270, { shiftKey: true });
		expect(selIds()).toEqual(["frame", "inframe", "ink"]);
		expect(c.styled.map((s) => s.id).sort()).toEqual(["frame", "ink"]);
		click(300, 270, { shiftKey: true });
		expect(selIds()).toEqual(["ink"]);
	});

	test("a right click takes the writing too", () => {
		c.contextTarget(120, 380);
		expect(selIds()).toEqual(ALL);
	});

	test("a frame that only touches a figure leaves its content, one that holds it whole takes it", () => {
		drag([290, 240], [310, 260]);
		expect(selIds()).not.toContain("inframe");
		expect(selIds()).toContain("frame");
		c.select(null);
		drag([90, 90], [510, 410]);
		expect(selIds()).toContain("inframe");
		expect(c.styled.map((s) => s.id)).toContain("inframe"); // caught by the frame itself
	});

	test("a turned figure is measured in its own frame", () => {
		board.addStroke(
			el(
				"turned",
				10,
				[
					[900, 100],
					[1100, 140],
				],
				{ kind: "rect", fill: "#fcc", rot: Math.PI / 2 },
			),
		);
		// Upright on the board: x 980..1020, y 20..220.
		board.addStroke(
			el("on", 11, [
				[1000, 40],
				[1000, 80],
			]),
		);
		board.addStroke(
			el("off", 12, [
				[910, 120],
				[950, 120],
			]),
		);
		click(1000, 180);
		expect(selIds()).toEqual(["on", "turned"]);
	});
});
