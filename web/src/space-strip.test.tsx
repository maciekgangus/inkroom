import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SpaceStrip, type StripShape } from "./space-strip";

describe("the strip's mode Kształt (R-134)", () => {
	let root: HTMLElement;
	beforeEach(() => {
		root = document.createElement("div");
		document.body.append(root);
	});
	afterEach(() => {
		render(null, root);
		root.remove();
	});

	const show = (shape: StripShape, onShape = vi.fn()) => {
		act(() =>
			render(
				<SpaceStrip
					at={{ x: 300, y: 300 }}
					persp={false}
					onView={() => {}}
					onPersp={() => {}}
					onDone={() => {}}
					build={{
						tool: null,
						color: "#d6455d",
						values: false,
						finger: false,
						hint: { text: "", warn: false },
					}}
					onBuild={() => {}}
					shape={shape}
					onShape={onShape}
				/>,
				root,
			),
		);
		return onShape;
	};
	const button = (name: string) =>
		[...root.querySelectorAll("button")].find((b) => b.textContent === name);
	const off: StripShape = {
		on: false,
		regular: true,
		canFree: true,
		edited: false,
		hint: "",
	};

	test("Kształt switches the mode on", () => {
		const onShape = show(off);
		expect(button("Prawidłowa")).toBeUndefined();
		act(() => button("Kształt")?.click());
		expect(onShape).toHaveBeenCalledWith({ on: true });
	});

	test("on: the switch Prawidłowa, the way back for a changed solid and the hint", () => {
		const onShape = show({
			on: true,
			regular: false,
			canFree: true,
			edited: true,
			hint: "Przeciągnij uchwyt.",
		});
		expect(button("Kształt")?.getAttribute("aria-pressed")).toBe("true");
		const sw = button("Prawidłowa");
		expect(sw?.getAttribute("aria-pressed")).toBe("false");
		act(() => sw?.click());
		expect(onShape).toHaveBeenCalledWith({ regular: true });
		act(() => button("Przywróć prawidłową")?.click());
		expect(onShape).toHaveBeenCalledWith({ restore: true });
		expect(root.querySelector(".space-strip-hint")?.textContent).toBe(
			"Przeciągnij uchwyt.",
		);
	});

	test("a solid with only its sizes has no switch", () => {
		show({ ...off, on: true, canFree: false, hint: "x" });
		expect(button("Prawidłowa")).toBeUndefined();
		expect(button("Przywróć prawidłową")).toBeUndefined();
	});
});
