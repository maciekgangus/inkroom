import { describe, expect, test, vi } from "vitest";
import { Board, type Stroke } from "./board";
import { partsOf } from "./shape-parts";
import { solidOf, type V3 } from "./space";
import { type BuildHost, SpaceBuild, TEMPLATES } from "./space-build";
import { type Con, consOf, ctxOf, eyeOf } from "./space-cons";
import { SpaceOrbit } from "./space-orbit";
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

describe("constructions on a 3D sheet (R-133)", () => {
	test("a finished construction paints the board again at once", () => {
		const board = new Board();
		board.addStroke(sheet());
		const viewport = new Viewport();
		const orbit = new SpaceOrbit(board, viewport, {
			show: () => {},
			changed: () => {},
			frame: () => {},
		});
		const host: BuildHost = {
			overlay: () => {},
			changed: () => {},
			redraw: vi.fn(),
			draft: () => {},
			authorId: "a",
			accent: () => "#5b5bf0",
			paper: () => "#ffffff",
			ink: () => "#1d2230",
			font: "sans-serif",
		};
		const build = new SpaceBuild(board, viewport, orbit, host);
		orbit.enter("s");
		build.setTool("seg");
		build.template(0);
		const el = board.get("s");
		expect(el && consOf(el).length).toBe(TEMPLATES[0].cons.length);
		expect(host.redraw).toHaveBeenCalledTimes(1);
	});

	test("a point is grabbed and dragged along its edge: one change, one undo step", () => {
		const board = new Board();
		const P: Con = {
			id: "p",
			color: "#d6455d",
			kind: "pt",
			on: { e: ["A", "B"], t: 0.5 },
			name: "P",
		};
		board.addStroke({ ...sheet(), cons: [P] });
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
			redraw: () => {},
			draft: (el) => drafts.push(el),
			authorId: "a",
			accent: () => "#5b5bf0",
			paper: () => "#ffffff",
			ink: () => "#1d2230",
			font: "sans-serif",
		};
		const build = new SpaceBuild(board, viewport, orbit, host);
		orbit.enter("s");
		build.setTool("move");
		const el = board.get("s") as Stroke;
		const box = partsOf(el)?.plane;
		if (!box) throw new Error("no sheet");
		const c = ctxOf(solidOf(el), consOf(el));
		const eye = eyeOf(orbit.cam, box, c.g);
		const A = eye.view.proj(c.verts.get("A") as V3);
		const B = eye.view.proj(c.verts.get("B") as V3);
		const at = (t: number) => ({
			pointerId: 7,
			pointerType: "pen",
			clientX: A[0] + (B[0] - A[0]) * t,
			clientY: A[1] + (B[1] - A[1]) * t,
			button: 0,
		});
		expect(build.down(at(0.5))).toBe(true);
		expect(build.move(at(0.42))).toBe(true);
		expect(build.move(at(1 / 3))).toBe(true);
		// Nothing stored while it is dragged, only shown.
		expect(consOf(board.get("s") as Stroke)[0]).toEqual(P);
		expect(drafts.at(-1)).not.toBeNull();
		expect(build.up(at(1 / 3))).toBe(true);
		expect(drafts.at(-1)).toBeNull();
		const moved = consOf(board.get("s") as Stroke)[0];
		expect(moved.kind === "pt" && moved.on).toEqual({
			e: ["A", "B"],
			t: 1 / 3,
		});
		board.undo("a");
		expect(consOf(board.get("s") as Stroke)[0]).toEqual(P);
	});

	test("with Przesuń, a press away from the points is left to turning", () => {
		const board = new Board();
		board.addStroke(sheet());
		const viewport = new Viewport();
		const orbit = new SpaceOrbit(board, viewport, {
			show: () => {},
			changed: () => {},
			frame: () => {},
		});
		const host: BuildHost = {
			overlay: () => {},
			changed: () => {},
			redraw: () => {},
			draft: () => {},
			authorId: "a",
			accent: () => "#5b5bf0",
			paper: () => "#ffffff",
			ink: () => "#1d2230",
			font: "sans-serif",
		};
		const build = new SpaceBuild(board, viewport, orbit, host);
		orbit.enter("s");
		build.setTool("move");
		expect(
			build.down({
				pointerId: 1,
				pointerType: "pen",
				clientX: 240,
				clientY: 240,
				button: 0,
			}),
		).toBe(false);
	});
});
