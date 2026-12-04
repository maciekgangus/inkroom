import { describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board";
import { parseClipboard, rehomeImages, serializeSelection } from "./clipboard";

const pt = (x: number, y: number) => [x, y, 0.5] as [number, number, number];
const base = { authorId: "someone", color: "#d32f2f", size: 6, z: 123456 };
const rect: Stroke = {
	...base,
	id: "r",
	kind: "rect",
	fill: "#1976d2",
	dash: "dashed",
	opacity: 0.5,
	rot: 0.3,
	points: [pt(10, 20), pt(110, 70)],
};
const pen: Stroke = {
	...base,
	id: "p",
	points: [pt(0, 0), pt(5, 8), pt(9, 3)],
};
const text: Stroke = {
	...base,
	id: "t",
	kind: "text",
	text: "Zażółć gęślą",
	fontSize: 32,
	points: [pt(40, 40)],
};
const image: Stroke = {
	...base,
	id: "i",
	kind: "image",
	src: "img-1",
	points: [pt(0, 0), pt(200, 100)],
};

describe("portable clipboard format (R-035)", () => {
	test("is plain JSON with a marker, a version and the source board", () => {
		const text = serializeSelection([rect], "board-A");
		const json = JSON.parse(text);
		expect(json.inkroom).toBe(1);
		expect(json.board).toBe("board-A");
		expect(json.elements).toHaveLength(1);
	});

	test("leaves out what belongs to this board and author: id, author and drawing order", () => {
		const [el] = JSON.parse(serializeSelection([rect], "b")).elements;
		expect(el.id).toBeUndefined();
		expect(el.authorId).toBeUndefined();
		expect(el.z).toBeUndefined();
	});

	test("round-trips geometry, style, text and the picture reference", () => {
		const clip = parseClipboard(
			serializeSelection([rect, pen, text, image], "b"),
		);
		expect(clip?.board).toBe("b");
		const [r, p, t, i] = clip?.elements ?? [];
		expect(r).toMatchObject({
			kind: "rect",
			fill: "#1976d2",
			dash: "dashed",
			opacity: 0.5,
			rot: 0.3,
			color: "#d32f2f",
			size: 6,
		});
		expect(r.points).toEqual(rect.points);
		expect(p.points).toEqual(pen.points);
		expect(p.kind).toBeUndefined();
		expect(t).toMatchObject({
			kind: "text",
			text: "Zażółć gęślą",
			fontSize: 32,
		});
		expect(i).toMatchObject({ kind: "image", src: "img-1" });
	});

	test("keeps the order of the elements (front to back)", () => {
		const clip = parseClipboard(serializeSelection([pen, rect, text], "b"));
		expect(clip?.elements.map((e) => e.kind)).toEqual([
			undefined,
			"rect",
			"text",
		]);
	});

	test("every polygon kind is accepted", () => {
		const els = (
			["trapezoid", "rhombus", "parallelogram", "ellipse"] as const
		).map((kind) => ({ ...rect, kind }));
		expect(parseClipboard(serializeSelection(els, "b"))?.elements).toHaveLength(
			4,
		);
	});

	test("text that is not ours is not a clipboard", () => {
		for (const text of [
			"just some words",
			"",
			"{}",
			'{"inkroom": 1}',
			'{"elements": []}',
			"[1,2,3]",
			"null",
			'{"inkroom":1,"board":"b","elements":[]}',
		]) {
			expect(parseClipboard(text)).toBeNull();
		}
	});

	test("a version we do not know is refused instead of guessed", () => {
		const text = JSON.stringify({
			inkroom: 2,
			board: "b",
			elements: [{ color: "#000", size: 1, points: [pt(0, 0), pt(1, 1)] }],
		});
		expect(parseClipboard(text)).toBeNull();
	});

	test("elements that are malformed are dropped, the good ones stay", () => {
		const good = { color: "#000", size: 2, points: [pt(0, 0), pt(1, 1)] };
		const text = JSON.stringify({
			inkroom: 1,
			board: "b",
			elements: [
				good,
				{ ...good, points: "nope" },
				{ ...good, points: [[1, "x", 0.5]] },
				{ ...good, size: "big" },
				{ ...good, kind: "spaceship" },
				{ ...good, opacity: 7 },
				42,
				null,
			],
		});
		expect(parseClipboard(text)?.elements).toEqual([good]);
	});

	test("nothing else from the text gets onto the board", () => {
		const text = JSON.stringify({
			inkroom: 1,
			board: "b",
			elements: [
				{
					color: "#000",
					size: 2,
					points: [pt(0, 0), pt(1, 1)],
					id: "forged",
					authorId: "forged",
					z: 1,
					__proto__: { polluted: true },
					extra: "x",
				},
			],
		});
		const [el] = parseClipboard(text)?.elements ?? [];
		expect(Object.keys(el).sort()).toEqual(["color", "points", "size"]);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	test("an absurd number of elements is refused", () => {
		const good = { color: "#000", size: 2, points: [pt(0, 0), pt(1, 1)] };
		const text = JSON.stringify({
			inkroom: 1,
			board: "b",
			elements: Array.from({ length: 5001 }, () => good),
		});
		expect(parseClipboard(text)).toBeNull();
	});
});

describe("rehomeImages", () => {
	const clip = (board: string) => ({
		board,
		elements: [
			{
				color: "#000",
				size: 1,
				kind: "image" as const,
				src: "old-1",
				points: [pt(0, 0), pt(1, 1)],
			},
			{
				color: "#000",
				size: 1,
				kind: "rect" as const,
				points: [pt(0, 0), pt(1, 1)],
			},
			{
				color: "#000",
				size: 1,
				kind: "image" as const,
				src: "old-2",
				points: [pt(0, 0), pt(1, 1)],
			},
		],
	});

	test("the same board keeps its pictures untouched", async () => {
		const transfer = vi.fn();
		const out = await rehomeImages(clip("b"), "b", transfer);
		expect(transfer).not.toHaveBeenCalled();
		expect(out.map((e) => e.src)).toEqual(["old-1", undefined, "old-2"]);
	});

	test("another board gets copies of the pictures, nothing else is touched", async () => {
		const transfer = vi.fn(async (_from: string, src: string) => `new-${src}`);
		const out = await rehomeImages(clip("a"), "b", transfer);
		expect(transfer).toHaveBeenCalledTimes(2);
		expect(transfer).toHaveBeenCalledWith("a", "old-1");
		expect(out.map((e) => e.src)).toEqual([
			"new-old-1",
			undefined,
			"new-old-2",
		]);
		expect(out[1].kind).toBe("rect");
	});

	test("a picture that cannot be copied fails the paste with a clear message", async () => {
		const transfer = async () => {
			throw new Error("403");
		};
		await expect(rehomeImages(clip("a"), "b", transfer)).rejects.toThrow(
			"Nie można skopiować obrazu z innej tablicy",
		);
	});

	test("the natural pen style travels with the stroke", () => {
		const stroke: Stroke = { ...pen, dash: "natural" };
		const clip = parseClipboard(serializeSelection([stroke], "b"));
		expect(clip?.elements[0].dash).toBe("natural");
	});

	test("the width of a text area travels, only a real size", () => {
		const area: Stroke = { ...text, width: 240 };
		expect(
			parseClipboard(serializeSelection([area], "b"))?.elements[0].width,
		).toBe(240);
		const bad = (width: unknown) =>
			parseClipboard(
				JSON.stringify({
					inkroom: 1,
					board: "b",
					elements: [
						{
							color: "#000",
							size: 2,
							kind: "text",
							text: "x",
							width,
							points: [[0, 0, 0.5]],
						},
					],
				}),
			);
		expect(bad("wide")).toBeNull();
		expect(bad(-5)).toBeNull();
		expect(bad(0)).toBeNull();
	});

	test("the parameter of an adjustable shape travels, only a number", () => {
		const trapezoid: Stroke = { ...rect, kind: "trapezoid", adj: 0.4 };
		expect(
			parseClipboard(serializeSelection([trapezoid], "b"))?.elements[0].adj,
		).toBe(0.4);
		const bad = parseClipboard(
			JSON.stringify({
				inkroom: 1,
				board: "b",
				elements: [
					{
						color: "#000",
						size: 2,
						kind: "trapezoid",
						adj: "wide",
						points: [
							[0, 0, 0.5],
							[9, 9, 0.5],
						],
					},
				],
			}),
		);
		expect(bad).toBeNull();
	});
});

describe("numbered coordinate system in the clipboard", () => {
	const axes = {
		id: "x",
		authorId: "a",
		color: "#111",
		size: 2,
		z: 1,
		kind: "axes",
		numbered: true,
		points: [
			[0, 0, 0.5],
			[200, 160, 0.5],
		],
	} as Stroke;

	test("the option survives a copy and a paste", () => {
		const clip = parseClipboard(serializeSelection([axes], "b"));
		expect(clip?.elements[0].numbered).toBe(true);
	});

	test("anything but a boolean is refused", () => {
		const text = serializeSelection(
			[{ ...axes, numbered: "yes" as never }],
			"b",
		);
		expect(parseClipboard(text)).toBeNull();
	});
});

describe("a coordinate plane in the clipboard (R-084)", () => {
	const plane = {
		id: "p",
		authorId: "a",
		color: "#111",
		size: 2,
		z: 1,
		kind: "plane",
		numbered: true,
		cell: 80,
		grid: false,
		showAxes: false,
		points: [
			[0, 0, 0.5],
			[480, 480, 0.5],
		],
	} as Stroke;

	test("its kind and settings survive a copy and a paste", () => {
		const clip = parseClipboard(serializeSelection([plane], "b"));
		expect(clip?.elements[0]).toMatchObject({
			kind: "plane",
			cell: 80,
			grid: false,
			showAxes: false,
			numbered: true,
		});
	});

	test("the view of its graph survives a copy and a paste, and a bad one is refused (R-126)", () => {
		const moved = { ...plane, view: [2, -3] } as Stroke;
		expect(
			parseClipboard(serializeSelection([moved], "b"))?.elements[0],
		).toMatchObject({ view: [2, -3] });
		for (const bad of [[1], [1, "2"], [1, 1e9], "x"])
			expect(
				parseClipboard(
					serializeSelection([{ ...plane, view: bad as never }], "b"),
				),
			).toBeNull();
	});

	test("a cell that is not a number, or a switch that is not a boolean, is refused", () => {
		expect(
			parseClipboard(
				serializeSelection([{ ...plane, cell: "big" as never }], "b"),
			),
		).toBeNull();
		expect(
			parseClipboard(serializeSelection([{ ...plane, grid: 1 as never }], "b")),
		).toBeNull();
	});
});

describe("functions of a coordinate plane in the clipboard (R-092)", () => {
	const fns = [
		{ id: "f1", k: "quad", c: [1, 0, -4], color: "#1976d2", w: 2, canon: true },
	];
	const plane = {
		id: "p",
		authorId: "a",
		color: "#111",
		size: 2,
		z: 1,
		kind: "plane",
		fns,
		points: [
			[0, 0, 0.5],
			[480, 480, 0.5],
		],
	} as unknown as Stroke;

	test("the functions survive a copy and a paste", () => {
		const clip = parseClipboard(serializeSelection([plane], "b"));
		expect(clip?.elements[0]).toMatchObject({ fns });
	});

	test("a malformed list or an unknown formula is refused", () => {
		const bad = (v: unknown) =>
			parseClipboard(serializeSelection([{ ...plane, fns: v } as never], "b"));
		expect(bad("x")).toBeNull();
		expect(bad([{ ...fns[0], k: "evil" }])).toBeNull();
		expect(bad([{ ...fns[0], c: [1, 2] }])).toBeNull();
	});
});

describe("parseClipboard size limits on text", () => {
	const wrap = (elements: unknown[]) =>
		JSON.stringify({ inkroom: 1, board: "b", elements });
	const textEl = (s: string) => ({
		kind: "text",
		color: "#000",
		size: 4,
		text: s,
		points: [[0, 0, 0.5]],
	});
	test("refuses one huge text", () => {
		expect(parseClipboard(wrap([textEl("a".repeat(2_000_000))]))).toBeNull();
	});
	test("refuses many texts that are too big together", () => {
		const many = Array.from({ length: 100 }, () => textEl("a".repeat(15_000)));
		expect(parseClipboard(wrap(many))).toBeNull();
	});
	test("still takes ordinary text", () => {
		expect(
			parseClipboard(wrap([textEl("hello\nworld")]))?.elements,
		).toHaveLength(1);
	});
});

describe("a 3D sheet in the clipboard (R-132)", () => {
	const sheet = {
		id: "s",
		authorId: "a",
		color: "#111111",
		size: 2,
		z: 1,
		kind: "space",
		numbered: true,
		grid: false,
		labels: false,
		hidden: false,
		faces: false,
		cam: { yaw: 90, pitch: 10, zoom: 2, pan: [1, -1], persp: true },
		solids: [{ id: "s1", k: "cone", d: [2, 5], color: "#1f9d6b" }],
		points: [
			[0, 0, 0.5],
			[480, 480, 0.5],
		],
	} as Stroke;

	test("its solid, its view and its switches survive a copy and a paste", () => {
		const clip = parseClipboard(serializeSelection([sheet], "b"));
		expect(clip?.elements[0]).toMatchObject({
			kind: "space",
			grid: false,
			labels: false,
			hidden: false,
			faces: false,
			cam: sheet.cam,
			solids: sheet.solids,
		});
	});

	test("an unknown solid or a broken view is refused", () => {
		const bad = (patch: object) =>
			parseClipboard(
				serializeSelection([{ ...sheet, ...patch } as Stroke], "b"),
			);
		expect(bad({ solids: [{ k: "teapot" }] })).toBeNull();
		expect(bad({ cam: "front" })).toBeNull();
		expect(bad({ labels: "no" })).toBeNull();
	});
});

describe("tasks in the clipboard (R-150)", () => {
	const el: Stroke = {
		id: "s",
		authorId: "a",
		z: 1,
		color: "#111",
		size: 2,
		points: [[0, 0, 0.5]],
		task: "t1",
		prompt: true,
	};
	const read = (extra: Record<string, unknown>) =>
		parseClipboard(serializeSelection([{ ...el, ...extra } as Stroke], "b"))
			?.elements[0];

	test("the task and the prompt mark travel with an element", () => {
		expect(read({})).toMatchObject({ task: "t1", prompt: true });
	});

	test("a task id that is no short string drops the element", () => {
		for (const task of [5, "", "x".repeat(65), { a: 1 }])
			expect(read({ task })).toBeUndefined();
	});

	test("a prompt mark that is no boolean drops the element", () => {
		expect(read({ prompt: "yes" })).toBeUndefined();
	});

	test("a prompt mark without a task is left out", () => {
		expect(read({ task: undefined })).not.toHaveProperty("prompt");
	});

	test("the background of the task travels too, but not without it (R-152)", () => {
		expect(read({ card: "yellow.grid" })).toMatchObject({
			card: "yellow.grid",
		});
		expect(read({ card: "yellow.grid", task: undefined })).not.toHaveProperty(
			"card",
		);
		expect(read({ card: "red.stars" })).toBeUndefined();
	});
});

describe("arrow heads in the clipboard (R-156)", () => {
	const line: Stroke = {
		...base,
		id: "l",
		kind: "line",
		arrow: "both",
		points: [pt(0, 0), pt(10, 10)],
	};
	test("a line keeps its heads", () => {
		const clip = parseClipboard(serializeSelection([line], "b"));
		expect(clip?.elements[0].arrow).toBe("both");
	});
	test("heads on anything else or of an unknown kind are refused", () => {
		const bad = (el: object) =>
			parseClipboard(
				JSON.stringify({ inkroom: 1, board: "b", elements: [el] }),
			);
		const { id: _i, authorId: _a, z: _z, ...plain } = line;
		expect(bad({ ...plain, arrow: "sideways" })).toBeNull();
		expect(bad({ ...plain, kind: "rect", arrow: "end" })).toBeNull();
	});
});
