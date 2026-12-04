import { afterEach, describe, expect, test } from "vitest";
import type { Stroke } from "./board";
import { setMathEngine } from "./math";
import { LINE_HEIGHT, layoutOf } from "./text";

const FS = 20;
const LH = FS * LINE_HEIGHT;

const text = (content: string, extra: Partial<Stroke> = {}): Stroke => ({
	id: "t",
	authorId: "a",
	color: "#111",
	size: 4,
	z: 0,
	kind: "text",
	text: content,
	fontSize: FS,
	points: [[100, 50, 0.5]],
	...extra,
});

const shape = (w: number, h: number, d: number) => ({ w, h, d, cmds: [] });

describe("formulas in the layout (R-103)", () => {
	afterEach(() => setMathEngine(null));

	test("a formula is one run as wide as it is set", () => {
		setMathEngine(() => shape(2000, 700, 0));
		const run = layoutOf(text("a $x$ b")).lines[0].runs.find((r) => r.math);
		expect(run?.w).toBeCloseTo((2000 * FS) / 1000);
		expect(layoutOf(text("a $x$ b")).lines[0].h).toBeCloseTo(LH);
	});

	test("a tall formula makes room above and below its line", () => {
		setMathEngine(() => shape(2000, 1500, 700));
		const line = layoutOf(text("a $big$ b")).lines[0];
		expect(line.h).toBeGreaterThan(LH);
		expect(line.above).toBeGreaterThan(0);
	});

	test("a formula of its own line is centred in an area", () => {
		setMathEngine(() => shape(2000, 700, 200));
		const line = layoutOf(text("$$x$$", { width: 400 })).lines[0];
		const run = line.runs[0];
		expect(run.math?.display).toBe(true);
		expect(run.x + run.w / 2).toBeCloseTo(200);
	});

	test("a broken formula keeps its source, marked as wrong", () => {
		setMathEngine(() => ({ ...shape(0, 0, 0), error: "Missing close brace" }));
		const run = layoutOf(text("a $\\frac{1}{$ b")).lines[0].runs.find(
			(r) => r.math,
		);
		expect(run?.text).toBe("$\\frac{1}{$");
		expect(run?.math?.error).toBe(true);
	});

	test("before the engine is there a formula takes the room of its source", () => {
		const run = layoutOf(text("a $x^2$ b")).lines[0].runs.find((r) => r.math);
		expect(run?.text).toBe("$x^2$");
		expect(run?.w).toBeGreaterThan(0);
	});
});
