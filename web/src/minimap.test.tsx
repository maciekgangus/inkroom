import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board/board";
import { Viewport } from "./board/viewport";
import { Minimap } from "./minimap";

const paints = vi.hoisted(() => ({ n: 0 }));
vi.mock("./board/canvas-renderer", () => ({
	paintElements: () => {
		paints.n++;
	},
}));

describe("Minimap", () => {
	test("a press on the map puts the middle of the screen at that point and tells the board", async () => {
		const viewport = new Viewport();
		const onNavigate = vi.fn();
		const root = document.createElement("div");
		document.body.append(root);
		await act(async () => {
			render(
				<Minimap
					strokes={[]}
					viewport={viewport}
					screen={{ w: 1000, h: 600 }}
					ink={(c) => c}
					onNavigate={onNavigate}
				/>,
				root,
			);
		});
		const canvas = root.querySelector("canvas") as HTMLCanvasElement;
		canvas.getBoundingClientRect = () => ({
			left: 0,
			top: 0,
			width: 260,
			height: 170,
			right: 260,
			bottom: 170,
			x: 0,
			y: 0,
			toJSON() {},
		});
		canvas.setPointerCapture = () => {};
		// an empty board: the map shows the screen alone, so its middle is the screen's middle
		await act(async () => {
			canvas.dispatchEvent(
				Object.assign(new Event("pointerdown", { bubbles: true }), {
					clientX: 130,
					clientY: 85,
					pointerId: 1,
				}),
			);
		});
		expect(onNavigate).toHaveBeenCalled();
		expect(viewport.x).toBeCloseTo(0, 5);
		expect(viewport.y).toBeCloseTo(0, 5);
	});
});

describe("Minimap while the view moves (R-043)", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	test("a view that keeps moving only moves the drawn map; it is painted sharp once it stands still", async () => {
		vi.useFakeTimers();
		// Any 2d context: it takes every call and does nothing.
		const ctx: unknown = new Proxy(
			{},
			{ get: () => () => ctx, set: () => true },
		);
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
			ctx as CanvasRenderingContext2D,
		);
		const strokes: Stroke[] = [
			{
				id: "s1",
				authorId: "a",
				color: "#111",
				size: 4,
				z: 1,
				kind: "line",
				points: [
					[0, 0, 0.5],
					[500, 300, 0.5],
				],
			},
		];
		// Zoomed out: the screen shows more than the board holds, so every step moves the map's fit.
		const viewport = new Viewport();
		viewport.scale = 0.1;
		viewport.x = -2000;
		viewport.y = -2000;
		const root = document.createElement("div");
		document.body.append(root);
		const show = () =>
			act(async () => {
				render(
					<Minimap
						strokes={strokes}
						version={1}
						viewport={viewport}
						screen={{ w: 1000, h: 600 }}
						ink={(c) => c}
						onNavigate={() => {}}
					/>,
					root,
				);
			});
		await show();
		paints.n = 0;
		for (let i = 0; i < 60; i++) {
			viewport.panBy(-5, 0); // a pan of three seconds, a step every 50 ms
			await act(async () => {
				vi.advanceTimersByTime(50);
			});
			await show();
		}
		expect(paints.n).toBe(0);
		await act(async () => {
			vi.advanceTimersByTime(600); // it stood still
		});
		expect(paints.n).toBe(1);
	});
});
