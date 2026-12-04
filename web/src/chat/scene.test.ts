import { describe, expect, test } from "vitest";
import { parseScene, splitAnswer } from "./scene";

describe("splitAnswer: text and drawings in an answer (R-154)", () => {
	test("an answer without drawings is one text", () => {
		expect(splitAnswer("Wynik to $x=2$.")).toEqual([
			{ t: "text", md: "Wynik to $x=2$." },
		]);
	});

	test("an inkroom block between texts is a drawing, in order", () => {
		const parts = splitAnswer(
			'Najpierw tekst.\n\n```inkroom\n{"type":"plot"}\n```\n\nI dalej.',
		);
		expect(parts).toEqual([
			{ t: "text", md: "Najpierw tekst." },
			{ t: "scene", src: '{"type":"plot"}', done: true },
			{ t: "text", md: "I dalej." },
		]);
	});

	test("a block still being written is not done, and shows no JSON as text", () => {
		const parts = splitAnswer('Patrz:\n```inkroom\n{"type":"pl');
		expect(parts).toEqual([
			{ t: "text", md: "Patrz:" },
			{ t: "scene", src: '{"type":"pl', done: false },
		]);
	});

	test("other code blocks stay text", () => {
		const md = "```js\nx\n```";
		expect(splitAnswer(md)).toEqual([{ t: "text", md }]);
	});
});

describe("parseScene: what the model wrote, made safe", () => {
	test("broken JSON or an unknown type is refused", () => {
		expect(parseScene("{nope").scene).toBeNull();
		expect(parseScene('{"type":"svg"}').scene).toBeNull();
		expect(parseScene("[1,2]").scene).toBeNull();
	});

	test("a plot keeps its ranges, functions, points and lines", () => {
		const { scene, dropped } = parseScene(
			JSON.stringify({
				type: "plot",
				x: [-1, 5],
				y: [-2, 4],
				card: "white.grid",
				fns: [{ f: "x^2 - 4x + 3", label: "f", color: "blue" }],
				points: [{ at: [1, 0], label: "x_1" }],
				lines: [{ x: 2 }],
			}),
		);
		expect(dropped).toBe(0);
		expect(scene).toMatchObject({
			type: "plot",
			x: [-1, 5],
			y: [-2, 4],
			card: "white.grid",
			fns: [{ f: "x^2 - 4x + 3", label: "f", color: "blue" }],
			points: [{ at: [1, 0], label: "x_1" }],
			lines: [{ x: 2 }],
		});
	});

	test("bad parts are dropped and counted, the rest is kept", () => {
		const { scene, dropped } = parseScene(
			JSON.stringify({
				type: "plot",
				x: [-1, 5],
				y: [-2, 4],
				fns: [{ f: "x^2" }, { f: "alert(1)" }, { f: "x", color: "#f00" }],
				points: [{ at: [1] }, { at: [0, 0] }],
			}),
		);
		expect(scene?.type === "plot" && scene.fns).toHaveLength(1);
		expect(scene?.type === "plot" && scene.points).toHaveLength(1);
		expect(dropped).toBe(3);
	});

	test("a plot needs sane ranges; a card must be from the palette", () => {
		expect(parseScene('{"type":"plot","x":[5,1],"y":[0,1]}').scene).toBeNull();
		expect(
			parseScene('{"type":"plot","x":[0,1e9],"y":[0,1]}').scene,
		).toBeNull();
		const { scene } = parseScene(
			'{"type":"plot","x":[0,1],"y":[0,1],"card":"red; x"}',
		);
		expect(scene?.type === "plot" && scene.card).toBeUndefined();
	});

	test("a figure keeps known items and drops the others", () => {
		const { scene, dropped } = parseScene(
			JSON.stringify({
				type: "figure",
				w: 100,
				h: 60,
				items: [
					{
						poly: [
							[10, 50],
							[90, 50],
							[30, 10],
						],
						labels: ["A", "B", "C"],
					},
					{
						seg: [
							[30, 10],
							[30, 50],
						],
						dash: true,
					},
					{
						arrow: [
							[0, 0],
							[10, 10],
						],
						both: true,
					},
					{ circle: [50, 30], r: 10 },
					{
						angle: { at: [30, 50], from: [90, 50], to: [30, 10] },
						right: true,
					},
					{
						dim: [
							[10, 50],
							[90, 50],
						],
						label: "8",
					},
					{ label: "h", at: [33, 30] },
					{ script: "x" },
					{ poly: [[0, 0]] },
				],
			}),
		);
		expect(scene?.type === "figure" && scene.items).toHaveLength(7);
		expect(dropped).toBe(2);
	});

	test("marks are on the task or on a block, with points in 0..1000", () => {
		const { scene, dropped } = parseScene(
			JSON.stringify({
				type: "marks",
				on: "task",
				items: [
					{ circle: [400, 200, 520, 260], note: "zgubiony minus" },
					{ check: [880, 120] },
					{ underline: [100, 300, 480, 330] },
					{ highlight: [100, 360, 480, 395] },
					{ circle: [0, 0, 2000, 10] },
				],
			}),
		);
		expect(scene?.type === "marks" && scene.items).toHaveLength(4);
		expect(dropped).toBe(1);
	});

	test("there are limits on how much one drawing holds", () => {
		const items = Array.from({ length: 500 }, () => ({
			label: "a",
			at: [1, 1],
		}));
		const { scene, dropped } = parseScene(
			JSON.stringify({ type: "figure", w: 10, h: 10, items }),
		);
		expect(scene?.type === "figure" && scene.items.length).toBeLessThanOrEqual(
			200,
		);
		expect(dropped).toBeGreaterThan(0);
	});
});
