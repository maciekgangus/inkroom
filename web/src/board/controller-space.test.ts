import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board } from "./board";
import {
	Controller,
	type PointerInput,
	type Renderer,
	type Settings,
} from "./controller";
import { DEFAULT_CAM, defaultSolid } from "./space";
import { Viewport } from "./viewport";

const ev = (x: number, y: number): PointerInput => ({
	pointerId: 1,
	pointerType: "mouse",
	clientX: x,
	clientY: y,
	pressure: 0.5,
	button: 0,
});

describe("the 3D sheet tool (R-132)", () => {
	let board: Board;
	let settings: Settings;
	let renderer: Renderer;
	let c: Controller;

	beforeEach(() => {
		board = new Board();
		renderer = {
			drawLive: vi.fn(),
			redraw: vi.fn(),
			setSelection: vi.fn(),
			setHighlight: vi.fn(),
		};
		settings = { tool: "space", color: "#111111", size: 2 };
		let n = 0;
		c = new Controller(
			board,
			renderer,
			settings,
			new Viewport(),
			"me",
			() => `e${++n}`,
		);
	});

	test("a click gives a sheet of 480 with a cube of edge 4, seen from three quarters", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		expect(board.strokes).toHaveLength(1);
		expect(board.strokes[0]).toMatchObject({
			kind: "space",
			numbered: true,
			cam: DEFAULT_CAM,
			solids: [defaultSolid("cube")],
			points: [
				[60, 60, 0.5],
				[540, 540, 0.5],
			],
		});
	});

	test("then it is selected and the tool is Zaznacz, like the coordinate plane", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		expect(settings.tool).toBe("select");
		expect(c.selection.map((s) => s.id)).toEqual([board.strokes[0].id]);
	});

	test("a drag gives a square, never smaller than 240", () => {
		c.pointerDown(ev(100, 100));
		c.pointerMove(ev(150, 130));
		c.pointerUp(ev(150, 130));
		const [a, b] = board.strokes[0].points;
		expect([a[0], a[1], b[0], b[1]]).toEqual([100, 100, 340, 340]);
	});

	test("the sheet under a point is found, unless something lies on it there", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		const id = board.strokes[0].id;
		expect(c.spaceAt(300, 300)).toBe(id);
		expect(c.spaceAt(900, 900)).toBeNull();
		board.addStroke({
			id: "t",
			authorId: "me",
			kind: "text",
			text: "AB",
			color: "#111111",
			size: 2,
			z: Date.now() + 1e6,
			points: [[280, 280, 0.5]],
		});
		expect(c.spaceAt(290, 290)).toBeNull();
		c.readOnly = true;
		expect(c.spaceAt(500, 500)).toBeNull();
	});

	test("while it is turned, the frame of the selected sheet is not drawn, the glow is", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		vi.mocked(renderer.setSelection as never as () => void).mockClear();
		c.setOrbiting(board.strokes[0].id);
		expect(renderer.setSelection).toHaveBeenLastCalledWith(null);
		expect(renderer.setHighlight).toHaveBeenLastCalledWith([board.strokes[0]]);
		c.setOrbiting(null);
		expect(
			vi.mocked(renderer.setSelection as never as (f: unknown) => void).mock
				.lastCall?.[0],
		).not.toBeNull();
	});

	test("a figure being drawn on does not glow: the glow would blur its letters (R-158)", () => {
		board.addStroke({
			id: "r",
			authorId: "me",
			kind: "rect",
			color: "#111111",
			size: 4,
			z: 1,
			points: [
				[100, 100, 0.5],
				[300, 200, 0.5],
			],
		});
		c.select("r");
		c.setOrbiting("r");
		expect(renderer.setHighlight).toHaveBeenLastCalledWith([]);
		c.setOrbiting(null);
		expect(renderer.setHighlight).toHaveBeenLastCalledWith([board.get("r")]);
	});
});
