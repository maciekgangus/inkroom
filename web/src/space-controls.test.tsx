import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { defaultSolid, SPACE_KINDS } from "./board/space";
import type { StylePatch } from "./board/style";
import { spaceOf } from "./board/style";
import { SpaceControls } from "./space-controls";

describe("the 3D sheet's menu (R-132)", () => {
	let root: HTMLElement;
	let onChange: ReturnType<typeof vi.fn<(patch: StylePatch) => void>>;
	beforeEach(() => {
		root = document.createElement("div");
		document.body.append(root);
		onChange = vi.fn<(patch: StylePatch) => void>();
		act(() =>
			render(
				<SpaceControls
					space={spaceOf([])}
					display={(c) => c}
					onPreview={() => {}}
					onChange={onChange}
				/>,
				root,
			),
		);
	});
	afterEach(() => {
		render(null, root);
		root.remove();
	});

	const trigger = () => {
		const b = root.querySelector<HTMLButtonElement>(
			"button[aria-label='prop solid']",
		);
		if (!b) throw new Error("no solid button");
		return b;
	};
	const list = () => document.querySelector("[role='listbox']");

	test("the solid is a button with its name; a tap opens every solid, grouped, the current one marked", () => {
		expect(trigger().textContent).toContain("Sześcian");
		expect(list()).toBeNull();
		act(() => trigger().click());
		expect(trigger().getAttribute("aria-expanded")).toBe("true");
		const options = [...document.querySelectorAll("[role='option']")];
		expect(options.map((o) => o.textContent)).toEqual(
			expect.arrayContaining(SPACE_KINDS.map((s) => s.label)),
		);
		expect(options).toHaveLength(SPACE_KINDS.length);
		expect(
			document.querySelectorAll(".space-kind-title").length,
		).toBeGreaterThan(1);
		const marked = options.filter(
			(o) => o.getAttribute("aria-selected") === "true",
		);
		expect(marked.map((o) => o.textContent)).toEqual(["Sześcian"]);
	});

	test("the list floats over the menu instead of stretching it", () => {
		act(() => trigger().click());
		const l = list();
		expect(l).not.toBeNull();
		expect(root.contains(l)).toBe(false);
		expect(l?.parentElement?.classList.contains("space-kind-pop")).toBe(true);
	});

	test("a picked solid is sent once and the list shuts", () => {
		act(() => trigger().click());
		const cone = [
			...document.querySelectorAll<HTMLElement>("[role='option']"),
		].find((o) => o.textContent === "Stożek");
		act(() => cone?.click());
		expect(onChange).toHaveBeenCalledTimes(1);
		expect(onChange.mock.calls[0][0].solid?.k).toBe("cone");
		expect(list()).toBeNull();
	});

	test("Escape and a tap outside shut the list without a change", () => {
		act(() => trigger().click());
		act(() => {
			document.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
			);
		});
		expect(list()).toBeNull();
		act(() => trigger().click());
		act(() => {
			document.body.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true }),
			);
		});
		expect(list()).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
	});

	test("a changed solid: its general name, only the height to slide, and a way back (R-134)", () => {
		const onReshape = vi.fn();
		const solid = {
			...defaultSolid("pyr4"),
			shape: { apex: [1, 0] as [number, number], h: 5 },
		};
		act(() =>
			render(
				<SpaceControls
					space={{ ...spaceOf([]), solid }}
					display={(c) => c}
					onPreview={() => {}}
					onChange={onChange}
					onReshape={onReshape}
				/>,
				root,
			),
		);
		expect(trigger().textContent).toContain("Ostrosłup czworokątny pochyły");
		const sliders = [...root.querySelectorAll("input[type='range']")].map((i) =>
			i.getAttribute("aria-label"),
		);
		expect(sliders).toEqual(["Wysokość H"]);
		const back = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === "Przywróć prawidłową",
		);
		act(() => back?.click());
		expect(onChange.mock.calls[0][0].solid?.shape).toBeUndefined();
		expect(onChange.mock.calls[0][0].solid?.d).toEqual([4, 5]);
		const reshape = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === "Zmień kształt",
		);
		act(() => reshape?.click());
		expect(onReshape).toHaveBeenCalledTimes(1);
	});

	test("the height of a changed solid is its own, slid in halves", () => {
		const solid = {
			...defaultSolid("prism3"),
			shape: {
				base: [
					[0, 0],
					[3, 0],
					[0, 4],
				] as [number, number][],
				h: 2,
			},
		};
		act(() =>
			render(
				<SpaceControls
					space={{ ...spaceOf([]), solid }}
					display={(c) => c}
					onPreview={() => {}}
					onChange={onChange}
				/>,
				root,
			),
		);
		const range = root.querySelector<HTMLInputElement>("input[type='range']");
		if (!range) throw new Error("no slider");
		expect(range.value).toBe("2");
		range.value = "3.5";
		act(() => {
			range.dispatchEvent(new Event("change", { bubbles: true }));
		});
		expect(onChange.mock.calls.at(-1)?.[0].solid?.shape?.h).toBe(3.5);
	});

	test("typing a fractional solid dimension snaps to tenths (0.1) while the slider steps by 0.5", () => {
		const range = root.querySelector<HTMLInputElement>("input[type='range']");
		const field = root.querySelector<HTMLInputElement>(
			'input[aria-label="Krawędź a value"]',
		);
		expect(range?.step).toBe("0.5");
		expect(field).not.toBeNull();
		act(() => {
			if (!field) return;
			field.focus();
			field.value = "3,27";
			field.dispatchEvent(new Event("input", { bubbles: true }));
			field.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
			);
		});
		expect(onChange.mock.calls.at(-1)?.[0].solid?.d).toEqual([3.3]);
		expect(field?.value).toBe("3.3");
	});
});
