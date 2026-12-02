import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type BoardOp, type Stroke } from "./board";
import type { SpaceCam } from "./space";
import { type OrbitInput, SpaceOrbit } from "./space-orbit";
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
});

const at = (
	x: number,
	y: number,
	extra: Partial<OrbitInput> = {},
): OrbitInput => ({
	pointerId: 1,
	pointerType: "mouse",
	clientX: x,
	clientY: y,
	button: 0,
	...extra,
});

describe("turning a 3D sheet (R-132)", () => {
	let board: Board;
	let ops: BoardOp[];
	let shown: SpaceCam[];
	let frames: (() => void)[];
	let now: number;
	let orbit: SpaceOrbit;
	/** Runs the animation frames for `ms` milliseconds, 16 ms apart. */
	const run = (ms: number) => {
		for (let t = 0; t < ms; t += 16) {
			now += 16;
			vi.advanceTimersByTime(16);
			const due = frames;
			frames = [];
			for (const f of due) f();
		}
	};
	const views = () =>
		ops
			.filter((o) => o.t === "update")
			.map((o) => (o as { stroke: Stroke }).stroke.cam);

	beforeEach(() => {
		vi.useFakeTimers();
		board = new Board();
		board.addStroke(sheet());
		ops = [];
		board.onOp = (op) => ops.push(op);
		shown = [];
		frames = [];
		now = 1000;
		orbit = new SpaceOrbit(board, new Viewport(), {
			show: (_id, cam) => shown.push(cam),
			changed: () => {},
			now: () => now,
			frame: (fn) => frames.push(fn),
		});
	});
	afterEach(() => vi.useRealTimers());

	test("a drag on the sheet turns the view at once, like a turntable", () => {
		expect(orbit.enter("s")).toBe(true);
		expect(orbit.down(at(240, 240))).toBe(true);
		expect(orbit.move(at(200, 260))).toBe(true);
		const cam = shown.at(-1);
		expect(cam?.yaw).toBeGreaterThan(35); // dragged left: the solid turns to show its right
		expect(cam?.pitch).toBeGreaterThan(24); // dragged down: seen more from above
	});

	test("the view is sent at most every 80 ms while it turns, and once more at the end", () => {
		orbit.enter("s");
		orbit.down(at(240, 240));
		for (let i = 1; i <= 25; i++) {
			now += 16; // 400 ms of moves, one per frame
			vi.advanceTimersByTime(16);
			orbit.move(at(240 - i * 2, 240));
		}
		const sent = views().length;
		expect(sent).toBeGreaterThanOrEqual(4);
		expect(sent).toBeLessThanOrEqual(6);
		now += 200; // held still before the release: no spin
		orbit.up(at(190, 240));
		run(100);
		expect(board.get("s")?.cam).toEqual(orbit.cam);
		expect(views().at(-1)).toEqual(orbit.cam);
	});

	test("turning is never an undo step", () => {
		orbit.enter("s");
		orbit.down(at(240, 240));
		orbit.move(at(100, 100));
		orbit.up(at(100, 100));
		run(2000);
		expect(board.undo("me")).toBe(false);
		expect(board.undo("a")).toBe(true); // only the add of the sheet itself
	});

	test("a quick release keeps it turning for a moment, slowing down", () => {
		orbit.enter("s");
		orbit.down(at(240, 240));
		for (let i = 1; i <= 4; i++) {
			now += 10;
			orbit.move(at(240 - i * 15, 240));
		}
		orbit.up(at(180, 240));
		const yaw = orbit.cam.yaw;
		run(200);
		expect(orbit.cam.yaw).toBeGreaterThan(yaw);
		const later = orbit.cam.yaw;
		run(3000);
		expect(orbit.cam.yaw - later).toBeLessThan(later - yaw + 30);
		expect(frames).toHaveLength(0); // it stopped
		expect(board.get("s")?.cam).toEqual(orbit.cam);
	});

	test("the ready views glide there in about 0.4 s", () => {
		orbit.enter("s");
		expect(orbit.key("1")).toBe(true);
		run(500);
		expect(orbit.cam).toMatchObject({ yaw: 0, pitch: 0, pan: [0, 0] });
		expect(board.get("s")?.cam).toMatchObject({ yaw: 0, pitch: 0 });
		orbit.key("3");
		run(500);
		expect(orbit.cam.pitch).toBe(90);
		orbit.key("p");
		expect(board.get("s")?.cam?.persp).toBe(true);
	});

	test("two fingers zoom the scene, not the board", () => {
		orbit.enter("s");
		const t = (id: number, x: number, y: number) =>
			at(x, y, { pointerId: id, pointerType: "touch" });
		orbit.down(t(1, 200, 240));
		orbit.down(t(2, 280, 240));
		orbit.move(t(1, 160, 240));
		orbit.move(t(2, 320, 240));
		expect(orbit.cam.zoom).toBeCloseTo(2, 5);
		expect(orbit.cam.yaw).toBe(35); // no turn while pinching
	});

	test("the wheel zooms the scene under the cursor", () => {
		orbit.enter("s");
		expect(orbit.wheel(240, 240, -100, false)).toBe(true);
		expect(orbit.cam.zoom).toBeGreaterThan(1);
		expect(orbit.wheel(900, 900, -100, false)).toBe(false); // off the sheet: the board's own
	});

	test("a press beside the sheet or Esc ends the mode", () => {
		orbit.enter("s");
		expect(orbit.down(at(700, 700))).toBe(true);
		expect(orbit.active).toBe(false);
		orbit.enter("s");
		expect(orbit.key("Escape")).toBe(true);
		expect(orbit.active).toBe(false);
		expect(orbit.down(at(240, 240))).toBe(false); // nothing to do outside the mode
	});

	test("another person's turn is taken only while this one is not turning", () => {
		orbit.enter("s");
		const theirs: SpaceCam = { yaw: -90, pitch: 10, zoom: 1, pan: [0, 0] };
		expect(orbit.remote("s", theirs)).toBe(false);
		expect(orbit.cam).toEqual(theirs);
		orbit.down(at(240, 240));
		expect(orbit.remote("s", { ...theirs, yaw: 0 })).toBe(true); // held by the hand
		expect(orbit.cam.yaw).toBe(-90);
	});

	test("a double tap on a sheet is told, a single one or a slow one is not", () => {
		const tap = (x: number) => {
			orbit.noteDown(at(x, 100));
			return orbit.noteUp(at(x, 100), () => "s");
		};
		expect(tap(100)).toBeNull();
		now += 200;
		expect(tap(105)).toBe("s");
		now += 1000;
		expect(tap(100)).toBeNull();
		now += 600;
		expect(tap(100)).toBeNull();
	});

	test("the mode ends when the sheet is gone", () => {
		orbit.enter("s");
		board.applyRemote({ t: "remove", id: "s" });
		expect(orbit.down(at(240, 240))).toBe(false);
		expect(orbit.active).toBe(false);
	});
});
