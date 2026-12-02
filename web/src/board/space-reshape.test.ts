import { describe, expect, test, vi } from "vitest";
import { Board, type BoardOp, type Stroke } from "./board";
import { partsOf } from "./shape-parts";
import { defaultSolid, solidOf, type V3 } from "./space";
import type { BuildHost } from "./space-build";
import { ctxOf, eyeOf } from "./space-cons";
import { SpaceOrbit } from "./space-orbit";
import { SpaceReshape } from "./space-reshape";
import { Viewport } from "./viewport";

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
	solids: [defaultSolid("pyr4")],
});

function setup() {
	const board = new Board();
	board.addStroke(sheet());
	const ops: BoardOp[] = [];
	board.onOp = (op) => ops.push(op);
	const viewport = new Viewport();
	const orbit = new SpaceOrbit(board, viewport, {
		show: () => {},
		changed: () => {},
		frame: () => {},
	});
	const drafts: (Stroke | null)[] = [];
	const host: BuildHost = {
		overlay: () => {},
		changed: () => {},
		redraw: vi.fn(),
		draft: (el) => drafts.push(el),
		authorId: "a",
		accent: () => "#5b5bf0",
		paper: () => "#ffffff",
		ink: () => "#1d2230",
		font: "sans-serif",
	};
	let t = 1000;
	const reshape = new SpaceReshape(board, viewport, orbit, host, () => t);
	orbit.enter("s");
	reshape.setOn(true);
	const el = board.get("s") as Stroke;
	const box = partsOf(el)?.plane;
	if (!box) throw new Error("no sheet");
	const eye = eyeOf(orbit.cam, box, ctxOf(solidOf(el), []).g);
	/** The screen point of a point of the world. */
	const at = (P: V3, id = 7) => {
		const [x, y] = eye.view.proj(P);
		return {
			pointerId: id,
			pointerType: "pen",
			clientX: x,
			clientY: y,
			button: 0,
		};
	};
	return {
		board,
		ops,
		drafts,
		host,
		reshape,
		at,
		tick: (ms: number) => {
			t += ms;
		},
	};
}

describe("the mode Kształt (R-134)", () => {
	test("the apex dragged up sets H: shown while dragged, one change and one undo step", () => {
		const { board, drafts, host, reshape, at, tick } = setup();
		expect(reshape.down(at([0, 0, 5]))).toBe(true);
		tick(100);
		expect(reshape.move(at([0, 0, 5.6]))).toBe(true);
		tick(100);
		expect(reshape.move(at([0, 0, 6.6]))).toBe(true);
		// Nothing stored while dragged, only shown.
		expect(solidOf(board.get("s") as Stroke).d).toEqual([4, 5]);
		expect(drafts.at(-1)).not.toBeNull();
		expect(reshape.up(at([0, 0, 6.6]))).toBe(true);
		expect(drafts.at(-1)).toBeNull();
		const d = solidOf(board.get("s") as Stroke).d;
		expect(d[0]).toBe(4);
		expect(d[1]).toBeGreaterThan(5);
		expect(host.redraw).toHaveBeenCalledTimes(1);
		board.undo("a");
		expect(solidOf(board.get("s") as Stroke).d).toEqual([4, 5]);
	});

	test("with Prawidłowa off the apex moves over the base: the solid is oblique", () => {
		const { board, reshape, at } = setup();
		reshape.setRegular(false);
		expect(reshape.down(at([0, 0, 5]))).toBe(true);
		reshape.move(at([1, 1, 5]));
		reshape.up(at([1, 1, 5]));
		const s = solidOf(board.get("s") as Stroke);
		expect(s.shape?.apex?.[0]).toBeCloseTo(1, 1);
		expect(s.shape?.apex?.[1]).toBeCloseTo(1, 1);
		expect(s.shape?.h).toBe(5);
		expect(reshape.edited()).toBe(true);
		expect(reshape.isRegular()).toBe(false);
		// Back to regular: the shape is dropped, the sizes are kept.
		reshape.setRegular(true);
		expect(solidOf(board.get("s") as Stroke).shape).toBeUndefined();
		expect(solidOf(board.get("s") as Stroke).d).toEqual([4, 5]);
	});

	test("the others see the drag about 12 times a second, and the stored sheet if it is dropped", () => {
		const { board, ops, reshape, at, tick } = setup();
		reshape.setRegular(false);
		reshape.down(at([0, 0, 5]));
		tick(100);
		reshape.move(at([0.5, 0, 5]));
		tick(10);
		reshape.move(at([1, 0, 5])); // too soon: waits for its turn
		const live = ops.filter((o) => o.t === "update");
		expect(live).toHaveLength(1);
		reshape.cancel(at([1, 0, 5]));
		const last = ops.at(-1);
		expect(last?.t === "update" && solidOf(last.stroke).shape).toBeUndefined();
		expect(solidOf(board.get("s") as Stroke).shape).toBeUndefined();
	});

	test("the server's echo of a live version does not become the state undo goes back to", () => {
		const { board, ops, reshape, at, tick } = setup();
		reshape.setRegular(false);
		reshape.down(at([0, 0, 5]));
		tick(100);
		reshape.move(at([1, 0, 5]));
		const live = ops.at(-1);
		if (live?.t !== "update") throw new Error("nothing sent");
		board.applyRemote(live); // our own version, sent back by the server
		tick(100);
		reshape.move(at([1, 1, 5]));
		reshape.up(at([1, 1, 5]));
		expect(solidOf(board.get("s") as Stroke).shape?.apex?.[1]).toBeCloseTo(
			1,
			1,
		);
		board.undo("a");
		expect(solidOf(board.get("s") as Stroke).shape).toBeUndefined();
	});

	test("a press away from the handles is left to turning", () => {
		const { reshape, at } = setup();
		expect(reshape.down(at([3, -3, 0]))).toBe(false);
	});

	test("off, the mode takes no presses", () => {
		const { reshape, at } = setup();
		reshape.setOn(false);
		expect(reshape.down(at([0, 0, 5]))).toBe(false);
	});
});
