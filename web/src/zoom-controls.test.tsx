import { render } from "preact";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ZoomControls } from "./zoom-controls";

describe("ZoomControls", () => {
	let root: HTMLElement;
	let onZoomIn: () => void;
	let onZoomOut: () => void;
	let onReset: () => void;

	const mount = (scale: number) => {
		render(
			<ZoomControls
				scale={scale}
				onZoomIn={onZoomIn}
				onZoomOut={onZoomOut}
				onReset={onReset}
			/>,
			root,
		);
	};
	const click = (label: string) =>
		(root.querySelector(`[aria-label="${label}"]`) as HTMLElement).click();

	beforeEach(() => {
		root = document.createElement("div");
		onZoomIn = vi.fn();
		onZoomOut = vi.fn();
		onReset = vi.fn();
	});

	test("shows the current zoom as a rounded percentage", () => {
		mount(1.2549);
		expect(root.querySelector('[aria-label="zoom reset"]')?.textContent).toBe(
			"125%",
		);
	});

	test("plus and minus buttons call their handlers", () => {
		mount(1);
		click("zoom in");
		click("zoom out");
		expect(onZoomIn).toHaveBeenCalledOnce();
		expect(onZoomOut).toHaveBeenCalledOnce();
	});

	test("the percentage button resets the zoom", () => {
		mount(2);
		click("zoom reset");
		expect(onReset).toHaveBeenCalledOnce();
	});

	const button = (label: string) =>
		root.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement;

	test("minus and plus are disabled at the limits, 5% and 1000%", () => {
		mount(0.05);
		expect(button("zoom reset").textContent).toBe("5%");
		expect(button("zoom out").disabled).toBe(true);
		mount(10);
		expect(button("zoom reset").textContent).toBe("1000%");
		expect(button("zoom in").disabled).toBe(true);
	});

	test("the old limits, 10% and 500%, can be zoomed past", () => {
		mount(0.1);
		expect(button("zoom out").disabled).toBe(false);
		mount(5);
		expect(button("zoom in").disabled).toBe(false);
	});
});

describe("ZoomControls and the calculator (R-159)", () => {
	test("a button beside the zoom opens and closes the calculator", () => {
		const root = document.createElement("div");
		const onToggleCalc = vi.fn();
		const noop = () => {};
		render(
			<ZoomControls
				scale={1}
				onZoomIn={noop}
				onZoomOut={noop}
				onReset={noop}
				calcOpen
				onToggleCalc={onToggleCalc}
			/>,
			root,
		);
		const button = root.querySelector(
			'[aria-label="Kalkulator"]',
		) as HTMLElement;
		expect(button.getAttribute("aria-pressed")).toBe("true");
		button.click();
		expect(onToggleCalc).toHaveBeenCalledOnce();
	});
});
