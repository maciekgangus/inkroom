import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { boxFrom, Crop } from "./crop";

describe("cutting a rectangle out of the board (R-145)", () => {
	let root: HTMLElement;
	const done = vi.fn();
	const cancel = vi.fn();
	const area = () => root.querySelector(".chat-crop") as HTMLElement;
	const pointer = (type: string, x: number, y: number) =>
		act(() => {
			area().dispatchEvent(
				new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }),
			);
		});

	beforeEach(async () => {
		root = document.body.appendChild(document.createElement("div"));
		await act(() => render(<Crop onDone={done} onCancel={cancel} />, root));
	});
	afterEach(() => {
		render(null, root);
		root.remove();
		vi.resetAllMocks();
	});

	test("a box has the same shape whichever corner the drag starts at", () => {
		const box = { x: 10, y: 20, w: 30, h: 40 };
		expect(boxFrom([10, 20], [40, 60])).toEqual(box);
		expect(boxFrom([40, 60], [10, 20])).toEqual(box);
	});

	test("hands over the dragged rectangle", async () => {
		await pointer("pointerdown", 100, 100);
		await pointer("pointermove", 200, 160);
		const frame = root.querySelector<HTMLElement>(".chat-crop-box");
		expect(frame?.style.left).toBe("100px");
		expect(frame?.style.width).toBe("100px");
		expect(frame?.style.height).toBe("60px");
		await pointer("pointerup", 300, 180);
		expect(done).toHaveBeenCalledWith({ x: 100, y: 100, w: 200, h: 80 });
	});

	test("takes a tap for a slip and waits for a real drag", async () => {
		await pointer("pointerdown", 100, 100);
		await pointer("pointerup", 103, 102);
		expect(done).not.toHaveBeenCalled();
		expect(cancel).not.toHaveBeenCalled();
	});

	test("is left with Escape", async () => {
		await act(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		expect(cancel).toHaveBeenCalled();
	});
});
