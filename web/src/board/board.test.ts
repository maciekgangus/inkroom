import { beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type BoardOp, type Stroke } from "./board";

function stroke(id: string, authorId = "a"): Stroke {
	return {
		id,
		authorId,
		color: "#111",
		size: 4,
		z: Number(id),
		points: [[0, 0, 0.5]],
	};
}

const ids = (b: Board) => b.strokes.map((s) => s.id);

describe("Board", () => {
	let board: Board;
	beforeEach(() => {
		board = new Board();
	});

	test("addStroke appends in drawing order", () => {
		board.addStroke(stroke("1"));
		board.addStroke(stroke("2"));
		expect(ids(board)).toEqual(["1", "2"]);
	});

	test("undo removes the author's last stroke and redo restores it", () => {
		board.addStroke(stroke("1"));
		board.addStroke(stroke("2"));
		expect(board.undo("a")).toBe(true);
		expect(ids(board)).toEqual(["1"]);
		expect(board.redo("a")).toBe(true);
		expect(ids(board)).toEqual(["1", "2"]);
	});

	test("undo only touches the author's own strokes", () => {
		board.addStroke(stroke("1", "a"));
		board.addStroke(stroke("2", "b"));
		board.undo("a");
		expect(ids(board)).toEqual(["2"]);
		expect(board.undo("a")).toBe(false);
		expect(ids(board)).toEqual(["2"]);
	});

	test("eraseStroke removes any author's stroke", () => {
		board.addStroke(stroke("1", "a"));
		expect(board.eraseStroke("b", "1")).toBe(true);
		expect(ids(board)).toEqual([]);
	});

	test("eraseStroke returns false for an unknown id", () => {
		expect(board.eraseStroke("a", "nope")).toBe(false);
	});

	test("undo of an erase restores the stroke at its original position", () => {
		board.addStroke(stroke("1"));
		board.addStroke(stroke("2"));
		board.addStroke(stroke("3"));
		board.eraseStroke("a", "2");
		expect(ids(board)).toEqual(["1", "3"]);
		board.undo("a");
		expect(ids(board)).toEqual(["1", "2", "3"]);
		board.redo("a");
		expect(ids(board)).toEqual(["1", "3"]);
	});

	test("a new action clears the author's redo stack", () => {
		board.addStroke(stroke("1"));
		board.undo("a");
		board.addStroke(stroke("2"));
		expect(board.redo("a")).toBe(false);
		expect(ids(board)).toEqual(["2"]);
	});

	test("undo and redo on empty stacks do nothing", () => {
		expect(board.undo("a")).toBe(false);
		expect(board.redo("a")).toBe(false);
	});

	test("strokes are ordered by (z, id) whatever the insertion order", () => {
		board.addStroke(stroke("3"));
		board.addStroke(stroke("1"));
		board.addStroke(stroke("2"));
		expect(ids(board)).toEqual(["1", "2", "3"]);
	});

	describe("operations", () => {
		test("local actions are reported as add/remove operations", () => {
			const ops: unknown[] = [];
			board.onOp = (op) => ops.push(op);
			const s = stroke("1");
			board.addStroke(s);
			board.undo("a");
			board.redo("a");
			board.eraseStroke("a", "1");
			board.undo("a");
			expect(ops).toEqual([
				{ t: "add", stroke: s },
				{ t: "remove", id: "1" },
				{ t: "add", stroke: s },
				{ t: "remove", id: "1" },
				{ t: "add", stroke: s },
			]);
		});

		test("applyRemote add inserts in order and is idempotent", () => {
			board.addStroke(stroke("1"));
			board.addStroke(stroke("3"));
			board.applyRemote({ t: "add", stroke: stroke("2", "b") });
			board.applyRemote({ t: "add", stroke: stroke("2", "b") });
			expect(ids(board)).toEqual(["1", "2", "3"]);
		});

		test("applyRemote remove is idempotent and ignores unknown ids", () => {
			board.addStroke(stroke("1"));
			board.applyRemote({ t: "remove", id: "1" });
			board.applyRemote({ t: "remove", id: "1" });
			board.applyRemote({ t: "remove", id: "nope" });
			expect(ids(board)).toEqual([]);
		});

		test("remote operations are not reported back and do not enter the history", () => {
			const onOp = vi.fn();
			board.onOp = onOp;
			board.applyRemote({ t: "add", stroke: stroke("1", "b") });
			expect(onOp).not.toHaveBeenCalled();
			expect(board.undo("a")).toBe(false);
			expect(board.undo("b")).toBe(false);
		});

		test("undoing a stroke someone else already removed does not throw", () => {
			board.addStroke(stroke("1"));
			board.applyRemote({ t: "remove", id: "1" });
			expect(board.undo("a")).toBe(true);
			expect(ids(board)).toEqual([]);
		});

		test("setStrokes replaces the content (snapshot)", () => {
			board.addStroke(stroke("1"));
			board.setStrokes([stroke("3", "b"), stroke("2", "b")]);
			expect(ids(board)).toEqual(["2", "3"]);
		});
	});

	describe("updating an element", () => {
		const moved = (id: string, authorId = "a"): Stroke => ({
			...stroke(id, authorId),
			points: [[9, 9, 0.5]],
		});

		test("updateElement replaces the element in place and reports an update", () => {
			const ops: unknown[] = [];
			board.addStroke(stroke("1"));
			board.addStroke(stroke("2"));
			board.onOp = (op) => ops.push(op);
			expect(board.updateElement("a", moved("1"))).toBe(true);
			expect(ids(board)).toEqual(["1", "2"]);
			expect(board.strokes[0].points[0]).toEqual([9, 9, 0.5]);
			expect(ops).toEqual([{ t: "update", stroke: moved("1") }]);
		});

		test("updating an element that is gone does nothing", () => {
			const onOp = vi.fn();
			board.onOp = onOp;
			expect(board.updateElement("a", moved("nope"))).toBe(false);
			expect(onOp).not.toHaveBeenCalled();
		});

		test("undo restores the previous version and redo the new one", () => {
			const ops: unknown[] = [];
			board.addStroke(stroke("1"));
			board.updateElement("a", moved("1"));
			board.onOp = (op) => ops.push(op);
			expect(board.undo("a")).toBe(true);
			expect(board.strokes[0].points[0]).toEqual([0, 0, 0.5]);
			expect(board.redo("a")).toBe(true);
			expect(board.strokes[0].points[0]).toEqual([9, 9, 0.5]);
			expect(ops).toEqual([
				{ t: "update", stroke: stroke("1") },
				{ t: "update", stroke: moved("1") },
			]);
		});

		test("undo goes back through add and update in order", () => {
			board.addStroke(stroke("1"));
			board.updateElement("a", moved("1"));
			board.undo("a");
			expect(ids(board)).toEqual(["1"]);
			board.undo("a");
			expect(ids(board)).toEqual([]);
		});

		test("any author may update, and it lands in that author's history", () => {
			board.addStroke(stroke("1", "a"));
			board.updateElement("b", moved("1", "a"));
			expect(board.undo("b")).toBe(true); // b's update is reverted
			expect(board.strokes[0].points[0]).toEqual([0, 0, 0.5]);
			expect(board.undo("a")).toBe(true); // a's own add is still in a's history
			expect(ids(board)).toEqual([]);
		});

		test("applyRemote update replaces an existing element without touching history", () => {
			const onOp = vi.fn();
			board.addStroke(stroke("1"));
			board.onOp = onOp;
			board.applyRemote({ t: "update", stroke: moved("1") });
			expect(board.strokes[0].points[0]).toEqual([9, 9, 0.5]);
			expect(onOp).not.toHaveBeenCalled();
			board.undo("a"); // only the add is in history
			expect(ids(board)).toEqual([]);
		});

		test("applyRemote update for a missing element is ignored", () => {
			board.applyRemote({ t: "update", stroke: moved("ghost") });
			expect(ids(board)).toEqual([]);
		});
	});

	describe("updating many elements at once", () => {
		const shifted = (id: string, x: number): Stroke => ({
			...stroke(id),
			points: [[x, x, 0.5]],
		});

		test("updateMany replaces all of them and reports one update each", () => {
			board.addStroke(stroke("1"));
			board.addStroke(stroke("2"));
			const ops: BoardOp[] = [];
			board.onOp = (op) => ops.push(op);
			expect(board.updateMany("a", [shifted("1", 5), shifted("2", 6)])).toBe(
				true,
			);
			expect(board.strokes.map((s) => s.points[0][0])).toEqual([5, 6]);
			expect(ops).toEqual([
				{ t: "update", stroke: shifted("1", 5) },
				{ t: "update", stroke: shifted("2", 6) },
			]);
		});

		test("the whole change is one undo step and one redo step", () => {
			board.addStroke(stroke("1"));
			board.addStroke(stroke("2"));
			board.updateMany("a", [shifted("1", 5), shifted("2", 6)]);
			expect(board.undo("a")).toBe(true);
			expect(board.strokes.map((s) => s.points[0][0])).toEqual([0, 0]);
			expect(board.redo("a")).toBe(true);
			expect(board.strokes.map((s) => s.points[0][0])).toEqual([5, 6]);
		});

		test("elements that are gone are skipped, and nothing is recorded if none are left", () => {
			board.addStroke(stroke("1"));
			expect(
				board.updateMany("a", [shifted("1", 5), shifted("ghost", 6)]),
			).toBe(true);
			expect(ids(board)).toEqual(["1"]);
			expect(board.updateMany("a", [shifted("ghost", 6)])).toBe(false);
		});

		test("style fields travel with the element", () => {
			board.addStroke(stroke("1"));
			board.updateMany("a", [
				{
					...stroke("1"),
					rot: 1.5,
					dash: "dashed",
					fill: "#f00",
					opacity: 0.5,
					fontSize: 30,
				},
			]);
			expect(board.strokes[0]).toMatchObject({
				rot: 1.5,
				dash: "dashed",
				fill: "#f00",
				opacity: 0.5,
				fontSize: 30,
			});
		});
	});

	describe("erasing many elements at once", () => {
		test("eraseMany removes them all, reports a remove each, and is one undo step", () => {
			board.addStroke(stroke("1"));
			board.addStroke(stroke("2"));
			board.addStroke(stroke("3"));
			const ops: BoardOp[] = [];
			board.onOp = (op) => ops.push(op);
			expect(board.eraseMany("a", ["1", "3", "ghost"])).toBe(true);
			expect(ids(board)).toEqual(["2"]);
			expect(ops).toEqual([
				{ t: "remove", id: "1" },
				{ t: "remove", id: "3" },
			]);
			expect(board.undo("a")).toBe(true);
			expect(ids(board)).toEqual(["1", "2", "3"]);
			expect(board.redo("a")).toBe(true);
			expect(ids(board)).toEqual(["2"]);
		});

		test("returns false when none of them exist", () => {
			expect(board.eraseMany("a", ["ghost"])).toBe(false);
			expect(board.undo("a")).toBe(false);
		});
	});
});

describe("Board version", () => {
	test("changes with every change of the elements, and only then", () => {
		const b = new Board();
		const s = {
			id: "v1",
			authorId: "a",
			color: "#111",
			size: 2,
			z: 1,
			points: [[0, 0, 0.5]],
		} as Stroke;
		const v0 = b.version;
		b.addStroke(s);
		const v1 = b.version;
		expect(v1).not.toBe(v0);
		b.applyRemote({ t: "update", stroke: { ...s, color: "#222" } });
		const v2 = b.version;
		expect(v2).not.toBe(v1);
		b.applyRemote({ t: "remove", id: "v1" });
		expect(b.version).not.toBe(v2);
		const v3 = b.version;
		b.applyRemote({ t: "remove", id: "nope" });
		expect(b.version).toBe(v3);
		b.setStrokes([s]);
		expect(b.version).not.toBe(v3);
	});
});

describe("Board.applyRemote reports whether anything changed", () => {
	test("an add of an element already there changes nothing", () => {
		const b = new Board();
		const s = {
			id: "r1",
			authorId: "a",
			color: "#111",
			size: 2,
			z: 1,
			points: [[0, 0, 0.5]],
		} as Stroke;
		expect(b.applyRemote({ t: "add", stroke: s })).toBe(true);
		const v = b.version;
		expect(b.applyRemote({ t: "add", stroke: s })).toBe(false);
		expect(b.version).toBe(v);
		expect(b.applyRemote({ t: "remove", id: "nope" })).toBe(false);
		expect(b.applyRemote({ t: "update", stroke: { ...s, id: "nope" } })).toBe(
			false,
		);
		expect(
			b.applyRemote({ t: "update", stroke: { ...s, color: "#222" } }),
		).toBe(true);
		expect(b.applyRemote({ t: "remove", id: "r1" })).toBe(true);
	});
});

describe("Board.get (O(1) lookup by id)", () => {
	test("tracks the current element reference through add, update (same and new z), erase, remote ops and setStrokes", () => {
		const b = new Board();
		const s1: Stroke = {
			id: "g1",
			authorId: "a",
			color: "#111",
			size: 2,
			z: 1,
			points: [[0, 0, 0.5]],
		};
		expect(b.get("g1")).toBeUndefined();
		b.addStroke(s1);
		expect(b.get("g1")).toBe(s1);

		const s2: Stroke = { ...s1, color: "#222" };
		b.updateElement("a", s2);
		expect(b.get("g1")).toBe(s2);

		const s3: Stroke = { ...s2, z: 50, color: "#333" };
		b.applyRemote({ t: "update", stroke: s3 });
		expect(b.get("g1")).toBe(s3);

		expect(b.eraseStroke("a", "g1")).toBe(true);
		expect(b.get("g1")).toBeUndefined();

		const s4: Stroke = { ...s1, id: "g2", z: 2 };
		b.applyRemote({ t: "add", stroke: s4 });
		expect(b.get("g2")).toBe(s4);
		b.applyRemote({ t: "remove", id: "g2" });
		expect(b.get("g2")).toBeUndefined();

		const s5: Stroke = { ...s1, id: "g3", z: 3 };
		b.setStrokes([s5]);
		expect(b.get("g1")).toBeUndefined();
		expect(b.get("g3")).toBe(s5);
	});
});

describe("Board.setView: how a 3D sheet is looked at (R-132, ADR 0036)", () => {
	const sheet = (): Stroke => ({
		id: "s",
		authorId: "a",
		kind: "space",
		color: "#111111",
		size: 2,
		z: 1,
		points: [
			[0, 0, 0.5],
			[480, 480, 0.5],
		],
		cam: { yaw: 35, pitch: 24, zoom: 1, pan: [0, 0] },
	});

	test("is sent like any change but makes no undo step", () => {
		const board = new Board();
		const ops: BoardOp[] = [];
		board.onOp = (op) => ops.push(op);
		board.addStroke(sheet());
		const cam = { yaw: 90, pitch: 0, zoom: 1, pan: [0, 0] as [number, number] };
		expect(board.setView("s", cam)).toBe(true);
		expect(board.get("s")?.cam).toEqual(cam);
		expect(ops.at(-1)).toEqual({ t: "update", stroke: board.get("s") });
		// The only undo step is the add: undoing it takes the sheet away.
		expect(board.undo("a")).toBe(true);
		expect(board.get("s")).toBeUndefined();
		expect(board.setView("gone", cam)).toBe(false);
	});

	test("sendLive: the others see a shape being dragged; nothing changes here, no undo step (R-134)", () => {
		const board = new Board();
		const ops: BoardOp[] = [];
		board.onOp = (op) => ops.push(op);
		board.addStroke(sheet());
		const before = board.get("s") as Stroke;
		const live: Stroke = { ...before, color: "#d32f2f" };
		expect(board.sendLive(live)).toBe(true);
		expect(ops.at(-1)).toEqual({ t: "update", stroke: live });
		expect(board.get("s")).toBe(before);
		// The server sends it back to us as well: here it stands on the board for a while.
		board.applyRemote({ t: "update", stroke: live });
		// Let go: one change, from the state before the drag, not from the echo.
		const done: Stroke = { ...before, color: "#1f9d6b" };
		expect(board.endLive("a", before, done)).toBe(true);
		expect(ops.at(-1)).toEqual({ t: "update", stroke: done });
		board.undo("a");
		expect(board.get("s")?.color).toBe("#111111");
		board.redo("a");
		expect(board.get("s")?.color).toBe("#1f9d6b");
		expect(board.sendLive({ ...live, id: "gone" })).toBe(false);
	});

	test("undoing another change of the sheet keeps the view it has now", () => {
		const board = new Board();
		board.addStroke(sheet());
		const before = board.get("s") as Stroke;
		board.updateElement("a", { ...before, color: "#d32f2f" });
		const cam = {
			yaw: -60,
			pitch: 50,
			zoom: 2,
			pan: [1, 0] as [number, number],
		};
		board.setView("s", cam);
		board.undo("a");
		expect(board.get("s")?.color).toBe("#111111");
		expect(board.get("s")?.cam).toEqual(cam);
		board.redo("a");
		expect(board.get("s")?.color).toBe("#d32f2f");
		expect(board.get("s")?.cam).toEqual(cam);
	});
});
