/** Tasks on a board (R-150, ADR 0051), through the controller. */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type BoardOp, type Stroke } from "./board";
import {
	Controller,
	type PointerInput,
	type Renderer,
	type Settings,
} from "./controller";
import { cardsOf } from "./tasks";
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
const base = { authorId: "a", color: "#111", size: 2, z: 1 };
/** A filled rectangle, so it can be grabbed anywhere inside. */
const box = (
	id: string,
	a: [number, number],
	b: [number, number],
	extra: Partial<Stroke> = {},
): Stroke => ({
	...base,
	id,
	kind: "rect",
	fill: "#fcc",
	points: [pt(...a), pt(...b)],
	...extra,
});
const photo = (
	id: string,
	a: [number, number],
	b: [number, number],
): Stroke => ({
	...base,
	id,
	kind: "image",
	src: "p",
	points: [pt(...a), pt(...b)],
});

let board: Board;
let settings: Settings;
let viewport: Viewport;
let c: Controller;
let ops: BoardOp[];
let made: number;

const get = (id: string) => board.strokes.find((s) => s.id === id) as Stroke;
const newest = () => get(`e${made}`);
/** Draws a stroke with the current tool and returns it as it landed on the board. */
const draw = (from: [number, number], to: [number, number]) => {
	const before = new Set(board.strokes.map((s) => s.id));
	c.pointerDown(ev(...from));
	c.pointerMove(ev(...to));
	c.pointerUp(ev(...to));
	return board.strokes.find((s) => !before.has(s.id)) as Stroke;
};
/** Makes a task of these elements and returns its id. */
const group = (...ids: string[]) => {
	c.select(ids);
	c.newTask();
	return get(ids[0]).task as string;
};
const numbers = () => c.tasks().map((t) => [t.number, [...t.ids].sort()]);

beforeEach(() => {
	board = new Board();
	const renderer: Renderer = {
		drawLive: vi.fn(),
		redraw: vi.fn(),
		setSelection: vi.fn(),
		setMarquee: vi.fn(),
		setLasso: vi.fn(),
	};
	settings = { tool: "pen", color: "#111", size: 2 };
	viewport = new Viewport();
	made = 0;
	c = new Controller(board, renderer, settings, viewport, "me", () => {
		made += 1;
		return `e${made}`;
	});
	board.addStroke(photo("photo", [100, 100], [300, 180]));
	board.addStroke(box("calc", [100, 200], [200, 230]));
	board.addStroke(box("far", [800, 100], [900, 150]));
	ops = [];
	board.onOp = (op) => ops.push(op);
});

describe("making a task", () => {
	test("the selected elements become task 1, the picture its prompt, the rest stays loose", () => {
		const task = group("photo", "calc");
		expect(task).toBeTruthy();
		expect(get("photo")).toMatchObject({ task, prompt: true });
		expect(get("calc").task).toBe(task);
		expect(get("calc").prompt).toBeUndefined();
		expect(get("far").task).toBeUndefined();
		expect(numbers()).toEqual([[1, ["calc", "photo"]]]);
	});

	test("tasks are numbered as they were made, and close up when one goes", () => {
		group("far");
		group("calc");
		expect(numbers()).toEqual([
			[1, ["far"]],
			[2, ["calc"]],
		]);
		c.select("far");
		c.deleteSelected();
		expect(numbers()).toEqual([[1, ["calc"]]]);
	});

	test("it is sent to the others and undone in one step", () => {
		group("photo", "calc");
		expect(ops.map((o) => o.t)).toEqual(["update", "update"]);
		c.undo();
		expect(c.tasks()).toEqual([]);
		expect(get("photo").prompt).toBeUndefined();
	});

	test("nothing happens without a selection or without the right to draw", () => {
		expect(c.newTask()).toBe(false);
		c.select("calc");
		c.readOnly = true;
		expect(c.newTask()).toBe(false);
		expect(ops).toEqual([]);
	});

	test("a task's box covers all its elements", () => {
		group("photo", "calc");
		expect(c.tasks()[0].box).toEqual({
			minX: 100,
			minY: 100,
			maxX: 300,
			maxY: 230,
		});
	});
});

describe("joining a task while writing", () => {
	let task: string;
	beforeEach(() => {
		task = group("photo", "calc");
		settings.tool = "pen";
	});

	test("a stroke started within 48 px of an element joins, and grows the reach", () => {
		const first = draw([110, 270], [160, 270]); // 40 below the calculation
		expect(first.task).toBe(task);
		expect(first.prompt).toBeUndefined();
		expect(draw([110, 310], [160, 310]).task).toBe(task); // 40 below the first
	});

	test("a stroke started further away stays loose, even if it ends close", () => {
		expect(draw([110, 290], [110, 235]).task).toBeUndefined();
	});

	test("the reach is measured on the screen, whatever the zoom", () => {
		viewport.setScaleAt(0, 0, 2);
		// 40 board units below the calculation are 80 px at 200%.
		expect(draw([220, 540], [320, 540]).task).toBeUndefined();
		expect(draw([220, 500], [320, 500]).task).toBe(task); // 20 units, 40 px
	});

	test("it joins the nearest task", () => {
		const second = group("far");
		board.addStroke(box("near", [340, 200], [360, 230], { task: second }));
		settings.tool = "pen";
		expect(draw([325, 215], [325, 260]).task).toBe(second); // 15 from it, 25 from the photo
	});

	test("shapes and texts join too, and the join is told", () => {
		const joined: string[] = [];
		c.onTaskJoin = (id) => joined.push(id);
		settings.tool = "shape";
		expect(draw([110, 250], [180, 290]).task).toBe(task);
		c.addText("x = 2", 210, 200);
		expect(newest().task).toBe(task);
		c.addText("daleko", 600, 600);
		expect(newest().task).toBeUndefined();
		expect(joined).toEqual([task, task]);
	});

	test("a pen held into a shape keeps the task through its undo (R-095)", () => {
		vi.useFakeTimers();
		settings.snapShapes = true;
		c.pointerDown(ev(110, 260));
		for (let x = 120; x <= 260; x += 10) c.pointerMove(ev(x, 260));
		vi.advanceTimersByTime(1000);
		c.pointerUp(ev(260, 260));
		vi.useRealTimers();
		const shape = board.strokes.at(-1) as Stroke;
		expect(shape.kind).toBe("line");
		expect(shape.task).toBe(task);
		c.undo();
		expect(board.get(shape.id)?.task).toBe(task);
		expect(board.get(shape.id)?.kind).toBeUndefined();
	});

	test("pictures never join by themselves", () => {
		const id = c.addImage("q", { minX: 110, minY: 240, maxX: 200, maxY: 300 });
		expect(get(id).task).toBeUndefined();
	});
});

describe("changing a task", () => {
	let task: string;
	beforeEach(() => {
		task = group("photo", "calc");
	});

	test("what may be done depends on what is selected", () => {
		const actions = (...ids: string[]) => {
			c.select(ids);
			return c.taskActions();
		};
		const none = { create: false, addTo: null, release: null, prompt: null };
		expect(actions()).toEqual(none);
		expect(actions("far")).toEqual({ ...none, create: true });
		expect(actions("far", "calc")).toEqual({
			...none,
			addTo: { id: task, number: 1 },
		});
		expect(actions("calc")).toEqual({
			...none,
			release: "remove",
			prompt: true,
		});
		expect(actions("photo")).toEqual({
			...none,
			release: "remove",
			prompt: false,
		});
		expect(actions("photo", "calc")).toEqual({
			...none,
			release: "dissolve",
			card: null,
		});
		group("far");
		expect(actions("far", "calc")).toEqual({
			...none,
			create: true,
			release: "remove",
		});
	});

	test("loose elements are added to the task in the selection", () => {
		c.select(["calc", "far"]);
		expect(c.addToTask()).toBe(true);
		expect(get("far").task).toBe(task);
		expect(numbers()).toEqual([[1, ["calc", "far", "photo"]]]);
	});

	test("an element taken out loses its task and prompt mark", () => {
		c.select("photo");
		expect(c.leaveTask()).toBe(true);
		expect("task" in get("photo")).toBe(false);
		expect("prompt" in get("photo")).toBe(false);
		expect(get("calc").task).toBe(task);
	});

	test("an element of a task is marked as the prompt and back", () => {
		c.select("calc");
		expect(c.setPrompt(true)).toBe(true);
		expect(get("calc").prompt).toBe(true);
		c.setPrompt(false);
		expect("prompt" in get("calc")).toBe(false);
	});

	test("selecting a task selects all of it; one element alone is still picked by a click", () => {
		c.selectTask(task);
		expect(c.selection.map((s) => s.id).sort()).toEqual(["calc", "photo"]);
		c.select(null);
		settings.tool = "select";
		c.pointerDown(ev(150, 215));
		c.pointerUp(ev(150, 215));
		expect(c.selection.map((s) => s.id)).toEqual(["calc"]);
	});
});

describe("copies", () => {
	let task: string;
	beforeEach(() => {
		task = group("photo", "calc");
	});

	test("a copy of a whole task is a new task, numbered after the old one", () => {
		c.selectTask(task);
		c.duplicateSelected();
		const [first, second] = c.tasks();
		expect(first.id).toBe(task);
		expect(second.ids).toHaveLength(2);
		expect(second.id).not.toBe(task);
		expect(second.ids.map((id) => get(id).prompt ?? false).sort()).toEqual([
			false,
			true,
		]);
	});

	test("a copy of a part of a task is loose", () => {
		c.select("photo");
		c.copySelected();
		const [id] = c.paste();
		expect("task" in get(id)).toBe(false);
		expect("prompt" in get(id)).toBe(false);
		expect(c.tasks()).toHaveLength(1);
	});

	test("what was copied whole stays whole, though the task has grown since", () => {
		c.selectTask(task);
		c.copySelected();
		settings.tool = "pen";
		draw([110, 250], [150, 250]);
		c.paste([500, 500]);
		expect(c.tasks().map((t) => t.ids.length)).toEqual([3, 2]);
	});

	test("elements from outside that carry tasks get new ones, in their order", () => {
		const el = { color: "#111", size: 2, kind: "rect" as const };
		c.pasteSource([
			{ ...el, task: "b", points: [pt(0, 0), pt(5, 5)] },
			{ ...el, task: "a", points: [pt(9, 9), pt(12, 12)] },
		]);
		const pasted = c.tasks().slice(1);
		expect(pasted).toHaveLength(2);
		expect(pasted.map((t) => get(t.ids[0]).points[0][0])).toEqual(
			[...pasted.map((t) => get(t.ids[0]).points[0][0])].sort((a, b) => b - a),
		);
		expect(pasted.map((t) => t.id)).not.toContain("a");
	});
});

describe("the box of a task while it is dragged", () => {
	let task: string;
	let moved: number;
	/** A controller that, like the real renderer, draws a drag aside and leaves the board as it is. */
	beforeEach(() => {
		const renderer: Renderer = {
			drawLive: vi.fn(),
			redraw: vi.fn(),
			setSelection: vi.fn(),
			setMarquee: vi.fn(),
			setLasso: vi.fn(),
			setDrag: vi.fn(),
		};
		c = new Controller(board, renderer, settings, viewport, "me", () => {
			made += 1;
			return `d${made}`;
		});
		task = group("photo", "calc");
		group("far");
		settings.tool = "select";
		moved = 0;
		c.onTasksMoved = () => {
			moved += 1;
		};
	});
	const boxes = () => c.tasks().map((t) => t.box);
	const far = { minX: 800, minY: 100, maxX: 900, maxY: 150 };

	test("it goes with the pointer before the release, and the others stay", () => {
		c.selectTask(task);
		c.pointerDown(ev(150, 215));
		c.pointerMove(ev(250, 515));
		expect(boxes()).toEqual([
			{ minX: 200, minY: 400, maxX: 400, maxY: 530 },
			far,
		]);
		expect(moved).toBe(1);
		expect(get("calc").points[0][0]).toBe(100); // nothing is on the board yet
		c.pointerUp(ev(250, 515));
		expect(boxes()[0]).toEqual({ minX: 200, minY: 400, maxX: 400, maxY: 530 });
	});

	test("one element dragged away takes the box with it, round those that stay", () => {
		c.select("calc");
		c.pointerDown(ev(150, 215));
		c.pointerMove(ev(150, 415));
		expect(boxes()[0]).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 430 });
	});

	test("it follows a resize too", () => {
		c.select("calc");
		const frame = c.selectionBounds();
		expect(frame).not.toBeNull();
		// The bottom right handle stands 16 px outside the object.
		c.pointerDown(ev(216, 246));
		c.pointerMove(ev(416, 346));
		expect(boxes()[0].maxX).toBeGreaterThan(350);
		expect(boxes()[0].maxY).toBeGreaterThan(300);
	});

	test("a drag taken back leaves the box where the board has it", () => {
		c.selectTask(task);
		c.pointerDown(ev(150, 215));
		c.pointerMove(ev(250, 515));
		c.pointerMove(ev(150, 215));
		c.pointerUp(ev(150, 215));
		expect(boxes()[0]).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 230 });
	});

	test("dragging loose elements tells nothing", () => {
		board.addStroke(box("loose", [600, 600], [700, 700]));
		c.select("loose");
		c.pointerDown(ev(650, 650));
		c.pointerMove(ev(660, 660));
		expect(moved).toBe(0);
	});
});

describe("the background of a task (R-152)", () => {
	const yellow = { color: "yellow", pattern: "grid" } as const;
	const cards = () => cardsOf(c.tasks());
	/** A task of the photo and the rectangle under it, on a yellow card. */
	const carded = () => {
		const task = group("photo", "calc");
		c.selectTask(task);
		c.setCard(yellow);
		return task;
	};

	test("a whole task gets it, on all its elements, as one undo step", () => {
		carded();
		expect(get("photo").card).toBe("yellow.grid");
		expect(get("calc").card).toBe("yellow.grid");
		expect(get("far").card).toBeUndefined();
		expect(cards()).toEqual([
			{
				...yellow,
				box: { minX: 100, minY: 100, maxX: 300, maxY: 230 },
				anchor: [100, 200], // the corner of the first in drawing order
			},
		]);
		c.undo();
		expect(cards()).toEqual([]);
	});

	test("only a whole task can be given one", () => {
		group("photo", "calc");
		c.select("calc");
		expect(c.taskActions().card).toBeUndefined();
		expect(c.setCard(yellow)).toBe(false);
		c.select(["photo", "calc"]);
		expect(c.taskActions().card).toBeNull();
	});

	test("it is shown among the actions, and can be taken off", () => {
		carded();
		expect(c.taskActions().card).toEqual(yellow);
		c.setCard(null);
		expect(get("photo")).not.toHaveProperty("card");
		expect(cards()).toEqual([]);
	});

	test("what is written on the card joins, in its empty middle too", () => {
		board.addStroke(box("below", [100, 600], [200, 630]));
		c.select(["photo", "calc", "below"]);
		c.newTask();
		c.setCard(yellow);
		const middle = draw([120, 400], [160, 400]);
		expect(middle.task).toBe(get("photo").task);
		expect(middle.card).toBe("yellow.grid");
		const outside = draw([500, 400], [520, 400]);
		expect(outside.task).toBeUndefined();
		expect(outside.card).toBeUndefined();
	});

	test("without a background the empty middle of a task stays loose", () => {
		board.addStroke(box("below", [100, 600], [200, 630]));
		group("photo", "calc", "below");
		expect(draw([120, 400], [160, 400]).task).toBeUndefined();
	});

	test("where cards overlap, the nearest element within reach decides, else the card on top", () => {
		// Two tall cards over the same ground: elements at the top and bottom of each.
		for (const [id, x, y] of [
			["a1", 1000, 100],
			["a2", 1000, 900],
			["b1", 1100, 100],
			["b2", 1100, 900],
		] as const)
			board.addStroke(box(id, [x, y], [x + 120, y + 20]));
		group("a1", "a2");
		c.setCard(yellow);
		group("b1", "b2");
		c.setCard({ color: "blue", pattern: "plain" });
		expect(draw([1110, 500], [1111, 500]).task).toBe(get("b1").task);
		expect(draw([1105, 140], [1106, 140]).task).toBe(get("b1").task);
		expect(draw([1020, 140], [1021, 140]).task).toBe(get("a1").task);
	});

	test("an element leaving the task leaves the card; the prompt mark keeps it", () => {
		carded();
		c.select("calc");
		c.setPrompt(true);
		expect(get("calc").card).toBe("yellow.grid");
		c.leaveTask();
		expect(get("calc")).not.toHaveProperty("card");
		expect(get("photo").card).toBe("yellow.grid");
	});

	test("a loose element added to the task takes its card", () => {
		const task = carded();
		c.select(["photo", "calc", "far"]);
		c.addToTask();
		expect(get("far")).toMatchObject({ task, card: "yellow.grid" });
	});

	test("a new task made of a carded one and loose elements keeps the card", () => {
		carded();
		group("far");
		c.select(["photo", "calc", "far"]);
		c.newTask();
		expect(get("far").card).toBe("yellow.grid");
	});

	test("a copy of the whole task keeps it, a copy of a part does not", () => {
		const task = carded();
		c.selectTask(task);
		c.duplicateSelected();
		expect(cards()).toHaveLength(2);
		c.select("calc");
		c.duplicateSelected();
		expect(newest()).not.toHaveProperty("card");
	});

	test("it goes with the task while that is dragged", () => {
		const task = carded();
		settings.tool = "select";
		c.selectTask(task);
		c.pointerDown(ev(150, 215));
		c.pointerMove(ev(250, 515));
		expect(cards()[0]).toMatchObject({
			box: { minX: 200, minY: 400, maxX: 400, maxY: 530 },
			anchor: [200, 500],
		});
		c.pointerUp(ev(250, 515));
		expect(cards()[0].anchor).toEqual([200, 500]);
	});
});

describe("an AI answer put on the board (R-157)", () => {
	const el = { color: "#111", size: 2, kind: "rect" as const };
	const answer = [
		{ ...el, task: "ai", points: [pt(0, 0), pt(100, 50)] },
		{ ...el, task: "ai", points: [pt(0, 60), pt(100, 120)] },
	];

	test("is a new task centred at the point, with marks joined to the student's task, in one step", () => {
		const student = group("calc");
		const ids = c.pasteAnswer(
			answer,
			[600, 600],
			[{ ...el, task: student, points: [pt(150, 210), pt(160, 220)] }],
		);
		expect(ids).toHaveLength(3);
		const [a, b, mark] = ids.map(get);
		expect(a.task).toBe(b.task);
		expect(a.task).not.toBe("ai");
		expect(a.task).not.toBe(student);
		expect(a.points[0][0]).toBe(550); // 600 - 100 / 2
		expect(mark.task).toBe(student);
		expect(mark.points[0][0]).toBe(150); // the marks stay where they were put
		expect(c.selection.map((s) => s.id)).toEqual(ids.slice(0, 2));
		c.undo();
		for (const id of ids) expect(get(id)).toBeUndefined();
	});

	test("without a draw right it adds nothing", () => {
		c.readOnly = true;
		expect(c.pasteAnswer(answer, [0, 0], [])).toEqual([]);
	});
});
