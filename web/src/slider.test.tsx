import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, test, vi } from "vitest";
import { Slider } from "./slider";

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
});
