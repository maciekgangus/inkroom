import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, test, vi } from "vitest";
import { maxFieldChars, Slider, snapValue } from "./slider";

const mount = (value: number, min = 1, max = 100) => {
	const root = document.createElement("div");
	render(
		<Slider
			label="test"
			min={min}
			max={max}
			value={value}
			unit="%"
			onInput={vi.fn()}
			onChange={vi.fn()}
		/>,
		root,
	);
	return root.querySelector("input") as HTMLInputElement;
};
/** The position of the value along the travel of the thumb, 0 to 1. */
const along = (el: HTMLInputElement) =>
	Number(el.style.getPropertyValue("--p"));

describe("Slider fill", () => {
	test("the position is 0 at the minimum and 1 at the maximum", () => {
		expect(along(mount(100))).toBe(1);
		expect(along(mount(1))).toBe(0);
	});

	test("is proportional in between, whatever the range", () => {
		expect(along(mount(50.5, 1, 100))).toBeCloseTo(0.5);
		expect(along(mount(25, 0, 100))).toBeCloseTo(0.25);
		expect(along(mount(30, 10, 50))).toBeCloseTo(0.5);
	});

	test("never goes outside the track", () => {
		expect(along(mount(500, 1, 100))).toBe(1);
		expect(along(mount(-5, 1, 100))).toBe(0);
	});

	test("a range with nothing to choose from does not divide by zero", () => {
		expect(along(mount(5, 5, 5))).toBe(0);
	});
});

describe("Slider steps", () => {
	const mountStep = (value: number, step?: number) => {
		const root = document.createElement("div");
		render(
			<Slider
				label="test"
				min={0.25}
				max={50}
				step={step}
				value={value}
				unit=" px"
				onInput={vi.fn()}
				onChange={vi.fn()}
			/>,
			root,
		);
		return root;
	};

	test("moves by whole steps unless told otherwise", () => {
		expect(mountStep(5).querySelector("input")?.step).toBe("1");
	});

	test("a finer step shows the value with its fraction, not rounded away", () => {
		const root = mountStep(0.5, 0.25);
		expect(root.querySelector("input")?.step).toBe("0.25");
		expect(root.querySelector(".value")?.textContent).toBe("0.5 px");
		expect(mountStep(17, 0.25).querySelector(".value")?.textContent).toBe(
			"17 px",
		);
	});
});

describe("Slider typed value (R-031, R-038)", () => {
	const mountTyped = (value: number, editable = true) => {
		const root = document.createElement("div");
		document.body.replaceChildren(root);
		const onInput = vi.fn();
		const onChange = vi.fn();
		act(() =>
			render(
				<Slider
					label="width"
					min={0.5}
					max={100}
					step={0.5}
					value={value}
					unit=" px"
					editable={editable}
					onInput={onInput}
					onChange={onChange}
				/>,
				root,
			),
		);
		const field = root.querySelector(
			'input[aria-label="width value"]',
		) as HTMLInputElement | null;
		return { root, field, onInput, onChange };
	};
	const type = (field: HTMLInputElement, text: string) =>
		act(() => {
			field.focus();
			field.value = text;
			field.dispatchEvent(new Event("input", { bubbles: true }));
		});
	const key = (field: HTMLInputElement, k: string) =>
		act(() => {
			field.dispatchEvent(
				new KeyboardEvent("keydown", { key: k, bubbles: true }),
			);
		});

	test("is only a number to read unless asked for", () => {
		const { root, field } = mountTyped(16, false);
		expect(field).toBeNull();
		expect(root.querySelector(".value")?.textContent).toBe("16 px");
	});

	test("shows the current value in a field, with the unit next to it", () => {
		const { root, field } = mountTyped(16);
		expect(field?.value).toBe("16");
		expect(field?.getAttribute("inputmode")).toBe("decimal");
		expect(root.querySelector(".value")?.textContent).toBe(" px");
	});

	test("Enter sets the typed value once, a decimal comma too", () => {
		const { field, onChange, onInput } = mountTyped(16);
		type(field as HTMLInputElement, "12,5");
		expect(onChange).not.toHaveBeenCalled();
		key(field as HTMLInputElement, "Enter");
		expect(onChange).toHaveBeenCalledOnce();
		expect(onChange).toHaveBeenCalledWith(12.5);
		expect(onInput).not.toHaveBeenCalled();
	});

	test("leaving the field sets the typed value", () => {
		const { field, onChange } = mountTyped(16);
		type(field as HTMLInputElement, "30");
		act(() => field?.blur());
		expect(onChange).toHaveBeenCalledOnce();
		expect(onChange).toHaveBeenCalledWith(30);
	});

	test("a value outside the slider's range is clamped to it", () => {
		const big = mountTyped(16);
		type(big.field as HTMLInputElement, "500");
		key(big.field as HTMLInputElement, "Enter");
		expect(big.onChange).toHaveBeenCalledWith(100);
		const small = mountTyped(16);
		type(small.field as HTMLInputElement, "0");
		key(small.field as HTMLInputElement, "Enter");
		expect(small.onChange).toHaveBeenCalledWith(0.5);
	});

	test("Escape brings back the value and sets nothing", () => {
		const { field, onChange } = mountTyped(16);
		type(field as HTMLInputElement, "40");
		key(field as HTMLInputElement, "Escape");
		expect(field?.value).toBe("16");
		act(() => field?.blur());
		expect(onChange).not.toHaveBeenCalled();
	});

	test("an empty field, not a number or the same value sets nothing", () => {
		for (const text of ["", "abc", "16"]) {
			const { field, onChange } = mountTyped(16);
			type(field as HTMLInputElement, text);
			key(field as HTMLInputElement, "Enter");
			expect(onChange).not.toHaveBeenCalled();
			expect(field?.value).toBe("16");
		}
	});

	test("snaps typed fractions to the slider's step (or finer inputStep) without float noise", () => {
		// Default snaps to step (0.5)
		const half = mountTyped(16);
		type(half.field as HTMLInputElement, "12.34");
		key(half.field as HTMLInputElement, "Enter");
		expect(half.onChange).toHaveBeenCalledWith(12.5);

		// With inputStep=0.1, snaps to tenths and supports Polish decimal comma
		const root = document.createElement("div");
		document.body.replaceChildren(root);
		const onChange = vi.fn();
		act(() =>
			render(
				<Slider
					label="width"
					min={0.5}
					max={100}
					step={0.5}
					inputStep={0.1}
					value={16}
					unit=" px"
					editable
					onInput={vi.fn()}
					onChange={onChange}
				/>,
				root,
			),
		);
		const field = root.querySelector(
			'input[aria-label="width value"]',
		) as HTMLInputElement;
		type(field, "12,345");
		key(field, "Enter");
		expect(onChange).toHaveBeenCalledWith(12.3);

		// When snapped value equals current value, field resets cleanly and onChange is not called
		onChange.mockClear();
		type(field, "16.04");
		key(field, "Enter");
		expect(onChange).not.toHaveBeenCalled();
		expect(field.value).toBe("16");
	});

	test("Escape in the field does not propagate to close the parent popover", () => {
		const { root, field } = mountTyped(16);
		const parentKey = vi.fn();
		root.addEventListener("keydown", parentKey);
		type(field as HTMLInputElement, "40");
		key(field as HTMLInputElement, "Escape");
		expect(parentKey).not.toHaveBeenCalled();
		expect(field?.value).toBe("16");
	});

	test("editable slider does not nest two inputs inside one <label> and sizes the field for its widest value", () => {
		const { root, field } = mountTyped(16);
		expect(root.querySelector("label input.slider-field")).toBeNull();
		expect(field?.style.getPropertyValue("--chars")).toBe("4");
	});
});

describe("snapValue and maxFieldChars", () => {
	test("snaps cleanly across whole, tenths, halves and hundredths without IEEE-754 drift", () => {
		expect(snapValue(1.15, 0.5, 100, 0.1)).toBe(1.2);
		expect(snapValue(12.345, 0.5, 100, 0.1)).toBe(12.3);
		expect(snapValue(12.35, 0.5, 100, 0.1)).toBe(12.4);
		expect(snapValue(2.3, 0.5, 8, 0.5)).toBe(2.5);
		expect(snapValue(0.333333, -1000, 1000, 0.01)).toBe(0.33);
		expect(snapValue(-0.001, -1000, 1000, 0.01)).toBe(0);
		expect(Object.is(snapValue(-0.001, -1000, 1000, 0.01), -0)).toBe(false);
		expect(snapValue(500, 0.5, 100, 0.1)).toBe(100);
		expect(snapValue(-5, 0.5, 100, 0.1)).toBe(0.5);
		expect(snapValue(17, 10, 200, 5)).toBe(15);
		expect(snapValue(18, 10, 200, 5)).toBe(20);
	});

	test("computes max character count for the widest value reachable in [min, max] at step", () => {
		expect(maxFieldChars(0.5, 100, 0.1)).toBe(4); // "99.9"
		expect(maxFieldChars(0.5, 100, 0.5)).toBe(4); // "99.5"
		expect(maxFieldChars(0.5, 8, 0.1)).toBe(3); // "7.9"
		expect(maxFieldChars(1, 100, 1)).toBe(3); // "100"
		expect(maxFieldChars(-10, 10, 0.01)).toBe(5); // "-9.99"
		expect(maxFieldChars(-1000, 1000, 0.01)).toBe(7); // "-999.99"
	});
});
