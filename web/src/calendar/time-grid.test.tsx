import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Lesson } from "../api";
import { HOUR_HEIGHT } from "./grid";
import { TimeGrid } from "./time-grid";

// 2026-11-02 is a Monday, 2026-11-03 a Tuesday.
const days = [new Date(2026, 10, 2), new Date(2026, 10, 3)];
const today = new Date(2026, 10, 2);

const lesson = (role: Lesson["role"] = "teacher"): Lesson => ({
	id: 7,
	title: "Matematyka",
	start: new Date(2026, 10, 2, 10, 0).toISOString(),
	end: new Date(2026, 10, 2, 11, 0).toISOString(),
	status: "scheduled",
	teacher: "ania",
	student: "bartek",
	role,
	note: "",
	homework: "",
});

/** jsdom PointerEvent with the mouse fields Preact handlers read. */
const pe = (type: string, init: PointerEventInit) =>
	new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: 1,
		pointerType: "mouse",
		...init,
	});

const renderGrid = async (l: Lesson) => {
	const onCreate = vi.fn();
	const onLessonClick = vi.fn();
	const onMove = vi.fn();
	const onBlockMenu = vi.fn();
	const onSlotMenu = vi.fn();
	const root = document.createElement("div");
	document.body.appendChild(root);
	await act(async () => {
		render(
			<TimeGrid
				days={days}
				lessons={[l]}
				today={today}
				now={today}
				onCreate={onCreate}
				onLessonClick={onLessonClick}
				onMove={onMove}
				onBlockMenu={onBlockMenu}
				onSlotMenu={onSlotMenu}
			/>,
			root,
		);
	});
	return { root, onCreate, onLessonClick, onMove, onBlockMenu, onSlotMenu };
};

/** Pretend the pointer is over the second day column. */
const pointAtSecondColumn = (root: HTMLElement) => {
	const cols = root.querySelectorAll(".cal-time-col");
	document.elementFromPoint = vi.fn(() => cols[1]);
};

afterEach(() => {
	document.body.innerHTML = "";
	// jsdom has no elementFromPoint — remove the mock so other tests are unaffected.
	// @ts-expect-error the property is optional at runtime
	delete document.elementFromPoint;
});

describe("TimeGrid right-button move-drag (R-130 follow-up)", () => {
	test("right-dragging a block to another column moves the lesson, snapped, duration kept", async () => {
		const { root, onMove } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		expect(block).not.toBeNull();
		// 10:00 → y = 10 * 48; drop at 14:37 → y = 877/60 * 48, snapped down to 14:30.
		const dropY = ((14 * 60 + 37) / 60) * HOUR_HEIGHT;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointermove", { button: 2, clientX: 400, clientY: dropY }),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 2, clientX: 400, clientY: dropY }),
			);
		});
		expect(onMove).toHaveBeenCalledOnce();
		const [id, start, end] = onMove.mock.calls[0];
		expect(id).toBe(7);
		expect(start).toEqual(new Date(2026, 10, 3, 14, 30));
		expect(end).toEqual(new Date(2026, 10, 3, 15, 30)); // 60 min duration preserved
	});

	test("the drag ghost follows the pointer into the target column", async () => {
		const { root } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointermove", {
					button: 2,
					clientX: 400,
					clientY: 14 * HOUR_HEIGHT,
				}),
			);
		});
		const ghost = root.querySelector(
			'.cal-time-col[data-day="2026-11-03"] .cal-drag',
		);
		expect(ghost).not.toBeNull();
		expect((ghost as HTMLElement).style.top).toBe(`${14 * HOUR_HEIGHT}px`);
	});

	test("a right-click without moving does not move the lesson", async () => {
		const { root, onMove } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 2, clientX: 200, clientY: 10 * HOUR_HEIGHT }),
			);
		});
		expect(onMove).not.toHaveBeenCalled();
	});

	test("dropping outside the visible days cancels the move", async () => {
		const { root, onMove } = await renderGrid(lesson());
		document.elementFromPoint = vi.fn(() => null); // e.g. over the gutter / outside
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointermove", { button: 2, clientX: 2, clientY: 14 * HOUR_HEIGHT }),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 2, clientX: 2, clientY: 14 * HOUR_HEIGHT }),
			);
		});
		expect(onMove).not.toHaveBeenCalled();
	});

	test("Esc aborts the drag, pointercancel aborts the drag", async () => {
		const { root, onMove } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointermove", {
					button: 2,
					clientX: 400,
					clientY: 14 * HOUR_HEIGHT,
				}),
			);
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			block.dispatchEvent(
				pe("pointerup", { button: 2, clientX: 400, clientY: 14 * HOUR_HEIGHT }),
			);
		});
		expect(onMove).not.toHaveBeenCalled();

		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointermove", {
					button: 2,
					clientX: 400,
					clientY: 14 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointercancel", {
					button: 2,
					clientX: 400,
					clientY: 14 * HOUR_HEIGHT,
				}),
			);
		});
		expect(onMove).not.toHaveBeenCalled();
	});

	test("a student's lesson block gets no move affordance", async () => {
		const { root, onMove } = await renderGrid(lesson("student"));
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 2,
					clientX: 200,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointermove", {
					button: 2,
					clientX: 400,
					clientY: 14 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 2, clientX: 400, clientY: 14 * HOUR_HEIGHT }),
			);
		});
		expect(onMove).not.toHaveBeenCalled();
	});

	test("the browser context menu never opens on the grid or on a block", async () => {
		const { root } = await renderGrid(lesson());
		const block = root.querySelector(".cal-block") as HTMLElement;
		for (const el of [root.querySelector(".cal-time-scroll"), block]) {
			const e = new MouseEvent("contextmenu", {
				bubbles: true,
				cancelable: true,
			});
			await act(async () => {
				el?.dispatchEvent(e);
			});
			expect(e.defaultPrevented).toBe(true);
		}
	});

	test("left click on a block still opens details, left drag on a column still creates", async () => {
		const { root, onLessonClick, onCreate } = await renderGrid(lesson());
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.click();
		});
		expect(onLessonClick).toHaveBeenCalledWith(7);

		const col = root.querySelectorAll(".cal-time-col")[1];
		await act(async () => {
			col.dispatchEvent(
				pe("pointerdown", {
					button: 0,
					clientX: 400,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			col.dispatchEvent(
				pe("pointermove", {
					button: 0,
					clientX: 400,
					clientY: 12 * HOUR_HEIGHT,
				}),
			);
			col.dispatchEvent(
				pe("pointerup", { button: 0, clientX: 400, clientY: 12 * HOUR_HEIGHT }),
			);
		});
		expect(onCreate).toHaveBeenCalledOnce();
		const [start, end] = onCreate.mock.calls[0];
		expect(start).toEqual(new Date(2026, 10, 3, 10, 0));
		expect(end).toEqual(new Date(2026, 10, 3, 12, 0));
	});

	test("right-click on a block opens the block menu; on an empty slot the slot menu", async () => {
		const { root, onBlockMenu, onSlotMenu } = await renderGrid(lesson());
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					clientX: 120,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
		});
		expect(onBlockMenu).toHaveBeenCalledOnce();
		expect(onBlockMenu.mock.calls[0][0].id).toBe(7);
		expect(onBlockMenu.mock.calls[0][1]).toBe(120);

		const col = root.querySelectorAll(".cal-time-col")[1];
		await act(async () => {
			col.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					clientX: 400,
					clientY: 10 * HOUR_HEIGHT + 7,
				}),
			);
		});
		expect(onSlotMenu).toHaveBeenCalledOnce();
		// 10:07 snaps down to 10:00 → 600 minutes from midnight.
		expect(onSlotMenu.mock.calls[0][1]).toBe(600);
	});

	test("a left pointer press on a block never reaches the column's create handler", async () => {
		const { root, onLessonClick, onCreate, onMove } = await renderGrid(
			lesson(),
		);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 0,
					clientX: 100,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 0, clientX: 100, clientY: 10 * HOUR_HEIGHT }),
			);
			block.click();
		});
		// Details opened, but no quick-create and no move.
		expect(onLessonClick).toHaveBeenCalledWith(7);
		expect(onCreate).not.toHaveBeenCalled();
		expect(onMove).not.toHaveBeenCalled();
	});
});
