import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type Stroke } from "./board";
import {
	Controller,
	type PointerInput,
	type Renderer,
	type Settings,
} from "./controller";
import { newFn } from "./functions";
import { applyStyle } from "./style";
import { Viewport } from "./viewport";

const ev = (x: number, y: number, type = "mouse"): PointerInput => ({
	pointerId: 1,
	pointerType: type,
	clientX: x,
	clientY: y,
	pressure: 0.5,
	button: 0,
});

// A sheet of 480 with cells of 40: the origin is at (240, 240); y = x² − 4.
const plane = (): Stroke => ({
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
	fns: [{ ...newFn("quad", "f", "#d32f2f"), c: [1, 0, -4] }],
});
const at = (x: number, y: number): [number, number] => [
	240 + x * 40,
	240 - y * 40,
];

describe("points on a function graph (R-162)", () => {
	let board: Board;
	let c: Controller;
	let sent: unknown[];
	let overlay: ReturnType<typeof vi.fn<NonNullable<Renderer["setOverlay"]>>>;
	const el = () => board.get("pl") as Stroke;
	const tap = (p: [number, number], type = "mouse") => {
		c.pointerDown(ev(...p, type));
		c.pointerUp(ev(...p, type));
	};
	const drag = (from: [number, number], to: [number, number]) => {
		c.pointerDown(ev(...from));
		c.pointerMove(ev(...to));
		c.pointerUp(ev(...to));
	};

	beforeEach(() => {
		board = new Board();
		overlay = vi.fn<NonNullable<Renderer["setOverlay"]>>();
		const renderer: Renderer = {
			drawLive: vi.fn(),
			redraw: vi.fn(),
			setOverlay: overlay,
		};
		const settings: Settings = { tool: "select", color: "#111", size: 3 };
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
		c.enterGraphAt(240, 240);
		sent = [];
		board.onOp = (op) => sent.push(op);
	});

	test("a tap near a zero puts a point on it, as one undo step", () => {
		tap([at(2, 0)[0] + 6, at(2, 0)[1] - 4]);
		expect(el().fnPoints).toMatchObject([
			{ name: "A", kind: "zero", f: "f", x: 2 },
		]);
		expect(el().view).toBeUndefined();
		expect(sent).toHaveLength(1);
		c.undo();
		expect(el().fnPoints).toBeUndefined();
	});

	test("the next point takes the next letter; the same place twice adds nothing", () => {
		tap(at(2, 0));
		tap(at(-2, 0));
		tap(at(-2, 0));
		expect(el().fnPoints?.map((m) => m.name)).toEqual(["A", "B"]);
	});

	test("away from the graph a tap adds nothing", () => {
		tap(at(4, -4));
		expect(el().fnPoints).toBeUndefined();
		expect(sent).toEqual([]);
		expect(c.graphId).toBe("pl");
	});

	test("a tap with a small wobble is still a tap, not a drag of the graph", () => {
		const [x, y] = at(0, -4);
		c.pointerDown(ev(x, y, "pen"));
		c.pointerMove(ev(x + 3, y + 2, "pen"));
		c.pointerUp(ev(x + 3, y + 2, "pen"));
		expect(el().fnPoints).toMatchObject([{ kind: "min" }]);
		expect(el().view).toBeUndefined();
	});

	test("a drag still moves the graph and adds nothing", () => {
		drag(at(2, 0), [at(2, 0)[0] + 80, at(2, 0)[1]]);
		expect(el().fnPoints).toBeUndefined();
		expect(el().view?.[0]).toBeCloseTo(-2, 9);
	});

	test("a drag begun on a point slides it along its graph, snapping", () => {
		tap(at(2, 0));
		sent = [];
		drag(at(2, 0), at(1, -3));
		expect(el().view).toBeUndefined();
		expect(el().fnPoints).toMatchObject([{ name: "A", kind: "x", x: 1 }]);
		// The others see the point move, and the last they get is where it was let go of.
		expect(sent.at(-1)).toMatchObject({
			t: "update",
			stroke: { fnPoints: [{ kind: "x", x: 1 }] },
		});
		c.undo(); // the whole slide is one step
		expect(el().fnPoints).toMatchObject([{ kind: "zero", x: 2 }]);
		c.redo();
		drag(at(1, -3), at(0.05, -4));
		expect(el().fnPoints).toMatchObject([{ name: "A", kind: "min" }]);
	});

	test("a finger taps and drags through graphPoints", () => {
		c.graphPoints([at(2, 0)], "touch");
		c.graphRelease(true);
		expect(el().fnPoints).toHaveLength(1);
		// two fingers are a pinch, never a tap
		c.graphPoints([at(-2, 0)], "touch");
		c.graphPoints([at(-2, 0), at(3, 3)], "touch");
		c.graphPoints([at(-2, 0)], "touch");
		c.graphRelease(true);
		expect(el().fnPoints).toHaveLength(1);
	});

	test("a cancelled press adds nothing", () => {
		c.pointerDown(ev(...at(2, 0)));
		c.pointerCancel(ev(...at(2, 0)));
		expect(el().fnPoints).toBeUndefined();
	});

	test("in graph mode the aids are drawn; outside it they are put away", () => {
		expect(overlay.mock.lastCall?.[0]).toBeTypeOf("function");
		c.pointerHover({ ...ev(...at(2, 0)), buttons: 0, pressure: 0 });
		expect(c.graphSnapped).toBe(true);
		c.exitGraph();
		expect(overlay.mock.lastCall?.[0]).toBeNull();
		expect(c.graphSnapped).toBe(false);
	});

	test("removing a function removes its points", () => {
		tap(at(2, 0));
		const next = applyStyle(el(), { fns: [] });
		expect(next.fnPoints).toBeUndefined();
	});
});
