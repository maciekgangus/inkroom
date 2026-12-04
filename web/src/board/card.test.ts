/** The card a task lies on (R-152, ADR 0052): its value on an element, and how it is painted. */
import { describe, expect, test } from "vitest";
import { type Card, cardValue, paintCards, parseCard } from "./card";

/** A context that writes down what was called on it, with the fill or stroke colour then set. */
const recorder = () => {
	const calls: { name: string; args: unknown[]; fill: unknown }[] = [];
	const state: Record<string | symbol, unknown> = {};
	const ctx = new Proxy(state, {
		get: (t, name) =>
			name in t
				? t[name]
				: (...args: unknown[]) =>
						calls.push({ name: String(name), args, fill: t.fillStyle }),
		set: (t, name, value) => {
			t[name] = value;
			return true;
		},
	}) as unknown as CanvasRenderingContext2D;
	return { ctx, calls };
};

const card = (extra: Partial<Card> = {}): Card => ({
	color: "yellow",
	pattern: "plain",
	box: { minX: 100, minY: 100, maxX: 300, maxY: 200 },
	anchor: [100, 100],
	...extra,
});
const all = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 };
const count = (calls: { name: string }[], name: string) =>
	calls.filter((c) => c.name === name).length;

describe("the value on an element", () => {
	test("is read back as written", () => {
		expect(parseCard(cardValue({ color: "blue", pattern: "lines" }))).toEqual({
			color: "blue",
			pattern: "lines",
		});
	});

	test("anything else is no card", () => {
		for (const v of [
			undefined,
			5,
			"",
			"blue",
			"red.grid",
			"blue.stars",
			"a.b.c",
		])
			expect(parseCard(v)).toBeNull();
	});
});

describe("painting cards", () => {
	test("a card is filled in the colour of the theme, with room round its elements", () => {
		for (const [theme, colour] of [
			["light", "#fff6cc"],
			["dark", "#2e2915"],
		] as const) {
			const { ctx, calls } = recorder();
			paintCards(ctx, [card()], all, 1, theme);
			expect(calls.some((c) => c.name === "fill" && c.fill === colour)).toBe(
				true,
			);
			// 24 board units of room: the filled outline starts on the top edge, past the corner.
			const filled = calls.findIndex(
				(c) => c.fill === colour && c.name === "fill",
			);
			const start = calls.slice(0, filled).findLast((c) => c.name === "moveTo");
			expect(start?.args).toEqual([92, 76]);
		}
	});

	test("a card out of view is not painted", () => {
		const { ctx, calls } = recorder();
		paintCards(
			ctx,
			[card()],
			{ minX: 900, minY: 900, maxX: 999, maxY: 999 },
			1,
			"light",
		);
		expect(count(calls, "fill")).toBe(0);
	});

	test("a pattern draws lines or dots, and none when seen from too far", () => {
		for (const pattern of ["grid", "lines", "dots"] as const) {
			const near = recorder();
			paintCards(near.ctx, [card({ pattern })], all, 1, "light");
			expect(count(near.calls, "clip")).toBe(1);
			const far = recorder();
			paintCards(far.ctx, [card({ pattern })], all, 0.1, "light");
			expect(count(far.calls, "clip")).toBe(0);
		}
	});

	test("ruled lines keep their place from the anchor, however far the card has grown", () => {
		const ys = (c: Card) => {
			const { ctx, calls } = recorder();
			paintCards(ctx, [c], all, 1, "light");
			const from = calls.findIndex((x) => x.name === "clip");
			return calls
				.slice(from)
				.filter((x) => x.name === "moveTo")
				.map((x) => x.args[1] as number);
		};
		const lines = card({ pattern: "lines" });
		const grown = { ...lines, box: { ...lines.box, minY: 37 } };
		for (const y of ys(grown)) expect((y - 100) % 32).toBeCloseTo(0);
		expect(ys(grown)).toEqual(expect.arrayContaining(ys(lines)));
	});
});
