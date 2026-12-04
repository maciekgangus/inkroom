import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Settings } from "./board/controller";
import { StrokeControls } from "./stroke-controls";

describe("StrokeControls (R-038)", () => {
	let root: HTMLElement;
	let settings: Settings;
	let onChange: (patch: Partial<Settings>) => void;

	const mount = () =>
		act(() =>
			render(<StrokeControls settings={settings} onChange={onChange} />, root),
		);
	const el = (label: string) =>
		root.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
	const press = (label: string) => act(() => el(label)?.click());
	const move = (label: string, value: number, event: "input" | "change") =>
		act(() => {
			const input = el(label) as HTMLInputElement;
			input.value = String(value);
			input.dispatchEvent(new Event(event, { bubbles: true }));
		});

	beforeEach(() => {
		root = document.createElement("div");
		document.body.replaceChildren(root);
		settings = { tool: "pen", color: "#111", size: 2 };
		onChange = vi.fn((patch) => {
			Object.assign(settings, patch);
			mount();
		});
		mount();
	});

	describe("the heads of the line tool (R-156)", () => {
		test("are in the line style list of the line tool only", () => {
			press("line style");
			expect(el("arrow end")).toBeNull();
			press("line style"); // shut it again
			settings.tool = "line";
			mount();
			press("line style");
			press("arrow end");
			expect(onChange).toHaveBeenCalledWith({ arrow: "end" });
		});

		test("are in the settings list too, with the chosen one marked", () => {
			settings.tool = "line";
			settings.arrow = "both";
			act(() =>
				render(
					<StrokeControls inline settings={settings} onChange={onChange} />,
					root,
				),
			);
			expect(el("arrow both")?.getAttribute("aria-pressed")).toBe("true");
			expect(el("arrow none")?.getAttribute("aria-pressed")).toBe("false");
		});
	});

	describe("quick settings: the three ready widths", () => {
		test("show the current width and set another with one click", () => {
			expect(el("size 2")?.classList.contains("active")).toBe(true);
			press("size 8");
			expect(onChange).toHaveBeenCalledWith({ size: 8 });
		});

		test("the pen dots stay small, so the thick one does not read as a highlighter", () => {
			const dots = (sizes: number[]) =>
				sizes.map((s) => {
					const dot = el(`size ${s}`)?.querySelector(".dot") as HTMLElement;
					expect(dot.style.height).toBe(dot.style.width);
					return Number.parseFloat(dot.style.width);
				});
			const pen = dots([1, 2, 8]);
			expect(pen).toEqual([4, 6, 10]);
			settings.tool = "highlighter";
			settings.size = 25;
			mount();
			const highlighter = dots([15, 25, 45]);
			for (const [i, d] of pen.entries())
				expect(d).toBeLessThan(highlighter[i]);
			expect(pen[2]).toBeLessThanOrEqual(highlighter[0]);
		});

		test("a width set with the sliders that is not a preset marks none", () => {
			settings.size = 17;
			mount();
			for (const s of [1, 2, 8])
				expect(el(`size ${s}`)?.classList.contains("active")).toBe(false);
		});
	});

	describe("detailed settings: the window with sliders", () => {
		test("is closed at first and opens from its button", () => {
			expect(root.querySelector(".stroke-popover")).toBeNull();
			press("stroke settings");
			expect(root.querySelector(".stroke-popover")).not.toBeNull();
		});

		test("has a width slider in pixels and an opacity slider in percent, with the current values", () => {
			settings.size = 17;
			settings.opacity = 0.6;
			mount();
			press("stroke settings");
			expect((el("stroke width") as HTMLInputElement).value).toBe("34");
			expect((el("stroke opacity") as HTMLInputElement).value).toBe("60");
			expect((el("stroke width value") as HTMLInputElement).value).toBe("34");
			const values = [...root.querySelectorAll(".stroke-popover .value")].map(
				(v) => v.textContent,
			);
			expect(values).toEqual([" px", "60%"]);
		});

		test("the width can be typed: Enter sets it, in the pixels shown", () => {
			press("stroke settings");
			const field = el("stroke width value") as HTMLInputElement;
			act(() => {
				field.focus();
				field.value = "16";
				field.dispatchEvent(new Event("input", { bubbles: true }));
			});
			act(() => {
				field.dispatchEvent(
					new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
				);
			});
			expect(onChange).toHaveBeenLastCalledWith({ size: 8 });
		});

		test("typing a fractional width snaps to tenths (0.1 px) while the slider steps by 0.5 px", () => {
			press("stroke settings");
			expect((el("stroke width") as HTMLInputElement).step).toBe("0.5");
			const field = el("stroke width value") as HTMLInputElement;
			act(() => {
				field.focus();
				field.value = "12,34";
				field.dispatchEvent(new Event("input", { bubbles: true }));
			});
			act(() => {
				field.dispatchEvent(
					new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
				);
			});
			expect(onChange).toHaveBeenLastCalledWith({ size: 6.15 });
			expect(field.value).toBe("12.3");
		});

		test("the width can be typed in the list of the narrow bar too (R-082)", () => {
			act(() =>
				render(
					<StrokeControls settings={settings} onChange={onChange} inline />,
					root,
				),
			);
			expect((el("stroke width value") as HTMLInputElement).value).toBe("4");
		});

		test("opacity is 100% when none was set", () => {
			press("stroke settings");
			expect((el("stroke opacity") as HTMLInputElement).value).toBe("100");
		});

		test("moving a slider changes the setting at once", () => {
			press("stroke settings");
			move("stroke width", 46, "input");
			expect(onChange).toHaveBeenLastCalledWith({ size: 23 });
			move("stroke opacity", 35, "input");
			expect(onChange).toHaveBeenLastCalledWith({ opacity: 0.35 });
		});

		test("Escape and a press outside close it", () => {
			press("stroke settings");
			act(() => {
				dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			});
			expect(root.querySelector(".stroke-popover")).toBeNull();
			press("stroke settings");
			act(() => {
				document.body.dispatchEvent(
					new Event("pointerdown", { bubbles: true }),
				);
			});
			expect(root.querySelector(".stroke-popover")).toBeNull();
		});

		test("a press inside it does not close it", () => {
			press("stroke settings");
			act(() => {
				el("stroke width")?.dispatchEvent(
					new Event("pointerdown", { bubbles: true }),
				);
			});
			expect(root.querySelector(".stroke-popover")).not.toBeNull();
		});
	});

	describe("the line style list", () => {
		const item = (style: string) => el(`line style ${style}`);

		test("the button shows an icon, and the list opens from it with the four styles", () => {
			expect(el("line style")?.querySelector("svg")).not.toBeNull();
			expect(root.querySelector(".style-list")).toBeNull();
			press("line style");
			for (const s of ["solid", "dashed", "dotted", "natural"])
				expect(item(s)).not.toBeNull();
		});

		test("names them in Polish", () => {
			press("line style");
			const labels = [...root.querySelectorAll(".style-list button")].map(
				(b) => b.textContent,
			);
			expect(labels).toEqual([
				"Naturalne pióro",
				"Ciągła",
				"Kreskowana",
				"Kropkowana",
			]);
		});

		test("choosing one sets it and closes the list; the current one is marked", () => {
			settings.lineStyle = "solid";
			press("line style");
			expect(item("solid")?.classList.contains("active")).toBe(true);
			press("line style natural");
			expect(onChange).toHaveBeenCalledWith({ lineStyle: "natural" });
			expect(root.querySelector(".style-list")).toBeNull();
			press("line style");
			expect(item("natural")?.classList.contains("active")).toBe(true);
		});

		test("for a line or a shape the natural pen shows as the classic style (R-073)", () => {
			settings.lineStyle = "natural";
			settings.tool = "line";
			press("line style");
			expect(item("solid")?.classList.contains("active")).toBe(true);
			expect(item("natural")?.classList.contains("active")).toBe(false);
		});

		test("opening one list closes the other", () => {
			press("stroke settings");
			press("line style");
			expect(root.querySelector(".stroke-popover")).toBeNull();
			expect(root.querySelector(".style-list")).not.toBeNull();
		});
	});

	describe("snapping strokes to shapes (R-095)", () => {
		test("the pen offers the switch, which shows and flips the setting", () => {
			press("stroke settings");
			expect(el("snap shapes")).not.toBeNull();
			expect(el("snap shapes")?.textContent).toBe("Idealne kształty");
			expect(el("snap shapes")?.getAttribute("aria-checked")).toBe("false");
			press("snap shapes");
			expect(onChange).toHaveBeenCalledWith({ snapShapes: true });
			expect(el("snap shapes")?.getAttribute("aria-checked")).toBe("true");
		});

		test("the line and the shapes do not offer it", () => {
			settings.tool = "line";
			mount();
			press("stroke settings");
			expect(el("snap shapes")).toBeNull();
		});

		test("the highlighter offers the switch too", () => {
			settings.tool = "highlighter";
			settings.size = 12;
			mount();
			press("stroke settings");
			expect(el("snap shapes")).not.toBeNull();
		});
	});

	describe("highlighter widths (R-131)", () => {
		test("shows ready highlighter widths 15, 25 and 45 with bounded dots", () => {
			settings.tool = "highlighter";
			settings.size = 25;
			mount();
			for (const s of [1, 2, 8]) expect(el(`size ${s}`)).toBeNull();
			expect(el("size 15")).not.toBeNull();
			expect(el("size 25")?.classList.contains("active")).toBe(true);
			expect(el("size 45")).not.toBeNull();
			const dotWidth = (s: number) =>
				(el(`size ${s}`)?.querySelector(".dot") as HTMLElement | null)?.style
					.width;
			expect(dotWidth(15)).toBe("10px");
			expect(dotWidth(25)).toBe("15px");
			expect(dotWidth(45)).toBe("20px");
			press("size 45");
			expect(onChange).toHaveBeenCalledWith({ size: 45 });
		});

		test("pen keeps standard widths 1, 2 and 8", () => {
			settings.tool = "pen";
			settings.size = 2;
			mount();
			for (const s of [1, 2, 8]) expect(el(`size ${s}`)).not.toBeNull();
			for (const s of [15, 25, 45]) expect(el(`size ${s}`)).toBeNull();
		});
	});
});
