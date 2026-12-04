/** The layer of task cards under the board (R-152, ADR 0052). */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CanvasRenderer } from "./canvas-renderer";
import type { Card } from "./card";
import { Viewport } from "./viewport";

/** A canvas that counts what is filled on it. */
const layer = () => {
	const seen = { fills: 0 };
	const canvas = { width: 0, height: 0, style: {} as Record<string, string> };
	const ctx: unknown = new Proxy(
		{},
		{
			get: (_, k) =>
				k === "canvas" ? canvas : k === "fill" ? () => seen.fills++ : () => ctx,
			set: () => true,
		},
	);
	Object.assign(canvas, { getContext: () => ctx });
	return { seen, canvas: canvas as unknown as HTMLCanvasElement };
};

const card: Card = {
	color: "yellow",
	pattern: "plain",
	box: { minX: 100, minY: 100, maxX: 300, maxY: 200 },
	anchor: [100, 100],
};

describe("CanvasRenderer: cards of tasks", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("requestAnimationFrame", undefined);
		vi.stubGlobal("innerWidth", 1000);
		vi.stubGlobal("innerHeight", 800);
		vi.stubGlobal("devicePixelRatio", 1);
		vi.stubGlobal(
			"Path2D",
			class {
				moveTo() {}
				lineTo() {}
				quadraticCurveTo() {}
				bezierCurveTo() {}
				arc() {}
				closePath() {}
			},
		);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	const make = (cards: () => Card[]) => {
		const under = layer();
		const view = new Viewport();
		const r = new CanvasRenderer(
			layer().canvas,
			layer().canvas,
			view,
			null,
			undefined,
			null,
			under.canvas,
		);
		r.setCards(cards);
		return { r, view, under };
	};

	test("without a card in view the layer takes no memory", () => {
		let cards: Card[] = [];
		const { r, view, under } = make(() => cards);
		r.resize();
		expect(under.canvas.width).toBe(0);
		expect(under.canvas.style.display).toBe("none");
		cards = [card];
		r.redraw([]);
		expect(under.canvas.width).toBe(1000);
		expect(under.canvas.style.display).toBe("");
		view.panBy(-5000, 0);
		r.redraw([]);
		expect(under.canvas.width).toBe(0);
	});

	test("it is painted anew at every move of the view and every step of a drag", () => {
		const { r, view, under } = make(() => [card]);
		r.resize();
		const first = under.seen.fills;
		expect(first).toBeGreaterThan(0);
		view.panBy(-10, 0);
		r.moveView();
		const moved = under.seen.fills;
		expect(moved).toBeGreaterThan(first);
		const drag = {
			ids: ["a"],
			elements: [],
			offset: [1, 1] as [number, number],
		};
		r.setDrag(drag);
		const dragged = under.seen.fills;
		r.setDrag({ ...drag, offset: [2, 2] });
		expect(under.seen.fills).toBeGreaterThan(dragged);
	});

	test("a growing stroke of one's own leaves it alone: writing stays as quick", () => {
		const { r, under } = make(() => [card]);
		r.resize();
		const before = under.seen.fills;
		r.drawLive({
			id: "s",
			authorId: "a",
			color: "#111",
			size: 2,
			z: 1,
			points: [[1, 1, 0.5]],
		});
		expect(under.seen.fills).toBe(before);
	});
});
