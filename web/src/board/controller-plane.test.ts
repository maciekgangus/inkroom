import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type Stroke } from "./board";
import {
	Controller,
	type PointerInput,
	type Renderer,
	type Settings,
} from "./controller";
import { Viewport } from "./viewport";

const ev = (x: number, y: number): PointerInput => ({
	pointerId: 1,
	pointerType: "mouse",
	clientX: x,
	clientY: y,
	pressure: 0.5,
	button: 0,
});

describe("the coordinate plane tool (R-084)", () => {
	let board: Board;
	let settings: Settings;
	let renderer: Renderer;
	let viewport: Viewport;
	let c: Controller;
	const corners = () =>
		board.strokes[0].points.map((p) => [p[0], p[1]] as [number, number]);
	const drag = (from: [number, number], to: [number, number]) => {
		c.pointerDown(ev(...from));
		c.pointerMove(ev(...to));
		c.pointerUp(ev(...to));
	};

	beforeEach(() => {
		board = new Board();
		renderer = { drawLive: vi.fn(), redraw: vi.fn() };
		settings = { tool: "plane", color: "#d32f2f", size: 3 };
		viewport = new Viewport();
		let n = 0;
		c = new Controller(
			board,
			renderer,
			settings,
			viewport,
			"me",
			() => `e${++n}`,
		);
	});

	test("a click gives a square of 480 centred on the click", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		expect(board.strokes).toHaveLength(1);
		expect(board.strokes[0].kind).toBe("plane");
		expect(corners()).toEqual([
			[60, 60],
			[540, 540],
		]);
	});

	test("it starts with a grid, axes and numbers, in the colour and width chosen", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		expect(board.strokes[0]).toMatchObject({
			kind: "plane",
			cell: 40,
			grid: true,
			showAxes: true,
			numbered: true,
			color: "#d32f2f",
			size: 3,
		});
	});

	test("a drag gives a square with the longer side of the drag, from the corner pressed", () => {
		drag([100, 100], [500, 300]);
		expect(corners()).toEqual([
			[100, 100],
			[500, 500],
		]);
	});

	test("a drag up and to the left grows that way", () => {
		drag([500, 500], [100, 300]);
		expect(corners()).toEqual([
			[500, 500],
			[100, 100],
		]);
	});

	test("it is never smaller than 240, so a graph makes sense", () => {
		drag([100, 100], [150, 130]);
		expect(corners()).toEqual([
			[100, 100],
			[340, 340],
		]);
	});

	test("the size is in board units, whatever the zoom", () => {
		viewport.scale = 2;
		c.pointerDown(ev(400, 400)); // board (200, 200)
		c.pointerUp(ev(400, 400));
		expect(corners()).toEqual([
			[-40, -40],
			[440, 440],
		]);
	});

	test("it shows the square while it is dragged", () => {
		c.pointerDown(ev(100, 100));
		c.pointerMove(ev(400, 250));
		const live = vi.mocked(renderer.drawLive).mock.lastCall?.[0];
		expect(live?.kind).toBe("plane");
		expect(live?.points.map((p) => [p[0], p[1]])).toEqual([
			[100, 100],
			[400, 400],
		]);
	});

	test("afterwards it is selected and the tool is Zaznacz, to move it or set it", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		expect(c.selection.map((s) => s.id)).toEqual([board.strokes[0].id]);
		expect(settings.tool).toBe("select");
	});

	test("it is one undo step", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		c.undo();
		expect(board.strokes).toHaveLength(0);
	});

	test("the eraser passes over it and takes only what is drawn on it", () => {
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		settings.tool = "pen";
		drag([200, 300], [400, 300]);
		expect(board.strokes).toHaveLength(2);
		settings.tool = "eraser";
		c.pointerDown(ev(300, 300));
		c.pointerUp(ev(300, 300));
		expect(board.strokes.map((s) => s.kind)).toEqual(["plane"]);
	});

	test("it cannot be shrunk below four cells a side, so it stays a graph", () => {
		const plane: Stroke = {
			id: "pl",
			authorId: "a",
			color: "#111",
			size: 3,
			z: 1,
			kind: "plane",
			numbered: true,
			points: [
				[0, 0, 0.5],
				[480, 480, 0.5],
			],
		};
		board.addStroke(plane);
		settings.tool = "select";
		c.select("pl");
		c.pointerDown(ev(496, 496)); // the south-east handle
		c.pointerMove(ev(20, 20));
		c.pointerUp(ev(20, 20));
		const [a, b] = board.strokes[0].points;
		expect(Math.abs(b[0] - a[0])).toBeGreaterThanOrEqual(160);
		expect(Math.abs(b[1] - a[1])).toBeGreaterThanOrEqual(160);
	});
});

describe("the graph mode of a coordinate plane (R-126)", () => {
	let board: Board;
	let settings: Settings;
	let renderer: Renderer;
	let c: Controller;
	let sent: unknown[];
	let setSelection: ReturnType<typeof vi.fn<(f: unknown) => void>>;
	let setHighlight: ReturnType<typeof vi.fn<(els: Stroke[]) => void>>;
	const plane = (extra: Partial<Stroke> = {}): Stroke => ({
		id: "pl",
		authorId: "a",
		color: "#111",
		size: 3,
		z: 1,
		kind: "plane",
		numbered: true,
		points: [
			[0, 0, 0.5],
			[480, 480, 0.5],
		],
		...extra,
	});
	const el = () => board.get("pl") as Stroke;
	const drag = (from: [number, number], to: [number, number]) => {
		c.pointerDown(ev(...from));
		c.pointerMove(ev(...to));
		c.pointerUp(ev(...to));
	};

	beforeEach(() => {
		board = new Board();
		setSelection = vi.fn();
		setHighlight = vi.fn();
		renderer = {
			drawLive: vi.fn(),
			redraw: vi.fn(),
			setSelection,
			setHighlight,
		};
		settings = { tool: "select", color: "#d32f2f", size: 3 };
		let n = 0;
		c = new Controller(
			board,
			renderer,
			settings,
			new Viewport(),
			"me",
			() => `e${++n}`,
		);
		board.addStroke(plane());
		sent = [];
		board.onOp = (op) => sent.push(op);
	});

	test("a double click on a plane selects it in graph mode, with no frame to resize it", () => {
		expect(c.enterGraphAt(240, 240)).toBe(true);
		expect(c.graphId).toBe("pl");
		expect(c.selection.map((s) => s.id)).toEqual(["pl"]);
		expect(setSelection.mock.lastCall?.[0]).toBeNull();
		expect(setHighlight.mock.lastCall?.[0]).toEqual([el()]);
	});

	test("a double click beside the plane does nothing", () => {
		expect(c.enterGraphAt(900, 900)).toBe(false);
		expect(c.graphId).toBeNull();
	});

	test("a board that may not be drawn on has no graph mode", () => {
		c.readOnly = true;
		expect(c.enterGraphAt(240, 240)).toBe(false);
		expect(c.graphId).toBeNull();
	});

	test("in graph mode a drag on the sheet moves the graph, not the plane, as one undo step", () => {
		c.enterGraphAt(240, 240);
		drag([240, 240], [280, 240]);
		expect(el().points).toEqual(plane().points);
		expect(el().view?.[0]).toBeCloseTo(-1, 9);
		expect(el().view?.[1]).toBeCloseTo(0, 9);
		expect(c.graphId).toBe("pl"); // still in graph mode for the next drag
		c.undo();
		expect(el().view).toBeUndefined();
	});

	/** The views of the graph that went to the others. */
	const views = () =>
		(sent as { stroke: Stroke }[]).map((op) => op.stroke.view?.[0] ?? 0);

	test("while the graph is dragged the others see it move, a few times a second", () => {
		vi.useFakeTimers();
		try {
			c.enterGraphAt(240, 240);
			c.pointerDown(ev(240, 240));
			c.pointerMove(ev(280, 240));
			expect(views()).toHaveLength(1); // the first move goes at once
			expect(views()[0]).toBeCloseTo(-1, 9);
			c.pointerMove(ev(300, 240));
			c.pointerMove(ev(320, 240));
			expect(views()).toHaveLength(1); // the next ones wait their turn
			vi.advanceTimersByTime(100);
			expect(views()).toHaveLength(2); // only the newest of them
			expect(views()[1]).toBeCloseTo(-2, 9);
			c.pointerMove(ev(360, 240));
			c.pointerUp(ev(360, 240));
			expect(views().at(-1)).toBeCloseTo(-3, 9);
			const n = sent.length;
			vi.advanceTimersByTime(1000);
			expect(sent).toHaveLength(n); // nothing is left to go after the release
			c.undo(); // the whole drag is one step, back to where it began
			expect(el().view).toBeUndefined();
		} finally {
			vi.useRealTimers();
		}
	});

	test("a graph dragged back to where it was is put back at the others, with no undo step", () => {
		c.enterGraphAt(240, 240);
		c.pointerDown(ev(240, 240));
		c.pointerMove(ev(280, 240));
		c.pointerMove(ev(240, 240));
		board.applyRemote({ t: "update", stroke: plane({ view: [0, 0] }) });
		c.pointerUp(ev(240, 240));
		expect(views().at(-1)).toBeCloseTo(0, 9);
	});

	test("an echo of an older view does not pull back the graph in the hand", () => {
		c.enterGraphAt(240, 240);
		c.pointerDown(ev(240, 240));
		c.pointerMove(ev(280, 240));
		const old = plane({ view: [5, 5] });
		board.applyRemote({ t: "update", stroke: old });
		expect(c.keepGraph(old)).toBe(true);
		expect(el().view?.[0]).toBeCloseTo(-1, 9);
		c.pointerUp(ev(280, 240));
		expect(c.keepGraph(old)).toBe(false);
	});

	test("a press beside the plane leaves graph mode and is a usual click", () => {
		c.enterGraphAt(240, 240);
		c.pointerDown(ev(900, 900));
		c.pointerUp(ev(900, 900));
		expect(c.graphId).toBeNull();
		expect(c.selection).toEqual([]);
	});

	test("leaving graph mode brings the frame and its handles back", () => {
		c.enterGraphAt(240, 240);
		c.exitGraph();
		expect(c.graphId).toBeNull();
		expect(c.selection.map((s) => s.id)).toEqual(["pl"]);
		expect(setSelection.mock.lastCall?.[0]).not.toBeNull();
	});

	test("selecting something else leaves graph mode", () => {
		c.enterGraphAt(240, 240);
		c.select(null);
		expect(c.graphId).toBeNull();
	});

	test("the plane erased by someone else ends graph mode", () => {
		c.enterGraphAt(240, 240);
		board.applyRemote({ t: "remove", id: "pl" });
		expect(c.graphId).toBeNull();
	});

	test("a turned plane moves its graph along the hand", () => {
		board.applyRemote({ t: "update", stroke: plane({ rot: Math.PI / 2 }) });
		c.enterGraphAt(240, 240);
		drag([240, 240], [280, 240]); // to the right on the screen is up on the turned sheet
		expect(el().view?.[0]).toBeCloseTo(0, 9);
		expect(el().view?.[1]).toBeCloseTo(-1, 9);
	});

	test("over the sheet the wheel zooms the graph around the cursor, sent once after a pause", () => {
		vi.useFakeTimers();
		try {
			c.enterGraphAt(240, 240);
			expect(c.overGraph(320, 240)).toBe(true);
			// The cursor is two cells right of the middle: the point x = 2 stays under it.
			expect(c.zoomGraph(320, 240, Math.SQRT2)).toBe(true);
			expect(c.zoomGraph(320, 240, Math.SQRT2)).toBe(true);
			expect(el().cell).toBeCloseTo(80, 6);
			expect((el().view?.[0] ?? 0) + 80 / (el().cell ?? 0)).toBeCloseTo(2, 6);
			expect(sent).toHaveLength(1); // the others see the zoom while it is on
			vi.advanceTimersByTime(1000);
			expect((sent.at(-1) as { stroke: Stroke }).stroke.cell).toBeCloseTo(
				80,
				6,
			);
			c.undo(); // the ticks of one turn of the wheel are one step
			expect(el().cell).toBeUndefined();
			expect(el().view).toBeUndefined();
		} finally {
			vi.useRealTimers();
		}
	});

	test("beside the sheet, or out of graph mode, the wheel is left to the board", () => {
		expect(c.zoomGraph(240, 240, 2)).toBe(false);
		c.enterGraphAt(240, 240);
		expect(c.overGraph(900, 240)).toBe(false);
		expect(c.zoomGraph(900, 240, 2)).toBe(false);
		expect(el().cell).toBeUndefined();
	});

	test("two fingers pan and pinch the graph as one step", () => {
		c.enterGraphAt(240, 240);
		c.graphPoints([
			[200, 240],
			[280, 240],
		]);
		// Twice as far apart, around the same middle: the cell doubles and (0, 0) stays put.
		c.graphPoints([
			[160, 240],
			[320, 240],
		]);
		c.graphRelease();
		expect(el().cell).toBeCloseTo(80, 6);
		expect(el().view?.[0] ?? 0).toBeCloseTo(0, 6);
		expect(el().view?.[1] ?? 0).toBeCloseTo(0, 6);
		c.undo(); // the whole pinch is one step
		expect(el().cell).toBeUndefined();
	});

	test("one finger lifted mid-gesture lets the other go on panning from where it is", () => {
		c.enterGraphAt(240, 240);
		c.graphPoints([
			[200, 240],
			[280, 240],
		]);
		c.graphPoints([[280, 240]]); // the first finger is lifted
		c.graphPoints([[320, 240]]); // the other moves one cell on
		c.graphRelease();
		expect(el().view?.[0]).toBeCloseTo(-1, 6);
	});
});
