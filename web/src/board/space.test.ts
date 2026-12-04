import { describe, expect, test } from "vitest";
import {
	camOf,
	DEFAULT_CAM,
	defaultSolid,
	geometryOf,
	glide,
	makeView,
	occluded,
	orbit,
	regularShape,
	type SceneOptions,
	type SpaceCam,
	type SpaceSolid,
	sanitizeSolid,
	sanitizeSolids,
	sceneOf,
	solidLabel,
	solidOf,
	VIEWS,
	wrap180,
} from "./space";

/** A 480 x 480 sheet with its corner at (0, 0). */
const box = { x0: 0, y0: 0, w: 480, h: 480 };
const all: SceneOptions = {
	grid: true,
	axes: true,
	numbered: true,
	labels: true,
	hidden: true,
	faces: true,
};
const cam = (c: Partial<SpaceCam>): SpaceCam => ({ ...DEFAULT_CAM, ...c });
const cube: SpaceSolid = defaultSolid("cube");

describe("the camera and the solid as stored", () => {
	test("a missing or broken camera is the usual three-quarter view", () => {
		expect(camOf(undefined)).toEqual(DEFAULT_CAM);
		expect(camOf({ yaw: "x", pitch: null })).toEqual(DEFAULT_CAM);
	});

	test("the angles, the zoom and the pan are held in range", () => {
		const c = camOf({ yaw: 400, pitch: 120, zoom: 99, pan: [1e6, -3] });
		expect(c.yaw).toBeCloseTo(40, 10);
		expect(c.pitch).toBe(90);
		expect(c.zoom).toBe(4);
		expect(c.pan[0]).toBeLessThanOrEqual(20);
		expect(c.pan[1]).toBe(-3);
		expect(camOf({ persp: true }).persp).toBe(true);
		expect(camOf({ persp: "yes" }).persp).toBeUndefined();
	});

	test("an unknown solid is refused, sizes are clamped, a bad colour is replaced", () => {
		expect(sanitizeSolid({ k: "teapot", d: [1] })).toBeNull();
		expect(sanitizeSolid(null)).toBeNull();
		const s = sanitizeSolid({
			id: "a",
			k: "cuboid",
			d: [100, -1],
			color: "red",
		});
		expect(s?.d).toEqual([8, 0.5, 4]); // the missing height takes its usual value
		expect(s?.color).toMatch(/^#[0-9a-f]{6}$/);
		expect(sanitizeSolids([{ k: "teapot" }, { k: "cone", d: [2, 5] }])).toEqual(
			[{ id: "s1", k: "cone", d: [2, 5], color: defaultSolid().color }],
		);
		expect(sanitizeSolids([])).toBeNull();
		expect(sanitizeSolids("cube")).toBeNull();
	});

	test("an element without a valid solid shows the usual cube", () => {
		expect(solidOf({})).toEqual(defaultSolid("cube"));
		expect(solidOf({ solids: [{ k: "sphere", d: [3] }] }).k).toBe("sphere");
	});
});

describe("what is seen of a cube", () => {
	test("from the front: the front square is seen, the other edges are hidden", () => {
		const s = sceneOf(cube, cam(VIEWS.front), box, all);
		expect(s.edges.filter((e) => !e.hid)).toHaveLength(4);
		expect(s.edges.filter((e) => e.hid)).toHaveLength(8);
		// The front and the back vertices fall on one point: one label each, the hidden in brackets.
		expect(s.labels.map((l) => l.text).sort()).toEqual([
			"A (D)",
			"B (C)",
			"E (H)",
			"F (G)",
		]);
		expect(s.labels.every((l) => l.seen)).toBe(true);
	});

	test("from three quarters: three faces are seen and the three edges of D are hidden", () => {
		const s = sceneOf(cube, cam(VIEWS.iso), box, all);
		expect(s.faces).toHaveLength(3);
		expect(s.edges.filter((e) => e.hid)).toHaveLength(3);
		const d = s.labels.find((l) => l.text === "D");
		expect(d?.seen).toBe(false);
		expect(s.labels.filter((l) => l.seen)).toHaveLength(7);
	});

	test("A stands at the front on the left, as in a textbook", () => {
		const s = sceneOf(cube, cam(VIEWS.iso), box, all);
		const at = (t: string) => s.labels.find((l) => l.text === t);
		const a = at("A");
		const b = at("B");
		expect(a && b && a.x < b.x).toBe(true);
	});

	test("in perspective the back face is smaller than the front one", () => {
		const g = geometryOf(cube);
		if (g.type !== "poly") throw new Error("a cube is a polyhedron");
		const flat = makeView(cam(VIEWS.front), box, g);
		const deep = makeView(cam({ ...VIEWS.front, persp: true }), box, g);
		const width = (v: typeof flat, i: number, j: number) =>
			Math.abs(v.proj(g.V[i])[0] - v.proj(g.V[j])[0]);
		// A-B is the front bottom edge, D-C the back one.
		expect(width(flat, 0, 1)).toBeCloseTo(width(flat, 3, 2), 6);
		expect(width(deep, 3, 2)).toBeLessThan(width(deep, 0, 1));
	});

	test("the axis z is hidden inside the cube and seen above it", () => {
		const g = geometryOf(cube);
		const v = makeView(cam(VIEWS.iso), box, g);
		expect(occluded(g, [0, 0, 2], v)).toBe(true);
		expect(occluded(g, [0, 0, 6], v)).toBe(false);
		const z = sceneOf(cube, cam(VIEWS.iso), box, all).lines.filter(
			(l) => l.kind === "axis",
		);
		expect(z.some((l) => l.hid)).toBe(true);
		expect(z.some((l) => !l.hid)).toBe(true);
	});

	test("an axis seen end-on is a circle with a dot towards the viewer", () => {
		const s = sceneOf(cube, cam(VIEWS.front), box, all);
		const x = s.axes.find((a) => a.name === "x");
		expect(x?.endOn?.toward).toBe(true);
		const y = s.axes.find((a) => a.name === "y");
		expect(y?.endOn).toBeUndefined();
		expect(y?.ticks.map((t) => t.text)).toEqual(["1", "2", "3", "4", "5"]);
	});

	test("switched off, the grid, the axes, the faces and the labels are left out", () => {
		const s = sceneOf(cube, cam(VIEWS.iso), box, {
			grid: false,
			axes: false,
			numbered: false,
			labels: false,
			hidden: true,
			faces: false,
		});
		expect(s.lines).toHaveLength(0);
		expect(s.axes).toHaveLength(0);
		expect(s.faces).toHaveLength(0);
		expect(s.labels).toHaveLength(0);
		expect(s.edges).toHaveLength(12);
	});
});

describe("round solids", () => {
	test("a cylinder from the top shows its top circle whole and no outline lines", () => {
		const s = sceneOf(defaultSolid("cylinder"), cam(VIEWS.top), box, all);
		const seen = s.edges.filter((e) => !e.hid);
		expect(seen).toHaveLength(1); // the top circle, in one run
		expect(seen[0].pts.length).toBeGreaterThan(100);
	});

	test("a cone from the side has two outline lines and half its base hidden", () => {
		const s = sceneOf(
			defaultSolid("cone"),
			cam({ yaw: 0, pitch: 10 }),
			box,
			all,
		);
		const lines = s.edges.filter((e) => !e.hid && e.pts.length === 4);
		expect(lines).toHaveLength(2);
		expect(s.edges.some((e) => e.hid)).toBe(true);
		expect(s.labels.map((l) => l.text)).toEqual(["O", "S"]);
	});

	test("a sphere is its outline with the equator half hidden", () => {
		const s = sceneOf(defaultSolid("sphere"), cam(VIEWS.iso), box, all);
		expect(s.ball).toBeDefined();
		expect(s.edges.some((e) => e.hid)).toBe(true);
		expect(s.edges.some((e) => !e.hid)).toBe(true);
	});

	test("every solid of the list builds and gives a scene", () => {
		for (const k of [
			"cube",
			"cuboid",
			"prism3",
			"prism6",
			"pyr4",
			"pyr6",
			"tetra",
			"frustum4",
			"octa",
			"cylinder",
			"cone",
			"conefr",
			"sphere",
		] as const) {
			const s = sceneOf(defaultSolid(k), cam(VIEWS.iso), box, all);
			expect(s.edges.length, k).toBeGreaterThan(0);
			for (const e of s.edges)
				expect(e.pts.every(Number.isFinite), k).toBe(true);
		}
	});
});

describe("turning and gliding", () => {
	test("a drag turns the yaw and the pitch, the pitch stops at the poles", () => {
		const c = orbit(cam({ yaw: 0, pitch: 80 }), 10, 100);
		expect(c.yaw).toBeLessThan(0);
		expect(c.pitch).toBe(90);
		expect(wrap180(190)).toBe(-170);
	});

	test("gliding to another person's view takes the short way round", () => {
		const from = cam({ yaw: 170 });
		const to = cam({ yaw: -170 });
		const half = glide(from, to, 45);
		// From 170 towards 190 (= -170), not back through 0.
		expect(Math.abs(wrap180(half.yaw - 180))).toBeLessThan(10);
		let c = from;
		for (let i = 0; i < 60; i++) c = glide(c, to, 16);
		expect(wrap180(c.yaw - to.yaw)).toBeCloseTo(0, 3);
	});
});

describe("a solid's own shape (R-134)", () => {
	const pyr = defaultSolid("pyr4"); // a = 4, H = 5
	test("a rectangle base and an apex over a corner: the vertices follow, H stays upright", () => {
		const s: SpaceSolid = {
			...pyr,
			shape: {
				base: [
					[2, -3],
					[2, 3],
					[-2, 3],
					[-2, -3],
				],
				apex: [2, -3],
				h: 5,
			},
		};
		const g = geometryOf(s);
		if (g.type !== "poly") throw new Error("not a polyhedron");
		expect(g.V.slice(0, 4).map((p) => p[2])).toEqual([0, 0, 0, 0]);
		expect(g.V[1]).toEqual([2, 3, 0]);
		expect(g.V[4]).toEqual([2, -3, 5]);
		expect(g.labels).toEqual(["A", "B", "C", "D", "S"]);
	});

	test("a prism's top is its base raised by h, so its sides stay flat", () => {
		const s: SpaceSolid = {
			...defaultSolid("prism3"),
			shape: {
				base: [
					[0, 0],
					[3, 0],
					[0, 4],
				],
				h: 2,
			},
		};
		const g = geometryOf(s);
		if (g.type !== "poly") throw new Error("not a polyhedron");
		expect(g.V.slice(3)).toEqual([
			[0, 0, 2],
			[3, 0, 2],
			[0, 4, 2],
		]);
		// Every vertex of a face lies in the plane of that face.
		g.F.forEach((f, fi) => {
			for (const vi of f)
				expect(
					g.planes[fi].n[0] * g.V[vi][0] +
						g.planes[fi].n[1] * g.V[vi][1] +
						g.planes[fi].n[2] * g.V[vi][2],
				).toBeCloseTo(g.planes[fi].d, 9);
		});
	});

	test("an oblique cone: its apex over the base's rim, the outline still two lines", () => {
		const s: SpaceSolid = {
			...defaultSolid("cone"),
			shape: { apex: [2, 0], h: 5 },
		};
		const g = geometryOf(s);
		if (g.type !== "round") throw new Error("not round");
		expect(g.top).toEqual([2, 0, 5]);
		expect(g.named).toContainEqual(["S", [2, 0, 5]]);
		const sc = sceneOf(s, cam({ yaw: 90, pitch: 10 }), box, all);
		const lines = sc.edges.filter((e) => e.pts.length === 4);
		expect(lines).toHaveLength(2);
	});

	test("kept on the way in only when it fits the kind and its base is convex", () => {
		const base: [number, number][] = [
			[2, -2],
			[2, 2],
			[-2, 2],
			[-2, -2],
		];
		expect(
			sanitizeSolid({ ...pyr, shape: { base, apex: [9, 0], h: 12 } })?.shape,
		).toEqual({
			base,
			apex: [8, 0],
			h: 8,
		});
		// A base going round the wrong way, folded in, or with the wrong number of corners.
		const bad: [number, number][][] = [
			[...base].reverse(),
			[
				[2, -2],
				[0, 0],
				[-2, 2],
				[-2, -2],
			],
			base.slice(0, 3),
		];
		for (const b of bad)
			expect(
				sanitizeSolid({ ...pyr, shape: { base: b, h: 4 } })?.shape,
			).toBeUndefined();
		// A sphere has no shape of its own; a cylinder no apex.
		expect(
			sanitizeSolid({ ...defaultSolid("sphere"), shape: { h: 3 } })?.shape,
		).toBeUndefined();
		expect(
			sanitizeSolid({
				...defaultSolid("cylinder"),
				shape: { apex: [1, 0], h: 3 },
			})?.shape,
		).toBeUndefined();
	});

	test("a changed solid is named as a general one", () => {
		const base: [number, number][] = [
			[2, -3],
			[2, 3],
			[-2, 3],
			[-2, -3],
		];
		expect(solidLabel(defaultSolid("cube"))).toBe("Sześcian");
		expect(solidLabel({ ...defaultSolid("cube"), shape: { base, h: 4 } })).toBe(
			"Graniastosłup czworokątny",
		);
		expect(
			solidLabel({ ...defaultSolid("tetra"), shape: { apex: [1, 0], h: 3 } }),
		).toBe("Ostrosłup trójkątny pochyły");
		expect(
			solidLabel({ ...defaultSolid("cone"), shape: { apex: [1, 0], h: 3 } }),
		).toBe("Stożek pochyły");
	});

	test("the regular base and height of a solid, from which a shape starts", () => {
		expect(regularShape(defaultSolid("cuboid"))).toEqual({
			base: [
				[1.5, -2],
				[1.5, 2],
				[-1.5, 2],
				[-1.5, -2],
			],
			h: 4,
		});
		expect(regularShape(defaultSolid("pyr4"))?.apex).toEqual([0, 0]);
		expect(regularShape(defaultSolid("cone"))).toEqual({ apex: [0, 0], h: 5 });
		expect(regularShape(defaultSolid("sphere"))).toBeNull();
	});
});
